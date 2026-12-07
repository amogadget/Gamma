// Show me, Learn more and Show tips again (guide/triggers.js, guide/useGuide.js;
// docs/dev/help.md): a Help topic's `show` runs as a transient tour that keeps
// nothing, a tip's Learn more settles it and opens Help on its topic, and the
// tips' progress can be forgotten while the tours keep theirs. The pure parts
// run on synthetic steps and facts; the hook runs in jsdom, with an anchor
// element standing in for the real control.
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { canStartTour, createGuideProgress, firstShownStep, runSteps, SHOW_FIELDS, showTour } from "../src/guide/triggers.js";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/", pretendToBeVisual: true });
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage,
  sessionStorage: dom.window.sessionStorage, getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node,
});
globalThis.navigator ??= dom.window.navigator;
const React = (await import("react")).default;
const { flushSync } = (await import("react-dom")).default;
const { createRoot } = (await import("react-dom/client")).default;
const { useGuide } = await import("../src/guide/useGuide.js");
const { TOURS } = await import("../src/guide/tours/index.js");
const { ANCHORS } = await import("../src/guide/anchors.js");
const { helpBus } = await import("../src/help/helpBus.js");

const settle = () => new Promise((r) => setTimeout(r, 0));
const SETTINGS_ANCHOR = Object.keys(ANCHORS).find((id) => ANCHORS[id].settings);

test("showTour: ids are topic/index, and a step keeps only the show fields", () => {
  const tour = showTour("synced-folders", [
    { anchor: "files.grip", title: "A", open: "app.toggleFiles", scene: [{ point: "files.grip" }],
      do: [{ click: "files.grip" }], advanceOn: { event: "x" }, creates: "files.grip", id: "mine", media: "clip", setup: true },
    { anchor: "header.account", title: "B", optional: true, requires: { desktop: true } },
  ], { desktop: true });
  assert.deepEqual(tour.steps.map((s) => s.id), ["synced-folders/0", "synced-folders/1"]);
  assert.equal(tour.transient, true);
  assert.equal(tour.id, "synced-folders");
  assert.deepEqual(tour.requires, { desktop: true });
  for (const step of tour.steps) {
    assert.deepEqual(Object.keys(step).filter((k) => k !== "id" && !SHOW_FIELDS.includes(k)), [], "only the allowed fields");
  }
  assert.deepEqual(Object.keys(tour.steps[0]).sort(), ["anchor", "id", "open", "scene", "title"]);
  assert.ok(!("hint" in tour) && !("trigger" in tour) && !("setup" in tour) && !("finishCard" in tour), "never offered, ticked or finished with a card");
  assert.ok(!("requires" in showTour("t", [{ anchor: "a" }])), "no requires unless given");
});

test("canStartTour on a show: the anchor on screen, its reveal path, its open command, a Settings pane", () => {
  const on = (...ids) => (id) => ids.includes(id);
  const anchors = { a: {}, b: { open: ["opener"] }, s: { settings: "agents" } };
  const can = (steps, present, facts = {}, requires) => canStartTour(showTour("t", steps, requires), { facts, present, anchors });
  assert.equal(can([{ anchor: "a" }], on("a")), true, "the anchor is on screen");
  assert.equal(can([{ anchor: "a" }], on()), false, "the anchor is not, and nothing brings it up");
  assert.equal(can([{ anchor: "a", open: "app.toggleFiles" }], on()), true, "its open command brings it up");
  assert.equal(can([{ anchor: "b" }], on("opener")), true, "the control that reveals it is on screen");
  assert.equal(can([{ anchor: "b" }], on()), false);
  assert.equal(can([{ anchor: "s" }], on()), true, "a step in Settings opens its pane");
  assert.equal(can([{ title: "centred" }], on()), true, "a card with no anchor");
  assert.equal(can([], on("a")), false, "no steps");
  // an optional first step that is not there is passed over: the next one counts
  assert.equal(can([{ anchor: "x", optional: true }, { anchor: "a" }], on("a")), true);
  assert.equal(can([{ anchor: "x", optional: true }, { anchor: "a" }], on()), false);
  // requires: the show's, and each step's
  assert.equal(can([{ anchor: "a" }], on("a"), { desktop: false }, { desktop: true }), false, "a desktop-only show in the browser");
  assert.equal(can([{ anchor: "a" }], on("a"), { desktop: true }, { desktop: true }), true);
  assert.equal(can([{ anchor: "x", requires: { phone: true } }, { anchor: "a" }], on("a"), { phone: false }), true, "a step for the phone is dropped elsewhere");
  // the phone's own control
  assert.equal(can([{ anchor: "x", phoneAnchor: "a" }], on("a"), { phone: true }), true);
  assert.equal(can([{ anchor: "x", phoneAnchor: "a" }], on("a"), { phone: false }), false);
  assert.equal(canStartTour(showTour("t", [{ anchor: "a" }]), { enabled: false, present: on("a"), anchors }), false, "the guide is off");
  assert.equal(firstShownStep(runSteps(showTour("t", [{ anchor: "x", phoneAnchor: "a" }]), { phone: true }, on("a")), on("a")).anchor, "a");
});

