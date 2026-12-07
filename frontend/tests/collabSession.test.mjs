// The page session's transport logic over fakes for HTTP, the socket and
// timers: ordering of acks and socket batches, same-block reconciliation,
// retries, navigation during a save, presence and the caret throttle. No
// React, no DOM — collaboration/usePageCollab.js is a thin wrapper around this; browser behaviour
// is the e2e collab scenario.
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps } from "../src/shared/model/blockOps.js";
import { MAX_OPS, MAX_RETRY_MS, RETRY_MS, createCollabSession } from "../src/collaboration/collabSession.js";
import { mergeTextBox } from "../src/markup/textBox.js";
import { mergePicture } from "../src/markup/picture.js";

const ME = "this-client";
const block = (id, content = id, properties = {}) => ({ id, content, properties, children: [], position: "a0" });
const batch = (seq, ops, client = "other") => ({ seq, ops, client });
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

// A session over fakes; `api(path, init)` answers the HTTP calls. Timers
// never fire on their own: h.fire() runs whatever is armed.
function setup(t, api, { canWrite = true, connect = true } = {}) {
  const h = { calls: [], remote: [], reloads: [], status: [], notices: [], keepalive: [], sockets: [], timers: new Map(), peers: [], me: null, comments: [], inbox: 0, vault: 0, computer: 0, ocr: [], aiChanges: [],
    changes: [], reading: [], reviewMode: 0 };
  let timerId = 0;
  const options = {
    pageId: "page-a", canWrite,
    onRemoteOps: (ops, page, pos) => { h.remote.push(...ops); h.tree = applyOps(h.tree, ops, page, pos); },
    onReload: (page) => h.reloads.push(page),
    onStatus: (text) => h.status.push(text),
    onSaveNotice: (text, kind) => h.notices.push([kind, text]),
    onComments: (msg) => h.comments.push(msg),
    onVault: () => { h.vault += 1; },
    onComputer: () => { h.computer += 1; },
    onOcr: (msg) => h.ocr.push(msg),
    // (with how many remote ops had landed: a batch's rows come before its ops)
    onChanges: (page, changes) => h.changes.push([page, changes, h.remote.length]),
  };
  h.session = createCollabSession({
    clientId: ME,
    api: (path, init, opts) => {
      h.calls.push({ url: path, body: init?.body ? JSON.parse(init.body) : null, keepalive: opts?.keepalive || null });
      return api(path, init);
    },
    openSocket: () => {
      const ws = { readyState: 1, sent: [], closed: false, send(m) { ws.sent.push(JSON.parse(m)); }, close() { ws.closed = true; } };
      h.sockets.push(ws);
      return ws;
    },
    keepalivePost: (path, body) => h.keepalive.push({ path, body: JSON.parse(body) }),
    opts: () => options,
    onPeers: (p) => { h.peers = p; },
    onMe: (m) => { h.me = m; },
    onInbox: () => { h.inbox += 1; },
    onAiChanges: (pageId) => h.aiChanges.push(pageId),
    onReading: (msg) => h.reading.push(msg),
    onReviewMode: () => { h.reviewMode += 1; },
    timers: { set: (fn, ms) => { h.timers.set(++timerId, { fn, ms }); return timerId; }, clear: (id) => h.timers.delete(id) },
  });
  h.options = options;
  h.socket = () => h.sockets[h.sockets.length - 1];
  h.message = (msg) => h.socket().onmessage({ data: JSON.stringify(msg) });
  h.ops = (msg) => h.message({ t: "ops", ...msg });
  h.fire = () => { const due = [...h.timers.values()]; h.timers.clear(); for (const { fn } of due) fn(); };
  h.load = (page, tree) => { options.pageId = page; h.tree = tree; h.session.commit(tree, { isLoad: true, seq: 0 }); };
  h.edit = (tree) => { h.tree = tree; h.session.commit(tree); };
  h.load("page-a", [block("a"), { ...block("b"), position: "a1" }]);
  if (connect) h.session.connect("page-a");
  t.after(() => h.session.disconnect());
  return h;
}

test("HTTP ack catches up missing remote edits before advancing the sequence", async (t) => {
  const remote = batch(1, [{ op: "set", id: "b", content: "remote b" }]);
  const own = batch(2, [{ op: "set", id: "a", content: "my a" }], ME);
  const h = setup(t, async (url) => (url.includes("?since=") ? { seq: 2, batches: [remote, own] } : own));
  h.edit([block("a", "my a"), block("b")]);
  await h.session.flush();
  assert.ok(h.calls.some((c) => c.url.endsWith("?since=0")));
  assert.equal(h.tree.find((b) => b.id === "b").content, "remote b");
  assert.equal(h.session.hasPending(), false);
});

test("out-of-order socket batches wait for missing operations", async (t) => {
  const log = deferred();
  const h = setup(t, () => log.promise);
  const first = batch(1, [{ op: "set", id: "a", content: "first" }]);
  const second = batch(2, [{ op: "set", id: "a", content: "second" }]);
  h.ops(second);
  assert.equal(h.tree[0].content, "a");
  log.resolve({ seq: 2, batches: [first, second] });
  await settle();
  assert.deepEqual(h.remote.map((op) => op.content), ["first", "second"]);
});

test("deferred content preserves every remote property patch", async (t) => {
  const ack = deferred();
  const h = setup(t, () => ack.promise);
  h.edit([block("a", "mine"), block("b")]);
  const saving = h.session.flush();
  h.ops(batch(1, [{ op: "set", id: "a", content: "theirs 1", props: { color: "red" } }]));
  h.ops(batch(2, [{ op: "set", id: "a", content: "theirs 2", props: { folder: "lab" } }]));
  assert.deepEqual(h.tree[0].properties, { color: "red", folder: "lab" });
  assert.equal(h.tree[0].content, "mine");
  ack.resolve(batch(3, [{ op: "set", id: "a", content: "mine" }], ME));
  await saving;
  assert.equal(h.tree[0].content, "mine");
});

test("a remote edit ordered after our ack wins, with its caret", async (t) => {
  const ack = deferred();
  const h = setup(t, () => ack.promise);
  h.message({ t: "hello", client: ME, seq: 0, peers: [{ client: "p2" }] });
  h.edit([block("a", "mine"), block("b")]);
  const saving = h.session.flush();
  ack.resolve(batch(1, [{ op: "set", id: "a", content: "mine" }], ME));
  await settle();
  // Arrives after ours in the log (seq 2 > ack 1) while ours is still in flight.
  h.ops({ ...batch(2, [{ op: "set", id: "a", content: "theirs" }], "p2"), cursor: { block: "a", anchor: 6, head: 6 } });
  await saving;
  assert.equal(h.tree[0].content, "theirs");
  assert.deepEqual(h.peers.map((p) => [p.client, p.block, p.anchor]), [["p2", "a", 6]]);
});

test("network retries keep local content protected until it is acknowledged", async (t) => {
  let attempts = 0;
  const h = setup(t, async () => {
    if (++attempts === 1) throw new Error("offline");
    return batch(2, [{ op: "set", id: "a", content: "mine" }], ME);
  });
  h.edit([block("a", "mine"), block("b")]);
  await h.session.flush();
  assert.deepEqual(h.notices, [["pending", "Not saved yet — the server can't be reached. Retrying…"]]);
  assert.deepEqual(h.status, [], "no in-progress status line that would outlive the save");
  h.ops(batch(1, [{ op: "set", id: "a", content: "theirs" }]));
  assert.equal(h.tree[0].content, "mine");
  await h.session.flush();
  assert.equal(h.tree[0].content, "mine");
  assert.equal(h.session.hasPending(), false);
  assert.deepEqual(h.notices[h.notices.length - 1], ["pending", ""], "the notice goes once it is saved");
});

