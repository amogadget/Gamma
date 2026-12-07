"""AI chat, provider settings, model discovery, and the subscription sign-in routes."""

import hashlib
import ipaddress
import json
import queue
import re
import sqlite3
import threading
import time
import urllib.error
from typing import Any, Literal
from urllib.request import urlopen

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from .. import (agent_changes, agents, ai_catalog, ai_permissions, ai_pictures, ai_protocols, ai_steer, ai_usage,
                chatgpt_oauth, fetch_handoff, net_proxy, pdf_ocr, search_services, skills, translate_engines)
from ..ai_client import (
    Alarm,
    CallRefused,
    UpstreamError,
    add_usage as _add_usage,
    call_ai as _call_ai,
    check_allowance as _check_allowance,
    failure_kind,
    open_ai as _open_ai,
    protocol as _protocol,
    read_reply as _read_reply,
    sse_events as _sse_events,
    upstream_detail as _upstream_detail,
    wire_protocol as _wire_protocol,
)
from ..ai_agent import AgentLoop, ApprovalGate, Conversation, Helper, PaperWait
from ..ai_tools.base import READ_CHARS_MAX
from ..ai_tools.prompt import AGENT_PROMPT, CITATION_PROMPT, agent_system
from ..ai_tools.registry import (
    DATED_TOOLS,
    PICTURE_TOOLS,
    agent_tools,
    available,
    replayed,
    tool_states,
)
from ..ai_context import (
    MAX_INK_SELECTION_BYTES,
    MAX_INK_SELECTIONS,
    MAX_NOTE_SELECTIONS,
    MAX_SELECTIONS,
    MIN_PASSAGE_BUDGET,
    build_messages as _build_messages,
    context_markdown,
    gather_inputs as _gather_inputs,
    ink_selection_bytes,
    passage_budget,
    pdf_path as _pdf_path,
    prompt_tokens,
    render_selection_crop,
    request_note_selections,
)
from ..ai_permissions import permission_state
from ..ai_protocols import DEFAULT_MAX_TOKENS
from ..ai_protocols.base import reasoning_text, truncated_stop
from ..ai_protocols.claude_private import MODEL_IDS as CLAUDE_MODEL_IDS
from ..ai_protocols.claude_private import PROVIDER_ID as CLAUDE_PROVIDER_ID, PrivateClaude
from ..ai_roles import ModelUnavailable, import_roles, resolve_model as _resolve_model, set_roles
from ..ai_settings import (
    MAX_MODELS_LEN,
    MAX_NAME_LEN,
    MAX_PROVIDERS,
    MAX_TOOL_REASON,
    ai_runtime,
    billing_of,
    chat_connection,
    clear_refresh_backoff,
    entry_base_url,
    entry_models,
    forget_tool_check,
    is_oauth_protocol as _is_oauth_protocol,
    is_server_id,
    key_optional,
    load_provider_entries,
    load_server_ai,
    mask_entry,
    missing_picks,
    new_key_entry,
    new_provider_id,
    own_entries,
    private_claude_linked,
    protocol_choices,
    provider_label,
    renew_rejected,
    require_ai_runtime,
    save_tool_check,
    server_entries_for,
    shared_allowance,
    stored_tool_check,
    transcriber_for,
    transcriber_of,
    update_entry,
    update_provider_entries,
)
from ..auth import (can_comment, can_write, is_token, link_ratelimit, require_personal_user_id, require_user_id,
                    require_ws, require_ws_writer)
from ..blocks_store import PATH_SEP, folder_path, page_root_id
from ..db import CLAUDE_ACCOUNT_PREF_KEY, connect_data_db, connect_pages_db, get_pref, page_now, set_pref
from ..local_agents import claude_model_versions, claude_private_client as claude_worker
from ..logbuf import log
from ..pdf_text import extract_text
from ..search.index import doc_info
from ..textnorm import INDEX_VERSION
from .uploads import LINK_UPLOADS_PER_5_MIN

router = APIRouter(prefix="/api", tags=["ai"])

# Reasoning-depth values the wire protocols take (Anthropic
# output_config.effort / OpenAI reasoning_effort), lowest first — the order
# chat/modelPrefs.js mirrors. Only sent when the user picks one, and the chat
# offers each model just the levels it takes (GET /ai/model-info).
EFFORT_ORDER = ("none", "minimal", "low", "medium", "high", "xhigh", "max")
EFFORT_LEVELS = set(EFFORT_ORDER)
# Offered for a model whose levels no source knows.
FALLBACK_EFFORTS = ["low", "medium", "high"]
# The service tier a call may ask for (Anthropic's fast mode, OpenAI's and
# Codex's service tiers), as the canonical names the wires map to their own
# values. The chat offers each model just the tiers it has (GET
# /ai/model-info) and sends nothing unless the user picked one.
SPEED_LEVELS = set(ai_protocols.SPEED_ORDER)


class AIChatRequest(BaseModel):
    prompt: str
    # Context is PAGES from the user's knowledge base: `pages` (several — a
    # report across pages) or, when empty, the one page of `page_id` (the
    # open page; its PDF, if any, is derived server-side from its document,
    # documents.model.page_document). `doc_id` is the compatibility input:
    # it resolves to the page carrying that PDF (blocks_store.page_for_doc)
    # and does nothing when no page does — send `page_id`; nothing new may
    # depend on `doc_id`.
    doc_id: str = ""
    history: list = Field(default_factory=list)  # [{role: "user"|"ai", text: str}, ...]
    model: str = ""       # model registry id ("provider:model") from /ai/models
    # The conversation's key (the chat bucket: a page id, a folder id or
    # "home"), hashed with the account and workspace into the
    # provider's prompt-cache routing hint — never sent as it is.
    chat_key: str = ""
    # PDF passages the user selected — focus the answer on them:
    # `selections` = [{text, page (1-based, where the viewer saw it start),
    # box ([x0, y0, x1, y1] fractions of that page, top-left origin)}]
    # (ai_context.request_selections). What the question quotes of them
    # shares `context_char_limit` (ai_context.passage_budget).
    selections: list = Field(default_factory=list, max_length=MAX_SELECTIONS)
    # What the user pointed the message at inside the NOTES: the block their
    # cursor is on (the agent's "this block"), blocks they attached as chips
    # (ids — resolved server-side to id-labelled text so the agent can edit
    # them), and note text they selected — exact source ranges
    # [{block_id, from, to, text}], which edit_block mode "selection" rewrites
    # without touching the rest of the block (ai_context.request_note_selections).
    focus_block_id: str = ""
    context_blocks: list = Field(default_factory=list)
    note_selections: list = Field(default_factory=list, max_length=MAX_NOTE_SELECTIONS)
    # Handwriting the user selected on a page (the selection menu's
    # Transcribe on part of a group): [{page_id, block_id, space, strokes}],
    # one group's selected strokes as the client holds them, saved or not,
    # drawn where they lie for the model (ai_context.request_ink_selections).
    # At most MAX_INK_SELECTIONS groups and MAX_INK_SELECTION_BYTES of
    # compact JSON together: past either the request is refused (422).
    ink_selections: list = Field(default_factory=list, max_length=MAX_INK_SELECTIONS)

    @field_validator("ink_selections")
    @classmethod
    def _ink_selections_size(cls, value):
        if ink_selection_bytes(value) > MAX_INK_SELECTION_BYTES:
            raise ValueError(f"the selected handwriting is over {MAX_INK_SELECTION_BYTES // 1024} KB")
        return value
    attach_pdf: bool = False  # send the PDF itself instead of extracted text
    effort: str = ""      # reasoning effort; empty = provider default (param omitted)
    speed: str = ""       # service tier (ai_protocols.SPEED_ORDER); empty = the provider's usual
    system: str = ""      # custom system prompt; empty = built-in default
    pages: list[str] = Field(default_factory=list, max_length=7)  # open page + up to six references

    @field_validator("pages")
    @classmethod
    def _unique_pages(cls, pages):
        return list(dict.fromkeys(str(page) for page in pages if page))
    # Also include the user's highlights + notes for pages that carry a PDF
    # (a page without one is its notes — they always go).
    include_notes: bool = False
    # The pictures that go with this message (gamma/ai_pictures.py): stored
    # ones ({kind, url, width, height}) and regions of PDF pages ({kind:
    # "area"|"view", page_id, page, box, ink?}); an older client's data URLs
    # are still read. `max_pictures` is the budget they and the context's
    # own pictures share (Settings → AI → Chat → "Pictures per message").
    images: list = Field(default_factory=list)
    max_pictures: int = Field(default=ai_pictures.DEFAULT_BUDGET, ge=1, le=ai_pictures.MAX_BUDGET)
    files: list = Field(default_factory=list)  # uploaded PDFs as {name, data} data URLs
    stream: bool = False  # NDJSON stream of {"delta": …} lines instead of one JSON body
    # Agent chat (gamma/ai_tools/): agent_scope declares what this chat's
    # tools reach — "folder" (the home/folder view; `folder` is the folder's
    # id, "" = library root) or "page" (the per-page chat; `page_id` is the
    # focused page — read tools + note editors). "" = plain chat (page_id
    # still names the context page). Every tool call comes back as an
    # {"action": …} NDJSON line alongside the text deltas.
    # `permissions` is the Settings → AI → Tools & permissions → Tools map, one state per
    # permission ({list, read, …, rename, move, block_edit} → "allow" /
    # "ask" / "off", gamma/ai_permissions.py; a key left out allows reading
    # and asks before a change) — everything off degrades to a plain chat.
    # `granted` names the permissions this conversation allowed on an
    # approval card ("Allow in this chat"): they run without asking.
    # agent_system overrides the base agent prompt (the
    # scope/permission lines are always appended); tool_rounds overrides the
    # agent round budget and read_char_limit the per-read_page-call document
    # text cap (both 0 = server default). tool_rounds_unlimited (Settings →
    # AI → Tools & permissions › Replies, Tool rounds' Unlimited) lifts the round limit
    # and the per-message change limit (ai_agent.AgentLoop ``unbounded``), for
    # a streamed reply only — Stop is what ends it — and on a shared AI
    # connection only under a daily allowance or for an administrator.
    agent_scope: str = ""
    folder: str = ""
    page_id: str = ""
    permissions: dict = Field(default_factory=dict)
    granted: list[str] = Field(default_factory=list, max_length=32)
    agent_system: str = ""
    tool_rounds: int = Field(default=0, ge=0, le=100)
    tool_rounds_unlimited: bool = False
    read_char_limit: int = Field(default=0, ge=0, le=READ_CHARS_MAX)
    # How save_paper stores a paper — the Reading choices the reply's Save to
    # library also uses: {allow_oa, save_copy, fetch_metadata}, missing = on.
    paper_save: dict = Field(default_factory=dict)
    # Whether a fetch a publisher blocked waits in this reply for the PDF the
    # user's browser can get (gamma/ai_agent.PaperWait). False is the "don't
    # wait in this chat" the card's Skip offers: the reply ends and the card
    # stays under it.
    paper_wait: bool = True
    # Whether the client acts on the tools that work in the app: it shows a
    # page show_page names and downloads a file export starts (App.jsx
    # handleAgentEvent). An older client, a script or a token sends none.
    shows_pages: bool = False
    # Whether read_paper is offered: a long document is read by a helper on
    # the same connection, and the chat carries its answer instead of the
    # document (Settings → AI → Tools & permissions → "Read long papers with a helper").
    delegate_reads: bool = True
    context_char_limit: int = Field(default=60000, ge=100, le=1_000_000)
    multi_context_char_limit: int = Field(default=120000, ge=100, le=1_000_000)
    # The skills this message runs ("/name" mentions in it, docs/dev/skills.md):
    # [{id, name, args}], `args` the text after each one's mention; `prompt`
    # keeps the mentions. Their instructions are rendered from the account's
    # catalog by id (gamma/skills.py turn_text), as they are for a history
    # item's; an id the catalog no longer holds is a 400 with kind "skill"
    # (_chat_prompt). A tab from before several sends one, `skill`, its
    # mention cut off `prompt`: read as that one with the mention put back
    # (skills.of_message), so it never runs the text without them.
    skills: list | None = None
    skill: dict | None = None

    @model_validator(mode="after")
    def _skills_run(self):
        self.skills, self.prompt = skills.of_message({"skills": self.skills, "skill": self.skill, "text": self.prompt})
        return self


def resolve_effort(requested: str) -> str:
    requested = (requested or "").strip().lower()
    return requested if requested in EFFORT_LEVELS else ""


def resolve_speed(requested: str) -> str:
    requested = (requested or "").strip().lower()
    return requested if requested in SPEED_LEVELS else ""


def _sent_speed(speed: str, rt: dict, entry: dict, tools) -> str:
    """The speed the call's wire actually asks the provider for: the
    requested tier when the wire has it on this endpoint (``Protocol.
    speed_tiers`` — an OpenAI-compatible server or a service speaking
    Anthropic's API elsewhere is never sent one), else "" — the usual
    routing, which is what the reply then reports rather than a tier
    nobody was asked for."""
    conf = rt["providers"].get(entry["provider"]) or {}
    if not speed or not conf:
        return ""
    return speed if speed in ai_protocols.get(_wire_protocol(rt, entry, tools)).speed_tiers(conf) else ""


def _served_speed(answered: dict, usage) -> bool:
    """Take the tier a provider turn was served at off its token report
    (the ``speed`` ``Protocol.events`` / ``read_reply`` put there, "" = the
    usual routing) and make it the reply's ``speed``; the report goes on
    without the key (the ``usage`` line is counts only). True when the
    reply's speed changed — the stream then re-sends its ``model`` line.
    A turn the provider said nothing about keeps the speed asked for.
    Over an agent reply's rounds the last report wins."""
    if not isinstance(usage, dict) or "speed" not in usage:
        return False
    served = usage.pop("speed")
    if served is None or served == answered["speed"]:
        return False
    answered["speed"] = served
    return True


def _served_reply_model(answered, usage):
    changed = _served_speed(answered, usage)
    if not isinstance(usage, dict):
        return changed
    actual = usage.pop("resolved_model", None)
    if claude_model_versions.valid(actual) and answered.get("resolved_model") != actual:
        answered.update(name=claude_model_versions.label(actual), resolved_model=actual)
        return True
    return changed


def failure_detail(error: Exception, what: str = "AI call failed") -> str:
    """The error line a stream ends with: a call Gamma refused (a used-up
    shared allowance, too many calls at once) says so in its own words (the
    429's detail) and so does a model no longer offered (its kind,
    ``model_unavailable``, goes beside it: _failure_info); anything else is
    "<what>: <error>"."""
    return error.detail if isinstance(error, (CallRefused, ModelUnavailable)) else f"{what}: {error}"


