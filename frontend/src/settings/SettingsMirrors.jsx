// Settings → Workspaces' synced workspaces: the account's clones, local
// workspaces that follow a workspace on another Gamma server (in git's
// words a clone and its origin; docs/dev/mirror.md, /api/mirrors*), and its
// Zotero links, workspaces kept in step with a Zotero library
// (docs/dev/zotero_sync.md, /api/zotero/links*). They are rows of the
// pane's one list (WorkspaceList, its Synced chip), each a SyncLinkRow, the
// kit's Row as every workspace's is: the state as its glyph (syncing, up to
// date, a problem, detached), one word beside its name for what needs you
// or waits, what it follows, the status line, and Open, Sync (Reattach
// when detached, Reconnect when only a new
// Zotero connection mends it), Conflicts while any wait, and a "more" menu:
// the workspace's own Manage… and Data rows, which every workspace row's
// menu has, then under Sync a link's settings, force pull / force push,
// detach, a Zotero link's resolved conflicts and remove origin or link.
// useSyncLinks holds what the rows, the dialogs that make them and the
// conflicts page share.
// The conflicts page, in the pane's place under a "Workspaces ›" crumb,
// lists the same cards as the pages' chips, each resolved here or opened on
// its block, and a Zotero link's resolved rows, only read, under Resolved.
// "Clone a remote workspace…" (the list's New menu) asks for the server's
// address and a write token made there (Settings → Integrations on that
// server), into a new workspace or an existing one. The Zotero section
// (ZoteroSection) is headed by the account's connection (SettingsZotero.jsx
// ZoteroAccountRow), then names the linked libraries; its "Link a Zotero
// library…" opens ZoteroLinkDialog, and the link it makes opens its
// workspace, the first sync filling it.
//
// A publication (a mirror with a page filter, the pages a workspace
// publishes to Gamma Cloud; docs/dev/mirror.md "Publishing") is not a clone:
// PublishingSection lists it in Settings → Account & sync as a SyncLinkRow
// too, with the count of published pages and a "more" menu of Sync now and
// Stop publishing all (DELETE /api/pages/{id}/publish for each page), never
// the clone actions.
import React from "react";
import { guideEvents } from "../guide/events.js";
import { API, apiJson, jsonInit, fmtBytes } from "../shared/lib/utils";
import { Section, Row, PasswordInput, Segmented, Empty } from "./SettingsKit";
import { SubDialog, Field, DialogButtons, IconChoices } from "./DialogKit";
import { PaneHead } from "./SettingsPaneKit";
import { ActionMenu, MenuSelect } from "../shared/ui/Menus";
import {
  AlertCircleIcon, ArrowDownIcon, ArrowUpDownIcon, BookIcon, CheckIcon, CloudDownloadIcon, CloudIcon, CloudOffIcon, FoldersIcon,
  HardDriveIcon, HistoryIcon, KeyIcon, LinkIcon, MoreIcon, RefreshIcon, SettingsIcon, TrashIcon, UnlinkIcon, UploadIcon,
} from "../shared/ui/Icons";
import { MorphText } from "../shared/ui/MotionWidgets";
import { hostOf, isPublication, isPullOnly, mirrorState, n, publishedPages, roundSummary, versionGap } from "../collaboration/MirrorPopover";
import { ConflictCard, useConflicts } from "../collaboration/MergeResolver";
import {
  LINK_ACTIONS, LINK_BASES, followSync, linkCandidates, linkKind, linkPath, pullByKey, reconnectOnly, roundAhead, unsentEdits,
  zoteroBytesText, zoteroFollowing, zoteroForceConfirm, zoteroLibraryLabel, zoteroLimits, zoteroQueued, zoteroWaitingState,
} from "../collaboration/syncLinks.js";
import { createZoteroLink } from "../transfers/zoteroApi";
import { ZoteroLinkDialog, ZoteroLinkSettingsDialog } from "./ZoteroLinkDialog";
import { ZoteroAccountRow, useZoteroAccount } from "./SettingsZotero";
import { useSettingsRead } from "./settingsReads.js";
import { useSettingsNav } from "./settingsNav.js";
import { T, fmtMoment, t } from "../shared/i18n/i18n.js";
import "./syncRow.css";

// A list the pane reads (null while loading; [] when not read, or failed
// with nothing read yet), and while one of its rounds is asked for or runs
// its row moves ("21 of 79 pages", the file in flight): `running` asks the
// read to come again every 2 s, as does a Zotero link between two bounded
// rounds of one fill.
function useListed({ data, error, reload }, key, running, setRunning) {
  const list = error && !data ? [] : data ? data[key] || [] : null;
  const now = !!list?.some((m) => roundAhead(m) || (linkKind(m) === "zotero" && zoteroFollowing(m.status)));
  if (now !== running) setRunning(now);
  const refresh = React.useCallback(() => { reload().catch(() => {}); }, [reload]);
  return [list, refresh];
}