test("retries never give up, ever longer apart; the edits stay for a close", async (t) => {
  const h = setup(t, async () => { throw new Error("offline"); });
  h.edit([block("a", "mine"), block("b")]);
  await h.session.flush();
  const waits = [];
  for (let i = 0; i < 8; i++) {
    const [timer] = h.timers.values();
    waits.push(timer.ms);
    h.fire();
    await settle();
  }
  assert.deepEqual(waits, [RETRY_MS, 2 * RETRY_MS, 4 * RETRY_MS, 8 * RETRY_MS, 16 * RETRY_MS,
    MAX_RETRY_MS, MAX_RETRY_MS, MAX_RETRY_MS]);
  assert.equal(h.timers.size, 1, "a retry is still armed");
  assert.match(h.notices[h.notices.length - 1][1], /Retrying/);
  assert.equal(h.session.hasPending(), true);
  // the tab closes or is hidden: the batch waiting for its retry goes at once, with keepalive
  h.session.hide();
  const last = h.calls.at(-1);
  assert.deepEqual([h.calls.length, last.keepalive], [10, "critical"]);
  assert.deepEqual(last.body.ops.map((op) => [op.op, op.id, op.content]), [["set", "a", "mine"]]);
  // the batch keeps its id: one that already landed is answered, not re-applied
  assert.equal(last.body.batch, h.calls[0].body.batch);
  assert.deepEqual(h.keepalive, [], "nothing else to send");
});

// The bodies the hook claims of the page's keepalive room (usePageCollab,
// shared/lib/keepalive.js) are the very ones hide sends.
test("pendingKeepaliveBodies is what hide sends, unsent: each page's batch out under its id, then its queue in batches of MAX_OPS", async (t) => {
  const h = setup(t, async () => { throw new Error("offline"); });
  // page a: a set and 1200 new blocks — the first MAX_OPS out (their POST failed, a retry armed), the rest queued
  const many = Array.from({ length: 1200 }, (_, i) => block(`n${i}`));
  h.edit([block("a", "mine"), { ...block("b"), position: "a1" }, ...many]);
  await h.session.flush();
  assert.equal(h.calls.length, 1);
  // page b: an edit queued, not sent yet (page a keeps its session)
  h.load("page-b", [block("c")]);
  h.edit([block("c", "c1")]);
  const pending = h.session.pendingKeepaliveBodies();
  assert.deepEqual(h.session.pendingKeepaliveBodies(), pending, "reading them again gives the same bodies, the same batch ids");
  assert.equal(h.keepalive.length, 0, "and sends nothing");
  assert.equal(h.session.hasPending(), true);
  const parsed = pending.map(({ path, body }) => ({ path, body: JSON.parse(body) }));
  assert.deepEqual(parsed.map((b) => [b.path, b.body.ops.length]), [
    ["/pages/page-a/ops", MAX_OPS], ["/pages/page-a/ops", MAX_OPS], ["/pages/page-a/ops", 1201 - 2 * MAX_OPS], ["/pages/page-b/ops", 1],
  ]);
  assert.equal(parsed[0].body.batch, h.calls[0].body.batch, "the batch out under its own id");
  assert.deepEqual(parsed[0].body.ops, h.calls[0].body.ops);
  assert.equal(new Set(parsed.map((b) => b.body.batch)).size, 4, "every batch its own id");
  assert.ok(parsed.every((b) => b.body.client === ME));
  // hide sends every one of them at once, as they were read: page b's batch through its own
  // send, with keepalive; page a's batch out, on its way again since page b opened, as a copy
  // under its id, and the queue behind it as copies under the names hide gave it
  const before = h.calls.length;
  h.session.hide();
  const [sent, ...more] = h.calls.slice(before);
  assert.deepEqual([sent.url, sent.keepalive, more], ["/pages/page-b/ops", "critical", []]);
  assert.deepEqual({ client: sent.body.client, batch: sent.body.batch, ops: sent.body.ops }, parsed[3].body);
  assert.deepEqual(h.keepalive, parsed.slice(0, 3));
  assert.deepEqual([...h.keepalive, sent].flatMap((b) => b.body.ops.map((op) => op.id)),
    ["a", ...many.map((n) => n.id), "c"], "every edit, in order");
  // nothing is spent: the edits stay pending, under the same ids, until answered
  assert.deepEqual(h.session.pendingKeepaliveBodies(), pending);
  assert.equal(h.session.hasPending(), true);
});

test("hide twice sends it all twice, under the same ids", async (t) => {
  const h = setup(t, () => new Promise(() => {}));   // answers that never come: a closing tab
  h.edit([block("a", "mine"), block("b")]);
  const pending = h.session.pendingKeepaliveBodies().map((b) => JSON.parse(b.body));
  h.session.hide();
  h.session.hide();   // on pagehide, then on visibilitychange: a first one stopped part way
  assert.deepEqual(h.calls.map((c) => [c.keepalive, c.body.batch]), [["critical", pending[0].batch]]);
  assert.deepEqual(h.keepalive.map((b) => b.body), pending, "the batch on its way goes again as a copy");
});

test("edits made after hide queue behind the batches it named: none folds into them, they go under their names, the new ones after", async (t) => {
  let answer = deferred();
  const h = setup(t, () => answer.promise);
  h.edit([block("a", "one"), block("b")]);
  h.session.flush();   // a batch on its way
  h.edit([block("a", "one two"), block("b", "b1")]);
  h.session.hide();   // pagehide, into the back-forward cache: the queue behind that batch is named, and copied
  const [out, behind] = h.session.pendingKeepaliveBodies().map((b) => JSON.parse(b.body));
  assert.deepEqual(h.keepalive.map((b) => b.body), [out, behind], "the batch on its way, and the one behind it");
  assert.deepEqual(behind.ops.map((op) => [op.id, op.content]), [["a", "one two"], ["b", "b1"]]);
  // shown again from the cache, typing goes on: the set of a queues behind the named batch, not in it
  h.edit([block("a", "one two three"), block("b", "b1")]);
  const answered = [];
  for (let seq = 1; seq <= 3; seq++) {
    const now = answer;
    answer = deferred();
    const call = h.calls.at(-1);
    answered.push([call.body.batch, call.body.ops.map((op) => [op.id, op.content])]);
    now.resolve({ seq, ops: call.body.ops });
    await settle();
  }
  assert.deepEqual(answered, [
    [out.batch, [["a", "one"]]],
    [behind.batch, [["a", "one two"], ["b", "b1"]]],
    [answered[2][0], [["a", "one two three"]]],
  ]);
  assert.ok(![out.batch, behind.batch].includes(answered[2][0]), "the edit made after takes a fresh id");
  assert.equal(h.session.hasPending(), false);
});

