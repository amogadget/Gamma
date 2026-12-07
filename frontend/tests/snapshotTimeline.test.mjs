// What Settings → Backups' snapshot browser draws (settings/snapshotTimeline.js):
// a workspace's snapshots here and its copies in the backup destinations as
// one history by name, what each is called and how its dot reads, the
// filters, the workspaces the selector offers, the jobs that hold one, the
// pane's dates; and what a destination's row says it holds
// (settings/backupStores.js holdingsText).
import test from "node:test";
import assert from "node:assert/strict";
import { browsable, damagedChoice, firstSpace, fmtDay, fmtFull, fmtNext, fmtTimeOfDay, fmtWhen, jobWorkspaces, keptChoices, kindChoices, knowsLocal,
  manualCount, matchesFilter, paneJob, serverBackupsSummary, serverItems, serverTitle, serverTone, snapshotItems, taskOf, titleOf,
  toneOf } from "../src/settings/snapshotTimeline.js";
import { holdingsText } from "../src/settings/backupStores.js";

const local = (name, created_at, extra = {}) => ({ name, created_at, label: name.replace(/^\d{8}-\d{6}-/, ""), size_bytes: 100,
  uploads: true, upload_files: 2, scheduled: false, task_id: "", auto: false, missing_uploads: 0, damaged: [], by: "tim", ...extra });
const copy = (store, name, created_at, task = "") => ({ store, name, created_at, size_bytes: 90, task });
const TASK = "0123456789abcdef0123";
const TASK_NAME = `20261126-030000-task-${TASK.slice(0, 12)}`;

test("a snapshot here and its copies in the stores are one line, at the snapshot's own time, newest first", () => {
  const items = snapshotItems(
    [local("20261125-100000-full", "2026-11-25T10:00:00Z"), local(TASK_NAME, "2026-11-26T03:00:00Z",
      { label: `task-${TASK.slice(0, 12)}`, scheduled: true, task_id: TASK })],
    [copy("bucket", TASK_NAME, "2026-11-26T03:05:00Z", TASK.slice(0, 12)), copy("drive", TASK_NAME, "2026-11-26T03:06:00Z", TASK.slice(0, 12)),
      copy("bucket", "20261120-030000-task-0123456789ab", "2026-11-20T03:04:00Z", TASK.slice(0, 12))]);
  assert.deepEqual(items.map((i) => i.name), [TASK_NAME, "20261125-100000-full", "20261120-030000-task-0123456789ab"]);
  const [kept, manual, only] = items;
  assert.equal(kept.at, "2026-11-26T03:00:00Z", "the snapshot's time, not when its copy was sent");
  assert.deepEqual(kept.held, ["drive", "bucket"], "the stores in the pane's order");
  assert.equal(kept.copies.bucket.created_at, "2026-11-26T03:05:00Z");
  assert.deepEqual(manual.held, []);
  assert.equal(only.local, null, "a copy only a store holds is a line of its own");
  assert.equal(only.at, "2026-11-20T03:04:00Z");
  assert.equal(only.uploads, null, "a copy's listing does not say what it holds");
  assert.equal(only.size, 90);
});

test("a line is named for its task, as taken by hand, or the state before a restore; a label of other hands stays", () => {
  const tasks = [{ id: TASK, name: "Nightly" }];
  const [auto, restore, manual, all, other] = snapshotItems([
    local(TASK_NAME, "2026-11-26T03:00:00Z", { label: `task-${TASK.slice(0, 12)}`, scheduled: true, task_id: TASK }),
    local("20261125-120000-pre-restore", "2026-11-25T12:00:00Z", { label: "pre-restore", auto: true }),
    local("20261125-110000-db", "2026-11-25T11:00:00Z", { uploads: false }),
    local("20261125-100000-all-full", "2026-11-25T10:00:00Z"),
    local("20261125-090000-e2e-restore", "2026-11-25T09:00:00Z"),
  ]);
  assert.deepEqual([auto, restore, manual, all, other].map((i) => i.kind), ["automatic", "restore", "manual", "manual", "manual"]);
  assert.deepEqual([auto, restore, manual, all, other].map((i) => titleOf(i, tasks)), ["Nightly", "Before restore", "Manual", "Manual", "e2e-restore"]);
  assert.equal(titleOf(auto, []), "Automatic", "its task deleted");
  // A copy only a store holds names its task by the first 12 characters of the id.
  const [fromCopy] = snapshotItems([], [copy("bucket", TASK_NAME, "2026-11-26T03:05:00Z", TASK.slice(0, 12))]);
  assert.equal(fromCopy.kind, "automatic");
  assert.equal(taskOf(fromCopy, [{ id: "ffffffffffffffff", name: "Other" }, ...tasks])?.name, "Nightly");
  const [restoreCopy] = snapshotItems([], [copy("drive", "20261125-120000-pre-restore.2", "2026-11-25T12:01:00Z")]);
  assert.equal(restoreCopy.kind, "restore", "the label read from the copy's name, a second one's suffix aside");
});

