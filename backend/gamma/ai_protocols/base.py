"""The protocol adapter interface, and the helpers every wire shares.

A ``Protocol`` owns everything that differs between providers — the chat
request, the reply and its stream, the token report, the model listing,
the credential check, the account's quota, what the provider accepts — so
the routes and the chat loop never branch on a protocol id. ``conf`` is one
resolved provider entry (``ai_settings.ai_runtime``): ``{protocol,
base_url, api_key, name}`` plus a sign-in's ``account_id``, what its calls
name the account by (the ChatGPT account, the Gemini sign-in's Code Assist
project).

Messages come in one common shape: ``{role, content}`` turns, an assistant
turn may carry ``tool_calls`` ([{id, name, arguments-dict}]) and
``reasoning`` (what the wire that produced the turn reported of the model's
thinking, ``{wire field: value}`` — the wire echoes it back, others ignore
it), and a
``{"role": "tool", "call_id", "content"}`` entry is a tool result, which may
carry ``images`` ([(media_type, base64)] — a rendered PDF page). Tools are
declared once as ``{name, description, parameters}`` (gamma/ai_tools/);
each adapter maps both to its wire.

Two knobs ride along with a call: ``effort`` (how hard the model thinks) and
``speed`` (which of the provider's service tiers serves it — SPEED_ORDER).
"""

import json
import re
import secrets
import urllib.parse
from urllib.request import Request as URLRequest

from ..config import AI_BASE_URLS
from .services import service_of, versioned_base

# The OpenAI-style wires only accept text in a tool result, so the pictures
# follow the round's results as one user turn the model reads in call order.
TOOL_IMAGES_NOTE = "Pictures returned by the tool calls above, in call order:"
# What one picture costs on the OpenAI wires (chat completions and the
# Responses API): a 1568 px page is four 512 px tiles on the high-detail
# tariff. Protocol.picture_tokens below is Anthropic's.
OPENAI_PICTURE_TOKENS = 800

EMPTY_REPLY_HINT = ("a reasoning model may have spent the whole token budget thinking; "
                    "try effort: low or a shorter request")


class NotAnAIStream(RuntimeError):
    """A streamed call answered without a single server-sent event: the
    endpoint is reachable but is not an AI API (a web page, a proxy's login
    screen, a base URL missing its path). ai_client.failure_kind calls it
    ``bad_endpoint``."""

# The keys a model listing may carry a context window under: Anthropic's
# max_input_tokens, the Codex backend's context_window, OpenRouter's /
# Together's / Fireworks' context_length, Mistral's max_context_length,
# vLLM's max_model_len.
WINDOW_KEYS = ("max_input_tokens", "context_window", "context_length", "max_context_length", "max_model_len")


def api_url(base_url: str, path: str) -> str:
    """An OpenAI-shaped endpoint under a base URL: ``{base}/v1{path}``, or
    ``{base}{path}`` when the base already ends in a version segment — a
    pasted ``…/v1`` stays one, and a service whose version is not ``v1``
    (GLM's ``/api/paas/v4``) is reachable as documented — or is a preset's
    that names its version further up (``versioned``: Gemini's
    ``/v1beta/openai``)."""
    base = (base_url or "").rstrip("/")
    return f"{base}{path}" if re.search(r"/v\d+$", base) or versioned_base(base) else f"{base}/v1{path}"


def bearer(key: str) -> dict:
    """The Authorization header of a key, none for a keyless entry (a local
    server: ai_settings.key_optional)."""
    return {"Authorization": f"Bearer {key}"} if key else {}


def reasoning_text(kept) -> dict:
    """The text fields of a turn's ``reasoning`` (``{wire field: text}``):
    what the chat streams, saves with the reply and sends back on later
    turns. Structured parts (OpenRouter's signed ``reasoning_details``)
    stay within the reply that produced them."""
    if not isinstance(kept, dict):
        return {}
    return {k: v for k, v in kept.items() if isinstance(k, str) and isinstance(v, str) and v}


def tool_image_turns(messages, make_turn):
    """The common turn list with every run of tool results followed by one
    user turn carrying their pictures — ``make_turn(images)`` builds it in
    the wire's shape. Yields (message, is_image_turn)."""
    pending = []
    for m in messages:
        if m["role"] != "tool" and pending:
            yield make_turn(pending), True
            pending = []
        yield m, False
        if m["role"] == "tool":
            pending.extend(m.get("images") or [])
    if pending:
        yield make_turn(pending), True