// Going hidden is no close: copies sent at once can land out of order, and
// one landing before the batch it follows is never undone (its in-order
// send is a replay), so the server would keep the word taken back here.
test("hide(false), the tab going hidden: only the batch that goes next leaves, and the edit behind it follows its answer", async (t) => {
  let answer = null;
  const h = setup(t, () => {
    if (answer) return answer.promise;
    const e = new Error("503 restarting");
    e.status = 503;
    return Promise.reject(e);
  });
  h.edit([block("a", "a world"), block("b")]);
  await h.session.flush();   // refused: the batch waits for its retry
  answer = deferred();
  h.edit([block("a", "a"), block("b")]);   // the word taken back, queued behind it
  h.session.hide(false);
  assert.deepEqual(h.calls.map((c) => [c.keepalive, c.body.batch, c.body.ops.map((op) => op.content)]),
    [[null, h.calls[0].body.batch, ["a world"]], ["critical", h.calls[0].body.batch, ["a world"]]],
    "the batch waiting for its retry goes at once, with keepalive, under its id");
  h.session.hide(false);   // shown and hidden again while it is on its way: a copy of it alone
  assert.deepEqual(h.keepalive.map((b) => [b.body.batch, b.body.ops.map((op) => op.content)]),
    [[h.calls[0].body.batch, ["a world"]]], "nothing of the edit behind it, which could land first");
  const first = answer;
  answer = deferred();
  first.resolve({ seq: 1, ops: h.calls[1].body.ops });
  await settle();
  assert.deepEqual(h.calls.slice(2).map((c) => [c.keepalive, c.body.ops.map((op) => [op.content, op.base])]),
    [[null, [["a", "a world"]]]], "the edit behind it goes once that batch is answered");
  assert.ok(!h.calls.slice(0, 2).some((c) => c.body.batch === h.calls[2].body.batch), "under an id of its own");
  answer.resolve({ seq: 2, ops: h.calls[2].body.ops });
  await settle();
  assert.equal(h.session.hasPending(), false);
});

test("hide leaves a page in Recently deleted alone: its edits wait, unsent and unclaimed", async (t) => {
  const h = setup(t, async () => { throw new Error("offline"); });
  h.edit([block("a", "mine"), block("b")]);
  h.session.gone("page-a", { id: "trash-1" });
  assert.deepEqual(h.session.pendingKeepaliveBodies(), []);
  h.session.hide();
  assert.deepEqual([h.keepalive, h.calls], [[], []]);
  assert.equal(h.session.hasPending(), true, "the edits stay for when the page is restored");
});

test("a rejected batch is dropped and the page reloads", async (t) => {
  const h = setup(t, async () => { const e = new Error("invalid position"); e.status = 400; throw e; });
  h.edit([block("a", "mine"), block("b")]);
  await h.session.flush();
  assert.match(h.status[0], /^Save rejected/);
  assert.deepEqual(h.reloads, ["page-a"]);
  assert.equal(h.session.hasPending(), false);
});

test("an op only a work folder's vault makes (locked) is dropped alone, and the server's words say why", async (t) => {
  const words = "A synced folder's file is named by its file: rename it on disk.";
  const bodies = [];
  const h = setup(t, async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body.ops);
    if (bodies.length === 1) {
      const e = new Error("A synced folder's file is named by its file: rename it on disk.");
      e.status = 403;
      e.data = { detail: e.message, conflict: "locked", index: body.ops.findIndex((op) => op.op === "set" && op.id === "a") };
      throw e;
    }
    return batch(1, body.ops, ME);
  });
  h.edit([{ ...block("a", "a changed"), children: [block("c", "under a")] }, { ...block("b", "b changed"), position: "a1" }]);
  await h.session.flush();
  assert.deepEqual(bodies[0].map((op) => [op.op, op.id]).sort(), [["insert", "c"], ["set", "a"], ["set", "b"]]);
  assert.deepEqual(bodies[1].map((op) => [op.op, op.id]).sort(), [["insert", "c"], ["set", "b"]],
    "the block stays, so what is under it and the batch's other text go on");
  assert.deepEqual(h.notices, [["rejected", words]]);
  assert.deepEqual(h.status, [words]);
  assert.deepEqual(h.reloads, ["page-a"], "the page is refetched: the screen shows the refused change");
  assert.equal(h.session.hasPending(), false);
});

test("a batch refused because the workspace is being deleted is dropped, said once, and not retried", async (t) => {
  const h = setup(t, async () => {
    const e = new Error("“Lab” is being deleted and takes no more changes");
    e.status = 423; e.data = { detail: e.message, error: "workspace_deleting", workspace: "ws1" };
    throw e;
  });
  h.edit([block("a", "mine"), block("b")]);
  await h.session.flush();
  assert.deepEqual(h.status, [], "the status line is App's, which turns the tab read-only");
  assert.deepEqual(h.notices, [["rejected", "This workspace is being deleted, so that edit was not saved."]]);
  assert.deepEqual(h.reloads, ["page-a"]);
  assert.equal(h.session.hasPending(), false);
  assert.equal(h.timers.size, 0, "no retry is armed");
});

test("a batch refused for a block the server lacks sends that block again, subtree and all", async (t) => {
  // The tab holds "c" (with a child) that never reached the server — its
  // insert was lost. The edit to it is refused; the next POST re-creates it.
  const bodies = [];
  const h = setup(t, async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body.ops);
    if (bodies.length === 1) { const e = new Error("no such block: c"); e.status = 404; e.data = { detail: e.message, missing: "c" }; throw e; }
    return batch(1, body.ops, ME);
  });
  const c = { ...block("c", "held"), position: "a2", children: [{ ...block("d", "child"), position: "a0" }] };
  h.load("page-a", [block("a"), { ...block("b"), position: "a1" }, c]);
  h.edit([block("a"), { ...block("b"), position: "a1" }, { ...c, content: "edited" }]);
  await h.session.flush();
  // (the move puts c where this tab has it, should the server hold it elsewhere)
  assert.deepEqual(bodies[1].map((op) => [op.op, op.id]), [["insert", "c"], ["move", "c"], ["insert", "d"], ["set", "c"]]);
  assert.deepEqual([bodies[1][0].parent, bodies[1][0].position, bodies[1][0].content], ["page-a", "a2", "edited"]);
  assert.equal(bodies[1][2].parent, "c");
  assert.deepEqual(h.reloads, []);
  assert.equal(h.status.length, 0);
  assert.equal(h.session.hasPending(), false);
});

test("a refused block this tab doesn't hold still drops the batch and reloads", async (t) => {
  const h = setup(t, async () => { const e = new Error("no such parent: zz"); e.status = 404; e.data = { missing: "zz" }; throw e; });
  h.edit([block("a", "mine"), block("b")]);
  await h.session.flush();
  assert.match(h.status[0], /^Save rejected/);
  assert.deepEqual(h.reloads, ["page-a"]);
});

test("navigating during a slow save keeps each page's queued ops separate", async (t) => {
  const firstAck = deferred();
  let first = true;
  const h = setup(t, async (url, options) => {
    if (first) { first = false; return firstAck.promise; }
    return batch(url.includes("page-a") ? 2 : 1, JSON.parse(options.body).ops, ME);
  });
  h.edit([block("a", "a1"), block("b")]);
  const initialSave = h.session.flush();
  h.edit([block("a", "a2"), block("b")]);
  h.load("page-b", [block("c")]);
  h.edit([block("c", "c1")]);
  const allSaved = h.session.flush();
  firstAck.resolve(batch(1, [{ op: "set", id: "a", content: "a1" }], ME));
  await initialSave; await allSaved; await settle();
  assert.equal(h.calls.length, 3);
  for (const { url, body } of h.calls) {
    assert.ok(body.ops.every((op) => (url.includes("page-a") ? op.id === "a" : op.id === "c")));
  }
  assert.equal(h.tree[0].content, "c1");
  assert.equal(h.session.hasPending(), false);
});

