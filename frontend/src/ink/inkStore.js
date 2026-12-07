// The ink files behind the page's handwriting blocks, for the document's
// life: loaded files by URL, and per-block DRAFTS — the strokes as edited
// here, ahead of (or between) uploads. A draft wins over the block's file
// until the upload replaces the block's `ink_url` with the draft's; a
// remote change of `ink_url` on a block with no unsaved strokes drops the
// draft, once the page's tree has applied this tab's own last save of it
// (its answer can come before its echo: setTreeApplied). A file that fails
// to load is fetched again after a while (failures, below), and the group
// keeps the drawing it showed meanwhile. A draft remembers its BASE, the file its strokes were edited
// from, and that file's stroke ids: the save sends both along, so the
// server merges these strokes into a drawing someone else changed
// meanwhile instead of replacing it, by id even when the base file is gone
// (docs/dev/handwriting.md "Two writers, one group"). A version 1 file a
// not-yet-upgraded copy serves is converted as it loads and never written
// back as version 1. A file loaded again for a block (someone saved, a
// merge's result) keeps the strokes already on screen as they are
// (adoptStrokes), so their outlines are not built again. Every dirty draft
// is copied to the draft journal (inkJournal.js) until its upload lands,
// and a page open restores what a closed tab left unsaved — never a stroke
// the server deleted since. Plain module state with a version counter —
// React subscribes through useInkVersion (ink/InkLayer.jsx).
import { retryableStatus } from "../collaboration/collabSession.js";
import { API, apiJson, getCurrentWorkspace, sha256 } from "../shared/lib/utils";
import { loadedInk, mergeInk, sameStroke, serializeInk } from "./ink.js";
import * as journal from "./inkJournal.js";

const files = new Map();     // url → ink | null (null: fetch failed)
const loading = new Map();   // url → Promise
const drafts = new Map();    // block id → {ink, dirty, url, base, baseIds, sent, savedAt, gen}
const shown = new Map();     // block id → the drawing inkFor last gave for it (a reload adopts from it)
const blockUrls = new Map(); // block id → its ink_url as inkFor was last asked (a restore reads it after its awaits)
const listeners = new Set();
let version = 0;

function bump() {
  version += 1;
  for (const fn of listeners) fn(version);
}
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function currentVersion() { return version; }

const strokeIds = (ink) => (ink?.strokes || []).map((s) => s.id);
function samePts(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// A file fetched again (a merge's result, a reload after someone saved)
// with what `known` — the drawing on screen — already has, matched by
// stroke id: a stroke equal to one there is that very object, and one with
// the same samples keeps that `pts` array (a recolour, a line restyle), so
// the caches ink.js keys by the array (decoded samples, bounds, outlines)
// are reused and nothing is built again. The same object when nothing is.
export function adoptStrokes(ink, known) {
  if (!ink?.strokes?.length || !known?.strokes?.length) return ink;
  const byId = new Map(known.strokes.map((s) => [s.id, s]));
  let reused = false;
  const strokes = ink.strokes.map((s) => {
    const k = byId.get(s.id);
    if (!k || k === s || !samePts(k.pts, s.pts)) return s;
    reused = true;
    // the samples compared once, as integers; then the rest of the keys
    return sameStroke({ ...k, pts: null }, { ...s, pts: null }) ? k : { ...s, pts: k.pts };
  });
  return reused ? { ...ink, strokes } : ink;
}

// A stored file fetched by its `/api/uploads/…` URL (ink.js loadedInk
// makes it a drawing), given up after FETCH_TIMEOUT_MS: a half-open
// connection never answers, and a stroke may wait for this file.
const FETCH_TIMEOUT_MS = 60000;
function fetchUpload(url) {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS) : 0;
  return apiJson(`${API}${url.replace(/^\/api/, "")}`, ctl ? { signal: ctl.signal } : {}).finally(() => clearTimeout(timer));
}

