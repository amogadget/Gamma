// Settings → Backups: snapshots of your workspaces, kept on the server.
// Saved snapshots comes first (SnapshotBrowser.jsx): one workspace at a
// time, chosen in a selector, its history as a timeline with the selected
// snapshot's detail beside it — take one now of it or of every workspace
// you own (everything, or databases only), download, restore in place
// (replace or merge), delete. Every
// snapshot is a full copy that restores on its own; each workspace keeps
// at most a fixed number of manual ones, and a replace first keeps the
// current state as a "Before restore" snapshot. GUI for
// /api/workspaces/{ws}/backups* (gamma/ws_backup.py). Then Automatic
// backups, the tasks that take them on a schedule (BackupTasks.jsx), and
// for admins Backup destinations (BackupDestinations.jsx: Google Drive,
// OneDrive, a bucket), the places tasks may copy their snapshots to, each
// row saying what it holds. What the stores hold (`useStores`;
// backupStores.js; gamma/snapshot_copies.py) joins the timeline: a
// snapshot also in a store is marked so, a copy only there is a line of its
// own, and the workspaces only the stores know are in the selector.
//
// Also here: useServerBackups — the admin's whole-data-directory snapshots
// (Settings → Server; /api/admin/backups*, gamma/backups.py), the same
// timeline. Restoring one of those is a stopped-server operation:
// `manage.py backups --restore <name>` (docs/dev/migrations.md).
import React from "react";
import { API, apiJson, fmtBytes } from "../shared/lib/utils";
import { saveUrl } from "../shared/lib/saveFile.js";
import { BackupTasks } from "./BackupTasks";
import { BackupDestinations, useStores } from "./BackupDestinations";
import { SnapshotBrowser, SnapshotMarks } from "./SnapshotBrowser.jsx";
import { Timeline, TimelineDetail, TimelineDot, TimelineLegend, TimelineLine, TimelinePanel } from "./Timeline.jsx";
import { byMonth, dayColumn, lineTime } from "./timelineGroups.js";
import { STORES, copyOf, storeText } from "./backupStores.js";
import { NO_FILTER, TONE_WORDS, WORKSPACE_JOBS, browsable, firstSpace, fmtFull, fmtWhen, jobWorkspaces, paneJob, serverItems,
  serverTitle, serverTone } from "./snapshotTimeline.js";
import { backupsOf, useSettingsRead, useSettingsReads } from "./settingsReads.js";
import { useSettingsNav } from "./settingsNav.js";
import { ActionMenu } from "../shared/ui/Menus";
import { Section, Empty, FormNotice, Row } from "./SettingsKit";
import { CopyField } from "./DialogKit";
import { PaneHead } from "./SettingsPaneKit";
import { ChevronRightIcon, CloudIcon, DatabaseIcon, DownloadIcon, HardDriveIcon, HistoryIcon, PlusIcon, Trash2Icon } from "../shared/ui/Icons";
import { TaskBlock } from "../tasks/TasksTray";
import { isActive } from "../tasks/taskModel.js";
import { useJobEnd } from "../tasks/useTasks";
import { T, t, tn } from "../shared/i18n/i18n.js";

// What a Restore all brought back ({restored, failed}, the job's result).
function restoredText({ restored = [], failed = [] }) {
  const done = tn("{n} workspace restored from the cloud.", "{n} workspaces restored from the cloud.", restored.length);
  if (!failed.length) return done;
  return `${done} ${t("Not restored: {names}.", { names: failed.map((f) => `${f.name} (${f.error})`).join("; ") })}`;
}

