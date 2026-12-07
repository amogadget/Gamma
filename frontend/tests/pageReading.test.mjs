// The pages the account set to Reading (editor/pageReading.js): a switch
// shown at once and put back when its write fails, a whole read taken
// unless a switch or a fact about a page crossed it, the newest read
// standing, and a page known from the server's word (its tree's answer, its
// nudge, a refusal) but while a switch of it is on its way, and its tree's
// answer not over a switch or a word that crossed the read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pageReading } from "../src/editor/pageReading.js";

// A fake server: each request waits until the test settles it.
function server() {
  const asked = [];
  pageReading.setRequest((path, init) => new Promise((resolve, reject) => {
    asked.push({ path, method: init?.method || "GET", body: init?.body ? JSON.parse(init.body) : null, resolve, reject });
  }));
  return asked;
}
// Every promise on its way settled.
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const reading = (id) => pageReading.reading(id);

test("a switch shows at once, is written, and is put back when the write fails", async () => {
  const asked = server();
  const on = pageReading.setReading("p1", true);
  assert.equal(reading("p1"), true, "shown before the server answers");
  assert.deepEqual(asked.map(({ path, method, body }) => [path, method, body]), [["/pages/p1/reading", "PUT", { on: true }]]);
  asked[0].resolve({ page_id: "p1", on: true });
  await on;
  assert.equal(reading("p1"), true);

  const off = pageReading.setReading("p1", false);
  assert.equal(reading("p1"), false);
  asked[1].reject(Object.assign(new Error("offline"), { status: 0 }));
  await assert.rejects(off, /offline/);
  assert.equal(reading("p1"), true, "back as it was");
});

test("a failed write is not put back over a newer switch of the page", async () => {
  const asked = server();
  const first = pageReading.setReading("p2", true);
  const second = pageReading.setReading("p2", false);
  asked[0].reject(new Error("refused"));
  await assert.rejects(first);
  assert.equal(reading("p2"), false, "the newer switch stands");
  asked[1].resolve({ page_id: "p2", on: false });
  await second;
  assert.equal(reading("p2"), false);
});

test("a whole read replaces the set, the newest read standing", async () => {
  const asked = server();
  const older = pageReading.loadReading("ws-a");
  const newer = pageReading.loadReading();
  assert.deepEqual(asked.map((r) => r.path), ["/reading", "/reading"]);
  asked[1].resolve({ pages: ["r1", "r2"] });
  await newer;
  assert.deepEqual([reading("r1"), reading("r2")], [true, true]);
  asked[0].resolve({ pages: [] });
  await older;
  assert.deepEqual([reading("r1"), reading("r2")], [true, true], "an older answer is left");
  // The server away leaves the set as last known.
  const away = pageReading.loadReading();
  asked[2].reject(new Error("offline"));
  await away;
  assert.equal(reading("r1"), true);
});

test("a read is no word on a page while its switch is on its way, nor on one switched since it was sent", async () => {
  const asked = server();
  const loaded = pageReading.loadReading("ws-b");
  asked[0].resolve({ pages: ["kept"] });
  await loaded;
  // A switch on its way as the read goes: the read answers as the server
  // stood before it.
  const write = pageReading.setReading("w1", true);
  const read = pageReading.loadReading();
  asked[2].resolve({ pages: ["kept"] });
  await read;
  assert.equal(reading("w1"), true, "the switch is not undone");
  assert.equal(reading("kept"), true);
  asked[1].resolve({ page_id: "w1", on: true });
  await write;
  // A read sent before a switch and answered after it lands.
  const before = pageReading.loadReading();
  const lift = pageReading.setReading("kept", false);
  asked[4].resolve({ page_id: "kept", on: false });
  await lift;
  asked[3].resolve({ pages: ["kept", "w1"] });
  await before;
  assert.equal(reading("kept"), false, "lifted since the read was sent");
  // A read sent after both stands whole.
  const after = pageReading.loadReading();
  asked[5].resolve({ pages: ["w1"] });
  await after;
  assert.deepEqual([reading("w1"), reading("kept")], [true, false]);
});