def turn_images(message) -> list:
    """The pictures a common user turn carries (``images``,
    ``[(media_type, base64)]``): an earlier message's pictures kept in the
    conversation (ai_pictures.history_pictures). The request's own go on
    the last user turn through ``request(images=)``."""
    return list(message.get("images") or []) if message.get("role") == "user" else []


def turn_files(message) -> list:
    """The PDFs a common user turn carries (``files``, base64): the library
    PDFs of a Full PDF chat, on the turn that holds the document context
    (ai_context.build_messages). They stay there on every request, so the
    conversation's head reads the same and the provider's prompt cache keeps
    it. A wire puts them first in the turn, before its pictures and the
    request's own attachments (``request(pdf_b64s=, images=)``)."""
    return list(message.get("files") or []) if message.get("role") == "user" else []


def attach_index(messages) -> int:
    """Index of the message the request's own attachments ride on: the last
    plain user turn (tool-result entries can follow it in agent rounds), not
    one the user steered into the reply later (``ai_steer``): the request's
    pictures and PDFs are its question's. They go after the turn's own files
    and pictures, right before its text."""
    for index in range(len(messages) - 1, -1, -1):
        if messages[index]["role"] == "user" and not messages[index].get("steered"):
            return index
    return len(messages) - 1


def attach_target(messages, pdf_b64s=None, images=None):
    """The turn the request's own attachments go on (``attach_index``), or
    None when it brings none."""
    return messages[attach_index(messages)] if (pdf_b64s or images) and messages else None


def turn_attachments(message, pdf_b64s=(), images=()) -> tuple[list, list]:
    """``(files, pictures)`` of a user turn as a wire writes them: the turn's
    own PDFs then the request's, the turn's own pictures then the request's;
    the text comes last."""
    return [*turn_files(message), *(pdf_b64s or [])], [*turn_images(message), *(images or [])]


# The stop reasons that mean the reply hit the output cap (Anthropic,
# Chat Completions, the Responses API's incomplete status) rather than
# ending on its own.
TRUNCATED_STOPS = {"max_tokens", "length", "incomplete", "max_output_tokens"}


def truncated_stop(reason: str) -> bool:
    return (reason or "") in TRUNCATED_STOPS


def parse_tool_args(raw) -> dict:
    try:
        parsed = json.loads(raw or "{}")
    except ValueError:
        parsed = None
    return parsed if isinstance(parsed, dict) else {}


def as_int(value) -> int:
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0


def listed_window(row) -> int:
    """A model listing row's context window, 0 when it names none."""
    if not isinstance(row, dict):
        return 0
    for key in WINDOW_KEYS:
        value = row.get(key)
        if isinstance(value, int) and not isinstance(value, bool) and value > 0:
            return value
    return 0


def listed_efforts(row) -> list | None:
    """A model listing row's reasoning-effort levels, in order: Anthropic's
    ``capabilities.effort`` ({level: {supported}}) or the Codex backend's
    ``supported_reasoning_levels`` ([{effort}]). ``[]`` when the row says
    the model takes none, None when it doesn't say."""
    if not isinstance(row, dict):
        return None
    caps = row.get("capabilities")
    effort = caps.get("effort") if isinstance(caps, dict) else None
    if isinstance(effort, dict):
        if not effort.get("supported", True):
            return []
        return [str(level) for level, v in effort.items()
                if level != "supported" and isinstance(v, dict) and v.get("supported")]
    levels = row.get("supported_reasoning_levels")
    if isinstance(levels, list):
        names = [(x.get("effort") if isinstance(x, dict) else x) for x in levels]
        return [str(n) for n in names if isinstance(n, str) and n]
    # OpenRouter: ``reasoning.supported_efforts``, and a model whose
    # ``supported_parameters`` name no reasoning control takes none.
    reasoning = row.get("reasoning")
    if isinstance(reasoning, dict) and isinstance(reasoning.get("supported_efforts"), list):
        return [str(e) for e in reasoning["supported_efforts"] if isinstance(e, str) and e]
    params = row.get("supported_parameters")
    if isinstance(params, list) and not {"reasoning", "reasoning_effort"} & set(params):
        return []
    return None


def _per_million(value) -> float | None:
    """A listing's per-token price (OpenRouter's strings) as USD per 1M
    tokens, None when it is missing or no price (its "-1" for a router
    whose price varies)."""
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return round(n * 1e6, 6) if n >= 0 else None


