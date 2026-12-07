// The stores backup tasks copy their snapshots to, off this server, as the
// Backups pane speaks of them (Backup destinations, BackupDestinations.jsx):
// Google Drive and OneDrive (BackupCloud.jsx, signed in to) and an
// S3-compatible bucket (BackupBucket.jsx). Their keys are the server's
// (gamma/snapshot_copies.py DESTINATIONS): a task's switch, its run's
// `last_result` count, a copy's `store`, the jobs' `store` and the
// listing's `?store=`. Each store is one entry: its names (storeNames.js:
// a row's label `title`, `the` inside a sentence and `The` at a sentence's
// start, which the tasks tray reads too), the read that says how it is set
// up, where that puts its copies ("" while it is not set up), whether it is
// set up (`setUp`: it has a row of its own under Backup destinations, else a
// button on the row that adds one) and whether this build can set it up at
// all (`usable`). Every sentence the pane says of a store is below, written
// once with the store's name in it, so a new store is its names and one
// entry here. Pure (no React).
import { fmtBytes } from "../shared/lib/format.js";
import { t, tn } from "../shared/i18n/i18n.js";
import { STORE_NAMES, The, the } from "./storeNames.js";

// Where a cloud's copies go: "someone@gmail.com › Gamma backups", "" while
// no connection can be used (the read of /admin/clouds/<store>).
export const folderLabel = (folder) => (folder || "").split("/").filter(Boolean).join(" › ");
export function cloudWhere(status, title) {
  if (!status?.connected || status.problem) return "";
  return [status.email || title, folderLabel(status.folder)].filter(Boolean).join(" › ");
}

// Where the bucket is: "s3://gamma-backups/prefix", the endpoint's host in
// place of s3:// for R2, MinIO and the like. "" without a bucket.
export function bucketWhere(settings) {
  const { bucket, endpoint, prefix } = settings || {};
  if (!bucket) return "";
  let at = "s3://";
  if (endpoint) { try { at = `${new URL(endpoint).host}/`; } catch { at = `${endpoint}/`; } }
  return `${at}${bucket}${prefix ? `/${prefix}` : ""}`;
}

// The order the pane lists them in.
export const STORES = ["drive", "onedrive", "bucket"];

// A cloud is set up once connected (usable or not: its row says why not)
// or while a code waits; a build with no app to sign in with cannot set it
// up. The bucket is set up once saved or set by the server's environment.
const cloudSetUp = (status) => !!(status?.connected || status?.pending);
const cloudUsable = (status) => !!(status?.available || status?.connected);

export const STORE = {
  drive: {
    ...STORE_NAMES.drive,
    read: "/admin/clouds/drive", where: (status) => cloudWhere(status, STORE_NAMES.drive.title()),
    setUp: cloudSetUp, usable: cloudUsable,
  },
  onedrive: {
    ...STORE_NAMES.onedrive,
    read: "/admin/clouds/onedrive", where: (status) => cloudWhere(status, STORE_NAMES.onedrive.title()),
    setUp: cloudSetUp, usable: cloudUsable,
  },
  bucket: {
    ...STORE_NAMES.bucket,
    read: "/admin/offsite", where: (read) => bucketWhere(read?.settings),
    setUp: (read) => !!(read?.from_env || read?.settings?.bucket), usable: () => true,
  },
};

const COPIES = "/admin/offsite/snapshots";
// GET: the tasks' copies in a store, by workspace (gamma/snapshot_copies.py `listing`).
export const copiesOf = (store) => (store === "bucket" ? COPIES : `${COPIES}?store=${store}`);
// DELETE: one copy.
export const copyOf = (store, ws, name) => `${COPIES}/${encodeURIComponent(ws)}/${encodeURIComponent(name)}`
  + (store === "bucket" ? "" : `?store=${store}`);

export const storeText = {
  held: (store) => t("in {store}", { store: the(store) }),
  heldTitle: (store) => t("A copy of this snapshot is in {store}", { store: the(store) }),
  only: (store) => t("only in {store}", { store: the(store) }),
  onlyOff: () => t("only off this server"),
  copiesTo: (store) => t("copies to {store}", { store: the(store) }),
  unreadable: (store, error) => t("{store} could not be read: {error}", { store: The(store), error }),
  notSetUp: (store) => t("{store} is not set up: set it up under Backup destinations, or turn it off here.", { store: The(store) }),
  mergeQuestion: (store, args) => t("Merge the copy in {store} from {b} into \"{name}\"? Pages and chats it has that the workspace lacks are added; everything already there is kept.", { ...args, store: the(store) }),
  replaceQuestion: (store, args) => t("Restore \"{name}\" to the copy in {store} from {b}? ALL of its current pages and chats are REPLACED by the copy's. The current state is saved first as a \"Before restore\" snapshot, so you can go back.", { ...args, store: the(store) }),
  deleteTitle: (store) => t("Delete from {store}", { store: the(store) }),
  deleteFrom: (store) => t("Delete from {store}…", { store: the(store) }),
  deleteButton: (store) => t("Delete this copy from {store}", { store: the(store) }),
  deleteLabel: (store, date) => t("Delete the copy in {store} from {date}", { store: the(store), date }),
  deleteQuestion: (store, args) => t("Delete the copy of \"{name}\" in {store} from {b} ({size_bytes})? This can't be undone.", { ...args, store: the(store) }),
  deleted: (store) => t("Deleted from {store}.", { store: the(store) }),
};

// What a store holds, after where it is on its row under Backup
// destinations: "12 copies · 4 workspaces · 1.2 GB", "no copies yet"; ""
// before its listing (`read`, {data: {groups}, error}) is in or when it
// failed (its row says why under it).
export function holdingsText(read) {
  const groups = read?.data?.groups;
  if (!groups || read.error) return "";
  const copies = groups.flatMap((g) => g.snapshots || []);
  if (!copies.length) return t("no copies yet");
  return [tn("{n} copy", "{n} copies", copies.length), tn("{n} workspace", "{n} workspaces", groups.length),
    fmtBytes(copies.reduce((n, c) => n + (c.size_bytes || 0), 0))].join(" · ");
}

// The copies every store holds as one list of groups by workspace, in the
// listings' shape ({workspace, name, here, snapshots}), each copy tagged
// with its `store`, newest first. `lists`: {store: its listing's groups,
// or null while there is none}.
export function mergeCopies(lists) {
  const groups = new Map();
  for (const store of STORES) {
    for (const g of lists[store] || []) {
      const into = groups.get(g.workspace) || { ...g, snapshots: [] };
      into.name = into.name || g.name;
      into.snapshots = [...into.snapshots, ...g.snapshots.map((c) => ({ ...c, store }))];
      groups.set(g.workspace, into);
    }
  }
  for (const g of groups.values()) g.snapshots.sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
  return [...groups.values()];
}
