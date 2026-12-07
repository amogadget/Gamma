// Settings → Users (admins; pane id `users`): the server's people and who
// may come in. Under the head, tiles that sum it up — the accounts, who
// waits to join, the guest accounts, the open reports — each leading to
// its section (the accounts on their Guests, the reports on the open
// ones); the pane is short enough that they and the headings are its only
// index. Then:
// - Accounts: the default quota every account without its own inherits,
//   then the accounts (GET /api/admin/users) in a list with a search,
//   People · Admins · Guests (guests are out of the default view: a demo
//   server's would bury the real accounts) and a sort, your own first,
//   bounded past eight; each account one row with its storage and, folded
//   under it, its personal workspaces (from /api/admin/workspaces) with
//   Open / Manage… (the workspace dialog from SettingsWorkspace.jsx in
//   admin mode); one Edit… per account opens the
//   one editor: username, password, the admin privilege, the storage quota
//   and the Danger zone (a guest's: its quota and the delete). Add user and
//   Invite by e-mail… are the section's actions; an invitation by e-mail has
//   Gamma Cloud mail someone who is not here yet a link to make a Gamma
//   Cloud account (or sign in with theirs) and join this server
//   (/api/admin/invitations; docs/dev/cloud_accounts.md). While none can go
//   out, its dialog says why and leads to Sign-in, where each reason is set.
// - Waiting to join: those invitations and the requests to join together
//   (Gamma Cloud accounts the invited policy refused, which asked to join;
//   /api/admin/join-requests), shown while any are listed or the invited
//   policy is on.
// - Sign-in: the two ways in besides an account made here, each a switch
//   with its rows under it — Gamma Cloud (SettingsCloudSignIn.jsx) and
//   guests (SettingsGuests.jsx, not on a server that takes none).
// - Reports (SettingsReports.jsx).
// Shared workspaces are not per account: they are in Settings →
// Workspaces. Backups of anyone's workspaces live in Settings → Backups
// (and, for admins, Settings → Server), not here. The account's own page
// is Account & sync (SettingsAccount.jsx), which leads an admin here.
import React from "react";
import { API, apiJson, fmtBytes, getExpectedUser, setExpectedUser } from "../shared/lib/utils";
import { Empty, FormNotice, PasswordInput, PersonRow, Row, Section, Segmented } from "./SettingsKit";
import { DialogButtons, Field, SubDialog } from "./DialogKit";
import { PaneHead, PaneOverview, QuotaMeter, StatText, UnitInput } from "./SettingsPaneKit";
import { CloudSignInSettings } from "./SettingsCloudSignIn";
import { GuestSettings } from "./SettingsGuests";
import { ContentReports } from "./SettingsReports";
import { EmailInviteButtons, ManageWorkspaceDialog, inviteExpiry, looksLikeEmail, useAccounts } from "./SettingsWorkspace";
import { FilterField, Marked, ScrollBox } from "./ScrollBox.jsx";
import { matchesWords, queryWords } from "./listFilter.js";
import { useSettingsRead, useSettingsStore } from "./settingsReads.js";
import { useJumpIntent, useSettingsNav } from "./settingsNav.js";
import { formatRelativeTime } from "../library/libraryUtils";
import { ArrowUpDownIcon, BookIcon, ChevronRightIcon, CloudIcon, FlagIcon, HardDriveIcon, MailIcon, PenIcon, PlusIcon, SearchIcon, ShieldIcon, Trash2Icon,
  UserIcon, UserPlusIcon, UsersIcon, XIcon } from "../shared/ui/Icons";
import { MenuSelect } from "../shared/ui/Menus";
import { Chevron, Collapse, MorphText } from "../shared/ui/MotionWidgets";
import ListMotion from "../shared/ui/ListMotion.jsx";
import { TaskBlock } from "../tasks/TasksTray";
import { useActiveJobs, useJobEnd } from "../tasks/useTasks";
import { T, t, tn } from "../shared/i18n/i18n.js";
import { composing } from "../shared/lib/hotkeys.js";
import "./users.css";
import "./workspaceList.css"; // the accounts list head's search and sort (listTools), as Workspaces' list has them

export function UsersSettings({ value }) {
  const { setStatus, confirm } = value;
  const settings = useSettingsRead("/admin/settings").data;
  const invitations = useSettingsRead("/admin/invitations").data;
  const requests = useSettingsRead("/admin/join-requests").data;
  const [signInAction, setSignInAction] = React.useState(null);
  const waiting = showsWaiting(settings, invitations, requests);
  const openable = new Set((value.workspaces || []).map((w) => w.id));
  return (
    <>
      <PaneHead icon={UsersIcon} title={t("Users")} />
      <UsersSummary waiting={waiting} />
      <Accounts value={value} />
      {waiting ? <WaitingToJoin setStatus={setStatus} confirm={confirm} /> : null}
      <Section title={t("Sign-in")} action={signInAction}>
        <CloudSignInSettings setStatus={setStatus} action={setSignInAction} />
        <GuestSettings setStatus={setStatus} />
      </Section>
      <ContentReports setStatus={setStatus} confirm={confirm} openable={openable} />
    </>
  );
}