def price_number(value) -> float | None:
    """A price given as a number (USD per 1M tokens), None when it is none."""
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0 else None


def tariff(**fields) -> dict | None:
    """One tariff: input and output, plus the cache prices given; None
    without both of the first two."""
    if fields.get("input") is None or fields.get("output") is None:
        return None
    return {k: v for k, v in fields.items() if v is not None}


def _openrouter_price(pricing: dict):
    if any(str(pricing.get(k)).strip() == "-1" for k in ("prompt", "completion")):
        return False  # a router whose price varies with the model it routes to: nobody knows it

    def per_token(p):
        return tariff(input=_per_million(p.get("prompt")), output=_per_million(p.get("completion")),
                      cache_read=_per_million(p.get("input_cache_read")),
                      cache_write=_per_million(p.get("input_cache_write")))
    base = per_token(pricing)
    if not base:
        return None
    tiers = []
    for over in pricing.get("overrides") or []:
        size = over.get("min_prompt_tokens") if isinstance(over, dict) else None
        tier = per_token(over) if isinstance(size, int) and not isinstance(size, bool) else None
        if not tier:
            return False  # a tariff on a condition this reader does not know
        tiers.append({"size": max(0, size - 1), **tier})
    return {**base, **({"tiers": sorted(tiers, key=lambda t: t["size"])} if tiers else {})}


def _opencode_price(cost: dict):
    text = cost.get("text")
    given = text.get("input") if isinstance(text, dict) else None
    out = text.get("output") if isinstance(text, dict) else None
    if not isinstance(given, dict) or not isinstance(out, dict):
        return None
    cache = given.get("cache") if isinstance(given.get("cache"), dict) else {}
    base = tariff(input=price_number(given.get("price")), output=price_number(out.get("price")),
                  cache_read=price_number(cache.get("read")), cache_write=price_number(cache.get("write")))
    if not base:
        return None
    sizes = {}
    for part, key in ((given, "input"), (out, "output")):
        for over in part.get("overrides") or []:
            when = over.get("when") if isinstance(over, dict) else None
            gt = (when.get("context") or {}).get("gt") if isinstance(when, dict) and set(when) == {"context"} else None
            if not isinstance(gt, int) or price_number(over.get("price")) is None:
                return False
            tier = sizes.setdefault(gt, {})
            tier[key] = price_number(over["price"])
            over_cache = over.get("cache") if key == "input" and isinstance(over.get("cache"), dict) else {}
            for name, field in (("cache_read", "read"), ("cache_write", "write")):
                if price_number(over_cache.get(field)) is not None:
                    tier[name] = price_number(over_cache[field])
    tiers = [{"size": size, **base, **tier} for size, tier in sorted(sizes.items())]
    speeds = {}
    for multiplier in cost.get("multipliers") or []:
        when = multiplier.get("when") if isinstance(multiplier, dict) else None
        if not isinstance(when, dict) or set(when) != {"service_tier"} or not isinstance(when["service_tier"], dict):
            return False  # a time of day, a promotion's dates
        name = SPEED_ALIASES.get(str(when["service_tier"].get("equals") or ""))
        factor = multiplier.get("factor")
        factor = price_number(factor.get("text") if isinstance(factor, dict) else factor)
        if name is None or factor is None:
            return False
        speeds[name] = factor
    return {**base, **({"tiers": tiers} if tiers else {}), **({"speeds": speeds} if speeds else {})}


def listed_price(row):
    """What a model listing row says the model costs, USD per 1M tokens:
    ``{input, output, cache_read?, cache_write?, tiers?, speeds?}``, where
    ``tiers`` are the tariffs past a prompt size (``[{size, input, output,
    cache_read?, cache_write?}]``, each for a whole prompt over ``size``
    tokens) and ``speeds`` a factor per served tier (SPEED_ORDER names).
    None when the row names no price; False when it names one that depends
    on something no call reports (a time of day, a promotion's dates), so
    no other source is asked either. Read from OpenRouter's ``pricing``
    (per-token strings) and OpenCode's ``cost.text``."""
    if not isinstance(row, dict):
        return None
    if isinstance(row.get("pricing"), dict):
        return _openrouter_price(row["pricing"])
    if isinstance(row.get("cost"), dict):
        return _opencode_price(row["cost"])
    return None