def _failure_info(error: Exception, rt: dict | None = None, entry: dict | None = None) -> dict:
    """What the chat shows a failure as, beside the raw ``detail`` string
    (which already names an upstream status, "upstream 529: …"): its
    ``kind`` (ai_client.failure_kind) and the connection it went through
    (``provider_id``, ``provider_name``, ``provider_auth`` = "key" |
    "oauth") so the error card can name it and open its settings."""
    info = {"kind": failure_kind(error)}
    conf = (rt or {}).get("providers", {}).get((entry or {}).get("provider"))
    if conf:
        info.update(provider_id=entry["provider"], provider_name=conf.get("name") or "",
                    provider_auth=ai_protocols.of(conf).auth)
    return info


def _failure_response(status: int, detail: str, info: dict) -> JSONResponse:
    """An HTTP error whose body carries the failure's kind next to its
    ``detail`` (still a plain string, as every other error's)."""
    return JSONResponse(status_code=status, content={"detail": detail, **info})


def _search_index_status(ws: str, doc_id: str) -> dict:
    """Whether the search index covers this doc — same rules as
    /api/metadata/status (ver mismatch = stale, re-indexed lazily)."""
    try:
        with connect_data_db(ws) as conn:
            info = doc_info(conn, doc_id)
    except sqlite3.OperationalError:
        info = None  # the index is busy
    return {"indexed": bool(info and info["ver"] == INDEX_VERSION),
            "index_stale": bool(info and info["ver"] != INDEX_VERSION)}


def _ocr_status(ws: str, doc_id: str) -> dict:
    """``{"ocr": {recognized, scanned, at}}`` when some page of the doc
    reads words recognized from its picture (gamma/pdf_ocr.py): how many
    pages do (a page the recognition found no real text on, read as no
    text, not among them: ``pdf_ocr.live_counts``), how many are scans or
    pictures, when it was last applied; ``{}`` when none does."""
    found = pdf_ocr.state(ws, doc_id)
    if not found or not found["recognized"]:
        return {}
    words, _empty = pdf_ocr.live_counts(ws, doc_id, found["recognized"])
    if not words:
        return {}
    return {"ocr": {"recognized": words, "scanned": found["scanned"], "at": found["at"]}}


# Sync def: extraction runs in the threadpool (PyMuPDF stops at the sample cap).
@router.get("/pdf-text-status")
def pdf_text_status(doc_id: str, request: Request, preview: int = 0):
    """Whether a doc's PDF yields extractable text and whether the search
    index covers it. Feeds the metadata popover's health rows — a
    scanned/image-only PDF is why AI answers blind and metadata lookups come
    up empty. The text is what every reader reads, the words recognized
    from a scanned page's picture included, and ``ocr``, present when some
    page reads such words (a page recognized without any does not count),
    says so (``_ocr_status``: the PDF file itself does not hold them).
    `preview` > 0 additionally returns that many
    characters of the text itself (capped)."""
    ws = require_ws(request)
    preview = min(max(preview, 0), 20000)
    index = {**_search_index_status(ws, doc_id), **_ocr_status(ws, doc_id)}
    pdf_path = _pdf_path(ws, doc_id)
    if not pdf_path:
        return {"found": False, "ok": False, "chars": 0, **index}
    try:
        text = extract_text(str(pdf_path), preview or 4000)
        stripped = text.strip()
        out = {"found": True, "ok": len(stripped) >= 50, "chars": len(stripped), **index}
        if preview:
            out["text"] = text[:preview]
        return out
    except Exception as e:
        log.warning(f"[pdf-text-status] {e}")
        return {"found": True, "ok": False, "chars": 0, **index}


# A picture with handwriting changes as the user writes: the browser keeps
# it briefly; a page without is as stable as the PDF file (content-hash name).
_PICTURE_CACHE = "private, max-age=86400"
_INK_PICTURE_CACHE = "private, max-age=60"


def _region_box(box: str):
    """The ``box`` query of a picture route as page fractions, or None for
    a whole page; 400 for anything else."""
    if not box:
        return None
    parsed = ai_pictures.parse_box(box.split(","))
    if parsed is None:
        raise HTTPException(status_code=400, detail="invalid box")
    return parsed


# Sync def: PyMuPDF renders in the threadpool.
@router.get("/ai/selection-crop/{doc_id}")
def selection_crop(doc_id: str, request: Request, page: int, box: str):
    """The picture of a selected region a chat message sent the model, drawn
    again from the page and crop box saved on the reply's context report
    (``selection.passages[].box``, ``x0,y0,x1,y1`` page fractions) so the
    chat can show it. A document's file never changes under its id, so the
    picture caches."""
    ws = require_ws(request)
    if not doc_id or not all(c in "0123456789abcdef" for c in doc_id):
        raise HTTPException(status_code=400, detail="invalid document id")
    region = _region_box(box)
    if region is None or page < 1:
        raise HTTPException(status_code=400, detail="invalid box")
    path = _pdf_path(ws, doc_id)
    image = render_selection_crop(path, page, region) if path else None
    if not image:
        raise HTTPException(status_code=404, detail="not found")
    return Response(image[0], media_type=image[1], headers={"Cache-Control": _PICTURE_CACHE})


@router.post("/ai/pictures")
def ai_picture_upload(request: Request, file: UploadFile = File(...)):
    """Store a picture for the chat (a paste, a drop, a picked file),
    normalized to the model's size (gamma/ai_pictures.py ``store_picture``:
    the longer side at most 1568 px, JPEG unless small or translucent) under
    its content hash in the workspace's uploads → ``{url, width, height,
    size, already_existed}``. The message keeps the URL; the file is a
    stored upload like a note's picture (counted by the upload GC through
    the chat's reference, gamma/upload_gc.py). Writers only: a picture
    counts against the workspace's storage."""
    ws = require_ws_writer(request)
    link_ratelimit(request, "upload", LINK_UPLOADS_PER_5_MIN, 300)  # the editor's image uploads' bucket and rate
    data = file.file.read(ai_pictures.STORED_MAX_BYTES + 1)
    if len(data) > ai_pictures.STORED_MAX_BYTES:
        raise HTTPException(status_code=413, detail="picture too large")
    stored = ai_pictures.store_picture(ws, data, file.content_type or "")
    if not stored:
        raise HTTPException(status_code=400, detail="not a picture this server can read")
    return stored


# Sync defs: PyMuPDF renders in the threadpool.
@router.get("/ai/page-image/{page_id}")
def page_image(page_id: str, request: Request, page: int, box: str = "", ink: int = 0):
    """A PDF page of the page ``page_id`` as a picture, or its region
    ``box`` (``x0,y0,x1,y1`` page fractions), with the user's handwriting
    written on it when ``ink=1``, over the pictures and text boxes placed on
    it, as the page shows them — what a reply's view chip expands to, what
    a region attached to a message shows in the composer and the bubble,
    and what the model embeds (``![p. N](/api/ai/page-image/…)``) to show
    the user a page it looked at. For a page whose document is a picture,
    the picture itself or its region (``ai_pictures.image_region``; ``page``
    is 1, any other is 404 "no such page"). 404 "not found" for a page with
    neither a PDF nor a picture here. Any workspace member."""
    ws = require_ws(request)
    if page < 1:
        raise HTTPException(status_code=400, detail="invalid page")
    region = _region_box(box)
    with connect_pages_db(ws) as conn:
        image, total = ai_pictures.render_region(ws, conn, page_id, page, region, ink=bool(ink))
    if image is None:
        raise HTTPException(status_code=404, detail="no such page" if total else "not found")
    return Response(image[0], media_type=image[1],
                    headers={"Cache-Control": _INK_PICTURE_CACHE if ink else _PICTURE_CACHE})


@router.get("/ai/ink-image/{block_id}")
def ink_image(block_id: str, request: Request, area: str = "ink"):
    """The user's handwriting as a picture — the one ``view_ink`` shows the
    model (gamma/ink_view.py): a group cropped to its strokes, or with
    ``area=page`` the whole page or sheet with all its handwriting. Any
    workspace member."""
    from ..ink_view import picture as ink_picture

    ws = require_ws(request)
    with connect_pages_db(ws) as conn:
        page_id = page_root_id(conn, block_id)
        shown = ink_picture(ws, conn, block_id, page_id, whole=area == "page") if page_id else {"error": "no such block"}
    if shown.get("error") or not shown.get("image"):
        raise HTTPException(status_code=404, detail="not found")
    image = shown["image"]
    return Response(image[0], media_type=image[1], headers={"Cache-Control": _INK_PICTURE_CACHE})


# The grounding clause is deliberate: a PDF's text below this prompt is
# usually a small head excerpt of a long paper, and without being told so the
# model answers detail questions from its memory of similar papers — inventing
# plausible, wrong numbers and attributing them to the user's paper. Scoped to
# claims ABOUT the pages and their documents, so background explanations
# still work.
_SYSTEM_PROMPT = (
    "You are a research assistant working inside the user's knowledge base in Gamma: "
    "pages of nested notes, some of which carry a document (a PDF or a text file: a paper, "
    "a book, lecture notes, a LaTeX source). The context you are given is one or more of "
    "those pages — each with its title, properties, the user's own notes and highlights, "
    "and, for a page with a PDF, either the PDF file itself (attached to the conversation's "
    "first message) or the document's extracted text, for a page with a text file its "
    "numbered lines; either is usually an EXCERPT, not the "
    "whole document. Anything you state as being in THESE pages or their documents — "
    "a number, a parameter, a method, a result — must come from text you have actually "
    "read here. Never fill such a gap from your knowledge of similar papers: a value "
    "you half-remember from elsewhere is worse than no answer. If the text you have "
    "does not contain it, say so plainly (and look it up first if you have tools). "
    "General background the user asks you to explain is fine to answer from your own "
    "knowledge — just make clear it is background, not something these pages state. "
    "Be concise; when you cite a specific value from a PDF, give its PDF page number, "
    "from a text file its line number, and say when something comes from the user's "
    "notes rather than the document.")

# Appended to every chat request, built-in or custom prompt, document or
# not: what the reply view draws, so the model knows a figure is an option.
# Both fences render inline in the reply and in a note it is saved to
# (docs/dev/diagrams.md); any other fence stays a code block.
FIGURE_PROMPT = (
    "Replies render as Markdown with $...$ and $$...$$ math. When a figure explains "
    "something better than prose, include one as a fenced code block: ```mermaid for "
    "a flowchart, sequence, state or class diagram; ```svg for any other drawing (an "
    "energy-level scheme, a geometry, a free-form sketch), holding one complete <svg> "
    "element with a viewBox, built from plain shapes, paths, markers and text with "
    "explicit fill and stroke colors on a white background — no scripts, links, images, "
    "foreignObject or external references, which are stripped. Keep a figure small and "
    "say in the text what it shows. Do not draw when prose or a table says it as well."
)

# Default prompt for AI-based metadata extraction (used when neither an arXiv id
# nor a DOI identifies the paper). Editable per-user in the frontend prompt editor.
METADATA_PROMPT = (
    "You extract bibliographic metadata from the first pages of an academic document. "
    "Reply with ONLY a JSON object (no code fences, no commentary) with these keys: "
    'title (string), authors (list of "First Last" strings, in order), year (string), '
    "venue (journal, conference or proceedings name, the book a chapter is in; \"arXiv\" for "
    "preprints), volume (string), "
    "pages (string, e.g. \"173-179\"), doi (string), arxiv_id (string, e.g. \"1810.11086\"), "
    "publisher (string: a book's publisher, a thesis's university, a report's institution), "
    "isbn (string; books and chapters only, as printed), "
    'kind (string, one of: "journalArticle", "conferencePaper", "preprint", "bookSection" '
    '(a chapter), "book", "thesis", "report", "presentation" (slides), "document" (anything else) — '
    "lecture notes, course materials and problem sets are \"document\"; a textbook or monograph, "
    "however old, is \"book\"). "
    "For a book, title is the book's main title (no subtitle) and year the edition's copyright year. "
    "Use empty strings/lists for anything not stated in the text. Never invent a DOI, arXiv id or ISBN."
)

# Default prompt for the minimal slide-deck citation. Editable in the frontend.
CITE_PROMPT = (
    "The user provides a citation in an arbitrary format (BibTeX, CSL JSON, or plain text). "
    "You return ONLY a minimal, PPT-style citation suitable for a presentation slide, "
    "labeling italic and bold with markdown syntax correctly. Follow these examples exactly:\n"
    "Guo _et al._ arXiv **1810.11086** (2018).\n"
    "Schine _et al._, Nature **565**, 173–179 (2019)\n"
    "Siegman, _Lasers_ (University Science Books, 1986)\n"
    "Use the journal name (abbreviated if long), bold volume, page range, and year in parentheses. "
    "For preprints use the arXiv number in bold. For a book (@book) use the italic title, then the "
    "publisher and year in parentheses. If there is exactly one author, use their surname "
    "without _et al._; for two authors use \"Surname & Surname\"."
)


def _with_facts(rt: dict) -> list:
    """The registry with each model's facts, from the caches alone
    (ai_catalog.facts: never a network wait here; a cold cache gives nulls
    and starts its fetch for the next ask)."""
    out = []
    for m in rt["models"]:
        conf = rt["providers"].get(m["provider"]) or {}
        out.append({**m, **ai_catalog.facts(m["provider"], conf, m["model"], m.get("billing") or "")})
    return out


def _private_claude_session(request: Request) -> bool:
    """Private Claude is available only in the owner's unshared browser session."""
    return not (request.state.is_guest or is_token(request) or request.query_params.get("share"))


def _transcriber(rt: dict) -> dict | None:
    pid = transcriber_of(rt, rt["default"]["id"] if rt["default"] else "")
    return {"provider": pid, "provider_name": rt["providers"][pid].get("name") or ""} if pid else None