// The workspaces and each one's snapshots are the pane's reads, kept while
// the dialog is open (settingsReads.js): a second visit shows them at once
// and reads them again in place.
export function WorkspaceBackups({ value }) {
  const { workspace, tasks, setStatus, confirm, isAdmin } = value;
  const nav = useSettingsNav();
  const reads = useSettingsReads();
  const minePath = "/workspaces/mine";
  const mine = reads.get(minePath).data?.workspaces || null; // GET /api/workspaces/mine → workspaces
  const error = mine ? "" : reads.get(minePath).error;
  // ws id → {backups, max} | {backups: [], error}, or undefined while it is read
  const listOf = (id) => {
    const entry = reads.get(backupsOf(id));
    return entry.data !== undefined && !entry.error ? entry.data : entry.error ? { backups: [], error: entry.error } : undefined;
  };
  const loadList = React.useCallback((id) => { reads.read(backupsOf(id), { force: true }).catch(() => {}); }, [reads]);
  const loadMine = React.useCallback(() => { reads.read(minePath, { force: true }).catch(() => {}); }, [reads]);
  React.useEffect(() => {
    reads.read(minePath).catch(() => {});
  }, [reads]);
  React.useEffect(() => {
    for (const w of mine || []) reads.read(backupsOf(w.id)).catch(() => {});
  }, [reads, mine]);
  // The stores (admins): where each is ("" while it is not set up), and
  // what each holds, by workspace.
  const { at, held, groups: copyGroups, reload: loadCopies } = useStores(isAdmin);
  const anyStore = STORES.some((store) => at[store]);
  // The tasks' names, for the automatic snapshots' lines (BackupTasks reads them).
  const backupTasks = reads.get("/backup-tasks").data?.tasks || [];

  // Snapshots, restores and deletes run as background jobs
  // (tasks/useTasks.js): the one running for a workspace tops its timeline
  // and holds its Back up and Restore; one over several workspaces (Back up
  // all) and every Restore all… show once, under the section's rule
  // (paneJob). Once one ends (wherever it was started) its lists reload, and
  // a deleted workspace leaves the pane.
  const running = React.useMemo(() => tasks.jobs.filter((job) => isActive(job) && WORKSPACE_JOBS.includes(job.kind)), [tasks.jobs]);
  const runningFor = (id) => running.find((job) => jobWorkspaces(job).includes(id)) || null;
  const shared = running.filter(paneJob);
  useJobEnd(tasks, WORKSPACE_JOBS, (job) => {
    if (job.kind === "workspace-delete") loadMine();
    else if (job.params?.into === "new" || job.kind === "copies-restore") { loadMine(); loadCopies(); }
    if (job.kind !== "workspace-delete") jobWorkspaces(job).forEach(loadList);
    if (job.kind === "copies-restore" && job.result) setStatus(restoredText(job.result));
  });

  async function startJob(route, body, meta, failure) {
    try {
      await tasks.start(route, body, meta);
      return true;
    } catch (e) {
      setStatus(failure(e.message));
      return false;
    }
  }
  const when = (b) => fmtWhen(b.created_at, b.name);

  // A copy in a store (`c.store`): downloaded through a job whose file
  // this tab saves, restored into its workspace or (`mode` "new") into one
  // made for it.
  function fetchCopy(ws, c) {
    return startJob("bucket-download", { ws, name: c.name, store: c.store }, { download: "auto", pill: true },
      (message) => t("Download failed: {message}", { message }));
  }
  function restoreCopy(ws, label, c, mode) {
    const into = mode === "new" ? "new" : "";
    const args = { name: label, b: when(c) };
    confirm({
      title: into ? t("Restore as a new workspace") : mode === "merge" ? t("Merge backup") : t("Restore backup"),
      message: into
        ? t("Restore the copy of \"{name}\" from {b} as a new workspace? You become its owner; invite its members again afterwards.", args)
        : mode === "merge" ? storeText.mergeQuestion(c.store, args) : storeText.replaceQuestion(c.store, args),
      confirmLabel: into ? t("Restore") : mode === "merge" ? t("Merge") : t("Replace"),
      danger: mode === "replace",
      onConfirm: () => startJob("bucket-restore", { ws, name: c.name, store: c.store, mode: into ? "replace" : mode, into }, into ? {} : { restoreInto: ws },
        (message) => t("Restore failed: {message}", { message })),
    });
  }
  function removeCopy(ws, label, c) {
    confirm({
      title: storeText.deleteTitle(c.store),
      message: storeText.deleteQuestion(c.store, { name: label, b: when(c), size_bytes: fmtBytes(c.size_bytes) }),
      confirmLabel: t("Delete"), danger: true,
      onConfirm: async () => {
        try {
          await apiJson(`${API}${copyOf(c.store, ws, c.name)}`, { method: "DELETE" });
          setStatus(storeText.deleted(c.store));
          loadCopies();
        } catch (e) { setStatus(t("Delete failed: {message}", { message: e.message })); }
      },
    });
  }
  // Several copies, each as a new workspace, in one job (Restore all…);
  // true once it started.
  function restoreMany(items) {
    return startJob("bucket-restore-many", { items }, {}, (message) => t("Restore failed: {message}", { message }));
  }

  function backUp(w, uploads) {
    return startJob("snapshot", { workspaces: [w.id], uploads, label: uploads ? "full" : "db" }, {},
      (message) => t("Backup of {name} failed: {message}", { name: w.name, message }));
  }
  // Every workspace you own, one snapshot each under the same label: one job.
  function backUpAll(uploads) {
    const targets = (mine || []).filter((w) => w.role === "owner").map((w) => w.id);
    return startJob("snapshot", { workspaces: targets, uploads, label: uploads ? "all-full" : "all-db" }, {},
      (message) => t("Backup failed: {message}", { message }));
  }

  function download(w, b) {
    // A plain navigation (or the app's fetch): the response is an attachment, so the page stays.
    // The listing's filename is the download's Content-Disposition (gamma-backup-<workspace>-<name>.zip),
    // so a host that saves the file names it as a browser does.
    const name = b.filename || `gamma-backup-${b.name}.zip`;
    saveUrl(`${API}/workspaces/${encodeURIComponent(w.id)}/backups/${encodeURIComponent(b.name)}/download`, name)
      .catch((err) => setStatus(t("Could not save {filename}: {message}", { filename: name, message: err.message })));
  }

  function restore(w, b, mode) {
    const merging = mode === "merge";
    confirm({
      title: merging ? t("Merge backup") : t("Restore backup"),
      message: merging
        ? t("Merge the snapshot from {b} into \"{name}\"? Pages and chats it has that the workspace lacks are added; everything already there is kept.", { b: when(b), name: w.name })
        : t("Restore \"{name}\" to the snapshot from {b}? ALL of its current pages and chats are REPLACED by the snapshot's. Files the snapshot holds come back; files only the current pages use are cleaned up later. The current state is saved first as a \"Before restore\" snapshot, so you can go back.", { name: w.name, b: when(b) }),
      confirmLabel: merging ? t("Merge") : t("Replace"),
      danger: !merging,
      // A job: once it is done in the open workspace this tab reloads (App's
      // onJobFinished); elsewhere the list reloads with its "Before restore" snapshot.
      onConfirm: () => startJob("restore-snapshot", { ws: w.id, name: b.name, mode }, { restoreInto: w.id },
        (message) => (merging ? t("Merge failed: {message}", { message }) : t("Restore failed: {message}", { message }))),
    });
  }

  function remove(w, b) {
    confirm({
      title: T("Delete backup"),
      message: t("Delete the snapshot of \"{name}\" from {b} ({size_bytes})? This can't be undone.", { name: w.name, b: when(b), size_bytes: fmtBytes(b.size_bytes) }),
      confirmLabel: t("Delete"), danger: true,
      onConfirm: async () => {
        try {
          await apiJson(`${API}/workspaces/${encodeURIComponent(w.id)}/backups/${encodeURIComponent(b.name)}`, { method: "DELETE" });
          setStatus(t("Backup deleted."));
          loadList(w.id);
        } catch (e) { setStatus(t("Delete failed: {message}", { message: e.message })); }
      },
    });
  }

  // The browser's place: the workspace shown (the open one until another is
  // picked), the snapshot picked in each (none picked: its newest), and the
  // filters, set for the workspace shown alone.
  const spaces = mine ? browsable(mine, isAdmin ? copyGroups : []) : [];
  const [chosen, setChosen] = React.useState(null);
  const wsId = spaces.some((s) => s.id === chosen) ? chosen : firstSpace(spaces, workspace?.id);
  const [picked, setPicked] = React.useState({});
  const pick = (ws, name) => setPicked((prev) => ({ ...prev, [ws]: name }));
  const [filter, setFilter] = React.useState({ ws: null, ...NO_FILTER });
  // A task's Last run leads to the newest snapshot it took, the filters
  // cleared so that it shows.
  function showRun(task) {
    let found = null;
    for (const w of mine || []) {
      for (const b of listOf(w.id)?.backups || []) {
        if (b.task_id === task.id && (!found || b.created_at > found.b.created_at)) found = { w, b };
      }
    }
    if (!found) return;
    setChosen(found.w.id);
    setFilter({ ws: null, ...NO_FILTER });
    pick(found.w.id, found.b.name);
    nav?.go("backups", t("Saved snapshots"));
  }

  const actions = { download, restore, remove, backUp, backUpAll, fetchCopy, restoreCopy, removeCopy, restoreMany };
  const owned = (mine || []).filter((w) => w.role === "owner");
  return (
    <>
      <PaneHead icon={DatabaseIcon} title={t("Backups")} help="backups">{t("Server-kept snapshots and the tasks that take them")}</PaneHead>
      {!mine && !error ? <Empty icon={DatabaseIcon} loading>{t("Loading…")}</Empty> : null}
      {error ? <Empty icon={DatabaseIcon}>{t("Backups unavailable — {error}", { error: error })}</Empty> : null}
      {mine ? (
        <>
          <Section title={t("Saved snapshots")} plain>
            {shared.map((job) => <TaskBlock key={job.id} task={job} tasks={tasks} />)}
            <SnapshotBrowser spaces={spaces} wsId={wsId} onWs={setChosen} picked={picked} onPick={pick}
              filter={filter} onFilter={setFilter} openId={workspace?.id} listOf={listOf} onRetry={loadList} owned={owned}
              backupTasks={backupTasks} runningFor={runningFor} tasks={tasks}
              isAdmin={isAdmin} at={at} actions={actions} restoring={running.some((job) => job.kind === "copies-restore")} />
          </Section>
          <BackupTasks workspaces={mine} stores={at} confirm={confirm} onRefresh={loadList}
            onRan={anyStore ? loadCopies : undefined} onShowRun={showRun} />
          {isAdmin ? <BackupDestinations setStatus={setStatus} confirm={confirm} held={held} onReload={loadCopies} /> : null}
        </>
      ) : null}
    </>
  );
}