// `known()` (optional): the drawing the file replaces on screen, asked
// when the file arrives, for adoptStrokes.
export function loadInk(url, known = null) {
  if (!url) return Promise.resolve(null);
  if (files.has(url)) return Promise.resolve(files.get(url));
  if (loading.has(url)) return loading.get(url);
  const p = fetchUpload(url)
    .then((ink) => {
      const file = loadedInk(ink);
      const before = file && typeof known === "function" ? known() : null;
      files.set(url, before ? adoptStrokes(file, before) : file);
      failures.delete(url);
      const waiting = file ? waiters.get(url) : null;
      waiters.delete(url);
      for (const fn of waiting || []) fn(files.get(url));
      return files.get(url);
    })
    .catch((err) => { files.set(url, null); failed(url, err?.status || 0); return null; })
    .finally(() => { loading.delete(url); bump(); });
  loading.set(url, p);
  return p;
}
// Where a file stands here: 'loaded', 'loading', 'failed' (its fetch
// failed; another is due later), 'gone' (failed with no more tries: a 404
// three times, a 401 or 403) or 'unknown' (never asked for).
export function fileState(url) {
  if (loading.has(url)) return "loading";
  if (!files.has(url)) return "unknown";
  if (files.get(url)) return "loaded";
  return Number.isFinite(failures.get(url)?.due) ? "failed" : "gone";
}
// The loaded drawing of a file, else null.
export const fileOf = (url) => files.get(url) || null;

// A fetch that failed is asked again later, not cached as missing for the
// tab's life: a network blip, a server restarting, or a file whose upload
// is still on its way (a peer's pagehide PUT went beside its upload). After
// RETRY_MS, doubling to MAX_RETRY_MS, for what a retry may get past; a 404
// FETCH_404_TRIES times (a file that is gone stays gone); never a 401 or
// 403. One timer serves every failed url: it forgets the due ones (inkFor
// fetches them again as it is next asked; a merged file a save is waiting
// for is fetched here, waitLoad) and bumps once.
const RETRY_MS = 2000;
const MAX_RETRY_MS = 30000;
const FETCH_404_TRIES = 3;
const failures = new Map();   // url → {tries, due}
const waiters = new Map();    // url → [fn]: called with the drawing once a later fetch loads it
let retryTimer = 0;
function failed(url, status) {
  const tries = (failures.get(url)?.tries || 0) + 1;
  const again = status === 404 ? tries < FETCH_404_TRIES : status !== 401 && status !== 403 && retryableStatus(status);
  if (!again) { failures.set(url, { tries, due: Infinity }); waiters.delete(url); return; }
  failures.set(url, { tries, due: Date.now() + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** (tries - 1)) });
  armRetry();
}
function armRetry() {
  clearTimeout(retryTimer);
  const next = Math.min(...[...failures.values()].map((f) => f.due));
  if (!Number.isFinite(next)) { retryTimer = 0; return; }
  retryTimer = setTimeout(() => {
    retryTimer = 0;
    const now = Date.now();
    let forgot = false;
    for (const [url, f] of failures) {
      if (files.get(url)) { failures.delete(url); continue; }   // stored here meanwhile (a save of this tab's)
      if (f.due > now || loading.has(url)) continue;
      files.delete(url);
      failures.set(url, { ...f, due: Infinity });   // the next fetch's failure sets the next try
      forgot = true;
      if (waiters.has(url)) loadInk(url);
    }
    armRetry();
    if (forgot) bump();
  }, Math.max(0, next - Date.now()));
}
// `fn(ink)` once `url` loads by a fetch after this one failed (markSaved's
// merged file); dropped with nothing when its retries end.
function waitLoad(url, fn) {
  if (Number.isFinite(failures.get(url)?.due)) waiters.set(url, [...(waiters.get(url) || []), fn]);
}