// The account's mirrors (null while loading), the pane's read, kept while
// the dialog is open (settingsReads.js). Only the panes App.jsx renders
// for a signed-in account that is no guest call it, so it always reads.
export function useMirrors() {
  const [running, setRunning] = React.useState(false);
  const read = useSettingsRead(LINK_BASES.mirror, { poll: running ? 2000 : 0 });
  return useListed(read, "mirrors", running, setRunning);
}

// The account's Zotero links, read as the mirrors are.
export function useZoteroLinks() {
  const [running, setRunning] = React.useState(false);
  const read = useSettingsRead(LINK_BASES.zotero, { poll: running ? 2000 : 0 });
  return useListed(read, "links", running, setRunning);
}

// The row's status line: the state in a few words, the file in flight
// while a round runs (a Zotero link's fill: its PDFs' bytes too), the last
// round's totals when up to date, what waits and what is still queued.
export function mirrorStatusLine(m) {
  const s = m.status || {};
  const p = s.progress;
  const st = mirrorState(m);
  const zotero = linkKind(m) === "zotero";
  if (m.detached || m.mode === "off") return t("detached{detached_at} · reattach to merge what both sides did meanwhile", { detached_at: s.detached_at ? ` ${fmtMoment(s.detached_at)}` : "" });
  if (st.tone === "busy") {
    const way = p?.file ? (p.file.dir === "up" ? (zotero ? t("sending") : t("pushing")) : zotero ? t("downloading") : t("pulling")) : "";
    const file = p?.file ? ` · ${way} ${p.file.name} ${fmtBytes(p.file.done)}${p.file.total ? ` / ${fmtBytes(p.file.total)}` : ""}` : "";
    if (zotero) {
      const bytes = zoteroBytesText(p);
      return `${t(st.text)}${bytes ? ` · ${bytes}` : ""}${file}`;
    }
    const pages = !p?.total ? t("syncing…")
      : p.first ? t("cloning {done} of {total} pages…", { done: p.done, total: p.total }) : t("syncing {done} of {total} pages…", { done: p.done, total: p.total });
    return `${pages}${file}`;
  }
  const gap = versionGap(m);
  if (gap) return gap === "here" ? t("paused · update this Gamma to sync again") : t("paused · sync resumes once the remote is updated");
  if (s.last_error) return t("problem: {error}", { error: s.last_error });
  if (!s.last_sync) return s.interrupted ? t("interrupted · continues at the next round") : zotero ? t("not synced yet") : t("not cloned yet");
  if (unsentEdits(m)) return t("local edits not sent yet · up to date {last_sync}", { last_sync: fmtMoment(s.last_sync) });
  const changed = roundSummary(s) || t("nothing had changed");
  if (!zotero) return t("up to date {last_sync} · {changed}", { last_sync: fmtMoment(s.last_sync), changed });
  const waiting = zoteroWaitingState(m);
  const queued = zoteroQueued(m) ? t(" · {n} changes queued", { n: Number(s.backlog).toLocaleString() }) : "";
  const line = queued ? t("last round {last_sync} · {changed}", { last_sync: fmtMoment(s.last_sync), changed })
    : t("up to date {last_sync} · {changed}", { last_sync: fmtMoment(s.last_sync), changed });
  return `${waiting ? `${waiting.text} · ` : ""}${line}${queued}`;
}

// The one word a synced workspace's row says beside its name: what needs
// you (detached, update needed, reconnect Zotero, a problem) or waits (a
// Zotero link's PDFs, unsent edits, one word for every kind), else
// nothing. The status line under it says the rest; open conflicts are
// counted on their button.
export function syncTag(m) {
  const s = m.status || {};
  if (m.detached || m.mode === "off") return { text: t("detached") };
  const st = mirrorState(m);
  if (s.last_error) {
    return { tone: "warn", title: t(st.title),
      text: versionGap(m) ? t("update needed") : st.action === "reconnect" ? t("reconnect Zotero") : t("problem") };
  }
  if (st.state === "waiting") return { tone: "warn", title: t(st.title), text: t("waiting") };
  if (unsentEdits(m)) return { tone: "pending", title: t("Local edits the next round sends"), text: t("unsent edits") };
  return null;
}

// What the list's search finds a synced workspace by, beside its name.
export const syncKeywords = (m) => (linkKind(m) === "zotero" ? [t("Zotero"), zoteroLibraryLabel(m)]
  : [t("clone of"), m.remote_name || "", hostOf(m.remote_url)]);