test("a hello with a newer sequence catches up from the log", async (t) => {
  const h = setup(t, async (url) => {
    assert.ok(url.endsWith("?since=0"));
    return { seq: 1, batches: [batch(1, [{ op: "set", id: "b", content: "late" }])] };
  });
  h.message({ t: "hello", client: ME, seq: 1, peers: [{ client: ME }, { client: "p2" }] });
  assert.deepEqual(h.me, { client: ME, connected: true, via: "socket" });
  assert.deepEqual(h.peers.map((p) => p.client), ["p2"]);
  await settle();
  assert.equal(h.tree[1].content, "late");
});

test("a reload message refetches instead of applying, and the next load resumes", async (t) => {
  const h = setup(t, async () => ({ seq: 1, batches: [] }));
  h.message({ t: "reload", seq: 1 });
  assert.deepEqual(h.reloads, ["page-a"]);
  h.ops(batch(2, [{ op: "set", id: "b", content: "held" }]));
  assert.equal(h.tree[1].content, "b", "nothing applies while a reload is pending");
  h.tree = [block("a"), { ...block("b"), position: "a1" }];
  h.session.commit(h.tree, { isLoad: true, seq: 1 });
  assert.equal(h.tree[1].content, "held", "the batch after the fetched seq applies on load");
});

test("a tree read before a batch this tab applied meanwhile is read again, never kept over it", async (t) => {
  const h = setup(t, async () => ({ seq: 2, batches: [] }));
  h.ops(batch(1, [{ op: "set", id: "b", content: "one" }]));
  h.ops(batch(2, [{ op: "set", id: "b", content: "two" }], "p2"));
  assert.equal(h.tree[1].content, "two");
  // A refetch sent after batch 1, its answer read before batch 2 committed,
  // comes back now: it lacks batch 2, which nothing would bring back.
  h.tree = [block("a"), { ...block("b", "one"), position: "a1" }];
  h.session.commit(h.tree, { isLoad: true, seq: 1 });
  assert.deepEqual(h.reloads, ["page-a"], "the page is read again");
  h.ops(batch(3, [{ op: "set", id: "a", content: "three" }]));
  assert.equal(h.tree[0].content, "a", "a batch waits for that read");
  h.tree = [block("a"), { ...block("b", "two"), position: "a1" }];
  h.session.commit(h.tree, { isLoad: true, seq: 2 });
  assert.deepEqual([h.tree[0].content, h.tree[1].content], ["three", "two"], "the read in, the batch after it applies");
  assert.deepEqual(h.reloads, ["page-a"]);
});

test("presence: join, leave, a standalone cursor and the caret on a batch", (t) => {
  const h = setup(t, async () => ({}));
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  h.message({ t: "join", peer: { client: "p2" } });
  assert.deepEqual(h.peers.map((p) => p.client), ["p2"]);
  h.message({ t: "cursor", client: "p2", block: "a", anchor: 1, head: 1 });
  assert.equal(h.peers[0].block, "a");
  assert.equal(h.peers[0].rev, 1);
  h.ops({ ...batch(1, [{ op: "set", id: "b", content: "typed" }], "p2"), cursor: { block: "b", anchor: 5, head: 5 } });
  assert.equal(h.tree[1].content, "typed");
  assert.deepEqual([h.peers[0].block, h.peers[0].anchor, h.peers[0].rev], ["b", 5, 2]);
  h.message({ t: "leave", client: "p2" });
  assert.deepEqual(h.peers, []);
});

test("ink-live: a stroke in progress goes out on the open socket only, and a peer's reaches onInkLive", (t) => {
  const h = setup(t, async () => ({}));
  const got = [];
  h.options.onInkLive = (msg) => got.push(msg);
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  const chunk = { page: 1, g: null, id: "k7Qm2x", style: { tool: "pen", size: 2, color: "#1f1f1f", opacity: 1, pen: true }, k: 1, n: 0, samples: [[1, 2, 0.5, 0, null, null]] };
  assert.equal(h.session.sendInkLive(chunk), true);
  assert.deepEqual(h.socket().sent, [{ ...chunk, t: "ink-live" }]);
  assert.equal(h.timers.size, 0, "never queued or retried");
  h.socket().readyState = 3;
  assert.equal(h.session.sendInkLive({ ...chunk, n: 1 }), false, "dropped while the socket is down");
  assert.equal(h.socket().sent.length, 1);
  h.message({ t: "ink-live", client: "p2", ...chunk });
  assert.deepEqual(got, [{ t: "ink-live", client: "p2", ...chunk }]);
  assert.deepEqual(h.peers, [], "presence is untouched");
});

test("our caret goes out throttled, rides on a batch while edits are queued, and is not repeated", async (t) => {
  const h = setup(t, async (url, init) => batch(1, JSON.parse(init.body).ops, ME));
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  h.session.sendCursor({ block: "a", anchor: 1, head: 1 });
  assert.equal(h.socket().sent.length, 0, "throttled");
  h.fire();
  assert.deepEqual(h.socket().sent, [{ t: "cursor", block: "a", anchor: 1, head: 1 }]);
  h.session.sendCursor({ block: "a", anchor: 1, head: 1 });
  assert.equal(h.timers.size, 0, "an unchanged caret arms nothing");
  // With an edit queued the caret waits and rides on the batch instead.
  h.edit([block("a", "ax"), block("b")]);
  h.session.sendCursor({ block: "a", anchor: 2, head: 2 });
  h.fire();
  await settle();
  assert.equal(h.socket().sent.length, 1, "no standalone caret while the batch was queued or in flight");
  assert.deepEqual(h.calls[0].body.cursor, { block: "a", anchor: 2, head: 2 });
  h.fire(); // the send re-armed the throttle; the caret already went with the batch
  assert.equal(h.socket().sent.length, 1);
});

test("the socket reconnects with growing backoff until disconnect", (t) => {
  const h = setup(t, async () => ({}));
  h.message({ t: "hello", client: ME, seq: 0, peers: [{ client: "p2" }] });
  assert.equal(h.me.connected, true);
  h.socket().onclose();
  assert.equal(h.me.connected, false);
  assert.deepEqual(h.peers, []);
  assert.deepEqual([...h.timers.values()].map((x) => x.ms), [1000]);
  h.fire();
  assert.equal(h.sockets.length, 2);
  h.socket().onclose();
  assert.deepEqual([...h.timers.values()].map((x) => x.ms), [2000]);
  h.session.disconnect();
  assert.equal(h.timers.size, 0);
  assert.equal(h.sockets.length, 2);
});

test("a read-only session sends nothing", (t) => {
  const h = setup(t, async () => ({}), { canWrite: false });
  h.edit([block("a", "typed"), block("b")]);
  assert.equal(h.calls.length, 0);
  assert.equal(h.session.hasPending(), false);
});

test("the ack of a set the server merged lands the stored text, with our base on the wire", async (t) => {
  const h = setup(t, async () => ({ ...batch(1, [{ op: "set", id: "a", content: "theirs mine" }], ME), cursor: { block: "a", anchor: 11, head: 11 } }));
  h.edit([block("a", "mine"), block("b")]);
  await h.session.flush();
  assert.equal(h.calls[0].body.ops[0].base, "a");
  assert.equal(h.tree[0].content, "theirs mine");
  assert.deepEqual(h.remote, [{ op: "set", id: "a", content: "theirs mine" }]);
  assert.equal(h.session.hasPending(), false);
});

