// Settings → Backups › Saved snapshots (docs/dev/settings.md "Snapshots and
// restores as background jobs"): one workspace's history at a time. A
// selector of the workspaces (SearchSelect: yours, those shared with you,
// and for an admin those only the backup destinations' copies know), the
// one Back up menu beside it (the workspace shown, and every workspace the
// account owns); a timeline (Timeline.jsx) of its snapshots, one line
// each — the day where it changes, a dot by kind, the time, the task's
// name or Manual or Before restore, small marks (databases only, a
// warning, a glyph per store holding a copy) and the size — filtered by
// kind (its chips carry their lines' dots: they are the legend), to the
// damaged ones, and by where it is kept, each only where that would filter
// something; and the selected snapshot's detail beside it, with every
// action this account may take on it. A job holding the workspace tops the
// timeline. What a snapshot is, and the merge of the server's snapshots
// with the stores' copies by name, is snapshotTimeline.js; the pane's
// reads, jobs, actions, selection and filters are SettingsBackups.jsx's.
import React from "react";
import { fmtBytes } from "../shared/lib/utils";
import { ActionMenu, MenuSelect } from "../shared/ui/Menus";
import { AlertCircleIcon, CloudIcon, CopyIcon, DatabaseIcon, DownloadIcon, GlobeIcon, HardDriveIcon, HistoryIcon,
  ImportIcon, PlusIcon, Trash2Icon, UserIcon, UsersIcon } from "../shared/ui/Icons";
import { MorphText } from "../shared/ui/MotionWidgets";
import { Empty, FormNotice, Segmented } from "./SettingsKit";
import { DialogButtons, SubDialog } from "./DialogKit";
import { SearchSelect } from "./SearchSelect.jsx";
import { Timeline, TimelineDetail, TimelineDot, TimelineLine, TimelinePanel } from "./Timeline.jsx";
import { byMonth, dayColumn, lineTime } from "./timelineGroups.js";
import { STORE, storeText } from "./backupStores.js";
import { STORE_ICON } from "./BackupDestinations";
import { focusTask } from "./BackupTasks";
import { MANUAL_LABELS, NO_FILTER, TONE_WORDS, damagedChoice, fmtDay, fmtFull, fmtWhen, keptChoices, kindChoices, knowsLocal,
  manualCount, matchesFilter, paneJob, snapshotItems, taskOf, titleOf, toneOf } from "./snapshotTimeline.js";
import { TaskBlock } from "../tasks/TasksTray";
import { taskTitle } from "../tasks/taskKinds.js";
import { T, t, tn } from "../shared/i18n/i18n.js";
import "./snapshotBrowser.css";

// The selector's groups, in their order (snapshotTimeline.js browsable).
const GROUPS = {
  mine: () => t("Your workspaces"), shared: () => t("Shared with you"),
  others: () => t("Other accounts' copies"), cloud: () => t("Only in the cloud"),
};
const spaceIcon = (space) => (!space.workspace ? CloudIcon : space.workspace.personal ? UserIcon
  : space.workspace.access === "public" ? GlobeIcon : UsersIcon);
const nameOf = (space) => space.name || t("Unnamed workspace");
// The kind filter's words (snapshotTimeline.js kindChoices), and the dot
// each kind's chip carries, its lines' (toneOf): the chips are the
// timeline's legend. A damaged line's red ring is the Damaged chip's; one
// kept only off this server says so in its words.
const KIND_WORDS = {
  all: () => t("All"), automatic: () => t("Automatic"), manual: () => t("Manual"), restore: () => t("Before restore"),
};
const KIND_DOTS = {
  automatic: () => <TimelineDot tone="hollow" />, manual: () => <TimelineDot tone="accent" />, restore: () => <TimelineDot tone="warn" />,
};
// The timeline's bound: a little under the kit's, so the next section's
// head shows under it on a laptop's screen.
const BOX_HEIGHT = "min(calc(420px * var(--ui-scale, 1)), 45dvh)";
// Kept in's places (keptChoices).
const placeWords = (place) => (place === "any" ? t("Anywhere") : place === "here" ? t("This server")
  : place === "off" ? t("Only off this server") : STORE[place].title());