test("clear forgets the given tours' progress in this browser and in the account's copy, and nothing else", () => {
  const store = new Map();
  const storage = () => ({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) });
  let copy = {};
  const synced = { get: () => copy, set: (fn) => { copy = fn(copy); } };
  const progress = createGuideProgress(storage, synced);
  const tip = { id: "tip-a", version: 1, hint: true }, tip2 = { id: "tip-b", version: 2, hint: true }, tour = { id: "tour-a", version: 3 };
  for (const t of [tip, tip2, tour]) progress.write(t, "me", { state: "done" });
  copy = { ...copy, elsewhere: { state: "dismissed", version: 1 } };
  progress.clear([tip, tip2], "me");
  assert.equal(progress.read(tip, "me"), null);
  assert.equal(progress.read(tip2, "me"), null);
  assert.equal(progress.read(tour, "me")?.state, "done", "a tour keeps its progress");
  assert.deepEqual(Object.keys(copy).sort(), ["elsewhere", "tour-a"]);
  const before = copy;
  progress.clear([tip], "me");
  assert.equal(copy, before, "nothing to forget leaves the account's copy alone");
});

// The hook, rendered in jsdom: `api` is its latest return.
function mount({ facts = {}, services = {}, synced, suggest = false } = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const out = { api: null };
  function Probe() {
    out.api = useGuide({ enabled: true, suggest, scope: "me", synced, facts: { view: "home", guideAvailable: true, ...facts }, services });
    return null;
  }
  const render = () => flushSync(() => root.render(React.createElement(Probe)));
  render();
  out.act = async (fn) => { flushSync(fn); await settle(); render(); };
  out.done = () => { flushSync(() => root.unmount()); host.remove(); };
  return out;
}
const guideKeys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k) => k.startsWith("gamma-guide"));
const anchorEl = (id) => {
  const el = document.createElement("button");
  el.dataset.guide = id;
  document.body.append(el);
  return el;
};

test("a Show me runs as a transient tour: steps topic/i, never listed, and it writes no progress however it ends", async () => {
  localStorage.clear();
  const writes = [];
  const synced = { value: {}, ready: true, set: (fn) => writes.push(fn) };
  const calls = [];
  const services = { closeSettings: () => calls.push("closeSettings"), openHelp: (topic) => calls.push(`openHelp:${topic}`),
    runCommand: (id) => calls.push(`run:${id}`) };
  const grip = anchorEl("files.grip");
  const account = anchorEl("header.account");
  helpBus.open("synced-folders");
  const g = mount({ services, synced });
  const steps = [{ anchor: "files.grip", title: "Your synced folders" }, { anchor: "header.account", title: "And here", do: [{ click: "x" }] }];
  assert.equal(g.api.show("synced-folders", [{ anchor: "files.grip" }], { desktop: true }), false, "a show that needs the desktop app");
  await g.act(() => { assert.equal(g.api.show("synced-folders", steps), true); });
  assert.equal(g.api.running, true);
  assert.equal(g.api.transient, true);
  assert.equal(g.api.step.id, "synced-folders/0");
  assert.equal(g.api.count, 2);
  assert.equal(g.api.step.do, undefined, "a show acts for nobody");
  assert.ok(calls.includes("closeSettings"), "Settings closes for a step outside it");
  assert.equal(helpBus.getSnapshot().open, false, "Help closes as the show starts");
  assert.equal(g.api.canStart("synced-folders"), false, "never listed");
  await g.act(() => g.api.next());
  assert.equal(g.api.step.id, "synced-folders/1");
  await g.act(() => g.api.next());
  assert.equal(g.api.running, false, "past its last card the show is over, with no finish card");
  assert.equal(g.api.finishCard, null);
  // left early: Esc's dismiss, and Back to Help
  await g.act(() => g.api.show("synced-folders", steps));
  await g.act(() => g.api.dismiss());
  assert.equal(g.api.running, false);
  await g.act(() => g.api.show("synced-folders", steps));
  await g.act(() => g.api.backToHelp());
  assert.equal(g.api.running, false);
  assert.equal(calls.at(-1), "openHelp:synced-folders", "Back to Help reopens Help on the topic");
  assert.deepEqual(guideKeys(), [], "no progress or ticks in this browser");
  await settle();
  assert.equal(writes.length, 0, "nothing in the account's copy");
  assert.equal(g.api.tourDone("synced-folders"), false);
  g.done();
  grip.remove();
  account.remove();
});