test("a merged ack waits while a newer set of ours is queued; that set's ack brings the whole result", async (t) => {
  const first = deferred();
  let calls = 0;
  const h = setup(t, () => (++calls === 1 ? first.promise : Promise.resolve(batch(2, [{ op: "set", id: "a", content: "theirs mine more" }], ME))));
  h.edit([block("a", "mine"), block("b")]);
  h.fire(); // the typing debounce: the first batch goes out
  h.edit([block("a", "mine more"), block("b")]); // queued behind the in-flight batch
  first.resolve(batch(1, [{ op: "set", id: "a", content: "theirs mine" }], ME));
  await settle();
  assert.equal(h.tree[0].content, "mine more"); // the merge is not applied under queued keystrokes
  assert.deepEqual(h.remote, []);
  h.fire(); // the second batch
  await settle();
  assert.equal(h.calls[1].body.ops[0].base, "mine"); // the queued set's base is the text we sent
  assert.equal(h.tree[0].content, "theirs mine more");
  assert.equal(h.session.hasPending(), false);
});

// --- a text box: two writers, one box -----------------------------------------------
// Every change of a box sends it whole; the server merges it key by key
// into the box it holds (gamma/text_box.py merge_text_box).

const BOX = { x: 10, y: 10, w: 60, h: 23, auto: true, size: 12, color: "#1f1f1f", bg: null };
const boxBlock = (content, textBox) => block("t", content, { text_box: textBox, pdf_page: 1 });
// A server holding `srv.box`: each set of ours merged into it, the echo naming the result.
function boxServer(srv, seq = 2) {
  return async (url, init) => {
    const { ops } = JSON.parse(init.body);
    const echo = ops.map((op) => {
      srv.box = op.base_props?.text_box ? mergeTextBox(srv.box, op.props.text_box, op.base_props.text_box) : op.props.text_box;
      return { op: "set", id: op.id, ...(op.content !== undefined ? { content: op.content } : {}), props: { text_box: srv.box } };
    });
    return batch(seq, echo, ME);
  };
}

test("a text box: a move arriving while our typing's size is queued keeps both, here and on the server", async (t) => {
  const srv = { box: BOX };
  const h = setup(t, boxServer(srv));
  h.load("page-a", [boxBlock("Hello", BOX)]);
  h.edit([boxBlock("Hello world", { ...BOX, w: 101.5 })]); // a keystroke, and the size the box measured at
  srv.box = { ...BOX, x: 200 };
  h.ops(batch(1, [{ op: "set", id: "t", props: { text_box: srv.box } }])); // their move, ordered first
  assert.deepEqual(h.tree[0].properties.text_box, { ...BOX, x: 200, w: 101.5 }, "their move, and our size on top");
  h.edit([boxBlock("Hello world!", { ...BOX, x: 200, w: 120 })]); // typing on, before the flush
  await h.session.flush();
  const [op] = h.calls[0].body.ops;
  assert.deepEqual(op.base_props, { text_box: BOX }, "the run names the box it began from");
  assert.deepEqual(srv.box, { ...BOX, x: 200, w: 120 }, "the server keeps the move");
  assert.deepEqual(h.tree[0].properties.text_box, srv.box);
  assert.equal(h.session.hasPending(), false);
});

test("a text box: a change arriving while ours is out lands with ours on top; once our fan-out came by, as it is", async (t) => {
  const ack = deferred();
  const srv = { box: BOX };
  const h = setup(t, () => ack.promise);
  h.load("page-a", [boxBlock("Hello", BOX)]);
  h.edit([boxBlock("Hello", { ...BOX, x: 50 })]); // we move it
  h.fire(); // out
  srv.box = { ...BOX, size: 24, h: 38 };
  h.ops(batch(1, [{ op: "set", id: "t", props: { text_box: srv.box } }])); // their restyle, ordered before ours
  assert.deepEqual(h.tree[0].properties.text_box, { ...BOX, x: 50, size: 24, h: 38 });
  srv.box = mergeTextBox(srv.box, { ...BOX, x: 50 }, BOX);
  h.ops(batch(2, [{ op: "set", id: "t", props: { text_box: srv.box } }], ME)); // our fan-out, before the ack
  srv.box = { ...srv.box, x: 300 };
  h.ops(batch(3, [{ op: "set", id: "t", props: { text_box: srv.box } }])); // their move, after ours
  assert.deepEqual(h.tree[0].properties.text_box, { ...BOX, x: 300, size: 24, h: 38 }, "theirs came after ours: it stands");
  ack.resolve(batch(2, [{ op: "set", id: "t", props: { text_box: { ...BOX, x: 50, size: 24, h: 38 } } }], ME));
  await settle();
  assert.deepEqual(h.tree[0].properties.text_box, srv.box);
});

test("a text box: our batch in its place in the order brings the box as the server stored it", async (t) => {
  // (merged onto a change this tab has not seen: what it holds gives way)
  const h = setup(t, async () => batch(1, [{ op: "set", id: "t", props: { text_box: { ...BOX, x: 50, bg: "#fff4b8" } } }], ME));
  h.load("page-a", [boxBlock("Hello", BOX)]);
  h.edit([boxBlock("Hello", { ...BOX, x: 50 })]);
  await h.session.flush();
  assert.deepEqual(h.tree[0].properties.text_box, { ...BOX, x: 50, bg: "#fff4b8" });
});

test("a text box: our move still queued when their restyle arrives survives our next keystroke on the server", async (t) => {
  const srv = { box: BOX };
  const h = setup(t, boxServer(srv));
  h.load("page-a", [boxBlock("Hello", BOX)]);
  h.edit([boxBlock("Hello", { ...BOX, x: 50 })]); // our move, queued
  srv.box = { ...BOX, size: 24, h: 38 };
  h.ops(batch(1, [{ op: "set", id: "t", props: { text_box: srv.box } }])); // their restyle, ordered first
  // a keystroke on the box as the screen shows it: the queued set takes it whole
  h.edit([boxBlock("Hello!", { ...h.tree[0].properties.text_box, w: 75 })]);
  await h.session.flush();
  assert.deepEqual(srv.box, { ...BOX, x: 50, size: 24, h: 38, w: 75 }, "the move and the restyle both hold");
  assert.deepEqual(h.tree[0].properties.text_box, srv.box);
});

test("a text box: after a refetch laid our batch over a box changed meanwhile, our ack brings the box as stored", async (t) => {
  const ack = deferred();
  const h = setup(t, () => ack.promise);
  h.load("page-a", [boxBlock("Hello", BOX)]);
  h.edit([boxBlock("Hello", { ...BOX, x: 50 })]); // our move, out
  h.fire();
  // their restyle landed (seq 1), and this tab refetched instead of hearing of it
  h.tree = h.session.overlay("page-a", [boxBlock("Hello", { ...BOX, size: 24, h: 38 })]);
  h.session.commit(h.tree, { isLoad: true, seq: 1 });
  assert.deepEqual(h.tree[0].properties.text_box, { ...BOX, x: 50 }, "the overlay replaces the box whole");
  ack.resolve(batch(2, [{ op: "set", id: "t", props: { text_box: { ...BOX, x: 50, size: 24, h: 38 } } }], ME));
  await settle();
  assert.deepEqual(h.tree[0].properties.text_box, { ...BOX, x: 50, size: 24, h: 38 });
});

