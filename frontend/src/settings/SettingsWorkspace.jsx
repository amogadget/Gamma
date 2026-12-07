// Settings → Workspaces: every library you can open, in one place. One list
// (WorkspaceList.jsx) holds them all: personal workspaces (just you;
// several per account, all under your quota), the shared ones you belong
// to (admin-made) and the synced ones (a clone of a workspace on another
// Gamma server, a workspace linked to a Zotero library: SettingsMirrors.jsx),
// and for an admin every shared one on the server, those they are not a
// member of tagged so, with Join (SettingsWorkspacesAdmin.jsx). Chips by
// kind, past eight rows a search and a sort, the open workspace first. A
// row has Open and a "more" menu: Manage… (Details… for a member who
// manages nothing), a page with rename, storage, the folder (admins),
// members and roles (shared), Make default (personal), Duplicate, Leave,
// Delete; then Data (export, merge, restore). A synced row has its sync
// too, the same menu leading its own. The list's rule has Export all and
// New (a personal workspace, a shared one for admins, a clone); the Zotero
// section follows. GUI for /api/workspaces* (docs/dev/workspaces.md).
//
// The page (ManageWorkspaceDialog) is shared with Settings → Users, which
// opens it as a dialog for an account's personal workspaces, in `admin`
// mode (access, quota, ownership, kind conversion and join-as-owner). Also
// exported from here: useAccounts, useWorkspace (one workspace's state +
// every call on it, incl. its invitations by e-mail and by Gamma Cloud
// username), AccessRows, StorageRow, MembersList, InviteDialog, NameDialog,
// and what every list of e-mail invitations shares (useEmailInvites,
// looksLikeEmail, inviteExpiry, EmailInviteButtons); the role tables and
// workspaceMeta (the switcher's one-line description) are in
// workspaceRoles.js, the access tables in SettingsWorkspacesAdmin.jsx.
import React from "react";
import { API, apiJson, fmtBytes, jsonInit } from "../shared/lib/utils";
import { ActionMenu, MenuSelect } from "../shared/ui/Menus";
import { Section, Row, Empty, FormNotice, PersonRow, Segmented } from "./SettingsKit";
import { SubDialog, Field, DialogButtons } from "./DialogKit";
import { AccountPicker } from "./AccountPicker";
import { PaneHead, QuotaMeter, UnitInput, WorkspaceFolder } from "./SettingsPaneKit";
import { duplicateName, zoteroPdfsNote } from "../transfers/workspaceCopy.js";
import { copyPreview } from "../transfers/exportApi";
import { ZoteroSection, syncKeywords, useMirrors, useSyncLinks, useZoteroLinks } from "./SettingsMirrors";
import { ACCESS_OPTIONS, NewWorkspaceDialog, OrphanDirs, PUBLIC_ROLE_OPTIONS, useAdminWorkspaces } from "./SettingsWorkspacesAdmin";
import { WorkspaceList } from "./WorkspaceList.jsx";
import { useSettingsRead } from "./settingsReads.js";
import { parseStamp } from "../library/libraryUtils";
import {
  CheckIcon, CloudDownloadIcon, DatabaseIcon, DuplicateIcon, ExportIcon, FolderIcon, FoldersIcon, GlobeIcon, HardDriveIcon, ImportIcon, InfoIcon,
  LogOutIcon, MailIcon, MoreIcon, PenIcon, PlusIcon, RefreshIcon, ShieldIcon, Trash2Icon, UserIcon, UsersIcon,
} from "../shared/ui/Icons";
import { T, fmtDate, t, tn } from "../shared/i18n/i18n.js";
import { ROLE_LABEL, ROLE_OPTIONS, workspaceMeta } from "./workspaceRoles.js";
import { TaskBlock } from "../tasks/TasksTray";
import { useActiveJobs, useJobEnd } from "../tasks/useTasks";
import { composing } from "../shared/lib/hotkeys.js";

const ROLE_TEXT = { owner: t("you own it"), editor: t("you can edit"), viewer: t("you can view") };

// The account directory (GET /api/accounts) for the pickers: null while
// loading, [] when it cannot be read (the guest). In the Settings dialog
// it is the pane's read, kept while the dialog is open (settingsReads.js).
export function useAccounts() {
  const { data, error } = useSettingsRead("/accounts");
  return data ? data.accounts || [] : error ? [] : null;
}

// Whether a workspace owner may invite someone by e-mail (GET
// /api/server-config `cloud.email_invites.members`): this server
// signs in through a Gamma Cloud client of its own, so a mailed link reaches
// it, and lets new cloud accounts in (the provision and invited policies).
// False on a server that does not say.
export function useEmailInvites() {
  return !!useSettingsRead("/server-config").data?.cloud?.email_invites?.members;
}

// Whether a typed address is worth sending: no spaces, one @ and a dot in
// the domain; the server checks the rest (gamma/email_invites.py).
export const looksLikeEmail = (text) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(text || "").trim());

// When a waiting e-mail invitation's link stops working.
export const inviteExpiry = (entry) => t("expires {date}", { date: fmtDate(parseStamp(entry.expires_at), { dateStyle: "medium" }) });

// A waiting e-mail invitation's two buttons, wherever it is listed: mail it
// again (a new link; the one sent before stops working) and withdraw it.
export function EmailInviteButtons({ email, busy, onResend, onWithdraw }) {
  return (
    <>
      <button type="button" className="uiBtn sm iconSq" disabled={busy} onClick={onResend}
        title={t("Send the invitation again")} aria-label={t("Send the invitation again")}>
        <RefreshIcon size={16} />
      </button>
      <button type="button" className="uiBtn sm iconSq" disabled={busy} onClick={onWithdraw}
        title={t("Withdraw the invitation to {who}", { who: email })} aria-label={t("Withdraw the invitation to {who}", { who: email })}>
        <Trash2Icon size={16} />
      </button>
    </>
  );
}

