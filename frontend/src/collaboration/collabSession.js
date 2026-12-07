// The page's live session as a plain state machine — no React, no globals:
// the hook in collaboration/usePageCollab.js wires it to the app (fetch, WebSocket, React state)
// and the node tests drive it with fakes. One session per tab; it
//   - turns the block tree's transitions into ops (blockOps.diffTrees) and
//     sends them in debounced batches to POST /api/pages/{id}/ops — the
//     HTTP response is the ack (positions the server re-keyed come back
//     in it); HTTP saves continue when the socket drops, and a tab that
//     closes sends every unsaved edit at once with keepalive, one going
//     hidden its next batch (hide; queued edits are not durable offline).
//     A batch holds at most MAX_OPS ops and keeps its id until the server
//     answers it, so a retry of a batch that did land is answered, not
//     applied twice; failed sends are retried, ever longer apart, never
//     given up, and a notice (onSaveNotice) stays up while edits wait;
//   - holds the page's websocket (/api/ws/page/{id}): incoming `ops`
//     batches from other clients are applied to the tree through
//     onRemoteOps, `reload` refetches, presence (`join` / `leave` /
//     `cursor`) lands in `peers`, and our own cursor goes out throttled —
//     except while we have unflushed edits: then the caret rides on the
//     batch itself (`cursor` on the POST, echoed on the fan-out), so the
//     others place it against the text it belongs to instead of an older
//     copy (offsets past the typed text would land it a few characters
//     off, and stay off once the batch mapped it further);
//   - reconciles concurrent edits of one block: a remote content `set`
//     for a block we have an unacknowledged `set` in flight for is deferred,
//     then applied only if the server ordered it AFTER ours (its seq is
//     higher than our ack's) — otherwise ours is the newer value and it is
//     dropped; structure and properties the other way round: remote
//     batches applied here after our edits but ordered before them on the
//     server get our batch put back on top when it comes by (`reassert`);
//     a text box or a picture, which every change sends whole, is merged
//     key by key on the server, and here a remote one meets our changes
//     still on their way the same way (`ahead`);
//   - catches up after a reconnect from the op log (GET …/ops?since=), or
//     asks for a reload when the log no longer reaches back;
//   - reads that same log every POLL_MS while the socket can't connect
//     (`fallback`: POLL_AFTER_FAILS attempts in a row ended without a
//     hello — a proxy that drops WebSocket upgrades), the tab visible: the
//     others' edits still arrive, through the same ordered inbox, without
//     presence either way; the socket is tried again every SOCKET_PROBE_MS
//     and its hello ends the polling;
//   - heals a batch the server refused for naming a block it doesn't have
//     (404 with `missing`) while the base holds that block: the block goes
//     out again ahead of the batch, where this tab has it, rather than the
//     whole queue being dropped and the page reloaded without our edits;
//   - survives a batch the page changed under (the server's `conflict`: a
//     block gone, moved to another page, a move making a cycle) or with an
//     op only a work folder's vault makes (`locked`): the op it names, and
//     for a block gone every op depending on it, are dropped, the rest goes
//     out again and the page is refetched; every fetched tree gets this
//     tab's unsaved edits laid over it (`overlay`), so a reload never shows
//     — or bases a diff on — a page without them;
//   - sends a block joined to another as one op (blockOps.withMerges): a
//     merge refused keeps its block on the server, and the refetch brings
//     it back here; a heal of the block it joins to, which goes only for
//     text written there, sends that block as it was before the join and
//     the merge behind it;
//   - holds a page's edits while the page is in Recently deleted (the
//     server's 404 for it, or a `trashed` message): nothing is dropped or
//     sent until the page loads again (restored);
//   - hands on the journal's rows a batch made or changed (`changes`: a
//     tracked edit's suggestion, gamma/change_tracking.py), which its ack
//     and its fan-out carry, in the batches' order and before the batch's
//     ops land (onChanges), so one render shows the text and its
//     suggestion together (an ack whose batch landed first from a copy
//     without them, the log's, has the page's suggestions read again
//     instead: onAiChanges); and tells which blocks have text of this tab's
//     on its way (`textPending`), whose drawing of a suggestion waits for
//     the server's word on it.
//
// The "base" tree is what the server is known to hold from this tab's point
// of view once the queue has landed: every commit diffs against it and
// advances it; remote ops advance it too. Positions live in one Map shared
// with blockOps.
import {
  PLACED, applyOps, diffTrees, indexTree, propsPatch, pushOp, seedPositions, someNode, withMerges, withTexts,
} from "../shared/model/blockOps.js";
import { t } from "../shared/i18n/i18n.js";
import { refusalWords } from "./conflictKinds.js";

// The nudges a socket passes on whichever page it is of.
const ANY_PAGE = new Set(["hello", "inbox", "ai_changes", "computer", "ocr", "reading", "review_mode"]);

export const TYPING_DEBOUNCE_MS = 350;
export const STRUCTURAL_DEBOUNCE_MS = 80;
export const CURSOR_THROTTLE_MS = 80;
export const RETRY_MS = 3000;      // the first retry of a failed save; doubles each time …
export const MAX_RETRY_MS = 60000; // … up to this
export const MAX_RESCUES = 20; // blocks re-sent between two saves that go through, before a refusal is a conflict
export const MAX_OPS = 500;        // ops per batch, and …
export const MAX_CONTENT = 200_000; // … characters per block: the server's limits (gamma/ops.py)
// Without a socket (`fallback`, docs/dev/collab.md "The client"):
export const SOCKET_HELLO_MS = 10000;  // an attempt without its hello this long is given up and counted
export const POLL_AFTER_FAILS = 2;     // attempts in a row without a hello before the op log is polled
export const POLL_MS = 2000;           // the poll's cadence while the tab is visible
export const SOCKET_PROBE_MS = 60000;  // while polls answer, the socket is tried again this often
export const POLL_COMMENTS_EVERY = 15; // a run refetches the threads on its first answer and every this many after
const SOCKET_OPEN = 1; // WebSocket.OPEN
const CLOSE_REVOKED = 4403; // the server closed the socket: no access to the page any more

function pageSession(pageId = "") {
  return {
    pageId, base: [], pos: new Map(), queue: [], timer: null, sending: null,
    out: null, // the batch out ({id, ops, cursor}), kept until the server answers it
    sealed: [], // the queue's first batches as hide() named them, [{id, n}]: n ops under that id (send)
    acked: 0, // the seq of our newest answered batch: an own batch after it is the one out
    handed: new Set(), // the seqs of our batches out whose journal rows a copy of them handed on (handOn)
    inflight: new Map(), deferred: new Map(), retries: 0, rescues: 0, seq: 0,
    remote: 0, // remote batches applied so far; `queueMark`: the count when the queue last started
    queueMark: 0,
    pending: new Map(), catchingUp: null, reloading: false,
    problem: "", // why edits of this page wait (a failed save), "" when none do
    tooLong: new Map(), // id → {text, base}: text over MAX_CONTENT held back; the base keeps `base`
    gone: null, // {trashed}: the page is in Recently deleted (or deleted) — its edits wait, unsent
  };
}

// The base of a tree on screen: text held back as too long is replaced by
// the last text that can be saved.
const heldBack = (s, tree) => (s.tooLong.size
  ? withTexts(tree, new Map([...s.tooLong].map(([id, h]) => [id, h.base]))) : tree);

const sameCursor = (a, b) => !!a && !!b && a.block === b.block && a.anchor === b.anchor && a.head === b.head;

// A failed request worth another try (err.status, 0 when there was no
// answer): offline, a server error, a timeout, rate limiting — not a
// refusal. App's refetch of the page follows the same rule.
export const retryableStatus = (status) => !(status >= 400 && status < 500) || status === 408 || status === 429;

// The status of a failed call: utils.apiJson throws a 401 as a bare
// "401 Unauthorized" Error without one.
const statusOf = (err) => err?.status || (/^401\b/.test(err?.message || "") ? 401 : 0);

// Why edits wait, in words (never the browser's "Failed to fetch").
function saveProblem(err) {
  const status = statusOf(err);
  if (!status) return t("Not saved yet — the server can't be reached. Retrying…");
  if (status === 401) return t("Not saved yet — you're signed out. Sign in again and your edits are saved.");
  if (status === 409) return t("Not saved yet — this browser is signed in to another account now. Sign in again and your edits are saved.");
  return t("Not saved yet — the server answered {status}. Retrying…", { status });
}

// Our changes of `key` (a text box's `text_box`, a picture's `picture`:
// blockOps PLACED) the server has not applied yet: the queue, and the batch
// out unless its own fan-out came by (`landed`).
const unappliedPlaced = (s, key) => [...(s.out && !s.out.landed ? s.out.ops : []), ...s.queue]
  .filter((q) => q.op === "set" && q.props && key in q.props);