def listed_images(row) -> bool | None:
    """Whether a model listing row says the model reads pictures:
    OpenRouter's ``architecture.input_modalities``. None when the row
    doesn't say (no other listing does)."""
    arch = row.get("architecture") if isinstance(row, dict) else None
    inputs = arch.get("input_modalities") if isinstance(arch, dict) else None
    return "image" in inputs if isinstance(inputs, list) else None


# The speed (service) tiers a call may ask for, in the order the pickers
# offer them: "flex" trades latency for a lower price, "fast" buys the
# provider's premium low-latency routing at a higher one. Each wire maps
# these canonical names to its own values (``Protocol.speeds``); "" = no
# preference — the field is left out and the provider routes as usual.
SPEED_ORDER = ("flex", "fast")
# What a listing may call them: the Codex catalog's service-tier ids
# ("priority" is its fast one) beside the canonical names.
SPEED_ALIASES = {"flex": "flex", "fast": "fast", "priority": "fast"}


def served_speed_name(value) -> str | None:
    """The SPEED_ORDER name of the tier a provider says it served a turn at
    (OpenAI's ``service_tier``, Anthropic's ``usage.speed``): a tier Gamma
    knows as itself, anything else it names ("default", "standard",
    "scale" …) as "" — the usual routing — and None when it said nothing
    (not a string, or empty), so the caller keeps what it asked for."""
    if not isinstance(value, str) or not value.strip():
        return None
    return SPEED_ALIASES.get(value.strip().lower(), "")


def note_speed(state: dict, value) -> None:
    """Record the served tier a stream event names in the stream's scratch
    ``state`` (``events`` puts it on the turn's token report); an event
    that names none leaves the last one."""
    name = served_speed_name(value)
    if name is not None:
        state["speed"] = name


def listed_speeds(row) -> list | None:
    """A model listing row's speed tiers, in SPEED_ORDER: the Codex backend's
    ``service_tiers`` ([{id, name}], or the older ``additional_speed_tiers``
    [id]) or an Anthropic-style ``capabilities.speed`` ({tier: {supported}}).
    ``[]`` when the row says the model takes none, None when it doesn't say —
    Anthropic's listing carries no speed facts, so its models fall back to
    what the wire itself can ask for (``Protocol.speed_tiers``)."""
    if not isinstance(row, dict):
        return None
    tiers = row.get("service_tiers")
    if not isinstance(tiers, list):
        tiers = row.get("additional_speed_tiers")  # the Codex catalog's older field
    names = None
    if isinstance(tiers, list):
        names = [t.get("id") if isinstance(t, dict) else t for t in tiers]
    else:
        caps = row.get("capabilities")
        speed = caps.get("speed") if isinstance(caps, dict) else None
        if isinstance(speed, dict):
            if not speed.get("supported", True):
                return []
            names = [tier for tier, v in speed.items()
                     if tier != "supported" and isinstance(v, dict) and v.get("supported")]
    if names is None:
        return None
    found = {SPEED_ALIASES.get(n) for n in names if isinstance(n, str)}
    return [name for name in SPEED_ORDER if name in found]


def sse_json(response):
    """The JSON events of a server-sent-events response, up to ``[DONE]``."""
    for raw in response:
        line = raw.decode("utf-8", "replace").strip()
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            return
        try:
            yield json.loads(data)
        except ValueError:
            continue


def _sse_json(lines: list):
    data = "\n".join(lines).strip()
    if not data or data == "[DONE]":
        return None
    try:
        return json.loads(data)
    except ValueError:
        return None


def sse_events(response):
    """The JSON events of a server-sent-events response read by the
    standard's rule: an event's ``data:`` lines joined, up to the blank line
    that ends it (Google's Code Assist backend may spread one over several).
    A ``data:`` line after a whole event begins the next one, for a server
    that leaves the blank lines out."""
    lines = []
    for raw in response:
        line = raw.decode("utf-8", "replace").rstrip("\r\n")
        if line.startswith("data:"):
            event = _sse_json(lines) if lines else None
            if event is not None:
                lines.clear()
                yield event
            lines.append(line[5:].lstrip(" "))
        elif not line.strip():
            event = _sse_json(lines)
            lines.clear()
            if event is not None:
                yield event
    event = _sse_json(lines)
    if event is not None:
        yield event


