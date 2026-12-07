// Settings → AI → Integrations (docs/dev/settings.md "AI", docs/dev/mcp.md):
// the account's assistant connections, whichever workspace is open.
// **Connect an assistant**: a tile per assistant, its logo on it, then its
// numbered steps, what is optional or for later folded under them
// (`Fold`). **Connected apps**: every connection as a card (ConnectionRow)
// under its group's caption once there is more than one group — assistants
// signed in through the browser, access tokens, the desktop app's
// computers (settings/connections.js) — each with one status line, what it
// may do as chips, and its actions: Choose workspaces (a dialog), Changes
// (a Timeline unfolded under it) and Disconnect; New token… on its rule, a
// dialog that asks the name, the scope and the workspaces, Create last,
// then shows the token once. The setup leads the pane, open; the connected
// apps follow, folded to a digest of who is connected (ConnectionsDigest)
// until their title or Show all unfolds them.
import React from "react";
import { guideEvents } from "../guide/events.js";
import { API, apiJson, jsonInit } from "../shared/lib/utils";
import { Empty, FormNotice, Row, Section, Segmented, Toggle } from "./SettingsKit";
import { CopyField, DialogButtons, Field, Step, SubDialog } from "./DialogKit";
import { GlyphChoices, PaneHead } from "./SettingsPaneKit";
import { Chevron, Collapse, MorphText } from "../shared/ui/MotionWidgets";
import { GammaNavContext } from "../shared/ui/Widgets";
import { useJumpTo, useSettingsNav } from "./settingsNav.js";
import { ChevronRightIcon, EyeIcon, FolderIcon, FoldersIcon, HistoryIcon, KeyIcon, LinkIcon, MessageSquareIcon, MonitorIcon, PenIcon, PlusIcon,
  RefreshIcon, TrashIcon, UnlinkIcon } from "../shared/ui/Icons";
import { ProviderLogo } from "../ai/ProviderLogo.jsx";
import { openChange } from "../chat/AgentChanges.jsx";
import { refusalCopy, revertRefusal } from "../chat/aiRevert.js";
import { CHANGE_STATES } from "../chat/noteReview.js";
import { useReadingPages } from "../editor/pageReading.js";
import { codexSetupCommand, claudeConnectCommand, claudePluginInstallCommands, dshSetupCommand,
  claudeRemoveCommands, codexRemoveCommands, dshRemoveCommand } from "./assistantSetup";
import { WorkspacePicker } from "./WorkspacePicker";
import { accessBody, accessOf, edits as editsIn } from "./workspaceAccess.js";
import { useSettingsRead } from "./settingsReads.js";
import { connectionAccess, connectionKind, connectionMark, connectionName, connectionStatus, connectionsDigest, groupConnections } from "./connections.js";
import { Timeline, TimelineDetail, TimelineDot, TimelineLegend, TimelineLine, TimelinePanel } from "./Timeline.jsx";
import { byDay, lineTime, stampDate } from "./timelineGroups.js";
import { fmtDate, T, t, tn } from "../shared/i18n/i18n.js";
import "./integrations.css";

// The assistants Connect an assistant has steps for, each a tile with its
// maker's logo (ai/providerMarks.js) and how it connects.
const ASSISTANT_TILES = [
  { value: "claude", label: T("Claude Code"), hint: T("A command, then sign-in from /mcp"), mark: "anthropic" },
  { value: "codex", label: T("Codex"), hint: T("One command installs it and signs in"), mark: "openai" },
  { value: "dsh", label: T("DeepSeek Harness"), hint: T("One command signs in with a code"), mark: "deepseek" },
  { value: "other", label: T("Other"), hint: T("Any MCP client, by its URL"), mark: "" },
].map(({ mark, ...tile }) => ({ ...tile, glyph: <ProviderLogo service={mark} size={20} /> }));
const PLATFORMS = [["windows", T("Windows PowerShell")], ["unix", T("macOS / Linux")]];

// What a step holds for some (the optional plugin, a changed address, the
// removal, the server's reason): folded under a quiet button whose Chevron
// turns as it opens, the disclosure other panes use.
function Fold({ label, children }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  return (
    <div className="intgFold">
      <button type="button" className="uiBtn sm ghost intgFoldToggle" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}>
        <Chevron open={open} dir="right" /><span>{label}</span>
      </button>
      <Collapse open={open} id={id}>
        <div className="integrationDetails">{children}</div>
      </Collapse>
    </div>
  );
}