// One synced workspace (a clone, a Zotero link, a publication) as the
// kit's Row, the anatomy of every workspace row (SettingsWorkspace.jsx
// workspaceRow): its state as the glyph (`data-tone` colours it and turns
// it while a round runs, syncRow.css), the state's words on the row's
// hover; its name, with `open` while it is the tab's, syncTag's word and
// what a Zotero link's key may not do; `where` (what it follows) and the
// status line under it; the row's buttons (`actions`). Named by its data,
// not a setting: no data-setting, so a jump to a section never lands here.
export function SyncLinkRow({ m, name, current, where, actions }) {
  const st = mirrorState(m);
  const tag = syncTag(m);
  const zotero = linkKind(m) === "zotero";
  return (
    <Row className="wsRow syncRow" data-setting={null} data-tone={st.tone || undefined} title={t(st.title)}
      data-link={zotero ? "zotero" : undefined} data-publication={isPublication(m) ? m.workspace_id : undefined}
      icon={st.Icon} label={name}
      tag={<>
        {current ? <span className="uiTag">{t("open")}</span> : null}
        {tag ? <span className={`uiTag ${tag.tone || ""}`.trim()} title={tag.title}>{tag.text}</span> : null}
        {/* what the link's key may not do: write (receive only), read notes */}
        {zotero ? zoteroLimits(m).map((l) => <span key={l.tag} className="uiTag" title={l.title}>{l.tag}</span>) : null}
      </>}
      hint={<>
        <span className="syncWhere" title={m.remote_url}>{where}</span>
        <span className="syncStatus">{mirrorStatusLine(m)}</span>
      </>}>
      <span className="setRowControls">{actions}</span>
    </Row>
  );
}

// Busy flag plus "Sync now" for one mirror or link: the round is asked
// for and followed through the link's status to its end (followSync, no
// request held open for it), its row moving meanwhile, then its outcome
// reported. Leaving the pane stops following; the round goes on.
function useSyncNow(refresh, setStatus) {
  const [busy, setBusy] = React.useState(false);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  async function syncNow(m) {
    setBusy(true);
    try {
      const d = await followSync(async () => {
        const asked = await apiJson(`${API}${linkPath(m, m.workspace_id, "/sync")}`, { method: "POST" });
        refresh(); // the row reads the ask and follows the round's progress
        return asked;
      }, () => apiJson(`${API}${linkPath(m, m.workspace_id)}`), { alive: () => alive.current });
      if (!alive.current) return;
      const s = d.status || {};
      const side = roundSummary(s) || t("nothing had changed on either side");
      // (a Zotero link's round is bounded: what it left goes in the next rounds)
      const left = linkKind(m) === "zotero" ? Number(s.backlog) || 0 : 0;
      setStatus?.(versionGap(d) ? mirrorState(d).title
        : s.last_error ? t("Sync problem: {last_error}", { last_error: s.last_error })
        : left ? t("Round done — {side}; {n} queued changes go in the next rounds.", { side, n: left.toLocaleString() })
        : t("Up to date — {side}.", { side }));
    } catch (err) {
      setStatus?.(t("Sync failed: {message}", { message: err.message }));
    } finally {
      setBusy(false);
      refresh();
    }
  }
  return [busy, setBusy, syncNow];
}

const DIRECTION_TILES = [
  { value: "two-way", label: T("Two-way"), hint: T("your edits go to the remote too"), Icon: ArrowUpDownIcon },
  { value: "pull", label: T("Receive only"), hint: T("the remote's edits arrive here"), Icon: ArrowDownIcon },
];

export function MirrorDialog({ busy, error, onSubmit, onClose, candidates = [] }) {
  const [url, setUrl] = React.useState("");
  const [token, setToken] = React.useState("");
  const [name, setName] = React.useState("");
  const [mode, setMode] = React.useState("two-way");
  const [into, setInto] = React.useState("");
  const [adopt, setAdopt] = React.useState("theirs");
  const ok = url.trim() && token.trim();
  return (
    <SubDialog title={t("Clone a remote workspace")} onClose={onClose} draft={url || token}>
      <div className="settingsForm">
      <Field label={t("Origin server")} hint={t("The other Gamma, e.g. https://nas.local:8000")}>
        <input className="aiKeyInput" value={url} autoFocus placeholder="https://" onChange={(e) => setUrl(e.target.value)} />
      </Field>
      <Field label={t("Token")} hint={t("Made on that server: Settings → Integrations → Connected apps → New token…, with the “Read and write” scope, for the workspace to clone")}>
        <PasswordInput value={token} placeholder={t("gamma_…")} autoComplete="off" spellCheck={false} onChange={(e) => setToken(e.target.value)} />
      </Field>
      {candidates.length ? (
        <Field label={t("Into")} hint={t("A new workspace, or one of yours that already holds a copy (an imported backup, a clone whose origin was removed)")}>
          <MenuSelect block value={into} onChange={setInto}
            options={[["", t("A new workspace")], ...candidates.map((w) => [w.id, w.name])]} />
        </Field>
      ) : null}
      {into ? (
        <Field label={t("If a page differs")} hint={t("Both versions are kept; the other waits under Conflicts")}>
          <Segmented value={adopt} onChange={setAdopt} options={[["theirs", t("Take remote's")], ["mine", t("Keep local")]]} />
        </Field>
      ) : (
        <Field label={t("Name here")} hint={t("Optional — defaults to the origin workspace's name")}>
          <input className="aiKeyInput" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      )}
      <Field label={t("Direction")}>
        <IconChoices label={t("Direction")} value={mode} onChange={setMode} options={DIRECTION_TILES} />
      </Field>
      {error ? <div className="settingsPaneHint aiKeysError">{error}</div> : null}
      <DialogButtons footnote={ok ? null : t("Fill in the server and its token to continue.")}>
        <button className="uiBtn" onClick={onClose} disabled={busy}>{t("Cancel")}</button>
        <button className="uiBtn primary" disabled={!ok || busy}
          onClick={() => onSubmit({ remote_url: url.trim(), token: token.trim(), name: name.trim(), mode, workspace_id: into, adopt })}>
          <MorphText>{busy ? t("Connecting…") : t("Clone")}</MorphText>
        </button>
      </DialogButtons>
      </div>
    </SubDialog>
  );
}