// One workspace as the Settings dialogs see it: GET /api/workspaces/{id}
// (members + quota), plus every call on it. After a successful mutation the
// workspace is READ AGAIN from the server (not patched from the response),
// so the dialog always shows what is stored. After a 404 too: what the call
// named went meanwhile (an invitation accepted or withdrawn elsewhere), so
// its row leaves while the error says why. Calls return the response, or
// null after setError.
export function useWorkspace(wsId) {
  const [info, setInfo] = React.useState(null);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const reload = React.useCallback(async () => {
    if (!wsId) return null;
    try {
      const d = await apiJson(`${API}/workspaces/${encodeURIComponent(wsId)}`);
      setInfo(d);
      return d;
    } catch (err) {
      setError(err.message);
      return null;
    }
  }, [wsId]);

  React.useEffect(() => {
    setInfo(null);
    setError("");
    reload();
  }, [reload]);

  async function call(path, method, body) {
    setBusy(true);
    setError("");
    try {
      const d = await apiJson(`${API}/workspaces/${encodeURIComponent(wsId)}${path}`, {
        method,
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      await reload();
      return d;
    } catch (err) {
      setError(err.message);
      if (err.status === 404) await reload();
      return null;
    } finally {
      setBusy(false);
    }
  }

  return {
    info, error, setError, busy, reload,
    update: (patch) => call("", "PUT", patch),                // {name} | {default} | {kind} | {access, public_role} | {quota_mb}
    setRole: (username, role) => call(`/members/${encodeURIComponent(username)}`, "PUT", { role }),
    removeMember: (username) => call(`/members/${encodeURIComponent(username)}`, "DELETE"),
    cancelInvite: (subject) => call(`/invites/${encodeURIComponent(subject)}`, "DELETE"),   // a waiting one by Gamma Cloud username
    inviteEmail: (email, role) => call("/invites", "POST", { email, role }),
    setEmailRole: (id, role) => call("/invites", "POST", { invitation: id, role }),
    resendEmail: (id) => call(`/email-invites/${encodeURIComponent(id)}/resend`, "POST"),
    withdrawEmail: (id) => call(`/email-invites/${encodeURIComponent(id)}`, "DELETE"),
  };
}

// The admin-only settings of a shared workspace: who may open it and its
// own upload cap. `canEdit` false renders them read-only (an owner sees
// what the admin decided).
export function AccessRows({ info, canEdit, onUpdate }) {
  if (!info || info.kind === "personal") return null;
  const isPublic = info.access === "public";
  return (
    <>
      <Row
        icon={isPublic ? GlobeIcon : UsersIcon} label={t("Access")}
        hint={isPublic ? t("every account on this server can open it") : t("members only, by invitation")}
        title={t("Private: only invited members can open the workspace. Public: every signed-in account on this server can open it with the role below; invited members keep their own role. Set by server admins.")}
      >
        {canEdit ? (
          <MenuSelect
            value={info.access} label={t("Access")} options={ACCESS_OPTIONS}
            onChange={(access) => { if (access !== info.access) onUpdate({ access, public_role: info.public_role }); }}
          />
        ) : <span className="settingDesc">{isPublic ? t("Public") : t("Private")}</span>}
      </Row>
      {isPublic ? (
        <Row icon={UserIcon} label={t("Public role")} hint={t("what everyone gets")}
          title={t("The role every signed-in account holds in this workspace unless they are invited with another.")}>
          {canEdit ? (
            <MenuSelect
              value={info.public_role} label={t("Public role")} options={PUBLIC_ROLE_OPTIONS}
              onChange={(public_role) => { if (public_role !== info.public_role) onUpdate({ access: "public", public_role }); }}
            />
          ) : <span className="settingDesc">{PUBLIC_ROLE_OPTIONS.find(([r]) => r === info.public_role)?.[1]}</span>}
        </Row>
      ) : null}
      {canEdit && info.quota != null ? (
        <Row icon={HardDriveIcon} label={t("Workspace quota")} hint={t("total uploads · blank or 0 = unlimited")}
          title={t("A shared workspace's own storage cap. It counts against nobody's personal quota.")}>
          <UnitInput
            unit="MB" min={0} placeholder={t("unlimited")} value={info.quota_mb ?? ""}
            onCommit={(raw) => {
              const n = raw.trim() === "" ? 0 : Number.parseInt(raw, 10);
              if (!Number.isFinite(n) || n < 0) return;
              if ((n || null) !== (info.quota_mb ?? null)) onUpdate({ quota_mb: n });
            }}
          />
        </Row>
      ) : null}
    </>
  );
}

// The storage that applies to uploads into the workspace (GET quota): a
// personal workspace shows its account's meter (all of that account's
// personal workspaces together), a shared one its own.
export function StorageRow({ quota, me }) {
  if (!quota) return null;
  const who = quota.account
    ? quota.account === me
      ? t("{workspace_bytes} here · counts against your storage", { workspace_bytes: fmtBytes(quota.workspace_bytes) })
      : t("{workspace_bytes} here · counts against {account}'s storage", { workspace_bytes: fmtBytes(quota.workspace_bytes), account: quota.account })
    : quota.quota_mb ? t("this workspace's own quota · {quota_mb} MB", { quota_mb: quota.quota_mb }) : t("this workspace's own quota · unlimited");
  return (
    <Row icon={DatabaseIcon} label={t("Storage")} hint={who}
      title={t("Uploads into a personal workspace count against its account's quota, together with the account's other personal workspaces; a shared workspace has its own optional quota set by an admin.")}>
      {quota.account
        ? <QuotaMeter usedBytes={quota.used_bytes} quotaMb={quota.quota_mb} />
        : <span className="settingDesc">{fmtBytes(quota.workspace_bytes)}</span>}
    </Row>
  );
}

// The roles an invitation by e-mail can carry (the server's INVITE_ROLES):
// ownership goes only to someone already here.
const EMAIL_ROLE_OPTIONS = ROLE_OPTIONS.filter(([r]) => r !== "owner");

// The explicit members, each with a role menu and a remove button
// (owners). `me` marks "you"; the last owner cannot go; leaving yourself
// is an action row of the dialog, not a button on your own row. A member
// whose Gamma Cloud username is not their name here (a `tim-2`) shows it
// (`cloud`). The invitations still waiting (`pending: true`) follow, tagged:
// by Gamma Cloud username, with only a withdraw button (`onCancel`); by
// e-mail (an `email`, no `username`), with their role, a resend (`onResend`)
// and a withdraw (`onCancel` too). Only an owner's or an admin's payload
// lists those by e-mail: nobody else gets the addresses.
export function MembersList({ info, me, canManage, busy, onSetRole, onRemove, onCancel, onSetEmailRole, onResend }) {
  const members = info?.members || [];
  const owners = members.filter((m) => m.role === "owner" && !m.pending).length;
  return members.map((m) => {
    if (m.email) {
      return (
        <PersonRow key={`email:${m.id}`} name={m.email} tag={t("invited")} icon={MailIcon}
          sub={[ROLE_OPTIONS.find(([r]) => r === m.role)?.[1] || m.role,
            m.added_by ? t("invited by {name}", { name: m.added_by }) : "", inviteExpiry(m)].filter(Boolean).join(" · ")}>
          {canManage ? (
            <>
              <MenuSelect
                value={m.role} label={t("Role")} options={EMAIL_ROLE_OPTIONS}
                onChange={(r) => { if (r !== m.role) onSetEmailRole(m.id, r); }}
              />
              <EmailInviteButtons email={m.email} busy={busy} onResend={() => onResend(m)} onWithdraw={() => onCancel(m)} />
            </>
          ) : null}
        </PersonRow>
      );
    }
    const self = m.username === me && !m.pending;
    const stuck = m.role === "owner" && owners <= 1;
    return (
      <div key={m.pending ? `pending:${m.subject}` : m.username} className="aiProvRow">
        <span className={`aiProvAvatar ${m.role === "owner" ? "active" : ""}`}>
          {m.role === "owner" ? <ShieldIcon size={16} /> : <UserIcon size={16} />}
        </span>
        <span className="aiProvMeta">
          <span className="aiProvName">
            {m.username}
            {self ? <span className="uiTag">{t("you")}</span> : null}
            {m.pending ? <span className="uiTag" title={t("Invited by Gamma Cloud username; joins on their first sign-in to this server")}>{t("pending")}</span> : null}
          </span>
          <span className="aiProvDesc">
            {ROLE_OPTIONS.find(([r]) => r === m.role)?.[1] || m.role}
            {m.cloud && !m.pending ? t(" · Gamma Cloud {name}", { name: m.cloud }) : ""}
            {m.added_by && m.added_by !== m.username ? t(" · invited by {added_by}", { added_by: m.added_by }) : ""}
          </span>
        </span>
        <span className="aiProvActions">
          {canManage && !m.pending ? (
            <MenuSelect
              value={m.role} label={t("Role")} options={ROLE_OPTIONS}
              onChange={(r) => { if (r !== m.role) onSetRole(m.username, r); }}
            />
          ) : null}
          {canManage && (m.pending || (!self && !stuck)) ? (
            <button
              className="uiBtn sm iconSq" disabled={busy}
              title={m.pending
                ? t("Withdraw the invitation to {who}", { who: m.username })
                : t("Remove {username}", { username: m.username })}
              aria-label={t("Remove")}
              onClick={() => (m.pending ? onCancel(m) : onRemove(m.username))}
            >
              <Trash2Icon size={16} />
            </button>
          ) : null}
        </span>
      </div>
    );
  });
}

// Invite: pick an account from the directory, choose a role. With `email`
// (useEmailInvites) a person with no account here can be named by their
// address instead: a mail's link makes them a Gamma Cloud account or signs
// them in with theirs, and they join through it as an editor or a viewer,
// never an owner.
// onSubmit(who, role, via) — via is "local" (a username) or "email".
const INVITE_VIA = [["local", t("On this server")], ["email", t("E-mail")]];

export function InviteDialog({ name, accounts, exclude, email, busy, error, onSubmit, onClose }) {
  const [via, setVia] = React.useState("local");
  const [username, setUsername] = React.useState("");
  const [address, setAddress] = React.useState("");
  const [role, setRole] = React.useState("editor");
  const byEmail = email && via === "email";
  const who = byEmail ? (looksLikeEmail(address) ? address.trim() : "") : username;
  const submit = () => { if (who && !busy) onSubmit(who, role, byEmail ? "email" : "local"); };
  function pickVia(next) {
    setVia(next);
    if (next === "email" && role === "owner") setRole("editor");
  }
  return (
    <SubDialog title={t("Invite to {name}", { name: name })} onClose={onClose} draft={{ username, address, role }}>
      <div className="settingsForm">
        {email ? (
          <Field label={t("Find by")}>
            <Segmented value={via} onChange={pickVia} options={INVITE_VIA} disabled={busy} />
          </Field>
        ) : null}
        {byEmail ? (
          <Field label={t("E-mail address")} hint={t("They get a link to join with a Gamma Cloud account")}>
            <input
              className="aiKeyInput" type="email" autoFocus spellCheck={false} autoCapitalize="none"
              placeholder="name@example.org" value={address}
              onChange={(e) => setAddress(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !composing(e)) submit(); }}
            />
          </Field>
        ) : (
          <Field label={t("Account")} hint={t("Anyone with an account on this server")}>
            <AccountPicker accounts={accounts} exclude={exclude} value={username} onChange={setUsername} autoFocus />
          </Field>
        )}
        <Field label={t("Role")} hint={byEmail ? t("Editors write; viewers read") : t("Owners manage members; editors write; viewers read")}>
          <MenuSelect value={role} label={t("Role")} options={byEmail ? EMAIL_ROLE_OPTIONS : ROLE_OPTIONS} block onChange={setRole} />
        </Field>
        {error ? <div className="settingsPaneHint aiKeysError">{error}</div> : null}
        <DialogButtons footnote={who ? null : byEmail ? t("Type their e-mail address to continue.") : t("Pick an account to continue.")}>
          <button className="uiBtn" onClick={onClose}>{t("Cancel")}</button>
          <button className="uiBtn primary" disabled={busy || !who} onClick={submit}>{t("Invite")}</button>
        </DialogButtons>
      </div>
    </SubDialog>
  );
}

// A one-field dialog: rename, or name a new workspace. `children`: what it
// says under the field (a warning, a note).
export function NameDialog({ title, label, hint, initial, submitLabel, busy, error, onSubmit, onClose, children }) {
  const [name, setName] = React.useState(initial || "");
  return (
    <SubDialog title={title} onClose={onClose} draft={name}>
      <div className="settingsForm">
        <Field label={label} hint={hint}>
          <input
            className="aiKeyInput" type="text" autoFocus value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !composing(e) && name.trim()) onSubmit(name.trim()); }}
          />
        </Field>
        {children}
        {error ? <div className="settingsPaneHint aiKeysError">{error}</div> : null}
        <DialogButtons footnote={name.trim() ? null : t("Type a name to continue.")}>
          <button className="uiBtn" onClick={onClose}>{t("Cancel")}</button>
          <button className="uiBtn primary" disabled={busy || !name.trim()} onClick={() => onSubmit(name.trim())}>{submitLabel}</button>
        </DialogButtons>
      </div>
    </SubDialog>
  );
}