# Sync def: ai_runtime may refresh a ChatGPT token (a network round trip).
@router.get("/ai/models")
def ai_models(request: Request):
    user_id = require_user_id(request)
    rt = ai_runtime(user_id, private_chat=_private_claude_session(request))
    return {
        "enabled": rt["enabled"],
        # [{id: "<pid>:<model>", provider, provider_name, model, native_pdf, shared, billing,
        #   tools, tools_reason?, context, images, price}, ...]
        "models": _with_facts(rt),
        "default": rt["default"]["id"] if rt["default"] else "",
        # The model each task uses ({role: {pick, model, state}}), the chat
        # header's favorites, and whether chat still holds step 71's pick.
        "roles": rt["roles"],
        "favorites": rt["favorites"],
        "chat_migrated": rt["chat_migrated"],
        # What names a pick or a favorite no longer offered, by its id
        # ({model, connection}; ai_settings.missing_picks).
        "missing": missing_picks(user_id, rt),
        # Set-up machine-translation engines [{id: "engine:<id>", label}] —
        # the translation picker offers them next to the models.
        "translate_engines": translate_engines.configured(user_id),
        # Offered for a model whose own levels are unknown (/ai/model-info);
        # omitted from a request unless picked.
        "efforts": FALLBACK_EFFORTS,
        # Whether some connection takes dictation (Protocol.transcription —
        # an OpenAI-protocol key; the chat's mic shows only then). The same
        # entries /ai/transcribe picks from, models picked or not.
        "transcribe": any(ai_protocols.of(conf).transcription(conf) for conf in rt["providers"].values()),
        # The connection dictation goes through with the chat model as the
        # hint (ai_settings.transcriber_of), null when none can take it:
        # the Speech to text row of Settings → AI → Models names it.
        "transcriber": _transcriber(rt),
        "default_prompt": _SYSTEM_PROMPT,   # shown in the prompt editor
        "metadata_prompt": METADATA_PROMPT,  # AI metadata-extraction fallback
        "cite_prompt": CITE_PROMPT,          # PPT-style citation generator
        "agent_prompt": AGENT_PROMPT,        # library-agent base role prompt
        # The shared entries' allowance ({limit, used, exhausted}; None when
        # no shared entry applies): the account card's meter.
        "allowance": rt["allowance"],
    }


class ModelRolesRequest(BaseModel):
    # Each a registry id offered, "" for the chat model (translate: or a
    # configured "engine:<id>"); left out = unchanged.
    chat: str | None = None
    metadata: str | None = None
    translate: str | None = None
    ink: str | None = None
    favorites_add: list[str] = Field(default_factory=list, max_length=50)
    favorites_remove: list[str] = Field(default_factory=list, max_length=200)


@router.put("/ai/models/roles")
def ai_model_roles(payload: ModelRolesRequest, request: Request):
    """Set the model some tasks use, and add or remove favorites, in one
    write of the account's ``ai-models`` pref (ai_roles.set_roles): 400
    for a pick not offered or past 50 favorites; a chat pick clears
    ``chat_migrated``. Any account, a guest's too (among the models it may
    use); never a link visitor or an integration token."""
    user_id = require_user_id(request)
    picks = {role: getattr(payload, role) for role in ("chat", "metadata", "translate", "ink")
             if getattr(payload, role) is not None}
    rt = ai_runtime(user_id, private_chat=_private_claude_session(request))
    return set_roles(user_id, rt, {k: v.strip() for k, v in picks.items()},
                     payload.favorites_add, payload.favorites_remove)


class ModelImportRequest(BaseModel):
    # This browser's picks from before they followed the account.
    chat: str = ""
    metadata: str = ""
    translate: str = ""


@router.post("/ai/models/import")
def ai_model_import(payload: ModelImportRequest, request: Request):
    """The client's one-time move of a browser's own picks into the
    account (ai_roles.import_roles): each taken only while the account's
    is unset (chat also while it holds step 71's pick), atomically; a pick
    not offered is skipped. {taken, roles, favorites, chat_migrated}."""
    user_id = require_user_id(request)
    return import_roles(user_id, ai_runtime(user_id, private_chat=_private_claude_session(request)),
                        {"chat": payload.chat.strip(), "metadata": payload.metadata.strip(),
                         "translate": payload.translate.strip()})


# --- Per-user AI provider entries (GUI key management) ------------------------
# OpenAI-platform-style key list: add / edit / remove provider entries. Keys
# are write-only from the client: GET returns a masked hint, never the key.
# Stored under the reserved account-wide `ai-settings` pref in users.db —
# see gamma/ai_settings.py for the security rationale. The server's shared
# entries (managed under /api/admin/ai-providers*) follow as read-only rows.

def _masked_settings(request: Request) -> dict:
    user_id = request.state.user_id
    own = [mask_entry(e) for e in own_entries(user_id)]
    if _private_claude_session(request) and private_claude_linked(user_id):
        own.append({"id": CLAUDE_PROVIDER_ID, "label": PrivateClaude.label, "protocol": PrivateClaude.id,
                    "service": "anthropic", "models": ", ".join(CLAUDE_MODEL_IDS.values()), "billing": "subscription",
                    "oauth_connected": True, "shared": False})
    # Shared rows: only an admin sees their key hint.
    shared = [{**mask_entry(e, hint=request.state.is_admin), "shared": True}
              for e in server_entries_for(user_id)]
    return {
        "providers": own + shared,
        # Feeds the "Add provider" dropdown and the form placeholders
        # (protocols with auth "oauth" = sign-in entries, no API key field)
        # plus the named presets (protocol + endpoint).
        **protocol_choices(),
        "can_edit": not request.state.is_guest,
    }


def _saved_entry(request: Request, user_id: str, provider_id: str) -> dict | None:
    """A saved entry by the id the client knows it by: the account's own,
    or, for an admin only, one of the server's shared entries."""
    if is_server_id(provider_id):
        if not request.state.is_admin:
            return None
        return next((e for e in load_server_ai()["providers"] if e.get("id") == provider_id), None)
    return next((e for e in load_provider_entries(user_id) if e.get("id") == provider_id), None)


def require_key_owner(request: Request) -> str:
    """The id of an account that may keep its own keys and sign-ins (the AI
    connections, the search and translation services). A guest account is a
    throwaway anyone can mint (docs/dev/guests.md): it keeps nothing, keys
    included, and uses the shared entries only."""
    return require_personal_user_id(request, "guest accounts cannot store API keys")


class AIProviderRequest(BaseModel):
    protocol: str = ""      # an API-key key of ai_protocols.PROTOCOLS (required on add)
    name: str | None = None      # display label; "" = service / protocol label
    api_key: str | None = None   # required on add; omitted/empty on edit = keep
    base_url: str | None = None  # "" = protocol default
    models: str | None = None    # comma-separated model names; "" = none offered
    test_model: str | None = None  # model probes use (Test button / login check); "" = first model
    # How its calls are paid for, overriding the connection's own
    # (ai_settings.billing_of): "api", "subscription", "local"; "" = none.
    billing: str | None = None


@router.get("/ai/usage")
def ai_usage_summary(request: Request, period: Literal["week", "month", "year", "all"] = "month",
                     kind: str = ""):
    """Token usage and estimated cost of the signed-in account's AI calls,
    as the providers reported them (ai_usage.summary): the unfiltered
    windows (today, 7 days, 30 days, every row kept) and daily calendar,
    for ``period`` the totals and the split by kind, and the split by model
    of ``kind`` alone ("" = every kind); each counts object split by
    billing. Calls through the
    server's shared entries count here too, and ``allowance`` is their
    24-hour allowance ({limit, used, exhausted}; None when no shared entry
    applies — ai_settings.shared_allowance)."""
    user_id = require_user_id(request)
    if kind and kind not in ai_usage.KINDS:
        raise HTTPException(status_code=400, detail="unknown kind")
    return {**ai_usage.summary(user_id, period, kind), "allowance": shared_allowance(user_id)}


@router.delete("/ai/usage")
def ai_usage_reset(request: Request):
    """Forget the account's usage rows (Settings → AI → Usage → Reset) —
    except the last 24 hours on shared entries, which the allowance counts."""
    user_id = require_user_id(request)
    return {"ok": True, "deleted": ai_usage.clear(user_id)}


@router.get("/ai/settings")
def ai_settings_get(request: Request):
    require_user_id(request)
    return _masked_settings(request)


@router.post("/ai/providers")
def ai_provider_add(payload: AIProviderRequest, request: Request):
    user_id = require_key_owner(request)
    if _is_oauth_protocol(payload.protocol):
        raise HTTPException(status_code=400,
                            detail="sign-in connections are created by signing in — use the Connect button")
    entry = new_key_entry(payload, new_provider_id())

    def add(entries):
        if len(entries) >= MAX_PROVIDERS:
            raise HTTPException(status_code=400, detail="too many providers")
        entries.append(entry)
    update_provider_entries(user_id, add)
    return _masked_settings(request)


def _own_entry(entries: list, provider_id: str) -> dict:
    entry = next((e for e in entries if e.get("id") == provider_id), None)
    if not entry:
        raise HTTPException(status_code=404, detail="provider not found")
    return entry


@router.put("/ai/providers/{provider_id}")
def ai_provider_update(provider_id: str, payload: AIProviderRequest, request: Request):
    # A sign-in entry stays a sign-in entry (name/models remain editable
    # here); shared entries are edited under /api/admin/ai-providers.
    user_id = require_key_owner(request)
    update_provider_entries(user_id, lambda entries: update_entry(_own_entry(entries, provider_id), payload))
    return _masked_settings(request)


@router.delete("/ai/providers/{provider_id}")
def ai_provider_delete(provider_id: str, request: Request):
    user_id = require_key_owner(request)

    def drop(entries):
        entries[:] = [e for e in entries if e.get("id") != provider_id]
    update_provider_entries(user_id, drop)
    return _masked_settings(request)


def _no_credential(entry: dict) -> dict:
    """The in-body failure for an entry ``ai_runtime`` dropped: no key, or a
    ChatGPT sign-in whose refresh failed."""
    return {"ok": False, "auth": True, "kind": "auth",
            "error": "the sign-in expired or was disconnected — sign in again"
            if _is_oauth_protocol(entry.get("protocol"))
            else "entry has no usable credential — set an API key or sign in again"}


# The in-body failure of a sign-in whose token the provider refused while
# its renewal can't reach the identity provider: no verdict on the sign-in.
_RENEWAL_UNREACHABLE = {"ok": False, "auth": False, "kind": "unreachable",
                        "error": "couldn't reach the sign-in service to renew the token — try again"}


def _listing_detail(error: urllib.error.HTTPError) -> str:
    """A settings form's line for a provider's error answer to a listing or
    an inquiry: its status and words, and when it refuses this server's
    network (net_proxy.refused_network), why and the proxy setting."""
    refused = net_proxy.refused_network(error)
    detail = _upstream_detail(error, 200)
    return f"{detail} — {refused}. {net_proxy.REFUSED_HINT}" if refused else detail


def _renewing(user_id: str, provider_id: str, conf: dict, call):
    """``call(conf)``, and once more when the provider answers a sign-in's
    token with a 401 and renewing it (ai_settings.renew_rejected) gives a
    new one, which is set on ``conf`` itself. Raises
    chatgpt_oauth.RefreshUnavailable when the renewal can't reach the
    identity provider: the sign-in may well be fine."""
    try:
        return call(conf)
    except (urllib.error.HTTPError, UpstreamError) as e:
        if e.status != 401 or ai_protocols.of(conf).auth != "oauth":
            raise
        token = renew_rejected(user_id, provider_id, conf["api_key"])
        if not token:
            raise
    conf["api_key"] = token
    return call(conf)


def _probe_model(entry: dict, fallback: str = "") -> str:
    """The model probes go through: the entry's configured test model, else
    the caller's fallback (the client sends its effective metadata model — the
    cheap utility model), else the entry's first model."""
    return ((entry.get("test_model") or "").strip()
            or str(fallback or "").strip()[:100]
            or next(iter(entry_models(entry)), ""))


def _probe_entry(user_id: str, entry: dict, fallback_model: str = "", retry: bool = True,
                 tools_model: str = "") -> dict:
    """One tiny live completion through a saved entry — answers "does this
    credential still work" without waiting for a real chat to 502. The result
    is in-body ({ok, model, latency_ms} / {ok: False, error, auth, kind});
    `auth` marks a broken credential (expired sign-in / rejected key), and
    `kind` is ai_client.failure_kind, or ``no_model`` for an entry with no
    model picked — the UI words the failure by its kind. With
    ``tools_model`` (one of the entry's picked models) it checks whether
    that model calls tools instead (_check_tools, "Check again"), stores
    the verdict and returns it as ``tools`` ({ok, reason, at}); no verdict
    is the usual in-body failure."""
    provider_id = entry.get("id")
    # An explicit probe is an explicit retry: drop the refresh backoff so a
    # ChatGPT entry re-attempts its token refresh now instead of reusing a
    # stale token (``retry`` False: not this caller's to reset).
    if retry:
        clear_refresh_backoff(user_id, provider_id)
    rt = ai_runtime(user_id)
    if provider_id not in rt["providers"]:
        return _no_credential(entry)
    model = tools_model or _probe_model(entry, fallback_model)
    if not model:
        return {"ok": False, "model": "", "auth": False, "kind": "no_model",
                "error": "no model picked — edit the connection and choose one"}
    started = time.time()
    probe_entry = {"provider": provider_id, "model": model}
    row = {**probe_entry, "id": f"{provider_id}:{model}"}  # the registry row _check_tools takes
    verdict = None
    try:
        # Generous cap: reasoning models burn invisible tokens even on "ok".
        # rt's own conf: the call reads a renewed token from rt.
        if tools_model:
            verdict = _renewing(user_id, provider_id, rt["providers"][provider_id], lambda conf: _check_tools(
                rt, row, ai_usage.recorder("test", probe_entry, rt), TOOL_CHECK_TEST_DEADLINE))
        else:
            _renewing(user_id, provider_id, rt["providers"][provider_id], lambda conf: _call_ai(
                [{"role": "user", "content": 'Reply with the single word "ok".'}],
                "", probe_entry, rt, max_tokens=2048, timeout=45,
                on_usage=ai_usage.recorder("test", probe_entry, rt)))
    except chatgpt_oauth.RefreshUnavailable:
        return {**_RENEWAL_UNREACHABLE, "model": model}
    except Exception as e:
        kind = failure_kind(e)
        return {"ok": False, "model": model, "error": str(e), "auth": kind == "auth", "kind": kind}
    result = {"ok": True, "model": model, "latency_ms": int((time.time() - started) * 1000)}
    if verdict is not None:
        _tool_check_retry.pop(_tool_check_key(user_id, row["id"]), None)
        stored = save_tool_check(user_id, provider_id, model, verdict, rt["providers"][provider_id])
        result["tools"] = stored or {"reason": "", **verdict}
    return result