// How many resolved rows the Resolved list shows at a time, of the 500
// newest the API gives (gamma/sync_engine.py list_conflicts).
const RESOLVED_ROWS = 20;

// A Zotero link's resolved rows, only read, newest recorded first: those
// resolved here and the differences a first link or a force decided, each
// card with when it was recorded, its round's sentence where the row has
// one (a note's names the side a first link or a force took; a record's
// or a folder's has one only from a receive-only round; a choice made
// later is not kept) and what each side held.
function ResolvedConflicts({ wsId, onOpen }) {
  const [items] = useConflicts(wsId, { kind: "zotero", resolved: true });
  const [rows, setRows] = React.useState(RESOLVED_ROWS);
  if (items === null) return <Empty icon={HardDriveIcon} loading>{t("Loading…")}</Empty>;
  if (!items.length) return <Empty icon={CheckIcon}>{t("No resolved conflicts yet.")}</Empty>;
  return (
    <>
      <p className="settingsPaneHint">{t("Resolved here, or decided by the first link or a force, for reading only: the newest recorded first, up to 500. A card's sentence, where it has one, says what the sync round did then, not a choice made later.")}</p>
      <div className="mirrorCards">{items.slice(0, rows).map((c) => <ConflictCard key={c.id} conflict={c} showPage onOpen={onOpen} />)}</div>
      {items.length > rows ? (
        <button type="button" className="loadMoreBtn" onClick={() => setRows((n) => n + RESOLVED_ROWS)}>
          {t("Showing {shown} of {total} — load more", { shown: rows, total: items.length })}
        </button>
      ) : null}
    </>
  );
}

// A link's open conflicts, each resolved here or opened on its block; a
// Zotero link's resolved ones under Resolved (`start` "resolved" opens
// there). In a section with Back in its place (Account & sync's
// publications), or with `page` as a page of Settings → Workspaces under
// the "Workspaces ›" crumb, as a workspace's Manage page is.
export function MirrorConflicts({ mirror, onClose, setStatus, closeSettings, page = false, start = "open" }) {
  const onError = React.useCallback((message) => setStatus?.(t("Could not resolve: {message}", { message })), [setStatus]);
  const kind = linkKind(mirror);
  const [items, busy, resolve, keepAll] = useConflicts(mirror.workspace_id, { onError, kind });
  const [shown, setShown] = React.useState(kind === "zotero" ? start : "open"); // open | resolved
  function open(c) {
    closeSettings?.();
    window.dispatchEvent(new CustomEvent("gamma:jump", { detail: { page: c.page_id, block: c.block_id } }));
  }
  const section = (
    <Section title={page ? t("Conflicts") : t("Conflicts · {name}", { name: mirror.name })} action={(
      <span className="setHeadAction">
        {kind === "zotero" ? (
          <Segmented value={shown} onChange={setShown}
            options={[["open", t("Open ({n})", { n: items?.length ?? mirror.conflicts_open })], ["resolved", t("Resolved")]]} />
        ) : null}
        {kind === "zotero" && shown === "open" && items?.length > 1 ? (
          <button className="uiBtn sm" disabled={busy} onClick={keepAll} title={t("Keep what this workspace holds for every conflict listed, and mark them resolved")}>
            <CheckIcon size={14} /> {t("Keep all")}
          </button>
        ) : null}
        {page ? null : <button className="uiBtn sm" onClick={onClose}>{t("Back")}</button>}
      </span>
    )}>
      {shown === "resolved" ? <ResolvedConflicts wsId={mirror.workspace_id} onOpen={open} />
        : items === null ? <Empty icon={HardDriveIcon} loading>{t("Loading…")}</Empty>
        : items.length ? <div className="mirrorCards">{items.map((c) => <ConflictCard key={c.id} conflict={c} busy={busy} showPage onResolve={resolve} onOpen={open} />)}</div>
        : <Empty icon={CheckIcon}>{t("No conflicts — every change merged cleanly.")}</Empty>}
    </Section>
  );
  if (!page) return section;
  return <>
    <PaneHead icon={FoldersIcon} title={mirror.name}
      crumbs={[{ label: t("Workspaces"), ariaLabel: t("Back to workspaces"), onClick: onClose }]}>
      {kind === "zotero" ? t("Changes both sides made: Gamma's was kept; Zotero's waits here for you to take it or keep Gamma's")
        : t("Blocks both sides changed: the sync merged them or took one side; they wait here for you to resolve")}
    </PaneHead>
    {section}
  </>;
}