// The Manage page as a page of Settings → Workspaces: one breadcrumb head
// "Workspaces › <name>" whose first crumb goes back.
function WorkspacePage({ title, subtitle, action, onClose, children }) {
  return <>
    <PaneHead icon={FoldersIcon} title={title} action={action}
      crumbs={[{ label: t("Workspaces"), ariaLabel: t("Back to workspaces"), onClick: onClose }]}>{subtitle}</PaneHead>
    {children}
  </>;
}

// One workspace, everything its owner (or, with `admin`, a server admin)
// can do to it, in the settings-row grammar: General (name, storage, its
// folder on the server for an admin, default, duplicate, kind, join),
// Access (shared; admins edit, owners read),
// Members (shared) and the Danger zone (leave, delete — each hint says what
// is lost). `onDuplicate` opens the Duplicate dialog (Settings → Workspaces
// passes it for a workspace of the list; Settings → Users does not, so the
// row is not there).
// `canOpen` / `onOpen` wire the Open button; `onLeft` fires after the
// caller leaves it (the pane switches away if it was the open one). Delete
// starts a background job on `tasks` (workspace-delete), whose row shows
// its progress; App says how it ended (useAppJobs). `personalCount` hides
// Delete on an account's last personal workspace.
// `inline` (Settings → Workspaces) makes it a WorkspacePage with Open
// workspace at the head's right and no footer — every row saves at once.
// Elsewhere it is a SubDialog.
export function ManageWorkspaceDialog({ wsId, me, admin, accounts, tasks, confirm, setStatus, canOpen, onOpen, onClose, onLeft, onDuplicate, personalCount, inline = false }) {
  const ws = useWorkspace(wsId);
  const deleting = useActiveJobs(tasks, "workspace-delete", "ws").has(wsId);
  const emailInvites = useEmailInvites();
  const [renaming, setRenaming] = React.useState(false);
  const [inviting, setInviting] = React.useState(false);
  const info = ws.info;
  const isPersonal = info?.kind === "personal";
  const mine = isPersonal && info?.personal_of === me;
  const isOwner = info?.role === "owner";
  const manages = isOwner || admin;
  const members = (info?.members || []).filter((m) => !m.pending); // pending invitations are not members yet
  const explicitMember = members.some((m) => m.username === me);
  const soleOwner = members.filter((m) => m.role === "owner").length <= 1 && isOwner;

  const done = (msg) => { if (msg) setStatus(msg); };

  async function saveName(name) {
    const d = await ws.update({ name });
    if (d) { setRenaming(false); done(t("Renamed to {name}.", { name: d.name })); }
  }

  // `who` is a username, or with `via` "email" an address, which is always
  // mailed: whoever has it, someone here too, joins through the link.
  async function invite(who, role, via) {
    const verb = role === "viewer" ? t("view") : role === "editor" ? t("edit") : t("manage");
    if (via === "email") {
      if (await ws.inviteEmail(who, role)) { setInviting(false); done(t("Invitation sent to {email}.", { email: who })); }
      return;
    }
    const d = await ws.setRole(who, role);
    if (d) { setInviting(false); done(t("{username} can now {verb} {name}.", { username: who, verb, name: d.name })); }
  }

  // A waiting invitation withdrawn: by Gamma Cloud username (its subject),
  // or by e-mail (its id; the mailed link stops working).
  function cancelInvite(m) {
    const who = m.email || m.username;
    confirm({
      title: T("Withdraw invitation"),
      message: t("Withdraw the invitation to {who} for \"{name}\"?", { who, name: info?.name }),
      confirmLabel: t("Withdraw"), danger: true,
      onConfirm: async () => {
        const d = await (m.email ? ws.withdrawEmail(m.id) : ws.cancelInvite(m.subject));
        if (d) done(t("Withdrew the invitation to {who}.", { who }));
      },
    });
  }

  async function resendInvite(m) {
    const d = await ws.resendEmail(m.id);
    if (d) done(t("Sent the invitation to {email} again.", { email: m.email }));
  }

  function remove(username) {
    const leaving = username === me;
    confirm({
      title: leaving ? t("Leave workspace") : t("Remove member"),
      message: leaving
        ? t("Leave \"{name}\"? You will need a new invitation to come back.", { name: info?.name })
        : t("Remove {username} from \"{name}\"? They keep nothing from it.", { username, name: info?.name }),
      confirmLabel: leaving ? t("Leave") : t("Remove"), danger: true,
      onConfirm: async () => {
        const d = await ws.removeMember(username);
        if (!d) return;
        if (leaving) { onClose(); onLeft?.(wsId); return; }
        done(t("Removed {username}.", { username }));
      },
    });
  }

  function destroy() {
    confirm({
      title: T("Delete workspace"),
      message: t("Delete \"{name}\" with ALL its pages, PDFs, chats and backups{member}? The server keeps one final copy of it, which an administrator can restore.", { name: info?.name, member: isPersonal ? "" : t(", for every member") }),
      confirmLabel: t("Delete"), danger: true,
      // The dialog closes once the start is answered; a refused one keeps
      // it open with why.
      onConfirm: async () => {
        try {
          await tasks.start("workspace-delete", { ws: wsId }, { pill: true });
          onClose();
        } catch (err) { ws.setError(err.message); }
      },
    });
  }

  function convert(kind) {
    const toShared = kind === "shared";
    confirm({
      title: toShared ? t("Convert to shared workspace") : t("Convert to personal workspace"),
      message: toShared
        ? t("Make \"{name}\" a shared workspace? {personal_of} stays its owner and can invite people; it stops counting against their storage. If it is their default, another personal workspace becomes the default.", { name: info?.name, personal_of: info?.personal_of })
        : t("Make \"{name}\" {username}'s personal workspace? It becomes private, its own quota is cleared, and it counts against their storage.", { name: info?.name, username: members[0]?.username }),
      confirmLabel: t("Convert"),
      onConfirm: async () => {
        const d = await ws.update({ kind });
        if (d) done(t("{name} is now a {kind} workspace.", { name: d.name, kind: d.kind === "shared" ? t("shared") : t("personal") }));
      },
    });
  }

  const title = info?.name || t("Workspace");
  const subtitle = !info ? "" : isPersonal
    ? (mine ? t("Your personal workspace{default}", { default: info.default ? t(" · your default") : "" }) : t("{personal_of}'s personal workspace{default}", { personal_of: info.personal_of, default: info.default ? t(" · their default") : "" }))
    : [info.access === "public" ? t("Public workspace") : t("Shared workspace"),
      info.role ? ROLE_TEXT[info.role] : t("you manage it as an admin"),
      tn("{n} member", "{n} members", members.length)].join(" · ");
  const canDelete = manages && (!isPersonal || personalCount == null || personalCount > 1);
  const canLeave = !isPersonal && explicitMember && !soleOwner;

  const Surface = inline ? WorkspacePage : SubDialog;
  const surface = inline ? {
    subtitle,
    action: canOpen ? <button className="uiBtn sm" onClick={onOpen}>{t("Open workspace")}</button> : null,
  } : {};
  // A page's sections stand in the pane's own flow, on its rhythm (the
  // first a head's gap under the head); a dialog stacks them in its form.
  const Body = inline ? React.Fragment : "div";
  return (
    <Surface title={title} onClose={onClose} {...surface}>
      <Body {...(inline ? {} : { className: "settingsForm" })}>
        {!inline && subtitle ? <div className="settingsPaneHint">{subtitle}</div> : null}
        {!info && !ws.error ? <Empty icon={UsersIcon}>{t("Loading…")}</Empty> : null}
        {info ? (
          <>
            <Section title={t("General")}>
              <Row icon={PenIcon} label={t("Name")}>
                {manages ? <button className="uiBtn sm" disabled={ws.busy} onClick={() => setRenaming(true)}>{t("Rename")}</button> : null}
              </Row>
              <StorageRow quota={info.quota} me={me} />
              {admin ? (
                <Row icon={FolderIcon} label={t("Folder")} hint={<WorkspaceFolder id={wsId} />}
                  title={t("Where its databases and uploads are kept in the server's data directory")} />
              ) : null}
              {mine && !info.default ? (
                <Row icon={CheckIcon} label={t("Default workspace")} hint={t("where requests that name no workspace land")}
                  title={t("Requests that name no workspace — the browser extension unless its own picker names one, older clients, a link without a workspace — land in your default workspace.")}>
                  <button className="uiBtn sm" disabled={ws.busy} onClick={async () => { const d = await ws.update({ default: true }); if (d) done(t("{name} is now your default workspace.", { name: d.name })); }}>
                    {t("Make default")}
                  </button>
                </Row>
              ) : null}
              {onDuplicate ? (
                <Row icon={DuplicateIcon} label={t("Duplicate")} hint={t("a new personal workspace with a copy of every page")}
                  title={t("A new personal workspace of yours with a copy of every page; this one stays as it is")}>
                  <button className="uiBtn sm" disabled={ws.busy || deleting} onClick={onDuplicate}>{t("Duplicate…")}</button>
                </Row>
              ) : null}
              {admin && isPersonal ? (
                <Row icon={UsersIcon} label={t("Convert to shared")} hint={t("let people in; the owner stays owner, it stops counting against them")}>
                  <button className="uiBtn sm" disabled={ws.busy} onClick={() => convert("shared")}>{t("Make shared")}</button>
                </Row>
              ) : null}
              {admin && !isPersonal && members.length === 1 ? (
                <Row icon={UserIcon} label={t("Convert to personal")} hint={t("hand it to {username} as a personal workspace", { username: members[0].username })}>
                  <button className="uiBtn sm" disabled={ws.busy} onClick={() => convert("personal")}>{t("Make personal")}</button>
                </Row>
              ) : null}
              {admin && !isPersonal && !explicitMember ? (
                <Row icon={ShieldIcon} label={t("Join as owner")} hint={info.access === "public" ? t("everyone can already open it; this adds you as an owner") : t("add yourself so you can open it")}>
                  <button className="uiBtn sm" disabled={ws.busy} onClick={async () => { const d = await ws.setRole(me, "owner"); if (d) done(t("You now own {name}.", { name: d.name })); }}>
                    {t("Join")}
                  </button>
                </Row>
              ) : null}
            </Section>
            {!isPersonal ? (
              <Section title={t("Access")}>
                <AccessRows info={info} canEdit={!!admin} onUpdate={async (patch) => {
                  const d = await ws.update(patch);
                  if (d && patch.access) done(d.access === "public" ? t("{name} is open to everyone on this server.", { name: d.name }) : t("{name} is private.", { name: d.name }));
                  else if (d && "quota_mb" in patch) done(d.quota_mb ? t("Workspace quota set to {quota_mb} MB.", { quota_mb: d.quota_mb }) : t("Workspace quota removed."));
                }} />
                {!admin ? <div className="settingsPaneHint">{t("Access and the workspace's quota are set by a server admin.")}</div> : null}
              </Section>
            ) : null}
            {!isPersonal ? (
              <Section
                title={t("Members")}
                action={manages ? (
                  <button className="uiBtn sm" disabled={ws.busy} onClick={() => { ws.setError(""); setInviting(true); }}>
                    <PlusIcon size={14} /> {t("Invite")}
                  </button>
                ) : null}
              >
                <MembersList info={info} me={me} canManage={manages} busy={ws.busy} onSetRole={ws.setRole} onRemove={remove}
                  onCancel={cancelInvite} onSetEmailRole={ws.setEmailRole} onResend={resendInvite} />
                {info.access === "public" && !explicitMember ? (
                  <div className="settingsPaneHint">{t("You are in because the workspace is public — everyone on this server is.")}</div>
                ) : manages ? (
                  <div className="settingsPaneHint">{t("To hand this workspace over, make someone else Owner.")}</div>
                ) : null}
              </Section>
            ) : null}
            {canLeave || canDelete ? (
              <Section title={t("Danger zone")} tone="danger">
                {canLeave ? (
                  <Row icon={LogOutIcon} label={t("Leave")} hint={t("You lose access until someone invites you again.")}>
                    <button className="uiBtn sm danger" disabled={ws.busy} onClick={() => remove(me)}>{t("Leave…")}</button>
                  </Row>
                ) : null}
                {canDelete ? (
                  <Row icon={Trash2Icon} label={t("Delete workspace")} hint={isPersonal
                    ? t("Deletes every page, PDF, chat and backup in it; the server keeps one final copy.")
                    : tn("Deletes every page, PDF, chat and backup in it, for its {n} member; the server keeps one final copy.",
                      "Deletes every page, PDF, chat and backup in it, for all {n} members; the server keeps one final copy.", members.length)}>
                    <button className="uiBtn sm danger" disabled={ws.busy || deleting} onClick={destroy}>{t("Delete…")}</button>
                  </Row>
                ) : null}
              </Section>
            ) : null}
          </>
        ) : null}
        {ws.error && !inviting && !renaming ? <div className="settingsPaneHint aiKeysError">{ws.error}</div> : null}
        {!inline ? (
          <DialogButtons>
            {canOpen || explicitMember ? <button className="uiBtn" onClick={onOpen}>{t("Open")}</button> : null}
            <button className="uiBtn primary" onClick={onClose}>{t("Done")}</button>
          </DialogButtons>
        ) : null}
      </Body>
      {renaming ? (
        <NameDialog title={t("Rename workspace")} label={t("Name")} initial={info?.name} submitLabel={t("Save")}
          busy={ws.busy} error={ws.error} onSubmit={saveName} onClose={() => { setRenaming(false); ws.setError(""); }} />
      ) : null}
      {inviting ? (
        <InviteDialog
          name={title} accounts={accounts} exclude={members.map((m) => m.username)} email={emailInvites}
          busy={ws.busy} error={ws.error} onSubmit={invite} onClose={() => { setInviting(false); ws.setError(""); }}
        />
      ) : null}
    </Surface>
  );
}

