// Tips (guide/tours/hints.js; docs/dev/onboarding.md "Tips"): one
// card, one sentence, offered by a catalogued moment, its Learn more naming
// a Help topic that exists. The tips that took the place of tours keep the
// tour's id at its version, so whoever was offered the tour is not offered
// the tip. The engine itself (offers, progress, cards) is
// tests/guide.test.mjs's.
import test from "node:test";
import assert from "node:assert/strict";
import { ANCHORS } from "../src/guide/anchors.js";
import { EVENTS } from "../src/guide/events.js";
import { TOURS } from "../src/guide/tours/index.js";
import { canOffer, retiresOffer, answersOffer } from "../src/guide/triggers.js";
import { topicById } from "../src/help/topics.js";

const HINTS = Object.values(TOURS).filter((tour) => tour.hint);
const at = (name, payload = {}) => ({ name, payload });
const facts = { view: "page", onPage: true, editable: true, hasPdf: true, guideAvailable: true, phone: false };

// The tours that became tips, at the version each tour had when it was
// deleted (November 2026).
const TOUR_VERSIONS = {
  highlights: 1, highlighters: 1, "highlight-review": 1, citations: 1, tables: 2, notes: 1, recording: 1, tasks: 1,
  sharing: 2, workspaces: 1, notability: 1,
};

// What the card reads, near enough: words, not the markup or a key's id.
const plain = (text) => text.replace(/\*\*|`/g, "").replace(/\{key:([^}]+)\}/g, (_, key) => (key.includes(".") ? "Ctrl+Shift+P" : key));

test("a tip is one card of one sentence, offered by a catalogued moment", () => {
  for (const tip of HINTS) {
    assert.equal(tip.steps.length, 1, `${tip.id}: one card`);
    assert.ok(!tip.title && !tip.offer, `${tip.id}: no tour title, no offer`);
    const [step] = tip.steps;
    assert.equal(step.id, tip.id, `${tip.id}: its card is named as the tip`);
    assert.ok(!step.body && !step.media && !step.scene && !step.do, `${tip.id}: the one sentence only`);
    const sentence = plain(step.title);
    assert.match(sentence, /^\S.*[.!?]$/, `${tip.id}: a sentence`);
    assert.doesNotMatch(sentence, /[.!?]\s+\p{Lu}/u, `${tip.id}: one sentence, not two`);
    assert.ok(sentence.length <= 120, `${tip.id}: ${sentence.length} characters`);
    // Its moment: an event of the catalog, or facts that came true.
    const trigger = tip.trigger;
    assert.ok(trigger, `${tip.id}: a trigger`);
    for (const spec of [trigger, trigger.doneOn, trigger.answeredBy].filter((s) => s?.event)) {
      assert.ok(EVENTS.includes(spec.event), `${tip.id}: ${spec.event} is not in guide/events.js`);
    }
    assert.ok(trigger.event || Object.keys({ ...tip.requires, ...trigger.requires }).length, `${tip.id}: an event or prerequisites`);
    if (step.anchor) assert.ok(ANCHORS[step.anchor], `${tip.id}: anchor ${step.anchor}`);
    if ("topic" in tip) assert.ok(topicById(tip.topic), `${tip.id}: no Help topic "${tip.topic}"`);
  }
});

test("a tip that took a tour's place keeps its id and version, and has a topic for the rest", () => {
  for (const [id, version] of Object.entries(TOUR_VERSIONS)) {
    const tip = TOURS[id];
    assert.ok(tip?.hint, `${id}: its tip is in hints.js`);
    assert.equal(tip.version, version, `${id}: the tour's version, so whoever was offered the tour gets no tip`);
    assert.ok(topicById(tip.topic), `${id}: a tip with its Help topic`);
    assert.ok(plain(tip.steps[0].title).length <= 110, `${id}: short`);
  }
  // The folders hint opens the topic that tells a folder from a label.
  assert.equal(TOURS.folders.topic, "folders-labels");
});

test("the tips come at the tours' moments", () => {
  const pdf = { ...facts, hasPdf: true };
  const offered = (id, event, seen = 1, more = {}) => canOffer(TOURS[id], { facts: { ...facts, ...more }, progress: null, event, seen });
  // A few highlights first, then, for someone who never turned one on, the highlighters.
  assert.equal(canOffer(TOURS.highlights, { facts: pdf, progress: null, event: at("highlight.created", { kind: "area" }), seen: 2 }), false);
  assert.equal(canOffer(TOURS.highlights, { facts: pdf, progress: null, event: at("highlight.created", { kind: "area" }), seen: 3 }), true);
  assert.equal(ANCHORS["pdf.highlight"].pick, "recent", "the highlight made last");
  assert.equal(offered("highlighters", at("highlight.created", { kind: "text" }), 6), true);
  assert.equal(offered("highlighters", at("highlight.created", { kind: "area" }), 6), false, "a box is no selection");
  assert.equal(retiresOffer(TOURS.highlighters, at("highlighter.armed")), true, "found unaided");
  const order = Object.keys(TOURS);
  assert.ok(order.indexOf("highlights") < order.indexOf("highlighters"), "the third highlight's tip before the sixth's");
  // A table made, not one that merely renders; the notes' handle, with a mouse.
  assert.equal(offered("tables", at("table.created")), true);
  assert.equal(offered("notes", at("block.created"), 8, { notebookView: false, touch: false }), true);
  assert.equal(offered("notes", at("block.created"), 8, { notebookView: false, touch: true }), false,
    "a finger neither drags the handle nor has a + beside it");
  // The replaced PDF's review, and the added workspace: states, retired or answered by the move they name.
  assert.equal(canOffer(TOURS["highlight-review"], { facts: { ...facts, highlightsToReview: true }, progress: null }), true);
  assert.equal(retiresOffer(TOURS["highlight-review"], at("review.opened")), true);
  assert.equal(answersOffer(TOURS.workspaces, at("popover.opened", { name: "user" })), true);
  assert.equal(answersOffer(TOURS.recording, at("recording.played")), true);
  // Not on the phone, where the tray has no anchor; a synced folder's first choice of files, not a later one.
  assert.equal(offered("tasks", at("job.started"), 1, { phone: true }), false);
  assert.equal(offered("synced-folder", at("track.saved", { fresh: true })), true);
  assert.equal(offered("synced-folder", at("track.saved", { fresh: false })), false);
});
