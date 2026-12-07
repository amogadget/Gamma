// Settings → AI → Tools & permissions › Web: what the assistant's general
// web search goes through, its hint saying what that is now (the server's
// `now`: what Automatic picked, or that a chat has no web search), and the
// engines it offers (Brave Search, Tavily, SearXNG) nested under that
// choice, the ones not set up folded into one row whose menu sets one up;
// then OpenAlex's optional key, a row of its own, since it is no engine of
// that menu. The keys are the account's,
// kept on the server and write-only like the AI keys: GET
// /api/ai/search-services masks them (gamma/search_services.py). Scholarly
// search (Crossref, arXiv, OpenAlex) needs none of this; the OpenAlex key
// only lifts its daily budget. A service the menu offers that is not set up
// says so in the menu, and chosen, turns the choice amber with a line under
// it: picking it leaves the chats without web search, as Automatic with
// nothing to take does. The
// SearXNG instance and the OpenAlex key every account shares are the
// server's (Server › Online services, SettingsServerOptions.jsx); a row an
// account takes from there says so, and for an admin leads there.
import React from "react";
import { API, apiJson } from "../shared/lib/utils";
import { friendlyApiError } from "../library/libraryUtils";
import { ActionMenu, MenuSelect } from "../shared/ui/Menus";
import { FormNotice, PasswordInput, Row } from "./SettingsKit";
import { DialogButtons, Field, SubDialog } from "./DialogKit";
import { useSettingsRead } from "./settingsReads.js";
import { useSettingsNav } from "./settingsNav.js";
import { BookIcon, GlobeIcon, KeyIcon, SearchIcon, ServerIcon, Trash2Icon } from "../shared/ui/Icons";
import { MorphText } from "../shared/ui/MotionWidgets";
import { T, localeTag, t } from "../shared/i18n/i18n.js";

// Per service: the form's fields, where to get them, the row's icon,
// whether the assistant works without it (`optional`), and the Server row
// that sets it for every account (`everyone`).
const SERVICE_FORMS = {
  brave: {
    icon: SearchIcon,
    hint: T("Brave Search API dashboard (api-dashboard.search.brave.com) › API keys. Its plans include monthly free credits."),
    fields: [{ id: "api_key", label: T("API key"), secret: true, placeholder: "BSA…" }],
  },
  tavily: {
    icon: SearchIcon,
    hint: T("Tavily (app.tavily.com) › API Keys. Its free plan includes 1,000 searches a month."),
    fields: [{ id: "api_key", label: T("API key"), secret: true, placeholder: "tvly-…" }],
  },
  searxng: {
    icon: ServerIcon,
    everyone: T("SearXNG for every account"),
    hint: T("The address of a SearXNG instance with the JSON format turned on (search › formats in its settings.yml)."),
    fields: [{ id: "url", label: T("Address"), secret: false, placeholder: "https://search.example.org" }],
  },
  openalex: {
    icon: BookIcon,
    optional: true,
    everyone: T("OpenAlex key for every account"),
    hint: T("A free key from openalex.org/settings/api: ten times the keyless daily budget, and searches that are not paused when OpenAlex is busy."),
    fields: [{ id: "api_key", label: T("API key"), secret: true }],
  },
};

// The engines, in the menu's order; a service one is `service`.
const ENGINES = [
  ["auto", T("Automatic")],
  ["ai", T("Your AI connection")],
  ["brave", "Brave Search", "brave"],
  ["tavily", "Tavily", "tavily"],
  ["searxng", "SearXNG", "searxng"],
  ["off", T("Off")],
];
// Whether a service can carry the search: set up by the account, or
// provided by this server. Unknown (still reading) counts as ready.
const ready = (service) => !service || service.configured || service.server;

// A set-up service shows its first plain field (an address), else its
// key's hint.
function serviceHint(service, result) {
  if (result?.busy) return t("Testing…");
  if (result) return result.ok ? `✓ ${result.text}` : result.error;
  const form = SERVICE_FORMS[service.id];
  if (service.configured) {
    const plain = form?.fields.find((f) => !f.secret);
    const key = form?.fields.find((f) => f.secret);
    return plain ? service.fields[plain.id] : t("Key {hint}", { hint: service.fields[key?.id] || "" });
  }
  if (service.server) return t("Provided by this server");
  return form?.optional ? t("Optional key: a larger daily budget for paper searches") : t("Not set up");
}