// The strokes to show for a block: its draft, else its file (fetch kicked
// off when unseen — the caller re-renders on the store's next bump).
// `restore: false`: a view of a page that is not the one open (a tab
// group's, workspace/PagePane.jsx) draws what is there and changes nothing:
// it never brings back the block's unsent strokes from the journal, which
// the open page's restore (useInkDocument) would then save and offer to
// discard as its own, and never drops a draft for the file its tree names.
export function inkFor(block, { restore = true } = {}) {
  const id = block?.id;
  const url = block?.properties?.ink_url || "";
  if (id) {
    blockUrls.set(id, url);
    if (restore) restoreFor(block);
  }
  const d = drafts.get(id);
  if (d) {
    // A clean draft another file has replaced goes, but not for a view:
    // its tree is read once and can predate this tab's own save, whose
    // drawing the draft still is. Nor while the tree has not applied that
    // save yet (its answer came before its echo), nor for a tree naming
    // no file (an overlay re-applying the group's insert): a group that
    // named a file never names none again.
    if (!d.dirty && d.url !== url && restore && (url || !d.url) && !behindSave(d)) { drafts.delete(id); }
    else return seen(id, d.ink);
  }
  if (!url) return null;
  if (!files.has(url)) { loadInk(url, () => shown.get(id)); return null; }
  return seen(id, files.get(url));
}
function seen(id, ink) {
  if (id && ink) shown.set(id, ink);
  return ink;
}
// What a layer draws for a block: inkFor's drawing, or — while the file a
// block now names is on its way (someone saved), or failed to load and is
// fetched again later — the one it showed last, so a reload never blinks
// the group out. Edits read inkFor, never this: they must wait for the
// file they change.
export function inkShown(block, opts) {
  const ink = inkFor(block, opts);
  if (ink || !block?.id) return ink;
  const url = block.properties?.ink_url || "";
  return url && (loading.has(url) || files.get(url) === null) ? shown.get(block.id) || null : null;
}

// The open page's tree, as far as its session has applied it: `fn()` →
// {pageId, seq} (collabSession.js applied; usePageCollab registers it). A
// save's answer names the batch's page and seq (markSaved `at`): until the
// tree holds that seq it may still name the file the save replaced, and
// the draft stays on screen.
let treeApplied = null;
export function setTreeApplied(fn) { treeApplied = fn || null; }
function behindSave(d) {
  if (!d?.savedAt || !treeApplied) return false;
  const tree = treeApplied();
  return tree?.pageId === d.savedAt.page && tree.seq < d.savedAt.seq;
}
// The tree has not applied this tab's last save of the group yet, and that
// save stored the draft's base as sent (not a merge whose file is the
// draft's base only once loaded here): the server holds the draft's base
// while the tree still names an older file.
export function treeBehind(id) {
  const d = drafts.get(id);
  return behindSave(d) && !!d.url && d.url === d.base;
}

export function draft(id) { return drafts.get(id) || null; }
// `base`: the ink_url the strokes were edited from, for a block that has no
// draft yet (a draft keeps the base it started from, and the ids of the
// strokes that file had as it was loaded here). `sent`: the uploads whose
// block PUT went without an answer yet (markSending), oldest first.
// `erasing`: a frame of an eraser pass, whose journal write waits for the
// pass to end (the draft journal, below).
export function setDraft(id, ink, base = "", erasing = false) {
  const prev = drafts.get(id);
  drafts.set(id, prev
    ? { ...prev, ink, dirty: true }
    : { ink, dirty: true, url: "", base, baseIds: base && files.get(base) ? strokeIds(files.get(base)) : [], sent: [], savedAt: null, gen: 0 });
  nameLater(ink);
  if (erasing) journalLater(id); else journalWrite(id);
  bump();
}
// The upload a draft would be — its bytes and the name the server gives
// them (`uploads/<sha24>.ink`, storage.content_digest) — worked out while
// the page is idle, so the flush on pagehide can send the block's PUT
// beside the upload instead of after it: nothing is sure to run once the
// page is gone. A draft edited again before its turn is skipped.
const DIGEST_CHARS = 24;
// How long every upload's name is, for sizing a block PUT before its
// upload is named (inkSaver.js's flush, its keepalive budget).
export const UPLOAD_NAME_CHARS = "/api/uploads/".length + DIGEST_CHARS + ".ink".length;
const named = new WeakMap();   // ink → {body, url}
const bodies = new WeakMap();  // ink → its serializeInk bytes (the upload's, the journal's)
const bytesOf = (ink) => {
  let body = bodies.get(ink);
  if (body === undefined) { body = serializeInk(ink); bodies.set(ink, body); }
  return body;
};
const idle = typeof requestIdleCallback === "function"
  ? (fn) => requestIdleCallback(fn, { timeout: 1000 }) : (fn) => setTimeout(fn, 50);