test("a page is known from the server's word, but while its switch is on its way", async () => {
  const asked = server();
  const loaded = pageReading.loadReading("ws-c");
  asked[0].resolve({ pages: [] });
  await loaded;
  pageReading.knowReading("k1", true);
  assert.equal(reading("k1"), true);
  pageReading.knowReading("k1", false);
  assert.equal(reading("k1"), false);
  pageReading.knowReading("k1", undefined); // a tree's answer that says nothing
  pageReading.knowReading("", true);
  assert.equal(reading("k1"), false);
  const write = pageReading.setReading("k1", true);
  pageReading.knowReading("k1", false);
  assert.equal(reading("k1"), true, "the write's answer decides");
  asked[1].resolve({ page_id: "k1", on: true });
  await write;
  pageReading.knowReading("k1", false);
  assert.equal(reading("k1"), false);
});

test("a tree's answer is no word on a page switched, heard of, or whose switch was answered since its read was sent", async () => {
  const asked = server();
  const loaded = pageReading.loadReading("ws-t");
  asked[0].resolve({ pages: [] });
  await loaded;
  // read as the page stood before this tab set it to Reading
  let sent = pageReading.mark();
  const lock = pageReading.setReading("t1", true);
  asked[1].resolve({ page_id: "t1", on: true });
  await lock;
  pageReading.knowReading("t1", false, sent);
  assert.equal(reading("t1"), true, "the switch stands");
  // read before another tab's nudge lifted it
  sent = pageReading.mark();
  pageReading.knowReading("t1", false);
  pageReading.knowReading("t1", true, sent);
  assert.equal(reading("t1"), false, "the nudge stands");
  // sent while a switch was on its way, answered after it: served before it may be
  const relock = pageReading.setReading("t1", true);
  sent = pageReading.mark();
  asked[2].resolve({ page_id: "t1", on: true });
  await relock;
  pageReading.knowReading("t1", false, sent);
  assert.equal(reading("t1"), true, "the switch answered after the read was sent stands");
  // nothing crossed it: the answer is taken
  sent = pageReading.mark();
  pageReading.knowReading("t1", false, sent);
  assert.equal(reading("t1"), false);
});

test("the window's events: a nudge of this workspace, a refusal, and a read again on focus", async () => {
  const asked = server();
  const loaded = pageReading.loadReading("ws-d");
  asked[0].resolve({ pages: [] });
  await loaded;
  const target = new EventTarget();
  const stop = pageReading.listen(target);
  const send = (type, detail) => target.dispatchEvent(new CustomEvent(type, { detail }));
  send("gamma:reading", { ws: "ws-d", pageId: "e1", on: true });
  assert.equal(reading("e1"), true);
  send("gamma:reading", { ws: "ws-other", pageId: "e2", on: true });
  assert.equal(reading("e2"), false, "another workspace's nudge is not this tab's");
  send("gamma:reading", { ws: "ws-d", pageId: "e1", on: false });
  assert.equal(reading("e1"), false);
  send("gamma:page-reading", { pageId: "e3" });
  assert.equal(reading("e3"), true, "a refusal says the page is set to Reading");
  target.dispatchEvent(new Event("focus"));
  assert.deepEqual(asked.slice(1).map((r) => r.path), ["/reading"]);
  asked[1].resolve({ pages: ["e3", "e4"] });
  await flush();
  assert.equal(reading("e4"), true);
  stop();
  send("gamma:reading", { ws: "ws-d", pageId: "e5", on: true });
  assert.equal(reading("e5"), false, "not heard once stopped");
});

test("a listener hears each change once, none for a word that changes nothing", () => {
  server();
  let heard = 0;
  const off = pageReading.subscribe(() => { heard += 1; });
  const before = pageReading.getSnapshot();
  pageReading.knowReading("s1", false);
  assert.equal(heard, 0);
  assert.equal(pageReading.getSnapshot(), before, "the same set while nothing changed");
  pageReading.knowReading("s1", true);
  pageReading.knowReading("s1", true);
  assert.equal(heard, 1);
  off();
});