// "Search the web with"'s line: what a chat searches with now when the
// choice is Automatic (the server's `now`), or that it has nothing to take;
// else what web search is for. `now` is undefined from a server that does
// not say.
function engineHint(engine, now, byId) {
  if (engine === "auto" && now === "") return t("No web search: set up a service below");
  if (engine === "auto" && now === "ai") return t("Now: your AI connection's own search");
  if (engine === "auto" && now) return t("Now: {service}", { service: byId[now]?.label || now });
  if (engine === "ai" && now === "") return t("Your AI connection has no web search of its own");
  return t("Current facts, documentation, news, and pages the registries miss");
}

// One service's dialog: its fields as a form, Enter saving. Secret fields
// start empty (empty keeps the stored one); plain ones as the server has them.
function ServiceDialog({ form, setForm, busy, error, onSave, onClose }) {
  const spec = SERVICE_FORMS[form.service];
  return (
    <SubDialog draft={form.fields} title={form.label} onClose={onClose}>
      <form className="settingsForm" noValidate onSubmit={(event) => { event.preventDefault(); if (!busy) onSave(); }}>
        <FormNotice tone="info" className="settingsNoMargin">{t(spec.hint)}</FormNotice>
        {spec.fields.map((f, i) => {
          const props = {
            spellCheck: false, placeholder: f.placeholder || "", value: form.fields[f.id], autoFocus: i === 0, "aria-label": t(f.label),
            onChange: (event) => setForm((prev) => ({ ...prev, fields: { ...prev.fields, [f.id]: event.target.value } })),
          };
          return (
            <Field key={f.id} label={t(f.label)} hint={f.secret && form.configured ? t("Leave empty to keep the current one") : null}>
              {f.secret ? <PasswordInput autoComplete="new-password" {...props} />
                : <input className="aiKeyInput" type="text" autoComplete="off" {...props} />}
            </Field>
          );
        })}
        {error ? <FormNotice>{error}</FormNotice> : null}
        <DialogButtons>
          <button type="button" className="uiBtn" onClick={onClose}>{t("Cancel")}</button>
          <button type="submit" className="uiBtn primary" disabled={busy}><MorphText>{busy ? t("Saving…") : t("Save")}</MorphText></button>
        </DialogButtons>
      </form>
    </SubDialog>
  );
}