// Waiting to join shows while someone waits there, or while the invited
// policy is on (where requests come in).
function showsWaiting(settings, invitations, requests) {
  const invited = !!settings?.cloud?.enabled && settings.cloud.policy === "invited";
  return invited || !!invitations?.invitations?.length || !!requests?.requests?.length;
}

// The pane summed up, each tile a way to its section: the accounts (the
// people, with the admins among them and their storage together), who
// waits to join (while that section shows: a tile leads somewhere or is
// not drawn), the guest accounts (the accounts list on its Guests; named
// for where it leads, apart from Sign-in's guest switch), and the reports
// still open. `data-tiles` lets three keep one row on a phone rather than
// leave the third alone (users.css).
function UsersSummary({ waiting }) {
  const nav = useSettingsNav();
  const users = useSettingsRead("/admin/users").data?.users;
  const settings = useSettingsRead("/admin/settings").data;
  const invitations = useSettingsRead("/admin/invitations").data?.invitations;
  const requests = useSettingsRead("/admin/join-requests").data?.requests;
  const reports = useSettingsRead("/admin/reports").data;
  if (!users) return null;
  const go = (label, intent) => (nav ? () => nav.go("users", label, intent) : undefined);
  const people = users.filter((u) => !u.is_guest);
  const admins = people.filter((u) => u.is_admin).length;
  const guests = users.length - people.length;
  const stored = users.reduce((sum, u) => sum + (u.used_bytes || 0), 0);
  const invited = invitations?.length || 0;
  const asking = (requests || []).filter((q) => q.status === "pending").length;
  const guestLogins = settings?.guest_logins_available !== false && !!settings?.guest_logins;
  const guestTile = !(settings?.guest_logins_available === false && !guests);
  return (
    <PaneOverview title={t("Overview")} className="usersStats" data-tiles={2 + (waiting ? 1 : 0) + (guestTile ? 1 : 0)}>
      <StatText icon={UsersIcon} label={t("Accounts")} value={String(people.length)}
        hint={[tn("{n} admin", "{n} admins", admins), t("{used} stored", { used: fmtBytes(stored) })].join(" · ")}
        actionLabel={t("Show the accounts")} onClick={go(t("Accounts"), { facet: "people" })} />
      {waiting ? (
        <StatText icon={UserPlusIcon} label={t("Waiting to join")} value={String(invited + asking)}
          hint={invited || asking ? [invited ? tn("{n} invited", "{n} invited", invited) : "",
            asking ? tn("{n} asks to join", "{n} ask to join", asking) : ""].filter(Boolean).join(" · ") : t("No one is waiting")}
          actionLabel={t("Show who is waiting")} onClick={go(t("Waiting to join"))} />
      ) : null}
      {guestTile ? (
        <StatText icon={UserIcon} label={t("Guest accounts")} value={String(guests)}
          hint={guestLogins ? t("At most {n} at once", { n: settings.options?.guest_max ?? "–" }) : t("Guest sign-in is off")}
          actionLabel={t("Show the guests")} onClick={go(t("Accounts"), { facet: "guests" })} />
      ) : null}
      <StatText icon={FlagIcon} label={t("Open reports")} value={reports ? String(reports.open || 0) : "–"}
        tone={reports?.open ? "warn" : ""}
        hint={!reports ? null : reports.open ? t("Waiting for a look") : t("Nothing to review")}
        actionLabel={t("Review the reports")} onClick={go(t("Reports"), { shown: "open" })} />
    </PaneOverview>
  );
}

