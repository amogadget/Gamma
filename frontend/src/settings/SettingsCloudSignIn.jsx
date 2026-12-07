// Sign in with Gamma Cloud (backend gamma/cloud_auth.py, docs/dev/cloud_accounts.md):
// - CloudSignInSettings — Settings → Users › Sign-in (admins), the rows
//   over the guests' switch (SettingsGuests.jsx): one switch first, Sign in
//   with Gamma Cloud (on fills in Gamma Cloud's own address when none is
//   typed; off, its hint says invitations by e-mail need it), and under it who may join — what
//   happens to a cloud identity this server has not seen (CLOUD_POLICIES:
//   refuse / claim / provision / invited; on a hosted container the plan
//   sets it, `policy_source` "plan") — under provision whether it accepts
//   published pages (the share host), and folded, the connection details:
//   the account server's address and the client this server is. A server
//   with a public URL still on the desktop client (`needs_connect`) opens
//   them by itself, on a Connect button: a round trip through the account
//   server that brings back its own client id and secret
//   (`?cloud_connect=ok` / `?cloud_connect_error=` on return, shown once).
//   Who waits to join is the Users pane's (SettingsUsers.jsx).
// - CloudIdentityRow — Settings → Account & sync › Gamma Cloud: the
//   signed-in account's own link to its cloud account (link = a round trip
//   through the account server, unlink = one call; refused for an account
//   that has no password; no Link button until an admin connected the
//   server), and under it, once linked, CloudSyncRow: the settings sync by
//   hand. Unlinked, its hint says what linking gives; while cloud sign-in
//   is off it says that instead, with a Set up button for an admin. Its Visit
//   console opens the account server; inside the apps, linked or not,
//   without the plan's pages (below).
import React from "react";
import { API, apiJson } from "../shared/lib/utils";
import { FormNotice, Row, Empty, PasswordInput, SettingsSyncContext, Toggle } from "./SettingsKit";
import { useSettingsDraft } from "./DialogKit";
import { useDraftOf } from "./SettingsPaneKit";
import { useSettingsRead, useSettingsStore } from "./settingsReads.js";
import { useSettingsNav } from "./settingsNav.js";
import { cloudSyncHint } from "./syncState.js";
import { REOPEN_SETTINGS_KEY } from "./settingsNavigation.js";
import { nativeHost } from "../shared/lib/host.js";
import { MenuSelect } from "../shared/ui/Menus";
import { ChevronRightIcon, CloudIcon, ExternalLinkIcon, GlobeIcon, KeyIcon, LockIcon, MailIcon, RefreshIcon, UserIcon, UsersIcon } from "../shared/ui/Icons";
import { Chevron, Collapse, MorphText } from "../shared/ui/MotionWidgets";
import { T, fmtDate, t } from "../shared/i18n/i18n.js";
import "./users.css"; // the connection details' fold

// Gamma Cloud's own account server: the address the switch fills in, and
// the one the apps' Visit console opens when this server names none (cloud
// sign-in never set up here).
const GAMMA_CLOUD = "https://account.gammapdf.com";

// Who may join through Gamma Cloud, each policy in plain words and the one
// line that says what it admits: the sign-in section's menu, and the
// Server pane's plan limits (policyName).
export const CLOUD_POLICIES = [
  ["refuse", T("Linked accounts only"), LockIcon, T("Only accounts already linked to one here sign in")],
  ["claim", T("Matching usernames"), UserIcon, T("A cloud username equal to an unlinked one here takes it over")],
  ["provision", T("Any Gamma Cloud account"), GlobeIcon, T("Every verified cloud account gets an account here")],
  ["invited", T("Invited people only"), MailIcon, T("Invited people get an account; anyone else asks to join")],
];
export function policyName(policy) {
  const found = CLOUD_POLICIES.find(([value]) => value === policy);
  return found ? t(found[1]) : policy || "";
}
const policyHint = (policy) => t((CLOUD_POLICIES.find(([value]) => value === policy) || CLOUD_POLICIES[0])[3]);

// The connect round trip's outcome, read once from the address bar and dropped.
function takeConnectResult() {
  try {
    const url = new URL(window.location.href);
    const ok = url.searchParams.get("cloud_connect") === "ok";
    const error = url.searchParams.get("cloud_connect_error") || "";
    if (!ok && !error) return null;
    url.searchParams.delete("cloud_connect");
    url.searchParams.delete("cloud_connect_error");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    return { ok, error };
  } catch { return null; }
}