// A workspace row's "more" menu: Manage… (Details… for a member who
// manages nothing), then under Data export (everything / databases) and,
// for editors and owners, import (merge / restore). Export downloads an
// /api/export zip of that workspace; Import restores or merges one into it
// (owners restore, editors merge). Duplicate… is on the Manage page. A
// synced row's menu leads with the same rows.
function workspaceItems(w, { manages, onManage, exportWorkspace, importWorkspace, closeSettings }) {
  const run = (fn) => { closeSettings?.(); fn(); }; // progress shows in the status pill, the confirm wants the screen
  const items = [
    manages
      ? { icon: PenIcon, label: T("Manage…"), title: t("Manage {name}", { name: w.name }), onClick: onManage }
      : { icon: InfoIcon, label: T("Details…"), title: t("What {name} is and who is in it", { name: w.name }), onClick: onManage },
    { heading: T("Data") },
    { icon: ExportIcon, label: T("Export everything (.zip)"), title: t("A zip of {name}: its databases + every uploaded PDF", { name: w.name }),
      onClick: () => run(() => exportWorkspace(w.id, true)) },
    { icon: DatabaseIcon, label: T("Export databases only (.zip)"), title: T("A small zip with just the databases — no uploaded PDFs"),
      onClick: () => run(() => exportWorkspace(w.id, false)) },
  ];
  if (w.role !== "viewer") {
    items.push({ icon: PlusIcon, label: T("Merge a backup into it…"), title: T("Add the backup's pages that are not there yet; nothing existing changes"),
      onClick: () => run(() => importWorkspace(w.id, "merge")) });
    if (w.role === "owner") items.push({ icon: ImportIcon, label: T("Restore from a backup (replace)…"), title: t("Replace {name}'s pages and chats with a backup zip", { name: w.name }), danger: true,
      onClick: () => run(() => importWorkspace(w.id, "replace")) });
  }
  return items;
}