// An older batch of ours read late must not count as the one out: its box
// would land over the newer change still on its way.
test("a text box: an older batch's ack read after a refetch leaves the batch out on screen", async (t) => {
  const acks = [deferred(), deferred()];
  let n = 0;
  const h = setup(t, () => acks[n++].promise);
  h.load("page-a", [boxBlock("Hello", BOX)]);
  h.edit([boxBlock("Hello", { ...BOX, x: 50 })]); // a move, out
  h.fire();
  h.message({ t: "reload" }); // a refetch: batches wait for it
  acks[0].resolve(batch(2, [{ op: "set", id: "t", props: { text_box: { ...BOX, x: 50 } } }], ME));
  await settle();
  h.edit([boxBlock("Hello", { ...BOX, x: 50, bg: "#fff4b8" })]); // a background, out next
  h.fire();
  // the refetch answers as of seq 1, before the move landed, with ours laid over it
  h.tree = h.session.overlay("page-a", [boxBlock("Hello", BOX)]);
  h.session.commit(h.tree, { isLoad: true, seq: 1 });
  assert.deepEqual(h.tree[0].properties.text_box, { ...BOX, x: 50, bg: "#fff4b8" });
  acks[1].resolve(batch(3, [{ op: "set", id: "t", props: { text_box: { ...BOX, x: 50, bg: "#fff4b8" } } }], ME));
  await settle();
  assert.deepEqual(h.tree[0].properties.text_box, { ...BOX, x: 50, bg: "#fff4b8" });
});

test("a text box: an older batch acked while its page was away, read from the log, leaves the batch out on screen", async (t) => {
  const acks = [deferred(), deferred()];
  let n = 0;
  const move = { op: "set", id: "t", props: { text_box: { ...BOX, x: 50 } } };
  const h = setup(t, (url) => (url.includes("?since=") ? Promise.resolve({ seq: 2, batches: [batch(2, [move], ME)] }) : acks[n++].promise));
  h.load("page-a", [boxBlock("Hello", BOX)]);
  h.edit([boxBlock("Hello", { ...BOX, x: 50 })]); // the move, out
  h.fire();
  h.edit([boxBlock("Hello", { ...BOX, x: 50, bg: "#fff4b8" })]); // a background, queued behind it
  h.options.pageId = "page-b"; // to another page
  h.session.connect("page-b");
  h.load("page-b", [block("p")]);
  acks[0].resolve(batch(2, [move], ME));
  await settle();
  h.fire(); // the background goes out
  assert.equal(n, 2, "the background went out");
  h.options.pageId = "page-a"; // back: the refetch answers as of seq 1, ours laid over it
  h.session.connect("page-a");
  h.tree = h.session.overlay("page-a", [boxBlock("Hello", BOX)]);
  h.session.commit(h.tree, { isLoad: true, seq: 1 });
  h.message({ t: "hello", client: ME, seq: 2, peers: [] });
  await settle();
  assert.deepEqual(h.tree[0].properties.text_box, { ...BOX, x: 50, bg: "#fff4b8" });
});

// --- a picture: two writers, one picture ---------------------------------------------
// Every change of a picture sends it whole too; the server merges it key by
// key as it merges a box (gamma/picture.py merge_picture, gamma/ops.py
// PLACED_KEYS).

const PIC = { url: "/api/uploads/3f2a9c.png", x: 10, y: 10, w: 100, h: 80, angle: 0,
  crop: { x: 0, y: 0, w: 1, h: 1 }, flip_h: false, flip_v: false };
const CROPPED = { x: 30, y: 25, w: 60, h: 40, crop: { x: 0.2, y: 0.25, w: 0.6, h: 0.5 } };
const picBlock = (picture, content = "A figure") => block("i", content, { picture, pdf_page: 1 });
// A server holding `srv.pic`: each set of ours merged into it, the echo naming the result.
function picServer(srv, seq = 2) {
  return async (url, init) => {
    const { ops } = JSON.parse(init.body);
    const echo = ops.map((op) => {
      srv.pic = op.base_props?.picture ? mergePicture(srv.pic, op.props.picture, op.base_props.picture) : op.props.picture;
      return { op: "set", id: op.id, props: { picture: srv.pic } };
    });
    return batch(seq, echo, ME);
  };
}

test("a picture: a turn arriving while our crop is queued keeps both, here and on the server", async (t) => {
  const srv = { pic: PIC };
  const h = setup(t, picServer(srv));
  h.load("page-a", [picBlock(PIC)]);
  h.edit([picBlock({ ...PIC, ...CROPPED })]); // we crop it
  srv.pic = { ...PIC, angle: 90 };
  h.ops(batch(1, [{ op: "set", id: "i", props: { picture: srv.pic } }])); // their turn, ordered first
  assert.deepEqual(h.tree[0].properties.picture, { ...PIC, ...CROPPED, angle: 90 }, "their turn, and our crop on top");
  h.edit([picBlock({ ...PIC, ...CROPPED, angle: 90, flip_h: true })]); // a flip on top, before the flush
  await h.session.flush();
  const [op] = h.calls[0].body.ops;
  assert.deepEqual(op.base_props, { picture: PIC }, "the run names the picture it began from");
  assert.deepEqual(srv.pic, { ...PIC, ...CROPPED, angle: 90, flip_h: true }, "the server keeps the turn");
  assert.deepEqual(h.tree[0].properties.picture, srv.pic);
  assert.equal(h.session.hasPending(), false);
});

test("a picture: a change arriving while ours is out lands with ours on top", async (t) => {
  const ack = deferred();
  const h = setup(t, () => ack.promise);
  h.load("page-a", [picBlock(PIC)]);
  h.edit([picBlock({ ...PIC, x: 50 })]); // we move it
  h.fire(); // out
  h.ops(batch(1, [{ op: "set", id: "i", props: { picture: { ...PIC, flip_v: true } } }])); // their flip, ordered before ours
  assert.deepEqual(h.tree[0].properties.picture, { ...PIC, x: 50, flip_v: true });
  ack.resolve(batch(2, [{ op: "set", id: "i", props: { picture: { ...PIC, x: 50, flip_v: true } } }], ME));
  await settle();
  assert.deepEqual(h.tree[0].properties.picture, { ...PIC, x: 50, flip_v: true });
  assert.equal(h.session.hasPending(), false);
});

test("a picture: our batch in its place in the order brings the picture as the server stored it", async (t) => {
  // (merged onto a change this tab has not seen: what it holds gives way)
  const stored = { ...PIC, x: 50, angle: -45 };
  const h = setup(t, async () => batch(1, [{ op: "set", id: "i", props: { picture: stored } }], ME));
  h.load("page-a", [picBlock(PIC)]);
  h.edit([picBlock({ ...PIC, x: 50 })]);
  await h.session.flush();
  assert.deepEqual(h.tree[0].properties.picture, stored);
});

test("a picture and a text box in one remote batch each meet our changes on their way", async (t) => {
  const ack = deferred();
  const h = setup(t, () => ack.promise);
  h.load("page-a", [picBlock(PIC), { ...boxBlock("Hello", BOX), position: "a1" }]);
  h.edit([picBlock({ ...PIC, x: 50 }), { ...boxBlock("Hello", { ...BOX, x: 50 }), position: "a1" }]); // we move both
  h.fire(); // out
  h.ops(batch(1, [{ op: "set", id: "i", props: { picture: { ...PIC, angle: 30 } } },
    { op: "set", id: "t", props: { text_box: { ...BOX, size: 24, h: 38 } } }]));
  assert.deepEqual(h.tree[0].properties.picture, { ...PIC, x: 50, angle: 30 });
  assert.deepEqual(h.tree[1].properties.text_box, { ...BOX, x: 50, size: 24, h: 38 });
  ack.resolve(batch(2, [{ op: "set", id: "i", props: { picture: { ...PIC, x: 50, angle: 30 } } },
    { op: "set", id: "t", props: { text_box: { ...BOX, x: 50, size: 24, h: 38 } } }], ME));
  await settle();
  assert.equal(h.session.hasPending(), false);
});