const hostOf = (address) => {
  try { return new URL(address).host; } catch { return address; }
};

// `action` receives the Save button (present while the draft is dirty) so
// the Users pane can put it on its section's rule. The settings are the
// Users pane's one read of /api/admin/settings (settingsReads.js); a save
// also reads the account pane's /auth/cloud/status again, which they
// decide and which the dialog, opening on that pane, read moments before.
// The draft's `enabled` is the switch: off sends no account server (which
// is how the server stores off) but keeps the address typed, so turning it
// back on before saving brings it back.
const NO_CLOUD_DRAFT = { enabled: false, issuer: "", client_id: "", secret: "", policy: "refuse", share_host: false };
const fromSaved = (c) => ({ enabled: !!c.issuer, issuer: c.issuer || "",
  client_id: c.client_id === "gamma-desktop" ? "" : (c.client_id || ""), secret: "", policy: c.policy || "refuse",
  share_host: !!c.share_host });
// What a save sends, and what tells an edited draft from the saved settings.
const wire = (d) => ({ cloud_issuer: d.enabled ? d.issuer.trim() : "", cloud_client_id: d.client_id.trim(),
  cloud_policy: d.policy, cloud_share_host: d.policy === "provision" && d.share_host, secret: d.secret });
const POLICY_OPTIONS = CLOUD_POLICIES.map(([value, label, Icon, hint]) => [value, label, Icon, null, t(hint)]);