// How many accounts a list shows before Show more.
const PAGE = 100;
// Past this many rows a list (the accounts, who waits to join) scrolls in
// a box of its own; a shorter one is drawn whole.
const INLINE = 8;
const FACETS = {
  people: (u) => !u.is_guest,
  admins: (u) => u.is_admin && !u.is_guest,
  guests: (u) => u.is_guest,
};
const SORTS = [["name", T("Name")], ["storage", T("Storage used")], ["newest", T("Newest")]];
const COMPARE = {
  name: (a, b) => a.username.localeCompare(b.username),
  storage: (a, b) => (b.used_bytes || 0) - (a.used_bytes || 0) || a.username.localeCompare(b.username),
  newest: (a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")) || a.username.localeCompare(b.username),
};

// "" = inherit the server default (sent as explicit null), digits = override
function parseLimit(s) {
  const text = String(s ?? "").trim();
  if (!text) return null;
  const n = Number.parseInt(text, 10);
  return Number.isFinite(n) ? n : Number.NaN;
}

// What a storage row says under its box: the plan's cap when it decides,
// else the row's own hint and the cap it may not pass.
function limitHint(saved, key, own) {
  const cap = saved.plan_caps?.[key];
  if (saved[`${key}_source`] === "plan") return t("The plan's cap of {n} MB; you can set a lower one", { n: saved[key] });
  return cap ? t("{own} · the plan allows up to {n} MB", { own, n: cap }) : own;
}

// The invitations by e-mail (`data`: {invitations, available, reason}: the
// waiting ones, and whether one can be sent now, else why not) and their
// calls, each answered with the list again; a 404 (the invitation was
// accepted, withdrawn elsewhere or expired) reads the list again, so its
// row leaves while the caller says why.
function useInvitations() {
  const invitations = useSettingsRead("/admin/invitations");
  async function call(path, method, body) {
    try {
      const d = await apiJson(`${API}/admin/invitations${path}`, {
        method,
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      invitations.set(d);
      return d;
    } catch (err) {
      if (err.status === 404) await invitations.reload().catch(() => {});
      throw err;
    }
  }
  return [invitations.data, call];
}

// The server-wide default storage quota (users.db via /api/admin/settings),
// the first row of Accounts: what an account whose own quota is blank gets.
// No quota (stored 0) shows as an empty box reading "Unlimited", the word
// the rows' storage and the editor use; an empty box, or 0, saves it. One
// file has no size cap of its own. On a hosted container the plan caps
// it (`plan_caps`): a lower value saves, a higher one is refused. It saves
// when its box commits (Enter / blur), like every other setting; an invalid
// entry snaps back to the stored value.
function DefaultQuotaRow({ setStatus, refreshQuota }) {
  const reads = useSettingsStore();
  const { data: saved, error: readError, set: setSaved } = useSettingsRead("/admin/settings");
  const [saveError, setError] = React.useState("");
  const error = saveError || (!saved ? readError : "");
  // The box commits only after an edit, so every commit is sent: a check
  // against `saved` could read a value an earlier save has already replaced
  // on the server and drop this one.
  async function commit(raw) {
    const text = String(raw).trim();
    const n = text ? Number.parseInt(text, 10) : 0;
    if (!Number.isFinite(n) || n < 0) return; // the box shows the stored value again once the commit settles
    setError("");
    try {
      // Only this field: a save of another setting just before must not be overwritten.
      const value = await apiJson(`${API}/admin/settings`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quota_mb: n }),
      });
      setSaved(value);
      // the admin's own quota may be the default: the rail card and Account › Storage
      refreshQuota?.();
      reads.read("/workspaces/mine", { force: true }).catch(() => {});
      setStatus(t("Default quota saved."));
    } catch (err) { setError(t("Could not save: {message}", { message: err.message })); }
  }
  return <>
    {saved ? (
      <Row icon={HardDriveIcon} label={t("Default quota")}
        hint={limitHint(saved, "quota_mb", t("For accounts without a limit of their own"))}>
        <UnitInput unit="MB" min={0} label={t("Default quota")} placeholder={t("Unlimited")}
          value={saved.quota_mb ? String(saved.quota_mb) : ""} onCommit={commit} />
      </Row>
    ) : null}
    {error ? <FormNotice>{error}</FormNotice> : null}
  </>;
}