// What the pane's synced rows, the dialogs that make them and their
// conflicts page share (SettingsWorkspace.jsx WorkspacesSettings renders
// them): `row(m, items)` is the SyncLinkRow of the clone or link `m`, its
// "more" menu led by `items` (its workspace's Manage… and Data rows,
// attached or detached), the sync's own rows under a Sync heading after
// them; `create("clone" | "zotero")`
// opens a dialog; `dialogs`, and `conflicts` (the page shown in the list's
// place, null while none is), are to be rendered; `nameOf(m)` names a link.
// `links` are the account's Zotero links (useZoteroLinks); a link's
// Reconnect goes to this pane's Zotero section (useSettingsNav), where a key
// Zotero refuses is replaced. `refreshSession` reads the session's workspace
// rows again (App's): the open workspace linked, reattached or detached
// here changes what its pages show (the pill, a PDF card's Download now).
// `switchWorkspace` moves the tab to another workspace, a navigation whose
// session read lists a workspace made here.
export function useSyncLinks({ mirrors, links, refresh, workspaces, currentId, switchWorkspace, closeSettings, confirm, setStatus,
  refreshSession }) {
  const nav = useSettingsNav();
  const onReconnect = nav ? () => nav.go("workspaces", t("Zotero")) : null;
  const [creating, setCreating] = React.useState(null); // "clone" | "zotero" | null
  const [createError, setCreateError] = React.useState("");
  const [busy, setBusy, syncNow] = useSyncNow(refresh, setStatus);
  const [conflictsOf, setConflictsOf] = React.useState(null); // {mirror, start}
  const [settingsOf, setSettingsOf] = React.useState(null);
  const byWs = Object.fromEntries((workspaces || []).map((w) => [w.id, w]));

  async function submit(body) {
    setBusy(true);
    setCreateError("");
    try {
      await apiJson(`${API}${LINK_BASES.mirror}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      setCreating(null);
      setStatus?.(t("Cloning in the background."));
      refresh();
      setTimeout(refresh, 4000);
      if (body.workspace_id && body.workspace_id === currentId) refreshSession?.();
    } catch (err) {
      setCreateError(err.message);
    } finally {
      setBusy(false);
    }
  }
  // A link made opens its workspace, as a row's Open does: Settings closes
  // and the tab moves there, where the pill shows the first sync filling
  // it. The workspace open here, linked, stays open: its session row is
  // read again, so its pill and its pages' PDF cards follow at once.
  async function submitLink(body) {
    setBusy(true);
    setCreateError("");
    try {
      const link = await createZoteroLink(body);
      // before the switch below reloads the app: a setup guide resumes there
      guideEvents.emit("zotero.linked", { workspace: link.workspace_id });
      setCreating(null);
      setStatus?.(t("Syncing with Zotero in the background."));
      closeSettings?.();
      if (link.workspace_id === currentId) refreshSession?.();
      else switchWorkspace(link.workspace_id);
    } catch (err) {
      setCreateError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function call(m, path, init, ok, gone = false) {
    setBusy(true);
    try {
      await apiJson(`${API}${linkPath(m, m.workspace_id, path)}`, init);
      if (ok) setStatus?.(ok);
    } catch (err) {
      setStatus?.(t("Could not do that: {message}", { message: err.message }));
    } finally {
      setBusy(false);
      refresh();
      // the page's pill and merge chips follow; a forgotten link is told apart (nothing to reload)
      if (!gone) window.dispatchEvent(new CustomEvent("gamma:mirror"));
      // the open workspace's link on or off: the session row says so (zotero_of, mirror_of)
      if (m.workspace_id === currentId && (path === "/relink" || path === "/detach")) refreshSession?.();
    }
  }
  function nameOf(m) {
    if (linkKind(m) === "zotero") return byWs[m.workspace_id]?.name || m.name || zoteroLibraryLabel(m);
    return byWs[m.workspace_id]?.name || m.name || t("this clone");
  }
  function force(m, direction) {
    const zotero = linkKind(m) === "zotero";
    const library = zoteroLibraryLabel(m);
    confirm({
      title: direction === "pull" ? t("Force pull") : t("Force push"),
      message: zotero
        ? zoteroForceConfirm(direction, { library, name: nameOf(m) })
        : direction === "pull"
          ? t("Make “{m}” identical to {remote_name} on {remote_url}? Only differing pages are written; your texts it replaces or removes are kept as conflicts.", { m: nameOf(m), remote_name: m.remote_name, remote_url: hostOf(m.remote_url) })
          : t("Make {remote_name} on {remote_url} identical to “{m}”? Only differing pages are written; origin's texts it replaces or removes are kept as conflicts.", { remote_name: m.remote_name, remote_url: hostOf(m.remote_url), m: nameOf(m) }),
      confirmLabel: direction === "pull" ? t("Force pull") : t("Force push"), danger: true,
      onConfirm: () => call(m, "/force", jsonInit("POST", { direction }), t("{action} running in the background.", { action: direction === "pull" ? t("Force pull") : t("Force push") })),
    });
  }
  function forget(m) {
    const zotero = linkKind(m) === "zotero";
    confirm({
      title: LINK_ACTIONS[linkKind(m)].remove,
      message: zotero
        ? t("“{name}” stays as an ordinary workspace of yours and {library} stays in Zotero; they never sync again.", { name: nameOf(m), library: zoteroLibraryLabel(m) })
        : t("“{name}” stays as an ordinary workspace of yours; it never pulls from or pushes to {remote} again.", { name: nameOf(m), remote: m.remote_name }),
      confirmLabel: t(LINK_ACTIONS[linkKind(m)].remove), danger: true,
      onConfirm: async () => {
        if (m.workspace_id === currentId) window.dispatchEvent(new CustomEvent("gamma:mirror-gone"));
        await call(m, "", { method: "DELETE" }, undefined, true);
      },
    });
  }
  async function patchLink(m, body) {
    const next = await apiJson(`${API}${linkPath(m, m.workspace_id)}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    refresh();
    window.dispatchEvent(new CustomEvent("gamma:mirror"));
    return next;
  }

  function row(m, items = []) {
    const zotero = linkKind(m) === "zotero";
    const current = m.workspace_id === currentId;
    const s = m.status || {};
    const detached = m.detached || m.mode === "off";
    const pullOnly = isPullOnly(m);
    const st = mirrorState(m);
    const words = LINK_ACTIONS[linkKind(m)];
    const name = nameOf(m);
    const openConflicts = (start) => setConflictsOf({ mirror: { ...m, name }, start });
    // (a detached row's Reattach is its button, said once)
    const sync = detached ? [] : [
      ...(zotero ? [{ icon: SettingsIcon, label: T("Link settings…"), title: T("When Zotero's changes come in, the direction, and what PDFs and tags travel"),
        onClick: () => setSettingsOf(m) }] : []),
      { icon: CloudDownloadIcon, label: T("Force pull"), title: words.forcePull, onClick: () => force(m, "pull") },
      { icon: UploadIcon, label: T("Force push"), title: pullOnly ? words.pushBlocked : words.forcePush, disabled: pullOnly, onClick: () => force(m, "push") },
      { icon: UnlinkIcon, label: T("Detach"), title: words.detach,
        onClick: () => call(m, "/detach", { method: "POST" }, t("Detached — reattach whenever you like.")) },
    ];
    // a Zotero link keeps a record of what was resolved: in the Conflicts
    // button's place while none is open
    if (zotero && !m.conflicts_open) {
      sync.push({ icon: HistoryIcon, label: T("Resolved conflicts…"), title: T("What was resolved here, or decided by the first link or a force, for reading"),
        onClick: () => openConflicts("resolved") });
    }
    sync.push({ icon: TrashIcon, label: words.remove, danger: true, title: words.removeTitle, onClick: () => forget(m) });
    // the workspace's own rows first (Duplicate… is on its Manage page)
    const more = items.length ? [...items, { heading: T("Sync") }, ...sync] : sync;
    // a key only a new connection mends: Reconnect in Sync's place (PDFs waiting for file access: beside it)
    const reconnect = st.action === "reconnect" && onReconnect;
    const onlyReconnect = reconnect && reconnectOnly(st);
    const receive = pullOnly && !(zotero && pullByKey(m)) ? (
      <span title={zotero ? t("Zotero's changes arrive here; yours stay here until you switch to two-way")
        : t("The remote's changes arrive here; yours stay here until you switch to two-way")}>{` · ${t("receive only")}`}</span>
    ) : null;
    const where = zotero
      ? <><BookIcon size={14} /> {t("Zotero")} · {zoteroLibraryLabel(m)}{s.username ? ` · ${s.username}` : ""}{receive}</>
      : <>{t("clone of")} {m.remote_name} {t("· origin")} {hostOf(m.remote_url)}{receive}</>;
    return (
      <SyncLinkRow key={`${zotero ? "zotero" : "clone"}:${m.workspace_id}`} m={m} name={name} current={current} where={where} actions={<>
        {!current ? <button className="uiBtn sm" onClick={() => { closeSettings?.(); switchWorkspace(m.workspace_id); }}>{t("Open")}</button> : null}
        {reconnect ? (
          <button className="uiBtn sm primary" onClick={onReconnect} title={t("Settings › Workspaces › Zotero")}>
            <KeyIcon size={14} /> {t("Reconnect")}
          </button>
        ) : null}
        {onlyReconnect ? null : detached ? (
          <button className="uiBtn sm primary" disabled={busy} title={t(words.reattach)}
            onClick={() => call(m, "/relink", jsonInit("POST", {}), t("Reattached — syncing in the background."))}>
            <LinkIcon size={14} /> {t("Reattach")}
          </button>
        ) : (
          <button className="uiBtn sm" disabled={busy || s.running} onClick={() => syncNow(m)}
            title={pullOnly ? t(words.receiveNow) : t("Sync now")}>
            <RefreshIcon size={14} /> {t("Sync")}
          </button>
        )}
        {m.conflicts_open ? (
          <button className="uiBtn sm primary" disabled={busy} onClick={() => openConflicts("open")}
            title={zotero ? t("Changes both sides made: Gamma's was kept; Zotero's waits here for you to take it or keep Gamma's")
              : t("Blocks both sides changed: the sync merged them or took one side; they wait here for you to resolve")}>
            <AlertCircleIcon size={14} /> {t("Conflicts ({n})", { n: m.conflicts_open })}
          </button>
        ) : null}
        <ActionMenu label={T("More")} icon={MoreIcon} iconOnly disabled={busy} items={more} />
      </>} />
    );
  }

  const clones = (mirrors || []).filter((m) => !isPublication(m));
  const zoteroLinks = links || [];
  // the workspaces "Into" offers (a publication emptied of its pages holds none for a Zotero link), read
  // once the account's clones and links are: until then the dialogs do not open
  const loading = mirrors === null || links === null;
  const candidates = (kind) => linkCandidates(workspaces, { kind, mirrors, links: zoteroLinks });
  const dialogs = <>
    {creating === "clone" ? (
      <MirrorDialog busy={busy} error={createError} onSubmit={submit} onClose={() => setCreating(null)}
        candidates={candidates("mirror")} />
    ) : null}
    {creating === "zotero" ? (
      <ZoteroLinkDialog busy={busy} error={createError} onSubmit={submitLink} onClose={() => setCreating(null)}
        linked={zoteroLinks.map((l) => l.library)}
        candidates={candidates("zotero")} />
    ) : null}
    {settingsOf ? (
      <ZoteroLinkSettingsDialog link={{ ...settingsOf, name: nameOf(settingsOf) }} patch={(body) => patchLink(settingsOf, body)}
        onClose={() => setSettingsOf(null)} />
    ) : null}
  </>;
  const conflicts = conflictsOf ? (
    <MirrorConflicts page mirror={conflictsOf.mirror} start={conflictsOf.start} setStatus={setStatus} closeSettings={closeSettings}
      onClose={() => { setConflictsOf(null); refresh(); }} />
  ) : null;
  return {
    clones, zoteroLinks, loading, busy, row, nameOf, dialogs, conflicts,
    create: (kind) => { setCreateError(""); setCreating(kind); },
  };
}

// Settings → Workspaces → Zotero: the account's connection to zotero.org,
// which every link syncs with (SettingsZotero.jsx ZoteroAccountRow), then
// the libraries linked, which "Show in the list" shows as the list's
// Synced rows (a jump to `listLabel` with that kind), and "Link a Zotero
// library…" on the rule, the setup guide's first anchor, which waits until
// the clones and links are read. Before the account is connected it reads
// "Connect and link…": its dialog connects first, in place, then links,
// where the account row's Connect only connects. `sync` is useSyncLinks'.
export function ZoteroSection({ sync, listLabel, setStatus, confirm }) {
  const nav = useSettingsNav();
  const { account } = useZoteroAccount();
  const unconnected = !!account && !account.connected;
  const linked = sync.zoteroLinks.map((l) => `${zoteroLibraryLabel(l)} → ${sync.nameOf(l)}`).join(" · ");
  return (
    <Section title={t("Zotero")} help="zotero" action={(
      <button className="uiBtn sm" disabled={sync.busy || sync.loading} data-guide="settings.zoteroLink" onClick={() => sync.create("zotero")}
        title={unconnected ? t("Connects your Zotero account first, then links one of its libraries") : t("Keep a workspace in step with a Zotero library, both ways")}>
        <BookIcon size={14} /> {unconnected ? t("Connect and link…") : t("Link a Zotero library…")}
      </button>
    )}>
      <ZoteroAccountRow setStatus={setStatus} confirm={confirm} />
      {linked ? (
        <Row icon={LinkIcon} label={t("Linked libraries")} hint={linked} title={linked}>
          {nav ? (
            <button className="uiBtn sm" onClick={() => nav.go("workspaces", listLabel, { kind: "synced" })}>{t("Show in the list")}</button>
          ) : null}
        </Row>
      ) : null}
    </Section>
  );
}

// Settings → Account & sync → Publishing: the workspaces that publish pages to Gamma
// Cloud, each with its state, the count of pages, Conflicts when any wait,
// and a "more" menu of Sync now and Stop publishing all.
export function PublishingSection({ mirrors, refresh, currentId, closeSettings, confirm, setStatus }) {
  const [busy, setBusy, syncNow] = useSyncNow(refresh, setStatus);
  const [conflictsOf, setConflictsOf] = React.useState(null);
  const nameOf = (m) => m.name || t("this workspace");

  // Stop publishing every page of a publication: one DELETE per page, in
  // that workspace (?ws=), each stopping the share there and deleting the copy.
  function stopPublishing(m) {
    const pages = m.page_filter || [];
    confirm({
      title: T("Stop publishing all"),
      message: t("The {pages} of “{name}” leave Gamma Cloud: their cloud links stop working and the copies there are deleted. The pages here stay.", { pages: n(publishedPages(m).length, "published page"), name: nameOf(m) }),
      confirmLabel: t("Stop publishing"), danger: true,
      onConfirm: async () => {
        setBusy(true);
        const failed = [];
        for (const id of pages) {
          try {
            await apiJson(`${API}/pages/${encodeURIComponent(id)}/publish?ws=${encodeURIComponent(m.workspace_id)}`, { method: "DELETE" });
          } catch (err) {
            failed.push(err.message);
          }
        }
        setBusy(false);
        setStatus?.(failed.length ? t("Could not stop {page}: {failed}", { page: n(failed.length, "page"), failed: failed[0] }) : t("Stopped publishing."));
        refresh();
        window.dispatchEvent(new CustomEvent("gamma:mirror"));
      },
    });
  }

  if (conflictsOf) {
    return <MirrorConflicts mirror={conflictsOf} setStatus={setStatus} closeSettings={closeSettings} onClose={() => { setConflictsOf(null); refresh(); }} />;
  }

  // A publication's row: its state, the pages it publishes, Conflicts
  // while any wait, Sync now and Stop publishing all.
  function publicationRow(m) {
    const s = m.status || {};
    const pages = m.page_filter || [];
    // every page there counts, the pages inside the published ones too, as the plan counts them
    const count = publishedPages(m).length;
    const more = [
      { icon: RefreshIcon, label: T("Sync now"), disabled: s.running || m.detached || m.mode === "off",
        title: T("Send local edits and bring back edits made through the cloud links"), onClick: () => syncNow(m) },
      { icon: CloudOffIcon, label: T("Stop publishing all"), danger: true, disabled: !pages.length,
        title: T("Every page leaves Gamma Cloud; the pages here stay"), onClick: () => stopPublishing(m) },
    ];
    return (
      <SyncLinkRow key={m.workspace_id} m={m} name={nameOf(m)} current={m.workspace_id === currentId}
        where={`${n(count, "published page")} · ${hostOf(m.remote_url)}`} actions={<>
          {m.conflicts_open ? (
            <button className="uiBtn sm primary" disabled={busy} onClick={() => setConflictsOf({ ...m, name: nameOf(m) })}
              title={t("Blocks edited both here and through a cloud link wait for you to resolve")}>
              <AlertCircleIcon size={14} /> {t("Conflicts ({n})", { n: m.conflicts_open })}
            </button>
          ) : null}
          <ActionMenu label={T("More")} icon={MoreIcon} iconOnly disabled={busy} items={more} />
        </>} />
    );
  }

  // a publication with nothing published (its last page unpublished) is not shown
  const publications = (mirrors || []).filter((m) => isPublication(m) && (m.page_filter || []).length);
  return (
    <Section title={t("Publishing")}>
      {mirrors === null ? <Empty icon={CloudIcon} loading>{t("Loading…")}</Empty>
        : publications.length ? publications.map(publicationRow)
        : <Empty icon={CloudIcon}>
            <span>{t("No published pages yet.")}</span>
            <span className="settingDesc">{t("Publish a page from its Share button to give it a Gamma Cloud link; its edits sync both ways.")}</span>
          </Empty>}
    </Section>
  );
}
