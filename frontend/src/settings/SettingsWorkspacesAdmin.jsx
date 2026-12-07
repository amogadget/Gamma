// Settings → Workspaces, an admin's part (docs/dev/workspaces.md): every
// shared workspace on the server (GET /api/admin/workspaces), which the
// pane's one list shows beside the admin's own, those they are not a member
// of tagged so and offering Join (as an owner); New shared workspace… (for
// any owner, private or public, with an optional quota) on the list's New
// menu; and the directories under workspaces/ that no workspace names, a
// note under the list. Manage opens the workspace's page in admin mode
// (access, quota, ownership, kind conversion, join; SettingsWorkspace.jsx
// ManageWorkspaceDialog). Personal workspaces belong to an account, so they
// sit under its row in Settings → Users (SettingsUsers.jsx).
import React from "react";
import { API, apiJson } from "../shared/lib/utils";
import { MenuSelect } from "../shared/ui/Menus";
import { FormNotice } from "./SettingsKit";
import { SubDialog, Field, DialogButtons } from "./DialogKit";
import { AccountPicker } from "./AccountPicker";
import { UnitInput } from "./SettingsPaneKit";
import { useSettingsRead } from "./settingsReads.js";
import { GlobeIcon, UsersIcon } from "../shared/ui/Icons";
import { MorphText } from "../shared/ui/MotionWidgets";
import { t } from "../shared/i18n/i18n.js";
import { composing } from "../shared/lib/hotkeys.js";

// Who may open a shared workspace, and the role everyone gets in a public
// one: what an admin decides (here and in the Manage page's AccessRows).
export const ACCESS_OPTIONS = [["private", t("Private"), UsersIcon], ["public", t("Public"), GlobeIcon]];
export const PUBLIC_ROLE_OPTIONS = [["viewer", t("Everyone can view")], ["editor", t("Everyone can edit")]];

// The server's shared workspaces as an admin sees them, the pane's read
// (settingsReads.js PANE_READS.workspaces): {shared (null while loading),
// orphans, error, reload}. For anyone else nothing is read.
export function useAdminWorkspaces(admin) {
  const { data, error, reload } = useSettingsRead(admin ? "/admin/workspaces" : null);
  return { shared: data ? (data.workspaces || []).filter((w) => !w.personal) : null, orphans: data?.orphans || [], error, reload };
}

// The directories a workspace left behind (or another tool made) under
// workspaces/, which no workspace names: a note for the admin to look.
export function OrphanDirs({ orphans }) {
  if (!orphans.length) return null;
  return (
    <FormNotice tone="info">
      {t("Directories under workspaces/ that no workspace names (inspect or delete by hand):")} {orphans.join(", ")}
    </FormNotice>
  );
}

// New shared workspace: a name, an owner picked from the directory (you, by
// default), private or public with its public role, and an optional quota.
export function NewWorkspaceDialog({ me, accounts, setStatus, onCreated, onClose }) {
  const [form, setForm] = React.useState({ name: "", owner: me, access: "private", public_role: "viewer", quota_mb: "" });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  async function submit() {
    const name = form.name.trim();
    if (!name) { setError(t("Give the workspace a name.")); return; }
    if (!form.owner) { setError(t("Pick an owner.")); return; }
    const quota = form.quota_mb.trim() === "" ? 0 : Number.parseInt(form.quota_mb, 10);
    if (!Number.isFinite(quota) || quota < 0) { setError(t("The quota must be a whole number of MB, or blank.")); return; }
    setBusy(true);
    setError("");
    try {
      const d = await apiJson(`${API}/workspaces`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, kind: "shared", owner: form.owner, access: form.access, public_role: form.public_role, quota_mb: quota }),
      });
      setStatus(t("Created {name} for {owner}{everyone}.", { name: d.name, owner: form.owner, everyone: d.access === "public" ? t(", open to everyone") : "" }));
      onCreated(d);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SubDialog title={t("New shared workspace")} onClose={onClose} draft={form}>
      <div className="settingsForm">
        <Field label={t("Name")} hint={t("A lab, a course, a reading room")}>
          <input
            className="aiKeyInput" type="text" autoFocus value={form.name}
            onChange={(e) => set({ name: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter" && !composing(e)) submit(); }}
          />
        </Field>
        <Field label={t("Owner")} hint={t("Who manages it — you unless you pick someone")}>
          <AccountPicker accounts={accounts} value={form.owner} onChange={(owner) => set({ owner })} compact />
        </Field>
        <Field label={t("Access")} hint={form.access === "public" ? t("Every account on this server can open it") : t("Members only, by invitation")}>
          <MenuSelect value={form.access} label={t("Access")} options={ACCESS_OPTIONS} block onChange={(access) => set({ access })} />
        </Field>
        {form.access === "public" ? (
          <Field label={t("Public role")}>
            <MenuSelect value={form.public_role} label={t("Public role")} options={PUBLIC_ROLE_OPTIONS} block onChange={(public_role) => set({ public_role })} />
          </Field>
        ) : null}
        <Field label={t("Workspace quota")} hint={t("Total uploads · blank = unlimited")}>
          <UnitInput unit="MB" min={0} placeholder={t("unlimited")} value={form.quota_mb} onChange={(quota_mb) => set({ quota_mb })} />
        </Field>
        {error ? <FormNotice>{error}</FormNotice> : null}
        <DialogButtons footnote={form.name.trim() && form.owner ? null : t("Give it a name and an owner to continue.")}>
          <button className="uiBtn" onClick={onClose}>{t("Cancel")}</button>
          <button className="uiBtn primary" disabled={busy || !form.name.trim() || !form.owner} onClick={submit}>
            <MorphText>{busy ? t("Creating…") : t("Create")}</MorphText>
          </button>
        </DialogButtons>
      </div>
    </SubDialog>
  );
}