// A line's small glyphs after its title: databases only, and a warning for
// a damaged database or files that were missing; each says its words to a
// screen reader (and to a test reading the line's text). Server backups'
// lines too.
export function SnapshotMarks({ uploads, damaged = [], missing = 0 }) {
  return (
    <>
      {uploads === false ? (
        <span className="snapMark" title={t("Databases only: no PDFs or images")}>
          <DatabaseIcon size={14} /><span className="srOnly">{t("databases only")}</span>
        </span>
      ) : null}
      {damaged.length || missing ? (
        <span className="snapMark warn" title={damaged.length ? t("damaged database: {files}", { files: damaged.join(", ") })
          : tn("{n} file was missing", "{n} files were missing", missing)}>
          <AlertCircleIcon size={14} /><span className="srOnly">{damaged.length ? t("damaged") : t("files missing")}</span>
        </span>
      ) : null}
    </>
  );
}

// One glyph per backup destination holding a copy ("in the bucket").
function StoreMarks({ item }) {
  return item.held.map((store) => {
    const Icon = STORE_ICON[store];
    return (
      <span key={store} className="snapMark" title={storeText.heldTitle(store)}>
        <Icon size={14} /><span className="srOnly">{storeText.held(store)}</span>
      </span>
    );
  });
}

// What a line says after its title: where a copy only off this server is
// (where that is known: `local`, knowsLocal), and who took a snapshot of a
// shared workspace.
function lineHint(item, space, local) {
  if (!item.local) return !local ? null : item.held.length === 1 ? storeText.only(item.held[0]) : storeText.onlyOff();
  if (item.by && space.workspace && !space.workspace.personal && item.kind !== "automatic") return t("by {name}", { name: item.by });
  return null;
}