// Duplicate… a workspace (`w`, a row of GET /workspaces/mine): the name of
// the new personal workspace, and what the copy leaves behind — the link to
// Zotero or the clone's origin, the members, and the PDFs still in Zotero,
// which the server counts first (exportApi.js copyPreview).
export function DuplicateDialog({ w, onSubmit, onClose }) {
  const [waiting, setWaiting] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    copyPreview({ ws: w.id }).then((p) => { if (live) setWaiting(p.zotero_pdfs || 0); }, () => {});
    return () => { live = false; };
  }, [w.id]);
  const left = w.zotero_of || w.zotero_detached ? t("The copy is not linked to Zotero: what changes in it stays in it.")
    : w.mirror_of || w.mirror_detached ? t("The copy is no clone: what changes in it stays on this server.")
      : !w.personal ? t("Its members are not added: the copy is yours alone.") : "";
  return (
    <NameDialog title={t("Duplicate “{name}”", { name: w.name })} label={t("Name of the copy")} initial={duplicateName(w.name)}
      hint={t("A new personal workspace with a copy of every page of “{name}”, with their notes, highlights, comments and chats. “{name}” stays as it is.", { name: w.name })}
      submitLabel={t("Duplicate")} onSubmit={onSubmit} onClose={onClose}>
      {left ? <FormNotice tone="info">{left}</FormNotice> : null}
      {waiting ? <FormNotice tone="warn">{zoteroPdfsNote(waiting)}</FormNotice> : null}
    </NameDialog>
  );
}

