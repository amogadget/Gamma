// What Settings → Backups' snapshot browser (SnapshotBrowser.jsx) and
// Server › Server backups draw, worked out apart from the drawing: a
// workspace's snapshots kept here and its copies in the backup
// destinations merged into one history by name, what each one is (manual,
// a task's, the state before a restore) and how its line names and marks
// it, the filters, the workspaces the selector offers, the jobs that hold
// a workspace, and the pane's dates. Pure, so node tests it
// (tests/snapshotTimeline.test.mjs).
import { fmtDate, t } from "../shared/i18n/i18n.js";
import { dayKey } from "../shared/lib/dayGroups.js";
import { STORES } from "./backupStores.js";
import { stampDate } from "./timelineGroups.js";

// The pane's one date: "Sep 23, 3:00 AM PDT" in the interface language and
// the browser's time zone, naming it (task schedules are stored in UTC),
// with the year when it is not this one ("Sep 23, 2025, 3:00 AM PDT": a
// manual snapshot never expires). `fallback` when there is no date (a
// snapshot named but undated, a task that has not run).
export function fmtWhen(iso, fallback = "", now = Date.now()) {
  const d = iso ? stampDate(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return fallback;
  const otherYear = d.getFullYear() !== new Date(now).getFullYear();
  return fmtDate(d, { month: "short", day: "numeric", ...(otherYear ? { year: "numeric" } : {}),
    hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

// A snapshot's whole moment, for its detail's title over its muted line:
// {date: "Wednesday, November 26, 2026", time: "3:00 AM PST"}, so a narrow
// title never breaks between the time and its AM; "" each without a date.
export function fmtFull(iso) {
  const d = stampDate(iso);
  if (Number.isNaN(d.getTime())) return { date: "", time: "" };
  return { date: fmtDate(d, { weekday: "long", year: "numeric", month: "long", day: "numeric" }),
    time: fmtDate(d, { hour: "numeric", minute: "2-digit", timeZoneName: "short" }) };
}

// A time of day as fmtWhen says it, for a task's schedule: "3:00 AM PST"
// in the browser's zone, or with `utc` "11:00 AM UTC" (the hour and
// minute are then UTC's). The zone's name is today's (PDT in summer).
export function fmtTimeOfDay(hour, minute, { utc = false, now = Date.now() } = {}) {
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return "";
  const d = new Date(now);
  if (utc) d.setUTCHours(hour, minute, 0, 0); else d.setHours(hour, minute, 0, 0);
  return fmtDate(d, { hour: "numeric", minute: "2-digit", timeZoneName: "short", ...(utc ? { timeZone: "UTC" } : {}) });
}

// When a task runs next, as the timeline names its days: "Next today at
// 3:00 AM PST", "Next tomorrow at 3:00 AM PST", else "Next Nov 30, 3:00 AM
// PST" (fmtWhen); "" without a date.
export function fmtNext(iso, now = Date.now()) {
  const d = iso ? stampDate(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const time = fmtDate(d, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  if (dayKey(d) === dayKey(new Date(now))) return t("Next today at {time}", { time });
  if (dayKey(d) === dayKey(tomorrow)) return t("Next tomorrow at {time}", { time });
  return t("Next {date}", { date: fmtWhen(iso, "", now) });
}

// A day as the workspace selector's detail says it: "Nov 26", "Nov 26, 2025".
export function fmtDay(iso, now = Date.now()) {
  const d = stampDate(iso);
  if (Number.isNaN(d.getTime())) return "";
  const otherYear = d.getFullYear() !== new Date(now).getFullYear();
  return fmtDate(d, { month: "short", day: "numeric", ...(otherYear ? { year: "numeric" } : {}) });
}

// The labels the pane gives a snapshot taken by hand (Back up now, Back up
// all; the API's default), which its line calls "Manual"; any other label
// (one a script gave) is shown as it is.
export const MANUAL_LABELS = new Set(["manual", "full", "db", "all-full", "all-db"]);
// A task's snapshots are labelled with the first 12 characters of its id
// (backup_schedule.py), and a copy's listing names the task by them.
const TASK_LABEL = /^task-([0-9a-f]{12})$/;

// The label in a snapshot's name, `<time>-<label>` or `<time>-<label>.2`
// (ws_backup._free_name): a copy's listing carries no label of its own.
export const labelOfName = (name) => String(name || "").replace(/^\d{8}-\d{6}-/, "").replace(/\.\d+$/, "");

// One snapshot as the timeline draws it, from where it is kept: `local`
// the server's listing entry (or null: kept only off this server), and
// `copies` {store: the copy} in the backup destinations. `at` is the
// snapshot's own time when the server has it (a copy's is when it was sent);
// `kind` "manual", "automatic" (a task's) or "restore" (the state a replace
// kept); `task` the task's id, or the 12 characters of it a copy names;
// `held` the stores holding a copy, in the pane's order; `uploads` null
// when only a copy says (its listing does not).
function describe(item) {
  const { local } = item;
  const held = STORES.filter((store) => item.copies[store]);
  const first = held.length ? item.copies[held[0]] : null;
  const label = (local && local.label) || labelOfName(item.name);
  const prefix = TASK_LABEL.exec(label)?.[1] || first?.task || "";
  const kind = local?.auto || label === "pre-restore" ? "restore" : local?.scheduled || prefix ? "automatic" : "manual";
  return {
    ...item, held, label, kind,
    at: local?.created_at || first?.created_at || "",
    task: local?.task_id || prefix,
    size: local ? local.size_bytes || 0 : first?.size_bytes || 0,
    uploads: local ? !!local.uploads : null,
    files: local?.upload_files || 0,
    damaged: local?.damaged || [],
    missing: local?.missing_uploads || 0,
    by: local?.by || "",
  };
}

const time = (item) => { const ms = stampDate(item.at).getTime(); return Number.isNaN(ms) ? 0 : ms; };
const newestFirst = (a, b) => time(b) - time(a) || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0);

// A workspace's history, newest first: its snapshots on this server
// (`local`, the listing's) and its copies in the backup destinations
// (`copies`, each with its `store`, backupStores.js mergeCopies), one item
// per name — a copy keeps its snapshot's name.
export function snapshotItems(local = [], copies = []) {
  const items = new Map();
  for (const b of local) items.set(b.name, { name: b.name, local: b, copies: {} });
  for (const c of copies) {
    const item = items.get(c.name) || { name: c.name, local: null, copies: {} };
    items.set(c.name, item);
    if (c.store && !item.copies[c.store]) item.copies[c.store] = c;
  }
  return [...items.values()].map(describe).sort(newestFirst);
}

// The task that took an automatic snapshot, among `tasks` (/backup-tasks),
// by its id or the 12 characters of it a copy names; null for a deleted one.
export function taskOf(item, tasks = []) {
  if (!item.task) return null;
  return tasks.find((task) => task.id === item.task || (item.task.length === 12 && String(task.id).startsWith(item.task))) || null;
}

// A line's title: the task's name for an automatic snapshot ("Automatic"
// once the task is deleted), "Before restore", "Manual", or a label given
// by other hands as it is.
export function titleOf(item, tasks = []) {
  if (item.kind === "automatic") return taskOf(item, tasks)?.name || t("Automatic");
  if (item.kind === "restore") return t("Before restore");
  return MANUAL_LABELS.has(item.label) ? t("Manual") : item.label;
}

// Whether this account can tell which of a workspace's snapshots this
// server has (`list` its listing, as SnapshotBrowser reads it): not for
// another account's workspace, whose listing is its members' (an admin
// sees only its copies), nor before the listing is in or when it failed.
// A workspace only the cloud has is on no server here: a copy of it is
// known to be off this server.
export const knowsLocal = (space, list) => space?.kind === "cloud" || (!!space?.workspace && !!list && !list.error);

// A line's dot (Timeline.jsx tones): a damaged snapshot red, one kept only
// off this server dashed, the state before a restore an amber diamond, a
// task's hollow, one taken by hand filled. With `local` false (knowsLocal)
// a copy is drawn as its kind, never as kept only off this server.
export function toneOf(item, local = true) {
  if (item.damaged.length) return "danger";
  if (!item.local && local) return "muted";
  return { restore: "warn", automatic: "hollow" }[item.kind] || "accent";
}
// What each dot means, in the legend and on the dot.
export const TONE_WORDS = {
  accent: () => t("Manual"), hollow: () => t("Automatic"), warn: () => t("Before restore"),
  muted: () => t("Only off this server"), danger: () => t("Damaged"),
};

// The browser's filters: `kind` "all", "automatic" (a task's), "manual"
// (taken by hand) or "restore" (the state a replace kept); `damaged` the
// damaged ones alone (a state, not a kind: it narrows whichever kind is
// picked); `kept` "any", "here" (on this server), "off" (only off it) or a
// store's key.
export const NO_FILTER = { kind: "all", kept: "any", damaged: false };
export function matchesFilter(item, { kind = "all", kept = "any", damaged = false } = {}) {
  if (kind !== "all" && item.kind !== kind) return false;
  if (damaged && !item.damaged.length) return false;
  if (kept === "here") return !!item.local;
  if (kept === "off") return !item.local;
  if (kept !== "any") return !!item.copies[kept];
  return true;
}

// The kind filter's choices, [[kind, count]] from "all", offered only
// where they filter something: the kinds when two or more are there, none
// otherwise.
export function kindChoices(items) {
  const kinds = ["automatic", "manual", "restore"].map((kind) => [kind, items.filter((i) => i.kind === kind).length]).filter(([, n]) => n);
  return kinds.length > 1 ? [["all", items.length], ...kinds] : [];
}

// How many the Damaged filter would keep, where it filters something:
// some damaged, not all; 0 (no filter) otherwise.
export function damagedChoice(items) {
  const n = items.filter((i) => i.damaged.length > 0).length;
  return n < items.length ? n : 0;
}

// The Kept in filter's places: Anywhere, This server, each store holding
// a copy, Only off this server — none while no store holds one, and no
// This server or Only off this server where the server's own snapshots
// are not known (`local` false, knowsLocal).
export function keptChoices(items, local = true) {
  const stores = STORES.filter((store) => items.some((i) => i.copies[store]));
  if (!stores.length) return [];
  return ["any", ...(local ? ["here"] : []), ...stores, ...(local ? ["off"] : [])];
}

// How many manual snapshots a workspace keeps against its cap (`max`, the
// listing's): a task's and the state before a restore do not count. The
// kind filter's Manual counts the same lines (kind "manual").
export function manualCount(local = []) {
  return local.filter((b) => !b.scheduled && !b.auto).length;
}

// What the selector offers, in its order: the workspaces of `mine`
// (/workspaces/mine) — "mine" those the account owns, "shared" the others —
// then, for an admin, those only the stores' copies know (`copyGroups`,
// mergeCopies'): "others" another account's here, "cloud" one this server
// does not have. Each: {id, name, kind, workspace (mine's entry, or null),
// copies}.
export function browsable(mine = [], copyGroups = []) {
  const ids = new Set(mine.map((w) => w.id));
  const copies = new Map(copyGroups.map((g) => [g.workspace, g.snapshots || []]));
  return [
    ...mine.map((w) => ({ id: w.id, name: w.name, kind: w.role === "owner" ? "mine" : "shared", workspace: w, copies: copies.get(w.id) || [] })),
    ...copyGroups.filter((g) => !ids.has(g.workspace)).map((g) => ({
      id: g.workspace, name: g.name || "", kind: g.here ? "others" : "cloud", workspace: null, copies: g.snapshots || [],
    })),
  ];
}

// The workspace the browser opens on: the open one, else the first the
// account owns, else the first there is.
export function firstSpace(spaces, openId) {
  return (spaces.find((s) => s.id === openId && s.workspace) || spaces.find((s) => s.kind === "mine") || spaces[0])?.id ?? null;
}

// The jobs that hold a workspace (tasks/useTasks.js), and the workspaces
// each works on: a snapshot (one or several, Back up all), a restore (of a
// snapshot or a copy), a workspace's delete, the restore of several copies
// (Restore all…).
export const WORKSPACE_JOBS = ["snapshot", "restore", "workspace-delete", "copies-restore"];
export const jobWorkspaces = (job) => (job.kind === "snapshot" ? job.params?.workspaces || []
  : job.kind === "copies-restore" ? (job.params?.items || []).map((item) => item.ws) : [job.params?.ws]);
// A job whose progress the pane shows once, over the browser, rather than
// atop one workspace's timeline: one over several workspaces (Back up all),
// and a Restore all… however many it brings back, since the workspaces it
// restores are the cloud's, not the one shown.
export const paneJob = (job) => job.kind === "copies-restore" || jobWorkspaces(job).length > 1;

// Server › Server backups: the whole data directory's snapshots
// (/admin/backups, oldest first) newest first, each `kind` "upgrade" (taken
// before a data upgrade, gamma/migrations.py) or "manual".
export function serverItems(backups = []) {
  return [...backups].reverse().map((b) => ({
    ...b, at: b.created_at || "", kind: b.auto ? "upgrade" : "manual", damaged: b.damaged || [],
  }));
}
export const serverTitle = (b) => (b.kind === "upgrade" ? t("Before an upgrade")
  : MANUAL_LABELS.has(b.label) || !b.label ? t("Manual") : b.label);
export const serverTone = (b) => (b.damaged.length ? "danger" : b.kind === "upgrade" ? "warn" : "accent");

// The server's snapshots in one line's numbers, for a summary (Server ›
// Overview's Backups tile): how many, the newest's time, how many are damaged.
export function serverBackupsSummary(backups = []) {
  const items = serverItems(backups);
  return { count: items.length, latest: items[0]?.at || "", damaged: items.filter((b) => b.damaged.length).length };
}