// A card's icon: the logo of the assistant its name says, else its group's.
const MARK_ICONS = {
  anthropic: ({ size }) => <ProviderLogo service="anthropic" size={size} />,
  openai: ({ size }) => <ProviderLogo service="openai" size={size} />,
  deepseek: ({ size }) => <ProviderLogo service="deepseek" size={size} />,
};
const KIND_ICONS = { assistant: LinkIcon, token: KeyIcon, computer: MonitorIcon };
const GROUP_WORDS = { assistant: T("Assistants"), token: T("Access tokens"), computer: T("Computers") };
// A chip's glyph by what the connection may do there, the workspace
// checklist's (WorkspacePicker LEVELS), and its word, the chip's tooltip.
const LEVELS = {
  view: [EyeIcon, T("View")], comment: [MessageSquareIcon, T("Comment")], edit: [PenIcon, T("Edit")],
  write: [PenIcon, T("Read and write")], shows: [FolderIcon, T("Shows its synced folders")],
};

function AccessChip({ chip }) {
  const [Glyph, word] = LEVELS[chip.level] || LEVELS.view;
  return (
    <span className="intgChip" data-level={chip.level} title={`${chip.name}: ${t(word)}`}>
      <Glyph size={14} aria-hidden="true" />
      <span className="intgChipName">{chip.name}</span>
    </span>
  );
}

// What the folded Connected apps card says (connections.js
// connectionsDigest): how many of each group, an amber tag for those
// expired, and Show all, which unfolds the list (`onShow`, `controls` the
// list's id); under it every app once as a chip, its logo (or its
// group's glyph) before its name, "×2" where two share it.
function ConnectionsDigest({ items, onShow, controls }) {
  const digest = connectionsDigest(items);
  return <>
    <Row icon={LinkIcon} label={digest.groups} tag={digest.expired ? <span className="uiTag warn">{digest.expired}</span> : null}>
      <button type="button" className="uiBtn sm ghost intgShowAll" aria-expanded={false} aria-controls={controls} onClick={onShow}>
        <span>{t("Show all")}</span><Chevron open={false} dir="right" />
      </button>
    </Row>
    <div className="setSubRows intgMore">
      <span className="intgChips" role="list" aria-label={t("Connected apps")}>
        {digest.apps.map((app) => {
          const Glyph = MARK_ICONS[app.mark] || KIND_ICONS[app.kind];
          return (
            <span key={app.key} role="listitem" className="intgChip intgApp" title={t(GROUP_WORDS[app.kind])}>
              <Glyph size={14} aria-hidden="true" />
              <span className="intgChipName">{app.name}</span>
              {app.n > 1 ? <span className="intgAppCount">{t("×{n}", { n: app.n })}</span> : null}
            </span>
          );
        })}
      </span>
    </div>
  </>;
}

// One connection: its logo and name, one status line (how it signed in,
// connected, expires; an amber tag once expired), then what it may do as
// chips, one per workspace with its level's glyph, and its flags (asks
// first, changes without asking, may delete notes). The chips' group is
// named by the same in one sentence. `open` whether its changes are
// unfolded under it; `workspaceId` and `closeSettings` for their Open.
function ConnectionRow({ item, names, busy, open, workspaceId, closeSettings, onEdit, onChanges, onRevoke }) {
  const kind = connectionKind(item);
  const name = connectionName(item);
  const status = connectionStatus(item);
  const access = connectionAccess(item, names);
  const Icon = MARK_ICONS[connectionMark(name)] || KIND_ICONS[kind];
  return (
    <>
      <Row icon={Icon} label={name}
        hint={<>{status.text}{status.expired ? <span className="uiTag warn">{status.expired}</span> : null}</>}>
        <span className="setRowControls">
          {kind !== "computer" && item.scope !== "write" ? (
            <button type="button" className="uiBtn sm iconSq" disabled={busy} aria-label={t("Choose workspaces")}
              title={t("Choose what {name} may read and edit", { name })} onClick={() => onEdit(item)}>
              <FoldersIcon size={16} />
            </button>
          ) : null}
          {access.edits ? (
            <button type="button" className={`uiBtn sm iconSq${open ? " on" : ""}`} disabled={busy} aria-label={t("Changes")}
              aria-expanded={open} title={t("What {name} changed, to undo", { name })} onClick={() => onChanges(item)}>
              <HistoryIcon size={16} />
            </button>
          ) : null}
          <button type="button" className="uiBtn sm iconSq danger" disabled={busy} aria-label={t("Disconnect")}
            title={kind === "computer" ? t("Disconnect {name}: this server stops showing it", { name })
              : t("Disconnect {name}: the assistant loses access", { name })} onClick={() => onRevoke(item)}>
            <UnlinkIcon size={16} />
          </button>
        </span>
      </Row>
      <div className="setSubRows intgMore">
        {access.chips.length ? (
          <span className="intgChips" role="group" aria-label={access.summary}>
            {access.chips.map((chip) => <AccessChip key={chip.key} chip={chip} />)}
            {access.flags.map((flag) => <span key={flag.key} className={`uiTag${flag.tone ? ` ${flag.tone}` : ""}`}>{flag.text}</span>)}
          </span>
        ) : <span className="settingDesc">{access.summary}</span>}
        {open ? <ConnectionChanges item={item} name={name} workspaceId={workspaceId} closeSettings={closeSettings} /> : null}
      </div>
    </>
  );
}