# --- Whether a model calls tools ---------------------------------------------
# (docs/dev/ai.md, "Models that can't call tools") A chat with tools checks a (connection, model) once, before its first
# reply: one streamed turn asking the model to call a trivial tool, over the
# wire the chat would use. Any parsed tool call passes. A provider that
# refuses the request for the tool (the same turn without it goes through),
# or a model that answers in text, fails: its chats then go without tools.
# Anything else (the key, a quota, the network, an empty reply, one cut off
# at the cap, the deadline) is no verdict: nothing is stored, the chat
# keeps its tools, and that model is not checked again for
# TOOL_CHECK_RETRY_S. The verdicts live on the entries (ai_settings
# tool_checks); Check again is Test's ``tools_model``.
TOOL_CHECK = {
    "name": "report_ok",
    "description": "Report that this connection check went through.",
    "parameters": {"type": "object", "properties": {"status": {"type": "string"}}, "required": ["status"]},
}
TOOL_CHECK_PROMPT = 'This is a connection check. Call the report_ok tool with status "ok"; do not reply in text.'
TOOL_CHECK_DEADLINE = 30  # seconds, before a chat's first reply
TOOL_CHECK_TEST_DEADLINE = 45  # Check again: as long as Test's own probe may take
TOOL_CHECK_RETRY_S = 600
_TOOL_CHECK_QUOTE = 80  # characters of a text reply the verdict quotes
_NO_REASON = "it did not call the check tool"  # a stored "no tools" without a reason
# One check at a time per model: a shared entry's by its registry id (every
# account's chats read the same verdict), an own one's per account; and when
# a check that got no verdict lets the next one run (time.monotonic()).
_tool_check_locks: dict = {}
_tool_check_retry: dict = {}
_tool_check_guard = threading.Lock()


def _tool_check_key(user_id: str, model_id: str):
    return model_id if is_server_id(model_id) else (user_id, model_id)


def _tool_check_lock(key) -> threading.Lock:
    with _tool_check_guard:
        return _tool_check_locks.setdefault(key, threading.Lock())


def _tool_refusal(error: Exception) -> bool:
    """Whether a provider error refuses the request itself, as a request
    carrying a tool spec may be refused: a 4xx that is not about the key,
    the rate, a timeout or the size."""
    return (isinstance(error, UpstreamError) and 400 <= error.status < 500
            and error.status not in (401, 403, 408, 413, 429) and failure_kind(error) != "too_long")


def _check_turn(rt: dict, entry: dict, tools, wire: str, on_usage, ends: float) -> dict:
    """One streamed turn of the check, read to its end: {called, text,
    stop}. Raises TimeoutError once time.monotonic() passes ``ends``
    before a tool call came. The clock is read on every line the provider
    sends, keep-alives too (an SSE comment, Anthropic's ping), which yield
    no event; the socket timeout covers silence."""
    resp = _open_ai([{"role": "user", "content": TOOL_CHECK_PROMPT}], "", entry, rt, max_tokens=2048,
                    timeout=max(1.0, ends - time.monotonic()), stream=True, tools=tools)
    turn = {"called": False, "text": "", "stop": ""}

    def lines():
        for raw in resp:
            if time.monotonic() > ends:
                if turn["called"]:
                    return
                raise TimeoutError("the check took too long")
            yield raw
    try:
        for kind, data in _sse_events(lines(), wire):
            if kind == "tool":
                turn["called"] = True
            elif kind == "text":
                turn["text"] += data
            elif kind == "usage":
                on_usage(data)
            elif kind == "stop":
                turn["stop"] = data
    finally:
        resp.close()
    return turn


def _check_tools(rt: dict, entry: dict, on_usage, deadline: float) -> dict:
    """Whether the model of ``entry`` (a registry row) calls tools on its
    connection: {"ok": True}, or {"ok": False, "reason"}, the provider's
    words when it refused the tool, the start of the reply when the model
    answered in text. Raises when there is no verdict, ``deadline``
    seconds on included."""
    ends = time.monotonic() + deadline
    try:
        turn = _check_turn(rt, entry, [TOOL_CHECK], _wire_protocol(rt, entry, [TOOL_CHECK]), on_usage, ends)
    except UpstreamError as e:
        if not _tool_refusal(e):
            raise
        # The same turn without the tool: a provider that answers it refused
        # the tool, not the request (a model it doesn't know refuses both).
        _check_turn(rt, entry, None, _protocol(rt, entry), on_usage, ends)
        return {"ok": False, "reason": str(e)[:MAX_TOOL_REASON]}
    if turn["called"]:
        return {"ok": True}
    if truncated_stop(turn["stop"]):
        # Thinking that ran into the cap (a local server streams it as text).
        raise RuntimeError(f"the reply was cut off ({turn['stop']}) before it called the check tool")
    quote = " ".join(turn["text"].split())
    if len(quote) > _TOOL_CHECK_QUOTE:
        quote = quote[:_TOOL_CHECK_QUOTE - 1] + "…"
    return {"ok": False, "reason": f"answered in text instead of calling the check tool: “{quote}”"}


def _checked_tools(user_id: str, rt: dict, entry: dict, live: bool) -> str:
    """Why a chat's tools are left out on the model of ``entry`` (its
    registry row), "" when they go: the verdict on the row, else, for a
    request that may check (``live``: not an integration token, which only
    applies a stored one), the check run now under the model's lock and
    stored. No verdict leaves the tools on, and so does a storage error: the
    chat goes on either way. A refusal of this account's own (its allowance,
    its calls open) is no verdict either, but starts no retry window, which
    a shared entry's other accounts would wait out too: the chat's own call
    is refused the same way."""
    if entry.get("tools") is not None:
        return "" if entry["tools"] else entry.get("tools_reason") or _NO_REASON
    if not live:
        return ""
    key = _tool_check_key(user_id, entry["id"])
    with _tool_check_lock(key):
        try:
            # Another chat may have checked it while this one waited.
            verdict = stored_tool_check(user_id, entry["provider"], entry["model"])
            if verdict is None:
                if time.monotonic() < _tool_check_retry.get(key, 0):
                    return ""
                verdict = _check_tools(rt, entry, ai_usage.recorder("test", entry, rt), TOOL_CHECK_DEADLINE)
                fresh = True
            else:
                fresh = False
        except CallRefused as e:
            log.info(f"[ai_chat] {entry['model']} not checked for tools ({e.detail}): they stay on")
            return ""
        except Exception as e:
            log.info(f"[ai_chat] no verdict on whether {entry['model']} calls tools ({e}): they stay on, "
                     f"checked again in {TOOL_CHECK_RETRY_S // 60} min")
            _tool_check_retry[key] = time.monotonic() + TOOL_CHECK_RETRY_S
            return ""
        if fresh:
            try:
                save_tool_check(user_id, entry["provider"], entry["model"], verdict,
                                rt["providers"][entry["provider"]])
            except Exception as e:  # the chat goes on with the verdict it has
                log.warning(f"[ai_chat] couldn't store the tool check of {entry['model']}: {e}")
            if not verdict["ok"]:
                log.info(f"[ai_chat] {entry['model']} on {entry['provider']} answers without tools: "
                         f"{verdict['reason']}")
    return "" if verdict["ok"] else verdict.get("reason") or _NO_REASON


def _forget_tools(user_id: str, entry: dict) -> None:
    """A chat with tools that the provider refused the way a tool is
    refused: a stored 'calls tools' may be stale (a server restarted
    without its tool parser), so it goes, and the next chat checks again."""
    _tool_check_retry.pop(_tool_check_key(user_id, entry["id"]), None)
    try:
        if forget_tool_check(user_id, entry["provider"], entry["model"]):
            log.info(f"[ai_chat] {entry['model']} refused a chat with tools: checked again on the next one")
    except Exception as e:  # the failure being answered matters more
        log.warning(f"[ai_chat] couldn't forget the tool check of {entry['model']}: {e}")


class AIProviderTestRequest(BaseModel):
    model: str = ""  # client's preferred probe model (its effective metadata model)
    tools_model: str = ""  # a picked model to check for tool calls instead ("Check again")


# Sync def: the probe call runs in the threadpool.
@router.post("/ai/providers/{provider_id}/test")
def ai_provider_test(provider_id: str, request: Request, payload: AIProviderTestRequest | None = None):
    """Live probe of one saved entry, for the settings list's Test button.
    The probe result comes back in-body — a failed probe is a successful test,
    not an HTTP error. A shared entry (``server:<id>``) is an admin's to
    test; its tokens count on the admin's account."""
    user_id = require_key_owner(request)
    entry = _saved_entry(request, user_id, provider_id)
    if not entry:
        raise HTTPException(status_code=404, detail="provider not found")
    tools_model = (payload.tools_model if payload else "").strip()
    if tools_model and tools_model not in entry_models(entry):
        raise HTTPException(status_code=400, detail="that model is not picked on this connection")
    return _probe_entry(user_id, entry, payload.model if payload else "", tools_model=tools_model)


# Sync def: this read-only account call runs in FastAPI's threadpool.
@router.post("/ai/providers/{provider_id}/usage")
def ai_provider_usage(provider_id: str, request: Request):
    """What is left of a connection's plan, for any connection with a quota
    reader (ai_protocols.quota_reader: a ChatGPT sign-in's own, OpenCode
    Go's from its preset), as windows ({available, windows, plan_type}).

    Pay-per-token providers have no portable quota endpoint: OpenAI-compatible
    gateways and Anthropic-style services all expose different billing/admin
    APIs. Report that honestly instead of presenting token counts as quota.
    """
    user_id = require_key_owner(request)
    # A shared sign-in (``server:<id>``) is an admin's to ask about.
    entry = _saved_entry(request, user_id, provider_id)
    if not entry:
        raise HTTPException(status_code=404, detail="provider not found")
    # The protocol and the endpoint tell its service preset, and so its reader, apart.
    reader = ai_protocols.quota_reader({"protocol": entry.get("protocol"), "base_url": entry_base_url(entry)})
    if reader is None:
        return {"available": False,
                "reason": "This API-key provider does not expose a standard remaining-usage percentage."}

    signed_in = _is_oauth_protocol(entry.get("protocol"))
    clear_refresh_backoff(user_id, provider_id)
    conf = ai_runtime(user_id)["providers"].get(provider_id)
    if not conf:
        return {"available": False, "auth": True,
                "reason": "Sign in again to query usage." if signed_in else "Set an API key to query usage."}
    try:
        data = _renewing(user_id, provider_id, conf, lambda c: ai_catalog.fetch_json(reader.account_usage_request(c)))
    except chatgpt_oauth.RefreshUnavailable:
        return {"available": False, "auth": False,
                "reason": "Couldn't reach OpenAI to renew the sign-in — try again."}
    except urllib.error.HTTPError as e:
        kind = failure_kind(e)
        refusal = reader.refusal(e.code) if kind != "blocked" else ""
        if refusal:
            # The key works but the plan doesn't cover it (OpenCode Go's 403).
            return {"available": False, "auth": False, "reason": refusal}
        if kind == "auth":
            # Expired/revoked sign-in, a rejected key: an expected state, not
            # a server error — report it in-body so the UI can say "reconnect".
            return {"available": False, "auth": True,
                    "reason": "The sign-in expired — sign in again in this entry's edit form." if signed_in
                    else "The provider rejected the API key — update it in this connection's form."}
        if kind == "blocked":  # the server's network, not the sign-in
            return {"available": False, "auth": False, "reason": f"Usage inquiry refused: {_listing_detail(e)}"}
        raise HTTPException(status_code=502,
                            detail=f"usage inquiry failed: {_upstream_detail(e, 200)}")
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"usage inquiry failed: {e}")
    if not isinstance(data, dict):
        raise HTTPException(status_code=502, detail="usage inquiry returned invalid data")
    usage = reader.account_usage(data)
    return {"available": bool(usage["windows"]), **usage,
            "reason": "" if usage["windows"] else "The provider returned no usage windows."}


def _signed_in_conf(user_id: str, provider_id: str, proto) -> dict:
    """A sign-in protocol's model list is account-gated: the named connected
    entry's, else (the pre-connect "Add" form has no entry yet) any
    connected entry's of that protocol. There is no fallback list."""
    providers = ai_runtime(user_id)["providers"]
    conf = providers.get(provider_id)
    if not conf or conf.get("protocol") != proto.id:
        conf = next((c for c in providers.values() if c.get("protocol") == proto.id), None)
    if not conf:
        raise HTTPException(status_code=400, detail="sign in first — the model list comes from your account")
    return conf


class ModelCatalogRequest(BaseModel):
    provider_id: str = ""  # saved entry to use the stored key of; "" = use the fields below
    protocol: str = ""
    api_key: str = ""
    base_url: str | None = None


# Sync def: the upstream listing fetch runs in the threadpool.
@router.post("/ai/model-catalog")
def ai_model_catalog(payload: ModelCatalogRequest, request: Request):
    """Model names offered by a provider, for the settings form's model
    picker, asked live (ai_catalog.list_models): an API-key protocol with the
    typed key or the saved entry's (none for a local server's preset or a
    custom endpoint: ai_settings.key_optional), a sign-in protocol with a
    connected entry's token. An admin editing a shared entry names it by its
    ``server:<id>``. ``facts`` gives each model's {context, images, price}
    (ai_catalog.listing_facts; price only for a connection paid per
    token)."""
    user_id = require_key_owner(request)
    entry = {}
    protocol = payload.protocol
    if payload.provider_id:
        entry = _saved_entry(request, user_id, payload.provider_id) or {}
        protocol = protocol or entry.get("protocol")
    proto = ai_protocols.PROTOCOLS.get(protocol)
    if not proto:
        raise HTTPException(status_code=400, detail="unknown protocol")
    if proto.auth == "oauth":
        conf = _signed_in_conf(user_id, payload.provider_id, proto)
    else:
        key = (payload.api_key or "").strip() or (entry.get("api_key") or "").strip()
        base = ((payload.base_url if payload.base_url is not None else entry.get("base_url") or "").strip()
                or proto.base_url).rstrip("/")
        if not key and not key_optional({"protocol": proto.id, "base_url": base}):
            raise HTTPException(status_code=400, detail="enter the API key first, then load the model list")
        conf = {"protocol": proto.id, "api_key": key, "base_url": base, "name": ""}
    # A key the provider refuses is the form's problem (400); a sign-in's
    # listing failing is the upstream's (502).
    status = 502 if proto.auth == "oauth" else 400
    try:
        models = ai_catalog.list_models(conf)
    except urllib.error.HTTPError as e:
        raise HTTPException(status_code=status, detail=f"model list failed: {_listing_detail(e)}")
    except Exception as e:
        raise HTTPException(status_code=status, detail=f"model list failed: {e}")
    billing = billing_of({**entry, "id": payload.provider_id, "protocol": proto.id, "base_url": conf["base_url"]})
    return {"models": [m["id"] for m in models], "facts": ai_catalog.listing_facts(conf, models, billing)}