// Settings → Workspaces itself: the list under "Your workspaces", then the
// Zotero section. A workspace's Manage page, and a synced one's conflicts,
// show in the list's place under a "Workspaces ›" crumb; what the list
// shows (its chip, search and sort) is kept here, so it is the same after.
// A jump to the list (useSettingsNav's go) may name a kind ({kind}: the
// Zotero section's linked libraries, the conflict notices) or a workspace
// whose Manage page to open ({manage}: Account & sync's storage legend).
export function WorkspacesSettings({ value }) {
  const { workspace, me, isAdmin, switchWorkspace, refreshSession,
          exportWorkspace, exportAll, importWorkspace, duplicateWorkspace, tasks, setStatus, confirm, closeSettings } = value;
  // GET /api/workspaces/mine: {workspaces, account}, the pane's read (settingsReads.js)
  const { data, error: readError, reload } = useSettingsRead("/workspaces/mine");
  const admin = useAdminWorkspaces(isAdmin);
  const [ownError, setError] = React.useState("");
  const error = ownError || readError;
  const [actionError, setActionError] = React.useState(""); // a Join that failed
  const [manage, setManage] = React.useState(null); // workspace id
  const [creating, setCreating] = React.useState(null); // "personal" | "shared" | null
  const [createError, setCreateError] = React.useState("");
  const [duplicating, setDuplicating] = React.useState(null); // the workspace row Duplicate… is for
  const [busy, setBusy] = React.useState(false);
  const [view, setView] = React.useState({ kind: "all", query: "", sort: "name" }); // the list's chip, search and sort
  const onView = React.useCallback((patch) => setView((now) => ({ ...now, ...patch })), []);
  const accounts = useAccounts();
  const currentId = workspace?.id;
  // `value` comes only to a signed-in account that is no guest (App.jsx),
  // so the account's clones and Zotero links are always read.
  const [mirrors, refreshMirrors] = useMirrors();
  const [links, refreshLinks] = useZoteroLinks();

  const readAdmin = admin.reload;
  const refresh = React.useCallback(() => {
    reload().then(() => setError(""), (err) => setError(err.message));
    readAdmin().catch(() => {});
  }, [reload, readAdmin]);
  // A new clone or link is also a new workspace: read the lists again.
  const refreshClones = React.useCallback(() => { refreshMirrors(); refreshLinks(); refresh(); }, [refreshMirrors, refreshLinks, refresh]);
  // So is one deleted, once its job ends (App reads the session again).
  // A workspace being deleted shows its job and offers nothing else.
  const deleting = useActiveJobs(tasks, "workspace-delete", "ws");
  useJobEnd(tasks, ["workspace-delete"], refreshClones);

  const all = data?.workspaces || [];
  const sync = useSyncLinks({ mirrors, links, refresh: refreshClones, workspaces: all, currentId, switchWorkspace, closeSettings,
    confirm, setStatus, refreshSession });
  const mine = new Set(all.map((w) => w.id));
  // every clone and link, detached ones too (their mirror_of / zotero_of read "")
  const linkOf = new Map([...sync.clones, ...sync.zoteroLinks].map((m) => [m.workspace_id, m]));
  // the account's personal workspaces but its clones and links: the last one has no Delete
  const personalCount = all.filter((w) => w.personal && !linkOf.has(w.id) && !deleting.has(w.id)).length;
  const items = [
    ...all.map((w) => {
      const link = linkOf.get(w.id);
      return { id: w.id, name: w.name, kind: link ? "synced" : w.personal ? "personal" : "shared", bytes: w.used_bytes,
        current: w.id === currentId, keywords: link ? syncKeywords(link) : [workspaceMeta(w)], w, link };
    }),
    // a link whose workspace the list has not read yet (one just made)
    ...[...linkOf.values()].filter((m) => !mine.has(m.workspace_id)).map((m) => ({ id: m.workspace_id, name: sync.nameOf(m), kind: "synced",
      bytes: 0, current: m.workspace_id === currentId, keywords: syncKeywords(m), link: m })),
    // an admin's: every other shared workspace on the server
    ...(admin.shared || []).filter((w) => !mine.has(w.id)).map((w) => ({ id: w.id, name: w.name, kind: "shared", bytes: w.used_bytes,
      keywords: w.members.map((m) => m.username), w, outside: true })),
  ];
  // one kind listed: its rows need not say it
  const oneKind = new Set(items.map((item) => item.kind)).size <= 1;

  // A jump's intent (WorkspaceList hands it on once its rows are read): the
  // Manage page of the workspace it names, else the kind it asks for.
  function jumped(intent) {
    const named = intent?.manage ? items.find((item) => item.id === intent.manage && item.w) : null;
    if (named) setManage(named.id);
    else if (intent?.kind) onView({ kind: intent.kind, query: "" });
  }

  async function submitCreate(name) {
    setBusy(true);
    setCreateError("");
    try {
      const d = await apiJson(`${API}/workspaces`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
      });
      setCreating(null);
      closeSettings?.();
      switchWorkspace(d.id); // open it right away
    } catch (err) {
      setCreateError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // An admin joins a shared workspace they are not in as an owner, as the
  // Manage page's Join as owner does: it is then theirs to open.
  async function join(w) {
    setBusy(true);
    setActionError("");
    try {
      await apiJson(`${API}/workspaces/${encodeURIComponent(w.id)}/members/${encodeURIComponent(me)}`, jsonInit("PUT", { role: "owner" }));
      setStatus(t("You now own {name}.", { name: w.name }));
      refresh();
      refreshSession?.();
    } catch (err) {
      setActionError(t("Could not join {name}: {message}", { name: w.name, message: err.message }));
    } finally {
      setBusy(false);
    }
  }

  // After leaving the open workspace there is nothing to stay in: go to
  // the default one. Otherwise just refresh the lists.
  function left(id) {
    if (id === currentId) {
      closeSettings?.();
      switchWorkspace(all.find((w) => w.default && w.id !== id)?.id || all.find((w) => w.personal && w.id !== id)?.id);
      return;
    }
    refresh();
    refreshSession?.();
  }

  // A row's "more" menu: Manage… or Details…, then Data (workspaceItems),
  // none of it while the workspace is being deleted.
  const itemsOf = (w, job) => workspaceItems(w, { manages: isAdmin || w.personal || w.role === "owner", onManage: () => setManage(w.id),
    exportWorkspace, importWorkspace, closeSettings }).map((item) => (item.heading ? item : { ...item, disabled: item.disabled || !!job }));

  // A personal or shared workspace's row (a synced one's is sync.row), the
  // kit's Row, the anatomy of the synced rows and of the Zotero section's
  // too: the kind's glyph (left out, with the kind's word, while the list
  // holds one kind), the name with its tags (default; the open one; an
  // admin's outside one), your role, members and size (an empty one says
  // so) under it; Open and the "more" menu, or an outside one's Join and
  // Manage. Named by its data, not a setting: no data-setting, so a jump
  // to a section of the same name (a workspace called "Zotero") never
  // lands here. A delete under way hangs under it.
  function workspaceRow({ w, current, outside }) {
    const isPublic = w.access === "public";
    const job = deleting.get(w.id);
    const owners = outside ? w.members.filter((m) => m.role === "owner").map((m) => m.username) : [];
    const kind = outside ? [owners.length ? t("owner {names}", { names: owners.join(", ") }) : t("no owner"), tn("{n} member", "{n} members", w.members.length)]
      : w.personal ? (oneKind ? [] : [t("personal")])
      : [isPublic ? t("public · {role}", { role: ROLE_LABEL[w.role] || w.role }) : ROLE_LABEL[w.role] || w.role, tn("{n} member", "{n} members", w.members)];
    const size = w.used_bytes ? `${fmtBytes(w.used_bytes)}${w.quota_mb ? t(" of {quota_mb} MB", { quota_mb: w.quota_mb }) : ""}` : t("Empty");
    return (
      <React.Fragment key={w.id}>
        <Row className="wsRow" data-setting={null} data-ws={w.id} label={w.name}
          icon={oneKind ? null : w.personal ? UserIcon : isPublic ? GlobeIcon : UsersIcon}
          tag={<>
            {w.default ? <span className="uiTag">{t("default")}</span> : null}
            {current ? <span className="uiTag">{t("open")}</span> : null}
            {outside ? <span className="uiTag admin" title={t("You see it as a server admin; Join adds you as an owner")}>{t("not a member")}</span> : null}
          </>}
          hint={[...kind, size].join(" · ")}>
          <span className="setRowControls">
            {outside ? (
              <>
                <button className="uiBtn sm" disabled={busy || !!job} onClick={() => join(w)} title={t("Join {name} as an owner, so you can open it", { name: w.name })}>
                  {t("Join")}
                </button>
                {/* not a member: Manage alone (admin mode); no data until they join */}
                <button className="uiBtn sm" disabled={!!job} onClick={() => setManage(w.id)} title={t("Manage {name}", { name: w.name })}>
                  {t("Manage")}
                </button>
              </>
            ) : (
              <>
                {!current ? <button className="uiBtn sm" disabled={!!job} onClick={() => { closeSettings?.(); switchWorkspace(w.id); }}>{t("Open")}</button> : null}
                <ActionMenu label={T("More")} icon={MoreIcon} iconOnly items={itemsOf(w, job)} />
              </>
            )}
          </span>
        </Row>
        {job ? <div className="setSubRows wsRowJob"><TaskBlock task={job} tasks={tasks} /></div> : null}
      </React.Fragment>
    );
  }
  // a synced row's menu leads with its workspace's rows, once that is read
  const renderRow = (item) => (item.link ? sync.row(item.link, item.w ? itemsOf(item.w, deleting.get(item.id)) : []) : workspaceRow(item));

  // the copy runs as a job: its progress, and Open once it is done, show in the pill
  const duplicateDialog = duplicating ? (
    <DuplicateDialog w={duplicating} onClose={() => setDuplicating(null)}
      onSubmit={(name) => { setDuplicating(null); closeSettings?.(); duplicateWorkspace(duplicating.id, name); }} />
  ) : null;

  if (manage) {
    const managed = all.find((w) => w.id === manage); // its row, which the Duplicate dialog reads (a member's alone)
    // (a clone or a link is not among personalCount's: deleting it leaves them all)
    return (
      <>
        <ManageWorkspaceDialog inline
          wsId={manage} me={me} admin={isAdmin} accounts={accounts} tasks={tasks} confirm={confirm} setStatus={setStatus}
          canOpen={manage !== currentId && mine.has(manage)} personalCount={personalCount + (linkOf.has(manage) ? 1 : 0)}
          onOpen={() => { closeSettings?.(); switchWorkspace(manage); }}
          onClose={() => { setManage(null); refresh(); refreshSession?.(); }}
          onLeft={left}
          onDuplicate={duplicateWorkspace && managed ? () => setDuplicating(managed) : null}
        />
        {duplicateDialog}
      </>
    );
  }
  if (sync.conflicts) return sync.conflicts;

  const listLabel = t("Your workspaces");
  const newItems = [
    { icon: UserIcon, label: T("New personal workspace…"), title: T("A separate library of your own — work, life, play"),
      onClick: () => { setCreateError(""); setCreating("personal"); } },
    ...(isAdmin ? [{ icon: UsersIcon, label: T("New shared workspace…"), title: T("A workspace for a team, owned by whom you pick"),
      onClick: () => setCreating("shared") }] : []),
    { icon: CloudDownloadIcon, label: T("Clone a remote workspace…"), title: T("A workspace that follows one on another Gamma server, and opens offline"),
      disabled: sync.loading || sync.busy, onClick: () => sync.create("clone") },
  ];
  return (
    <>
      <PaneHead icon={FoldersIcon} title={t("Workspaces")} help="workspaces">{t("Your libraries: open, share, export and sync them")}</PaneHead>
      {/* while the list is read, its section's card holds the loading line,
          as a row, where the list will stand */}
      {!data && !error ? <Section title={t("Your workspaces")}><Empty icon={FoldersIcon} loading>{t("Loading…")}</Empty></Section> : null}
      {error ? (
        <FormNotice>
          {t("Workspaces unavailable — {error}", { error })}{" "}
          <button className="uiBtn sm" onClick={refresh}>{t("Try again")}</button>
        </FormNotice>
      ) : null}
      {data ? (
        <>
          <Section title={t("Your workspaces")} plain={!sync.loading} action={(
            <span className="setHeadAction">
              <ActionMenu
                label={T("Export all")} icon={ExportIcon} disabled={!all.some((w) => w.personal)}
                items={[
                  { icon: ExportIcon, label: T("Everything (.zip)"), title: T("One zip holding an export of each personal workspace, PDFs included"),
                    onClick: () => { closeSettings?.(); exportAll(true); } },
                  { icon: DatabaseIcon, label: T("Databases only (.zip)"), title: T("One zip holding a database-only export of each personal workspace"),
                    onClick: () => { closeSettings?.(); exportAll(false); } },
                ]}
              />
              <ActionMenu label={T("New")} icon={PlusIcon} disabled={busy} items={newItems} />
            </span>
          )}>
            {sync.loading ? <Empty icon={FoldersIcon} loading>{t("Loading…")}</Empty>
              : <WorkspaceList label={listLabel} items={items} renderRow={renderRow} view={view} onView={onView} onIntent={jumped} />}
            {actionError ? <FormNotice>{actionError}</FormNotice> : null}
            {admin.error ? (
              <FormNotice>
                {t("The server's shared workspaces could not be read — {error}", { error: admin.error })}{" "}
                <button className="uiBtn sm" onClick={() => readAdmin().catch(() => {})}>{t("Try again")}</button>
              </FormNotice>
            ) : null}
            <OrphanDirs orphans={admin.orphans} />
          </Section>
          <ZoteroSection sync={sync} listLabel={listLabel} setStatus={setStatus} confirm={confirm} />
        </>
      ) : null}

      {sync.dialogs}
      {creating === "personal" ? (
        <NameDialog title={t("New personal workspace")} label={t("Name")}
          hint={t("A separate library of your own — work, life, play")}
          submitLabel={t("Create and open")} busy={busy} error={createError} onSubmit={submitCreate} onClose={() => setCreating(null)} />
      ) : null}
      {creating === "shared" ? (
        <NewWorkspaceDialog me={me} accounts={accounts} setStatus={setStatus}
          onCreated={() => { setCreating(null); refresh(); refreshSession?.(); }}
          onClose={() => setCreating(null)} />
      ) : null}
      {duplicateDialog}
    </>
  );
}