// `spaces` the workspaces offered (snapshotTimeline.js browsable), `wsId`
// the one shown and `onWs(id)`; `picked` {ws: the snapshot picked there,
// null none, absent its newest} and `onPick(ws, name)`; `filter` {ws,
// kind, kept} (set for that workspace alone) and `onFilter(next)`;
// `listOf(id)` a workspace's listing ({backups, max}, {backups: [], error},
// undefined while it is read) and `onRetry(id)`; `owned` the workspaces the
// account owns (Back up's every workspace); `backupTasks` the tasks (their
// names); `runningFor(id)` the job holding a workspace, `tasks` the jobs'
// store (TaskBlock); `at` where each store is; `actions` the pane's
// (SettingsBackups.jsx); `restoring` while a Restore all runs.
export function SnapshotBrowser({ spaces, wsId, onWs, picked, onPick, filter, onFilter, openId, listOf, onRetry, owned,
  backupTasks, runningFor, tasks, isAdmin, at, actions, restoring }) {
  const [choosing, setChoosing] = React.useState(false);
  const lastAt = React.useRef(new Map()); // ws → where its selection was, for a neighbour once it is deleted
  const space = spaces.find((s) => s.id === wsId) || null;
  const ws = space?.workspace || null;
  const owner = ws?.role === "owner";
  const list = ws ? listOf(ws.id) : null;
  const loading = !!ws && list === undefined;
  const listed = !ws || (!!list && !list.error);
  const local = knowsLocal(space, list);
  const all = space ? snapshotItems(list?.backups || [], space.copies) : [];

  // The filters, each shown only where it would filter something, and set
  // for the workspace shown alone.
  const f = filter.ws === wsId ? filter : { ws: wsId, ...NO_FILTER };
  const setF = (patch) => onFilter({ ...f, ...patch });
  const kinds = kindChoices(all);
  const damaged = damagedChoice(all);
  const places = isAdmin ? keptChoices(all, local) : [];
  const shown = {
    kind: kinds.some(([kind]) => kind === f.kind) ? f.kind : "all", kept: places.includes(f.kept) ? f.kept : "any",
    damaged: !!damaged && !!f.damaged,
  };
  const items = all.filter((i) => matchesFilter(i, shown));

  // The selection: the one picked while it is there, its neighbour once it
  // is gone (then picked by its name, so a later change to the list does
  // not move it), else the newest; none once a narrow pane's line folded it.
  const want = space ? picked[space.id] : undefined;
  const gone = want != null && listed && !all.some((i) => i.name === want);
  let sel = null;
  if (want !== null && items.length) {
    if (want !== undefined && items.some((i) => i.name === want)) sel = want;
    else if (gone) sel = items[Math.min(lastAt.current.get(wsId) ?? 0, items.length - 1)].name;
    else sel = items[0].name;
  }
  if (sel) lastAt.current.set(wsId, items.findIndex((i) => i.name === sel));
  React.useEffect(() => {
    if (gone && sel) onPick(wsId, sel);
  }, [gone, sel, wsId]); // eslint-disable-line react-hooks/exhaustive-deps
  const item = items.find((i) => i.name === sel) || null;

  const job = space ? runningFor(space.id) : null;
  const max = list?.max || 0;
  const manual = list && !list.error ? manualCount(list.backups) : 0;
  const full = owner && max > 0 && manual >= max;
  const capSentence = t("This workspace holds its maximum of {max} manual snapshots — delete one to take another. Automatic backups have their own retention.", { max });
  const blocked = job ? t("A backup or restore of this workspace is under way.") : full ? capSentence : "";

  const options = spaces.map((s) => {
    const sList = s.workspace ? listOf(s.id) : null;
    const sItems = snapshotItems(sList?.backups || [], s.copies);
    const latest = sItems[0]?.at || "";
    const sDamaged = sItems.filter((i) => i.damaged.length).length;
    const sManual = sList && !sList.error ? manualCount(sList.backups) : 0;
    const sFull = s.kind === "mine" && sList?.max > 0 && sManual >= sList.max;
    const busy = !!runningFor(s.id);
    // What is wrong is said in words beside its dot: a damaged snapshot
    // (the timeline's Damaged filter finds it), a list that cannot be read.
    const detail = sList === undefined ? "" : sList?.error ? t("can't be read")
      : [String(sItems.length), sDamaged ? t("{n} damaged", { n: sDamaged }) : latest ? fmtDay(latest) : ""].filter(Boolean).join(" · ");
    return {
      value: s.id, label: nameOf(s), icon: spaceIcon(s), group: GROUPS[s.kind](), detail,
      status: busy ? "busy" : sList?.error || sDamaged ? "danger" : sFull ? "warn" : null,
      statusTitle: busy ? t("A backup or restore is under way") : sList?.error ? t("Could not read the snapshots: {message}", { message: sList.error })
        : sDamaged ? tn("{n} snapshot is damaged", "{n} snapshots are damaged", sDamaged)
          : sFull ? t("{n} of {max} manual snapshots", { n: sManual, max: sList.max }) : "",
      title: [tn("{n} snapshot", "{n} snapshots", sItems.length), latest ? t("latest {date}", { date: fmtWhen(latest) }) : "",
        s.id === openId ? t("open") : ""].filter(Boolean).join(" · "),
      keywords: s.workspace ? [s.workspace.personal ? t("personal") : t("shared")] : [],
    };
  });

  // Back up: the workspace shown (its owner), then every workspace the
  // account owns (one job) while it owns several; each Everything or
  // Databases only, a row held while a job holds what it would back up.
  const allBusy = owned.some((w) => runningFor(w.id)) ? t("A backup or restore is under way") : "";
  const thisRows = owner ? [
    { icon: HardDriveIcon, label: T("Everything"), title: blocked || T("Databases plus every uploaded PDF and image — a complete copy"),
      disabled: Boolean(blocked), onClick: () => actions.backUp(ws, true) },
    { icon: DatabaseIcon, label: T("Databases only"), title: blocked || T("Notes, chats and indexes — small and quick; uploaded PDFs are not copied"),
      disabled: Boolean(blocked), onClick: () => actions.backUp(ws, false) },
  ] : [];
  const allRows = owned.length > 1 ? [
    { icon: HardDriveIcon, label: T("Everything"), title: allBusy || T("One complete snapshot per workspace you own"),
      disabled: Boolean(allBusy), onClick: () => actions.backUpAll(true) },
    { icon: DatabaseIcon, label: T("Databases only"), title: allBusy || T("One small snapshot per workspace you own — no uploaded PDFs"),
      disabled: Boolean(allBusy), onClick: () => actions.backUpAll(false) },
  ] : [];
  // Each part under its heading where it is not the workspace shown alone.
  const backUps = [...(thisRows.length && allRows.length ? [{ heading: nameOf(space) }] : []), ...thisRows,
    ...(allRows.length ? [{ heading: tn("All {n} workspace", "All {n} workspaces", owned.length) }] : []), ...allRows];
  const held = backUps.every((row) => row.heading || row.disabled);

  const missing = spaces.filter((s) => s.kind === "cloud");
  const toolbar = (
    <div className="snapBar">
      <SearchSelect label={t("Workspace")} value={wsId} onChange={onWs} options={options} placeholder={t("Search workspaces…")}
        groups={[GROUPS.mine(), GROUPS.shared(), GROUPS.others(), GROUPS.cloud()]} />
      {backUps.length ? (
        <span className="snapBarAction" title={held ? (thisRows.length ? blocked : allBusy) : undefined}>
          <ActionMenu label={t("Back up")} icon={PlusIcon} disabled={held} items={backUps} />
        </span>
      ) : null}
    </div>
  );

  // The timeline's head: the filters that filter something, on one line
  // where the box has room (snapshotBrowser.css: a narrow one keeps the
  // kinds' dots and counts, their words in each chip's name and title).
  // The kinds are one choice, at the head's start; Damaged, a state, and
  // Kept in narrow whichever is picked, at its end (as a log's level and
  // its filter field stand).
  const head = kinds.length || damaged || places.length ? (
    <div className="snapFilters">
      {kinds.length ? (
        <Segmented value={shown.kind} onChange={(kind) => setF({ kind })}
          options={kinds.map(([kind, n]) => [kind, KIND_WORDS[kind](), KIND_DOTS[kind] || null, null, n])} />
      ) : null}
      {damaged || places.length ? (
        <span className="snapNarrow">
          {damaged ? (
            <button type="button" className={`uiBtn sm danger${shown.damaged ? " on" : ""}`} aria-pressed={shown.damaged}
              title={t("Only the damaged snapshots")} onClick={() => setF({ damaged: !shown.damaged })}>
              <TimelineDot tone="danger" />{tn("{n} damaged", "{n} damaged", damaged)}
            </button>
          ) : null}
          {places.length ? (
            <MenuSelect label={t("Kept in")} value={shown.kept} onChange={(kept) => setF({ kept })}
              display={t("Kept in: {place}", { place: placeWords(shown.kept) })}
              options={places.map((place) => [place, placeWords(place)])} />
          ) : null}
        </span>
      ) : null}
    </div>
  ) : null;
  const toneOfLine = (i) => toneOf(i, local);
  // The foot: the size here at its start, the manual slots at its end (on
  // S1 and E1); the total is the All chip's, said here only where no kind
  // is offered (or nothing else is).
  const bytes = all.reduce((n, i) => n + (i.local ? i.size : 0), 0);
  const size = bytes ? fmtBytes(bytes) : "";
  const slots = all.length && owner && max ? t("{n} of {max} manual slots used", { n: manual, max }) : "";
  const countLabel = [...(kinds.length && (size || slots) ? [] : [tn("{n} snapshot", "{n} snapshots", all.length)]), size]
    .filter(Boolean).join(" · ");
  const stamp = (i) => i.at;
  const empty = loading ? <Empty icon={HistoryIcon} loading>{t("Loading…")}</Empty>
    : !all.length ? <Empty icon={HistoryIcon}>{owner || !ws ? t("No snapshots yet.") : t("No snapshots yet — only an owner takes them.")}</Empty>
      : (
        <Empty icon={HistoryIcon}>
          {t("No snapshot matches these filters.")}{" "}
          <button type="button" className="uiBtn sm" onClick={() => setF(NO_FILTER)}>{t("Show all")}</button>
        </Empty>
      );
  // A job the pane shows once, above (paneJob, SettingsBackups.jsx): here
  // only its name, on the turning dot.
  const pending = job ? (paneJob(job) ? <span className="settingDesc">{taskTitle(job)}</span>
    : <TaskBlock task={job} tasks={tasks} />) : null;

  const detail = item && space ? (
    <SnapshotDetail item={item} space={space} local={local} backupTasks={backupTasks} isAdmin={isAdmin} at={at}
      busy={Boolean(job)} actions={actions} />
  ) : null;

  if (!spaces.length) return <Empty icon={HistoryIcon}>{t("No workspaces to back up yet.")}</Empty>;
  return (
    <div className="snapBrowser">
      {toolbar}
      {isAdmin && missing.length ? (
        <FormNotice tone="info" className="snapNotice">
          <span>
            {tn("{n} workspace is only in the cloud", "{n} workspaces are only in the cloud", missing.length)}
            {" · "}{t("This server doesn't have them: a lost disk, or deleted here")}
          </span>
          <span className="snapNoticeBtns">
            {space?.kind !== "cloud" ? <button type="button" className="uiBtn sm" onClick={() => onWs(missing[0].id)}>{t("Show")}</button> : null}
            {/* (one primary at a time: a cloud workspace's own Restore as a new workspace… is it while one is shown) */}
            <button type="button" className={`uiBtn sm${space?.kind === "cloud" ? "" : " primary"}`} disabled={restoring}
              onClick={() => setChoosing(true)}>{t("Restore all…")}</button>
          </span>
        </FormNotice>
      ) : null}
      {list?.error ? (
        <FormNotice>
          {t("Could not read the snapshots: {message}", { message: list.error })}{" "}
          <button type="button" className="uiBtn sm" onClick={() => onRetry(ws.id)}>{t("Try again")}</button>
        </FormNotice>
      ) : null}
      {full ? <FormNotice tone="warn">{capSentence}</FormNotice> : null}
      {list?.error && !all.length ? null : (
        <TimelineDetail label={t("Snapshot")} detail={detail} detailKey={sel ? `${wsId}/${sel}` : null}
          empty={t("Pick a snapshot to see what it holds.")}>
          <Timeline label={t("Snapshots of {name}", { name: space ? nameOf(space) : "" })} items={items} keyOf={(i) => i.name} scope={wsId}
            groupOf={byMonth(stamp)} dayOf={dayColumn(stamp)} selected={sel} onSelect={(key) => onPick(wsId, key)}
            dot={(i) => ({ tone: toneOfLine(i), title: TONE_WORDS[toneOfLine(i)]() })}
            renderLine={(i) => (
              <TimelineLine time={lineTime(i.at)} title={titleOf(i, backupTasks)} hint={lineHint(i, space, local)} meta={fmtBytes(i.size)}
                marks={<><SnapshotMarks uploads={i.uploads} damaged={i.damaged} missing={i.missing} /><StoreMarks item={i} /></>} />
            )}
            onLineKeyDown={(event, i) => {
              // Delete asks to delete a snapshot kept in one place; Enter on
              // the selected line goes on to its actions.
              if (event.key === "Delete" || event.key === "Backspace") {
                const places = deletions(i, space, isAdmin, actions);
                if (places.length === 1) { event.preventDefault(); places[0].onClick(); }
              } else if (event.key === "Enter" && i.name === sel) {
                const panel = document.getElementById(event.target.getAttribute("aria-controls") || "");
                const first = panel?.querySelector(".tlPanelActions button:not(:disabled)");
                if (first) { event.preventDefault(); first.focus(); }
              }
            }}
            pending={pending} head={head} count={all.length ? { shown: items.length, total: all.length, label: countLabel } : null}
            foot={slots || null} maxHeight={BOX_HEIGHT}
            empty={empty} />
        </TimelineDetail>
      )}
      {choosing ? (
        <RestoreAllDialog missing={missing} onClose={() => setChoosing(false)}
          onStart={async (chosen) => {
            const ok = await actions.restoreMany(chosen.map((s) => ({
              ws: s.id, name: s.copies[0].name, store: s.copies[0].store, label: nameOf(s),
            })));
            if (ok) setChoosing(false);
            return ok;
          }} />
      ) : null}
    </div>
  );
}