export function CloudSignInSettings({ setStatus, action }) {
  const reads = useSettingsStore();
  const settings = useSettingsRead("/admin/settings");
  const saved = settings.data?.cloud || null; // the `cloud` object of /api/admin/settings
  const [draft, setDraft] = useDraftOf(saved, fromSaved, NO_CLOUD_DRAFT);
  const [ownError, setError] = React.useState("");
  const error = ownError || (!saved ? settings.error : "");
  const [busy, setBusy] = React.useState(false);
  // The connection details, folded unless the saved settings want a look
  // (null: as they say; then as the admin left them).
  const [details, setDetails] = React.useState(null);
  React.useEffect(() => {
    const result = takeConnectResult();
    if (result?.ok) setStatus(t("This server is connected to Gamma Cloud. People can sign in with it now."));
    else if (result) setError(result.error);
  }, []);
  const managed = saved?.source === "environment";
  const connect = () => {
    try { sessionStorage.setItem(REOPEN_SETTINGS_KEY, "cloud-setup"); } catch {}
    const here = window.location.pathname + window.location.search;
    window.location.assign(`${API}/auth/cloud/connect/start?next=${encodeURIComponent(here)}`);
  };
  const dirty = !!saved && !managed && JSON.stringify(wire(draft)) !== JSON.stringify(wire(fromSaved(saved)));
  const discard = () => { setDraft(fromSaved(saved)); setError(""); };
  useSettingsDraft("cloud-sign-in", dirty, discard, { label: t("Users › Sign-in"), save });
  async function save() {
    if (!saved || managed || busy) return;
    const { secret, ...body } = wire(draft);
    if (draft.enabled && !body.cloud_issuer) {
      setError(t("Type the account server's address, or turn Sign in with Gamma Cloud off."));
      setDetails(true);
      return;
    }
    setBusy(true); setError("");
    try {
      if (secret) body.cloud_client_secret = secret;
      const value = await apiJson(`${API}/admin/settings`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      settings.set(value); setDraft(fromSaved(value.cloud));
      reads.read("/auth/cloud/status", { force: true }).catch(() => {});
      setStatus(value.cloud.enabled ? t("Cloud sign-in saved. The login page now offers it.") : t("Cloud sign-in turned off."));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const turn = (on) => setDraft((d) => ({ ...d, enabled: on, issuer: on ? (d.issuer.trim() || GAMMA_CLOUD) : d.issuer }));
  const disabled = !saved || managed || busy;
  React.useEffect(() => {
    action?.(dirty ? <button className="uiBtn sm primary" disabled={busy} onClick={save}><MorphText>{busy ? t("Saving…") : t("Save sign-in")}</MorphText></button> : null);
    return () => action?.(null);
  }, [dirty, busy, draft]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!saved) return error ? <FormNotice>{error}</FormNotice> : <Empty icon={CloudIcon} loading>{t("Loading…")}</Empty>;
  const connectNow = saved.needs_connect && !dirty;
  const ownClient = !!fromSaved(saved).client_id;
  const open = details ?? (managed || !!saved.needs_connect || ownClient || (!!saved.issuer && saved.issuer !== GAMMA_CLOUD));
  const summary = [hostOf(draft.issuer.trim()) || t("no address yet"),
    draft.client_id.trim() ? t("client {id}", { id: draft.client_id.trim() }) : t("desktop client")].join(" · ");
  return <>
    <Toggle icon={CloudIcon} label={t("Sign in with Gamma Cloud")} checked={draft.enabled} disabled={disabled}
      hint={managed ? t("Set by the server's environment")
        : draft.enabled ? t("The login page offers a Gamma Cloud button") : t("Needed to invite people by e-mail")}
      title={t("Sign in with Gamma Cloud: this server becomes an OpenID Connect client of the account server. Its login page gets a second button.")}
      onChange={turn} />
    {draft.enabled ? (
      <div className="setSubRows">
        <Row icon={UsersIcon} label={t("Who may join")}
          hint={saved.policy_source === "plan" ? t("Set by this server's plan") : policyHint(draft.policy)}
          title={t("Refuse: only linked accounts, and people an admin invites by e-mail. Claim: the same, and a cloud username equal to an unlinked username here takes it over — for a server whose accounts were created under cloud usernames. Provision: every verified cloud account gets an account — the free share host. Invited: only a cloud account someone here invited (to this server, a shared workspace, or a shared page or folder), or one an admin approved, gets one; anyone else's sign-in asks to join, for an admin or the page's sharer to approve.")}>
          <MenuSelect value={draft.policy} onChange={set("policy")} options={POLICY_OPTIONS} label={t("Who may join")} disabled={disabled} />
        </Row>
        {draft.policy === "provision" ? (
          <Toggle icon={GlobeIcon} label={t("Accept published pages")} checked={draft.share_host} disabled={disabled}
            hint={t("This server is the share host people publish pages to")}
            title={t("The free share host: a Gamma Cloud account may publish pages here from its own Gamma. Also turns off the guest account and limits the account list to exact names.")}
            onChange={set("share_host")} />
        ) : null}
        <button type="button" className="uiBtn sm ghost cloudDetailsToggle" aria-expanded={open} onClick={() => setDetails(!open)}>
          <Chevron open={open} dir="right" size={16} />
          <span>{t("Connection details")}</span>
          <span className="cloudDetailsSummary">{summary}</span>
        </button>
        <Collapse open={open} className="cloudDetails">
          <Row icon={GlobeIcon} label={t("Account server")}
            hint={managed ? t("Set by the server's environment") : t("The Gamma Cloud address people sign in through")}>
            <input className="aiKeyInput" type="url" aria-label={t("Account server")} value={draft.issuer} spellCheck={false}
              autoComplete="off" name="gamma-cloud-issuer" disabled={disabled} placeholder={GAMMA_CLOUD} onChange={(e) => set("issuer")(e.target.value)} />
          </Row>
          <Row icon={KeyIcon} label={t("Server client")}
            hint={connectNow ? t("A server at a public address needs a client of its own: connect it once")
              : t("Empty on your own machine; a hosted server enters the id it was given")}
            title={t("Not a person: the OpenID Connect client this Gamma is. Empty = the account server's built-in public desktop client (loopback callback, PKCE only). Connect asks Gamma Cloud for a client of this server's own; you approve it there with your account.")} wide>
            <span className="setRowControls">
              {connectNow ? (
                <button className="uiBtn sm primary" onClick={connect}
                  title={t("Go to Gamma Cloud, approve this server, and come back with its client id and secret")}>
                  <CloudIcon size={14} /> {t("Connect")}
                </button>
              ) : null}
              <span className="setFieldPair">
                <input className="aiKeyInput" type="text" aria-label={t("Client id")} value={draft.client_id} spellCheck={false}
                  autoComplete="off" name="gamma-cloud-client-id" disabled={disabled} placeholder={t("empty = desktop client")}
                  onChange={(e) => set("client_id")(e.target.value)} />
                {draft.client_id.trim() || saved.has_secret ? (
                  <PasswordInput aria-label={t("Client secret")} value={draft.secret} disabled={disabled} autoComplete="new-password"
                    name="gamma-cloud-client-secret" placeholder={saved.has_secret ? t("secret set — type to replace") : t("client secret")}
                    onChange={(e) => set("secret")(e.target.value)} />
                ) : null}
              </span>
            </span>
          </Row>
        </Collapse>
      </div>
    ) : null}
    {error ? <FormNotice>{error}</FormNotice> : null}
  </>;
}

// Set up (admins, who are offered Users) opens Settings → Users at the
// sign-in switch (the `cloud-setup` entry point), where cloud sign-in that
// is off is turned on and a server that waits is connected.
// Visit console opens the account server's own pages (the account's
// devices, sign-in methods, deleting it), in a browser once the account is
// linked. Inside the apps (a native host) it carries `gamma_app=1`, so that
// browser's console leaves out Plan & billing and every link to a plan's
// checkout, which a store's app may not send its people to (docs/dev/
// android.md "Publishing on Google Play"); and it shows linked or not, as
// the in-app way to delete a Gamma Cloud account a store asks of an app
// whose sign-in can make one: the person may have made one through the
// app's sign-in and linked it elsewhere, or nowhere.
export function CloudIdentityRow({ setStatus, confirm }) {
  const status = useSettingsRead("/auth/cloud/status");
  const state = status.data; // {identity, enabled, issuer, connected}
  const [error, setError] = React.useState("");
  const nav = useSettingsNav();
  const onSetUp = nav?.has("cloud-setup") ? () => nav.go("cloud-setup") : null;
  const load = () => { status.reload().catch((err) => setError(err.message)); };
  if (!state) return null;
  const id = state.identity;
  const off = !state.enabled;
  const waiting = !off && !id && state.connected === false;
  const inApp = !!nativeHost();
  const consoleUrl = inApp ? `${state.issuer || GAMMA_CLOUD}/?gamma_app=1` : id && state.issuer ? `${state.issuer}/` : "";
  const here = window.location.pathname + window.location.search;
  const link = () => { window.location.assign(`${API}/auth/cloud/start?link=1&next=${encodeURIComponent(here)}`); };
  async function doUnlink() {
    try {
      await apiJson(`${API}/auth/cloud/unlink`, { method: "POST" });
      setStatus?.(t("Gamma Cloud account unlinked."));
      load();
    } catch (err) { setError(err.message); }
  }
  function unlink() {
    if (!confirm) { doUnlink(); return; }
    confirm({ title: T("Unlink Gamma Cloud"), message: t("This account will no longer sign in as \"{username}\". You can link it again any time.", { username: id.username }),
      confirmLabel: t("Unlink"), onConfirm: doUnlink });
  }
  // Off, the hint says the situation, not the pitch (that is the hover's):
  // the server's switch, which an admin sets up in Users (Set up) and
  // anyone else waits for.
  return <>
    <Row icon={CloudIcon} label={t("Cloud account")}
      hint={id ? `${id.username}${id.email ? ` · ${id.email}` : ""}${id.plan ? ` · ${id.plan} plan` : ""}`
        : off ? (onSetUp ? t("Off on this server; set up sign-in in Users first") : t("Off on this server; an admin can turn it on"))
        : waiting ? t("An admin connects this server to Gamma Cloud first, in Settings → Users")
        : t("Publish pages for free and carry your settings to your other servers")}
      title={id ? t("Linked {linked_at}. Signing in with this cloud account opens this account.", { linked_at: id.linked_at ? fmtDate(id.linked_at, { dateStyle: "medium" }) : "" })
        : off ? t("Linked to Gamma Cloud, an account publishes pages for free and carries its settings to your other servers. Sign-in with Gamma Cloud is off on this server; an admin turns it on in Settings → Users.")
        : t("Link your Gamma Cloud account: you are sent to the account server and back, then either login opens this account.")}>
      <span className="setRowControls">
        {id ? <span className="uiTag ok">{t("linked")}</span> : null}
        {consoleUrl ? (
          <a className="uiBtn sm" href={consoleUrl} target="_blank" rel="noopener"
            title={inApp ? t("Your Gamma Cloud account: devices, sign-in methods, and deleting it")
              : t("Your Gamma Cloud account: plan, devices, sign-in methods")}>
            <ExternalLinkIcon size={14} /> {t("Visit console")}
          </a>) : null}
        {id ? <button className="uiBtn sm" onClick={unlink}>{t("Unlink")}</button>
          : !off && !waiting ? <button className="uiBtn sm primary" onClick={link}>{t("Link Gamma Cloud account")}</button>
          : onSetUp ? <button className="uiBtn sm primary" onClick={onSetUp} title={t("Open Settings → Users › Sign-in")}>{t("Set up")}<ChevronRightIcon size={14} /></button>
          : null}
      </span>
    </Row>
    {error ? <FormNotice>{error}</FormNotice> : null}
    {id ? <CloudSyncRow setStatus={setStatus} confirm={confirm} /> : null}
  </>;
}

const SYNC_OUTCOMES = {
  pulled: T("Settings updated from Gamma Cloud."),
  pushed: T("Settings sent to Gamma Cloud."),
  merged: T("Settings merged with Gamma Cloud."),
  same: T("Settings already in sync with Gamma Cloud."),
};

// The account's settings against Gamma Cloud by hand (backend
// gamma/cloud_sync.py, POST /api/auth/cloud/sync): one Sync now button, the
// merge both ways. Only a conflict — a first sync that found two different
// copies, state "choose" — asks more: a dialog offering Fetch from cloud
// (the cloud's copy replaces this server's) or Push to cloud (the other way
// round), opened once when the row finds that state, and again by Sync now
// while it lasts.
function CloudSyncRow({ setStatus, confirm }) {
  const sync = React.useContext(SettingsSyncContext);
  const [busy, setBusy] = React.useState("");
  const [error, setError] = React.useState("");
  const profile = sync?.cloud?.profile;
  const choosing = profile ? profile.state === "choose" : !!sync?.local?.cloudChoice;
  async function run(action) {
    setBusy(action); setError("");
    try {
      await sync?.local?.flush?.();
      const d = await apiJson(`${API}/auth/cloud/sync`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
      });
      await sync?.local?.reload?.();
      if (d.outcome === "choose") ask();
      else if (SYNC_OUTCOMES[d.outcome]) setStatus?.(t(SYNC_OUTCOMES[d.outcome]));
    } catch (err) { setError(err.message); }
    finally { setBusy(""); sync?.refresh?.(); }
  }
  const ask = () => confirm?.({
    title: T("Settings differ from Gamma Cloud"),
    message: T("This server and Gamma Cloud hold different settings. Fetch the cloud's copy to replace this server's, or push this server's to replace the cloud's? Your other servers take a push at their next sync."),
    confirmLabel: T("Fetch from cloud"), onConfirm: () => run("fetch"),
    altLabel: t("Push to cloud"), onAlt: () => run("push"),
  });
  const asked = React.useRef(false);
  React.useEffect(() => {
    if (!choosing) { asked.current = false; return; }
    if (asked.current) return;
    asked.current = true;
    ask();
  }, [choosing]);
  const off = profile?.state === "off";
  return <>
    <Row icon={RefreshIcon} label={t("Settings sync")}
      hint={choosing ? t("Gamma Cloud holds other settings: choose which to keep") : cloudSyncHint(sync?.cloud)}
      title={t("Your account's settings (appearance, reading, editing, chat, shortcuts) follow you to every server you sign in to with Gamma Cloud. AI keys stay on each server.")}>
      {off ? null : (
        <span className="setRowControls">
          <button className={`uiBtn sm ${choosing ? "primary" : ""}`} disabled={!!busy} onClick={() => (choosing ? ask() : run("sync"))}
            title={choosing ? t("Choose whether the cloud's settings or this server's are kept")
              : t("Merge with Gamma Cloud now: each side keeps what the other did not change")}>
            <MorphText>{busy ? { sync: t("Syncing…"), fetch: t("Fetching…"), push: t("Pushing…") }[busy] : t("Sync now")}</MorphText>
          </button>
        </span>
      )}
    </Row>
    {error ? <FormNotice>{error}</FormNotice> : null}
  </>;
}
