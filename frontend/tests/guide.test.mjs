// The guide's data stays consistent: every tour step names a registered
// anchor and a catalogued event, ids are unique, versions are integers, and
// every data-guide attribute in the source is registered. The engine's
// rules (offers, progress, setup ticks, steps, cards) are tested on the
// kept tours and hints, or on tours made up here for a feature no kept
// tour uses. The tips themselves: tests/guideTips.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ANCHORS, anchorElement } from "../src/guide/anchors.js";
import { EVENTS, eventMatches } from "../src/guide/events.js";
import { TOURS } from "../src/guide/tours/index.js";
import { TOPICS } from "../src/help/topics.js";
import { answersOffer, canOffer, createGuideProgress, createGuideTicks, factsMatch, guideProgressKey, guideStorage, normalizeTourProgress,
  retiresOffer, runSteps, setupDone, setupIndex, setupTicks } from "../src/guide/triggers.js";
import { ACCOUNT_PREFS, readProfile } from "../src/app/prefDefs.js";
import { keyNames, keyText, resolveKey } from "../src/guide/keys.js";
import { chordLabel } from "../src/shared/lib/hotkeys.js";
import { createRunLog, madeItems, recordEvent } from "../src/guide/finish.js";
import { CARD_W, placeCard } from "../src/guide/place.js";
import { CLIP_SHOWS } from "../src/help/clipShows.js";
import { DOCK_WINDOWS, DOCK_ZONES, SCENE_KEYS, SCENE_KINDS } from "../src/guide/scene.js";

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.jsx?$/.test(name)) out.push(p);
  }
  return out;
}

test("tours reference registered anchors and catalogued events", () => {
  for (const tour of Object.values(TOURS)) {
    assert.ok(Number.isInteger(tour.version), `${tour.id}: version`);
    assert.ok(tour.steps.length > 0, `${tour.id}: steps`);
    const ids = new Set();
    assert.ok(tour.title || tour.hint, `${tour.id}: a tour needs a title for the menu and its offer`);
    if (tour.trigger) {
      assert.ok(!tour.trigger.event || EVENTS.includes(tour.trigger.event), `${tour.id}: trigger event`);
      assert.ok(!tour.trigger.doneOn || EVENTS.includes(tour.trigger.doneOn.event), `${tour.id}: doneOn event`);
      assert.ok(!tour.trigger.answeredBy || EVENTS.includes(tour.trigger.answeredBy.event), `${tour.id}: answeredBy event`);
      assert.ok(tour.trigger.event || Object.keys({ ...tour.requires, ...tour.trigger.requires }).length,
        `${tour.id}: trigger needs an event or prerequisites`);
      const anchor = tour.offerAnchor || tour.steps[0].anchor;
      if (anchor) assert.ok(ANCHORS[anchor], `${tour.id}: offer anchor ${anchor}`);
    }
    for (const step of tour.steps) {
      assert.ok(step.id && !ids.has(step.id), `${tour.id}: duplicate or missing step id ${step.id}`);
      ids.add(step.id);
      if (step.anchor) assert.ok(ANCHORS[step.anchor], `${tour.id}/${step.id}: unregistered anchor ${step.anchor}`);
      if (step.advanceOn) assert.ok(EVENTS.includes(step.advanceOn.event), `${tour.id}/${step.id}: unknown event ${step.advanceOn.event}`);
      if (step.phoneAnchor) assert.ok(ANCHORS[step.phoneAnchor], `${tour.id}/${step.id}: unregistered phoneAnchor ${step.phoneAnchor}`);
    }
  }
});

// Three tours are left, in this order ahead of the tips and hints (the
// order is the priority of two guides one moment could offer): the first
// tour and the two setup guides, each started from its Help topic.
test("the tours are the first paper's and the two setup guides, listed first", () => {
  const tours = Object.values(TOURS).filter((tour) => !tour.hint);
  assert.deepEqual(tours.map((tour) => tour.id), ["first-run", "zotero-link", "assistants"]);
  assert.deepEqual(Object.keys(TOURS).slice(0, 3), ["first-run", "zotero-link", "assistants"]);
  assert.ok(TOURS["zotero-link"].setup && TOURS.assistants.setup, "the setup guides");
  assert.deepEqual(TOURS["first-run"].requires || {}, {}, "the first-run tour starts from Help everywhere");
  assert.equal(TOURS["first-run"].trigger.event, undefined, "offered by state, on a demo server or an empty library");
  assert.equal(TOURS.assistants.trigger, undefined, "started by hand only");
});

// A guide that is only ever offered by its moment, standing in for any:
// a tip at version 2.
const tip = TOURS.tables;

test("progress survives reload, separates accounts, and tolerates broken browser storage", () => {
  const values = new Map();
  const storage = () => ({ getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) });
  const progress = createGuideProgress(storage);
  progress.write(tip, "alice", { state: "dismissed" });
  const reload = createGuideProgress(storage);
  assert.equal(reload.read(tip, "alice").state, "dismissed");
  assert.equal(reload.read(tip, "bob"), null);
  // the first-run tour too: one account finishing it leaves it for the next one in this browser
  assert.equal(guideProgressKey(TOURS["first-run"], "alice"), "gamma-guide:alice:first-run");
  progress.write(TOURS["first-run"], "alice", { state: "done" });
  assert.equal(reload.read(TOURS["first-run"], "alice").state, "done");
  assert.equal(reload.read(TOURS["first-run"], "bob"), null);
  values.set(guideProgressKey(tip, "bob"), "{broken");
  assert.equal(reload.read(tip, "bob"), null);
  const blocked = createGuideProgress(() => { throw new Error("Storage unavailable"); });
  blocked.write(tip, "alice", { state: "offered" });
  assert.equal(blocked.read(tip, "alice").state, "offered");
  assert.equal(blocked.read(tip, "bob"), null);
});