// A change's dot, by its journal state, and the words for it (the dot's
// tooltip, the legend's, the detail's): a suggestion waits for the person
// (made while the account reviews the AI's edits), an applied change stands
// as written (made in Editing, or accepted), an undone one was undone or
// rejected.
const CHANGE_DOTS = {
  [CHANGE_STATES.OPEN]: ["accent", T("Suggestion")],
  [CHANGE_STATES.KEPT]: ["ok", T("Applied")],
  [CHANGE_STATES.UNDONE]: ["muted", T("Undone")],
};
const changeDot = (change) => CHANGE_DOTS[change.state] || CHANGE_DOTS[CHANGE_STATES.KEPT];
const changeAt = (change) => change.at;

// A change's detail: what it did, when (the full date), where and how it
// stands, with Open where it can be shown (`onOpen`), Accept while it is a
// suggestion and Undo until it is undone, which rejects a suggestion;
// `failed` the last action's refusal on it, with the button that undoes
// anyway where someone's work since stopped it; `why` the reason Accept
// and Undo are off (its page is set to Reading). `doing` {id, action}: the
// action running (every button waits for it).
function ChangeDetail({ change, doing, failed, why, onOpen, onAccept, onUndo }) {
  const [tone, words] = changeDot(change);
  const running = (action) => doing?.id === change.id && doing.action === action;
  return (
    <TimelinePanel title={change.summary} hint={fmtDate(stampDate(change.at), { dateStyle: "full", timeStyle: "short" })}
      facts={[change.page_title && [t("Page"), change.page_title], change.workspace && [t("Workspace"), change.workspace],
        [t("State"), <span key="state" className="intgFactDot"><TimelineDot tone={tone} />{t(words)}</span>]]}
      actions={change.state === CHANGE_STATES.UNDONE ? null : <>
        {onOpen ? (
          <button type="button" className="uiBtn sm" disabled={!!doing} title={t("Show the change where it was made")}
            onClick={() => onOpen(change)}>{t("Open")}</button>
        ) : null}
        {change.state === CHANGE_STATES.OPEN ? (
          <button type="button" className="uiBtn sm" disabled={!!doing || !!why} title={why || t("Accept this suggestion")}
            onClick={() => onAccept(change)}>
            <MorphText>{running("accept") ? t("Accepting…") : t("Accept")}</MorphText>
          </button>
        ) : null}
        <button type="button" className="uiBtn sm" disabled={!!doing || !!why} title={why || undefined} onClick={() => onUndo(change)}>
          <MorphText>{running("undo") ? t("Undoing…") : t("Undo")}</MorphText>
        </button>
      </>}>
      {failed ? <FormNotice>{failed.text}{failed.force ? <>{" "}
        <button type="button" className="uiBtn sm" disabled={!!doing || !!why} title={why || undefined}
          onClick={() => onUndo(change, true)}>{failed.force}</button>
      </> : null}</FormNotice> : null}
    </TimelinePanel>
  );
}