// Where a snapshot may be deleted from, by this account: this server (its
// owners), each store holding a copy (admins). Each {label, aria, title,
// onClick}, the button's or the menu row's.
function deletions(item, space, isAdmin, actions) {
  const ws = space.workspace;
  const date = fmtWhen(item.at, item.name);
  const out = [];
  if (item.local && ws?.role === "owner") {
    out.push({ label: t("Delete from this server…"), aria: t("Delete the snapshot from {date}", { date }), title: t("Delete this snapshot"),
      onClick: () => actions.remove(ws, item.local) });
  }
  if (isAdmin) {
    for (const store of item.held) {
      out.push({ label: storeText.deleteFrom(store), aria: storeText.deleteLabel(store, date), title: storeText.deleteButton(store),
        onClick: () => actions.removeCopy(space.id, nameOf(space), item.copies[store]) });
    }
  }
  return out;
}

// The selected snapshot: when exactly, what it is (a task's links to that
// task's row), what it holds, its size, who took it, where it is kept, what
// is wrong with it; then Download, Restore and Delete as this account may.
function SnapshotDetail({ item, space, local, backupTasks, isAdmin, at, busy, actions }) {
  const ws = space.workspace; // null: a workspace only the stores' copies know
  const owner = ws?.role === "owner";
  const label = nameOf(space);
  const b = item.local;
  const copy = item.held.length ? item.copies[item.held[0]] : null;
  const task = item.kind === "automatic" ? taskOf(item, backupTasks) : null;
  const tone = toneOf(item, local);
  const when = fmtFull(item.at);

  const kind = (
    <span className="snapKind">
      <TimelineDot tone={tone} />
      {item.kind === "automatic" ? (
        <span>
          {t("Automatic")}{" · "}
          {task ? <button type="button" className="crumbBtn snapLink" title={t("Show the task")} onClick={() => focusTask(task.id)}>{task.name}</button>
            : t("its task was deleted")}
        </span>
      ) : item.kind === "restore" ? <span>{t("Before restore")}{" · "}{t("the newest 3 are kept")}</span>
        : <span>{t("Manual")}{MANUAL_LABELS.has(item.label) ? null : <>{" · "}{item.label}</>}</span>}
    </span>
  );
  const places = (
    <span className="snapPlaces">
      {b ? <span><HardDriveIcon size={14} />{t("This server")}</span> : null}
      {item.held.map((store) => {
        const Icon = STORE_ICON[store];
        return (
          <span key={store}>
            <Icon size={14} />{STORE[store].title()}
            {at[store] ? <span className="settingDesc">{at[store]}</span> : null}
          </span>
        );
      })}
    </span>
  );

  // Restore: in place from the server's snapshot (Replace for owners, Merge
  // for every editor), and for an admin from a store's copy (in place, or
  // as a new workspace beside it). A damaged snapshot cannot be restored.
  const restores = [];
  if (b && ws && ws.role !== "viewer") {
    if (owner) {
      restores.push({ icon: ImportIcon, label: T("Replace…"), title: T("Put the workspace back exactly as it was in this snapshot"), danger: true,
        onClick: () => actions.restore(ws, b, "replace") });
    }
    restores.push({ icon: PlusIcon, label: T("Merge…"), title: T("Add what the snapshot has and the workspace lacks"), onClick: () => actions.restore(ws, b, "merge") });
  }
  if (isAdmin && copy && space.kind !== "cloud") {
    if (!b) {
      restores.push(
        { icon: ImportIcon, label: T("Replace…"), title: T("Put the workspace back exactly as it was in this snapshot"), danger: true,
          onClick: () => actions.restoreCopy(space.id, label, copy, "replace") },
        { icon: PlusIcon, label: T("Merge…"), title: T("Add what the snapshot has and the workspace lacks"), onClick: () => actions.restoreCopy(space.id, label, copy, "merge") },
      );
    }
    restores.push({ icon: CopyIcon, label: T("As a new workspace…"), title: T("Make a workspace of this copy beside the one here, with you as its owner"),
      onClick: () => actions.restoreCopy(space.id, label, copy, "new") });
  }
  const unrestorable = item.damaged.length ? t("A damaged snapshot can't be restored.") : busy ? t("A backup or restore of this workspace is under way.") : "";
  const removals = deletions(item, space, isAdmin, actions);

  return (
    <TimelinePanel title={when.date || item.name} hint={when.time}
      facts={[
        [t("Kind"), kind],
        item.uploads !== null && [t("Contents"), item.uploads ? tn("Everything · {n} uploaded file", "Everything · {n} uploaded files", item.files)
          : t("Databases only · no PDFs or images")],
        [t("Size"), fmtBytes(item.size)],
        item.by && [t("Taken by"), item.by],
        [t("Kept on"), places],
      ]}
      actions={(
        <>
          {/* The safe actions first, Delete last at the line's end: wrapped, it goes to the next line's end. */}
          {b || copy ? (
            <button type="button" className="uiBtn sm" title={t("Download as a zip")}
              onClick={() => (b ? actions.download(ws, b) : actions.fetchCopy(space.id, copy))}>
              <DownloadIcon size={14} />{t("Download")}
            </button>
          ) : null}
          {space.kind === "cloud" && copy ? (
            <button type="button" className="uiBtn sm primary" disabled={busy} title={t("Make a workspace of this copy, with you as its owner")}
              onClick={() => actions.restoreCopy(space.id, label, copy, "new")}>
              <ImportIcon size={14} />{t("Restore as a new workspace…")}
            </button>
          ) : null}
          {restores.length ? (
            <span className="snapBarAction" title={unrestorable || undefined}>
              <ActionMenu label={t("Restore")} icon={ImportIcon} disabled={Boolean(unrestorable)} items={restores} />
            </span>
          ) : null}
          {removals.length === 1 ? (
            <button type="button" className="uiBtn sm iconSq danger snapDelete" title={removals[0].title} aria-label={removals[0].aria}
              onClick={removals[0].onClick}>
              <Trash2Icon size={16} />
            </button>
          ) : removals.length ? (
            <span className="snapDelete">
              <ActionMenu label={t("Delete…")} icon={Trash2Icon} iconOnly
                items={removals.map((p) => ({ icon: Trash2Icon, label: p.label, title: p.aria, danger: true, onClick: p.onClick }))} />
            </span>
          ) : null}
        </>
      )}>
      {item.damaged.length ? (
        <FormNotice>{t("Damaged database: {files}. It can't be restored.", { files: item.damaged.join(", ") })}</FormNotice>
      ) : null}
      {item.missing ? <FormNotice tone="warn">{tn("{n} file was missing", "{n} files were missing", item.missing)}</FormNotice> : null}
    </TimelinePanel>
  );
}

