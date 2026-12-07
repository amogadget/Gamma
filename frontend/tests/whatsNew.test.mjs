// What is new in Gamma (src/help/whatsNew.js, docs/dev/help.md "What's
// new"): the versions' order, what Help shows by itself on the first load
// of a newer version and what it records, and Help's home's New in
// {version}.
import test from "node:test";
import assert from "node:assert/strict";
import { compareVersions, newTopics, parseVersion, whatsNewDecision, whatsNewOf } from "../src/help/whatsNew.js";

const step = (text) => ({ text });
const part = (title, since) => ({ clip: "c", title, steps: [step("a"), step("b")], ...(since ? { since } : {}) });
// Help's order: a (0.4.10), b's second part (0.4.12), c (none), d (0.4.11), e (0.4.12, its part's own 0.4.12 not listed besides it)
const TOPICS_FIXTURE = [
  { id: "a", since: "0.4.10", parts: [part("a1")] },
  { id: "b", parts: [part("b1"), part("b2", "0.4.12")] },
  { id: "c", parts: [part("c1")] },
  { id: "d", since: "0.4.11", parts: [part("d1")] },
  { id: "e", since: "0.4.12", parts: [part("e1", "0.4.12")] },
];
const keys = (entries) => entries.map(({ topic, part: at }) => (at == null ? topic.id : `${topic.id}#${at}`));

test("versions: a release, a branch's Docker build after it, and none", () => {
  assert.deepEqual(parseVersion("v0.4.15"), [0, 4, 15, 0]);
  assert.deepEqual(parseVersion("0.4.15-dev.3"), [0, 4, 15, 3]);
  for (const none of ["", null, undefined, "development build", "0.4.x"]) assert.equal(parseVersion(none), null, String(none));
  const order = ["0.3.19", "0.4.9", "0.4.10", "0.4.15", "0.4.15-dev.1", "0.4.15-dev.12", "0.4.16", "1.0.0"];
  for (let i = 1; i < order.length; i += 1) {
    assert.ok(compareVersions(order[i - 1], order[i]) < 0, `${order[i - 1]} < ${order[i]}`);
    assert.ok(compareVersions(order[i], order[i - 1]) > 0, `${order[i]} > ${order[i - 1]}`);
  }
  assert.equal(compareVersions("v0.4.15", "0.4.15"), 0);
});

test("whatsNewOf: what came after the version seen, up to the running one, in Help's order", () => {
  assert.deepEqual(keys(whatsNewOf(TOPICS_FIXTURE, "0.4.10", "0.4.12")), ["b#1", "d", "e"]);
  assert.deepEqual(keys(whatsNewOf(TOPICS_FIXTURE, "0.4.11", "0.4.11")), []);
  assert.deepEqual(keys(whatsNewOf(TOPICS_FIXTURE, "0.4.10", "0.4.11")), ["d"], "nothing newer than the running version");
  assert.deepEqual(keys(whatsNewOf(TOPICS_FIXTURE, "", "0.4.10")), ["a"], "nothing seen counts from the start");
  assert.deepEqual(whatsNewOf(TOPICS_FIXTURE, "0.4.9", ""), [], "a development build");
  const [entry] = whatsNewOf(TOPICS_FIXTURE, "0.4.11", "0.4.12");
  assert.deepEqual([entry.topic.id, entry.part, entry.since], ["b", 1, "0.4.12"]);
});

test("whatsNewDecision: what Help shows by itself, and the version it records", () => {
  // a release of fixes adds no `since`: nothing, and the version seen moves on
  assert.deepEqual(whatsNewDecision(TOPICS_FIXTURE, "0.4.12", "0.4.13"), { entries: [], record: "0.4.13" });
  // a release with a feature: that feature
  let decision = whatsNewDecision(TOPICS_FIXTURE, "0.4.10", "0.4.11");
  assert.deepEqual([keys(decision.entries), decision.record], [["d"], "0.4.11"]);
  // versions skipped: everything since the one seen
  decision = whatsNewDecision(TOPICS_FIXTURE, "0.4.9", "v0.4.14");
  assert.deepEqual([keys(decision.entries), decision.record], [["a", "b#1", "d", "e"], "v0.4.14"]);
  // a branch's build past the release that brought them: the same
  assert.deepEqual(keys(whatsNewDecision(TOPICS_FIXTURE, "0.4.11", "0.4.12-dev.4").entries), ["b#1", "e"]);
  // the same version again, or a downgrade: nothing, the version seen kept
  assert.deepEqual(whatsNewDecision(TOPICS_FIXTURE, "0.4.12", "0.4.12"), { entries: [], record: null });
  assert.deepEqual(whatsNewDecision(TOPICS_FIXTURE, "0.4.12", "0.4.10"), { entries: [], record: null });
  // a development build: nothing, nothing recorded
  assert.deepEqual(whatsNewDecision(TOPICS_FIXTURE, "0.4.9", ""), { entries: [], record: null });
  assert.deepEqual(whatsNewDecision(TOPICS_FIXTURE, "0.4.9", undefined), { entries: [], record: null });
  // nothing seen (a new account, or the first load since this came): no backlog, the version recorded
  assert.deepEqual(whatsNewDecision(TOPICS_FIXTURE, "", "0.4.12"), { entries: [], record: "0.4.12" });
});

test("New on Help's home: the two newest versions' entries, newest first, at most three", () => {
  const topics = [
    { id: "a", since: "0.4.10" }, { id: "b", since: "0.4.12" }, { id: "c" }, { id: "d", since: "0.4.11" },
    { id: "e", since: "0.4.12" }, { id: "f", parts: [part("f1"), part("f2", "0.4.12")] }, { id: "g", since: "0.4.12" },
  ];
  assert.deepEqual(newTopics([{ id: "x" }]), { version: null, entries: [] });
  // without the running version: the two newest anything names
  let fresh = newTopics(topics);
  assert.equal(fresh.version, "0.4.12");
  assert.deepEqual(keys(fresh.entries), ["b", "e", "f#1"], "at most three, newest first");
  fresh = newTopics(topics, null, 10);
  assert.deepEqual(keys(fresh.entries), ["b", "e", "f#1", "g", "d"]);
  // with it: that version and the one before it, so the section goes by itself
  assert.deepEqual(keys(newTopics(topics, "0.4.11", 10).entries), ["d", "a"]);
  assert.deepEqual(keys(newTopics(topics, "v0.4.13", 10).entries), ["b", "e", "f#1", "g"]);
  assert.deepEqual(newTopics(topics, "0.4.15").entries, [], "old news is no news");
  assert.deepEqual(newTopics(topics, "0.5.0").entries, []);
});