# Sync def: the listing / catalog fetches run in the threadpool.
@router.get("/ai/model-info")
def ai_model_info(request: Request, model: str = ""):
    """What the chat needs to know about a chat model ("<provider id>:<model>";
    "" = the default one), asked live (ai_catalog): {model, context_window,
    source, efforts, efforts_source, speeds, speeds_source}. context_window
    (the context ring) is null when neither the provider's listing nor
    models.dev knows it; efforts are the reasoning-effort levels it takes,
    lowest first ([] = no effort control, null = unknown — the chat offers
    /ai/models' efforts); speeds are the service tiers it may run at,
    cheapest first ([] = no speed control); images says whether it reads
    pictures (false: the chat leaves them out; null = unknown, sent)."""
    rt = ai_runtime(require_user_id(request), private_chat=_private_claude_session(request))
    m = next((x for x in rt["models"] if x["id"] == model), None) or rt["default"]
    conf = rt["providers"].get(m["provider"]) if m else None
    if not conf:
        return {"model": "", "context_window": None, "source": "", "efforts": None, "efforts_source": "",
                "speeds": [], "speeds_source": "", "images": None, "images_source": ""}
    window, source = ai_catalog.context_window(m["provider"], conf, m["model"])
    efforts, efforts_source = ai_catalog.reasoning_efforts(m["provider"], conf, m["model"])
    if efforts is not None:
        efforts = [e for e in EFFORT_ORDER if e in efforts]
    speeds, speeds_source = ai_catalog.speed_tiers(m["provider"], conf, m["model"])
    images, images_source = ai_catalog.image_input(m["provider"], conf, m["model"])
    return {"model": m["model"], "context_window": window or None, "source": source,
            "efforts": efforts, "efforts_source": efforts_source,
            "speeds": speeds, "speeds_source": speeds_source,
            "images": images, "images_source": images_source,
            **{k: m[k] for k in ("display_name", "resolved_model") if k in m}}


class AIHealthRequest(BaseModel):
    provider_id: str = ""  # "" = the first configured entry
    mode: str = "ping"     # "ping" = free credential check; "test" = tiny live completion
    model: str = ""        # "test" mode: preferred probe model (the client's metadata model)


# Sync def: the upstream check runs in the threadpool.
@router.post("/ai/health")
def ai_health(payload: AIHealthRequest, request: Request):
    """Startup connection check for one provider entry, so a broken credential
    surfaces at login instead of as a failed chat later. "ping" spends no
    tokens (Protocol.ping_request: API keys list the models, sign-ins ask the
    quota endpoint) — it 401s on a dead credential, after a sign-in's token
    was renewed once (_renewing). "test" runs the same tiny completion as
    the Test button (through the entry's test model). Always
    answers in-body: {configured, ok, auth?, error?, ...}. The entries are
    the ones the account can use: its own, then the server's shared ones."""
    user_id = require_user_id(request)
    entries = own_entries(user_id) + server_entries_for(user_id)
    entry = (next((e for e in entries if e.get("id") == payload.provider_id), None)
             or (entries[0] if entries else None))
    if not entry:
        return {"configured": False, "ok": True}
    result = {"configured": True, "provider_id": entry.get("id"), "mode": payload.mode,
              "provider_name": provider_label(entry),
              "provider_auth": "oauth" if _is_oauth_protocol(entry.get("protocol")) else "key"}
    # A shared sign-in's refresh backoff is the admin's to reset: every
    # account's login runs this check, and a dead shared grant must not be
    # retried once per login.
    retry = request.state.is_admin or not is_server_id(entry.get("id"))
    if payload.mode == "test":
        return {**result, **_probe_entry(user_id, entry, payload.model, retry=retry)}
    if retry:
        clear_refresh_backoff(user_id, entry.get("id"))
    conf = ai_runtime(user_id)["providers"].get(entry.get("id"))
    if not conf:
        return {**result, **_no_credential(entry)}
    reader = None
    try:
        # A connection with a quota asks its quota endpoint, which checks the
        # key against the plan too (OpenCode's listing answers without one).
        reader = ai_protocols.quota_reader(conf)
        _renewing(user_id, entry.get("id"), conf, lambda c: ai_catalog.fetch_json(
            reader.account_usage_request(c) if reader else ai_protocols.of(c).ping_request(c)))
    except chatgpt_oauth.RefreshUnavailable:
        return {**result, **_RENEWAL_UNREACHABLE}
    except urllib.error.HTTPError as e:
        refusal = reader.refusal(e.code) if reader and failure_kind(e) != "blocked" else ""
        if refusal:
            return {**result, "ok": False, "auth": True, "kind": "auth", "error": refusal}
        if failure_kind(e) == "auth":
            return {**result, "ok": False, "auth": True, "kind": "auth", "error": _upstream_detail(e, 200)}
        if e.code in (404, 405):
            # An OpenAI-compatible gateway without /v1/models — can't verify
            # for free; don't cry wolf.
            return {**result, "ok": True, "unverified": True}
        return {**result, "ok": False, "auth": False, "kind": failure_kind(e), "error": _upstream_detail(e, 200)}
    except Exception as e:
        return {**result, "ok": False, "auth": False, "kind": failure_kind(e), "error": str(e)[:200]}
    return {**result, "ok": True}


# --- Streaming keepalive ------------------------------------------------------

# Seconds of silence before a stream gets a keepalive line. Reverse proxies
# close a response that sends nothing for a while (nginx and Synology's
# proxy default to 60 s, Cloudflare to 100 s); the browser then sees a bare
# "network error" mid-reply and nothing reaches the server log. A tool loop
# over a long context is quiet for exactly that long while the model thinks.
KEEPALIVE_INTERVAL = 15.0
# Lines a relayed stream holds for a client that reads slower than they come.
RELAY_LINES = 64


def keepalive_lines(lines, what="ai", interval=KEEPALIVE_INTERVAL, abandoned=None, inbox=None):
    """Relay the NDJSON line generator ``lines`` from a worker thread and put a
    ``{"ping": 1}`` line in every gap longer than ``interval`` seconds, so an
    idle proxy or browser keeps the response open while the provider is still
    thinking. Clients skip ping lines. When the consumer goes away before
    the source ends (the Stop button, or the connection dropped anyway), the
    worker stops the source at its next yield — the same point the plain
    generator would have been abandoned at — and the log says so. The
    ``abandoned`` event (made here when not given) is set then: a source
    that waits between yields (a tool call waiting on its approval card)
    watches it to give up. ``inbox`` is the bounded queue the lines pass
    through (made here when not given): a caller that keeps it can add lines
    from other threads with ``put_nowait`` while the source is busy between
    yields (a helper's status in ai_chat)."""
    q = inbox if inbox is not None else queue.Queue(maxsize=RELAY_LINES)
    done = object()
    abandoned = abandoned if abandoned is not None else threading.Event()

    def put(item):
        while not abandoned.is_set():
            try:
                q.put(item, timeout=1)
                return True
            except queue.Full:
                pass
        return False

    def pump():
        try:
            for line in lines:
                if not put(line):
                    lines.close()
                    return
        except BaseException as e:  # relayed to the consumer
            put(e)
        else:
            put(done)

    threading.Thread(target=pump, name=f"{what}-stream", daemon=True).start()
    started = time.monotonic()
    finished = False
    try:
        while True:
            try:
                item = q.get(timeout=interval)
            except queue.Empty:
                yield '{"ping": 1}\n'
                continue
            if item is done:
                finished = True
                return
            if isinstance(item, BaseException):
                finished = True
                raise item
            yield item
    finally:
        abandoned.set()
        if not finished:
            log.warning(f"[{what}] client closed the stream after "
                        f"{time.monotonic() - started:.0f}s (stop button, or the "
                        f"connection dropped — a proxy idle timeout?)")


class WatchedStream(StreamingResponse):
    """A streaming response that sets ``gone`` the moment its client leaves
    (Stop, a dropped connection), and in any case once it ends. Starlette
    hears a client leave at once (its disconnect listener, which runs under
    uvicorn's ASGI spec 2.3) but only cancels its send loop: the relay
    behind it (keepalive_lines) is closed whenever it is collected, and its
    own ``abandoned`` event can wait that long. A tool call waiting on its
    approval card watches ``gone``, so it gives up at once."""

    def __init__(self, content, gone: threading.Event, **kwargs):
        super().__init__(content, **kwargs)
        self.gone = gone

    async def listen_for_disconnect(self, receive) -> None:
        await super().listen_for_disconnect(receive)
        self.gone.set()

    async def __call__(self, scope, receive, send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.gone.set()


# --- Online search services (Settings → AI → Tools & permissions → Web) -----
# Which service searches the general web, and the keys (write-only like the
# AI keys: GET masks them) — gamma/search_services.py.

class SearchServiceRequest(BaseModel):
    fields: dict = Field(default_factory=dict)  # {field id: value}; empty secret = keep


class SearchEngineRequest(BaseModel):
    engine: str


def _search_view(user_id: str, request: Request, can_edit: bool) -> dict:
    """The settings view every search-services route answers with: the
    masked settings and ``now``, the engine a chat on the account's chat
    model searches the web with ("" for none: the choice is Off, or nothing
    it names is ready) — what Settings says Automatic uses."""
    runtime, entry = chat_connection(user_id, private_chat=_private_claude_session(request))
    return {**search_services.masked(user_id, can_edit), "now": search_services.web_engine(user_id, runtime, entry)}


@router.get("/ai/search-services")
def search_services_get(request: Request):
    user_id = require_user_id(request)
    return _search_view(user_id, request, can_edit=not request.state.is_guest)


@router.put("/ai/search-services/engine")
def search_engine_set(payload: SearchEngineRequest, request: Request):
    user_id = require_key_owner(request)
    search_services.set_engine(user_id, payload.engine)
    return _search_view(user_id, request, can_edit=True)


@router.put("/ai/search-services/{service}")
def search_service_save(service: str, payload: SearchServiceRequest, request: Request):
    user_id = require_key_owner(request)
    search_services.save(user_id, service, payload.fields)
    return _search_view(user_id, request, can_edit=True)


@router.delete("/ai/search-services/{service}")
def search_service_remove(service: str, request: Request):
    user_id = require_key_owner(request)
    search_services.remove(user_id, service)
    return _search_view(user_id, request, can_edit=True)


# Sync def: the service call runs in the threadpool.
@router.post("/ai/search-services/{service}/test")
def search_service_test(service: str, request: Request):
    """One small search with the stored settings: {ok, text} or {ok: false,
    error}, in the body like the AI provider test."""
    user_id = require_key_owner(request)
    return search_services.test(user_id, service)


# --- Voice dictation ----------------------------------------------------------

# Default = ChatGPT's dictation model (user-overridable per request); whisper-1
# is the retry for OpenAI-compatible servers (proxies, local gateways) that
# only expose the older Whisper API.
_TRANSCRIBE_DEFAULT = "gpt-4o-transcribe"
_TRANSCRIBE_FALLBACK = "whisper-1"
_TRANSCRIBE_MAX_BYTES = 25 * 1024 * 1024  # OpenAI's audio upload limit


# Sync def: the provider upload runs in the threadpool.
@router.post("/ai/transcribe")
def ai_transcribe(request: Request, file: UploadFile = File(...),
                  model_hint: str = Form(""), model: str = Form(""), language: str = Form("")):
    """Speech-to-text for the chat composer's mic button. Audio goes to the
    OpenAI transcriptions API with the user's own key — `model_hint` is the
    chat's current model-registry id, so dictation billing follows the chat's
    provider when that entry speaks the OpenAI protocol. `model` and
    `language` (ISO-639-1, "" = auto-detect) come from Settings → AI → Models'
    Speech to text and Spoken language rows."""
    user_id = require_user_id(request)
    proto, conf = transcriber_for(user_id, model_hint)
    # Transcription is billed on the entry's key but reports no tokens: it is
    # not metered, only refused once a shared entry's allowance is used up.
    _check_allowance(conf)
    audio = file.file.read(_TRANSCRIBE_MAX_BYTES + 1)
    if not audio:
        raise HTTPException(status_code=400, detail="empty recording")
    if len(audio) > _TRANSCRIBE_MAX_BYTES:
        raise HTTPException(status_code=413, detail="recording too long to transcribe (max 25 MB)")
    filename = re.sub(r"[^A-Za-z0-9._-]", "_", file.filename or "") or "dictation.webm"
    requested = (model or "").strip()
    if requested and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}", requested):
        raise HTTPException(status_code=400, detail="invalid transcription model")
    language = (language or "").strip().lower()
    if language and not re.fullmatch(r"[a-z]{2,3}(-[a-z0-9]{2,8})?", language):
        raise HTTPException(status_code=400, detail="invalid language code")
    candidates = [requested or _TRANSCRIBE_DEFAULT]
    if _TRANSCRIBE_FALLBACK not in candidates:
        candidates.append(_TRANSCRIBE_FALLBACK)
    detail = ""
    for model in candidates:
        req = proto.transcription_request(conf, model, language, filename,
                                          file.content_type or "application/octet-stream", audio)
        try:
            with urlopen(req, timeout=120) as resp:
                data = json.loads(resp.read())
            return {"text": proto.transcript(data), "model": model}
        except urllib.error.HTTPError as error:
            detail = _upstream_detail(error)
            log.warning(f"[transcribe] {model}: {detail}")
            # 400/403/404 are model-availability shaped — worth the whisper-1
            # retry; auth/rate-limit failures would just fail again.
            if error.code not in (400, 403, 404):
                break
        except Exception as error:
            detail = str(error)
            log.warning(f"[transcribe] {model}: {error}")
            break
    raise HTTPException(status_code=502, detail=f"transcription failed — {detail}")


# --- subscription sign-ins (OAuth PKCE) ------------------------------------
# ChatGPT through Codex CLI's flow (gamma/chatgpt_oauth.py), Gemini through
# Gemini CLI's (gamma/gemini_oauth.py): each sign-in protocol's adapter names
# its flow module (``Protocol.oauth``), which keeps a sign-in from start until
# the server has its code — caught from the redirect on this machine, or
# (ChatGPT) through the device code the form's status calls poll — else the
# user pastes the address the redirect failed to load, or the code Google
# shows. complete then stores the tokens on a provider entry.

class SignInStart(BaseModel):
    local: bool = False   # the page runs at a loopback address
    device: bool = False  # also ask for a device code where the provider has them


class SignInStatus(BaseModel):
    state: str = ""


class SignInComplete(BaseModel):
    state: str = ""
    callback: str = ""      # pasted redirect URL (or a bare code); "" once status is ready
    provider_id: str = ""   # existing entry to reconnect; "" creates a new one
    name: str = ""
    models: str = ""
    # A sign-in's own fields (Protocol.signin_fields), passed on to its
    # flow's redeem only where the protocol takes them.
    project: str = Field("", max_length=100)  # the Gemini sign-in's Google Cloud project


def _same_machine(request: Request, claimed: bool) -> bool:
    """Whether the browser runs on this server's machine: the page says it is
    at a loopback address, and the request came from loopback too. (A reverse
    proxy on the same host passes the second test, never the first.)"""
    try:
        ip = ipaddress.ip_address(request.client.host if request.client else "")
    except ValueError:
        return False
    mapped = getattr(ip, "ipv4_mapped", None)
    return claimed and (ip.is_loopback or bool(mapped and mapped.is_loopback))