test("the room's comments nudge and every hello refetch the page's threads; an inbox nudge is the account's, on any page", async (t) => {
  const h = setup(t, async () => ({ seq: 0, batches: [] }));
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  h.message({ t: "comments", block_id: "a", thread_id: "c1" });
  assert.deepEqual(h.comments, [null, { t: "comments", block_id: "a", thread_id: "c1" }]);
  h.message({ t: "inbox" });
  assert.equal(h.inbox, 1);
  h.load("page-b", [block("p")]); // navigated away while the socket is still the old page's
  h.message({ t: "comments", block_id: "a", thread_id: "c2" });
  h.message({ t: "inbox" });
  assert.equal(h.comments.length, 2, "another page's comments are not this page's");
  assert.equal(h.inbox, 2, "the inbox nudge still counts");
});

test("a vault's nudge and every hello refetch the page's standing, so a round the socket missed while down is read", async (t) => {
  const h = setup(t, async () => ({ seq: 0, batches: [] }));
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  h.message({ t: "vault" });
  assert.equal(h.vault, 2);
  h.socket().onclose({});
  h.fire(); // the reconnect
  assert.equal(h.sockets.length, 2, "a new socket");
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.equal(h.vault, 3, "the rejoin asks again");
  h.load("page-b", [block("p")]); // navigated away while the socket is still the old page's
  h.message({ t: "vault" });
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.equal(h.vault, 3, "another page's are not this page's");
});

test("a computer's nudge is the account's, on any page, and every hello reads the page's computers again", async (t) => {
  const h = setup(t, async () => ({ seq: 0, batches: [] }));
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.equal(h.computer, 1, "the join asks");
  h.message({ t: "computer" });
  assert.equal(h.computer, 2);
  h.socket().onclose({});
  h.fire(); // the reconnect
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.equal(h.computer, 3, "the rejoin asks again: a computer may have come or gone meanwhile");
  h.load("page-b", [block("p")]); // navigated away while the socket is still the old page's
  h.message({ t: "computer" });
  assert.equal(h.computer, 4, "kept: the nudge is the account's, and the page open now is asked");
  assert.equal(h.vault, 2, "a vault's nudge is not one");
});

test("an agent change's nudge is the account's, on any page, and every hello asks for the page's again", async (t) => {
  const h = setup(t, async () => ({ seq: 0, batches: [] }));
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.deepEqual(h.aiChanges, ["page-a"], "the join asks: the page's read may have gone before it");
  h.message({ t: "ai_changes", ws: "w", page_id: "page-x" });
  assert.deepEqual(h.aiChanges, ["page-a", "page-x"], "passed on, whichever page it names");
  h.socket().onclose({});
  h.fire(); // the reconnect
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.equal(h.aiChanges.at(-1), "page-a", "the rejoin asks again: a nudge may have come while the socket was away");
  h.load("page-b", [block("p")]); // navigated away while the socket is still the old page's
  h.message({ t: "ai_changes", ws: "w", page_id: "page-b" });
  assert.equal(h.aiChanges.at(-1), "page-b", "kept: the nudge is the account's");
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.equal(h.aiChanges.length, 4, "the old page's rejoin asks nothing for the page open now");
});

test("a recognition's nudge names its file, on any page; a hello after a dropped socket asks for the PDF on screen, the page's first does not", async (t) => {
  const h = setup(t, async () => ({ seq: 0, batches: [] }));
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.deepEqual(h.ocr, [], "the page's first load read its PDF's recognition");
  const nudge = { t: "ocr", doc_id: "d1", stamp: "s1" };
  h.message(nudge);
  assert.deepEqual(h.ocr, [nudge]);
  h.socket().onclose({});
  h.fire(); // the reconnect
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.deepEqual(h.ocr, [nudge, null], "a recognition may have ended while the socket was away");
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.equal(h.ocr.length, 3, "every hello after a drop");
  h.load("page-b", [block("p")]); // navigated away while the socket is still the old page's
  h.message(nudge);
  assert.deepEqual(h.ocr.at(-1), nudge, "kept: the file may be on screen in any pane");
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.equal(h.ocr.length, 4, "the old page's rejoin asks nothing for the page open now");
  h.session.connect("page-b");
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.equal(h.ocr.length, 4, "another page's first hello: its load read its PDF's");
});

test("the journal's rows a batch carries are handed on before its ops, from its ack or its fan-out, once each, in the batches' order", async (t) => {
  const log = deferred();
  const mine = { rows: [{ id: "c1", block_id: "a" }], dropped: [], closed: {} };
  const h = setup(t, (url) => (url.includes("?since=") ? log.promise
    : Promise.resolve({ ...batch(1, [{ op: "set", id: "a", content: "mine" }], ME), changes: mine })));
  h.edit([block("a", "mine"), block("b")]);
  await h.session.flush();
  assert.deepEqual(h.changes, [["page-a", mine, 0]], "the ack's");
  h.ops({ ...batch(1, [{ op: "set", id: "a", content: "mine" }], ME), changes: mine });
  assert.equal(h.changes.length, 1, "our fan-out after the ack: handed on already");
  const theirs = { rows: [{ id: "c2", block_id: "b" }], dropped: [], closed: {} };
  h.ops({ ...batch(2, [{ op: "set", id: "b", content: "theirs" }]), changes: theirs });
  assert.deepEqual([h.changes[1], h.remote.length], [["page-a", theirs, 0], 1], "someone else's: its rows, then its text");
  // a batch that comes before the one it follows waits for it, its rows too
  const third = { rows: [], dropped: ["c2"], closed: {} }, fourth = { rows: [], dropped: [], closed: { c1: "kept" } };
  h.ops({ ...batch(4, [{ op: "set", id: "b", content: "four" }]), changes: fourth });
  assert.equal(h.changes.length, 2);
  h.ops({ ...batch(3, [{ op: "set", id: "b", content: "three" }]), changes: third });
  assert.deepEqual(h.changes.slice(2).map(([, c]) => c), [third, fourth]);
  // a copy that carries no rows (the log's) keeps those the first one brought
  const sixth = { rows: [{ id: "c6", block_id: "a" }], dropped: [], closed: {} };
  h.ops({ ...batch(6, [{ op: "set", id: "a", content: "six" }]), changes: sixth });
  h.ops(batch(6, [{ op: "set", id: "a", content: "six" }]));
  h.ops(batch(5, [{ op: "set", id: "a", content: "five" }]));
  assert.deepEqual([h.changes.length, h.changes.at(-1)[1]], [5, sixth]);
  assert.equal(h.tree[0].content, "six");
});

