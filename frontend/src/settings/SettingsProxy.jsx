// Settings → Server › Network proxy (admins only): how this server reaches
// the internet. One proxy carries every outbound connection the server makes
// (AI providers, paper lookups and downloads, translation, Zotero, Gamma
// Cloud, other Gamma servers), routed by destination: the hosts under
// "Don't use the proxy for", this computer and the proxy itself are reached
// directly. System (the default) follows the server's environment or the
// OS; None ignores both. One section of the Server pane, after Online
// services, Save on its rule while the draft differs. GET/PUT /api/admin/proxy
// (the password is write-only: `password_set` says one is stored, and a PUT
// without `password` keeps it), POST /api/admin/proxy/test tries the unsaved
// fields on a few well-known hosts and an address of the admin's, saving
// nothing. A hosted server's network is Gamma Cloud's (`managed`), so the
// section is read-only there. The desktop app's own windows are not the
// server's traffic and keep following the OS. docs/dev/network_proxy.md.
import React from "react";
import { API, apiJson, jsonInit } from "../shared/lib/utils";
import { IS_DESKTOP } from "../shared/lib/connector.js";
import { composing } from "../shared/lib/hotkeys.js";
import { Empty, FormNotice, PasswordInput, Row, Section, Segmented, Toggle } from "./SettingsKit";
import { useSettingsDraft } from "./DialogKit";
import { TestResult, useDraftOf } from "./SettingsPaneKit";
import { useSettingsRead } from "./settingsReads.js";
import { GlobeIcon, KeyIcon, LinkIcon, ListIcon, SearchIcon, ServerIcon } from "../shared/ui/Icons";
import { MorphText } from "../shared/ui/MotionWidgets";
import { T, t } from "../shared/i18n/i18n.js";
import "./serverPane.css";

const ENDPOINT = `${API}/admin/proxy`;
// The modes in one word each; their tooltips use the words Server's Network
// tile says the outcome in (System proxy, Direct, Manual proxy).
const MODES = [
  ["system", T("System"), null, T("System proxy: the server's environment or this computer's network settings, else direct")],
  ["none", T("None"), null, T("Direct: no proxy, whatever the system sets")],
  ["manual", T("Manual"), null, T("Manual proxy: the one you set below")],
];

// The draft of the saved settings. The password starts empty: empty keeps
// the stored one.
const fromSaved = (s) => ({ mode: s.mode || "system", server: s.server || "", username: s.username || "", password: "",
  bypass: s.bypass || "", proxy_dns: !!s.proxy_dns });
const NO_DRAFT = fromSaved({});

// What a save and a test send: the mode, the name lookups while their switch
// shows (`lookups`), and the address, the sign-in and the list only under
// Manual. So an address half typed under Manual and left there is neither
// refused nor saved by the other modes, and the stored one stays. The
// password goes only when typed.
function payload(draft, lookups) {
  const out = { mode: draft.mode };
  if (lookups) out.proxy_dns = draft.proxy_dns;
  if (draft.mode === "manual") {
    Object.assign(out, { server: draft.server.trim(), username: draft.username.trim(), bypass: draft.bypass });
    if (draft.password) out.password = draft.password;
  }
  return out;
}

// What the Proxy row says the chosen mode does; under System, the proxy the
// server found and where it found it.
function modeHint(mode, system) {
  if (mode === "none") return t("Connects directly, whatever the system sets");
  if (mode === "manual") return t("Uses the proxy below");
  if (system.proxy) {
    return system.from === "environment" ? t("Uses {proxy}, from the server's environment", { proxy: system.proxy })
      : t("Uses {proxy}, from this computer's network settings", { proxy: system.proxy });
  }
  // `proxy` is what https takes; a proxy set for http alone carries nothing else.
  if (system.http) return t("Uses {proxy} for http:// addresses only; https connects directly", { proxy: system.http });
  return system.unsupported ? t("{proxy} can't be used, so this server connects directly", { proxy: system.unsupported })
    : t("No system proxy found: connects directly");
}

// One Test. Never throws: a refusal (an address the server cannot read)
// is one failed line.
async function tryRoutes(body) {
  try { return (await apiJson(`${ENDPOINT}/test`, jsonInit("POST", body))).results || []; }
  catch (err) { return [{ ok: false, error: err.message }]; }
}

const hostOf = (url) => { try { return new URL(url).host; } catch { return url || ""; } };
// The proxy's host, read as the server reads it (a bare host:port is http).
const proxyHost = (server) => {
  const text = server.trim();
  try { return new URL(text.includes("://") ? text : `http://${text}`).hostname.toLowerCase(); } catch { return text; }
};

// One target's line: ✓ or ✗, its name (the host, for the admin's own
// address), whether it went through the proxy or directly (which proxy, or
// why direct, on hover), then the HTTP status and the time it took, or why
// it failed. Any answer from the site, an error page too, means the way works.
function RouteLine({ result }) {
  const proxied = result.route === "proxy";
  const tag = result.route ? <span className="uiTag" title={proxied ? result.via : result.reason}>{proxied ? t("Proxy") : t("Direct")}</span> : null;
  const outcome = result.ok ? t("{status} · {ms} ms", { status: result.status, ms: result.ms }) : result.error;
  return <TestResult live={false} test={{ ok: !!result.ok, message: <>{result.name || hostOf(result.url)} {tag} {outcome}</> }} />;
}