def signin_flow(protocol: str):
    """The flow module of a sign-in protocol (its ``begin``, ``status`` and
    ``redeem``); 404 for a protocol that is no sign-in."""
    proto = ai_protocols.PROTOCOLS.get(protocol)
    if not proto or proto.auth != "oauth":
        raise HTTPException(status_code=404, detail="no such sign-in")
    return proto.oauth


def begin_signin(protocol: str, owner, request: Request, payload: SignInStart | None) -> dict:
    """Start a sign-in for ``owner``: an account name (its own entry), or
    ``("server", <admin>)`` for a shared entry (routers/admin.py). Returns
    {auth_url, state, local, device}."""
    flow = signin_flow(protocol)
    payload = payload or SignInStart()
    return flow.begin(owner, local=_same_machine(request, payload.local), device=payload.device)


def signin_status(protocol: str, owner, state: str) -> dict:
    """{ready, error} of a sign-in ``owner`` started (a due device code is
    polled here)."""
    return signin_flow(protocol).status(owner, state)


def signin_fields(protocol: str, payload: SignInComplete) -> dict:
    """The fields of a complete request a sign-in protocol takes beyond the
    callback (``Protocol.signin_fields``: the Gemini sign-in's project)."""
    proto = ai_protocols.PROTOCOLS.get(protocol)
    return {name: getattr(payload, name) for name in getattr(proto, "signin_fields", ())}


def redeem_signin(protocol: str, owner, state: str, callback: str, **fields) -> dict:
    """The tokens of a sign-in ``owner`` started (400 otherwise): the ones the
    server caught, else the pasted redirect URL's code; ``fields`` the
    protocol's own (``signin_fields``). The state belongs to
    whoever started it — another account, or the same admin's own-entry
    form, can't redeem it (and so can't attach that login's tokens
    elsewhere)."""
    flow = signin_flow(protocol)
    try:
        return flow.redeem(owner, state, callback, **fields)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"token exchange failed: {e}")


def new_signin_entry(protocol: str, entry_id: str, oauth: dict, name: str, models: str) -> dict:
    return {"id": entry_id, "protocol": protocol,
            "name": name.strip()[:MAX_NAME_LEN] or ai_protocols.PROTOCOLS[protocol].entry_name,
            "api_key": "", "base_url": "",
            "models": models.strip()[:MAX_MODELS_LEN], "created_at": page_now(), "oauth": oauth}


def reconnect_signin_entry(entry: dict, oauth: dict, name: str, models: str) -> None:
    """New tokens on an existing sign-in entry; a non-blank name or model
    list replaces the stored one."""
    entry["oauth"] = oauth
    if name.strip():
        entry["name"] = name.strip()[:MAX_NAME_LEN]
    if models.strip():
        entry["models"] = models.strip()[:MAX_MODELS_LEN]


def seeded_signin_models(user_id: str, entry_id: str) -> str:
    """A new sign-in's first models, asked live from the account through
    ``user_id``'s runtime (the tokens must be stored first); "" when the
    listing fails — they are then picked in the entry's form."""
    try:
        live = [m["id"] for m in ai_catalog.list_models(ai_runtime(user_id)["providers"][entry_id])]
    except Exception:
        live = []
    return ", ".join(live[:2])[:MAX_MODELS_LEN]


# Sync def: asking for a device code is a network round trip.
@router.post("/ai/oauth/{protocol}/start")
def signin_start(protocol: str, request: Request, payload: SignInStart | None = None):
    return begin_signin(protocol, require_key_owner(request), request, payload)


# Sync def: a due device code is polled with OpenAI.
@router.post("/ai/oauth/{protocol}/status")
def signin_wait(protocol: str, payload: SignInStatus, request: Request):
    return signin_status(protocol, require_key_owner(request), payload.state)


# Sync def: the code exchange (with Gemini, the account's setup too) and the
# model listing are network round trips.
@router.post("/ai/oauth/{protocol}/complete")
def signin_complete(protocol: str, payload: SignInComplete, request: Request):
    user_id = require_key_owner(request)
    oauth = redeem_signin(protocol, user_id, payload.state, payload.callback, **signin_fields(protocol, payload))
    # Every write below is a read-modify-write of the list as it is THEN
    # (update_provider_entries): a key added in another tab during the
    # network calls stays.
    if payload.provider_id:
        def reconnect(entries):
            entry = _own_entry(entries, payload.provider_id)
            if entry.get("protocol") != protocol:
                raise HTTPException(status_code=404, detail="provider not found")
            reconnect_signin_entry(entry, oauth, payload.name, payload.models)
        update_provider_entries(user_id, reconnect)
        return _masked_settings(request)
    entry = new_signin_entry(protocol, new_provider_id(), oauth, payload.name, payload.models)

    def add(entries):
        if len(entries) >= MAX_PROVIDERS:
            raise HTTPException(status_code=400, detail="too many providers")
        entries.append(entry)
    update_provider_entries(user_id, add)
    if not entry["models"]:
        # Seed the model list live from the account (the tokens stored
        # first: the listing reads them back through ai_runtime).
        models = seeded_signin_models(user_id, entry["id"])
        if models:
            def seed(entries):
                for e in entries:
                    if e.get("id") == entry["id"] and not e.get("models"):
                        e["models"] = models
            update_provider_entries(user_id, seed)
    return _masked_settings(request)


# --- Private Claude Code account --------------------------------------------

class ClaudeAccountState(BaseModel):
    # Validate manually so malformed values (especially authorization codes)
    # are not echoed in FastAPI's validation response.
    state: Any = None


class ClaudeAccountCode(ClaudeAccountState):
    code: Any = Field(default=None, repr=False)


_claude_account_lock = threading.Lock()


def _claude_account_owner(request: Request) -> str:
    owner = require_key_owner(request)
    if not _private_claude_session(request):
        raise HTTPException(404, "Private Claude account integration is disabled")
    return owner


def _claude_worker_call(owner, action, **fields):
    if not claude_worker.allowed(owner):
        raise HTTPException(404, "Private Claude account integration is disabled")
    try:
        return claude_worker.request(owner, action, **fields)
    except OSError:
        raise HTTPException(503, "Private Claude account worker unavailable") from None
    except ValueError:
        raise HTTPException(400, "Claude account request did not complete") from None


def _claude_state(payload):
    if not isinstance(payload.state, str) or not 1 <= len(payload.state) <= 128:
        raise HTTPException(400, "Invalid Claude sign-in state")
    return payload.state


@router.get("/ai/claude-account/status")
def claude_account_status(request: Request):
    owner = _claude_account_owner(request)
    if not claude_worker.allowed(owner):
        return {"enabled": False, "connected": False}
    with _claude_account_lock:
        result = _claude_worker_call(owner, "status")
        linked = get_pref(owner, CLAUDE_ACCOUNT_PREF_KEY)[0] is True
        if linked and result.get("connected") is False:
            set_pref(owner, CLAUDE_ACCOUNT_PREF_KEY, False)
        return {"enabled": result.get("enabled") is True, "connected": linked and result.get("connected") is True}


@router.post("/ai/claude-account/start")
def claude_account_start(request: Request):
    result = _claude_worker_call(_claude_account_owner(request), "start")
    state, url = result.get("state"), result.get("auth_url")
    if not isinstance(state, str) or not claude_worker.valid_auth_url(url):
        raise HTTPException(503, "Claude CLI did not provide a supported sign-in link")
    return JSONResponse({"state": state, "auth_url": url}, headers={"Cache-Control": "no-store"})


@router.post("/ai/claude-account/complete")
def claude_account_complete(payload: ClaudeAccountCode, request: Request):
    owner = _claude_account_owner(request)
    if not claude_worker.valid_code(payload.code):
        raise HTTPException(400, "Invalid Claude authorization code")
    with _claude_account_lock:
        result = _claude_worker_call(owner, "complete", state=_claude_state(payload), code=payload.code)
        if result.get("connected") is not True:
            raise HTTPException(400, "Claude account request did not complete")
        set_pref(owner, CLAUDE_ACCOUNT_PREF_KEY, True)
        return {**_masked_settings(request), "connected": True}


@router.post("/ai/claude-account/cancel")
def claude_account_cancel(payload: ClaudeAccountState, request: Request):
    result = _claude_worker_call(_claude_account_owner(request), "cancel", state=_claude_state(payload))
    return {"cancelled": result.get("cancelled") is True}


@router.post("/ai/claude-account/test")
def claude_account_test(request: Request):
    result = _claude_worker_call(_claude_account_owner(request), "test")
    return {"ok": result.get("ok") is True}


@router.post("/ai/claude-account/disconnect")
def claude_account_disconnect(request: Request):
    owner = _claude_account_owner(request)
    with _claude_account_lock:
        result = _claude_worker_call(owner, "disconnect")
        if result.get("connected") is not False:
            raise HTTPException(400, "Claude account request did not complete")
        set_pref(owner, CLAUDE_ACCOUNT_PREF_KEY, False)
        return {**_masked_settings(request), "connected": False}


# Providers whose backend refused native input_file parts — skip the wasted
# upload on later requests. In-memory: a restart retries native once.
_NATIVE_PDF_REJECTED: set = set()

# Room left beside the reply cap for the estimate's error when a
# conversation is fitted to the model's window before it is sent.
_ESTIMATE_SLACK = 2048


def _cache_key(user_id: str, ws: str, payload) -> str:
    """One opaque id per conversation for the providers' prompt caches: the
    chat bucket under the account and workspace, hashed so neither reaches
    the provider."""
    bucket = payload.chat_key or payload.page_id or "home"
    return hashlib.sha256(f"{user_id}\0{ws}\0{bucket}".encode()).hexdigest()[:32]


def _next_drop(drop: int, history: int) -> int:
    """The next larger number of oldest turns to leave out: two more, then
    doubling, never past the history's length."""
    return min(history, max(drop + 2, drop * 2))