// What a connection changed in the notes through MCP (gamma/agent_changes.py),
// newest first, as a timeline under day heads, a dot per change by its
// journal state, the newest selected: its detail beside the list (or under
// its line on a narrow pane) says where, when and how it stands. A
// suggestion (made while the account reviews the AI's edits) has Accept,
// as its ✓ where it is drawn gives it. Each not undone has Undo: the chat's
// revert (gamma/ai_revert.py), as the person, which rejects a suggestion.
// Someone's work since stops it, worded as the chat's row words it
// (chat/aiRevert.js refusalCopy), with the button that undoes anyway. Both
// act in the change's own workspace, which need not be the one open
// (Accept's ?ws=, Undo's workspace_id). One of the open workspace has Open,
// which closes Settings and opens where it landed with its diff shown
// there, as its row in a reply does (chat/AgentChanges.jsx openChange),
// from the journal's record of it (GET /api/ai/changes/<id>). One on a page
// of the open workspace the account set to Reading (editor/pageReading.js)
// has Accept and Undo disabled, saying why.
function ConnectionChanges({ item, name, workspaceId, closeSettings }) {
  const url = `${API}/integrations/tokens/${item.id}/changes`;
  const nav = React.useContext(GammaNavContext);
  const readingPages = useReadingPages();
  const [changes, setChanges] = React.useState(null);
  const [failed, setFailed] = React.useState(null);  // {id, text, force?}: the last action's failure; id "" for the list's
  const [doing, setDoing] = React.useState(null);  // {id, action}: "accept", "undo" or "open"
  // The selected change's id; undefined: the newest, null: none (a narrow
  // pane's line picked again folds its detail).
  const [selected, setSelected] = React.useState(undefined);
  const load = React.useCallback(() => apiJson(url).then((d) => setChanges(d.changes || []))
    .catch((err) => setFailed({ id: "", text: err?.message || String(err) })), [url]);
  React.useEffect(() => { load(); }, [load]);
  const act = async (change, action, run, failure) => {
    setDoing({ id: change.id, action }); setFailed(null);
    try {
      await run();
      await load();
    } catch (err) { setFailed({ id: change.id, ...failure(err) }); } finally { setDoing(null); }
  };
  const undo = (change, force = false) => act(change, "undo",
    () => apiJson(`${url}/${change.id}/undo`, jsonInit("POST", { workspace_id: change.workspace_id, force })),
    (err) => refusalCopy(revertRefusal(err), false));
  const accept = (change) => act(change, "accept",
    () => apiJson(`${API}/ai/changes/${encodeURIComponent(change.id)}?ws=${encodeURIComponent(change.workspace_id)}`,
      jsonInit("POST", { decision: "keep" })),
    (err) => ({ text: err?.message || String(err) }));
  const canOpen = (change) => !!nav && !!closeSettings && change.workspace_id === workspaceId;
  const open = async (change) => {
    setDoing({ id: change.id, action: "open" }); setFailed(null);
    try {
      const found = (await apiJson(`${API}/ai/changes/${encodeURIComponent(change.id)}`)).change;
      closeSettings();
      openChange(nav, { ...found, change_id: found.id });
    } catch (err) { setFailed({ id: change.id, text: err?.message || String(err) }); setDoing(null); }
  };
  if (!changes) return failed ? <FormNotice>{failed.text}</FormNotice> : <Empty icon={HistoryIcon} loading>{t("Loading…")}</Empty>;
  if (!changes.length) return <Empty icon={HistoryIcon}>{t("It has changed nothing yet.")}</Empty>;
  const chosenId = selected === undefined ? changes[0].id : selected;
  const chosen = changes.find((change) => change.id === chosenId) || null;
  const why = chosen && chosen.workspace_id === workspaceId && readingPages.has(chosen.page_id) ? t("This page is set to Reading") : null;
  const detail = chosen ? <ChangeDetail change={chosen} doing={doing} failed={failed?.id === chosen.id ? failed : null} why={why}
    onOpen={canOpen(chosen) ? open : null} onAccept={accept} onUndo={undo} /> : null;
  return (
    <TimelineDetail label={t("Selected change")} detailKey={chosenId} detail={detail} empty={t("Pick a change to see it.")}>
      <Timeline label={t("What {name} changed", { name })} items={changes} keyOf={(change) => change.id} scope={item.id}
        groupOf={byDay(changeAt)} selected={chosenId} onSelect={setSelected} maxHeight={320}
        dot={(change) => { const [tone, words] = changeDot(change); return { tone, title: t(words) }; }}
        renderLine={(change) => (
          <TimelineLine time={lineTime(change.at)} title={change.summary}
            hint={[change.page_title, change.workspace].filter(Boolean).join(" · ")}
            marks={change.tool === "delete_block" ? <TrashIcon size={14} aria-hidden="true" /> : null} />
        )}
        foot={<TimelineLegend items={Object.values(CHANGE_DOTS).map(([tone, words]) => [tone, t(words)])} />}
        count={{ shown: changes.length, total: changes.length, label: tn("{n} change", "{n} changes", changes.length) }} />
    </TimelineDetail>
  );
}