// The name the server gives an upload of these bytes.
const uploadName = async (body) => `/api/uploads/${(await sha256(body)).slice(0, DIGEST_CHARS)}.ink`;
function nameLater(ink) {
  idle(() => {
    if (named.has(ink) || ![...drafts.values()].some((d) => d.ink === ink)) return;
    const body = bytesOf(ink);
    uploadName(body).then((url) => named.set(ink, { body, url })).catch(() => {});
  });
}
// The upload of `ink` landed at `url` and the block now names `stored`:
// the same file, or — another writer changed the drawing meanwhile — the
// server's merge of both. Strokes added meanwhile keep the draft dirty,
// based on `url`, the file they were drawn onto; once the merged file is
// here it replaces the draft, with those strokes merged onto it (fetched
// again after a failure, while the draft still names it and no later save
// has been answered). The PUTs sent before this one are answered by it
// (their strokes are in `url`). `at` {page, seq}: the batch the answer
// names, which the draft stays on screen until the tree has applied
// (inkFor); null from a server that does not say.
export function markSaved(id, ink, url, stored = url, at = null) {
  const d = drafts.get(id);
  if (!d) return;
  files.set(url, ink);
  failures.delete(url);
  const sent = d.sent || [], i = sent.indexOf(url), gen = (d.gen || 0) + 1;
  drafts.set(id, { ...d, url: stored, base: url, baseIds: strokeIds(ink), dirty: d.ink !== ink, sent: i < 0 ? sent : sent.slice(i + 1),
    savedAt: at, gen });
  if (d.ink === ink) journalDrop(id); else journalWrite(id);
  bump();
  if (stored === url) return;
  const adopt = (loaded) => {
    const cur = drafts.get(id);
    if (!cur || cur.url !== stored || cur.gen !== gen) return;
    if (!loaded) { if (fileState(stored) === "failed") waitLoad(stored, adopt); return; }
    const merged = adoptStrokes(loaded, cur.ink);
    files.set(stored, merged);
    const drawn = cur.ink !== ink;   // strokes added meanwhile, merged onto the merged file
    drafts.set(id, { ...cur, ink: drawn ? mergeInk(ink, cur.ink, merged).ink : merged, dirty: drawn, url: stored, base: stored,
      baseIds: strokeIds(merged) });
    if (drawn) journalWrite(id);
    bump();
  };
  loadInk(stored).then(adopt);
}
// The block's PUT naming `url`, the upload of the draft as it is or was,
// is about to go. Until its answer comes (markSaved) or says it did not
// land (markUnsent), the journal entry names it: a page open after this
// tab closed then counts the entry's change from that file, since the PUT
// may have landed unanswered (a pagehide flush, a tab frozen in the
// background), so nothing the server deleted since comes back
// (inkJournal.js restoredInk). → the journal write, resolved once it is
// stored, at once without a journal, and after SENT_WAIT_MS at most: a
// journal that hangs (an IndexedDB open that never answers) never holds a
// save back.
const SENT_KEEP = 8;
const SENT_WAIT_MS = 500;
export function markSending(id, url) {
  const d = drafts.get(id);
  if (!d?.dirty || !url) return Promise.resolve(null);
  drafts.set(id, { ...d, sent: [...(d.sent || []).filter((u) => u !== url), url].slice(-SENT_KEEP) });
  const write = journalWrite(id);
  if (!write) return Promise.resolve(null);
  let timer = 0;
  return Promise.race([write, new Promise((resolve) => { timer = setTimeout(resolve, SENT_WAIT_MS, null); })])
    .finally(() => clearTimeout(timer));
}
// The PUT naming `url` was answered with an error: it did not land.
export function markUnsent(id, url) {
  const d = drafts.get(id);
  if (!d?.sent?.includes(url)) return;
  drafts.set(id, { ...d, sent: d.sent.filter((u) => u !== url) });
  journalWrite(id);
}
// An acknowledged deletion still masks the old file while its block is in
// the tree. Do not cache the empty ink under the old file URL, or discard
// an edit made while the delete request was pending.
export function markDeleted(id, ink, url) {
  const d = drafts.get(id);
  if (d?.ink === ink) {
    drafts.set(id, { ...d, dirty: false, url, base: url, baseIds: [] });
    journalDrop(id);
  }
}
// A group whose DELETE has gone (inkSaver.js): while its block is still on
// the page (until the deletion's echo), a stroke starts a new group rather
// than join one the deletion takes away (useInkStrokes.js), and an undo
// that would fill it waits (useInkDocument.js). Unmarked when the DELETE
// is known not to have landed, and by dropDraft.
const deleting = new Set();
export function markDeleting(id) { deleting.add(id); }
export function unmarkDeleting(id) { deleting.delete(id); }
export const isDeleting = (id) => deleting.has(id);
// A block that comes back into the tree after its deletion (an undo of an
// erasure, a cut, a merge) is a fresh block: its next draft starts from no
// base. Left in place, the deleted draft's base (the old file) would make
// the server merge the re-upload three ways against the new block's empty
// drawing, and the strokes brought back would count as deleted there. Its
// listeners (onDropDraft: the saver, which forgets a PUT it owed the old
// block) hear of it.
const dropListeners = new Set();
export function onDropDraft(fn) { dropListeners.add(fn); return () => dropListeners.delete(fn); }
export function dropDraft(id) {
  drafts.delete(id);
  deleting.delete(id);
  journalDrop(id);
  for (const fn of dropListeners) fn(id);
}
// `upload`: the draft's bytes and name when they are worked out already
// (nameLater), else null.
export function dirtyDrafts() {
  return [...drafts.entries()].filter(([, d]) => d.dirty)
    .map(([id, d]) => ({ id, ink: d.ink, base: d.base, baseIds: d.baseIds, upload: named.get(d.ink) || null }));
}