test("a dot says what is wrong before what it is", () => {
  const [damaged, onlyOff, restore, auto, manual] = snapshotItems([
    local("20261126-050000-full", "2026-11-26T05:00:00Z", { damaged: ["pages.db"] }),
    local("20261126-030000-pre-restore", "2026-11-26T03:00:00Z", { auto: true }),
    local(TASK_NAME, "2026-11-26T02:00:00Z", { scheduled: true, task_id: TASK }),
    local("20261126-010000-full", "2026-11-26T01:00:00Z"),
  ], [copy("bucket", "20261126-040000-task-0123456789ab", "2026-11-26T04:00:00Z", TASK.slice(0, 12))]);
  assert.deepEqual([damaged, onlyOff, restore, auto, manual].map((i) => toneOf(i)), ["danger", "muted", "warn", "hollow", "accent"]);
  // Where this server's snapshots are not known (another account's workspace), a copy is drawn as its kind.
  assert.equal(toneOf(onlyOff, false), "hollow");
  assert.equal(toneOf(damaged, false), "danger");
});

test("what this server holds is known for a workspace read here and one only the cloud has, not for another account's", () => {
  const read = { backups: [], max: 20 };
  assert.equal(knowsLocal({ kind: "mine", workspace: { id: "w1" } }, read), true);
  assert.equal(knowsLocal({ kind: "mine", workspace: { id: "w1" } }, undefined), false, "not before its listing is in");
  assert.equal(knowsLocal({ kind: "shared", workspace: { id: "w2" } }, { backups: [], error: "refused" }), false, "nor when it failed");
  assert.equal(knowsLocal({ kind: "others", workspace: null }, null), false, "another account's: its listing is its members'");
  assert.equal(knowsLocal({ kind: "cloud", workspace: null }, null), true, "one only the cloud has is on no server here");
});