test("a show step's open command runs when its anchor is not on screen; a step in Settings keeps Settings open", async () => {
  localStorage.clear();
  const calls = [];
  const services = { closeSettings: () => calls.push("closeSettings"), runCommand: (id) => calls.push(`run:${id}`),
    openSettings: (pane) => calls.push(`settings:${pane}`) };
  const g = mount({ services });
  assert.equal(g.api.show("synced-folders", [{ anchor: "files.grip" }]), false, "the Files window is closed");
  await g.act(() => { assert.equal(g.api.show("synced-folders", [{ anchor: "files.grip", open: "app.toggleFiles" }]), true); });
  assert.deepEqual(calls, ["closeSettings", "run:app.toggleFiles"]);
  await g.act(() => g.api.dismiss());
  calls.length = 0;
  const grip = anchorEl("files.grip");
  await g.act(() => g.api.show("synced-folders", [{ anchor: "files.grip", open: "app.toggleFiles" }]));
  assert.ok(!calls.includes("run:app.toggleFiles"), "an open window is not toggled shut");
  await g.act(() => g.api.dismiss());
  grip.remove();
  calls.length = 0;
  await g.act(() => g.api.show("local-agents", [{ anchor: SETTINGS_ANCHOR }]));
  assert.ok(!calls.includes("closeSettings"), "a show in Settings keeps it");
  assert.ok(calls.includes(`settings:${ANCHORS[SETTINGS_ANCHOR].settings}`), "and opens the step's pane");
  await g.act(() => g.api.dismiss());
  g.done();
});

test("a show started over a running tour leaves that tour as left", async () => {
  localStorage.clear();
  const tour = TOURS["zotero-link"]; // a setup guide whose first step is in Settings: it starts anywhere
  const account = anchorEl("header.account");
  const g = mount({ facts: { guest: false } });
  await g.act(() => { assert.equal(g.api.start(tour.id), true); });
  await g.act(() => { assert.equal(g.api.show("sharing", [{ anchor: "header.account" }]), true); });
  assert.equal(g.api.transient, true);
  const key = guideKeys().find((k) => k.endsWith(`:${tour.id}`));
  assert.equal(JSON.parse(localStorage.getItem(key)).state, "dismissed");
  g.done();
  account.remove();
});

test("Show tips again forgets every tip's progress, here and in the account's copy, and no tour's", async () => {
  localStorage.clear();
  const hints = Object.values(TOURS).filter((t) => t.hint);
  const tour = Object.values(TOURS).find((t) => !t.hint);
  assert.ok(hints.length && tour);
  let copy = {};
  const synced = { get value() { return copy; }, ready: true, set: (fn) => { copy = fn(copy); } };
  const calls = [];
  const g = mount({ synced, services: { openHelp: (topic) => calls.push(topic) } });
  // stored as the hook stores it (a reader of its own: this one's memory would remember)
  const reader = () => createGuideProgress(() => localStorage, { get: () => copy, set: (fn) => { copy = fn(copy); } });
  for (const t of [...hints, tour]) reader().write(t, "me", { state: "done" });
  await g.act(() => g.api.resetTips());
  await settle();
  const progress = reader();
  for (const t of hints) assert.equal(progress.read(t, "me"), null, `${t.id} may come again`);
  assert.equal(progress.read(tour, "me")?.state, "done", "a tour keeps its progress");
  assert.deepEqual(Object.keys(copy), [tour.id]);
  assert.equal(g.api.tourDone(tour.id), true);
  // learnMore with no tip up does nothing
  await g.act(() => g.api.learnMore());
  assert.deepEqual(calls, []);
  g.done();
});

test("a tip with a topic: Learn more settles it as done and opens Help there", async (t) => {
  const { guideEvents } = await import("../src/guide/events.js");
  const tip = Object.values(TOURS).find((x) => x.hint && x.topic && x.trigger?.event && !x.requires && !x.trigger.requires && !x.trigger.count && !x.trigger.match);
  if (!tip) { t.skip("no tip has a topic yet"); return; }
  localStorage.clear();
  const calls = [];
  const el = tip.steps[0].anchor ? anchorEl(tip.steps[0].anchor) : null;
  const g = mount({ suggest: true, services: { openHelp: (topic) => calls.push(topic) } });
  await g.act(() => guideEvents.emit(tip.trigger.event, {}));
  await settle();
  await g.act(() => {});
  assert.equal(g.api.offer?.id, tip.id);
  assert.equal(g.api.offer.topic, tip.topic);
  await g.act(() => g.api.learnMore());
  assert.equal(g.api.offer, null);
  assert.deepEqual(calls, [tip.topic]);
  const key = guideKeys().find((k) => k.endsWith(`:${tip.id}`));
  assert.equal(JSON.parse(localStorage.getItem(key)).state, "done");
  g.done();
  el?.remove();
});