test("progress follows the account: its synced copy is read, written and seeded from this browser", () => {
  const browser = () => { const values = new Map(); return () => ({ getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) }); };
  let account = {};
  const synced = { get: () => account, set: (fn) => { account = fn(account); } };
  const first = TOURS["first-run"];
  const here = createGuideProgress(browser(), synced);
  here.write(tip, "alice", { state: "dismissed", step: 2 });
  assert.deepEqual(account.tables, { state: "dismissed", version: tip.version }, "the step stays in the browser");
  const unchanged = account;
  here.write(tip, "alice", { state: "dismissed", step: 3 });
  assert.equal(account, unchanged, "the same record again leaves the copy as it was");
  // Another browser, or another server the profile reached, knows it too.
  const elsewhere = createGuideProgress(browser(), synced);
  assert.equal(elsewhere.read(tip, "alice").state, "dismissed");
  assert.equal(canOffer(first, { facts: { view: "home", editable: true, emptyLibrary: true }, progress: elsewhere.read(first, "alice") }), true);
  account = { ...account, "first-run": { state: "done", version: first.version } };
  assert.equal(canOffer(first, { facts: { view: "home", editable: true, emptyLibrary: true }, progress: elsewhere.read(first, "alice") }), false,
    "a first paper tour done elsewhere is not offered to a new library here");
  // Of two records, the newer version wins, and of one version a "done".
  const older = createGuideProgress(browser(), { get: () => ({ tables: { state: "offered", version: tip.version - 1 } }), set: () => {} });
  older.write(tip, "alice", { state: "running", step: 0 });
  assert.equal(older.read(tip, "alice").state, "running");
  const finished = createGuideProgress(browser(), { get: () => ({ tables: { state: "done", version: tip.version } }), set: () => {} });
  finished.write(tip, "alice", { state: "offered" });
  assert.equal(finished.read(tip, "alice").state, "done");
  // Until the profile loads there is no copy: reads and writes stay local.
  let loaded = null;
  const early = createGuideProgress(browser(), { get: () => loaded, set: (fn) => { loaded = fn(loaded); } });
  early.write(tip, "alice", { state: "done" });
  assert.equal(loaded, null);
  assert.equal(early.read(tip, "alice").state, "done");
  // Once it has, seeding copies up what only this browser knows, and nothing else.
  loaded = { "first-run": { state: "dismissed", version: first.version } };
  early.seed(Object.values(TOURS), "alice");
  assert.deepEqual(loaded, { "first-run": { state: "dismissed", version: first.version }, tables: { state: "done", version: tip.version } });
  const seeded = loaded;
  early.seed(Object.values(TOURS), "alice");
  assert.equal(loaded, seeded, "a second seed changes nothing");
});

// A setup guide's steps tick from their events whether or not it runs, and
// its run opens, and moves on, at the first step not done.
test("a setup guide ticks its steps from their events and resumes at the first not done", () => {
  const tour = { id: "s", version: 2, setup: true, steps: [
    { id: "a", advanceOn: { event: "popover.opened", match: { name: "user" } } },
    { id: "b", advanceOn: { event: "share.created" } },
    { id: "c" },
  ] };
  assert.deepEqual(setupTicks(tour, at("popover.opened", { name: "user" })), ["a"]);
  assert.deepEqual(setupTicks(tour, at("popover.opened", { name: "add" })), []);
  assert.deepEqual(setupTicks({ ...tour, setup: false }, at("share.created")), [], "only a setup guide keeps ticks");
  assert.deepEqual(setupDone(tour.steps, new Set(["b"])), [true, true, false], "a step its event ticked was preceded by the ones before");
  assert.deepEqual(setupDone(tour.steps, new Set(["c"])), [false, false, true], "a step only read says nothing of the ones before");
  assert.equal(setupIndex(tour.steps, new Set()), 0);
  assert.equal(setupIndex(tour.steps, new Set(["a"])), 1);
  assert.equal(setupIndex(tour.steps, new Set(["a", "b", "c"])), 2, "all done: the run opens on the last, so its list shows");
  assert.equal(setupIndex(tour.steps, new Set(["b"]), 0), 2, "Next passes over a step done meanwhile");
  assert.equal(setupIndex(tour.steps, new Set(), 2), -1, "past the last is the end");
  const values = new Map();
  const storage = () => ({ getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) });
  const ticks = createGuideTicks(storage);
  assert.equal(ticks.add(tour, "alice", ["a"]), true);
  assert.equal(ticks.add(tour, "alice", ["a"]), false, "nothing new");
  assert.deepEqual([...createGuideTicks(storage).read(tour, "alice")], ["a"], "a reload keeps them");
  assert.equal(createGuideTicks(storage).read(tour, "bob").size, 0, "per account");
  assert.equal(createGuideTicks(storage).read({ ...tour, version: 3 }, "alice").size, 0, "a new version starts over");
  const blocked = createGuideTicks(() => { throw new Error("Storage unavailable"); });
  blocked.add(tour, "alice", ["b"]);
  assert.deepEqual([...blocked.read(tour, "alice")], ["b"], "memory keeps them without storage");
});