// A remote set of a text box or a picture: as it will be once our changes
// of it still on their way land after it. The server merges each key by
// key (gamma/ops.py PLACED_KEYS), so theirs alone would take our change off
// the screen until the ack, and out of the next edit's diff.
function ahead(s, op) {
  if (op.op !== "set" || !op.props) return op;
  let props = op.props;
  for (const [key, { merge }] of Object.entries(PLACED)) {
    const value = op.props[key];
    if (!value || typeof value !== "object") continue;
    const ours = unappliedPlaced(s, key).filter((q) => q.id === op.id);
    if (!ours.length) continue;
    const next = ours.reduce((v, q) => (q.base_props && key in q.base_props
      ? merge(v, q.props[key], q.base_props[key]) : q.props[key]), value);
    props = { ...props, [key]: next };
  }
  return props === op.props ? op : { ...op, props };
}

// Our batch in its place in the order: the text boxes and pictures it set
// as the server stored them (merged onto someone else's change), where this
// tab holds something else and no newer change of ours to them is on its
// way (the server merges that one onto these, and its answer brings the
// result). This tab holds something else after a refetch, for one:
// `overlay` lays our batch over the fetched value whole.
function storedPlaced(s, ops) {
  const here = indexTree(s.base, s.pageId);
  const newer = new Map(Object.keys(PLACED).map((key) => [key, new Set(unappliedPlaced(s, key).map((q) => q.id))]));
  const out = [];
  for (const op of ops) {
    if (op.op !== "set" || !op.props || !here.has(op.id)) continue;
    const props = {};
    for (const [key, { normalize }] of Object.entries(PLACED)) {
      const value = op.props[key];
      if (!value || typeof value !== "object" || newer.get(key).has(op.id)) continue;
      const held = here.get(op.id).node.properties?.[key];
      if (JSON.stringify(normalize(held)) !== JSON.stringify(normalize(value))) props[key] = value;
    }
    if (Object.keys(props).length) out.push({ op: "set", id: op.id, props });
  }
  return out;
}

// The block whose text `op` writes: a content set's, a merge's target.
const textOf = (op) => (op.op === "merge" ? op.into : op.op === "set" && op.content !== undefined ? op.id : null);

// Split `ops` into those that no longer apply now that the blocks in
// `gone` vanished (their own ops, and inserts under them — whose ids join
// `gone`, so ops on those go too — and moves and merges into them) and the
// rest.
function dependents(ops, gone) {
  const kept = [], dropped = [];
  for (const op of ops) {
    const under = (op.op === "insert" || op.op === "move") && gone.has(op.parent);
    if (gone.has(op.id) || under || (op.op === "merge" && gone.has(op.into))) {
      if (op.op === "insert") gone.add(op.id);
      dropped.push(op);
    } else kept.push(op);
  }
  return { kept, dropped };
}

// The blocks `ops` make (inserts) under the page's top-level block that
// holds `refused`, an insert the server would not keep as a suggestion,
// itself included: the paste it is part of, which goes whole. A paste
// longer than a batch goes on in a suggestion of its own on the server
// (gamma/change_tracking.py), whose refusal names one of its blocks under
// blocks an earlier batch made; taking every block made under the same
// top leaves none of it to be refused again.
function pasteOf(s, refused, ops) {
  const here = indexTree(s.base, s.pageId);
  let top = refused.id;
  for (let at = refused.parent, n = 0; at && at !== s.pageId && n < 10000; at = here.get(at)?.parent, n++) top = at;
  const under = new Set([top]);
  const hit = here.get(top);
  if (hit) someNode(hit.node, (node) => { under.add(node.id); return false; });
  return new Set([refused.id, ...ops.filter((op) => op.op === "insert" && under.has(op.id)).map((op) => op.id)]);
}

// The blocks a merge in `ops` joins to, each with its text before the first
// of `ops` wrote to it. The base holds what those ops come to, so a rescue
// sending the base's text would have the merge add its block's a second time.
function unjoined(ops) {
  const first = new Map(), out = new Map();
  for (const op of ops) {
    const id = textOf(op);
    if (id === null) continue;
    if (!first.has(id)) first.set(id, op.base ?? "");
    if (op.op === "merge") out.set(id, first.get(id));
  }
  return out;
}

// How many of the queue's ops hide() has named into batches (`sealed`).
const sealedOps = (s) => s.sealed.reduce((n, b) => n + b.n, 0);

// The named batches over what is left of the queue (`kept`, in order): each
// loses the ops dropped from it and keeps its name; one left empty goes.
function resealed(s, kept) {
  const left = new Set(kept);
  let at = 0;
  return s.sealed.map((b) => ({ ...b, n: s.queue.slice(at, at += b.n).filter((op) => left.has(op)).length }))
    .filter((b) => b.n);
}