// The services are the pane's read (settingsReads.js), kept while the
// dialog is open.
export function OnlineSearchSettings() {
  const nav = useSettingsNav();
  const services = useSettingsRead("/ai/search-services");
  const info = services.data; // {engine, services, can_edit}
  const setInfo = services.set;
  const [ownError, setError] = React.useState("");
  const error = ownError || (!info && services.error ? friendlyApiError({ message: services.error }) : "");
  const [form, setForm] = React.useState(null); // {service, label, configured, fields}
  const [busy, setBusy] = React.useState(false);
  const [tests, setTests] = React.useState({}); // service → {busy} | {ok, text} | {ok: false, error}

  async function change(call) {
    setBusy(true);
    setError("");
    try {
      setInfo(await call());
      setForm(null);
      setTests({}); // a result is about the settings it tested
    } catch (err) {
      setError(friendlyApiError(err));
    } finally {
      setBusy(false);
    }
  }
  const put = (path, body) => apiJson(`${API}/ai/search-services/${path}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const setEngine = (engine) => change(() => put("engine", { engine }));
  const save = () => change(() => put(form.service, { fields: form.fields }));
  const remove = (service) => change(() => apiJson(`${API}/ai/search-services/${service.id}`, { method: "DELETE" }));
  async function test(service) {
    setTests((prev) => ({ ...prev, [service.id]: { busy: true } }));
    let result;
    try {
      result = await apiJson(`${API}/ai/search-services/${service.id}/test`, { method: "POST" });
    } catch (err) {
      result = { ok: false, error: friendlyApiError(err) };
    }
    setTests((prev) => ({ ...prev, [service.id]: result }));
  }
  function edit(service) {
    setError("");
    const fields = Object.fromEntries(SERVICE_FORMS[service.id].fields.map((f) =>
      [f.id, f.secret ? "" : service.fields?.[f.id] || ""]));
    setForm({ service: service.id, label: service.label, configured: service.configured, fields });
  }
  const close = () => { setForm(null); setError(""); };

  const canEdit = !!info?.can_edit;
  const byId = Object.fromEntries((info?.services || []).map((s) => [s.id, s]));
  const engine = info?.engine || "auto";
  const chosen = ENGINES.find(([id]) => id === engine);
  const missing = chosen?.[2] && !ready(byId[chosen[2]]) ? byId[chosen[2]] : null;
  // What a chat searches with now (the server's web_engine for the chat
  // model): "" while a choice other than Off finds nothing ready.
  const now = info?.now;
  const none = now === "" && engine !== "off";
  const options = ENGINES.map(([id, label, service]) => {
    const unready = !!service && !ready(byId[service]);
    return [id, label, null, unready ? <span key={id} className="ctxMenuHint">{t("not set up")}</span> : null,
      unready ? t("Set it up below first") : undefined];
  });
  // The engines the menu offers hang under it, those not set up (and not
  // the server's) folded into one row once there are two; any other service
  // (the OpenAlex key) follows as a row of its own.
  const engineIds = new Set(ENGINES.map(([, , service]) => service).filter(Boolean));
  const listed = info?.services || [];
  const engines = listed.filter((service) => engineIds.has(service.id));
  const unset = engines.filter((service) => !service.configured && !service.server);
  const folded = unset.length > 1 ? unset : [];
  const serviceRow = (service) => {
    const result = tests[service.id];
    const spec = SERVICE_FORMS[service.id];
    const everyone = spec?.everyone && service.server && !service.configured && nav?.has("server") ? t(spec.everyone) : "";
    return (
      <Row key={service.id} icon={spec?.icon || KeyIcon} label={service.label} hint={serviceHint(service, result)}
        title={spec ? t(spec.hint) : undefined}>
        {canEdit ? <span className="setRowControls">
          {everyone ? (
            <button type="button" className="uiBtn sm ghost" title={t("Set in Server › Online services")}
              onClick={() => nav.go("server", everyone)}>{t("Server setting…")}</button>
          ) : null}
          {service.configured ? <>
            <button type="button" className="uiBtn sm" disabled={busy || result?.busy}
              title={t("Run one small search with these settings")} onClick={() => test(service)}>
              {t("Test")}
            </button>
            <button type="button" className="uiBtn sm" disabled={busy} onClick={() => edit(service)}>{t("Edit…")}</button>
            <button type="button" className="uiBtn sm iconSq danger" disabled={busy} title={t("Remove these settings")}
              aria-label={t("Remove")} onClick={() => remove(service)}>
              <Trash2Icon size={16} />
            </button>
          </> : <button type="button" className="uiBtn sm" disabled={busy} onClick={() => edit(service)}>{t("Set up…")}</button>}
        </span> : null}
      </Row>
    );
  };
  const names = new Intl.ListFormat(localeTag(), { type: "disjunction" }).format(folded.map((service) => service.label));
  return (<>
    <Row icon={GlobeIcon} label={t("Search the web with")} className={missing || none ? "webEngineMissing" : ""}
      hint={engineHint(engine, now, byId)}
      title={t("What the assistant's general web search goes through: current facts, documentation, news, and pages the registries miss. Automatic takes Brave Search, Tavily or SearXNG when one is set up below, else your AI connection's own web search (OpenAI, the ChatGPT sign-in and Anthropic have one; each search is one short extra call on it). Searching Crossref, arXiv and OpenAlex needs none of this.")}>
      <MenuSelect label={t("Search the web with")} value={engine} options={options} names={false}
        disabled={!canEdit || busy} onChange={setEngine} />
    </Row>
    {/* The engines hang under the choice; their rows are the search
        target for "Online search services". A choice not set up says so
        first, a note on their S1 (the choice's text line, settingsTools.css). */}
    <div className="setSubRows webEngines" data-setting={t("Online search services")}>
      {missing ? (
        <FormNotice tone="warn">{t("{service} is not set up, so chats have no web search. Set it up below, or choose another.", { service: missing.label })}</FormNotice>
      ) : null}
      {engines.filter((service) => !folded.includes(service)).map(serviceRow)}
      {folded.length ? (
        <Row icon={SearchIcon} label={folded.length < engines.length ? t("More search services") : t("Search services")}
          hint={names}
          title={t("A search service of your own: Brave Search and Tavily take an API key, SearXNG the address of an instance. Automatic takes the first one set up.")}>
          {canEdit ? (
            <ActionMenu label={t("Set up…")} disabled={busy}
              items={folded.map((service) => ({ icon: SERVICE_FORMS[service.id]?.icon, label: service.label, onClick: () => edit(service) }))} />
          ) : null}
        </Row>
      ) : null}
    </div>
    {listed.filter((service) => !engineIds.has(service.id)).map(serviceRow)}
    {info && !canEdit ? <FormNotice tone="info">{t("Guest accounts cannot store API keys. Ask the admin for an account.")}</FormNotice> : null}
    {error && !form ? <FormNotice>{error}</FormNotice> : null}
    {form ? <ServiceDialog form={form} setForm={setForm} busy={busy} error={error} onSave={save} onClose={close} /> : null}
  </>);
}