// --- the draft journal (inkJournal.js) -----------------------------------------
// A draft's entry is written at once whenever the draft changes, its PUT
// goes (markSending) or the page may be going away (journalAll), except
// during an eraser pass, which changes a group every frame: then JOURNAL_MS
// after the pass's last frame. It is deleted when its upload lands
// (markSaved, markDeleted) or the block starts over (dropDraft), so an
// entry that outlives its tab is what a flush never landed, or may have
// landed unanswered (its `sent`). WebKit keeps no write a closing page
// makes, so a stroke drawn as the tab closes is kept by the write its
// change made at once, and a write put off past a change would leave it an
// older drawing. Entries carry the tab that wrote them, which holds a Web
// Lock named after itself while it lives, and are keyed by it: a page open
// restores only entries of tabs that are gone, never this tab's own or a
// tab still open (it is about to save them itself).
const JOURNAL_MS = 300;
const TAB = Math.random().toString(36).slice(2, 10);
const LOCK = (tab) => `gamma-ink-tab-${tab}`;
export const journalTab = () => TAB;
const journalKeys = new Map();     // block id → the key its entry is written under
const journalTimers = new Map();   // block id → the write an eraser pass waits for
// The journal's database opens as the page loads, not at its first write,
// which then goes at once (inkJournal.js openDb).
journal.openDb();
let lockHeld = false;
function holdTabLock() {
  if (lockHeld) return;
  lockHeld = true;
  try { globalThis.navigator?.locks?.request?.(LOCK(TAB), () => new Promise(() => {}))?.catch?.(() => {}); } catch { /* no Web Locks */ }
}
async function tabAlive(tab) {
  if (!tab) return false;
  if (tab === TAB) return true;
  try {
    const state = await globalThis.navigator?.locks?.query?.();
    return !!state?.held?.some((lock) => lock.name === LOCK(tab));
  } catch { return false; }
}
function journalLater(id) {
  clearTimeout(journalTimers.get(id));
  journalTimers.set(id, setTimeout(() => { journalTimers.delete(id); journalNow(id); }, JOURNAL_MS));
}
// Calls off the draft's pending write: one goes at once instead, or none is due.
function journalCancel(id) {
  clearTimeout(journalTimers.get(id));
  journalTimers.delete(id);
}
const entryOf = (d) => ({ bytes: bytesOf(d.ink), base: d.base || "", baseIds: d.baseIds || [], at: Date.now(), tab: TAB, sent: d.sent || [] });
function keyOf(id) {
  const key = journalKeys.get(id) || journal.journalKey(getCurrentWorkspace(), id, TAB);
  journalKeys.set(id, key);
  return key;
}
function journalNow(id) {
  const d = drafts.get(id);
  if (!d?.dirty) return null;
  holdTabLock();
  return journal.putEntry(keyOf(id), entryOf(d));
}
// The draft's entry, now, in place of a write an eraser pass waits for;
// → the write.
function journalWrite(id) {
  journalCancel(id);
  return journalNow(id);
}
// No entry of this tab's for a block it never wrote one for: nothing to
// delete, and no delete for the next write to wait behind (a new group's).
function journalDrop(id) {
  journalCancel(id);
  const key = journalKeys.get(id);
  if (!key) return;
  journalKeys.delete(id);
  journal.deleteEntry(key);
}
// Every dirty draft's entry, now (the page may be going away); → the writes.
export function journalAll() {
  const writes = [];
  for (const [id, d] of drafts) if (d.dirty) writes.push(journalWrite(id));
  return Promise.all(writes);
}
// On pagehide and on going hidden: a close fires both, in one task, and
// Firefox can stop a pagehide listener (this is the page's first).
if (typeof window !== "undefined" && typeof window.addEventListener === "function" && typeof document !== "undefined") {
  window.addEventListener("pagehide", journalAll);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") journalAll(); });
}