// The line over a Test's lines, the answer to "does it work?": how many
// sites it reached and which way they went ("Reached 5 of 6 · 5 through the
// proxy, 1 direct"); none reached for one reason (the proxy is not there),
// that reason. No route tag of its own, so it is no site's line.
function testSummary(results) {
  const n = results.length;
  const reached = results.filter((result) => result.ok).length;
  const proxied = results.filter((result) => result.route === "proxy").length;
  const direct = results.filter((result) => result.route && result.route !== "proxy").length;
  const reasons = [...new Set(results.filter((result) => !result.ok).map((result) => result.error))];
  const head = reached === n ? t("Reached all {n}", { n }) : reached ? t("Reached {ok} of {n}", { ok: reached, n })
    : reasons.length === 1 ? t("Reached none: {error}", { error: reasons[0] }) : t("Reached none of {n}", { n });
  const ways = [proxied ? t("{n} through the proxy", { n: proxied }) : null, direct ? t("{n} direct", { n: direct }) : null];
  return { ok: reached === n, message: [head, ways.filter(Boolean).join(", ")].filter(Boolean).join(" · ") };
}

export function NetworkProxySection({ setStatus }) {
  const proxy = useSettingsRead("/admin/proxy");
  const saved = proxy.data;
  const [draft, setDraft] = useDraftOf(saved, fromSaved, NO_DRAFT);
  const [saveError, setError] = React.useState("");
  const error = saveError || (!saved ? proxy.error : "");
  const [busy, setBusy] = React.useState(false);
  const [address, setAddress] = React.useState("");
  const [testing, setTesting] = React.useState(false);
  const [results, setResults] = React.useState(null);
  // A Test's lines are about what it tried: an edit since drops them, and
  // the answer of a Test run before the edit is not shown.
  const tried = React.useRef(0);
  const forget = () => { tried.current += 1; setResults(null); };

  const managed = !!saved?.managed;
  const system = saved?.system || {};
  const manual = draft.mode === "manual";
  // Name lookups matter only where a proxy is in use (an http-only one
  // still carries the http:// links people open).
  const lookups = manual || (draft.mode === "system" && !!(system.proxy || system.http));
  const dirty = !!saved && !managed
    && JSON.stringify(payload(draft, lookups)) !== JSON.stringify(payload(fromSaved(saved), lookups));
  const discard = () => { setDraft(fromSaved(saved)); setError(""); forget(); };
  useSettingsDraft("network-proxy", dirty, discard, { label: t("Network proxy"), save });
  // An edit also drops a refusal, which was about the draft before it.
  const set = (key) => (value) => { setDraft((d) => ({ ...d, [key]: value })); setError(""); forget(); };
  // The server keeps the stored password only for the same proxy host and
  // user name; anything else it asks to be typed again.
  const user = draft.username.trim();
  const keepsPassword = !!saved?.password_set && !!user && user === saved.username
    && proxyHost(draft.server) === proxyHost(saved.server);

  async function save() {
    if (!dirty || busy) return;
    setBusy(true); setError("");
    try {
      const value = await apiJson(ENDPOINT, jsonInit("PUT", payload(draft, lookups)));
      proxy.set(value); setDraft(fromSaved(value));
      setStatus?.(t("Proxy settings saved."));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  // The draft, or under Gamma Cloud's management what is in force.
  async function test() {
    const mine = ++tried.current;
    setTesting(true); setResults(null);
    const url = address.trim();
    const found = await tryRoutes({ ...(managed ? {} : payload(draft, lookups)), ...(url ? { url } : {}) });
    if (tried.current === mine) setResults(found);
    setTesting(false);
  }
  const onEnter = (run) => (event) => {
    if (composing(event)) return;
    if (event.key === "Enter") { event.preventDefault(); run(); }
  };

  const disabled = !saved || managed || busy;
  // A refused Save says why; a failed read offers to read again.
  const errorLine = error ? (
    <FormNotice>
      {error}
      {!saved ? <>{" "}<button type="button" className="uiBtn sm" onClick={() => proxy.reload().catch(() => {})}>{t("Try again")}</button></> : null}
    </FormNotice>
  ) : null;
  // What the section is (and is not) on the Proxy row's hover.
  const about = [t("How this server reaches the internet; not a library proxy (EZproxy)."),
    IS_DESKTOP ? t("This app's windows and its updates follow your system's proxy settings.") : null];
  const modes = t("System follows the server's environment or this computer's network settings; None connects directly; Manual uses a proxy you set");
  // One card: the settings, then the Test that tries them.
  return (
    <Section title={t("Network proxy")} action={dirty ? (
      <button type="button" className="uiBtn sm primary" disabled={busy} onClick={save}><MorphText>{busy ? t("Saving…") : t("Save")}</MorphText></button>
    ) : null}>
      {!saved ? errorLine || <Empty icon={GlobeIcon} loading>{t("Loading…")}</Empty> : <>
        <Row icon={GlobeIcon} label={t("Proxy")} hint={managed ? t("Gamma Cloud manages this server's network") : modeHint(draft.mode, system)}
          title={[managed ? modeHint(draft.mode, system) : modes, ...about].filter(Boolean).join("\n")}>
          <Segmented value={draft.mode} onChange={set("mode")} options={MODES} disabled={disabled} />
        </Row>
        {manual ? <>
          <Row icon={ServerIcon} label={t("Proxy server")} hint={t("http:// or socks5://, with its port")}
            title={t("An http:// or socks5:// proxy; https:// proxies and PAC files are not supported. An address with a sign-in, http://user:password@host:port, fills in the Proxy sign-in fields when saved.")}>
            <input className="aiKeyInput" type="url" aria-label={t("Proxy server")} value={draft.server} spellCheck={false}
              autoComplete="off" name="gamma-proxy-server" disabled={disabled} placeholder="http://127.0.0.1:7890"
              onChange={(event) => set("server")(event.target.value)} onKeyDown={onEnter(save)} />
          </Row>
          <Row icon={KeyIcon} label={t("Proxy sign-in")} hint={t("Only if the proxy asks for one")} wide>
            <span className="setFieldPair">
              <input className="aiKeyInput" type="text" aria-label={t("Username")} placeholder={t("Username")} value={draft.username}
                spellCheck={false} autoComplete="off" autoCapitalize="none" autoCorrect="off" name="gamma-proxy-username" disabled={disabled}
                onChange={(event) => set("username")(event.target.value)} onKeyDown={onEnter(save)} />
              <PasswordInput aria-label={t("Password")} value={draft.password} disabled={disabled} autoComplete="new-password"
                name="gamma-proxy-password" placeholder={keepsPassword ? t("password set — type to replace") : t("Password")}
                onChange={(event) => set("password")(event.target.value)} onKeyDown={onEnter(save)} />
            </span>
          </Row>
          <Row icon={ListIcon} label={t("Don't use the proxy for")}
            hint={t("Hosts, domains, IPs and ranges reached directly")}
            title={t("Hosts, domains (*.example.com), IP addresses and ranges (10.0.0.0/8) and <local>, separated by commas or new lines. A domain covers its subdomains; <local> is any name without a dot; * is everything. This computer always connects directly.")} wide>
            <span className="setRowControls">
              <textarea className="aiKeyInput" rows={3} aria-label={t("Don't use the proxy for")} value={draft.bypass} spellCheck={false}
                disabled={disabled} onChange={(event) => set("bypass")(event.target.value)} />
              {draft.bypass !== saved.default_bypass ? (
                <button className="uiBtn sm" disabled={disabled} onClick={() => set("bypass")(saved.default_bypass)}>{t("Reset to defaults")}</button>
              ) : null}
            </span>
          </Row>
        </> : null}
        {lookups ? (
          <Toggle icon={SearchIcon} label={t("Let the proxy look up names")} checked={draft.proxy_dns} disabled={disabled} onChange={set("proxy_dns")}
            hint={t("For fake-IP VPNs, or when only the proxy resolves names")}
            title={t("For links, PDFs and pages people or the assistant open: when only the proxy can resolve internet names, or with a VPN in fake-IP mode. The proxy then decides which addresses they can reach.")} />
        ) : null}
        {errorLine}
        <Row icon={LinkIcon} label={t("Test the connection")} className="setUrlRow"
          hint={t("Tries OpenAI, Anthropic, Zotero, arXiv… with these settings, saved or not")}
          title={t("Reaches OpenAI, ChatGPT, Anthropic, Zotero and arXiv, and Gamma Cloud once it is set up, with these settings, and the address typed here. Any answer from a site, an error page too, means the way there works, unless the site refuses this network (a region it doesn't serve, a Cloudflare block).")}>
          <span className="setRowControls">
            <input className="aiKeyInput" type="url" aria-label={t("Address to test")} value={address} spellCheck={false}
              autoComplete="off" name="gamma-proxy-test-url" placeholder={t("Another address (optional)")}
              onChange={(event) => { setAddress(event.target.value); forget(); }} onKeyDown={onEnter(() => { if (!testing) test(); })} />
            <button className="uiBtn sm" disabled={testing} onClick={test}><MorphText>{testing ? t("Testing…") : t("Test")}</MorphText></button>
          </span>
        </Row>
        {/* One region, mounted before a Test, so its outcome is read out
            when it replaces Testing…; the lines are not regions of their
            own. The Test row's answer, nested under its words; empty, it
            takes no room (serverPane.css). */}
        <div className="setSubRows proxyTestLines" role="status" aria-busy={testing}>
          {testing ? <TestResult live={false} test={{ busy: true }} /> : <>
            {results?.length > 1 ? <TestResult live={false} test={testSummary(results)} /> : null}
            {(results || []).map((result) => <RouteLine key={`${result.name}|${result.url}|${result.error}`} result={result} />)}
          </>}
        </div>
      </>}
    </Section>
  );
}