// Choose workspaces: what a connection may read and, at which level, do
// there (WorkspacePicker with its roles), and once it edits somewhere
// whether it asks first and whether it may delete notes; Save sends them
// (PATCH), off for deleting once no workspace is Edit.
function AccessDialog({ item, name, spaces, onClose, onSaved }) {
  const [editing, setEditing] = React.useState(() => ({ access: accessOf(item, spaces), asks: item.asks !== false, deletes: !!item.deletes }));
  const [saving, setSaving] = React.useState(false);
  const [failed, setFailed] = React.useState("");
  const chosen = editing.access.all || editing.access.ids.length > 0;
  const edits = editsIn(editing.access);
  const save = async () => {
    setSaving(true); setFailed("");
    try {
      await apiJson(`${API}/integrations/tokens/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...accessBody(editing.access), asks: editing.asks, deletes: edits && editing.deletes }) });
      onClose();
      onSaved();
    } catch (err) {
      setFailed(err.message || String(err));
      setSaving(false);
    }
  };
  return (
    <SubDialog title={t("What {name} may read", { name })} onClose={onClose} draft={editing}>
      <div className="settingsForm">
        <WorkspacePicker workspaces={spaces} value={editing.access} disabled={saving} roles
          label={t("Workspaces {name} may read", { name })} onChange={(access) => setEditing({ ...editing, access })} />
        {edits ? <Toggle label={t("Ask me before each change it makes")} checked={editing.asks} disabled={saving}
          hint={t("It shows Gamma's question in its own window")}
          title={t("The assistant shows Gamma's question in its own window. One that cannot show it changes nothing while this is on.")}
          onChange={(asks) => setEditing({ ...editing, asks })} /> : null}
        {edits ? <Toggle label={t("May delete notes")} checked={editing.deletes} disabled={saving}
          hint={t("Where it edits; each deletion can be undone")}
          title={t("Where it edits. Each deletion can be undone, by the assistant or under its changes here.")}
          onChange={(deletes) => setEditing({ ...editing, deletes })} /> : null}
        {failed ? <FormNotice>{failed}</FormNotice> : null}
        <DialogButtons footnote={chosen ? null : t("Choose a workspace to continue.")}>
          <button type="button" className="uiBtn" disabled={saving} onClick={onClose}>{t("Cancel")}</button>
          <button type="button" className="uiBtn primary" disabled={saving || !chosen} onClick={save}>
            <MorphText>{saving ? t("Saving…") : t("Save")}</MorphText>
          </button>
        </DialogButtons>
      </div>
    </SubDialog>
  );
}

// New token…: its name, its scope (read for assistants and scripts, at
// the levels its checklist gives each workspace; read and write for an
// offline copy of the open workspace on another Gamma, docs/dev/mirror.md),
// a read token's workspaces, then Create; the token is shown once, with
// Done, in the same dialog.
function NewTokenDialog({ spaces, workspaceId, onClose, onCreated }) {
  const [name, setName] = React.useState("");
  const [scope, setScope] = React.useState("read");
  // What it may read: the open workspace to start.
  const [access, setAccess] = React.useState({ all: false, ids: workspaceId ? [workspaceId] : [] });
  const [secret, setSecret] = React.useState(null);
  const [creating, setCreating] = React.useState(false);
  const [failed, setFailed] = React.useState("");
  const missing = !name.trim() ? t("Name the token to continue.")
    : scope !== "write" && !access.all && !access.ids.length ? t("Choose a workspace to continue.") : null;
  const create = async () => {
    setCreating(true); setFailed("");
    try {
      setSecret(await apiJson(`${API}/integrations/tokens`,
        jsonInit("POST", { name: name.trim(), scope, ...(scope !== "write" ? accessBody(access) : {}) })));
      onCreated();
    } catch (err) {
      setFailed(err.message || String(err));
    } finally {
      setCreating(false);
    }
  };
  return (
    <SubDialog title={t("New token")} onClose={onClose} draft={secret ? undefined : { name, scope, access }}>
      {secret ? (
        <div className="settingsForm">
          <FormNotice tone="warn">{t("Copy this token now. Gamma will not show it again. Keep it private.")}</FormNotice>
          <CopyField label={t("New integration token")} value={secret.token} action={t("Copy token")} />
          <DialogButtons>
            <button type="button" className="uiBtn primary" onClick={onClose}>{t("Done")}</button>
          </DialogButtons>
        </div>
      ) : (
        <div className="settingsForm">
          <Field label={t("Name")} hint={t("Expires after 90 days")}>
            <input className="aiKeyInput" aria-label={t("Name")} value={name} maxLength={80} autoFocus
              placeholder={t("What it is for")} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field group label={t("Scope")} hint={scope === "write" ? t("For an offline copy of the open workspace on another Gamma")
            : t("For assistants and scripts: what each workspace below allows")}>
            <Segmented value={scope} onChange={setScope} options={[
              ["read", T("Read"), null, T("Assistants and scripts, which comment where you mark Comment and edit notes where you mark Edit")],
              ["write", T("Read and write"), null, T("What an offline copy of this workspace on another Gamma signs in with (there: Settings → Workspaces → New → Clone a remote workspace…). Assistants only need read.")],
            ]} />
          </Field>
          {scope !== "write" ? (
            <Field group label={t("Workspaces")} hint={t("Where it may read, comment or edit; the HTTP API works in the first")}>
              <WorkspacePicker workspaces={spaces} value={access} onChange={setAccess} disabled={creating}
                label={t("Workspaces the token may read")} roles />
            </Field>
          ) : null}
          {failed ? <FormNotice>{failed}</FormNotice> : null}
          <DialogButtons footnote={missing}>
            <button type="button" className="uiBtn" disabled={creating} onClick={onClose}>{t("Cancel")}</button>
            <button type="button" className="uiBtn primary" disabled={!!missing || creating} onClick={create}>
              <MorphText>{creating ? t("Creating…") : t("Create token")}</MorphText>
            </button>
          </DialogButtons>
        </div>
      )}
    </SubDialog>
  );
}

// `closeSettings`: closes the dialog, for a change's Open (none: no Open).
export function IntegrationSettings({ workspaceId, setStatus, closeSettings }) {
  // The connections, through the dialog's reads (settingsReads.js
  // PANE_READS): a second visit shows the last answer at once and reads it
  // again in place.
  const tokens = useSettingsRead("/integrations/tokens");
  const data = tokens.data;
  const [assistant, setAssistant] = React.useState("claude");
  const [platform, setPlatform] = React.useState(() => /Windows/i.test(navigator.userAgent) ? "windows" : "unix");
  const [editing, setEditing] = React.useState(null);  // the connection whose workspaces' dialog is open
  const [watching, setWatching] = React.useState("");  // the connection whose changes are unfolded
  const [making, setMaking] = React.useState(false);  // New token…'s dialog open
  const [revoking, setRevoking] = React.useState(false);
  // The last disconnect's failure, shown under the list; a success is the status pill's.
  const [failed, setFailed] = React.useState("");
  const loadError = tokens.error;
  // The connections the last read listed: one more since, after the user
  // ran an assistant's setup and allowed it, is the setup guide's step,
  // and unfolds the connected apps, where it now shows.
  const known = React.useRef(null);
  const [appsOpen, setAppsOpen] = React.useState(false);
  React.useEffect(() => {
    if (!data) return;
    const ids = new Set((data.tokens || []).map((item) => item.id));
    if (known.current && [...ids].some((id) => !known.current.has(id))) {
      guideEvents.emit("mcp.connected");
      setAppsOpen(true);
    }
    known.current = ids;
  }, [data]);
  // Read again in place; a read sent before a revocation's set() never
  // lands, so it cannot restore the row. A failure is the entry's error.
  const { reload } = tokens;
  const refresh = React.useCallback(() => reload().catch(() => {}), [reload]);
  React.useEffect(() => {
    const load = () => refresh();
    window.addEventListener("focus", load);
    const visible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh]);
  const revoke = async (item) => {
    const name = connectionName(item);
    setRevoking(true); setFailed("");
    try {
      await apiJson(`${API}/integrations/tokens/${item.id}`, { method: "DELETE" });
      if (watching === item.id) setWatching("");
      if (editing?.id === item.id) setEditing(null);
      // DELETE succeeded even if reloading the remaining connections fails.
      tokens.set((value) => value ? { ...value, tokens: value.tokens.filter((row) => row.id !== item.id) } : value);
      setStatus?.(t("Access revoked for the selected “{connectionName}” connection.", { connectionName: name }));
      await refresh();
    } catch (err) {
      setFailed(err.message || String(err));
    } finally {
      setRevoking(false);
    }
  };
  const spaces = data?.workspaces || [];
  const names = new Map(spaces.map((w) => [w.id, w.name]));
  const groups = groupConnections(data?.tokens);
  // The connected apps fold to their digest until asked for: their title
  // or Show all, a search result or a jump to them, the assistants guide
  // pointing at them (its anchor marked data-guide-active,
  // guide/GuideOverlay.jsx), or a connection made while the pane is open
  // (a token made here, an assistant's setup followed: above), which then
  // shows in the list. With nothing connected there is nothing to fold.
  useJumpTo([t("Connected apps")], () => setAppsOpen(true));
  const appsActions = React.useRef(null);
  React.useEffect(() => {
    const anchor = appsActions.current?.closest("[data-guide]");
    if (!anchor) return undefined;
    const look = () => { if (anchor.hasAttribute("data-guide-active")) setAppsOpen(true); };
    look();
    const watch = new MutationObserver(look);
    watch.observe(anchor, { attributes: true, attributeFilter: ["data-guide-active"] });
    return () => watch.disconnect();
  }, []);
  const listId = React.useId();
  const nav = useSettingsNav();
  const platformPick = <div role="group" aria-label={t("Terminal platform")}>
    <Segmented value={platform} onChange={setPlatform} options={PLATFORMS} />
  </div>;
  // Claude Code, Codex and other assistants sign in through the browser,
  // which needs a confirmed address; DeepSeek Harness's setup command signs
  // in for it, which needs none.
  const noSignIn = data && !data.oauth_available ? <div className="integrationDetails">
    <p>{t("Browser sign-in is not available for this Gamma address yet.")}</p>
    <p>{t("An administrator can enable it by confirming the public server URL in Settings → Server. DeepSeek Harness and tokens work without it.")}</p>
    {nav?.has("server") ? (
      <button type="button" className="uiBtn sm" onClick={() => nav.go("server", t("Public server URL"))}>
        {t("Confirm the public server URL")}<ChevronRightIcon size={14} />
      </button>
    ) : null}
    <Fold label={t("Server setup details")}><p>{data.oauth_error}</p></Fold>
  </div> : null;
  const signInStep = (n, who) => <Step n={n} title={t("Choose what it may read")}
    hint={t("{who} opens Gamma in your browser. Sign in, tick the workspaces it may read, and allow it. You can change them here later.", { who })} />;
  // How to take Gamma out of an assistant again, folded under its last step.
  const removal = (who, hint, label, value) => <Fold label={t("Remove Gamma from {assistant}", { assistant: who })}>
    <p>{hint}</p>
    <CopyField key={label} label={label} value={value} action={t("Copy remove commands")} />
    <p className="settingDesc">{t("Then disconnect it under Connected apps: that ends its access.")}</p>
  </Fold>;
  const steps = !data ? null : assistant === "dsh" ? <>
    <Step n={1} title={t("Run this in a terminal")}
      hint={t("Quit DeepSeek Harness first, then run this on the computer where you use it. It adds the Gamma plugin to DeepSeek Harness and opens Gamma's sign-in.")}>
      {platformPick}
      <CopyField key={`dsh-${platform}`} label={t("DeepSeek Harness setup command")} value={dshSetupCommand(data.mcp_url, platform)}
        action={t("Copy setup command")} />
      <p className="settingDesc">{t("Requires {dsh}.", {
        dsh: <a href="https://github.com/deepseek-ai/deepseek-harness" target="_blank" rel="noreferrer">{t("DeepSeek Harness")}</a> })}</p>
    </Step>
    <Step n={2} title={t("Choose what it may read")}
      hint={t("The command opens Gamma in your browser. Check that the page shows the code in your terminal, tick the workspaces it may read, and allow it. You can change them here later.")} />
    <Step n={3} title={t("Open DeepSeek Harness")}
      hint={t("Ask about your papers, or paste a Gamma page or share link with your question. Gamma's tools appear as mcp__gamma__….")}>
      {removal(t("DeepSeek Harness"), t("Quit DeepSeek Harness, then run this in a terminal. It takes the Gamma plugin out of every DeepSeek Harness profile that has it and deletes the saved connection."),
        t("DeepSeek Harness remove command"), dshRemoveCommand(platform))}
    </Step>
  </> : noSignIn || <>
    {assistant === "claude" ? <>
      <Step n={1} title={t("Run this in a terminal")}
        hint={t("On the computer where you use Claude Code. If Gamma is already connected at this address, go on to the next step.")}>
        {platformPick}
        <CopyField key="claude-connect" label={t("Claude Code connection command")} value={claudeConnectCommand(data.mcp_url, platform)}
          action={t("Copy connection command")} />
      </Step>
      <Step n={2} title={t("Sign in from Claude Code")}
        hint={t("Start Claude Code, run /mcp, select gamma and choose Authenticate. Gamma opens in your browser: tick the workspaces it may read, and allow it.")} />
      <Step n={3} title={t("Ask about your papers")}
        hint={t("Start a new session and paste a Gamma page or share link with your question, or mention a paper by name.")}>
        <Fold label={t("Optional: the /gamma:gamma workflow")}>
          <p>{t("Download the Claude Code plugin ZIP from {release} and extract it into a permanent folder. Open a terminal in the folder containing {folder} and run:", {
            release: <a href="https://github.com/tim4431/Gamma/releases/latest" target="_blank" rel="noreferrer">{t("Gamma's latest release")}</a>, folder: <code>gamma-marketplace</code> })}</p>
          <CopyField label={t("Claude Code plugin install commands")} value={claudePluginInstallCommands} action={t("Copy plugin install commands")} />
          <p className="settingDesc">{t("Choose the asset named {name} followed by the version and {ext}. Keep the extracted folder after installing.", {
            name: <code>gamma-claude-code-plugin</code>, ext: <code>.zip</code> })}</p>
        </Fold>
        <Fold label={t("Changed the server address?")}>
          <p>{t("Open Gamma at its new address, then copy these commands to replace the connection. Restart Claude Code and sign in again through {mcp}.", { mcp: <code>/mcp</code> })}</p>
          <CopyField label={t("Claude Code change server commands")} value={claudeConnectCommand(data.mcp_url, platform, { replace: true })}
            action={t("Copy change server commands")} />
        </Fold>
        {removal(t("Claude Code"), t("Run these in a terminal. The last two are for the /gamma:gamma plugin, if you installed it."),
          t("Claude Code remove commands"), claudeRemoveCommands)}
      </Step>
    </> : assistant === "codex" ? <>
      <Step n={1} title={t("Run this in a terminal")}
        hint={t("On the computer where you use Codex. It installs the Gamma PDF plugin, adds this server and opens Gamma's sign-in.")}>
        {platformPick}
        <CopyField key="codex" label={t("Codex setup command")} value={codexSetupCommand(data.mcp_url, platform)} action={t("Copy setup command")} />
        <p className="settingDesc">{t("Requires the {codex}.", {
          codex: <a href="https://learn.chatgpt.com/docs/cli" target="_blank" rel="noreferrer">{t("Codex CLI")}</a> })}</p>
      </Step>
      {signInStep(2, t("Codex"))}
      <Step n={3} title={t("Start a new chat")}
        hint={t("Paste a Gamma page or share link with your question, or mention @Gamma PDF. If sign-in was interrupted, run codex mcp login gamma.")}>
        {removal(t("Codex"), t("Run these in a terminal: they remove the connection, the Gamma PDF plugin and its marketplace."),
          t("Codex remove commands"), codexRemoveCommands)}
      </Step>
    </> : <>
      <Step n={1} title={t("Add Gamma to your assistant")}
        hint={t("In your assistant's settings, add an MCP server (Streamable HTTP) with this URL.")}>
        <CopyField key="url" label={t("Gamma MCP server URL")} value={data.mcp_url} action={t("Copy server URL")} />
      </Step>
      {signInStep(2, t("Your assistant"))}
      <p className="settingDesc">{t("If your assistant cannot sign in through the browser, make it a token with New token… under Connected apps.")}</p>
    </>}
  </>;
  // The setup, always open: the tiles, then the picked assistant's steps.
  const setup = (
    <Section title={t("Connect an assistant")} guide="settings.assistantSetup">
      {data ? (
        <div className="integrationDetails intgSetup setMedia">
          <GlyphChoices label={t("Assistant")} value={assistant} onChange={setAssistant} options={ASSISTANT_TILES} />
          {steps}
        </div>
      ) : !loadError ? <Empty icon={LinkIcon} loading>{t("Loading…")}</Empty> : null}
    </Section>
  );
  // Every connection by group, folded to its digest (the kit's fold with a
  // summary); New token… on the rule (tokens are listed here with the
  // rest: no section of their own), and Refresh beside it once there is a
  // list to read again (the pane reads it again anyway as the window comes
  // back into focus or view, where a new one shows up), the two 8 apart,
  // ending on E1.
  const fold = groups.length ? {
    open: appsOpen, onToggle: () => setAppsOpen(!appsOpen), id: listId,
    summary: <ConnectionsDigest items={data.tokens} controls={listId} onShow={() => setAppsOpen(true)} />,
  } : undefined;
  const apps = (
    <Section title={t("Connected apps")} guide="settings.assistantAccess" fold={fold} action={(
      <span className="setHeadAction" ref={appsActions}>
        {groups.length ? (
          <button type="button" className="uiBtn sm iconSq" aria-label={t("Refresh")} title={t("Refresh")} onClick={() => refresh()}>
            <RefreshIcon size={16} />
          </button>
        ) : null}
        <button type="button" className="uiBtn sm" disabled={!data} onClick={() => setMaking(true)}
          title={t("A token for a script, an assistant without browser sign-in, or a clone on another Gamma")}>
          <PlusIcon size={14} />{t("New token…")}
        </button>
      </span>
    )}>
      {data ? groups.length ? groups.map((group) => <React.Fragment key={group.kind}>
        {groups.length > 1 ? <div className="setSubCaption">{t(GROUP_WORDS[group.kind])}</div> : null}
        {group.items.map((item) => <ConnectionRow key={item.id} item={item} names={names} busy={revoking} open={watching === item.id}
          workspaceId={workspaceId} closeSettings={closeSettings} onRevoke={revoke} onEdit={setEditing} onChanges={(row) => setWatching(watching === row.id ? "" : row.id)} />)}
      </React.Fragment>) : <Empty icon={LinkIcon}>{t("No connected apps yet: connect an assistant or make a token.")}</Empty> : null}
      {failed ? <FormNotice>{failed}</FormNotice> : null}
    </Section>
  );
  return <>
    <PaneHead icon={LinkIcon} title={t("Integrations")} help="assistants">{t("Let Claude Code, Codex or any MCP assistant work in your library")}</PaneHead>
    {loadError ? <FormNotice>{t("Could not load your connections. {loadError}", { loadError: loadError })}{" "}
      <button type="button" className="uiBtn sm" onClick={() => refresh()}>{t("Try again")}</button>
    </FormNotice> : null}
    {setup}
    {apps}
    {editing ? <AccessDialog item={editing} name={connectionName(editing)} spaces={spaces} onClose={() => setEditing(null)} onSaved={refresh} /> : null}
    {making ? <NewTokenDialog spaces={spaces} workspaceId={workspaceId} onClose={() => setMaking(false)} onCreated={refresh} /> : null}
  </>;
}