test("the filters keep a task's snapshots, those taken by hand, the state before a restore, the damaged of any kind, or those kept in one place", () => {
  const items = snapshotItems([
    local(TASK_NAME, "2026-11-26T03:00:00Z", { scheduled: true, task_id: TASK }),
    local("20261125-120000-pre-restore", "2026-11-25T12:00:00Z", { auto: true }),
    local("20261125-100000-full", "2026-11-25T10:00:00Z", { damaged: ["pages.db"] }),
  ], [copy("bucket", TASK_NAME, "2026-11-26T03:05:00Z"), copy("drive", "20261120-030000-full", "2026-11-20T03:00:00Z")]);
  const names = (filter) => items.filter((i) => matchesFilter(i, filter)).map((i) => i.name);
  assert.equal(names({}).length, 4);
  assert.deepEqual(names({ kind: "automatic" }), [TASK_NAME]);
  assert.deepEqual(names({ kind: "manual" }), ["20261125-100000-full", "20261120-030000-full"], "taken by hand, as the cap counts them");
  assert.deepEqual(names({ kind: "restore" }), ["20261125-120000-pre-restore"]);
  assert.deepEqual(names({ damaged: true }), ["20261125-100000-full"]);
  assert.deepEqual(names({ kind: "manual", damaged: true }), ["20261125-100000-full"], "Damaged narrows the kind picked");
  assert.deepEqual(names({ kind: "automatic", damaged: true }), [], "no damaged one of that kind");
  assert.deepEqual(names({ kept: "bucket" }), [TASK_NAME]);
  assert.deepEqual(names({ kept: "off" }), ["20261120-030000-full"]);
  assert.equal(names({ kept: "here" }).length, 3);
  assert.deepEqual(names({ kind: "manual", kept: "drive" }), ["20261120-030000-full"]);
  // Each choice is offered only where it filters something, with its count.
  assert.deepEqual(kindChoices(items), [["all", 4], ["automatic", 1], ["manual", 2], ["restore", 1]]);
  assert.deepEqual(kindChoices(items.filter((i) => i.kind === "manual")), [], "one kind: no kind to pick");
  assert.equal(damagedChoice(items), 1);
  assert.equal(damagedChoice(items.filter((i) => i.kind === "manual")), 1, "one kind, some damaged: Damaged still filters");
  assert.equal(damagedChoice(items.filter((i) => i.kind === "automatic")), 0, "none damaged: nothing to filter");
  assert.equal(damagedChoice(items.filter((i) => i.damaged.length)), 0, "every one damaged: nothing to filter");
  assert.deepEqual(keptChoices(items), ["any", "here", "drive", "bucket", "off"]);
  assert.deepEqual(keptChoices(items, false), ["any", "drive", "bucket"], "this server's own unknown: no This server, no Only off it");
  assert.deepEqual(keptChoices(items.filter((i) => !i.held.length)), [], "no store holds a copy");
});

test("only snapshots taken by hand count against a workspace's cap", () => {
  assert.equal(manualCount([local("a", ""), local("b", "", { scheduled: true }), local("c", "", { auto: true }), local("d", "")]), 2);
});

test("the selector offers your workspaces, those shared with you, then another account's and those only the stores have", () => {
  const mine = [{ id: "w1", name: "Mine", role: "owner" }, { id: "w2", name: "Lab", role: "editor" }];
  const groups = [
    { workspace: "w2", name: "Lab", here: true, snapshots: [copy("bucket", "x", "")] },
    { workspace: "w3", name: "Theirs", here: true, snapshots: [copy("bucket", "y", "")] },
    { workspace: "w4", name: "Gone", here: false, snapshots: [copy("drive", "z", "")] },
  ];
  const spaces = browsable(mine, groups);
  assert.deepEqual(spaces.map((s) => [s.id, s.kind]), [["w1", "mine"], ["w2", "shared"], ["w3", "others"], ["w4", "cloud"]]);
  assert.equal(spaces[1].copies.length, 1, "a workspace of yours carries its copies");
  assert.equal(spaces[2].workspace, null, "one only the copies know has no listing of its own");
  assert.equal(firstSpace(spaces, "w2"), "w2", "the open workspace first");
  assert.equal(firstSpace(spaces, "w4"), "w1", "never one only the cloud has: the first you own");
  assert.equal(firstSpace(spaces.slice(1, 2), "nope"), "w2");
  assert.equal(firstSpace([], "w1"), null);
});

test("a job holds the workspaces it works on", () => {
  assert.deepEqual(jobWorkspaces({ kind: "snapshot", params: { workspaces: ["a", "b"] } }), ["a", "b"]);
  assert.deepEqual(jobWorkspaces({ kind: "copies-restore", params: { items: [{ ws: "c" }, { ws: "d" }] } }), ["c", "d"]);
  assert.deepEqual(jobWorkspaces({ kind: "restore", params: { ws: "e" } }), ["e"]);
  // The pane shows once a job over several workspaces, and every Restore all…, even of one.
  assert.equal(paneJob({ kind: "snapshot", params: { workspaces: ["a", "b"] } }), true);
  assert.equal(paneJob({ kind: "snapshot", params: { workspaces: ["a"] } }), false);
  assert.equal(paneJob({ kind: "copies-restore", params: { items: [{ ws: "c" }] } }), true);
  assert.equal(paneJob({ kind: "restore", params: { ws: "e" } }), false);
});