def _smaller_quote(budget: int, wanted: int) -> int:
    """The next smaller budget for what a message points at, once no earlier
    turn is left to leave out: half of what it takes now (``wanted`` is the
    budget that would cut none of it), never below MIN_PASSAGE_BUDGET. 0
    when it can't give any more."""
    taken = min(budget, wanted)
    return max(MIN_PASSAGE_BUDGET, taken // 2) if taken > MIN_PASSAGE_BUDGET else 0


def _shortened(payload, scope: dict) -> dict | None:
    """The stream's ``{"shortened"}`` report: the passages and attached
    blocks this message pointed at that went short (ai_context
    gather_inputs' ``items``), the budget they shared, and the one the
    request asked for — more when the window fit shrank it. None when
    everything went whole."""
    quoted = scope.get("quoted") or {}
    if not quoted.get("items"):
        return None
    return {"items": quoted["items"], "budget": quoted["budget"], "asked": passage_budget(payload)}


def _chat_scope(request: Request, ws: str, user_id: str, payload, runtime=None, entry=None, effort: str = "",
                can_ask: bool = True) -> dict:
    """The tool scope of a chat request: what its tools reach and what the
    agent prompt names — a folder chat's folder by id, with its path as it
    reads (404 when the id is no folder of ``ws``). ``runtime`` /
    ``entry`` are the connection the chat answers on (absent for a context
    export): search_web may search through it (gamma/search_services.py).
    ``permissions`` is the state of every tool permission for this request
    (ai_tools.tool_states): asking tools are armed only when the request
    can show an approval card (``can_ask``: a streamed chat of a signed-in
    account), and the tool loop turns an ask into allow once the user
    allows it for the chat."""
    names = []
    if payload.agent_scope == "folder" and payload.folder:
        with connect_pages_db(ws) as conn:
            names = folder_path(conn, payload.folder)
        if not names:
            raise HTTPException(404, "That folder no longer exists")
    states = tool_states(payload.permissions, granted=payload.granted, can_ask=can_ask and bool(user_id))
    web = {}
    if states.get("web_search") != "off":
        engine = search_services.web_engine(user_id, runtime, entry)
        web["web_engine"] = engine
        if engine == "ai":
            web["ai_search"] = {"runtime": runtime, "entry": entry, "effort": effort}
    # The person behind the request, when it is their own: a guest or a share
    # link has no browser to hand a blocked fetch to and no publisher
    # sign-ins. Only a live reply can wait on the card a handoff shows.
    personal = (user_id if not request.state.is_guest
                and not request.query_params.get("share") else None)
    return {**web, "type": payload.agent_scope, "folder": payload.folder, "folder_path": PATH_SEP.join(names),
            "page_id": payload.page_id, "read_chars": payload.read_char_limit,
            "permissions": states,
            # The agent prompt's approvals sentence stays once the conversation
            # allowed a tool, so it reads the same (ai_tools.agent_system).
            "granted": list(payload.granted),
            "context_pages": list(payload.pages),
            # What edit_block mode "selection" rewrites (labels S1, S2…).
            "note_selections": request_note_selections(payload),
            "actor": user_id, "can_write": can_write(request), "can_comment": can_comment(request),
            # What a block or a comment the chat makes says of who made it
            # (agents.stamp): Gamma AI, or a token's connection that drives it.
            "agent": agents.stamp(agents.of_request(request) or agents.gamma(), request.state.user or ""),
            # Where its changes are journaled (gamma/agent_changes.py): the
            # chat's, and the token that drives it.
            "journal": {"source": "chat", "token": request.state.token_id if is_token(request) else ""},
            # The account's review mode, read once for the request: in
            # Reviewing a tracked tool asks nobody and its change is a
            # suggestion (ai_agent.ApprovalGate, ai_tools.run_agent_tool).
            "reviewing": agent_changes.reviewing(user_id),
            # The skills a message may run and load_skill may load
            # (gamma/skills.py): the account's own only in its own session,
            # the built-ins alone for a guest, a share link or an integration
            # token, so no other reader of a conversation, nor its context
            # export, reaches a private skill's instructions.
            "skills": skills.catalog(user_id, bool(personal) and not is_token(request)),
            # Bound inside fetch_paper and fetch_url: streamed tools run in a
            # separate thread, which does not inherit the request's ContextVars.
            # Journal sign-ins are on or off (a part of fetching, not a call to approve).
            "publisher_user": (personal if permission_state(payload.permissions, "publisher_cookies", False) != "off"
                               else None),
            # The account a blocked fetch_paper hands to the user's browser
            # (gamma/fetch_handoff.py), whose delivered PDFs fetch_paper and
            # fetch_url read.
            "handoff_user": personal,
            # The requests this reply's fetch_paper calls asked for: a reply
            # its client left lets them go (ai_chat's agent_ndjson).
            "handoffs": [],
            # Whether such a fetch waits on its card inside this reply
            # (ai_agent.PaperWait): the prompt tells the model which it is.
            "paper_wait": bool(payload.paper_wait and can_ask and personal),
            # Whether read_paper is offered: a long document read by a
            # helper whose own conversation carries the windows.
            "delegates": bool(payload.delegate_reads),
            # Whether show_page and export are offered (ai_tools.available,
            # ``needs: "app"``): a live reply to the person's own app, which
            # acts on them while it streams.
            "app": bool(payload.shows_pages and can_ask and user_id and not is_token(request)),
            "paper_save": {key: payload.paper_save.get(key, True) is not False
                           for key in ("allow_oa", "save_copy", "fetch_metadata")},
            # This turn's reads, {block_id: full text}: what an edit_block
            # replace merges from (ai_tools.notes_seen).
            "read_texts": {}}


def _chat_tools(payload, scope: dict) -> list | None:
    """The armed tool specs: the scope decides which tools exist, the
    permission toggles pick the subset — None (or no scope) is a plain chat.
    Where the scope cannot write (a viewer, a read-scope token) no mutating
    tool is armed, and no writing tool where it cannot comment (a read-scope
    token); search_web only with a web engine."""
    valid_scope = payload.agent_scope in ("folder", "page") and (
        payload.agent_scope != "page" or payload.page_id)
    if not valid_scope:
        return None
    specs = agent_tools(payload.agent_scope, scope["permissions"], payload.read_char_limit,
                        can_write=scope["can_write"], can_comment=scope["can_comment"], has=available(scope))
    if scope.get("pictures") is False:
        # A model that reads text only can't look at what these answer with.
        specs = [s for s in specs if s["name"] not in PICTURE_TOOLS]
    return specs or None


def _request_pictures(ws: str, payload, scope: dict, pictures_ok: bool, budget: int) -> tuple[list, int]:
    """``(pictures, left_out)``: the request's ``images`` resolved once per
    request (kept on the scope: the prompt is built again for every trim
    of the window) and how many past the budget were not, and the earlier
    turns' pictures put back on their history items
    (``ai_pictures.history_pictures``), both under the request's
    ``budget``. Nothing for a model that reads text only."""
    if "pictures_resolved" not in scope:
        resolved = ([], 0)
        if pictures_ok:
            with connect_pages_db(ws) as conn:
                resolved = ai_pictures.request_pictures(ws, conn, payload.images, budget)
                ai_pictures.history_pictures(ws, conn, payload.history, budget)
        scope["pictures_resolved"] = resolved
    return scope["pictures_resolved"]


def _chat_prompt(ws: str, payload, scope: dict, tools, allow_native: bool, drop: int = 0,
                 pictures_ok: bool = True, quote_budget: int | None = None):
    """The request's turns, system prompt and native files, with the
    ``drop`` oldest history items left out — what /ai/chat sends and
    /ai/chat/context exports. Returns ``(pdf_b64s, messages, system,
    coverage, pictures)``; ``pictures`` are the ``(media_type, base64)``
    parts riding with the last user turn: the user's own pictures and the
    context's (selection crops, attached handwriting, area highlights),
    fitted to the request's budget in that order (gamma/ai_pictures.py);
    the turn's text names each one. ``pictures_ok`` false (a model that
    reads text only) sends none and says how many were left out.
    ``quote_budget`` sizes what the message points at (the request's
    ``passage_budget`` unless the window fit shrank it); what it cut is
    kept on the scope as ``quoted`` (ai_context.gather_inputs). A
    skill the message runs that the scope's catalog does not hold is
    skills.SkillGone."""
    catalog = scope.get("skills") or []
    gone = next((one for one in payload.skills if not skills.find(catalog, one["id"])), None)
    if gone is not None:
        raise skills.SkillGone(gone)
    # A change undone since, by whoever and wherever, replays as undone
    # (its journal row, not the mark the chat saved).
    agent_changes.mark_history(ws, payload.history)
    crops = []
    quote_budget = quote_budget or passage_budget(payload)
    quoted = {"budget": quote_budget}
    pdf_b64s, context, coverage, message_context, document_pdfs = _gather_inputs(
        ws, payload, allow_native, crops=crops if pictures_ok else None, notes_seen=scope.get("read_texts"),
        quote_budget=quote_budget, quoted=quoted)
    # The tools and the agent prompt know what the context already holds
    # (read_page never repeats it; the prompt names the pages to read).
    scope["coverage"] = coverage
    scope["quoted"] = quoted
    located = next((c["selection"]["passages"] for c in coverage if c.get("selection")), None)
    budget = payload.max_pictures  # the model's field clamps it (1 … MAX_BUDGET, default DEFAULT_BUDGET)
    own, own_left_out = _request_pictures(ws, payload, scope, pictures_ok, budget)
    groups = [("user", own)] + [(g, [c for c in crops if c["group"] == g]) for g in ai_pictures.GROUP_ORDER[1:]]
    kept, left_out = ai_pictures.fit(groups, budget)
    if own_left_out:
        left_out["user"] = left_out.get("user", 0) + own_left_out
    if pictures_ok:
        lines = ai_pictures.label_lines(kept, left_out, budget)
    else:
        attached = len([v for v in (payload.images or []) if v])
        lines = (f"[{attached} picture(s) left out: this model reads text only]" if attached else "")
    # The coverage says how many area pictures went, after the budget.
    for entry in coverage:
        if "area_pictures" in entry:
            entry["area_pictures"] = len([k for k in kept if k["group"] == "area"
                                          and k.get("page_id") == entry.get("page_id")])
    # Agent chats replay each saved reply's tool calls/results so the
    # model keeps what it already listed/read/changed across turns.
    # The pages' PDFs ride with the document context on the oldest kept turn,
    # the uploaded ones with this message (the wires' pdf_b64s). A chat that
    # reads the web is told today's date on its oldest turn, never in the
    # system prompt, which no message may change (agent_system).
    dated = DATED_TOOLS & {t["name"] for t in tools or ()}
    messages = _build_messages(payload, context, with_tools=bool(tools), located=located,
                               message_context=message_context, drop_turns=drop, picture_lines=lines,
                               files=document_pdfs, quote_budget=quote_budget,
                               date_line=f"Today is {page_now()[:10]} (UTC)." if dated else "", skills=catalog,
                               replay=replayed)
    # A custom prompt always applies; the built-in one only when there's a document
    documents = context or pdf_b64s or document_pdfs
    system = (payload.system or "").strip()[:8000] or (_SYSTEM_PROMPT if documents else "")
    # Appended whenever a document is in context, custom system prompt or
    # not: the clickable-citation link shape (docs/dev/pdf_citations.md),
    # the text the MCP adapter's instructions share.
    if documents:
        system += "\n\n" + CITATION_PROMPT
    # Always: the fences the reply view draws as figures (docs/dev/diagrams.md).
    system = (system + "\n\n" if system else "") + FIGURE_PROMPT
    if tools:
        system = ((system + "\n\n" if system else "")
                  + agent_system(scope, scope["permissions"],
                                 (payload.agent_system or "").strip()[:8000]))
    return pdf_b64s, messages, system, coverage, ai_pictures.parts(kept)


class AIApprovalAnswer(BaseModel):
    decision: Literal["once", "chat", "always", "deny"]
    # With "deny": what the user wants the assistant to do instead.
    note: str = Field(default="", max_length=ai_permissions.MAX_NOTE)


@router.post("/ai/approvals/{approval_id}")
def ai_approval_answer(approval_id: str, payload: AIApprovalAnswer, request: Request):
    """The user's decision on a tool call waiting on its approval card in
    their chat (gamma/ai_permissions.py): run it this once, for the rest of
    the conversation, from now on, or not at all. Authenticated like the
    chat itself; only the account whose chat asked can answer. 404 when no
    approval of theirs waits under that id: answered already, timed out,
    or its chat was stopped."""
    require_ws(request)
    if not ai_permissions.answer(approval_id, request.state.user_id or "", payload.decision, payload.note):
        raise HTTPException(404, "This approval is no longer waiting")
    return {"ok": True}


class AISteer(BaseModel):
    id: str = Field(min_length=1, max_length=64)   # the client's id of the queued message
    text: str = Field(default="", max_length=ai_steer.MAX_TEXT)
    images: list = Field(default_factory=list, max_length=ai_pictures.MAX_BUDGET)


@router.post("/ai/chat/steer/{reply_id}")
def ai_chat_steer(reply_id: str, payload: AISteer, request: Request):
    """A message the user hands to their chat reply while it runs (Steer,
    gamma/ai_steer.py): it joins the conversation at the reply's next
    boundary, and the stream's ``{"steered"}`` line says when. Authenticated
    like the chat; only the account whose reply it is can steer it. 404 when
    no reply of theirs runs under that id: it ended, and the client sends
    the message as the next one."""
    require_ws(request)
    if not payload.text.strip() and not payload.images:
        raise HTTPException(422, "Nothing to send")
    if not ai_steer.push(reply_id, request.state.user_id or "", payload.model_dump()):
        raise HTTPException(404, "This reply is no longer running")
    return {"ok": True}


class AIChatContextRequest(AIChatRequest):
    title: str = ""  # the conversation's name, the export's heading


@router.post("/ai/chat/context")
def ai_chat_context(payload: AIChatContextRequest, request: Request):
    """What /ai/chat would send the model for this request, as a Markdown
    file: the system prompt, the tools and every turn — the draft in the
    composer as the last one. PDFs go as their extracted text (a file to
    read or paste elsewhere); no provider is called, none needs to be set up."""
    ws = require_ws(request)  # a token too: the chat reads its workspace
    user_id = request.state.user_id
    try:  # the connection decides whether search_web rides along
        rt = require_ai_runtime(user_id, private_chat=_private_claude_session(request))
        entry = _resolve_model(rt, payload.model, "chat")
    except HTTPException:
        rt = entry = None
    # As the live chat sees it: a streamed chat, whose asking tools are armed.
    scope = _chat_scope(request, ws, user_id, payload, rt, entry, can_ask=True)
    tools = _chat_tools(payload, scope)
    if tools and entry and entry.get("tools") is False:
        tools = None  # the model answers without them (_checked_tools); never checked here
    try:
        _, messages, system, coverage, pictures = _chat_prompt(ws, payload, scope, tools, allow_native=False)
    except skills.SkillGone as e:
        return _failure_response(400, str(e), {"kind": "skill"})
    text = context_markdown(payload.title, system, messages, tools, coverage, pictures)
    return Response(text, media_type="text/markdown; charset=utf-8")


# Sync endpoint on purpose: the AI call can take minutes; FastAPI's threadpool
# keeps the event loop free for other requests meanwhile.
@router.post("/ai/chat")
def ai_chat(payload: AIChatRequest, request: Request):
    # The chat reads (and its tools edit) the request's workspace; the AI
    # providers are the account's own. A viewer, or a read-scope integration
    # token, gets no mutating tools (_chat_scope: auth.can_write, the rule
    # every write endpoint applies). A token reaches the chat through its
    # workspace (require_ws), never the account's provider settings.
    ws = require_ws(request)
    user_id = request.state.user_id
    try:
        browser = _private_claude_session(request)
        if not browser and payload.model in CLAUDE_MODEL_IDS:
            raise HTTPException(403, "Private Claude requires the owner's browser session")
        rt = require_ai_runtime(user_id, private_chat=browser)
        # The model the header shows, else the chat model; one no longer
        # offered is refused, never answered by another (the chat's error
        # card reads the kind: ai_client.failure_kind).
        entry = _resolve_model(rt, payload.model, "chat")
    except HTTPException as e:
        return _failure_response(e.status_code, e.detail, _failure_info(e))

    effort = resolve_effort(payload.effort)
    conf = rt["providers"].get(entry["provider"]) or {}
    private_claude = conf.get("protocol") == PrivateClaude.id
    if private_claude and effort not in claude_worker.EFFORT_LEVELS:
        effort = ""  # an old saved effort from a different provider uses Claude Code's default
    speed = resolve_speed(payload.speed)
    # Only a streamed reply can show an approval card and wait for it.
    scope = _chat_scope(request, ws, user_id, payload, rt, entry, effort, can_ask=payload.stream)
    # Set once the client is gone (Stop, a dropped connection; WatchedStream):
    # a tool call waiting on its approval card gives up, nothing runs for it,
    # and the provider turn being read ends at once (ai_steer.TurnRead).
    stopped = Alarm()
    # The conversation the agent loop grows across tool rounds (agent mode);
    # how many of the oldest turns are left out, and the budget for what the
    # message points at, to fit the model's window.
    state = {"drop": 0, "quote": passage_budget(payload)}
    cache_key = _cache_key(user_id, ws, payload)
    history_len = len([h for h in payload.history if isinstance(h, dict) and not h.get("error")])
    # Unlimited rounds lifts the round and change limits — only where Stop can
    # end the loop (a streamed reply: WatchedStream), and on a shared AI
    # connection only under the admin's daily allowance, which the transport
    # checks before every turn (ai_client.check_allowance), or for an
    # administrator. With no allowance the per-message limits are all that
    # bound a member's or a guest's reply on the admin's key.
    asked_unlimited = payload.tool_rounds_unlimited and payload.stream
    unbounded = asked_unlimited and (not is_server_id(entry["provider"]) or bool(conf.get("allowance"))
                                     or request.state.is_admin)
    window = ai_catalog.context_window(entry["provider"], conf, entry["model"])[0] if conf else 0
    # What else the model takes: pictures (one that reads text only gets
    # none, nor a tool that answers with one) and how long a reply, its
    # thinking included.
    pictures = (ai_catalog.image_input(entry["provider"], conf, entry["model"])[0] is not False) if conf else True
    scope["pictures"] = pictures
    cap = ai_catalog.reply_cap(conf, entry["model"]) if conf else DEFAULT_MAX_TOKENS

    def open_upstream(messages, system, pdf_b64s, stream, call_tools=None, images=None):
        """One provider turn. ``call_tools`` / ``images`` differ for a
        helper's turn, which carries its own narrow tool set and none of
        the user's pictures."""
        try:
            return _open_ai(messages, system, entry, rt, pdf_b64s, effort=effort, speed=speed, timeout=180,
                            max_tokens=cap, images=state["images"] if images is None else images, stream=stream,
                            tools=tools if call_tools is None else call_tools,
                            cache_key=cache_key + ("" if call_tools is None else ":helper"))
        except claude_worker.RequestTooLarge as e:
            # Let the normal context trimming / tool-result elision handle a local worker limit too.
            raise UpstreamError(413, str(e)) from e

    tools = _chat_tools(payload, scope)
    # A model that can't call tools on its connection answers as a plain
    # chat. An integration token's request only applies a stored verdict.
    live = not is_token(request)
    tools_off = _checked_tools(user_id, rt, entry, live) if tools else ""
    if tools_off:
        tools = None
    # tools may reroute openai → /v1/responses, so the wire is settled once;
    # a helper's turn carries tools too, so it goes over the same one.
    proto = _wire_protocol(rt, entry, tools) if tools else None
    # The second agent read_paper hands a document to (gamma/ai_agent.py).
    # It answers on the same connection, in its own conversation, and its
    # tokens are metered here like the chat's own. What it is doing goes
    # onto a streamed reply as {"helper"} lines, from the thread that runs
    # it: the loop is inside the call that started it until it answers.
    inbox = queue.Queue(maxsize=RELAY_LINES)

    def helper_status(status):
        try:
            inbox.put_nowait(json.dumps({"helper": status}) + "\n")
        except queue.Full:
            pass  # read too slowly: the helper's next line is its whole state again

    scope["helper"] = Helper(
        ws=ws, on_usage=lambda usage: count_usage(usage),
        on_status=helper_status if payload.stream else None,
        open_call=lambda talk, htools: open_upstream(talk.messages, talk.system, talk.files,
                                                     True, htools, []),
        read_events=lambda resp: _sse_events(resp, proto),
        stopped=stopped,
    ) if tools and scope["delegates"] else None
    # Which model answers, at what effort and speed, with tools or not — the
    # reply's footer names them, and the coverage chip's advice depends on
    # the tools. The speed starts as the one the wire asks for and becomes
    # the one the provider says it served (_served_speed).
    answered = {"id": entry["id"], "name": entry["model"], "effort": effort,
                "speed": _sent_speed(speed, rt, entry, tools), "tools": bool(tools)}
    if tools_off:
        answered["tools_off"] = tools_off
    # Each call's report is recorded with what it cost (ai_usage.recorder,
    # which puts billing and cost on it): at the speed the wire asked for,
    # unless the report names the one that served it — so it is recorded
    # before _served_speed takes that off the report.
    count_usage = ai_usage.recorder("chat", entry, rt, answered["speed"])

    # What one picture costs on the wire this call goes over, for the
    # window estimate (every picture is normalized to one size first).
    picture_cost = (ai_protocols.get(_wire_protocol(rt, entry, tools)) or ai_protocols.Protocol).picture_tokens

    def prepared(allow_native):
        """_chat_prompt at the state's drop and budget, keeping the coverage
        report and the pictures."""
        pdf_b64s, messages, system, coverage, sent = _chat_prompt(
            ws, payload, scope, tools, allow_native, state["drop"], pictures_ok=pictures,
            quote_budget=state["quote"])
        state["coverage"] = coverage
        state["images"] = sent
        return pdf_b64s, messages, system

    def give_way() -> bool:
        """Make the next attempt smaller: leave out more of the oldest turns
        and, once none is left, quote less of what this message points at
        (the selection is what the user asks about, so it goes last). False
        when neither can give any more."""
        if state["drop"] < history_len:
            state["drop"] = _next_drop(state["drop"], history_len)
            return True
        smaller = _smaller_quote(state["quote"], scope["quoted"].get("wanted", 0))
        if smaller:
            state["quote"] = smaller
        return bool(smaller)

    def fitted(allow_native):
        """prepared(), given way (give_way) until the estimate fits the
        model's window (when a source knows it) — before the provider has to
        refuse the request."""
        was = (state["drop"], state["quote"])
        pdf_b64s, messages, system = prepared(allow_native)
        while (window and prompt_tokens(messages, system, tools, state["images"], picture_cost)
               > window - cap - _ESTIMATE_SLACK and give_way()):
            pdf_b64s, messages, system = prepared(allow_native)
        if (state["drop"], state["quote"]) != was:
            log.info(f"[ai_chat] {state['drop']} oldest turns left out, {state['quote']} chars for what "
                     f"the message points at, to fit the {window}-token window")
        return pdf_b64s, messages, system

    def open_with_fallback(stream):
        """Open the upstream call; if the provider refuses native PDF parts
        (a 4xx before any bytes — compatible servers may), retry with
        extracted text. Auth and rate-limit failures
        aren't about the PDF and are raised as they are. A provider that
        rejected native parts and then succeeded as text is remembered, so
        later requests skip the wasted multi-MB upload. A prompt the
        provider calls too long is retried with more of the oldest turns
        left out, then with less of what the message points at (give_way;
        a window no source knew, or an estimate that fell short)."""
        attempts = (False,) if entry["provider"] in _NATIVE_PDF_REJECTED else (True, False)
        for native in attempts:
            too_long = False
            while True:
                pdf_b64s, messages, system = fitted(native)
                try:
                    resp = open_upstream(messages, system, pdf_b64s, stream)
                    if not native and True in attempts and not too_long and not private_claude:
                        _NATIVE_PDF_REJECTED.add(entry["provider"])
                    state.update(messages=messages, system=system, pdf_b64s=pdf_b64s)
                    return resp
                except UpstreamError as e:
                    attachment = e.__cause__ if isinstance(e.__cause__, claude_worker.AttachmentTooLarge) else None
                    if attachment and attachment.kind == "pdf" and native:
                        # The worker's PDF count/byte cap cannot be fixed by trimming text or turns.
                        log.info(f"[ai_chat] {e}; using extracted PDF text instead")
                        break
                    if failure_kind(e) == "too_long" and give_way():
                        too_long = True
                        log.info(f"[ai_chat] prompt too long for the provider, retrying with "
                                 f"{state['drop']} oldest turns left out, {state['quote']} chars for "
                                 f"what the message points at")
                        continue
                    sent_files = pdf_b64s or any(m.get("files") for m in messages)
                    if attachment or not (native and sent_files and 400 <= e.status < 500
                                          and e.status not in (401, 403, 429)):
                        raise
                    too_long = failure_kind(e) == "too_long"
                    log.warning(f"[ai_chat] {_protocol(rt, entry)} provider rejected native PDF parts, "
                                f"retrying as text: {e}")
                    break

    def steer_turn(item: dict) -> dict:
        """The user turn of a message steered into this reply: its text and
        its pictures (none for a model that reads text only), named under
        it as a question's are."""
        text = str(item.get("text") or "").strip()
        shown = []
        if pictures and item.get("images"):
            with connect_pages_db(ws) as conn:
                shown, _ = ai_pictures.request_pictures(ws, conn, item["images"], payload.max_pictures)
        lines = ai_pictures.label_lines(shown)
        content = f"{text}\n\n{lines}" if text and lines else text or lines
        return {"role": "user", "content": content, **({"images": ai_pictures.parts(shown)} if shown else {})}

    def steer_line(steering) -> str:
        """The line after the stream's head when the reply takes steered
        messages: the id the client steers it by."""
        return json.dumps({"steer": steering.id}) + "\n" if steering else ""

    def agent_events(first_resp, steering=None):
        """This reply's tool loop (gamma/ai_agent.py) with the chat's two
        pauses wired in: a permission set to Ask stops on an approval card,
        and a fetch a sign-in page, bot check or paywall stopped waits here
        for the PDF the user's own browser can get. Both need a live client,
        so a non-streamed reply only gets the approval-free loop."""
        loop = AgentLoop(
            ws=ws, scope=scope, tools=tools,
            conversation=Conversation(state["messages"], state["system"], state["pdf_b64s"]),
            open_round=lambda talk: open_upstream(talk.messages, talk.system, talk.files, True),
            read_events=lambda resp: _sse_events(resp, proto),
            on_usage=count_usage,
            max_rounds=payload.tool_rounds,
            unbounded=unbounded,
            gate=ApprovalGate(ws, scope, user_id, stopped),
            settle=PaperWait(ws, scope, scope["handoff_user"], stopped) if scope["paper_wait"] else None,
            pictures=pictures,
            stopped=stopped,
            steering=steering,
        )
        return loop.run(first_resp)

    try:
        if payload.stream:
            # Open upstream eagerly: connection/auth errors still become a
            # proper HTTP error instead of dying inside a committed stream.
            resp = open_with_fallback(True)

            # First lines: what the model was given (per-document coverage,
            # native file vs text) so the UI can show "pages 1–9 of 22" and
            # "provider refused the PDF file" instead of leaving it implicit;
            # then which model answers, at what effort.
            head = (json.dumps({"context": state["coverage"]}) + "\n") if state.get("coverage") else ""
            head += json.dumps({"model": answered}) + "\n"
            if state["drop"]:
                # Oldest turns left out to fit the window — the chat says so.
                head += json.dumps({"trimmed": {"turns": state["drop"]}}) + "\n"
            if shortened := _shortened(payload, scope):
                # A passage or block the message pointed at went short: by
                # the budget (the composer's chip said so) or to fit the window.
                head += json.dumps({"shortened": shortened}) + "\n"

            if tools:
                def agent_ndjson():
                    steering = ai_steer.open_reply(user_id, steer_turn)
                    try:
                        if first := head + steer_line(steering):
                            yield first
                        for kind, data in agent_events(resp, steering):
                            if kind == "usage" and _served_reply_model(answered, data):
                                yield json.dumps({"model": answered}) + "\n"
                            if kind == "limit" and asked_unlimited and not unbounded:
                                data = {**data, "withheld": True}  # Unlimited asked for, not given here
                            yield json.dumps({kind: data}) + "\n"
                    except Exception as e:
                        log.warning(f"[ai_chat] agent stream error: {e}")
                        yield json.dumps({"error": failure_detail(e), **_failure_info(e, rt, entry)}) + "\n"
                    finally:
                        if steering:
                            steering.close()
                        # A reply its client left (Stop, a dropped connection)
                        # lets go of the paper requests it asked for, as the
                        # card's Dismiss does: nobody waits on them now, so
                        # Background tasks and Gamma Connector leave them.
                        # One the user's browser already delivered stays.
                        if stopped.is_set():
                            for rid in scope["handoffs"]:
                                fetch_handoff.dismiss(scope["handoff_user"], rid)

                return WatchedStream(keepalive_lines(agent_ndjson(), "ai_chat", abandoned=stopped, inbox=inbox),
                                     stopped, media_type="application/x-ndjson")

            def ndjson():
                # One provider turn, and one more for each time the user
                # steered a message in while the model wrote (ai_steer): the
                # turn stops at once (ai_steer.TurnRead), what it wrote so far
                # and the message join the conversation, and the model goes on.
                steering = None if private_claude else ai_steer.open_reply(user_id, steer_turn)
                current = resp
                try:
                    if first := head + steer_line(steering):
                        yield first
                    while True:
                        usage, text, truncated = [], [], False
                        with ai_steer.TurnRead(current, steering, stopped if private_claude else None) as read:
                            for kind, data in read.events(_sse_events(current, _protocol(rt, entry))):
                                if kind in ("text", "reasoning") and steering and steering.pending():
                                    break               # cut short: the steered message goes next
                                if kind == "text":
                                    text.append(data)
                                    yield json.dumps({"delta": data}) + "\n"
                                elif kind == "reasoning":
                                    # Saved with the reply and sent back on the next turn.
                                    said = reasoning_text(data)
                                    if said:
                                        yield json.dumps({"reasoning": said}) + "\n"
                                elif kind == "usage":
                                    usage.append(data)
                                elif kind == "stop":
                                    read.ended()
                                    if truncated_stop(data):
                                        truncated = True
                                        yield json.dumps({"truncated": True}) + "\n"
                        current.close()
                        # The provider's token report closes the turn — after
                        # the model line again when it served another speed.
                        for u in usage:
                            count_usage(u)
                            if _served_reply_model(answered, u):
                                yield json.dumps({"model": answered}) + "\n"
                            yield json.dumps({"usage": u}) + "\n"
                        steered = steering.take() if steering and not truncated else None
                        if not steered:
                            break
                        messages = state["messages"]
                        if "".join(text).strip():
                            messages.append({"role": "assistant", "content": "".join(text)})
                        messages.append(steered["turn"])
                        yield json.dumps({"steered": {"ids": steered["ids"]}}) + "\n"
                        current = open_upstream(messages, state["system"], state["pdf_b64s"], True)
                except Exception as e:
                    log.warning(f"[ai_chat] stream error: {e}")
                    yield json.dumps({"error": failure_detail(e), **_failure_info(e, rt, entry)}) + "\n"
                finally:
                    current.close()
                    if steering:
                        steering.close()

            if private_claude:
                return WatchedStream(keepalive_lines(ndjson(), "ai_chat", abandoned=stopped),
                                     stopped, media_type="application/x-ndjson")
            return StreamingResponse(keepalive_lines(ndjson(), "ai_chat"),
                                     media_type="application/x-ndjson")
        if tools:
            # The tool loop is SSE-based on every protocol; join it for
            # non-stream callers and return the actions alongside the text.
            parts, actions, usage, truncated, limit = [], [], None, False, None
            for kind, data in agent_events(open_with_fallback(True)):
                if kind == "delta":
                    parts.append(data)
                elif kind == "action":
                    actions.append(data)
                elif kind == "usage":
                    _served_reply_model(answered, data)
                    usage = _add_usage(usage, data)
                elif kind == "truncated":
                    truncated = True
                elif kind == "limit":
                    limit = data
                # "progress" previews only matter to a live UI
            shortened = _shortened(payload, scope)
            return {"response": "".join(parts), "actions": actions, "model": answered,
                    "context": state.get("coverage") or [],
                    **({"usage": usage} if usage else {}),
                    **({"truncated": True} if truncated else {}),
                    **({"limit": limit} if limit else {}),
                    **({"trimmed": {"turns": state["drop"]}} if state["drop"] else {}),
                    **({"shortened": shortened} if shortened else {})}
        usage = []
        with open_with_fallback(False) as resp2:
            text = _read_reply(resp2, _protocol(rt, entry), usage.append)
        for u in usage:
            count_usage(u)
            _served_reply_model(answered, u)
        shortened = _shortened(payload, scope)
        return {"response": text, "model": answered, "context": state.get("coverage") or [],
                **({"usage": usage[0]} if usage else {}),
                **({"trimmed": {"turns": state["drop"]}} if state["drop"] else {}),
                **({"shortened": shortened} if shortened else {})}
    except CallRefused as e:
        return _failure_response(e.status_code, e.detail, _failure_info(e, rt, entry))
    except skills.SkillGone as e:
        return _failure_response(400, str(e), {"kind": "skill"})
    except HTTPException:
        raise
    except Exception as e:
        if tools and live and not private_claude and _tool_refusal(e):
            _forget_tools(user_id, entry)
        log.warning(f"[ai_chat] API error: {e}")
        return _failure_response(502, f"AI call failed: {e}", _failure_info(e, rt, entry))