// deps:
//   clientId              — this tab's id (goes on every batch and the socket URL)
//   api(path, init, opts) — JSON call under /api; rejects with err.status on
//                           an HTTP error (utils.apiJson; opts {keepalive:
//                           'critical'} sends it through the page's keepalive
//                           ledger)
//   openSocket(pageId)    — a WebSocket-like object for the page's room
//                           (onopen/onmessage/onclose/onerror, send, close,
//                           readyState)
//   keepalivePost(path, body) — fire-and-forget POST while the tab closes or
//                           is hidden (the page's keepalive ledger, priority
//                           'critical')
//   opts()                — the live options, read on every use so callers
//                           may pass fresh closures:
//       pageId                        the open page (root block id); "" → idle
//       canWrite                      false in a read-only share view (presence only)
//       onRemoteOps(ops, pageId, pos) apply a batch from another client to the
//                                     tree (pos: the shared id → position map)
//       onReload(pageId)              refetch the tree (a change ops can't express)
//       onStatus(text)                the status line
//       onSaveNotice(text, kind)      a notice that outlasts the status line:
//                                     "pending" — edits wait (a failed save being
//                                     retried, text too long), up until text is ""
//                                     again; "rejected" — a batch was refused for
//                                     good and dropped, or edits of a block gone
//       onGone(pageId, gone)          the open page went to Recently deleted
//                                     ({trashed}: its trash entry, when known) —
//                                     its edits wait — or is back (null)
//       onInkLive(msg)                a peer's handwriting stroke in progress
//                                     (`ink-live`, ink/inkLive.js)
//       onBuild(build)                the server's build, from the hello or a poll's
//                                     answer (the build fence, ink/buildFence.js: a
//                                     tab left open across an update stops drawing)
//       onComments(msg)               someone wrote a comment on the page
//                                     ({t: "comments", block_id, thread_id}), or
//                                     the socket (re)joined or a poll run began or
//                                     came round again (msg null): refetch the
//                                     page's threads (comments/useComments.js)
//       onVault()                     a synced vault's round touched the page
//                                     ({t: "vault"}), or the socket (re)joined or
//                                     a poll run began or came round again and a
//                                     message may have been missed: refetch how
//                                     it stands with this computer
//                                     (vault/useVault.js)
//       onComputer()                  a computer that keeps the account's
//                                     vaults announced itself or went
//                                     ({t: "computer"}, the account's,
//                                     whichever page carries it), or the
//                                     socket (re)joined or a poll run began
//                                     or came round again: refetch which
//                                     computers keep the page
//                                     (vault/usePageComputer.js)
//       onOcr(msg)                    the recognized text of a stored PDF changed
//                                     ({t: "ocr", doc_id, stamp}: a recognition or a
//                                     forget of it ended, the workspace's file,
//                                     whichever page carries it), or the socket
//                                     joined again after it dropped or a poll run
//                                     began or came round again (msg null): refetch
//                                     the recognition of that file, or of the one
//                                     on screen (pdf/ocrState.js refresh)
//       onChanges(pageId, changes)    a batch on the page made or changed journal
//                                     rows ({rows, dropped, closed}: its ack's, or its
//                                     fan-out's to a member who edits), in the
//                                     batches' order, called before its ops land
//                                     (chat/noteReview.js merge)
//     onRemoteOps also gets the base the ops were applied to (`before`, what
//     the server held before them), for the undo history's text rebase.
//   onPeers(peers), onMe(me) — presence changes (the hook's React state); me is
//                               {client, connected, via}: connected while the page
//                               is live, via "socket" (a hello) or "poll" (reads answer)
//   onQueued()                — a local edit was queued (the clone's sync pill shows it as pending)
//   onInbox()                 — the account has something new in its inbox ({t: "inbox"},
//                               content-free; the hook dispatches the window event gamma:inbox)
//   onAiChanges(pageId)       — a suggestion on the page was made, dropped, accepted,
//                               rejected, undone or redone, anyone's ({t: "ai_changes",
//                               ws, page_id}, content-free, on any page: its page_id), and
//                               on every hello for the socket's page, as a poll run
//                               begins, comes round again or reads others' batches (the
//                               log carries no rows), and when our ack's rows come after
//                               the log's copy of its batch; the hook dispatches the window event
//                               gamma:ai-changes
//   onReading(msg)            — the account set a page to Reading or lifted it ({t:
//                               "reading", ws, page_id, on}, on any page); the hook
//                               dispatches the window event gamma:reading
//   onReviewMode()            — the account's Editing / Reviewing changed ({t:
//                               "review_mode"}, on any page), or the socket joined again
//                               after it dropped; the hook dispatches gamma:review-mode
//   timers                — {set(fn, ms) → id, clear(id)}; default the globals
//   fallback              — poll the op log while the socket can't connect (the
//                           hook passes true; without it none of that is armed:
//                           no hello deadline, no poll)
//   hidden()              — whether the tab is hidden: a hidden tab polls nothing
//                           (default: never)
export function createCollabSession({ clientId, api, openSocket, keepalivePost, opts, onPeers, onMe, onQueued, onInbox, onAiChanges,
  onReading, onReviewMode, timers, fallback = false, hidden = () => false }) {
  const later = timers?.set || ((fn, ms) => globalThis.setTimeout(fn, ms));
  const cancel = timers?.clear || ((id) => globalThis.clearTimeout(id));
  const o = () => opts();
  // Batch ids: this tab's own (the server keys them by client id too);
  // batchId(n) is the n-th.
  const batchPrefix = Math.random().toString(36).slice(2, 8);
  let batchCount = 0;
  const batchId = (n) => `${batchPrefix}${n.toString(36)}`;
  const nextBatchId = () => batchId(++batchCount);

  const st = {
    session: pageSession(),   // queued writes retain their page after navigation
    sessions: new Set(),      // pages with queued or unacknowledged writes
    ws: null,
    wsPage: "",
    page: "",                 // the page connect() follows
    open: null,               // its next socket attempt (retryNow({socket}))
    backoff: 1000,
    closed: true,
    reconnectTimer: null,
    probe: false,             // the attempt armed is the minute's probe (polls answer)
    fails: 0,                 // attempts in a row that ended without a hello
    helloTimer: null,         // the hello deadline of the attempt open (fallback)
    // The poll (fallback): on from POLL_AFTER_FAILS failures until a hello,
    // whatever page is open; its runs (`pollRun`, bumped whenever one stops:
    // a hello, disconnect) let a late answer be told from a current one.
    polling: false,
    pollTimer: null,
    pollRun: 0,
    pollOk: false,            // the last poll answered: the page is live over HTTP
    pollRetries: 0,           // failed polls in a row (the backoff)
    pollFresh: true,          // the next answer is a run's first
    pollAnswers: 0,           // answers since the threads were last refetched
    pollGone: false,          // the page answered 404: onReload was asked, once
  };
  let peers = [];       // other clients on the page
  let me = { client: clientId, connected: false, via: null };
  const setPeers = (next) => {
    peers = typeof next === "function" ? next(peers) : next;
    onPeers?.(peers);
  };
  const setMe = (next) => {
    const v = typeof next === "function" ? next(me) : next;
    if (v === me) return;
    me = v;
    onMe?.(me);
  };

  // The open page's blocks with text of this tab's on its way (content sets
  // queued or out, `inflight`), as a store a row reads (editor/BlockTree.jsx:
  // its suggestion's drawing waits for the server's word on that text):
  // `has(id)`, and `subscribe(fn)`, told when a block comes or goes.
  const pendingListeners = new Set();
  const textPending = {
    has: (id) => st.session.inflight.has(id),
    subscribe: (fn) => { pendingListeners.add(fn); return () => pendingListeners.delete(fn); },
  };
  const pendingMoved = (s) => { if (s === st.session) for (const fn of pendingListeners) fn(); };

  // --- presence out: state ---------------------------------------------------

  // latest: the caret as last reported by the editor (what a batch carries);
  // last: the caret the others were last told about (standalone or on a
  // batch); pending: a standalone send waiting for the throttle / a flush.
  const cursor = { latest: null, last: null, pending: null, timer: null };

  // The throttled standalone send. While a batch is queued or in flight the
  // caret waits: the batch carries it, and a standalone message could
  // overtake the batch and be read against text the others don't have yet.
  function armCursor() {
    const c = cursor;
    if (c.timer || !c.pending) return;
    c.timer = later(() => {
      c.timer = null;
      const p = c.pending;
      if (!p) return;
      if (st.session.queue.length || st.session.sending || st.session.out) return; // re-armed once the batch is acked
      c.pending = null;
      if (sameCursor(p, c.last)) return;
      if (!st.ws || st.ws.readyState !== SOCKET_OPEN) return;
      c.last = p;
      try { st.ws.send(JSON.stringify({ t: "cursor", ...p })); } catch {}
    }, CURSOR_THROTTLE_MS);
  }

  // A peer's caret that came with its batch: the positions are in the text
  // the batch produced, so the editor places them fresh (the `rev` bump)
  // rather than mapping an older caret through the change.
  function placePeer(client, cur) {
    if (!client || !cur) return;
    setPeers((prev) => prev.map((p) => (p.client === client
      ? { ...p, block: cur.block || "", anchor: cur.anchor ?? -1, head: cur.head ?? -1, rev: (p.rev || 0) + 1 }
      : p)));
  }

  // --- save notices ---------------------------------------------------------

  // The "pending" notice: text held back as too long on the open page, else
  // why some page's edits wait (not the open page's own Recently deleted:
  // App shows that on the page, with Restore). Reported only when it changes.
  let shown = "";
  function notice() {
    const long = st.session.tooLong.size
      ? t("A note is too long to save (at most {max} characters) — shorten it or split it into several notes.",
        { max: MAX_CONTENT.toLocaleString() })
      : "";
    const text = long || [st.session, ...st.sessions]
      .map((s) => (s.gone && s === st.session ? "" : s.problem)).find(Boolean) || "";
    if (text === shown) return;
    shown = text;
    o().onSaveNotice?.(text, "pending");
  }
  function setProblem(s, text) {
    if (s.problem === text) return;
    s.problem = text;
    notice();
  }

  // --- outgoing ops ----------------------------------------------------------

  // Changes the server made that this tab's base and screen don't show yet
  // (a merge, remote text held back until our ack, an insert that found its
  // block already there): the base takes them, and the screen when this is
  // the open page.
  function land(s, ops, own = false) {
    if (!ops.length || s !== st.session) return;
    const before = s.base;
    s.base = applyOps(s.base, ops, s.pageId, s.pos);
    o().onRemoteOps?.(ops, s.pageId, s.pos, before, own);
  }

  // Our batch was acked (`applied`: its ops as the server applied them)
  // after this tab applied remote batches made since the batch's edits
  // were: here theirs came last, on the server ours did (their seqs are
  // lower). Where both touched the same thing, ours goes back on top — a
  // block moved by both, one theirs deleted and ours re-created (a rescue:
  // with the text it has here), a property both set — unless a newer edit
  // of ours to that block is still queued. Structure is replayed in the
  // batch's order; text is not (the in-flight bookkeeping decides it).
  // `own`: no undo-history rebase.
  function reassert(s, applied) {
    const newer = new Map(); // id → our ops queued since
    for (const op of s.queue) newer.set(op.id, [...(newer.get(op.id) || []), op]);
    const shaped = (id) => (newer.get(id) || []).some((op) => op.op !== "set");
    const here = indexTree(s.base, s.pageId);
    // A block the batch itself deletes, with a block it holds then (a note
    // made and removed within one batch), stays gone.
    const deleted = new Set(applied.filter((op) => op.op === "delete").map((op) => op.id));
    const parentOf = new Map(applied.filter((op) => op.op === "insert" || op.op === "move").map((op) => [op.id, op.parent]));
    const doomed = (id) => {
      for (let at = id, n = 0; at && n < 10000; n++) {
        if (deleted.has(at)) return true;
        at = parentOf.get(at) ?? here.get(at)?.parent;
      }
      return false;
    };
    const again = [], revived = new Set();
    for (const op of applied) {
      if ((op.op === "move" || op.op === "delete") && !shaped(op.id)) again.push(op);
      else if (op.op === "insert" && !here.has(op.id) && !shaped(op.id) && !doomed(op.id)) {
        again.push(op);
        revived.add(op.id);
      } else if (op.op === "set" && revived.has(op.id)) again.push(op);
      else if (op.op === "set" && op.props) {
        const later = (newer.get(op.id) || []).filter((q) => q.op === "set" && q.props);
        const keys = Object.keys(op.props).filter((k) => !later.some((q) => k in q.props));
        if (keys.length) again.push({ op: "set", id: op.id, props: Object.fromEntries(keys.map((k) => [k, op.props[k]])) });
      }
    }
    for (const id of revived) for (const op of newer.get(id) || []) again.push(op); // its text typed since
    land(s, again, true);
  }

  // One content set of ours for block `id` is settled (acked or dropped).
  // false while more of ours for the block are still queued or out; else
  // the block is no longer protected and the remote set held back for it
  // (or null) is handed over.
  function settle(s, id) {
    const n = (s.inflight.get(id) || 1) - 1;
    if (n > 0) { s.inflight.set(id, n); return false; }
    if (s.inflight.delete(id)) pendingMoved(s);
    const d = s.deferred.get(id) || null;
    s.deferred.delete(id);
    return d;
  }

  // Content sets of ours that will never land (dropped): remote text held
  // back for their blocks applies now.
  function forget(s, ops) {
    const late = [];
    for (const op of ops) {
      if (textOf(op) === null) continue;
      const d = settle(s, textOf(op));
      if (d) late.push(d.op);
    }
    land(s, late);
  }

  // Ops re-creating block `id` and its subtree as the base holds them, or
  // null when the base doesn't have it or the budget is spent. Re-inserting
  // an id the server does have leaves that block as it is there
  // (create-if-absent), so descendants that did reach it converge instead
  // of failing; a move then puts the block where this tab has it — the
  // server may hold it under a block this very batch deletes (someone moved
  // it there meanwhile), and it must leave before that delete takes it along.
  // `ops`: the batch and the queue behind it, which go out after these.
  function rescue(s, id, ops) {
    if (!id || s.rescues >= MAX_RESCUES) return null;
    const hit = indexTree(s.base, s.pageId).get(id);
    if (!hit) return null;
    const out = [], before = unjoined(ops);
    const walk = (node, parent) => {
      const position = s.pos.get(node.id);
      out.push({ op: "insert", id: node.id, parent, ...(position ? { position } : {}),
        content: before.get(node.id) ?? (node.content || ""), props: node.properties || {} });
      if (node === hit.node) out.push({ op: "move", id: node.id, parent, ...(position ? { position } : {}) });
      for (const c of node.children || []) walk(c, node.id);
    };
    walk(hit.node, hit.parent);
    return out;
  }

  // Park the page's edits: it is in Recently deleted (`trashed`: its entry,
  // when the server said) or gone. Nothing is dropped and nothing sent — the
  // batch out keeps its id, typing still queues — until the page loads
  // again (restored: `commit` of a load resumes).
  function park(s, trashed = null) {
    if (s.timer) { cancel(s.timer); s.timer = null; }
    const news = !s.gone || (!!trashed && !s.gone.trashed);
    if (news) s.gone = { trashed: trashed || s.gone?.trashed || null };
    setProblem(s, s.out || s.queue.length
      ? t("Edits to a page in Recently deleted are kept here and saved if it is restored.") : "");
    if (news && s === st.session) o().onGone?.(s.pageId, s.gone);
  }
  function unpark(s) {
    if (!s.gone) return;
    s.gone = null;
    s.retries = 0;
    setProblem(s, "");
    if (s === st.session) o().onGone?.(s.pageId, null);
    if ((s.out || s.queue.length) && !s.sending) {
      if (s.timer) cancel(s.timer);
      s.timer = later(() => { s.timer = null; send(s); }, 0);
    }
  }

  // Send the page's batch: the one out again (a retry, or what is left of a
  // refused one), else the next MAX_OPS ops of the queue, in order — the
  // rest follows the ack — or the next batch hide() named, its ops under
  // its name. The batch keeps its id until the server answers it: a retry
  // of one whose answer was lost, or whose copy hide() sent landed first,
  // is answered, not re-applied. `keepalive`: through the page's keepalive
  // ledger (hide).
  function send(s = st.session, keepalive = false) {
    if (s.sending) return s.sending;
    if (s.gone) return false; // parked until the page is back
    if (!s.out) {
      if (!s.queue.length) return null;
      // Our caret in the text this batch produces, for the page it belongs to.
      const cur = s === st.session && cursor.latest ? cursor.latest : null;
      const named = s.sealed.shift();
      s.out = { id: named?.id || nextBatchId(), ops: s.queue.splice(0, named?.n || MAX_OPS), cursor: cur, mark: s.queueMark };
    }
    const page = s.pageId;
    const batch = s.out;
    const { ops, cursor: cur } = batch;
    if (s.timer) { cancel(s.timer); s.timer = null; }
    const c = cursor;
    const p = (async () => {
      let saved = false;
      try {
        const res = await api(`/pages/${encodeURIComponent(page)}/ops`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ client: clientId, batch: batch.id, ops, ...(cur ? { cursor: cur } : {}) }),
        }, keepalive ? { keepalive: "critical" } : undefined);
        s.out = null;
        s.retries = 0;
        s.rescues = 0;
        setProblem(s, "");
        // What the others were told: the caret as the server stored it (it
        // is remapped when a merge moved the text under it).
        if (cur && s === st.session) c.last = res.cursor && res.cursor.block ? res.cursor : cur;
        // The ack: final positions, the text the server actually stored
        // for each content set (a merge onto someone else's change comes
        // back different from what we sent), and the deferred remote sets
        // decided.
        const stored = new Map(), found = new Map();
        for (const op of res.ops || []) {
          if ((op.op === "insert" || op.op === "move") && op.position) s.pos.set(op.id, op.position);
          if (op.op === "set" && op.content !== undefined) stored.set(op.id, op.content);
          if (op.op === "insert") found.set(op.id, op);
        }
        const ackSeq = res.seq || 0;
        s.acked = Math.max(s.acked, ackSeq);
        // Its rows already handed on by a copy of it (its fan-out); an older
        // batch of ours is answered already, or never will be.
        const handed = s.handed.has(ackSeq);
        for (const n of s.handed) if (n <= ackSeq) s.handed.delete(n);
        // The batch is behind this tab already: a copy of it from the log,
        // which carries no rows, or a load read past it, came first. Its
        // rows may be older than those a later batch brought, so the page's
        // suggestions are read again instead of merged.
        const behind = s === st.session && !!ackSeq && ackSeq <= s.seq;
        // An ack proves only that this batch committed; earlier remote
        // batches may still be missing. Use the same ordered inbox as WS
        // (its journal rows with it). A page left meanwhile has no inbox
        // here, nor a fan-out: its acks, one at a time, hand its rows on.
        if (s === st.session) await receive({ ...res, client: clientId, mark: batch.mark });
        else if (res.changes) o().onChanges?.(page, res.changes);
        if (behind && res.changes && !handed) onAiChanges?.(page);
        const late = [], lateCursors = [];
        const moved = new Set(ops.filter((op) => op.op === "move").map((op) => op.id));
        for (const op of ops) {
          if (op.op === "insert") {
            // An insert the server already had leaves the block as it is
            // there (a retry, a rescue): this tab converges on it — unless
            // newer text of ours for it is on its way, or the batch moved
            // it on (a rescue: the echo is where it was before that).
            const got = found.get(op.id);
            if (got && !s.inflight.has(op.id) && !moved.has(op.id) && (got.parent !== op.parent || (got.content ?? "") !== (op.content ?? "")
                || Object.keys(propsPatch(op.props, got.props)).length)) late.push(got);
            continue;
          }
          const id = textOf(op);
          if (id === null) continue;
          const d = settle(s, id);
          if (d === false) continue;
          // (a merge sends no text: the join here is what it was to come to)
          const sent = op.op === "merge" ? indexTree(s.base, s.pageId).get(id)?.node.content : op.content;
          if (d && d.seq > ackSeq) { // theirs is newer: it wins
            late.push(d.op);
            if (d.cursor) lateCursors.push(d);
          } else if (stored.has(id) && stored.get(id) !== sent) {
            // The server merged our change onto text someone else wrote
            // since our base: their spans and ours both survive. Lands
            // like a remote op — only now that no newer set of ours for the
            // block is queued or in flight (that one's base is the text we
            // sent, so the server patches it onto the merge and its ack
            // brings the whole result).
            late.push({ op: "set", id, content: stored.get(id) });
          }
        }
        land(s, late);
        if (s === st.session) for (const d of lateCursors) placePeer(d.client, d.cursor);
        // A child our merge carried over that this tab doesn't hold (someone
        // else's merge had just given it to the block, or they made it
        // there): its move passed it by, and only a refetch shows it.
        if (s === st.session && ops.some((op) => op.op === "merge")) {
          const here = indexTree(s.base, page);
          if ((res.ops || []).some((op) => op.op === "move" && !here.has(op.id))) o().onReload?.(page);
        }
        saved = true;
      } catch (err) {
        saved = refused(s, batch, err);
      } finally {
        s.sending = null;
        if (!s.queue.length && !s.out) st.sessions.delete(s);
      }
      if ((s.out || s.queue.length) && !s.timer) send(s);
      else armCursor(); // a caret move held back while the batch was out
      return saved;
    })();
    s.sending = p;
    return p;
  }

  // A batch the server did not take. Returns what send() reports for it:
  // null when (what is left of) it goes out again at once, false when it
  // waits for a retry.
  function refused(s, batch, err) {
    const status = statusOf(err);
    const data = err?.data || {};
    const page = s.pageId;
    if (status === 404 && !data.missing && !data.conflict) {
      // The page itself is gone — in Recently deleted, most likely: the
      // edits wait for it to come back.
      park(s, data.trashed || null);
      return false;
    }
    // A block this batch already re-sent is missing again: the batch itself
    // removes it on the server (deletes what holds it there) — no rescue
    // can help, it is a conflict like any other. Nor for a block only a merge
    // of ours needs: whoever took it meant it to go, so the merge goes as a
    // conflict and its block stays. Text of ours on or under that block
    // brings it back, and the merge with it (`rescue` sends the text from
    // before the join).
    const waiting = [...batch.ops, ...s.queue];
    const others = waiting.filter((op) => op.op !== "merge" || op.into !== data.missing);
    const wanted = others.length === waiting.length
      || dependents(others, new Set([data.missing])).dropped.some((op) => op.content !== undefined);
    const lost = status === 404 && wanted && !batch.rescued?.has(data.missing) ? rescue(s, data.missing, waiting) : null;
    if (lost) {
      // The server never got this block (its insert was lost), lost it
      // since, or holds it under a block this batch deletes: send it again,
      // where this tab has it, ahead of the refused batch. Nothing of the
      // batch was written, so all of it goes out again (a new batch).
      s.rescues += 1;
      s.out = { ...batch, id: nextBatchId(), ops: [...lost, ...batch.ops],
        rescued: new Set([...(batch.rescued || []), data.missing]) };
      return null;
    }
    const failed = batch.ops[data.index];
    if (data.conflict && failed) {
      // The page changed under the batch (the block is gone, lives in
      // another page, the move would make a cycle), the op is one only a
      // work folder's vault makes (`locked`), or one too large to keep as
      // a suggestion while the account reviews (`untrackable`: a huge paste
      // or deletion): that op no longer applies, nor, for a vanished block
      // or one never made, does any op of the batch or the queue behind it
      // on that block (its subtree) — they all go at once, not one per
      // round trip. The rest goes out again — text edits keep the base they
      // were made from, so the server merges them — and the page is
      // refetched: this screen still shows the refused change.
      let rest = batch.ops.filter((_, i) => i !== data.index), dropped = [failed];
      // A change too large to keep as a suggestion is that op alone (a huge
      // text, a deletion: its block stays as it is), unless it would make
      // a block: then the paste it is part of goes at once, what the batch
      // and the queue make with it (pasteOf) — what earlier batches made of
      // it stays — so none of it comes back to be refused again.
      const pasted = data.conflict === "untrackable" && failed.op === "insert" ? pasteOf(s, failed, [...rest, ...s.queue]) : null;
      const alone = data.conflict === "cycle" || data.conflict === "locked" || (data.conflict === "untrackable" && !pasted);
      if (!alone) {
        const named = /^(block|parent) (\S+) is outside this page/.exec(err?.message || "");
        const gone = pasted || new Set([data.missing || named?.[2] || failed.id]);
        if (failed.op === "insert") gone.add(failed.id);
        const inBatch = dependents(rest, gone);
        const inQueue = dependents(s.queue, gone);
        rest = inBatch.kept;
        s.sealed = resealed(s, inQueue.kept);
        s.queue = inQueue.kept;
        dropped = [failed, ...inBatch.dropped, ...inQueue.dropped];
      }
      forget(s, dropped);
      s.out = rest.length ? { ...batch, id: nextBatchId(), ops: rest } : null;
      const own = refusalWords(data.conflict, typeof data.detail === "string" ? data.detail : "");
      if (own || dropped.some((op) => op.op !== "delete" && op.op !== "move")) {
        // Text or a new note that can't be saved any more: never silently.
        const text = own || t("Someone else deleted or moved a note you were editing — that edit couldn't be saved.");
        o().onStatus?.(text);
        o().onSaveNotice?.(text, "rejected");
      }
      if (s === st.session) o().onReload?.(page);
      return null;
    }
    const signedOut = status === 401 || status === 409; // the X-Gamma-User guard: another account signed in
    if (signedOut || retryableStatus(status)) {
      // Offline, a server error, signed out: the batch waits, id and all,
      // and is tried again — ever longer apart, never given up (the
      // `online` event, the window regaining focus and a socket reconnect
      // try at once). Once the person signs in again it goes out. The
      // notice (the "save" pill, not the status line) goes once it is saved.
      s.retries += 1;
      setProblem(s, saveProblem(err));
      if (s.timer) cancel(s.timer); // a typing debounce armed while it was out
      s.timer = later(() => { s.timer = null; send(s); }, Math.min(RETRY_MS * 2 ** (s.retries - 1), MAX_RETRY_MS));
      return false;
    }
    // Refused for good (malformed, not allowed any more): this batch is
    // dropped and the page refetched to show what the server holds; the
    // rest of the queue still goes out. A workspace being deleted (423,
    // `workspace_deleting`) takes no edit any more: App, told by the fetch
    // wrapper, turns the tab read-only and says why on the status line, so
    // the dropped edit is only the save notice's. Nor does a page the
    // account set to Reading (423, `page_reading`: this tab had not heard
    // yet), which the fetch wrapper tells App of too (gamma:page-reading),
    // locking the page here.
    forget(s, batch.ops);
    s.out = null;
    const deleting = status === 423 && data.error === "workspace_deleting";
    const reading = status === 423 && data.error === "page_reading";
    const text = deleting ? t("This workspace is being deleted, so that edit was not saved.")
      : reading ? t("This page is set to Reading, so that edit was not saved.")
        : t("Save rejected: {message}", { message: err?.message || "" });
    if (!deleting) o().onStatus?.(text);
    o().onSaveNotice?.(text, "rejected");
    if (s === st.session) o().onReload?.(page);
    return null;
  }

  function enqueue(ops, now = false) {
    const s = st.session;
    st.sessions.add(s);
    if (!s.queue.length) s.queueMark = s.remote; // what this tab had applied when these edits were made
    let pending = false;
    for (const op of ops) {
      // inflight counts the content sets queued or out per block (the ack
      // settles once per op of the batch, so the two must agree): a
      // keystroke folded into a set that already carries text adds
      // nothing; text folded into a queued props-only set makes one more.
      const into = pushOp(s.queue, op, sealedOps(s)); // never into a batch hide() named
      if (textOf(op) !== null && into?.content === undefined) {
        pending ||= !s.inflight.has(textOf(op));
        s.inflight.set(textOf(op), (s.inflight.get(textOf(op)) || 0) + 1);
      }
    }
    if (pending) pendingMoved(s);
    onQueued?.();
    // The page is in Recently deleted: the edits wait for it to come back.
    if (s.gone) { park(s); return; }
    // A batch waits for its retry: the queue follows it, and typing never
    // cuts the wait short.
    if (s.out && !s.sending) return;
    const structural = ops.some((op) => op.op !== "set");
    const delay = now ? 0 : structural ? STRUCTURAL_DEBOUNCE_MS : TYPING_DEBOUNCE_MS;
    if (s.timer) cancel(s.timer);
    s.timer = later(() => { s.timer = null; send(s); }, delay);
  }

  // Called by the tree's transition effect. `isLoad`: the transition was a
  // load (or a remote apply) — the tree becomes the new base, nothing is
  // sent; `seq` says which op-log position a fetched tree reflects, so the
  // socket can catch up on what landed between the fetch and its hello.
  // `now`: skip the typing debounce (an editor closed). A fetched tree has
  // this tab's unsaved edits laid over it (`overlay`) before it gets here.
  function commit(tree, { isLoad = false, now = false, seq = null } = {}) {
    let s = st.session;
    const page = o().pageId;
    if (!page) return [];
    if (page !== s.pageId) {
      // A new page: its tree is the base, positions come from the server.
      // A page left with edits still unsaved keeps its session: coming back
      // resumes it — its queue and retries go on and its acks land on this
      // visit's tree.
      send(s);
      const kept = [...st.sessions].find((x) => x.pageId === page);
      s = st.session = kept || pageSession(page);
      if (kept) {
        kept.pending = new Map();
        kept.catchingUp = null;
        kept.reloading = false;
        kept.deferred.clear();
      }
      if (cursor.timer) cancel(cursor.timer);
      cursor.latest = cursor.last = cursor.pending = cursor.timer = null;
      pendingMoved(s);
      s.seq = seq || 0;
      seedPositions(tree, s.pos);
      s.base = heldBack(s, tree);
      notice();
      unpark(s); // it loaded: back from Recently deleted
      return [];
    }
    if (isLoad) {
      seedPositions(tree, s.pos);
      s.base = heldBack(s, tree);
      unpark(s);
      if (seq != null && seq < s.seq) {
        // Read before a batch this tab applied while the read was on its way
        // (one came over the socket meanwhile): the tree on screen lacks it,
        // and nothing would bring it back. The page is read again, the
        // batches after this one waiting as for any reload; a read sent now
        // answers at s.seq at least, since the server fans a batch out once
        // it is committed. The base is this tree, the one on screen, so an
        // edit made meanwhile is diffed against what it shows.
        s.reloading = true;
        o().onReload?.(page);
      } else if (seq != null) {
        s.seq = Math.max(s.seq, seq);
        // The tree holds the ops of the batches waiting up to its seq, not
        // the journal's rows they carried: those are handed on, in order.
        for (const n of [...s.pending.keys()].sort((a, b) => a - b)) {
          if (n > s.seq) continue;
          const m = s.pending.get(n);
          s.pending.delete(n);
          handOn(s, m);
        }
        s.reloading = false;
        receive({ seq: s.seq });
      }
      return [];
    }
    if (!o().canWrite) { s.base = tree; return []; }
    const ops = [];
    // Text over the server's limit is held back: the base keeps the last
    // text that can be saved, so the change is diffed — and sent — again
    // once it is short enough; meanwhile the notice says why.
    const held = new Map();
    const before = s.base;
    for (const op of diffTrees(before, tree, page, s.pos)) {
      if (typeof op.content !== "string" || op.content.length <= MAX_CONTENT) { ops.push(op); continue; }
      held.set(op.id, { text: op.content, base: op.op === "insert" ? "" : op.base ?? "" });
      if (op.op === "insert") ops.push({ ...op, content: "" });
      else if (op.props) ops.push({ op: "set", id: op.id, props: op.props, ...(op.base_props ? { base_props: op.base_props } : {}) });
    }
    const wasLong = s.tooLong.size;
    s.tooLong = held;
    s.base = heldBack(s, tree);
    if (held.size || wasLong) notice();
    const joined = withMerges(ops, before, page);
    if (joined.length) enqueue(joined, now);
    return joined;
  }

  // Whether this block's text is held back as too long to save (the editor
  // stays open on it).
  function tooLong(id) {
    return st.session.tooLong.has(id);
  }

  // A tree fetched from the server with this tab's unsaved edits of that
  // page laid over it — the batch out, then the queue (ops apply
  // idempotently) — and text held back as too long put back. A reload or a
  // return to the page never shows the page without them, and never makes
  // a base that lacks them: they are still sent, not taken as saved.
  function overlay(pageId, tree) {
    const s = st.session.pageId === pageId ? st.session : [...st.sessions].find((x) => x.pageId === pageId);
    if (!s) return tree;
    const ops = [...(s.out?.ops || []), ...s.queue];
    let out = ops.length ? applyOps(tree, ops, pageId, s.pos) : tree;
    if (s.tooLong.size) {
      const index = indexTree(out, pageId);
      const texts = new Map();
      for (const [id, h] of s.tooLong) {
        const hit = index.get(id);
        if (!hit) continue;
        h.base = hit.node.content || ""; // what the server will hold: the base keeps it
        texts.set(id, h.text);
      }
      if (texts.size) out = withTexts(out, texts);
    }
    return out;
  }

  // Drain queued and in-flight batches, stopping on failure so the normal
  // retry policy takes over. hasPending() reports edits still unsaved.
  async function flush() {
    await Promise.all([...st.sessions].map(async (s) => {
      if (s.timer) { cancel(s.timer); s.timer = null; }
      // A batch waiting for its retry goes now; if it fails again the
      // retries start over rather than stretch (a flush is no failed retry).
      if (s.out && !s.sending) s.retries = 0;
      let saved = await (s.sending || send(s));
      // send() may start the next queued batch before the first promise
      // resolves. Wait for that batch too, even though its queue is now empty.
      while (saved !== false && (s.sending || s.queue.length || s.out)) {
        if (s.timer) { cancel(s.timer); s.timer = null; }
        saved = await (s.sending || send(s));
      }
    }));
  }

  // Edits still unsaved: page `pageId`'s alone when given (another page's,
  // waiting in Recently deleted, say, are not its), else any page's.
  function hasPending(pageId = "") {
    return [...st.sessions].some((s) => (!pageId || s.pageId === pageId) && (s.queue.length > 0 || !!s.sending || !!s.out));
  }

  // The server is answering again (the socket's hello, a poll run's first
  // answer): a batch waiting for its next try goes out now, and should that
  // fail the retries start over — short again, not a minute behind the
  // recovery.
  function retrySaves() {
    for (const s of st.sessions) {
      if (!s.out || s.sending || s.gone) continue;
      if (s.timer) { cancel(s.timer); s.timer = null; }
      s.retries = 0;
      send(s);
    }
  }

  // The network may be back (the window regaining focus; `socket`: the
  // browser's `online`): the saves waiting go now (retrySaves), a page
  // followed without a socket is read now, and with `socket` an attempt
  // starts at once unless one is open or connecting.
  function retryNow({ socket = false } = {}) {
    retrySaves();
    if (st.closed) return;
    if (st.polling) { st.pollRetries = 0; armPoll(0); }
    if (socket && !st.ws && st.open) {
      if (st.reconnectTimer) { cancel(st.reconnectTimer); st.reconnectTimer = null; }
      st.open();
    }
  }

  // App's refetch of the page answered that it is in Recently deleted
  // (`trashed`: its entry): its edits wait, like after a refused save.
  function gone(pageId, trashed = null) {
    const s = st.session.pageId === pageId ? st.session : [...st.sessions].find((x) => x.pageId === pageId);
    if (s) park(s, trashed);
  }

  // What hide() sends at a close, as [{path, body}], without sending it:
  // per page with unsaved edits (not one in Recently deleted: the server
  // refuses it), the batch out under its own id (the server answers a copy
  // that already landed instead of applying it twice), then the queue in
  // batches of MAX_OPS under the ids they take (the ones hide() named, then
  // the ones it will name). usePageCollab claims their bytes of the page's
  // keepalive room (shared/lib/keepalive.js), read only when a lower
  // priority asks for room.
  function pendingKeepaliveBodies() {
    const out = [];
    let count = batchCount;
    for (const s of st.sessions) {
      if (s.gone) continue;
      const path = `/pages/${encodeURIComponent(s.pageId)}/ops`;
      const batches = s.out ? [s.out] : [];
      let at = 0;
      for (const b of s.sealed) batches.push({ id: b.id, ops: s.queue.slice(at, at += b.n) });
      for (; at < s.queue.length; at += MAX_OPS) batches.push({ id: batchId(++count), ops: s.queue.slice(at, at + MAX_OPS) });
      for (const b of batches) out.push({ path, body: JSON.stringify({ client: clientId, batch: b.id, ops: b.ops }) });
    }
    return out;
  }

  // Name the rest of the page's queue, MAX_OPS ops a batch, under the ids
  // pendingKeepaliveBodies gave it: send() takes these batches as named,
  // and later edits queue after them.
  function seal(s) {
    for (let at = sealedOps(s); at < s.queue.length; at += MAX_OPS) {
      s.sealed.push({ id: nextBatchId(), n: Math.min(MAX_OPS, s.queue.length - at) });
    }
  }

  // The tab is closing (`closing`, pagehide): every body
  // pendingKeepaliveBodies names goes now, with keepalive, none waiting for
  // another's answer, since nothing is sure to run once a closing page is
  // gone. The queue is named first (seal). With no batch on its way the
  // next one goes through send(), whose answer is read if the page lives on
  // (the back-forward cache); one on its way goes again as a copy under its
  // id, since a closing page may cut a plain request off. The named batches
  // behind it go as copies. The edits stay pending until answered: the send
  // of a batch whose copy landed first is a replay, answered and not applied
  // again, and so is a second hide().
  // Going hidden (`closing` false: a hidden tab may be ended without a
  // pagehide), only the batch that goes next leaves now, in the same way,
  // and the rest follows its answer, in order. Copies sent at once can land
  // out of order, and a batch that lands before the one it follows is never
  // undone, since its in-order send is then a replay: the server would keep
  // a word the tab took back. usePageCollab calls it on pagehide and on
  // going hidden.
  function hide(closing = true) {
    for (const s of st.sessions) {
      if (s.gone) continue;
      if (closing) seal(s);
      const path = `/pages/${encodeURIComponent(s.pageId)}/ops`;
      const copy = (b) => {
        try { keepalivePost(path, JSON.stringify({ client: clientId, batch: b.id, ops: b.ops })); } catch {}
      };
      if (s.sending) copy(s.out);
      else {
        if (s.out) s.retries = 0; // tried now, as a flush does
        send(s, true);
      }
      if (!closing) continue;
      let at = 0;
      for (const b of s.sealed) copy({ id: b.id, ops: s.queue.slice(at, at += b.n) });
    }
  }

  // App could not refetch the page (it keeps the tree on screen and tries
  // again): stop holding the socket's batches back for that load.
  function reloadFailed(pageId) {
    const s = st.session;
    if (s.pageId !== pageId || !s.reloading) return;
    s.reloading = false;
    receive({ seq: s.seq });
  }

  // --- incoming ---------------------------------------------------------------

  // The journal's rows a batch made or changed (its ack's or its fan-out's,
  // whichever came first), handed on. A copy of one of ours still out
  // (its fan-out) is noted, so its ack hands them on no more.
  function handOn(s, m) {
    if (!m.changes) return;
    o().onChanges?.(s.pageId, m.changes);
    if (m.client === clientId && m.seq > s.acked) s.handed.add(m.seq);
  }

  function applyRemoteBatch(msg) {
    const s = st.session;
    const page = s.pageId;
    if (msg.seq > s.seq) {
      // (a copy from the socket or the log keeps the mark our ack put on
      // it, and the journal's rows the ack or the fan-out carried: the log
      // has none)
      const had = s.pending.get(msg.seq);
      s.pending.set(msg.seq, had ? { ...msg, mark: msg.mark ?? had.mark, changes: msg.changes ?? had.changes } : msg);
    }
    while (!s.reloading && s.pending.has(s.seq + 1)) {
      const m = s.pending.get(++s.seq);
      s.pending.delete(s.seq);
      // Its journal rows before its ops: the suggestion and the text it
      // draws land in one render.
      handOn(s, m);
      if (m.client === clientId) {
        // Ours, in its place in the order (its ack, or its fan-out while it
        // is still out): remote batches applied here since its edits were
        // made were ordered before it — ours goes back on top of them.
        // (Its fan-out: what comes after it already holds it. An older
        // batch read late, after a refetch or from the log, is not the one out.)
        if (s.out && m.seq > s.acked) s.out.landed = true;
        const mark = m.mark ?? s.out?.mark;
        if (mark != null && s.remote > mark) reassert(s, m.ops || []);
        else land(s, storedPlaced(s, m.ops || []));
        continue;
      }
      const now = [];
      let held = false;
      for (const sent of m.ops || []) {
        const op = ahead(s, sent);
        if (op.op === "reload") { s.reloading = true; o().onReload?.(page); return; }
        if (op.op === "set" && op.content !== undefined && s.inflight.has(op.id)) {
          // Defer only competing content. Every property patch still applies.
          s.deferred.set(op.id, { op: { op: "set", id: op.id, content: op.content },
            seq: m.seq, client: m.client, cursor: m.cursor || null });
          if (op.props) now.push({ op: "set", id: op.id, props: op.props });
          held = true;
          continue;
        }
        now.push(op);
      }
      if (now.length) {
        s.remote += 1;
        const before = s.base;
        s.base = applyOps(s.base, now, page, s.pos);
        o().onRemoteOps?.(now, page, s.pos, before);
        // A move this tab can't place was ordered before an unsent delete
        // of ours that took its block, or where it goes, along here but not
        // yet on the server. A note moved out of a block we deleted
        // survives there: the page is refetched, our unsent edits laid over
        // it. One moved into it goes with it there: it goes here too —
        // unless we have edits of it on their way (the rescue keeps it).
        const moves = now.filter((op) => op.op === "move");
        if (moves.length) {
          const known = indexTree(before, page);
          if (moves.some((op) => !known.has(op.id))) o().onReload?.(page);
          const mine = new Set([...(s.out?.ops || []), ...s.queue].map((op) => op.id));
          const doomed = moves.filter((op) => known.has(op.id) && op.parent !== page && !known.has(op.parent)
            && !someNode(known.get(op.id).node, (n) => mine.has(n.id)));
          if (doomed.length) land(s, doomed.map((op) => ({ op: "delete", id: op.id })));
        }
      }
      // Place the caret against the text from this batch; held content's
      // caret waits with it until our write is acknowledged.
      if (m.cursor && !held) placePeer(m.client, m.cursor);
    }
  }

  // Batches read from the log (`d`: a catch-up's or a poll's answer) into
  // the ordered inbox.
  function takeLog(s, d) {
    for (const b of d.batches || []) applyRemoteBatch(b);
    // A newer socket batch (or an ack) may have arrived while this snapshot
    // of the log was being fetched. Recover that gap too.
    if (s.pending.size && !s.reloading) queueMicrotask(() => catchUp());
  }

  // After a reconnect: what did we miss?
  function catchUp() {
    const s = st.session;
    const page = s.pageId;
    if (!page) return;
    if (s.catchingUp) return s.catchingUp;
    s.catchingUp = (async () => {
      try {
        const d = await api(`/pages/${encodeURIComponent(page)}/ops?since=${s.seq}`);
        if (st.session !== s) return;
        takeLog(s, d);
      } catch {
        if (st.session === s) o().onReload?.(page);
      } finally {
        s.catchingUp = null;
      }
    })();
    return s.catchingUp;
  }

  // A hello's catch-up to its `seq`. A read still on its way (a poll, or an
  // ack's gap catch-up) read the log before the socket joined, and a poll's
  // answer is ignored (its run is over): the catch-up follows it, and reads
  // only what it left.
  function catchUpTo(s, seq) {
    const go = () => {
      if (st.session !== s || seq <= s.seq) return;
      if (s.catchingUp) s.catchingUp.then(go);
      else catchUp();
    };
    go();
  }

  // --- without a socket: the op log, polled -------------------------------------

  // The next tick of the current run, in `ms` (one armed at a time).
  function armPoll(ms) {
    if (st.pollTimer) cancel(st.pollTimer);
    const run = st.pollRun;
    st.pollTimer = later(() => { st.pollTimer = null; pollTick(run); }, ms);
  }

  // The run ends here: no tick armed, an answer on its way ignored. `polling`
  // stays as it was (disconnect: the next page polls from its first tick).
  function pausePoll() {
    st.pollRun += 1;
    if (st.pollTimer) { cancel(st.pollTimer); st.pollTimer = null; }
  }

  function startPolling() {
    st.polling = true;
    st.pollFresh = true;
    st.pollRetries = 0;
    armPoll(0);
  }

  // A hello: the socket carries the page again.
  function stopPolling() {
    pausePoll();
    st.polling = false;
    st.pollOk = false;
    st.pollGone = false;
  }

  // Read the log since this tab's seq, in the catch-up's slot (never two
  // reads at once) — unless the tab is hidden (the next visible tick starts
  // a new run), the page connect() follows is not loaded yet, or a reload
  // or a catch-up is on its way: then the next tick.
  function pollTick(run) {
    if (run !== st.pollRun || !st.polling || st.closed) return;
    const s = st.session;
    if (hidden()) { st.pollFresh = true; armPoll(POLL_MS); return; }
    if (!s.pageId || s.pageId !== st.page || s.reloading || s.catchingUp) { armPoll(POLL_MS); return; }
    const page = s.pageId;
    const p = (async () => {
      try {
        const d = await api(`/pages/${encodeURIComponent(page)}/ops?since=${s.seq}`);
        if (run !== st.pollRun) return;
        if (st.session === s) polled(s, d); else armPoll(POLL_MS);
      } catch (err) {
        if (run !== st.pollRun) return;
        if (st.session === s) pollFailed(s, err); else armPoll(POLL_MS);
      } finally {
        s.catchingUp = null;
      }
    })();
    p.poll = true;
    s.catchingUp = p;
  }

  // A poll answered: the page is live over HTTP.
  function polled(s, d) {
    st.pollOk = true;
    st.pollRetries = 0;
    st.pollGone = false;
    setMe((m) => (m.connected && m.via === "poll" ? m : { ...m, connected: true, via: "poll" }));
    // (the hello's build, for the handwriting fence)
    if (d.build != null) o().onBuild?.(d.build);
    // A page in Recently deleted answers 404: this one is back (restored).
    if (s.gone) { s.reloading = true; o().onReload?.(s.pageId); }
    takeLog(s, d);
    // Comments, a vault's, a computer's, a recognition's and a
    // suggestion's nudges have no op log: the threads, the page's standing
    // with this computer, the computers that keep it, the recognized text
    // of the PDF on screen and the page's suggestions are refetched as a
    // run begins (a hello's refetch) and every POLL_COMMENTS_EVERY answers
    // after. The log's batches carry no journal rows either: others' edits
    // read from it (a suggestion they made, or typed on) read the page's
    // suggestions again too.
    const theirs = (d.batches || []).some((b) => b.client !== clientId);
    if (st.pollFresh) {
      st.pollFresh = false;
      st.pollAnswers = 0;
      o().onComments?.(null);
      o().onVault?.();
      o().onComputer?.();
      o().onOcr?.(null);
      onAiChanges?.(s.pageId);
      retrySaves(); // the server answers again: a save waiting goes now
    } else if (++st.pollAnswers >= POLL_COMMENTS_EVERY) {
      st.pollAnswers = 0;
      o().onComments?.(null);
      o().onVault?.();
      o().onComputer?.();
      o().onOcr?.(null);
      onAiChanges?.(s.pageId);
    } else if (theirs) onAiChanges?.(s.pageId);
    armPoll(POLL_MS);
  }

  function pollFailed(s, err) {
    const status = statusOf(err);
    const backoff = () => {
      st.pollRetries += 1;
      armPoll(Math.min(RETRY_MS * 2 ** (st.pollRetries - 1), MAX_RETRY_MS));
    };
    if (status === 410) {
      // The log no longer reaches back: refetch the tree; the ticks wait
      // for its load (commit) or its failure (reloadFailed).
      s.reloading = true;
      o().onReload?.(s.pageId);
      armPoll(POLL_MS);
      return;
    }
    if (status === 404) {
      // The page went (to Recently deleted, most likely): App's refetch
      // learns where, and parks its edits (gone). Its answer of 200 later
      // means it is back.
      if (!st.pollGone) { st.pollGone = true; o().onReload?.(s.pageId); }
      backoff();
      return;
    }
    if (status === 401 || status === 403) {
      // Refused: neither the poll nor the socket would get in.
      disconnect();
      setMe((m) => (m.connected ? { ...m, connected: false } : m));
      if (status === 403) o().onStatus?.(t("You no longer have access to this page."));
      return;
    }
    // Offline, a server error: try again ever longer apart, and the socket
    // back on its own short backoff instead of the minute's probe.
    st.pollOk = false;
    setMe((m) => (m.connected ? { ...m, connected: false } : m));
    if (st.probe && st.reconnectTimer && st.open) {
      cancel(st.reconnectTimer);
      st.probe = false;
      st.reconnectTimer = later(st.open, st.backoff);
      st.backoff = Math.min(st.backoff * 2, 15000);
    }
    backoff();
  }

  // The one ordered inbox for HTTP acks and socket batches.
  function receive(msg) {
    applyRemoteBatch(msg);
    const s = st.session;
    if (s.pending.size && !s.reloading) return catchUp();
  }

  // --- the socket -------------------------------------------------------------

  // Open the page's room (closing any other page's first); reconnects with
  // backoff until disconnect(). The backoff starts over at a hello, not at
  // the socket's open: a proxy that lets the upgrade through and passes
  // nothing would otherwise be asked every second. With `fallback`, an
  // attempt that ends without a hello (closed, or none within
  // SOCKET_HELLO_MS) counts, and POLL_AFTER_FAILS of them in a row start the
  // poll; while polls answer, the next attempt waits SOCKET_PROBE_MS. A page
  // opened while polling is polled from its first tick, beside its socket's
  // attempt.
  function connect(pageId) {
    disconnect();
    st.closed = false;
    st.page = pageId;
    // Whether an attempt of this page's socket came before the one opening:
    // its hello follows a dropped socket, which may have missed a message
    // the page's first load did not need.
    let attempts = 0;
    const open = () => {
      st.reconnectTimer = null;
      st.probe = false;
      if (st.closed) return;
      const again = attempts++ > 0;
      let ws;
      try { ws = openSocket(pageId); } catch { return; }
      st.ws = ws;
      st.wsPage = pageId;
      let greeted = false;
      // The attempt is over without the server's word (closed, or its hello
      // overdue): presence goes, and the next attempt is armed.
      const over = (ev) => {
        if (st.helloTimer) { cancel(st.helloTimer); st.helloTimer = null; }
        if (st.ws === ws) st.ws = null;
        // While polls answer the page is still live: me stays connected.
        if (!(st.polling && st.pollOk)) setMe((m) => (m.connected ? { ...m, connected: false } : m));
        setPeers([]);
        if (st.closed) return;
        if (ev?.code === CLOSE_REVOKED) {
          // Access to the page was taken away (a share stopped, a member
          // removed): nothing to reconnect to.
          st.closed = true;
          pausePoll();
          o().onStatus?.(t("You no longer have access to this page."));
          return;
        }
        if (fallback && !greeted && ++st.fails >= POLL_AFTER_FAILS && !st.polling) startPolling();
        st.probe = fallback && st.polling && st.pollOk;
        st.reconnectTimer = later(open, st.probe ? SOCKET_PROBE_MS : st.backoff);
        if (!st.probe) st.backoff = Math.min(st.backoff * 2, 15000);
      };
      if (fallback) {
        st.helloTimer = later(() => {
          st.helloTimer = null;
          if (st.ws !== ws) return;
          ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
          try { ws.close(); } catch {}
          over();
        }, SOCKET_HELLO_MS);
      }
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        const session = st.session;
        // (the inbox's, a suggestion's, a computer's, a page's Reading and
        // the review mode's nudges are the account's or the workspace's
        // editors', and a recognition's the workspace file's, whichever page
        // carries them)
        if (session.pageId !== pageId && !ANY_PAGE.has(msg.t)) return;
        switch (msg.t) {
          case "hello": {
            greeted = true;
            if (st.helloTimer) { cancel(st.helloTimer); st.helloTimer = null; }
            st.fails = 0;
            st.backoff = 1000;
            // The socket carries the page again: the poll stops (its
            // answer on its way is ignored, the catch-up below follows it).
            if (st.polling) stopPolling();
            setMe({ client: msg.client, connected: true, via: "socket" });
            // The server's build, compared with the one this page loaded
            // under (ink/buildFence.js: a tab left open across an update
            // stops drawing).
            if (msg.build != null) o().onBuild?.(msg.build);
            setPeers((msg.peers || []).filter((p) => p.client !== msg.client));
            // The tree was fetched before the socket opened (its seq came
            // with it); anything that landed in between is in the log.
            if (session.pageId === pageId) catchUpTo(session, msg.seq || 0);
            // A (re)join starts with empty presence on the server: tell
            // the room where we are.
            cursor.last = null;
            if (cursor.latest) { cursor.pending = cursor.latest; armCursor(); }
            // Connected again: a save waiting for its retry goes now.
            retrySaves();
            // Comments written while the socket was away reach no nudge,
            // nor does a vault's round that touched the page meanwhile, nor
            // a computer that came or went, nor a suggestion made, dropped,
            // kept or undone (the first hello too: the page's read of them may have
            // gone before the socket joined), nor, once a socket dropped, a
            // recognition that ended meanwhile (the page's first load read
            // its PDF's).
            // The account's switch of Editing / Reviewing reaches no nudge
            // either while the socket is away.
            if (session.pageId === pageId) {
              o().onComments?.(null); o().onVault?.(); o().onComputer?.();
              onAiChanges?.(pageId);
              if (again) { o().onOcr?.(null); onReviewMode?.(); }
            }
            break;
          }
          case "join":
            setPeers((prev) => [...prev.filter((p) => p.client !== msg.peer.client), msg.peer]);
            break;
          case "leave":
            setPeers((prev) => prev.filter((p) => p.client !== msg.client));
            break;
          case "cursor":
            setPeers((prev) => prev.map((p) => (p.client === msg.client
              ? { ...p, block: msg.block, anchor: msg.anchor, head: msg.head, rev: (p.rev || 0) + 1 } : p)));
            break;
          case "ink-live":
            // a peer's handwriting stroke in progress (ink/inkLive.js)
            o().onInkLive?.(msg);
            break;
          case "ops":
            receive(msg);
            break;
          case "reload":
            if (msg.seq) receive({ ...msg, ops: [{ op: "reload" }] });
            else { session.reloading = true; o().onReload?.(pageId); }
            break;
          case "trashed":
            // The page went to Recently deleted: what is typed here waits
            // for it to be restored (its `reload` then refetches).
            park(session, msg.trashed || null);
            break;
          case "comments":
            o().onComments?.(msg);
            break;
          case "vault":
            o().onVault?.();
            break;
          case "computer":
            o().onComputer?.();
            break;
          case "ocr":
            o().onOcr?.(msg);
            break;
          case "inbox":
            onInbox?.();
            break;
          case "ai_changes":
            onAiChanges?.(msg.page_id);
            break;
          case "reading":
            onReading?.(msg);
            break;
          case "review_mode":
            onReviewMode?.();
            break;
          default:
        }
      };
      ws.onclose = (ev) => over(ev);
      ws.onerror = () => {};
    };
    st.open = open;
    open();
    if (st.polling) { st.pollFresh = true; st.pollRetries = 0; armPoll(0); }
  }

  // Close the socket and stop reconnecting, and stop the poll's run (the
  // poll itself stays on: `polling` lasts until a hello). `clearPresence`:
  // the page went away (home library, read-only nothing) — the peer list
  // empties now rather than at the next hello.
  function disconnect({ clearPresence = false } = {}) {
    st.closed = true;
    if (st.reconnectTimer) { cancel(st.reconnectTimer); st.reconnectTimer = null; }
    if (st.helloTimer) { cancel(st.helloTimer); st.helloTimer = null; }
    pausePoll();
    if (st.ws) { st.ws.onclose = null; st.ws.close(); st.ws = null; st.wsPage = ""; }
    if (clearPresence) {
      setPeers([]);
      setMe((m) => (m.connected ? { ...m, connected: false } : m));
    }
  }

  // --- presence out -----------------------------------------------------------

  function sendCursor(cur) {
    const c = cursor;
    const next = { block: cur?.block || "", anchor: cur?.anchor ?? -1, head: cur?.head ?? -1 };
    c.latest = next;
    if (sameCursor(next, c.last) && !c.pending) return;
    c.pending = next;
    armCursor();
  }

  // A chunk of the handwriting stroke in progress (ink/inkLive.js) for
  // the room, on the open socket; dropped when the socket is down — never
  // queued or retried, since the committed stroke follows by HTTP. → sent.
  function sendInkLive(msg) {
    if (!st.ws || st.ws.readyState !== SOCKET_OPEN) return false;
    try { st.ws.send(JSON.stringify({ ...msg, t: "ink-live" })); return true; } catch { return false; }
  }

  // The open page and the seq of the newest batch its tree on screen
  // holds, -1 while a reload is on its way (the tree on screen may be a
  // read from before batches this tab applied). The handwriting keeps a
  // drawing it saved on screen until the tree has applied that save's seq
  // (ink/inkStore.js setTreeApplied).
  function applied() {
    const s = st.session;
    return { pageId: s.pageId, seq: s.reloading ? -1 : s.seq };
  }

  return {
    commit, flush, hasPending, sendCursor, sendInkLive, hide, pendingKeepaliveBodies, connect, disconnect,
    overlay, retryNow, reloadFailed, tooLong, gone, applied, textPending,
    get peers() { return peers; },
    get me() { return me; },
  };
}