test("an ack whose batch a copy of it without rows came before reads the page's suggestions again; one whose fan-out brought its rows hands nothing on again", async (t) => {
  let ack = deferred();
  const rows = (id) => ({ rows: [{ id, page_id: "page-a", block_id: "a" }], dropped: [], closed: {} });
  const first = batch(1, [{ op: "set", id: "a", content: "mine" }], ME);
  const second = batch(2, [{ op: "set", id: "a", content: "mine, more" }], ME), theirs = batch(3, [{ op: "set", id: "b", content: "theirs" }]);
  const h = setup(t, (url) => (url.includes("?since=") ? Promise.resolve({ seq: 3, batches: [second, theirs] }) : ack.promise));
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  const asked = h.aiChanges.length;
  h.edit([block("a", "mine"), block("b")]);
  let saving = h.session.flush();
  h.ops({ ...first, changes: rows("c1") }); // our fan-out, ahead of the ack
  ack.resolve({ ...first, changes: rows("c1") });
  await saving;
  assert.deepEqual([h.changes.length, h.aiChanges.length], [1, asked], "handed on once, from the fan-out; nothing read again");
  ack = deferred();
  h.edit([block("a", "mine, more"), block("b")]);
  saving = h.session.flush();
  h.ops(theirs); // a gap: the catch-up reads the log, which holds our batch without its rows
  await settle();
  ack.resolve({ ...second, changes: rows("c1") });
  await saving;
  assert.equal(h.changes.length, 1, "rows older than the log the page applied are not merged");
  assert.deepEqual(h.aiChanges.slice(asked), ["page-a"], "the page's suggestions are read again instead");
});

test("the blocks with this tab's text on its way are told as they come and go", async (t) => {
  const ack = deferred();
  const h = setup(t, () => ack.promise);
  let told = 0;
  const stop = h.session.textPending.subscribe(() => { told += 1; });
  h.edit([block("a", "mine"), block("b")]);
  assert.deepEqual([h.session.textPending.has("a"), h.session.textPending.has("b"), told], [true, false, 1]);
  h.edit([block("a", "mine, more"), block("b")]);
  assert.equal(told, 1, "more text for a block whose text is on its way already: nothing new");
  const saving = h.session.flush();
  ack.resolve(batch(1, [{ op: "set", id: "a", content: "mine, more" }], ME));
  await saving;
  assert.deepEqual([h.session.textPending.has("a"), told], [false, 2], "answered: its suggestion's drawing need wait no more");
  stop();
});

test("a batch refused because the page is set to Reading is dropped, said so, the page refetched, and not retried", async (t) => {
  const h = setup(t, async () => {
    const e = new Error("You set this page to Reading.");
    e.status = 423; e.data = { detail: e.message, error: "page_reading", page_id: "page-a" };
    throw e;
  });
  h.edit([block("a", "mine"), block("b")]);
  await h.session.flush();
  assert.deepEqual(h.notices.map(([kind]) => kind), ["rejected"]);
  assert.match(h.notices[0][1], /Reading/, "the notice says why: the page's Reading");
  assert.deepEqual(h.status, [h.notices[0][1]], "and the status line with it");
  assert.deepEqual(h.reloads, ["page-a"], "the page as the server holds it");
  assert.equal(h.session.hasPending(), false);
  assert.equal(h.timers.size, 0, "no retry is armed");
});

// The session over a server that refuses a batch as too large to keep as a
// suggestion (`untrackable`) as gamma/change_tracking.py does: `refuse(ops,
// n)` names, in the n-th batch, the first op of the suggestion that would
// be too large ({index}), or nothing, and the server takes the batch.
function untrackable(t, refuse) {
  const bodies = [];
  let seq = 0;
  const h = setup(t, async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body.ops);
    const named = refuse(body.ops, bodies.length);
    if (named) throw Object.assign(new Error("Too large"), { status: 403, data: { detail: "Too large", conflict: "untrackable", ...named } });
    return batch(++seq, body.ops, ME);
  });
  return { h, bodies };
}
const sent = (ops) => ops.map((op) => [op.op, op.id]).sort();
// What the person is told: the change is refused, and the way to make it (Editing).
const toldToEdit = (h) => {
  assert.deepEqual(h.notices.map(([kind]) => kind), ["rejected"], "one refusal, never silently");
  assert.match(h.notices[0][1], /Editing/);
};

test("a deletion too large to keep as a suggestion is dropped alone: the rest goes, the note comes back, and the person is told how to make it", async (t) => {
  const { h, bodies } = untrackable(t, (ops, n) => (n === 1 ? { index: ops.findIndex((op) => op.op === "delete") } : null));
  h.edit([block("a", "a changed")]);
  await h.session.flush();
  assert.deepEqual(sent(bodies[0]), [["delete", "b"], ["set", "a"]]);
  assert.deepEqual(sent(bodies[1]), [["set", "a"]]);
  toldToEdit(h);
  assert.deepEqual(h.reloads, ["page-a"], "refetched: the note is still there");
  assert.equal(h.session.hasPending(), false);
});

// A server for which a paste `p` is too large to keep: the batch that makes
// it is refused at its top; one that would add to it after an earlier batch
// made it (a block under p, or under what was pasted with it: on the server
// a suggestion of its own, as large) is refused at its first such op.
const PASTE = new Set(["p", "q", "r", "s"]);
const pasteRefused = (from) => (ops, n) => {
  const index = n >= from ? ops.findIndex((op) => op.op === "insert" && (op.id === "p" || PASTE.has(op.parent))) : -1;
  return index >= 0 ? { index } : null;
};

test("a paste too large to keep as a suggestion goes whole, what was to go under it with it, in one round; the other edits go on", async (t) => {
  const { h, bodies } = untrackable(t, pasteRefused(1));
  h.edit([block("a", "a changed"), { ...block("b"), position: "a1" },
    { ...block("p", "pasted"), position: "a2", children: [{ ...block("q", "under it"), children: [block("s", "deeper")] }] }]);
  await h.session.flush();
  assert.deepEqual(sent(bodies[0]), [["insert", "p"], ["insert", "q"], ["insert", "s"], ["set", "a"]]);
  assert.deepEqual(bodies.slice(1).map(sent), [[["set", "a"]]], "the rest goes once, and nothing of the paste with it");
  toldToEdit(h);
  assert.deepEqual(h.reloads, ["page-a"]);
});

test("a paste that grows past what a suggestion keeps across batches goes whole from the batch in one round; what an earlier batch made of it stays", async (t) => {
  const { h, bodies } = untrackable(t, pasteRefused(2));
  const a = block("a"), b = { ...block("b"), position: "a1" };
  h.edit([a, b, { ...block("p", "pasted"), position: "a2", children: [block("q", "under it")] }]);
  await h.session.flush(); // p and q: taken
  h.edit([block("a", "a changed"), b, { ...block("p", "pasted"), position: "a2",
    children: [{ ...block("q", "under it"), children: [block("s", "deeper")] }, { ...block("r", "more"), position: "a1" }] }]);
  await h.session.flush();
  assert.deepEqual(sent(bodies[1]), [["insert", "r"], ["insert", "s"], ["set", "a"]]);
  assert.deepEqual(bodies.slice(2).map(sent), [[["set", "a"]]], "refused once: neither r nor s comes back to be refused again");
  toldToEdit(h);
  assert.equal(h.session.hasPending(), false);
});

test("a page's Reading and the review mode's nudges are the account's, on any page; a rejoin asks for the mode again", async (t) => {
  const h = setup(t, async () => ({ seq: 0, batches: [] }));
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.equal(h.reviewMode, 0, "the first join: the page's header has read it");
  h.socket().onclose({});
  h.fire(); // the reconnect
  h.message({ t: "hello", client: ME, seq: 0, peers: [] });
  assert.equal(h.reviewMode, 1, "a switch may have come while the socket was away");
  h.load("page-b", [block("p")]); // navigated away while the socket is still the old page's
  const reading = { t: "reading", ws: "w", page_id: "page-x", on: true };
  h.message(reading);
  h.message({ t: "review_mode" });
  assert.deepEqual([h.reading, h.reviewMode], [[reading], 2], "passed on, whichever page carries them");
});