// Server › Data safety's server backups: the whole data directory's
// snapshots on the same timeline as a workspace's, the selected one's detail
// beside it (Download, Delete, and the command that rolls the server back
// to it). The section's card takes `rows`: Server backups (Back up now,
// Everything or Databases only; a sentence of its own while there is no
// snapshot) and Off-site copies, which leads to Backups › Backup
// destinations (useSettingsNav), where copies off this disk are set up;
// `timeline`, while there is a snapshot or one under way, is the widget of
// the plain section after the card (Server › Server snapshots).
export function useServerBackups({ setStatus, confirm, tasks }) {
  const nav = useSettingsNav();
  const onBucket = nav?.has("backups") ? () => nav.go("backups", t("Backup destinations")) : null;
  // the Server pane's read (settingsReads.js), newest first
  const { data, error: readError, reload } = useSettingsRead("/admin/backups");
  const items = data ? serverItems(data.backups || []) : null;
  const [ownError, setError] = React.useState("");
  const error = ownError || (!data ? readError : "");
  const refresh = React.useCallback(() => {
    reload().catch((e) => setError(e.message));
  }, [reload]);
  // A snapshot is a background job (server-backup): it tops the timeline
  // and shows in Background tasks, and the list reloads once it ends.
  const job = tasks.jobs.find((j) => j.kind === "server-backup" && isActive(j)) || null;
  const busy = Boolean(job);
  useJobEnd(tasks, ["server-backup"], refresh);
  const [picked, setPicked] = React.useState(undefined); // undefined: the newest; null: none (folded)
  const selected = picked === null ? null : items?.find((b) => b.name === picked)?.name ?? items?.[0]?.name ?? null;
  const item = items?.find((b) => b.name === selected) || null;

  async function create(uploads) {
    setError("");
    try {
      await tasks.start("server-backup", { label: uploads ? "full" : "db", uploads });
    } catch (e) {
      setError(e.message);
      setStatus(t("Backup failed: {message}", { message: e.message }));
    }
  }

  function download(b) {
    // A plain navigation (or the app's fetch): the response is an attachment, so the page stays.
    const name = `gamma-backup-${b.name}.zip`;
    saveUrl(`${API}/admin/backups/${encodeURIComponent(b.name)}/download`, name)
      .catch((err) => setStatus(t("Could not save {filename}: {message}", { filename: name, message: err.message })));
  }

  function remove(b) {
    confirm({
      title: T("Delete backup"),
      message: t("Delete the snapshot {name} ({size_bytes})? This can't be undone.", { name: b.name, size_bytes: fmtBytes(b.size_bytes) }),
      confirmLabel: t("Delete"),
      danger: true,
      onConfirm: async () => {
        try {
          await apiJson(`${API}/admin/backups/${encodeURIComponent(b.name)}`, { method: "DELETE" });
          setStatus(t("Deleted {name}.", { name: b.name }));
          refresh();
        } catch (e) { setError(e.message); }
      },
    });
  }

  const when = (b) => fmtWhen(b.created_at, b.name);
  const at = (b) => b.at;
  const words = (tone) => (tone === "warn" ? t("Before an upgrade") : TONE_WORDS[tone]());
  const tones = [...new Set((items || []).map(serverTone))];
  const full = item ? fmtFull(item.at) : null;
  const detail = item ? (
    <TimelinePanel title={full.date || item.name} hint={full.time}
      facts={[
        [t("Kind"), <span key="kind" className="snapKind"><TimelineDot tone={serverTone(item)} />{serverTitle(item)}</span>],
        [t("Contents"), item.uploads ? tn("Everything · {n} uploaded file", "Everything · {n} uploaded files", item.upload_files || 0)
          : t("Databases only · no PDFs or images")],
        [t("Databases"), tn("{n} database file", "{n} database files", (item.files || []).length)],
        item.schema_version != null && [t("Schema"), t("v{version}", { version: item.schema_version })],
        [t("Size"), fmtBytes(item.size_bytes)],
      ]}
      actions={(
        <>
          <button type="button" className="uiBtn sm" title={t("Download as a zip")} onClick={() => download(item)}>
            <DownloadIcon size={14} />{t("Download")}
          </button>
          <button type="button" className="uiBtn sm iconSq danger snapDelete" title={t("Delete this snapshot")}
            aria-label={t("Delete the snapshot from {date}", { date: when(item) })} disabled={busy} onClick={() => remove(item)}>
            <Trash2Icon size={16} />
          </button>
        </>
      )}>
      {item.damaged.length ? <FormNotice>{t("Damaged database: {files}.", { files: item.damaged.join(", ") })}</FormNotice> : null}
      {/* Rolling back is a stopped-server operation, so it is a command, not a button. */}
      <div className="snapRollback">
        <span className="settingDesc">{t("To roll back to it, stop the server and run")}</span>
        <CopyField label={t("To roll back to it, stop the server and run")} value={`manage.py backups --restore ${item.name}`}
          action={t("Copy the command")} />
      </div>
    </TimelinePanel>
  ) : null;

  const rows = <>
    <Row icon={HistoryIcon} label={t("Server backups")}
      hint={items && !items.length ? t("None yet; the server takes one before every data upgrade")
        : t("The whole data directory's snapshots, taken by hand and before every upgrade")}>
      <ActionMenu
        label={t("Back up now")} icon={PlusIcon} disabled={busy}
        items={[
          { icon: HardDriveIcon, label: T("Everything"), title: T("Databases plus every uploaded PDF and image — a complete copy of the data directory"),
            onClick: () => create(true) },
          { icon: DatabaseIcon, label: T("Databases only"), title: T("Every account's and workspace's database — small and quick; uploaded PDFs are not copied"),
            onClick: () => create(false) },
        ]}
      />
    </Row>
    {error ? (
      <FormNotice>
        {error}
        {!data ? <>{" "}<button type="button" className="uiBtn sm" onClick={() => { setError(""); refresh(); }}>{t("Try again")}</button></> : null}
      </FormNotice>
    ) : null}
    {/* What keeps a copy off this disk is a backup destination, in Backups. */}
    {onBucket ? (
      <Row icon={CloudIcon} label={t("Off-site copies")} hint={t("Server snapshots stay on this disk; a destination keeps copies elsewhere")}
        title={t("A server snapshot stays in the data directory, so a lost disk takes it along. The backup destinations in Backups (Google Drive, OneDrive, a bucket) hold the snapshots backup tasks send them; with GAMMA_S3_BUCKET in the server's environment, the bucket also gets a copy of every database and uploaded file.")}>
        <button type="button" className="uiBtn sm" title={t("Open Settings → Backups → Backup destinations")} onClick={onBucket}>
          {t("Backup destinations")}<ChevronRightIcon size={14} />
        </button>
      </Row>
    ) : null}
  </>;
  const list = (
    <Timeline label={t("Server backups")} items={items || []} keyOf={(b) => b.name} groupOf={byMonth(at)} dayOf={dayColumn(at)}
      selected={selected} onSelect={setPicked}
      dot={(b) => ({ tone: serverTone(b), title: words(serverTone(b)) })}
      renderLine={(b) => (
        <TimelineLine time={lineTime(b.at)} title={serverTitle(b)}
          hint={b.schema_version != null ? t("schema v{version}", { version: b.schema_version }) : null}
          marks={<SnapshotMarks uploads={b.uploads} damaged={b.damaged} />} meta={fmtBytes(b.size_bytes)} />
      )}
      onLineKeyDown={(event, b) => {
        if ((event.key === "Delete" || event.key === "Backspace") && !busy) { event.preventDefault(); remove(b); }
      }}
      pending={job ? <TaskBlock task={job} tasks={tasks} /> : null}
      count={items?.length ? { shown: items.length, total: items.length, label: tn("{n} snapshot", "{n} snapshots", items.length) } : null}
      foot={tones.length > 1 ? <TimelineLegend items={tones.map((tone) => [tone, words(tone)])} /> : null} />
  );
  // No snapshot yet: the row says so, and a first one under way shows alone.
  const timeline = items?.length ? (
    <TimelineDetail label={t("Server snapshot")} detail={detail} detailKey={selected} empty={t("Pick a snapshot to see what it holds.")}>
      {list}
    </TimelineDetail>
  ) : job ? list : null;
  return { rows, timeline };
}
