// The AI connect dialog's state (useProviderEditor) and the helpers its
// forms (ProviderForm.jsx) share; the services it connects, the chat setup
// card's tiles and each sign-in's words are aiServices.js. A module of its
// own because App holds the account's editor from startup, while the
// Settings dialog and the chat are fetched on first use
// (docs/dev/frontend-refactor.md, "Lazy boundaries").
import React from "react";
import { API, apiJson } from "../shared/lib/utils";
import { friendlyApiError } from "../library/libraryUtils";
import { T, t } from "../shared/i18n/i18n.js";
import { keyOptional, signInAddress, signInWords } from "./aiServices.js";

// A provider's model list as stored: comma-separated names.
export const modelList = (raw) => (raw || "").split(",").map((name) => name.trim()).filter(Boolean);

// Who may use a shared entry (gamma/ai_settings.py "access"): every account,
// every account and the guests too, or the accounts named — what a new
// shared entry starts with, and the few words its card says ("For …").
export const DEFAULT_ACCESS = { who: "everyone", users: [], guests: false };

export function accessSummary(access) {
  const a = access || DEFAULT_ACCESS;
  if (a.who !== "selected") return a.guests ? t("every account and guests") : t("every account");
  const names = a.users || [];
  if (!names.length) return t("no account yet — administrators only");
  return names.length <= 3 ? names.join(", ") : t("{names} and {n} more", { names: names.slice(0, 2).join(", "), n: names.length - 2 });
}

// The plan labels and notes of the server's named services
// (gamma/ai_protocols/services.py), named here so the catalog has them; the
// menus and hints translate them as they render.
export const SERVICE_WORDING = [
  T("API key"), T("API key (China)"), T("Coding plan subscription"), T("Coding plan subscription (China)"),
  T("Pay as you go"), T("Subscription"), T("On this computer or network"),
  T("Alibaba's terms allow the Coding Plan only inside coding tools such as Qwen Code, and other use may get the plan suspended."),
  // A protocol's note (gamma/ai_protocols/gemini.py GeminiSignIn.note).
  T("Since June 2026 Google serves this sign-in only to Gemini Code Assist Standard and Enterprise, through your organization's Google Cloud project. Google's terms forbid using Gemini CLI's sign-in in other apps, and accounts have been suspended for it. A Gemini API key from Google AI Studio is the supported way."),
];

// The page runs at a loopback address, so this browser shares the server's
// machine and the server can catch the sign-in's localhost redirect itself.
export const onThisMachine = () => /^(localhost|127(\.\d+){3}|\[::1\])$/.test(window.location.hostname);

// A form's sign-in fields once it is connected, or before a new start
// (`oauthReady`: the server holds the sign-in, so Connect completes it, a
// setup Google refused tried again; the Gemini project typed stays).
const SIGN_IN_CLEARED = { oauthState: "", oauthCallback: "", oauthLocal: false, oauthDevice: null, oauthWaitError: "",
  oauthReady: false };