function Accounts({ value }) {
  const { setStatus, confirm, onSelfRenamed, refreshQuota, workspaces: mine, switchWorkspace, refreshSession, tasks, closeSettings } = value;
  const reads = useSettingsStore();
  const nav = useSettingsNav();
  // The pane's reads (settingsReads.js): the accounts {users, me}, the
  // server-wide default quota, the personal workspaces.
  const listing = useSettingsRead("/admin/users");
  const info = listing.data;
  const setInfo = listing.set;
  const defaults = useSettingsRead("/admin/settings").data; // {quota_mb} server-wide
  const adminWorkspaces = useSettingsRead("/admin/workspaces");
  const [invites, invitationsCall] = useInvitations();
  const [ownError, setError] = React.useState("");
  const error = ownError || (!info ? listing.error : "");
  const [busy, setBusy] = React.useState(false);
  const [edit, setEdit] = React.useState(null); // {original, username, password, is_admin, quota_mb}
  const [addForm, setAddForm] = React.useState(null); // {username, password, is_admin}
  const [inviteForm, setInviteForm] = React.useState(null); // {email}
  const [manage, setManage] = React.useState(null); // workspace id being managed
  // The accounts whose personal workspaces are unfolded under their row.
  const [unfolded, setUnfolded] = React.useState(() => new Set());
  const unfold = (username) => setUnfolded((was) => {
    const next = new Set(was);
    if (!next.delete(username)) next.add(username);
    return next;
  });
  // The list: what is typed, which accounts (people, admins, guests), the
  // order, and how many of them are drawn.
  const [query, setQuery] = React.useState("");
  const [facet, setFacet] = React.useState("people");
  const [sort, setSort] = React.useState("name");
  const listKey = `${facet}\n${query}\n${sort}`;
  const [page, setPage] = React.useState({ key: listKey, n: PAGE });
  const limit = page.key === listKey ? page.n : PAGE;
  // A tile, Account & sync's Manage in Users: the list on a facet, or
  // searched for an account.
  useJumpIntent(t("Accounts"), (intent) => {
    setFacet(FACETS[intent?.facet] ? intent.facet : "people");
    setQuery(intent?.query || "");
  });
  // /api/admin/workspaces, personal ones only
  const wsRows = adminWorkspaces.data ? (adminWorkspaces.data.workspaces || []).filter((w) => w.personal)
    : adminWorkspaces.error ? [] : null;
  const reloadWorkspaces = adminWorkspaces.reload;
  const refreshWorkspaces = React.useCallback(() => { reloadWorkspaces().catch(() => {}); }, [reloadWorkspaces]);
  // Accounts and workspaces being deleted (background jobs, wherever
  // started): their rows show the job and offer nothing else, and both
  // lists read again once one ends.
  const deletingWorkspaces = useActiveJobs(tasks, "workspace-delete", "ws");
  const deletingAccounts = useActiveJobs(tasks, "account-delete", "username");
  useJobEnd(tasks, ["account-delete", "workspace-delete"], () => { listing.reload().catch(() => {}); refreshWorkspaces(); });
  const openable = new Set((mine || []).map((w) => w.id));
  // An account's personal workspaces, its default first. The admin listing
  // keys them by username, so account changes re-fetch (usersCall below).
  const personalOf = (username) => (wsRows || [])
    .filter((w) => w.personal === username)
    .sort((a, b) => (b.default - a.default) || a.name.localeCompare(b.name));

  const myName = info?.me;
  const users = info?.users || [];
  const lastAdmin = (u) => u.is_admin && users.filter((x) => x.is_admin && !x.is_guest).length <= 1;

  // Mutation responses carry the fresh users list but omit used_bytes (the
  // server only stats every account's disk on the GET listing) — carry the
  // last known usage forward. Returns the response, or null after setError.
  async function usersCall(path, method, body) {
    setBusy(true);
    setError("");
    try {
      const d = await apiJson(`${API}/admin/users${path}`, {
        method,
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      // This tab's own account renamed: every request from here on says the
      // new name (the X-Gamma-User guard, utils.js), or the next one — the
      // workspace refresh below, a password change after it — is refused.
      if (d.renamed && d.renamed.from === getExpectedUser()) setExpectedUser(d.renamed.to);
      setInfo((prev) => {
        const usage = new Map((prev?.users || []).map((u) => [u.username, u.used_bytes]));
        if (d.renamed) usage.set(d.renamed.to, usage.get(d.renamed.from));
        return {
          ...prev,
          users: d.users.map((u) => (u.used_bytes == null ? { ...u, used_bytes: usage.get(u.username) ?? 0 } : u)),
          me: d.renamed?.from === prev?.me ? d.renamed.to : prev?.me,
        };
      });
      refreshWorkspaces(); // created / renamed accounts change the nested rows
      return d;
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function sendInvite() {
    const email = inviteForm.email.trim();
    setBusy(true); setError("");
    try {
      await invitationsCall("", "POST", { email });
      setStatus(t("Invitation sent to {email}.", { email }));
      setInviteForm(null);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  // One editor per account: credentials (rename, password, privilege; not
  // a guest's, which has none) and the storage quota, saved together.
  function openEdit(u) {
    setError("");
    setAddForm(null);
    setEdit({ original: u, username: u.username, password: "", is_admin: !!u.is_admin, quota_mb: u.quota_mb ?? "" });
  }

  async function saveAccount() {
    let u = edit.original;
    const self = u.username === myName;
    const payload = {};
    if (!u.is_guest) {
      if (edit.password) payload.password = edit.password;
      if (edit.is_admin !== !!u.is_admin) payload.is_admin = edit.is_admin;
    }
    const quotaMb = parseLimit(edit.quota_mb);
    if (Number.isNaN(quotaMb)) {
      setError(t("Storage limits must be whole numbers of MB, or blank for the server default."));
      return;
    }
    if (quotaMb !== (u.quota_mb ?? null)) payload.quota_mb = quotaMb;
    const newName = u.is_guest ? "" : (edit.username || "").trim();
    const renaming = !!newName && newName !== u.username;
    if (!Object.keys(payload).length && !renaming) { setEdit(null); return; }
    // The rename goes first: a new password ends the account's sessions —
    // the editor's own when they edit themselves — so a rename sent after
    // it would go out signed out and fail.
    let renamed = null;
    if (renaming) {
      const d = await usersCall(`/${encodeURIComponent(u.username)}/rename`, "POST", { new_username: newName });
      if (!d) return;
      renamed = d.renamed;
      u = { ...u, username: newName };
      setEdit((f) => ({ ...f, original: u })); // a failed update below is retried under the new name
    }
    const updated = !Object.keys(payload).length || !!await usersCall(`/${encodeURIComponent(u.username)}`, "PUT", payload);
    if (renamed && !payload.password) setStatus(t("Renamed {from} → {to}. Sessions keep working.", { from: renamed.from, to: renamed.to }));
    else if (updated) setStatus(t("Updated {username}.", { username: u.username }));
    // Renamed yourself? Re-read the session so the whole app re-keys
    // (avatar, per-user prefs, synced tabs all follow the new name).
    if (renamed && self) onSelfRenamed?.();
    // Your own quota: the rail card and Account › Storage say it.
    if (updated && self && "quota_mb" in payload) {
      refreshQuota?.();
      reads.read("/workspaces/mine", { force: true }).catch(() => {});
    }
    if (updated) setEdit(null);
  }

  // A background job (account-delete): the final copies, then the delete,
  // its progress on the account's row; App says how it ended (useAppJobs).
  // The editor closes once the start is answered; a refused one keeps it
  // open with why. A start while the same delete runs (another tab) is
  // answered with that job, which tasks.start adopts: the row follows it.
  function deleteAccount(u) {
    confirm({
      title: T("Delete user"),
      message: u.is_guest // a guest's workspace keeps nothing (docs/dev/guests.md)
        ? t("Delete \"{username}\" and ALL their data (notes, PDFs, settings)? This can't be undone.", { username: u.username })
        : t("Delete \"{username}\" and ALL their data (notes, PDFs, settings)? The server keeps a final copy of each workspace that goes with the account, in backups/deleted/.", { username: u.username }),
      confirmLabel: t("Delete"),
      danger: true,
      onConfirm: async () => {
        setError("");
        try {
          await tasks.start("account-delete", { username: u.username }, { pill: true });
          setEdit(null);
        } catch (err) { setError(err.message); }
      },
    });
  }

  async function submitAdd() {
    const f = addForm;
    if (!f?.username.trim() || !f?.password) { setError(t("Username and password are required.")); return; }
    const d = await usersCall("", "POST",
      { username: f.username.trim(), password: f.password, is_admin: !!f.is_admin });
    if (!d) return;
    setStatus(t("Created {username}.", { username: f.username.trim() }));
    setAddForm(null);
  }

  const closeEdit = () => { setEdit(null); setError(""); };
  const closeInvite = () => { setInviteForm(null); setError(""); };

  function editDialog() {
    const u = edit.original;
    const defQuota = defaults
      ? t("server default ({unlimited})", { unlimited: defaults.quota_mb || t("unlimited") })
      : t("server default");
    return (
      <SubDialog title={t("Edit {username}", { username: u.username })} onClose={closeEdit} draft={edit}>
        <div className="settingsForm">
          {u.is_guest ? null : <>
            <Field label={t("Username")} hint={t("Renaming keeps sessions and share links working")}>
              <input
                className="aiKeyInput" type="text" spellCheck={false} autoCapitalize="none" autoCorrect="off"
                value={edit.username}
                onChange={(e) => setEdit((f) => ({ ...f, username: e.target.value }))}
              />
            </Field>
            <Field label={t("New password")} hint={t("Blank keeps the current one")}>
              <PasswordInput
                autoComplete="new-password"
                value={edit.password}
                onChange={(e) => setEdit((f) => ({ ...f, password: e.target.value }))}
              />
            </Field>
            <label className="uiCheckRow" title={lastAdmin(u) ? t("The last admin can't be demoted") : ""}>
              <input
                type="checkbox" checked={edit.is_admin} disabled={lastAdmin(u)}
                onChange={(e) => setEdit((f) => ({ ...f, is_admin: e.target.checked }))}
              />
              <ShieldIcon size={14} /> {t("Admin privilege")}
            </label>
          </>}
          <Field label={t("Storage quota")} hint={t("Total for all uploads · blank inherits · 0 = unlimited")}>
            <UnitInput
              unit="MB" min={0} placeholder={defQuota}
              value={edit.quota_mb}
              onChange={(quota_mb) => setEdit((f) => ({ ...f, quota_mb }))}
            />
          </Field>
          <QuotaMeter usedBytes={u.used_bytes} quotaMb={u.quota_mb ?? defaults?.quota_mb} />
          {u.username !== myName ? (
            <Section title={t("Danger zone")} tone="danger">
              <Row icon={Trash2Icon} label={t("Delete account")}
                hint={u.is_guest ? t("Deletes the guest and its workspace now")
                  : t("Deletes {username} with every page, PDF and setting of theirs; a final copy of their workspaces stays on the server.", { username: u.username })}>
                <button className="uiBtn sm danger" disabled={busy} onClick={() => deleteAccount(u)}>{t("Delete…")}</button>
              </Row>
            </Section>
          ) : null}
          {error ? <FormNotice>{error}</FormNotice> : null}
          <DialogButtons>
            <button className="uiBtn" onClick={closeEdit}>{t("Cancel")}</button>
            <button className="uiBtn primary" disabled={busy} onClick={saveAccount}>{t("Save")}</button>
          </DialogButtons>
        </div>
      </SubDialog>
    );
  }

  const words = queryWords(query);
  // One line per account; its personal workspaces fold under it, behind
  // "N workspaces" on its last line (open by themselves while one of them
  // is being deleted, so the job shows).
  function accountRow(u) {
    const wsList = personalOf(u.username);
    const job = deletingAccounts.get(u.username);
    const open = unfolded.has(u.username) || wsList.some((w) => deletingWorkspaces.has(w.id));
    const foldId = `users-ws-${u.username}`;
    const fold = wsList.length ? (
      <button key="workspaces" type="button" className="uiBtn sm ghost usersWsToggle" aria-expanded={open}
        aria-controls={open ? foldId : undefined} onClick={() => unfold(u.username)}>
        <Chevron open={open} dir="right" /><span>{tn("{n} workspace", "{n} workspaces", wsList.length)}</span>
      </button>
    ) : "";
    return (
      <PersonRow key={u.username} data-motion-key={u.username} icon={UserIcon} active={u.is_admin}
        initial={u.is_guest ? null : u.username.slice(0, 1).toUpperCase()}
        name={<Marked text={u.username} words={words} />}
        tags={[u.username === myName && { label: t("you") }, u.is_admin && { label: t("admin"), tone: "admin" },
          u.is_guest && { label: t("guest") }]}
        sub={[u.is_guest ? t("Throwaway account, deleted when it expires") : "",
          <QuotaMeter key="quota" usedBytes={u.used_bytes} quotaMb={u.quota_mb ?? defaults?.quota_mb} />, fold]}
        below={<>
          {job ? <div className="aiProvSub"><TaskBlock task={job} tasks={tasks} /></div> : null}
          {wsList.length ? (
            <Collapse open={open} id={foldId} className="usersWorkspaces">
              <div className="aiProvSub">
                {wsList.map((w) => {
                  const wsJob = deletingWorkspaces.get(w.id);
                  const going = Boolean(job || wsJob); // with its account, or alone
                  return (
                    <React.Fragment key={w.id}>
                      <div className="aiProvSubRow">
                        <span className="aiProvSubIcon"><BookIcon size={16} /></span>
                        <span className="aiProvSubMeta">
                          <span className="aiProvSubName">
                            {w.name}
                            {w.default ? <span className="uiTag">{t("default")}</span> : null}
                          </span>
                          <span className="aiProvDesc">{t("personal workspace · {size}", { size: fmtBytes(w.used_bytes) })}</span>
                        </span>
                        <span className="aiProvActions">
                          {openable.has(w.id) ? (
                            <button className="uiBtn sm" disabled={going} onClick={() => { closeSettings?.(); switchWorkspace?.(w.id); }}>{t("Open")}</button>
                          ) : null}
                          <button className="uiBtn sm" disabled={going} onClick={() => setManage(w.id)} title={t("Manage {name}", { name: w.name })}>
                            {t("Manage…")}
                          </button>
                        </span>
                      </div>
                      {wsJob ? <TaskBlock task={wsJob} tasks={tasks} /> : null}
                    </React.Fragment>
                  );
                })}
              </div>
            </Collapse>
          ) : null}
        </>}>
        <button type="button" className="uiBtn sm" disabled={busy || !!job} title={t("Edit {username}", { username: u.username })}
          onClick={() => openEdit(u)}>
          <PenIcon size={14} /> {t("Edit…")}
        </button>
      </PersonRow>
    );
  }

  // Add user and Invite by e-mail on the section's rule, as a list's
  // actions are everywhere in Settings. The invite always opens: while none
  // can go out its dialog says the server's reason, which is set under
  // Sign-in, and leads there (the Gamma Cloud switch, whose hint says
  // invitations need it), rather than sit greyed out with the reason in a
  // hover a touch screen never shows.
  const accountActions = info ? (
    <span className="setHeadAction">
      <button className="uiBtn sm" onClick={() => { setError(""); setEdit(null); setAddForm({ username: "", password: "", is_admin: false }); }}>
        <PlusIcon size={14} />{t("Add user")}
      </button>
      {invites ? (
        <button className="uiBtn sm" title={t("Mail someone a link to join this server with a Gamma Cloud account")}
          onClick={() => { setError(""); setEdit(null); setInviteForm({ email: "" }); }}>
          <MailIcon size={14} />{t("Invite by e-mail…")}
        </button>
      ) : null}
    </span>
  ) : null;
  // What failed with no dialog open: the accounts' read, with Try again.
  const shownError = error && !edit && !addForm && !inviteForm ? error : "";
  const paneError = shownError ? (
    <FormNotice>
      {shownError}
      {!info && listing.error ? <>{" "}<button type="button" className="uiBtn sm" onClick={() => { setError(""); listing.reload().catch(() => {}); }}>
        {t("Try again")}</button></> : null}
    </FormNotice>
  ) : null;

  const counts = Object.fromEntries(Object.entries(FACETS).map(([key, test]) => [key, users.filter(test).length]));
  const inFacet = users.filter(FACETS[facet]);
  // your own account first, as Workspaces puts the open workspace first
  const matched = inFacet.filter((u) => matchesWords(words, u.username))
    .sort((a, b) => (b.username === myName) - (a.username === myName) || COMPARE[sort](a, b));
  const shown = matched.slice(0, limit);
  const more = matched.length - shown.length;
  const sortWords = t(SORTS.find(([value]) => value === sort)[1]);
  // the facets first, the search and the sort together at the head's end
  // (under the facets on a narrow pane), as Workspaces' list has them
  const head = <>
    <Segmented value={facet} onChange={setFacet} options={[
      ["people", T("People"), null, T("Every account but the guests"), counts.people],
      ["admins", T("Admins"), null, null, counts.admins],
      ["guests", T("Guests"), null, null, counts.guests],
    ]} />
    <span className="listTools">
      <FilterField value={query} onChange={setQuery} label={t("Find an account")} />
      {/* the order, with the sort glyph, so it does not read as a fourth filter */}
      <MenuSelect value={sort} onChange={setSort} options={SORTS} label={t("Sort accounts")}
        display={<><ArrowUpDownIcon size={14} />{sortWords}</>} />
    </span>
  </>;
  return (
    <>
      <Section title={t("Accounts")} action={accountActions} density="media">
        <DefaultQuotaRow setStatus={setStatus} refreshQuota={refreshQuota} />
        {paneError}
        {!info ? (listing.error ? null : <Empty icon={UsersIcon} loading>{t("Loading…")}</Empty>) : (
          // the foot counts only what a search leaves ("1 of 4"): the facet's
          // count says how many there are
          <ScrollBox label={t("Accounts")} className="usersList" head={head} maxHeight={shown.length > INLINE ? undefined : "none"}
            rows={shown.length}
            count={matched.length < inFacet.length ? { shown: matched.length, total: inFacet.length, label: "" } : undefined}
            foot={more > 0 ? (
              <button type="button" className="uiBtn sm ghost" onClick={() => setPage({ key: listKey, n: limit + PAGE })}>
                {t("Show {n} more", { n: Math.min(PAGE, more) })}
              </button>
            ) : null}>
            {shown.length ? (
              <ListMotion keys={shown.map((u) => u.username)} scope={listKey} enter="rise" leave="row">
                {shown.map(accountRow)}
              </ListMotion>
            ) : (
              <Empty icon={query ? SearchIcon : UsersIcon}>
                {query ? t("Nothing matches “{query}”.", { query: query.trim() })
                  : facet === "guests" ? t("No guests right now.") : t("No accounts here yet.")}
              </Empty>
            )}
          </ScrollBox>
        )}
      </Section>
      {edit ? editDialog() : null}
      {manage ? (
        <PersonalWorkspaceDialog
          wsId={manage} me={myName} admin tasks={tasks} confirm={confirm} setStatus={setStatus}
          canOpen={openable.has(manage)}
          onOpen={() => { closeSettings?.(); switchWorkspace?.(manage); }}
          onClose={() => { setManage(null); refreshWorkspaces(); refreshSession?.(); }}
        />
      ) : null}
      {addForm ? (
        <SubDialog title={t("Add user")} draft={addForm} onClose={() => { setAddForm(null); setError(""); }}>
          <div className="settingsForm">
            <Field label={t("Username")} hint={t("Letters, digits, _ . -")}>
              <input
                className="aiKeyInput" type="text" spellCheck={false} autoCapitalize="none" autoCorrect="off" autoFocus
                value={addForm.username}
                onChange={(e) => setAddForm((f) => ({ ...f, username: e.target.value }))}
              />
            </Field>
            <Field label={t("Password")}>
              <PasswordInput
                autoComplete="new-password"
                value={addForm.password}
                onChange={(e) => setAddForm((f) => ({ ...f, password: e.target.value }))}
                onKeyDown={(e) => { if (e.key === "Enter" && !composing(e)) submitAdd(); }}
              />
            </Field>
            <label className="uiCheckRow">
              <input
                type="checkbox" checked={!!addForm.is_admin}
                onChange={(e) => setAddForm((f) => ({ ...f, is_admin: e.target.checked }))}
              />
              <ShieldIcon size={14} /> {t("Grant the admin privilege")}
            </label>
            {error ? <FormNotice>{error}</FormNotice> : null}
            <DialogButtons>
              <button className="uiBtn" onClick={() => { setAddForm(null); setError(""); }}>{t("Cancel")}</button>
              <button className="uiBtn primary" disabled={busy} onClick={submitAdd}>
                <MorphText>{busy ? t("Creating…") : t("Create user")}</MorphText>
              </button>
            </DialogButtons>
          </div>
        </SubDialog>
      ) : null}
      {inviteForm && invites && !invites.available ? (
        // none can go out: why, in the server's words, and the way to Sign-in, where it is set
        <SubDialog title={t("Invite by e-mail")} onClose={closeInvite}>
          <div className="settingsForm">
            <FormNotice tone="warn" role="status">{invites.reason}</FormNotice>
            <DialogButtons>
              <button className="uiBtn" onClick={closeInvite}>{t("Cancel")}</button>
              {nav ? (
                <button className="uiBtn primary" onClick={() => { closeInvite(); nav.go("users", t("Sign in with Gamma Cloud")); }}>
                  {t("Set up sign-in")}<ChevronRightIcon size={14} />
                </button>
              ) : null}
            </DialogButtons>
          </div>
        </SubDialog>
      ) : inviteForm ? (
        <SubDialog title={t("Invite by e-mail")} draft={inviteForm} onClose={closeInvite}>
          <div className="settingsForm">
            <Field label={t("E-mail address")}
              hint={t("They get a link to make a Gamma Cloud account, or to sign in with theirs, and then join this server.")}>
              <input
                className="aiKeyInput" type="email" spellCheck={false} autoCapitalize="none" autoFocus
                placeholder="name@example.org" value={inviteForm.email}
                onChange={(e) => setInviteForm({ email: e.target.value })}
                onKeyDown={(e) => { if (e.key === "Enter" && !composing(e) && looksLikeEmail(inviteForm.email) && !busy) sendInvite(); }}
              />
            </Field>
            {error ? <FormNotice>{error}</FormNotice> : null}
            <DialogButtons footnote={looksLikeEmail(inviteForm.email) ? null : t("Type their e-mail address to continue.")}>
              <button className="uiBtn" onClick={closeInvite}>{t("Cancel")}</button>
              <button className="uiBtn primary" disabled={busy || !looksLikeEmail(inviteForm.email)} onClick={sendInvite}>
                <MorphText>{busy ? t("Sending…") : t("Send")}</MorphText>
              </button>
            </DialogButtons>
          </div>
        </SubDialog>
      ) : null}
    </>
  );
}

const JOIN_STATUS_TAG = { approved: T("approved"), declined: T("declined") };

// Where a request came from and what became of it, one line under its name.
function joinRequestLine(q, now) {
  const from = !q.from_share ? t("from the login page")
    : q.shared_by ? t("through a page {name} shared", { name: q.shared_by }) : t("through a page no longer shared");
  const decided = q.decided_by && q.status !== "pending"
    ? (q.status === "approved" ? t("approved by {name}", { name: q.decided_by }) : t("declined by {name}", { name: q.decided_by }))
    : "";
  return [q.email, from, decided, formatRelativeTime(q.updated_at, now)].filter(Boolean).join(" · ");
}

// Who is not in yet, in one list: the requests to join that wait for an
// answer first (backend gamma/join_requests.py, /api/admin/join-requests:
// Gamma Cloud accounts whose sign-in the invited policy refused, which
// asked to join instead — who, by username and e-mail address, and where
// from, a page someone shared or the login page), then the invitations by
// e-mail, then the requests decided. A waiting request has Approve (their
// next sign-in gets them an account here; a page shared with invited
// people only stays the sharer's to open for them) and Decline; a decided
// one has Remove (a declined person may ask again, an approval not used yet
// is withdrawn). An invitation has Send again and Withdraw. The heading
// counts who waits; the join-requests notice lands here.
function WaitingToJoin({ setStatus, confirm }) {
  const [invites, invitationsCall] = useInvitations();
  const requests = useSettingsRead("/admin/join-requests");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  async function answer(q, status) {
    setBusy(true); setError("");
    try {
      const d = await apiJson(`${API}/admin/join-requests/${encodeURIComponent(q.subject)}`, status
        ? { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) }
        : { method: "DELETE" });
      requests.set(d);
      setStatus?.(status === "approved" ? t("{username} can sign in here now.", { username: q.username })
        : status === "declined" ? t("Declined the request of {username}.", { username: q.username })
        : t("Removed the request of {username}.", { username: q.username }));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function invitation(path, method, said) {
    setBusy(true); setError("");
    try {
      await invitationsCall(path, method);
      setStatus?.(said);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  function withdraw(e) {
    confirm({
      title: T("Withdraw invitation"),
      message: t("Withdraw the invitation to {email}? The link in their mail stops working.", { email: e.email }),
      confirmLabel: t("Withdraw"), danger: true,
      onConfirm: () => invitation(`/${encodeURIComponent(e.id)}`, "DELETE", t("Withdrew the invitation to {who}.", { who: e.email })),
    });
  }
  const list = requests.data?.requests || [];
  const mailed = invites?.invitations || [];
  const now = Date.now();
  const requestRow = (q) => (
    <PersonRow key={`request:${q.subject}`} data-join-request={q.username} icon={CloudIcon} name={q.username}
      tag={JOIN_STATUS_TAG[q.status] ? t(JOIN_STATUS_TAG[q.status]) : ""} sub={joinRequestLine(q, now)}>
      {q.status === "pending" ? <>
        <button type="button" className="uiBtn sm" disabled={busy} onClick={() => answer(q, "approved")}
          title={t("Let them sign in here: their next sign-in gets them an account")}>{t("Approve")}</button>
        <button type="button" className="uiBtn sm iconSq" disabled={busy} onClick={() => answer(q, "declined")}
          title={t("Decline: their sign-ins ask nothing more unless an admin removes the request")}
          aria-label={t("Decline {name}", { name: q.username })}>
          <XIcon size={16} />
        </button>
      </> : (
        <button type="button" className="uiBtn sm iconSq" disabled={busy} onClick={() => answer(q, "")}
          title={q.status === "declined" ? t("Remove the request: they may ask again")
            : t("Remove the request: the approval goes, unused")}
          aria-label={t("Remove the request of {username}", { username: q.username })}>
          <Trash2Icon size={16} />
        </button>
      )}
    </PersonRow>
  );
  const inviteRow = (e) => (
    <PersonRow key={`invite:${e.id}`} name={e.email} icon={MailIcon}
      sub={[e.invited_by ? t("invited by {name}", { name: e.invited_by }) : "",
        e.mailed_at ? t("sent {time}", { time: formatRelativeTime(e.mailed_at) }) : "", inviteExpiry(e)].filter(Boolean).join(" · ")}>
      <EmailInviteButtons email={e.email} busy={busy}
        onResend={() => invitation(`/${encodeURIComponent(e.id)}/resend`, "POST", t("Sent the invitation to {email} again.", { email: e.email }))}
        onWithdraw={() => withdraw(e)} />
    </PersonRow>
  );
  const pending = list.filter((q) => q.status === "pending");
  const rows = [...pending.map(requestRow), ...mailed.map(inviteRow), ...list.filter((q) => q.status !== "pending").map(requestRow)];
  const waiting = pending.length + mailed.length;
  const readError = !requests.data && requests.error;
  return (
    <Section title={t("Waiting to join")} tag={waiting ? <span className="uiTag">{tn("{n} waiting", "{n} waiting", waiting)}</span> : null}>
      {error || readError ? <FormNotice>{error || readError}</FormNotice> : null}
      {!rows.length ? (requests.data ? <Empty icon={UserPlusIcon}>{t("No one is waiting to join.")}</Empty> : null)
        : rows.length > INLINE ? (
          <ScrollBox label={t("Waiting to join")} className="usersList"
            count={{ shown: rows.length, total: rows.length, label: tn("{n} person", "{n} people", rows.length) }}>
            {rows}
          </ScrollBox>
        ) : rows}
    </Section>
  );
}

// The workspace dialog with the account directory it needs for ownership
// changes — fetched only while a dialog is open.
function PersonalWorkspaceDialog(props) {
  const accounts = useAccounts();
  return <ManageWorkspaceDialog {...props} accounts={accounts} />;
}