test("a date names its year only when it is not this one", () => {
  const now = new Date(2026, 10, 27, 12).getTime();
  const thisYear = fmtWhen(new Date(2026, 8, 23, 3).toISOString(), "", now);
  const lastYear = fmtWhen(new Date(2025, 8, 23, 3).toISOString(), "", now);
  assert.match(thisYear, /^Sep 23, 3:00/);
  assert.ok(!thisYear.includes("2026"));
  assert.match(lastYear, /^Sep 23, 2025, 3:00/);
  assert.equal(fmtWhen("", "Not yet", now), "Not yet");
  assert.equal(fmtWhen("garbage", "Not yet", now), "Not yet");
  assert.equal(fmtDay(new Date(2025, 0, 2).toISOString(), now), "Jan 2, 2025");
  assert.equal(fmtDay(new Date(2026, 0, 2).toISOString(), now), "Jan 2");
  // A task's next run names its day as the timeline does: today, tomorrow, else the date.
  assert.match(fmtNext(new Date(2026, 10, 27, 15).toISOString(), now), /^Next today at 3:00\sPM \S+$/);
  assert.match(fmtNext(new Date(2026, 10, 28, 3).toISOString(), now), /^Next tomorrow at 3:00\sAM \S+$/);
  assert.match(fmtNext(new Date(2026, 10, 30, 3).toISOString(), now), /^Next Nov 30, 3:00/);
  assert.match(fmtNext(new Date(2027, 0, 2, 3).toISOString(), now), /^Next Jan 2, 2027, 3:00/, "another year's date names it");
  assert.equal(fmtNext("", now), "");
  // A detail's moment: the day on its own line, the time (with its AM) on the next.
  const whole = fmtFull(new Date(2026, 10, 26, 3).toISOString());
  assert.match(whole.date, /^Thursday, November 26, 2026$/);
  assert.match(whole.time, /^3:00\sAM \S+$/);
  assert.deepEqual(fmtFull("garbage"), { date: "", time: "" });
  // A schedule's time as the rest of the pane says one: hour unpadded, its zone named.
  assert.match(fmtTimeOfDay(3, 0, { now }), /^3:00\sAM \S+$/);
  assert.match(fmtTimeOfDay(15, 5, { utc: true, now }), /^3:05\sPM UTC$/);
  assert.equal(fmtTimeOfDay(Number.NaN, 0), "");
});

test("server backups: newest first, one taken before an upgrade amber, a damaged one red; the newest in a summary", () => {
  const backups = [
    { name: "20261101-v72", label: "v72", auto: true, created_at: "2026-11-01T00:00:00Z", damaged: [] },
    { name: "20261120-full", label: "full", auto: false, created_at: "2026-11-20T00:00:00Z", damaged: ["users.db"] },
    { name: "20261125-mine", label: "mine", auto: false, created_at: "2026-11-25T00:00:00Z" },
  ];
  const items = serverItems(backups);
  assert.deepEqual(items.map((b) => b.name), ["20261125-mine", "20261120-full", "20261101-v72"]);
  assert.deepEqual(items.map(serverTone), ["accent", "danger", "warn"]);
  assert.deepEqual(items.map(serverTitle), ["mine", "Manual", "Before an upgrade"]);
  assert.deepEqual(serverBackupsSummary(backups), { count: 3, latest: "2026-11-25T00:00:00Z", damaged: 1 });
  assert.deepEqual(serverBackupsSummary([]), { count: 0, latest: "", damaged: 0 });
});

test("a destination's row says what it holds once its listing is in", () => {
  assert.equal(holdingsText({ data: null, error: "" }), "", "nothing before the listing");
  assert.equal(holdingsText({ data: { groups: [] }, error: "" }), "no copies yet");
  assert.equal(holdingsText({ data: { groups: [{ snapshots: [{ size_bytes: 1024 }] }, { snapshots: [{ size_bytes: 1024 }, { size_bytes: 2048 }] }] }, error: "" }),
    "3 copies · 2 workspaces · 4 KB");
  assert.equal(holdingsText({ data: { groups: [] }, error: "refused" }), "", "a listing that failed says so under its row");
});