test("the account's copy keeps well-formed records only, and travels in the profile", () => {
  assert.deepEqual(normalizeTourProgress({ a: { state: "done", version: 2, step: 4 }, b: { state: "lost", version: 1 }, c: { state: "done", version: "2" }, d: null }),
    { a: { state: "done", version: 2 } });
  for (const bad of [null, "x", [], 3]) assert.equal(normalizeTourProgress(bad), undefined);
  assert.ok(ACCOUNT_PREFS.includes("tourProgress"));
  // A deleted tour's record (the AI chat tour's) stays as it was stored.
  assert.equal(TOURS["ai-chat"], undefined);
  assert.deepEqual(readProfile({ tourProgress: { "ai-chat": { state: "done", version: 2 }, x: { state: 1 } } }).tourProgress,
    { "ai-chat": { state: "done", version: 2 } });
});

test("every data-guide attribute in the source is registered", () => {
  const used = new Set();
  for (const file of walk(new URL("../src", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"))) {
    // A Help topic's `guide:` names a heading of the user guide, not an
    // anchor (tests/help.test.mjs checks those).
    if (/[\\/]help[\\/]topics[\\/]/.test(file)) continue;
    // guide="id", every id in a conditional guide={… ? "id" : …}, or a dock
    // header action's guide: "id" (DockWindow's `actions`).
    for (const m of readFileSync(file, "utf8").matchAll(/\bguide(?:=|: )(?:"([^"]+)"|\{([^}]*)\})/g)) {
      if (m[1]) used.add(m[1]);
      else for (const id of m[2].matchAll(/"([a-z]+\.[A-Za-z]+)"/g)) used.add(id[1]);
    }
  }
  for (const id of used) assert.ok(ANCHORS[id], `data-guide="${id}" is not in guide/anchors.js`); // DockWindow passes it as guide="…"
  for (const id of Object.keys(ANCHORS)) assert.ok(used.has(id), `anchor ${id} is registered but no element carries it`);
});

// A step's clip, and the welcome deck's, one per slide, is a file of
// help/clips/ (the grammar and the files themselves: tests/helpClips.test.mjs;
// that every clip is played: tests/help.test.mjs).
const CLIP_DIR = new URL("../src/help/clips/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const drawnClips = () => new Set(readdirSync(CLIP_DIR).filter((n) => n.endsWith(".svg")).map((n) => n.replace(/\.svg$/, "")));
test("a step's media is a registered clip", () => {
  const files = drawnClips();
  let shown = 0;
  for (const tour of Object.values(TOURS)) {
    for (const step of tour.steps) {
      if (step.media) {
        assert.ok(files.has(step.media), `${tour.id}/${step.id}: no help/clips/${step.media}.svg`);
        shown++;
      }
      for (const slide of step.slides || []) {
        assert.ok(files.has(slide.media), `${tour.id}/${step.id} slide ${slide.title}: no help/clips/${slide.media}.svg`);
      }
    }
  }
  assert.ok(shown > 0, "some step shows a clip");
});

// A clip draws a gesture and what the app does in answer, so it can go
// stale when the behaviour changes. Its `shows` row (help/clipShows.js)
// names what it depicts; tests/helpClips.test.mjs holds those to the
// registries, and this test holds a step showing it to them: it points at
// one of its controls and advances on one of its outcomes. A step shows a
// clip or a scene, never both: one thing moves at a time.
test("a step showing a clip points at what the clip shows", () => {
  let clips = 0;
  for (const tour of Object.values(TOURS)) {
    for (const step of tour.steps) {
      const where = `${tour.id}/${step.id}`;
      assert.ok(!(step.media && step.scene), `${where}: a clip or a scene, not both`);
      const shows = CLIP_SHOWS[step.media];
      if (!shows) continue;
      clips++;
      assert.ok(shows.anchors.includes(step.anchor), `${where} points at ${step.anchor}; its clip ${step.media} does not show it`);
      if (step.advanceOn) assert.ok((shows.events || []).includes(step.advanceOn.event),
        `${where} advances on ${step.advanceOn.event}; its clip ${step.media} does not show that event`);
    }
  }
  assert.ok(clips > 0, "some step shows a clip");
});

test("eventMatches honours the payload match", () => {
  assert.equal(eventMatches({ event: "popover.opened", match: { name: "add" } }, "popover.opened", { name: "add" }), true);
  assert.equal(eventMatches({ event: "popover.opened", match: { name: "add" } }, "popover.opened", { name: "user" }), false);
  assert.equal(eventMatches({ event: "popover.opened" }, "page.opened", {}), false);
  // A list means "one of these" (the menu that holds the View rows is the
  // View menu's popover, or the account menu's on a phone).
  const either = { event: "popover.opened", match: { name: ["menu", "user"] } };
  assert.equal(eventMatches(either, "popover.opened", { name: "user" }), true);
  assert.equal(eventMatches(either, "popover.opened", { name: "add" }), false);
});

const facts = { view: "page", onPage: true, editable: true, hasPdf: true, guideAvailable: true, phone: false };
const at = (name, payload = {}) => ({ name, payload });

test("a triggered guide is offered after its event, once per version", () => {
  const tables = tip;
  assert.equal(canOffer(tables, { facts, progress: null, event: at("table.created"), seen: 1 }), true);
  assert.equal(canOffer(tables, { facts, progress: null, event: at("page.opened"), seen: 1 }), false);
  assert.equal(canOffer(tables, { facts, progress: null }), false, "an event trigger never fires on a state check");
  assert.equal(canOffer(tables, { facts, progress: { state: "dismissed", version: tables.version }, event: at("table.created"), seen: 1 }), false);
  assert.equal(canOffer(tables, { facts, progress: { state: "done", version: tables.version - 1 }, event: at("table.created"), seen: 1 }), true,
    "a new version offers again");
  assert.equal(canOffer(TOURS.highlights, { facts: { ...facts, hasPdf: false }, progress: null, event: at("highlight.created"), seen: 3 }), false,
    "requires gates the offer");
});

test("count, doneOn and state triggers", () => {
  const palette = TOURS["quick-open"];
  assert.equal(canOffer(palette, { facts, progress: null, event: at("home.opened"), seen: 3 }), false);
  assert.equal(canOffer(palette, { facts, progress: null, event: at("home.opened"), seen: 4 }), true);
  assert.equal(canOffer(palette, { facts: { ...facts, phone: true }, progress: null, event: at("home.opened"), seen: 4 }), false,
    "no Ctrl+P hint on the phone layout");
  assert.equal(retiresOffer(palette, at("palette.opened")), true);
  assert.equal(retiresOffer(palette, at("home.opened")), false);
  const ws = TOURS.workspaces;
  assert.equal(canOffer(ws, { facts: { ...facts, sharedWorkspace: true }, progress: null }), true);
  assert.equal(canOffer(ws, { facts: { ...facts, sharedWorkspace: false }, progress: null }), false);
  assert.equal(canOffer(ws, { facts: { ...facts, sharedWorkspace: true }, progress: null, event: at("page.opened") }), false,
    "a state trigger is not an event trigger");
});

test("the Back hint comes with the first link jump and retires once Back is used", () => {
  const back = TOURS.back;
  assert.equal(canOffer(back, { facts, progress: null, event: at("nav.pushed"), seen: 1 }), true);
  assert.equal(retiresOffer(back, at("nav.back")), true);
  assert.equal(retiresOffer(back, at("nav.pushed")), false);
});

test("the first-run tour is offered on a demo server's library or an empty one, and stays manual elsewhere", () => {
  const firstRun = TOURS["first-run"];
  const home = { ...facts, view: "home", onPage: false, emptyLibrary: false };
  assert.equal(canOffer(firstRun, { facts: { ...home, demo: true }, progress: null }), true);
  assert.equal(canOffer(firstRun, { facts: { ...home, demo: false }, progress: null }), false, "not on a library with pages in it");
  assert.equal(canOffer(firstRun, { facts: { ...home, demo: false, emptyLibrary: true }, progress: null }), true, "every new account is invited");
  assert.equal(canOffer(firstRun, { facts: { ...home, emptyLibrary: true, editable: false }, progress: null }), false,
    "not where the tour could not add its paper");
  assert.equal(canOffer(firstRun, { facts: { ...home, emptyLibrary: true }, progress: { state: "running", step: 3, version: firstRun.version } }), false,
    "not once the tour has been started from the menu");
  assert.equal(canOffer(firstRun, { facts: { ...facts, demo: true }, progress: null }), false, "offered on the library, not on a page");
  assert.equal(canOffer(firstRun, { facts: { ...home, demo: true }, progress: null, event: at("home.opened") }), false,
    "a state trigger is not an event trigger");
  assert.equal(canOffer(firstRun, { facts: { ...home, demo: true }, progress: { state: "dismissed", version: firstRun.version } }), false,
    "once per version");
});

test("a demo server keeps guide progress in sessionStorage, anyone else in localStorage", () => {
  const saved = { local: globalThis.localStorage, session: globalThis.sessionStorage };
  const store = () => { const values = new Map(); return { values, getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) }; };
  const local = store(), session = store();
  globalThis.localStorage = local;
  globalThis.sessionStorage = session;
  try {
    createGuideProgress(guideStorage(true)).write(tip, "guest-a", { state: "done" });
    assert.equal(session.values.size, 1);
    assert.equal(local.values.size, 0, "a demo visit leaves nothing behind");
    createGuideProgress(guideStorage(false)).write(tip, "alice", { state: "done" });
    assert.equal(local.values.size, 1);
    assert.equal(createGuideProgress(guideStorage(false)).read(tip, "guest-a"), null);
  } finally {
    globalThis.localStorage = saved.local;
    globalThis.sessionStorage = saved.session;
  }
});

// A step's `requires` picks the steps a run shows where it starts: an array
// is "one of these" (the first tour's two welcome decks, a demo server's
// and everyone else's).
test("a step's requires picks the steps a run shows", () => {
  assert.equal(factsMatch({ audience: ["", "list"] }, { audience: "list" }), true, "an array requires one of its values");
  assert.equal(factsMatch({ audience: ["", "list"] }, { audience: "anyone" }), false);
  const tour = { id: "t", version: 1, steps: [
    { id: "make" },
    { id: "anyone", requires: { audience: "anyone" } },
    { id: "listed", requires: { audience: ["", "users", "list"] } },
  ] };
  const ids = (audience) => runSteps(tour, { audience }).map((s) => s.id);
  assert.deepEqual(ids("anyone"), ["make", "anyone"]);
  for (const audience of ["", "users", "list"]) assert.deepEqual(ids(audience), ["make", "listed"], `audience "${audience}"`);
  assert.deepEqual(runSteps(TOURS["first-run"], { demo: true }).filter((s) => s.intro).map((s) => s.id), ["welcome-demo"]);
});

test("the Connector and Cloud hints wait for what they suggest to be missing", () => {
  const connector = TOURS.connector;
  const base = { ...facts, connectorHere: false };
  assert.equal(canOffer(connector, { facts: base, progress: null, event: at("paper.fetched"), seen: 1 }), true);
  assert.equal(canOffer(connector, { facts: { ...base, connectorHere: true }, progress: null, event: at("paper.fetched"), seen: 1 }), false,
    "a browser that has the Connector is not offered it");
  assert.equal(canOffer(connector, { facts: { ...base, connectorHere: undefined }, progress: null, event: at("paper.fetched"), seen: 1 }), false,
    "nothing is suggested while the answer is unknown (the desktop app, or still asking)");
  assert.equal(canOffer(connector, { facts: base, progress: null }), false, "mere presence offers nothing");

  const cloud = TOURS["cloud-account"];
  const linkable = { ...facts, cloudLinkable: true, prefsChanged: true };
  assert.equal(canOffer(cloud, { facts: linkable, progress: null }), true, "a state trigger needs no event");
  assert.equal(canOffer(cloud, { facts: { ...linkable, prefsChanged: false }, progress: null }), false,
    "it comes with a setting that would travel, not before");
  assert.equal(canOffer(cloud, { facts: { ...linkable, cloudLinkable: false }, progress: null }), false,
    "an account already linked, or a server without cloud sign-in, hears nothing");
});

// Each hint comes right after the thing it explains, and steps aside once
// the user found the feature unaided.
test("the hints come after their moment and retire when the feature is found", () => {
  const offered = (id, event, more = {}) => canOffer(TOURS[id], { facts: { ...facts, ...more }, progress: null, event, seen: 1 });
  assert.equal(offered("window-closed", at("window.closed", { id: "chat" })), true, "a window closed with its ×");
  assert.equal(offered("window-closed", at("window.closed", { id: "chat" }), { phone: true }), false, "no View menu on the phone");
  assert.equal(retiresOffer(TOURS["window-closed"], at("window.shown", { id: "chat" })), true, "brought back unaided");
  // Opening the menu a card points at answers it, so the card never covers
  // that menu; doing so before the card came settles nothing.
  assert.equal(answersOffer(TOURS["window-closed"], at("popover.opened", { name: "menu" })), true);
  assert.equal(retiresOffer(TOURS["window-closed"], at("popover.opened", { name: "menu" })), false);
  assert.equal(answersOffer(TOURS["window-closed"], at("popover.opened", { name: "add" })), false);
  for (const [id, event] of [["new-chat", at("popover.opened", { name: "chathistory" })], ["paper-details", at("popover.opened", { name: "meta" })],
    ["settings", at("popover.opened", { name: "user" })], ["tabs", at("tab.menu")]]) {
    assert.equal(answersOffer(TOURS[id], event), true, `${id}: answered by the move it asks for`);
  }
  assert.equal(offered("new-chat", at("chat.archived", { discard: false })), true);
  assert.equal(offered("new-chat", at("chat.archived", { discard: true })), false, "the Alt+click user knows already");
  assert.equal(offered("pdf-switch", at("chat.sent", { pdf: true })), true);
  assert.equal(offered("pdf-switch", at("chat.sent", { pdf: false })), false, "text only: nothing to say");
  assert.equal(offered("new-note-key", at("note.lineBreak"), { enterNewBlock: false }), true);
  assert.equal(offered("new-note-key", at("note.lineBreak"), { enterNewBlock: true }), false, "Enter already makes notes here");
  assert.equal(retiresOffer(TOURS["new-note-key"], at("block.created")), true);
  assert.equal(offered("objects", at("object.selected", { kind: "image" }), { touch: true }), false, "a long press there, not a right-click");
  const palette = TOURS["command-palette"];
  assert.equal(canOffer(palette, { facts, progress: null, event: at("palette.opened"), seen: 2 }), false);
  assert.equal(canOffer(palette, { facts, progress: null, event: at("palette.opened"), seen: 3 }), true, "the third Ctrl+P");
  assert.equal(retiresOffer(palette, at("commands.opened")), true);
  assert.equal(canOffer(TOURS.tabs, { facts, progress: null, event: at("tab.opened"), seen: 4 }), true, "the fourth tab");
  assert.equal(canOffer(TOURS.tabs, { facts, progress: null, event: at("tab.opened"), seen: 3 }), false);
  // State hints: an unchecked paper with its button on screen; a later visit
  // of someone who finished the first tour.
  assert.equal(canOffer(TOURS["paper-details"], { facts: { ...facts, unverifiedMeta: true }, progress: null }), true);
  assert.equal(canOffer(TOURS["paper-details"], { facts: { ...facts, unverifiedMeta: false }, progress: null }), false);
  assert.equal(canOffer(TOURS.settings, { facts: { ...facts, firstRunDone: true }, progress: null }), true);
  assert.equal(canOffer(TOURS.settings, { facts: { ...facts, firstRunDone: false }, progress: null }), false);
  assert.equal(offered("bib-link", at("bibtex.shown", { folder: true })), true);
  assert.equal(offered("bib-link", at("bibtex.shown", { folder: false })), false, "a page's .bib follows the page, not a folder");
  // The math hint's second wording: Tab, not Enter, accepts a suggestion.
  assert.equal(TOURS["math-keys"].version, 2);
  assert.match(TOURS["math-keys"].steps[0].title, /accepts a suggestion/);
});


// The hint about Send to's tick retires once a comment has asked an agent.
test("a comment that asked an agent retires the Send to hint", () => {
  assert.equal(retiresOffer(TOURS["send-to-agent"], at("comment.created", { agent: true })), true);
  assert.equal(retiresOffer(TOURS["send-to-agent"], at("comment.created", { agent: false })), false);
});

// The native apps' own bar: hidden from the shell, the page says where the
// row that brings it back is — in the View menu, or More where the layout
// has no View button (a phone, an iPad held upright).
test("the server bar hint comes when the shell hides the bar and points at the menu holding the row", () => {
  const hint = TOURS["shell-bar"];
  const offered = (event, more = {}) => canOffer(hint, { facts: { ...facts, ...more }, progress: null, event, seen: 1 });
  assert.equal(offered(at("shellBar.hidden")), true, "the shell hid its bar");
  assert.equal(offered(at("shellBar.hidden"), { phone: true }), true, "upright too, where More holds the row");
  assert.equal(offered(null), false, "mere presence of a shell says nothing");
  assert.equal(retiresOffer(hint, at("shellBar.shown")), true, "brought back unaided");
  // Either menu holds the row, so opening either answers the card.
  assert.equal(answersOffer(hint, at("popover.opened", { name: "menu" })), true);
  assert.equal(answersOffer(hint, at("popover.opened", { name: "user" })), true);
  assert.equal(answersOffer(hint, at("popover.opened", { name: "add" })), false);
  const [step] = hint.steps;
  assert.equal(step.anchor, "header.view");
  assert.equal(step.phoneAnchor, "header.account");
  assert.match(step.title, /Server bar/);
});

// A scene is a looping drawing over the real UI: each primitive is one of
// the kinds guide/scene.js draws, and names registered anchors, like a step.
// Scenes play on a tour's steps and on a Help topic's Show me steps.
function checkScene(where, scene) {
  assert.ok(Array.isArray(scene) && scene.length > 0, `${where}: a scene is a non-empty list`);
  for (const p of scene) {
    const kinds = SCENE_KINDS.filter((k) => k in p);
    assert.equal(kinds.length, 1, `${where}: ${JSON.stringify(p)} needs exactly one of ${SCENE_KINDS.join(", ")}`);
    const [kind] = kinds;
    if (kind === "wait") { assert.ok(Number.isFinite(p.wait) && p.wait > 0, `${where}: wait is a duration`); continue; }
    assert.ok(ANCHORS[p[kind]], `${where}: ${kind} names unregistered anchor ${p[kind]}`);
    if (p.at) {
      assert.equal(p.at.length, 2, `${where}: ${kind}'s at`);
      assert.ok(p.at.every((f) => f >= 0 && f <= 1), `${where}: at is fractions of the anchor's box`);
    }
    if (kind === "click") {
      assert.ok(p.count === undefined || [1, 2].includes(p.count), `${where}: click count`);
      assert.ok(p.button === undefined || ["left", "right"].includes(p.button), `${where}: click button`);
      assert.ok(p.key === undefined || SCENE_KEYS.includes(p.key), `${where}: click key ${p.key}`);
    }
    if (kind === "drag" && p.to?.offset) {
      // A drag by so many pixels (a note carried to where it nests).
      assert.ok(p.to.offset.length === 2 && p.to.offset.every(Number.isFinite), `${where}: drag offset`);
      assert.ok(!p.to.size || (p.to.size.length === 2 && p.to.size.every((n) => n > 0)), `${where}: drag size`);
    } else if (kind === "drag") {
      assert.ok(DOCK_ZONES.includes(p.to?.zone), `${where}: drag zone ${p.to?.zone}`);
      assert.ok(DOCK_WINDOWS.includes(p.to.window), `${where}: drag window ${p.to.window}`);
    }
  }
}

test("every scene primitive is a known kind on a registered anchor", () => {
  const steps = [
    ...Object.values(TOURS).flatMap((tour) => tour.steps.map((step) => [`${tour.id}/${step.id}`, step])),
    ...TOPICS.flatMap((topic) => (topic.show?.steps || []).map((step, i) => [`topic ${topic.id}/${i}`, step])),
  ];
  for (const [where, step] of steps) {
    if (step.scene) checkScene(where, step.scene);
  }
  // Every kind, as a step would write it, passes; a slip in one fails.
  checkScene("sample", [
    { point: "header.add" }, { click: "notes.handle", button: "right", key: "Alt", at: [0.3, 0.5] }, { wait: 400 },
    { drag: "chat.grip", to: { zone: "bottom", window: "chat" } }, { drag: "notes.handle", to: { offset: [40, 0] } },
    { type: "add.urlInput", text: "x" },
  ]);
  for (const bad of [[], [{ click: "no.such" }], [{ point: "header.add", click: "header.add" }], [{ click: "header.add", count: 3 }],
    [{ drag: "chat.grip", to: { zone: "top", window: "chat" } }], [{ point: "header.add", at: [2, 0] }], [{ wait: 0 }]]) {
    assert.throws(() => checkScene("bad", bad), assert.AssertionError, JSON.stringify(bad));
  }
});

// Keys in guide copy: `{key:<command id>}` shows the account's chord for a
// catalog command, `{key:<chord>}` a fixed key (guide/keys.js).
test("every {key:…} in guide copy names a catalog command or a key", () => {
  for (const tour of Object.values(TOURS)) {
    for (const name of keyNames(JSON.stringify(tour))) {
      assert.ok(resolveKey(name, {}), `${tour.id}: {key:${name}} is neither a catalog command nor a key`);
    }
  }
});

test("a {key:…} follows the account's keybindings", () => {
  assert.deepEqual(resolveKey("app.quickOpen", {}), { chord: "Mod-p" });
  assert.deepEqual(resolveKey("app.quickOpen", { "app.quickOpen": "Mod-Shift-o" }), { chord: "Mod-Shift-o" }, "a rebound command shows its new chord");
  assert.match(resolveKey("app.quickOpen", { "app.quickOpen": null }).text, /^“.+”$/, "an unbound command falls back to its palette name");
  assert.deepEqual(resolveKey("Tab", {}), { chord: "Tab" });
  assert.equal(resolveKey("app.noSuchCommand", {}), null);
  // The platform's own label: Node defines navigator.platform, so on a Mac
  // the chord reads ⇧⌘O and elsewhere Ctrl+Shift+O (hotkeys.js IS_MAC).
  assert.equal(keyText("Press {key:app.quickOpen} or {key:Tab}", { "app.quickOpen": "Mod-Shift-o" }), `Press ${chordLabel("Mod-Shift-o")} or Tab`);
});

// An offer says what just happened and why the tour is worth it; both lines
// are T()-marked, so the catalog has them.
test("offer copy is catalogued", () => {
  const zh = JSON.parse(readFileSync(new URL("../src/shared/i18n/locales/zh.json", import.meta.url), "utf8"));
  const offers = Object.values(TOURS).filter((t) => t.offer);
  assert.ok(offers.length > 0, "the Zotero link's offer, at least");
  for (const tour of offers) {
    assert.ok(tour.trigger && !tour.hint, `${tour.id}: only a triggered tour has an offer`);
    for (const key of ["title", "line"]) {
      assert.ok(tour.offer[key] && tour.offer[key] in zh, `${tour.id}: offer.${key} must be a T()-marked string`);
    }
  }
});

test("anyOf: at least one of the trigger's fact sets must hold", () => {
  const tour = { id: "t", version: 1, trigger: { requires: { view: "home" }, anyOf: [{ a: true }, { b: true }] }, steps: [{ id: "s" }] };
  assert.equal(canOffer(tour, { facts: { view: "home", a: true }, progress: null }), true);
  assert.equal(canOffer(tour, { facts: { view: "home", b: true }, progress: null }), true);
  assert.equal(canOffer(tour, { facts: { view: "home" }, progress: null }), false);
  assert.equal(canOffer(tour, { facts: { view: "page", a: true }, progress: null }), false, "requires still holds");
});

test("a welcome tour's intro is its welcome deck, one per situation", () => {
  const firstRun = TOURS["first-run"];
  assert.equal(firstRun.welcome, true);
  const intros = firstRun.steps.filter((s) => s.intro);
  assert.deepEqual(intros.map((s) => s.id), ["welcome", "welcome-demo"]);
  for (const s of intros) {
    assert.equal(s.anchor, null, "the welcome deck is centred");
    // Five slides, adding a paper first: each a drawing beside its topic,
    // title and line, no drawing twice. The rest is Help's: the last slide
    // holds the Welcome page and Browse Help, and its footnote names Help.
    assert.equal(s.slides[0].media, "paper-fetch", "the deck opens on adding a paper");
    assert.equal(s.slides.length, 5);
    assert.equal(new Set(s.slides.map((f) => f.media)).size, s.slides.length);
    for (const f of s.slides) {
      assert.ok(f.media && f.topic && f.title && f.line, `${s.id}: a slide is a drawing, a topic, a title and a line`);
    }
    assert.ok(s.next && s.help, `${s.id}: the Welcome page, and Help`);
    assert.match(s.footnote, /\bHelp\b/);
  }
  assert.ok(firstRun.steps.slice(2).every((s) => !s.intro), "intro steps come first");
  // Five counted steps. The add demo cannot be skipped; each highlight step
  // shows its gesture, then the user's own highlight of that kind ticks it.
  const steps = firstRun.steps.filter((s) => !s.intro);
  assert.deepEqual(steps.map((s) => s.id), ["add-demo", "highlight", "area", "note-label", "home"]);
  assert.equal(steps[0].skippable, false);
  for (const [id, preview, kind] of [["highlight", "previewHighlight", "text"], ["area", "previewArea", "area"]]) {
    const s = steps.find((x) => x.id === id);
    assert.equal(s.do[0][preview], true, `${id}: the demo runs first`);
    assert.deepEqual(s.advanceOn, { event: "highlight.created", match: { kind } }, `${id}: then the user's own ticks it`);
  }
});

// A finish card lists what the run made, read from what happened during it.
test("the finish card lists only what the run made", () => {
  const finish = TOURS["first-run"].finishCard;
  const log = createRunLog();
  assert.deepEqual(madeItems(finish, log), [], "nothing happened, nothing listed");
  recordEvent(log, "page.opened", { id: "p1", title: "Attention" });
  recordEvent(log, "page.opened", { id: "p2", title: "Elsewhere" });
  recordEvent(log, "highlight.created", { kind: "text" });
  recordEvent(log, "highlight.created", { kind: "area" });
  assert.deepEqual(madeItems(finish, log).map((m) => m.icon), ["page", "highlight"], "the skipped note-and-label demo made neither");
  log.completed.add("note-label");
  const made = madeItems(finish, log);
  assert.deepEqual(made.map((m) => m.icon), ["page", "highlight", "note", "label"]);
  assert.equal(made[0].args.title, "Attention", "the paper the tour opened first");
  assert.equal(made[1].args.n, 2);
  assert.equal(made[3].args.label, "llm");
  for (const item of finish.made) assert.ok(!item.event || EVENTS.includes(item.event), `finish event ${item.event}`);
  for (const item of finish.made) assert.ok(!item.step || TOURS["first-run"].steps.some((s) => s.id === item.step), `finish step ${item.step}`);
});

// A repeated anchor: the newest one ("last"), or the one inside the element
// the app marks data-guide-recent ("recent") — the table the user just made,
// not the page's first — else the first. One inside inert content (a folded
// dock window's body) is never one.
test("a repeated anchor picks the newest, the marked, or the first element, never an inert one nor a tab group's view of a page", () => {
  for (const id of ["notes.table", "notes.tableAdd", "notes.tableCorner"]) assert.equal(ANCHORS[id].pick, "recent", id);
  const el = (marked = false, inert = false, view = false) => ({ closest: (sel) => ((marked && sel === "[data-guide-recent]") || (inert && sel === "[inert]")
    || (view && sel === "[data-read-view]") ? {} : null) });
  const saved = globalThis.document;
  const dom = (...els) => { globalThis.document = { querySelectorAll: () => els }; };
  try {
    const old = el(), made = el(true), other = el();
    dom(old, made);
    assert.equal(anchorElement("notes.tableAdd"), made, "the table the user just made");
    dom(old, other);
    assert.equal(anchorElement("notes.tableAdd"), old, "nothing marked: the first");
    dom(old, other);
    assert.equal(anchorElement("chat.citation"), other, "the latest reply's citation");
    assert.equal(anchorElement("header.home"), old);
    dom();
    assert.equal(anchorElement("notes.table"), null);
    const folded = el(true, true);
    dom(folded, old);
    assert.equal(anchorElement("notes.tableAdd"), old, "the marked one is in a folded window");
    assert.equal(anchorElement("header.home"), old);
    dom(folded);
    assert.equal(anchorElement("chat.citation"), null);
    // the same anchors in a view of another page (workspace/PagePane.jsx)
    const shown = el(false, false, true), markedShown = el(true, false, true);
    dom(shown, old);
    assert.equal(anchorElement("header.home"), old, "the open page's, not the view's");
    dom(markedShown, old);
    assert.equal(anchorElement("notes.tableAdd"), old, "the marked one is in a view");
  } finally { globalThis.document = saved; }
});

// A card keeps clear of a box too: the surface its anchor sits in (a table
// above its add strip, say). Near the bottom of the window it goes above
// the box when there is room there, else beside it — never flipped onto it.
test("a card that must keep clear of a box goes above it, else beside it", () => {
  const cardH = 120, vh = 800;
  const table = { top: 100, bottom: 780, left: 400, right: 900 };
  const strip = { top: 780, bottom: 796, left: 400, right: 900, width: 500, height: 16 };
  const covers = (p, box) => p.left < box.right && p.left + CARD_W > box.left && p.top < box.bottom && p.top + cardH > box.top;
  const plain = placeCard(strip, cardH, 1400, vh, "bottom");
  assert.equal(plain.side, "top");
  assert.ok(covers(plain, table), "without the box the flipped card lands on the table");
  const right = placeCard(strip, cardH, 1400, vh, "bottom", table);
  assert.equal(right.side, "right");
  assert.ok(!covers(right, table));
  assert.ok(right.beak, "the beak still points at the strip");
  const left = placeCard(strip, cardH, 1100, vh, "bottom", table);
  assert.equal(left.side, "left", "no room on the right");
  assert.ok(!covers(left, table));
  const short = { ...table, top: 400 };
  const above = placeCard(strip, cardH, 1400, vh, "bottom", short);
  assert.equal(above.side, "top");
  assert.ok(!covers(above, short), "above the whole table, not just above the strip");
  const roomy = placeCard({ ...strip, top: 380, bottom: 396 }, cardH, 1400, vh, "bottom", { ...table, bottom: 380 });
  assert.equal(roomy.side, "bottom", "the preferred side when it fits");
});

// A popover's anchors name the popover as their surface: the spotlight
// leaves the whole popover undimmed and the card keeps clear of it. The
// surface comes up by the same clicks as the anchor inside it.
test("a surface is a registered anchor revealed by the same path as the anchors in it", () => {
  const surfaces = Object.entries(ANCHORS).filter(([, a]) => a.surface);
  assert.ok(surfaces.length > 0);
  for (const [id, a] of surfaces) {
    const surface = ANCHORS[a.surface];
    assert.ok(surface, `${id}: unregistered surface ${a.surface}`);
    assert.ok(!surface.surface, `${id}: a surface sits in no other surface`);
    assert.deepEqual(surface.open || [], a.open || [], `${id}: its surface ${a.surface} opens the same way`);
  }
});