def bearer_json_request(url: str, key: str, **headers) -> URLRequest:
    return URLRequest(url, headers={**bearer(key), "Accept": "application/json",
                                    "User-Agent": "Gamma/model-catalog", **headers})


class Protocol:
    """One wire protocol. Subclasses set the class attributes and override
    what their provider does differently; the defaults are the common
    OpenAI-shaped behaviour (a bearer key, GET {base}/v1/models)."""

    id = ""
    label = ""
    auth = "key"         # "oauth": the entry holds sign-in tokens, refreshed by ``oauth``
    # The sign-in module of an "oauth" protocol (gamma/chatgpt_oauth.py,
    # gamma/gemini_oauth.py): begin / status / redeem, the sign-in in
    # progress (routers/ai.py), needs_refresh(oauth), and refresh(oauth) ->
    # the new oauth dict, None when the grant is refused, or raises
    # chatgpt_oauth.RefreshUnavailable when there was no verdict.
    oauth = None
    entry_name = ""      # a sign-in's: the name its new entry gets when the user gives none
    # A sign-in's fields beyond its callback, which the form asks for and
    # ``oauth.redeem`` takes by name (the Gemini sign-in's Google Cloud project).
    signin_fields: tuple = ()
    entry = True         # an entry may name it (False: a variant another protocol switches to)
    native_pdf = True    # the provider takes the PDF file itself, not only extracted text
    local_models = ()    # static listing for a wire without an HTTP catalog
    streams_only = False # the reply always arrives as SSE, even for a caller that wants it whole
    # The connect form's API-key field: what the provider's keys look like
    # (the placeholder) and where to make one. Only for the provider's own
    # endpoint — a custom base URL on the same wire shows neither.
    key_placeholder = ""
    key_url = ""
    # A sentence the connect dialog shows under the protocol's card (the
    # Gemini sign-in's terms warning); a protocol with one is left off the
    # chat's setup card.
    note = ""
    # The speed tiers this wire can ask for: canonical name (SPEED_ORDER) ->
    # the value it sends. Empty = the wire has no speed control.
    speeds: dict = {}
    # What one picture costs in prompt tokens on this wire, for the window
    # estimate (ai_context.prompt_tokens). Every picture is normalized to
    # RENDER_MAX_SIDE px first (gamma/ai_pictures.py), so one number per
    # wire is a fair bound: Anthropic's pixels/750 caps near 1,600 at that
    # size; the OpenAI wires' tiles come to about half (OPENAI_PICTURE_TOKENS).
    picture_tokens = 1600

    @property
    def base_url(self) -> str:
        """The default endpoint (config.AI_BASE_URLS)."""
        return AI_BASE_URLS.get(self.id, "")

    # --- chat --------------------------------------------------------------

    def tool_wire(self, conf) -> "Protocol":
        """The adapter a call with tools goes over: this one, unless the
        protocol switches to a sibling wire for tool calls (OpenAIChat)."""
        return self

    def wire(self, conf, tools=None) -> "Protocol":
        """The adapter a call actually goes over: ``tool_wire`` when it
        carries tools, else this one."""
        return self.tool_wire(conf) if tools else self

    def request(self, conf, messages, system, model, pdf_b64s=None, effort="",
                max_tokens=8192, images=None, stream=False, tools=None,
                cache_key="", speed="") -> URLRequest:
        """The provider call. ``cache_key`` names the conversation (one
        opaque id per chat) for the provider's prompt cache: the wires that
        take a routing hint send it, the others ignore it. ``speed`` is a
        SPEED_ORDER name, sent as this wire's own value (``speed_value``) and
        left out when the wire can't ask for it. A tool spec with a
        ``hosted`` entry is the provider's own tool (hosted_web_search) and
        goes out as that entry."""
        raise NotImplementedError

    def speed_tiers(self, conf) -> list:
        """The speed tiers an entry may be asked for when its model listing
        names none (``listed_speeds``), in SPEED_ORDER: the wire's own, which
        a wire that only has them on the provider's own endpoint narrows."""
        return [name for name in SPEED_ORDER if name in self.speeds]

    def speed_value(self, speed) -> str:
        """A SPEED_ORDER name as this wire's own value, "" when it has none
        for it — then the request leaves the field out."""
        return self.speeds.get(speed or "", "")

    def hosted_web_search(self, conf, site="") -> dict | None:
        """The provider's own web-search tool on this wire, as the tools
        entry to send (limited to ``site``, a bare domain, when one is
        given), or None when it has none. A stream that used it yields
        ``("web_searched", {"error": ""})`` as a search runs, with the
        provider's error code instead when one failed, and ``("web_sources",
        [{url, title, date?}])`` for the pages it found — an empty list when
        it listed its results and there were none (``date``: the provider's
        own date of the page, when it gives one).
        gamma/search_services.py runs the search."""
        return None

    def reply_text(self, data) -> str:
        """The reply text of a non-streamed response body."""
        raise NotImplementedError

    def stop_reason(self, data) -> str:
        """The stop reason of a non-streamed response body, as the wire names
        it ("" when it names none); ``truncated_stop`` says whether it means
        the output cap cut the reply off."""
        return ""

    def usage(self, raw) -> dict | None:
        """The provider's token report as ``{input, output, cache_read,
        cache_write}``: ``input`` is the whole prompt as the provider counted
        it, ``cache_read`` / ``cache_write`` the parts of it that came from /
        went to the prompt cache. None when the object carries no counts.
        The report a turn ends with (``read_reply``, ``events``) also carries
        ``speed`` — the SPEED_ORDER name of the tier the provider says it
        served the turn at, "" for its usual routing (``served_speed_name``)
        — when the provider said; a turn it said nothing about has no such
        key, and the caller keeps the speed it asked for."""
        raise NotImplementedError

    def served_speed(self, data) -> str | None:
        """The tier a non-streamed response body says it was served at, as
        ``served_speed_name`` reads it: None when the body names none (the
        default — a wire without service tiers)."""
        return None

    def read_reply(self, response, on_usage=None, on_stop=None) -> str:
        """The full reply text of an open response; ``on_usage`` hears the
        token counts when the provider reports them (with the served
        ``speed`` when it named one — ``usage``), and ``on_stop`` the
        provider's stop reason when it gave one."""
        if self.streams_only:
            parts = []
            for kind, data in self.events(response):
                if kind == "text":
                    parts.append(data)
                elif kind == "usage" and on_usage:
                    on_usage(data)
                elif kind == "stop" and on_stop:
                    on_stop(data)
            return "".join(parts)
        data = json.loads(response.read())
        stop = self.stop_reason(data)
        if stop and on_stop:
            on_stop(stop)
        usage = self.usage(data.get("usage"))
        speed = self.served_speed(data)
        if usage and speed is not None:
            usage["speed"] = speed
        if usage and on_usage:
            on_usage(usage)
        return self.reply_text(data)

    def events(self, response):
        """Yield ``("text", delta)``, ``("tool", {id, name, arguments})`` and
        ``("tool_delta", {id, name, json})`` events from a streamed reply,
        and ``("reasoning", {wire field: value})`` before the tool calls
        when the wire reports the model's thinking (the agent loop keeps it
        on the assistant turn it replays). A
        ``tool_delta`` carries the tool call's arguments as streamed SO FAR
        (raw, possibly truncated JSON — ai_client.partial_json_object) so a
        consumer can preview a long argument while the model is still
        writing it; the ``tool`` event with the parsed arguments always
        follows. A last ``("usage", {...})`` event reports the turn's token
        counts when the provider sent them (plus the served ``speed`` when
        it named one — ``usage``), and ``("stop", reason)`` the provider's
        stop reason (``truncated_stop`` says whether it means the reply was
        cut off). A call with the hosted search tool also yields its
        ``web_searched`` and ``web_sources`` events (hosted_web_search).
        Raises on a fully empty response (neither text nor tool calls) with
        the stop reason attached."""
        state = {"got": False, "stop": "", "usage": None}
        seen = False
        for event in self.sse(response):
            seen = True
            for out in self.stream_event(event, state):
                state["got"] = state["got"] or out[0] in ("text", "tool")
                yield out
        for out in self.stream_end(state):
            state["got"] = state["got"] or out[0] == "tool"
            yield out
        if state["usage"]:
            if state.get("speed") is not None:
                state["usage"]["speed"] = state["speed"]
            yield ("usage", state["usage"])
        if state["stop"] and state["got"]:
            yield ("stop", state["stop"])
        if not state["got"] and not seen:
            raise NotAnAIStream("the endpoint answered without any AI stream events — check the connection's base URL")
        if not state["got"]:
            raise RuntimeError(f"empty response (stop reason={state['stop'] or 'unknown'} — {EMPTY_REPLY_HINT})")

    def sse(self, response):
        """The parsed events of a streamed reply: one per ``data:`` line
        (``sse_json``), or by the standard's rule where a wire needs it."""
        return sse_json(response)

    def stream_event(self, event, state):
        """The events one parsed SSE event yields; ``state`` is the stream's
        scratch dict (``stop``, ``usage`` and ``speed`` — ``note_speed`` —
        are read at the end)."""
        raise NotImplementedError

    def stream_end(self, state):
        """Events owed once the stream ends (tool calls announced piecewise)."""
        return ()

    # --- models ------------------------------------------------------------

    def models_request(self, conf) -> URLRequest:
        """The provider's model listing — also the free way to check a
        credential (it 401s on a dead key without spending tokens)."""
        return bearer_json_request(api_url(conf["base_url"], "/models"), conf["api_key"])

    def models(self, data, conf) -> list:
        """The chat models of a listing body as ``[{id, context_window,
        efforts, speeds, images, price}]`` (0 = the listing names no window,
        efforts / speeds None = it names no effort levels / speed tiers —
        listed_efforts, listed_speeds; images None = it doesn't say whether
        the model reads pictures — listed_images; price None = it names
        none, False = one that varies — listed_price), in the order to
        offer them."""
        rows = [r for r in (data.get("data") or []) if isinstance(r, dict) and r.get("id")]
        found = {}
        for row in rows:
            found.setdefault(str(row["id"]), row)
        return [{"id": mid, "context_window": listed_window(found[mid]),
                 "efforts": listed_efforts(found[mid]), "speeds": listed_speeds(found[mid]),
                 "images": listed_images(found[mid]), "price": listed_price(found[mid])}
                for mid in sorted(found)]

    def ping_request(self, conf) -> URLRequest:
        """The free credential check behind the login connection check."""
        return self.models_request(conf)

    def catalog_hints(self, conf) -> list:
        """Names that pick this entry's provider among models.dev's listings
        of one model: by default the endpoint's host, plus the models.dev
        key a named service gives (``catalog``: dashscope.aliyuncs.com
        names no "alibaba")."""
        host = urllib.parse.urlparse(conf.get("base_url") or "").hostname or ""
        catalog = (service_of(conf) or {}).get("catalog")
        return [host, catalog] if catalog else [host]

    # --- account and extras --------------------------------------------------

    # A subscription quota of the protocol's own to show. API-key protocols
    # have none that is portable: they bill per token, behind each vendor's
    # own billing API, and a subscription's key gets its reader from its
    # service preset (ai_protocols.quota_reader).
    has_account_usage = False

    def account_usage_request(self, conf) -> URLRequest:
        raise NotImplementedError

    def account_usage(self, data) -> dict:
        """``{plan_type, windows: [{name, used_percent, remaining_percent,
        window_seconds, reset_at}], credits}`` from the quota response."""
        raise NotImplementedError

    def refusal(self, status: int) -> str:
        """What an HTTP ``status`` from the quota endpoint means when it is
        the plan refusing the key rather than a dead credential ("": none
        does; ai_protocols.quota's readers word theirs)."""
        return ""

    def transcription(self, conf) -> int:
        """Speech-to-text through this entry: 0 no, 1 maybe (a compatible
        server may implement it), 2 yes."""
        return 0

    def transcription_request(self, conf, model, language, filename, content_type, audio, *,
                              timestamps=False) -> URLRequest:
        """The speech-to-text upload (``language`` "" = auto-detect).
        ``timestamps``: ask for the text in timed segments
        (``transcript_segments``), where the model can give them."""
        raise NotImplementedError

    def transcript(self, data) -> str:
        """The text of a transcription response."""
        raise NotImplementedError

    def transcript_segments(self, data) -> list[dict]:
        """A transcription response as ``[{start, end, text}]``, seconds into
        the audio; an answer without segments is one from 0 (``end`` None),
        none when it holds no text."""
        text = self.transcript(data)
        return [{"start": 0, "end": None, "text": text}] if text else []


def multipart_body(fields: dict, filename: str, content_type: str, data: bytes):
    """Encode fields + one file as multipart/form-data (urllib has no helper)."""
    boundary = secrets.token_hex(16)
    parts = []
    for name, value in fields.items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    parts.append(
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        f"Content-Type: {content_type}\r\n\r\n".encode() + data + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"