// The connect dialog's state, one path for both provider lists: the
// account's own (App: `base` /api/ai/providers, sign-ins under
// /api/ai/oauth) and the server's shared entries, Settings → AI → Models ›
// Shared with everyone (/api/admin/ai-providers, sign-ins under `base`
// too). ProviderForm's
// `value` contract over the REST collection `base` (POST adds, PUT/DELETE
// `${base}/<id>`, each answering with the list; a sign-in goes through
// `${signIn}/<protocol>/start`, `status` while the server may catch it,
// and `complete`). The model picker lists live through /api/ai/model-catalog,
// which takes a saved entry's id (a shared one from an admin).
// `onSaved(list)` hears every change `run` saved, with the list it answered
// (the account refreshes its model list and login check, Shared with
// everyone says so; both read their plans again, a save may have signed a
// subscription in again); `onConnected(entry, form)` hears a connection
// this dialog just made, once it is saved with its models — both lists
// test it right away. `shared` (Shared with everyone) gives every form an
// `access` — who may use the entry — that is saved with it.
export function useProviderEditor({ info, setInfo, base, signIn = base, onSaved, onConnected, shared = false }) {
  const [form, setForm] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [catalog, setCatalog] = React.useState(null); // null | {loading} | {models, facts} | {error}
  const [customModel, setCustomModel] = React.useState(""); // the Models step's "Add by name" field
  const catalogRequest = React.useRef(0);
  const protocolOf = (id) => info?.protocols?.find((p) => p.id === id);
  // Sign-in protocols (ChatGPT, Gemini) have no key/base-URL fields — the
  // server marks them with auth: "oauth" in the protocols payload.
  const isOauth = (id) => protocolOf(id)?.auth === "oauth";
  const signInAt = (protocol) => `${signIn}/${encodeURIComponent(protocol)}`;
  const stored = form?.id ? info?.providers?.find((p) => p.id === form.id) : null;
  // What the live list is for; `oauthConnectedAt` re-lists after a
  // reconnect that keeps the entry's id.
  const target = JSON.stringify([form?.id, form?.protocol, form?.api_key, form?.base_url, form?.oauthConnectedAt]);
  const targetRef = React.useRef(target);
  targetRef.current = target;
  const formModels = modelList(form?.models);

  // API protocols list live from the provider (the typed key, the stored
  // one when editing, or none for an endpoint that needs none); a ChatGPT
  // sign-in lists through the entry's token. Beside the names come what the
  // catalogs know of each (`facts`: {model: {context, images, price}}).
  async function loadModelCatalog() {
    if (!form) return;
    const request = ++catalogRequest.current;
    const at = target;
    setCatalog({ loading: true });
    try {
      const d = await apiJson(`${API}/ai/model-catalog`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider_id: form.id || "", protocol: form.protocol,
          api_key: form.api_key.trim(), base_url: form.base_url.trim() }),
      });
      if (request === catalogRequest.current && at === targetRef.current) setCatalog({ models: d.models || [], facts: d.facts || {} });
    } catch (err) {
      if (request === catalogRequest.current && at === targetRef.current) setCatalog({ error: friendlyApiError(err) });
    }
  }
  // A sign-in that isn't connected yet can't list models: its list comes
  // from the signed-in account, so the fetch waits for Connect.
  const oauthPending = !!form && isOauth(form.protocol) && !stored?.oauth_connected;
  // Credential edits are debounced, and a stale answer is dropped. An
  // endpoint that needs no key lists without one (a custom one once it has
  // an address: keyOptional).
  const keyless = !!form && keyOptional(form, info);
  React.useEffect(() => {
    setCatalog(null);
    const ready = form && (isOauth(form.protocol) ? stored?.oauth_connected : form.api_key?.trim() || stored?.key_hint || keyless);
    if (!ready) return;
    const timer = setTimeout(loadModelCatalog, 500);
    return () => { clearTimeout(timer); catalogRequest.current++; };
  }, [target, stored?.oauth_connected, keyless]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { setCustomModel(""); }, [form?.id, form?.protocol]);

  // "Open ChatGPT sign-in" / "Open Google sign-in": the OAuth page in a new
  // tab. The server listens for its redirect when this browser shares its
  // machine (`oauthLocal`), and otherwise ChatGPT offers a device code
  // (`oauthDevice`); either way the form asks `status` until the server has
  // the sign-in. Elsewhere ChatGPT's redirect page fails to load and its
  // address is pasted, and Google's page shows a code to paste.
  async function startSignIn() {
    setError("");
    const protocol = form?.protocol;
    try {
      const d = await apiJson(`${signInAt(protocol)}/start`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ local: onThisMachine(), device: true }),
      });
      setForm((f) => (f?.protocol === protocol
        ? { ...f, ...SIGN_IN_CLEARED, oauthState: d.state, oauthLocal: !!d.local, oauthDevice: d.device || null } : f));
      window.open(d.auth_url, "_blank", "noopener");
    } catch (err) {
      setError(err.message);
    }
  }

  // The form and list as they are now, for the waits below.
  const latest = React.useRef({});
  latest.current = { form, info };
  const completing = React.useRef("");

  // Finish the sign-in (or a reconnect) with the pasted address, or with ""
  // once the server has it. The form stays open on the entry so its models
  // can be picked from the account's live list — unless the chat's setup
  // card opened it and the sign-in already brought models.
  async function connectSignIn(callback = "") {
    const f = latest.current.form;
    if (!f?.oauthState) { setError(signInWords(f?.protocol).unstarted); return; }
    if (completing.current === f.oauthState) return;
    completing.current = f.oauthState;
    let made = null;
    try {
      await run(async () => {
        const next = await apiJson(`${signInAt(f.protocol)}/complete`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state: f.oauthState, callback, provider_id: f.id || "", name: f.name.trim(), models: f.models.trim(),
            ...((f.oauthProject || "").trim() ? { project: f.oauthProject.trim() } : {}) }),
        });
        const connected = f.id ? next.providers.find((p) => p.id === f.id)
          : next.providers.find((p) => !(latest.current.info?.providers || []).some((old) => old.id === p.id));
        if (connected && f.fromChat && modelList(connected.models).length) made = connected;
        else if (connected) {
          setForm((current) => current?.oauthState === f.oauthState
            ? { ...current, ...SIGN_IN_CLEARED, id: connected.id, models: connected.models || "",
                oauthConnectedAt: Date.now(), fresh: current.fresh || !f.id }
            : current);
        }
        return next;
      });
    } finally {
      completing.current = "";
    }
    if (made) onConnected?.(made, f);
  }

  // While the server may catch the sign-in itself, ask every few seconds
  // (a device code is polled with OpenAI on these calls, at its own pace).
  const watching = form && isOauth(form.protocol) && form.oauthState && (form.oauthLocal || form.oauthDevice)
    && !form.oauthWaitError ? form.oauthState : "";
  const watchingAt = watching ? signInAt(form.protocol) : "";
  React.useEffect(() => {
    if (!watching) return undefined;
    let stopped = false;
    let timer = 0;
    const ask = async () => {
      try {
        const s = await apiJson(`${watchingAt}/status`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state: watching }),
        });
        if (stopped) return;
        if (s.ready) {
          setForm((f) => (f?.oauthState === watching ? { ...f, oauthReady: true } : f));
          connectSignIn("");
          return;
        }
        if (s.error) { setForm((f) => (f?.oauthState === watching ? { ...f, oauthWaitError: s.error } : f)); return; }
      } catch {}
      if (!stopped) timer = setTimeout(ask, 2500);
    };
    timer = setTimeout(ask, 2500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [watching]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back from the sign-in tab with its address copied: where the browser
  // lets a page read the clipboard (Chromium, asking once), connect with it.
  const pasting = form && isOauth(form.protocol) && form.oauthState && !form.oauthLocal ? form.oauthState : "";
  React.useEffect(() => {
    if (!pasting || !navigator.clipboard?.readText || !navigator.permissions?.query) return undefined;
    let tried = "";
    const onFocus = async () => {
      try {
        if ((await navigator.permissions.query({ name: "clipboard-read" })).state === "denied") return;
        const text = (await navigator.clipboard.readText()).trim();
        if (text === tried || !signInAddress(text, pasting)) return;
        tried = text;
        setForm((f) => (f?.oauthState === pasting ? { ...f, oauthCallback: text } : f));
        connectSignIn(text);
      } catch {}
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [pasting]); // eslint-disable-line react-hooks/exhaustive-deps

  // One change to the list (a save here, a delete from the row): busy while
  // it runs, the list it answers with kept, the form closed on request.
  async function run(call, closeForm = false) {
    setBusy(true);
    setError("");
    try {
      const next = await call();
      setInfo(next);
      if (closeForm) setForm(null);
      onSaved?.(next);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    const f = form;
    if (!f) return;
    const oauth = isOauth(f.protocol);
    const callback = oauth ? (f.oauthCallback || "").trim() : "";
    // A typed callback completes the sign-in (or a reconnect), and so does
    // Connect on a sign-in the server already holds: a setup Google refused
    // (a Gemini project to name) is tried again without signing in again.
    if (callback || (oauth && f.oauthState && f.oauthReady)) { await connectSignIn(callback); return; }
    if (oauth && !f.id) {
      setError(f.oauthState ? signInWords(f.protocol).unfinished : signInWords(f.protocol).unstarted);
      return;
    }
    if (!oauth && !f.id && !f.api_key.trim() && !keyOptional(f, info)) { setError(t("An API key is required.")); return; }
    // A plain field edit (name/models — plus key, base URL and billing for
    // key entries; a sign-in is always a subscription). A connection made in
    // this dialog (`fresh` survives the sign-in step, which keeps the form
    // open on the new entry) is handed on once saved.
    let made = null;
    await run(async () => {
      const next = await apiJson(`${base}${f.id ? `/${encodeURIComponent(f.id)}` : ""}`, {
        method: f.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ protocol: f.protocol, name: f.name.trim(), base_url: f.base_url.trim(), models: f.models.trim(),
          test_model: (f.test_model || "").trim(), ...(f.api_key.trim() ? { api_key: f.api_key.trim() } : {}),
          ...(oauth ? {} : { billing: f.billing || "" }),
          ...(f.access ? { access: f.access } : {}) }),
      });
      made = f.id ? (f.fresh ? next.providers.find((p) => p.id === f.id) : null)
        : next.providers.find((p) => !(info?.providers || []).some((old) => old.id === p.id));
      return next;
    }, true);
    if (made) onConnected?.(made, f);
  }

  // A new connection's form, set to `service`: a protocol id, a named
  // service's id (a tile of the Models pane's first run), "custom" (a
  // custom endpoint) or "other" (the first named service, else a custom
  // endpoint). Without one it starts on the first tile, the subscription
  // sign-in. `list` stands in for `info` when the form opens right as the
  // list lands; `fromChat` marks the chat's setup card as the opener.
  function startAdd(service = "", { list = info, fromChat = false } = {}) {
    setError("");
    const protocols = list?.protocols || [];
    const services = list?.services || [];
    const preset = services.find((s) => s.id === service) || (service === "other" ? services[0] : null);
    const custom = service === "custom" || (service === "other" && !preset);
    const protocol = preset?.protocol || (custom ? protocols.find((p) => p.auth !== "oauth")?.id : service) || "";
    setForm({
      id: "", protocol: protocols.some((p) => p.id === protocol) ? protocol : (protocols.find((p) => p.auth === "oauth") || protocols[0])?.id || "chatgpt",
      name: "", api_key: "", base_url: preset?.base_url || "", models: "", test_model: "", billing: "",
      ...(custom ? { custom: true } : {}),
      ...(fromChat ? { fromChat: true } : {}),
      ...(shared ? { access: DEFAULT_ACCESS } : {}),
    });
  }

  return {
    aiKeysForm: form,
    setAiKeysForm: setForm,
    aiKeysInfo: info,
    aiKeysBusy: busy,
    aiKeysError: error,
    setAiKeysError: setError,
    aiModelCatalog: catalog,
    formOauthPending: oauthPending,
    formModels,
    customModel,
    setCustomModel,
    aiProtocolOf: protocolOf,
    isOauthProto: isOauth,
    startSignIn,
    connectSignIn,
    loadModelCatalog,
    addCatalogModel: (m) => m && setForm((f) => {
      if (!f) return f;
      const cur = modelList(f.models);
      return cur.includes(m) ? f : { ...f, models: [...cur, m].join(", ") };
    }),
    removeModel: (m) => setForm((f) => f ? { ...f, models: modelList(f.models).filter((x) => x !== m).join(", ") } : f),
    submitAiProvider: submit,
    run,
    startAdd,
    // An entry's form, which opens on its models (the service and the
    // credential said in a line each); `open: "credential"` opens on the
    // key or the sign-in instead (a failure's Update key / Sign in again).
    startEdit: (p, { open = "" } = {}) => {
      setError("");
      setForm({ id: p.id, protocol: p.protocol, name: p.name || "", api_key: "", base_url: p.base_url || "", models: p.models || "",
        test_model: p.test_model || "", billing: p.billing_override || "", ...(shared ? { access: p.access || DEFAULT_ACCESS } : {}),
        ...(open ? { open } : {}) });
    },
    close: () => { setForm(null); setError(""); },
  };
}