// The workspaces only the stores have, each from its newest copy, picked
// before they come back (one job, Restore all…). `missing`: those spaces
// (snapshotTimeline.js browsable, kind "cloud"), their copies newest first.
function RestoreAllDialog({ missing, onStart, onClose }) {
  const [picked, setPicked] = React.useState(() => new Set(missing.map((s) => s.id)));
  const [busy, setBusy] = React.useState(false);
  const chosen = missing.filter((s) => picked.has(s.id));
  const toggle = (id) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  async function start() {
    setBusy(true);
    if (!(await onStart(chosen))) setBusy(false);
  }
  return (
    <SubDialog title={t("Restore workspaces from the cloud")} onClose={onClose} className="restoreAllDialog">
      <p className="settingsPaneHint">
        {t("Each comes back from its newest copy as a new workspace you own, one after another in Background tasks. Invite their members again afterwards.")}
      </p>
      <div className="restoreAllList">
        {missing.map((s) => {
          const c = s.copies[0];
          return (
            <label key={s.id} className="aiProvRow restoreAllPick">
              <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} aria-label={nameOf(s)} />
              <span className="aiProvMeta">
                <span className="aiProvName">{nameOf(s)}</span>
                <span className="aiProvDesc">{[fmtWhen(c.created_at, c.name), fmtBytes(c.size_bytes), storeText.held(c.store)].join(" · ")}</span>
              </span>
            </label>
          );
        })}
      </div>
      <DialogButtons>
        <button type="button" className="uiBtn" onClick={onClose}>{t("Cancel")}</button>
        <button type="button" className="uiBtn primary" disabled={busy || !chosen.length} onClick={start}>
          <MorphText>{tn("Restore {n} workspace", "Restore {n} workspaces", chosen.length)}</MorphText>
        </button>
      </DialogButtons>
    </SubDialog>
  );
}