// Restoring: the workspace's entries are read once per tab (the first
// block asked for), and a block with any is restored the first time it is
// shown, one entry a visit — journal.restoredInk decides what comes back.
// The result is the block's dirty draft, based on the file the block
// names now, so it saves like any edit, and its entry becomes this tab's
// in the same write; another closed tab's entry for the block, and every
// entry of a block this tab drew on first, waits for the next visit. A
// block whose file changes while its restore runs is restored again,
// against the new file. onInkRestored's listeners hear of it ({id, ink,
// prior, ids}: the restored drawing, the block's file it was laid over,
// the strokes it adds), useInkDocument.js with the pill and its Discard.
// While `held()` says so (useInkDocument.js: the open page is set to
// Reading) no block is restored, nor is a restore under way finished: the
// entries wait as they are, and `releaseRestores` shows the blocks again
// once it no longer holds.
let entries = { ws: null, map: null };   // map: block id → [{key, entry}]
const restoring = new Set();
const restoredListeners = new Set();
const restoredQueue = [];
let held = () => false;
export function onInkRestored(fn) {
  restoredListeners.add(fn);
  while (restoredQueue.length) fn(restoredQueue.shift());
  return () => restoredListeners.delete(fn);
}
export function holdRestores(fn) { held = fn || (() => false); }
export function releaseRestores() { if (entries.map?.size) bump(); }
function restoreFor(block) {
  const ws = getCurrentWorkspace();
  if (entries.ws !== ws) {
    entries = { ws, map: null };
    const prefix = journal.journalPrefix(ws);
    journal.readEntries(prefix).then((found) => {
      if (entries.ws !== ws) return;
      const map = new Map();
      for (const [key, entry] of found) {
        const id = journal.keyBlock(key.slice(prefix.length));
        if (!map.has(id)) map.set(id, []);
        map.get(id).push({ key, entry });
      }
      entries.map = map;
      if (map.size) bump();
    });
    return;
  }
  const hits = entries.map?.get(block.id);
  if (!hits || restoring.has(block.id) || held()) return;
  entries.map.delete(block.id);
  if (drafts.has(block.id)) return;   // edited here already: this tab's draft rules
  restoring.add(block.id);
  let again = false;
  (async () => {
    for (const hit of hits) {
      if (drafts.has(block.id)) return;   // one restored, or drawn on here meanwhile: the rest wait
      if ((await restore(block, hit)) === "again") {
        again = true;
        entries.map?.set(block.id, [...(entries.map.get(block.id) || []), hit]);
      }
    }
  })().catch(() => {}).finally(() => {
    restoring.delete(block.id);
    if (again) bump();   // asked again, the block is restored against its new file
  });
}
const blockUrl = (block) => blockUrls.get(block.id) ?? (block.properties?.ink_url || "");
// The block's file as the server has it: {ink}, {gone} for a 404, {error}.
async function fetchFile(url) {
  try {
    return { ink: loadedInk(await fetchUpload(url)) };
  } catch (err) {
    return err?.status === 404 ? { gone: true } : { error: true };
  }
}
// Whether the block's `url` is an upload the entry's tab made (one it sent
// a PUT for, or the one the entry's own bytes make) and the server lacks
// it: the pagehide flush sends the block's PUT beside the upload, naming
// the file by its hash (docs/dev/handwriting.md "Fences"), and the PUT
// landed while the upload did not (a group past the flush's keepalive
// budget goes as plain fetches, and the closing page may cut off the
// upload and not the PUT). Then the entry is that drawing, whole.
async function lostUpload(url, entry) {
  if (typeof entry?.bytes !== "string") return false;
  if (!(Array.isArray(entry.sent) && entry.sent.includes(url))) {
    try { if ((await uploadName(entry.bytes)) !== url) return false; } catch { return false; }
  }
  return !!(await fetchFile(url)).gone;
}
// One entry restored into its block; → "again" when the block's file
// changed while it ran.
async function restore(block, { key, entry }) {
  if (await tabAlive(entry?.tab)) return null;
  const url = blockUrl(block);
  const current = url ? await loadInk(url) : null;
  const lost = !!url && !current && await lostUpload(url, entry);
  if (url && !current && !lost) return null;   // the block's file did not load: leave the entry for the next visit
  // What the entry's change counts from: the newest upload its tab sent a
  // PUT for that the server has (that PUT may have landed unanswered), else
  // the file its draft was edited from. A lost upload comes back whole, and
  // its save uploads it again. A block that names no file took none of
  // those PUTs, since one that lands names a file and nothing names none
  // again: they did not land (a group's first PUT that reached the server
  // before the group's insert, answered 404 after its tab was gone). Nor
  // did they when the block still names the entry's own base: a PUT that
  // lands names its upload, and the base is not named again (but by a
  // byte-identical revert). The upload may be stored all the same (the
  // close cut the PUT off after it), and counting from it would take the
  // strokes it added for strokes the server deleted.
  let baseUrl = entry?.base || "", base = null;
  if (!lost && url !== baseUrl) {
    for (const sent of url && Array.isArray(entry?.sent) ? [...entry.sent].reverse() : []) {
      if (typeof sent !== "string" || !sent) continue;
      if (sent === url) { baseUrl = url; break; }
      const got = await fetchFile(sent);
      if (got.error) return null;                // not known to be gone: the next visit tries again
      if (got.ink) { baseUrl = sent; base = got.ink; break; }
    }
    if (!base && baseUrl && baseUrl !== url) {
      const got = await fetchFile(baseUrl);
      if (got.error) return null;
      base = got.ink || null;
    }
  }
  const result = journal.restoredInk(entry, { url, current, base, baseUrl, lost });
  if (!result) { journal.deleteEntry(key); return null; }
  if (drafts.has(block.id)) return null;         // drawn on here meanwhile: the entry waits for the next visit
  if (blockUrl(block) !== url) return "again";   // someone saved meanwhile: against their file, so Discard's prior is it
  if (held()) return "again";                    // set to Reading meanwhile: the entry waits until it is lifted
  drafts.set(block.id, { ink: result.ink, dirty: true, url: "", base: url, baseIds: strokeIds(current), sent: [] });
  // the entry is this tab's now, in one write with the closed tab's going
  holdTabLock();
  journalKeys.delete(block.id);
  journal.moveEntry(key, keyOf(block.id), entryOf(drafts.get(block.id)));
  nameLater(result.ink);
  bump();
  const prior = current || { ...result.ink, strokes: [] };
  const report = { id: block.id, ink: result.ink, prior, ids: result.ids };
  if (restoredListeners.size) for (const fn of restoredListeners) fn(report);
  else restoredQueue.push(report);
  return null;
}
