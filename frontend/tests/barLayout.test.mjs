// A bar's layout (shared/model/barLayout.js): the order and modes codec,
// the Settings edits, and where each item goes — on a bar of its own here,
// so the top bar's and the strip's registries can change without these.
import test from "node:test";
import assert from "node:assert/strict";
import { BAR_MODES, BAR_PLACES, barShows, defineBar, moveVisible } from "../src/shared/model/barLayout.js";

const BAR = defineBar([
  { id: "a", popover: "pa", modes: ["always", "hidden"] },
  { id: "b", popover: "pb", modes: ["always", "auto", "hidden"], labels: { auto: "When busy" }, tips: { auto: "While busy" } },
  // its modes listed out of the bar's order, its default named
  { id: "c", modes: ["auto", "always", "hidden"], mode: "auto", phone: false, labels: { always: "Everywhere" }, tips: { hidden: "Its own place" } },
  { id: "d", modes: ["always", "hidden"] },
], { tips: { hidden: "In the menu" } });

const ORDER = ["a", "b", "c", "d"];
const MODES = { a: "always", b: "always", c: "auto", d: "always" };
const ids = (list) => list.map((x) => x.id);

test("the modes, and whether the bar shows each", () => {
  assert.deepEqual(BAR_MODES, ["always", "auto", "hidden"]);
  assert.equal(barShows("always"), true);
  assert.equal(barShows("auto"), false);
  assert.equal(barShows("auto", { active: true }), true);
  assert.equal(barShows("auto", { open: true }), true, "an open popover keeps its button");
  assert.equal(barShows("hidden", { active: true, open: true }), false);
  assert.equal(barShows("bogus", { active: true }), false);
});

test("moveVisible: the visible slots, the others keeping their places, the same list for a no-op", () => {
  const list = ["a", "x", "b", "y", "c"];
  const shown = (id) => !"xy".includes(id);
  assert.deepEqual(moveVisible(list, "a", 3, shown), ["x", "b", "y", "c", "a"], "last");
  assert.deepEqual(moveVisible(list, "a", 2, shown), ["x", "b", "y", "a", "c"], "before c, after the hidden y");
  assert.deepEqual(moveVisible(list, "c", 0, shown), ["c", "a", "x", "b", "y"], "first");
  assert.deepEqual(moveVisible(list, "c", 1, shown), ["a", "x", "c", "b", "y"], "before b, the hidden x staying after a");
  assert.deepEqual(moveVisible(list, "b", 0, shown), ["b", "a", "x", "y", "c"]);
  assert.deepEqual(moveVisible(list, "b", 3, shown), ["a", "x", "y", "c", "b"]);
  for (const to of [0, 1]) assert.equal(moveVisible(list, "a", to, shown), list, `a to slot ${to} is where it stands`);
  for (const to of [1, 2]) assert.equal(moveVisible(list, "b", to, shown), list, `b to slot ${to} is where it stands`);
  assert.equal(moveVisible(list, "x", 0, shown), list, "an invisible element is not moved");
  assert.equal(moveVisible(list, "z", 0, shown), list, "nor one the list lacks");
  assert.deepEqual(moveVisible(list, "a", 9, shown), ["x", "b", "y", "c", "a"], "a slot past the end is last");

  // Elements compared as themselves: objects, as the ink presets are.
  const tools = [{ id: 1 }, { id: 2, hidden: true }, { id: 3 }];
  const moved = moveVisible(tools, tools[2], 0, (x) => !x.hidden);
  assert.deepEqual(moved.map((x) => x.id), [3, 1, 2]);
  assert.equal(moved[0], tools[2]);
});

test("the default is the registry's order and each item's own mode, else its first in the bar's order", () => {
  assert.deepEqual(BAR.DEFAULT, { order: ORDER, modes: MODES, places: {} });
  assert.equal(defineBar([{ id: "x", modes: ["hidden", "always"] }]).DEFAULT.modes.x, "always", "no mode named: the bar's order decides");
  assert.ok(Object.isFrozen(BAR.DEFAULT) && Object.isFrozen(BAR.DEFAULT.order) && Object.isFrozen(BAR.DEFAULT.modes));
  assert.equal(BAR.items.length, 4);
  assert.equal(BAR.item("c").phone, false);
  assert.equal(BAR.item("ghost"), null);
  assert.ok(Object.isFrozen(BAR));
});

test("normalize: anything but an object is the codec's default, an object comes back whole", () => {
  for (const bad of [null, undefined, "always", 3, true, ["a", "b"]]) assert.equal(BAR.normalize(bad), undefined);
  assert.deepEqual(BAR.normalize({}), { order: ORDER, modes: MODES, places: {} });
  assert.deepEqual(BAR.normalize({ order: "a,b", modes: "always" }), { order: ORDER, modes: MODES, places: {} }, "parts of the wrong kind");
  assert.deepEqual(BAR.normalize({ a: "hidden", c: "always" }), { order: ORDER, modes: MODES, places: {} }, "a map of modes alone is no layout");
  assert.deepEqual(BAR.normalize({ order: [], modes: { b: "auto" } }), { order: ORDER, modes: { ...MODES, b: "auto" }, places: {} });
});

test("normalize: the stored order deduplicated, unknown ids dropped", () => {
  assert.deepEqual(BAR.normalize({ order: ["d", "c", "b", "a"] }).order, ["d", "c", "b", "a"]);
  assert.deepEqual(BAR.normalize({ order: ["d", "ghost", "c", "d", 7, null, "b", "a", "c"] }).order, ["d", "c", "b", "a"]);
});

test("normalize: an item the order lacks goes after its registry predecessor, at the start when it is the first", () => {
  assert.deepEqual(BAR.normalize({ order: ["d", "a", "c"] }).order, ["d", "a", "b", "c"], "b after a");
  assert.deepEqual(BAR.normalize({ order: ["c", "a"] }).order, ["c", "d", "a", "b"], "b after a, d after c");
  assert.deepEqual(BAR.normalize({ order: ["d", "c", "b"] }).order, ["a", "d", "c", "b"], "a at the start");
  assert.deepEqual(BAR.normalize({ order: ["d", "a"] }).order, ["d", "a", "b", "c"], "b and c in a run after a");
  assert.deepEqual(BAR.normalize({ order: ["ghost"] }).order, ORDER);
});

test("normalize: a mode its item does not offer takes the item's default", () => {
  const { modes } = BAR.normalize({ order: ORDER, modes: { a: "auto", b: "hidden", c: "bogus", d: null, ghost: "hidden" } });
  assert.deepEqual(modes, { ...MODES, b: "hidden" }, "a offers no auto");
});

test("read and isDefault: no value is the default, the order matters", () => {
  assert.equal(BAR.read(undefined), BAR.DEFAULT);
  assert.equal(BAR.read("junk"), BAR.DEFAULT);
  assert.deepEqual(BAR.read({ modes: { d: "hidden" } }), { order: ORDER, modes: { ...MODES, d: "hidden" }, places: {} });
  assert.ok(BAR.isDefault(undefined));
  assert.ok(BAR.isDefault(BAR.DEFAULT));
  assert.ok(BAR.isDefault({ order: ["a", "ghost", "b"], modes: { ghost: "hidden" } }));
  assert.ok(!BAR.isDefault({ order: ["b", "a"] }), "another order");
  assert.ok(!BAR.isDefault({ modes: { b: "auto" } }), "another mode");
});

test("setMode: a new layout with that mode, an unoffered one leaving it as it is", () => {
  const value = { order: ["d", "c", "b", "a"], modes: { b: "auto" } };
  const next = BAR.setMode(value, "a", "hidden");
  assert.deepEqual(next, { order: ["d", "c", "b", "a"], modes: { ...MODES, b: "auto", a: "hidden" }, places: {} });
  assert.deepEqual(value, { order: ["d", "c", "b", "a"], modes: { b: "auto" } }, "the value given is not changed");
  assert.deepEqual(BAR.setMode(undefined, "c", "always").modes, { ...MODES, c: "always" });
  assert.deepEqual(BAR.setMode(value, "a", "auto"), BAR.read(value), "a offers no auto");
  assert.deepEqual(BAR.setMode(value, "ghost", "hidden"), BAR.read(value));
  assert.deepEqual(BAR.DEFAULT, { order: ORDER, modes: MODES, places: {} }, "the default is never written");
});

test("move: to a slot among the items shown, the others keeping their places", () => {
  assert.deepEqual(BAR.move(undefined, "d", 0).order, ["d", "a", "b", "c"]);
  assert.deepEqual(BAR.move(undefined, "a", 4).order, ["b", "c", "d", "a"]);
  assert.deepEqual(BAR.move(undefined, "a", 2).order, ["b", "a", "c", "d"]);
  const modes = { b: "hidden" };
  assert.deepEqual(BAR.move({ modes }, "c", 0).modes, { ...MODES, b: "hidden" }, "the modes come along");

  // A list that leaves b out (its row does not apply here): a, c, d.
  const noB = (item) => item.id !== "b";
  assert.deepEqual(BAR.move(undefined, "d", 1, noB).order, ["a", "b", "d", "c"], "before c; b stays after a");
  assert.deepEqual(BAR.move(undefined, "a", 1, noB).order, ORDER, "a to slot 1 is where it stands");
  assert.deepEqual(BAR.move(undefined, "a", 2, noB).order, ["b", "c", "a", "d"]);
  assert.deepEqual(BAR.move(undefined, "b", 0, noB), BAR.DEFAULT, "an item the list leaves out is not moved");
  assert.deepEqual(BAR.move(undefined, "ghost", 0), BAR.DEFAULT);
  assert.deepEqual(BAR.move(undefined, "c", 2), BAR.DEFAULT, "a no-op");
});

test("place: the layout's order, the modes, the phone, a guide, an open popover, the active and the pinned", () => {
  const at = (list) => Object.fromEntries(list.map((x) => [x.id, x.at]));
  const all = (where) => Object.fromEntries(ORDER.map((id) => [id, where]));

  const plain = BAR.place(undefined);
  assert.deepEqual(ids(plain), ORDER);
  assert.equal(plain[2].item, BAR.item("c"));
  assert.deepEqual(at(plain), { ...all("bar"), c: "menu" }, "c is auto, with nothing to say");
  assert.deepEqual(at(BAR.place(undefined, { active: { c: true } })), all("bar"));
  assert.deepEqual(ids(BAR.place({ order: ["d", "b"] })), ["a", "d", "b", "c"], "the layout's order");

  const quiet = { modes: { a: "hidden", b: "auto", c: "hidden" } };
  assert.deepEqual(at(BAR.place(quiet)), { a: "menu", b: "menu", c: "menu", d: "bar" });
  assert.equal(at(BAR.place(quiet, { active: { b: true } })).b, "bar");
  assert.equal(at(BAR.place(quiet, { open: "pb" })).b, "bar", "its popover is open");
  assert.equal(at(BAR.place(quiet, { open: "pa" })).a, "menu", "a hidden item's popover opens off the bar");
  assert.equal(at(BAR.place(quiet, { active: { c: true } })).c, "menu", "hidden, whatever it has to say");
  assert.equal(at(BAR.place({ modes: { d: "auto" } }, { open: null })).d, "bar", "d offers no auto: it keeps its default");
  assert.equal(at(BAR.place({ modes: { c: "auto" } }, { open: undefined })).c, "menu", "no open popover matches an item without one");

  assert.deepEqual(at(BAR.place(quiet, { pinned: { a: true, c: true } })), { a: "bar", b: "menu", c: "bar", d: "bar" }, "in use, on the bar");
  assert.deepEqual(at(BAR.place(quiet, { guide: true })), all("bar"), "a tour or hint shows every item");

  assert.deepEqual(at(BAR.place(undefined, { phone: true, active: { c: true } })), { ...all("bar"), c: "menu" }, "no room on the phone's bar");
  assert.equal(at(BAR.place(undefined, { phone: true, guide: true, pinned: { c: true } })).c, "menu", "whatever else");
  assert.equal(at(BAR.place(quiet, { phone: true })).a, "menu", "the phone's bar follows the preference");
});

test("modeLabel and modeTip: the item's own word first, then the bar's", () => {
  const [a, b, c] = BAR.items;
  assert.equal(BAR.modeLabel(a, "always"), "Shown");
  assert.equal(BAR.modeLabel(a, "hidden"), "Hidden");
  assert.equal(BAR.modeLabel(b, "auto"), "When busy");
  assert.equal(BAR.modeLabel(c, "always"), "Everywhere");
  assert.equal(BAR.modeLabel(c, "auto"), "auto", "no word anywhere: the mode itself");
  assert.equal(BAR.modeTip(a, "hidden"), "In the menu");
  assert.equal(BAR.modeTip(c, "hidden"), "Its own place");
  assert.equal(BAR.modeTip(b, "auto"), "While busy");
  assert.equal(BAR.modeTip(a, "always"), "");
  assert.equal(defineBar([{ id: "x", modes: ["always", "hidden"] }]).modeTip({ id: "x" }, "hidden"), "", "a bar with no tips");
});

test("places: offered by some items, read back and set like the modes, the panes taking the shown ones while split", () => {
  assert.deepEqual(BAR_PLACES, ["top", "pane"]);
  const PANED = defineBar([
    { id: "p", popover: "pp", modes: ["always", "hidden"], places: ["pane", "top"], place: "pane" },
    { id: "q", modes: ["always", "auto", "hidden"], places: ["pane", "top"] },
    { id: "r", modes: ["always", "hidden"] },
  ]);
  const at = (list) => Object.fromEntries(list.map((x) => [x.id, x.at]));
  assert.deepEqual(PANED.DEFAULT.places, { p: "pane", q: "top" }, "p's own place, q's first in the bar's order; r offers none");
  assert.ok(Object.isFrozen(PANED.DEFAULT.places));
  assert.deepEqual(PANED.normalize({ places: { p: "top", q: "bogus", r: "pane", ghost: "pane" } }).places, { p: "top", q: "top" },
    "an unoffered place takes the default, an item offering none has none");
  assert.deepEqual(PANED.normalize({ places: "pane" }).places, PANED.DEFAULT.places, "a place of the wrong kind");
  assert.ok(PANED.isDefault({ places: { p: "pane" } }));
  assert.ok(!PANED.isDefault({ places: { q: "pane" } }), "another place");

  const value = { modes: { q: "auto" } };
  const next = PANED.setPlace(value, "q", "pane");
  assert.deepEqual(next.places, { p: "pane", q: "pane" });
  assert.equal(next.modes.q, "auto", "the modes come along");
  assert.deepEqual(value, { modes: { q: "auto" } }, "the value given is not changed");
  assert.deepEqual(PANED.setPlace(value, "r", "pane"), PANED.read(value), "r offers no place");
  assert.deepEqual(PANED.setPlace(value, "p", "side"), PANED.read(value), "nor is side a place");
  assert.deepEqual(PANED.move({ places: { p: "top" } }, "r", 0).places.p, "top", "a move keeps the places");

  assert.deepEqual(at(PANED.place(undefined)), { p: "bar", q: "bar", r: "bar" }, "one pane: everything shown is on the bar");
  assert.deepEqual(at(PANED.place(undefined, { split: true })), { p: "pane", q: "bar", r: "bar" });
  assert.deepEqual(at(PANED.place(next, { split: true })), { p: "pane", q: "menu", r: "bar" }, "q is auto with nothing to say: still a menu row");
  assert.equal(at(PANED.place(next, { split: true, active: { q: true } })).q, "pane");
  assert.equal(at(PANED.place({ modes: { p: "hidden" } }, { split: true })).p, "menu", "hidden wins over the place");
  assert.equal(at(PANED.place(undefined, { split: true, guide: true })).p, "pane", "a guide shows it where it stands");
});

test("modesOf and placesOf: an item's choices in the bar's one order, whatever its default and however it lists them", () => {
  assert.deepEqual(BAR.modesOf(BAR.item("c")), ["always", "auto", "hidden"], "c defaults to auto, offered second");
  assert.deepEqual(BAR.modesOf(BAR.item("a")), ["always", "hidden"]);
  const PANED = defineBar([
    { id: "p", modes: ["hidden", "always"], places: ["pane", "top"], place: "pane" },
    { id: "q", modes: ["always", "hidden"], places: ["top", "pane"] },
    { id: "r", modes: ["always", "hidden"] },
  ]);
  for (const id of ["p", "q"]) assert.deepEqual(PANED.placesOf(PANED.item(id)), ["top", "pane"], `${id}: Top bar, then Each pane`);
  assert.equal(PANED.placesOf(PANED.item("r")), null, "r offers no place");
  assert.equal(PANED.DEFAULT.places.p, "pane", "the default stays p's own");
});

test("placeLabel and placeTip: the bar's word for a place, else the place itself", () => {
  const PANED = defineBar([{ id: "p", modes: ["always", "hidden"], places: ["top", "pane"] }],
    { placeLabels: { top: "Up there" }, placeTips: { pane: "In each pane" } });
  assert.equal(PANED.placeLabel("top"), "Up there");
  assert.equal(PANED.placeLabel("pane"), "pane");
  assert.equal(PANED.placeTip("pane"), "In each pane");
  assert.equal(PANED.placeTip("top"), "");
});

// Settings' tiles (settings/BarConfigurator.jsx): a bar with places
// and an item the phone's bar has no room for, as the top bar is.
const MINI = defineBar([
  { id: "add", modes: ["always", "hidden"], places: ["top", "pane"] },
  { id: "tasks", modes: ["always", "auto", "hidden"], phone: false, places: ["top", "pane"] },
  { id: "search", modes: ["always", "hidden"], places: ["top", "pane"], place: "pane" },
  { id: "sync", modes: ["always", "auto", "hidden"], mode: "auto" },
  { id: "view", modes: ["always", "hidden"], phone: false, places: ["top", "pane"], place: "pane" },
]);
const zones = (value, where) => Object.fromEntries(MINI.items.map((x) => [x.id, MINI.zoneOf(value, x.id, where)]));

test("zoneOf: the menu while hidden, More's own on a phone without room, the panes side by side for their items, else the bar", () => {
  assert.deepEqual(zones(undefined), { add: "bar", tasks: "bar", search: "bar", sync: "bar", view: "bar" }, "one pane: an auto item is on its bar");
  assert.deepEqual(zones(undefined, { split: true }), { add: "bar", tasks: "bar", search: "pane", sync: "bar", view: "pane" });
  assert.deepEqual(zones(undefined, { phone: true }), { add: "bar", tasks: "more", search: "bar", sync: "bar", view: "more" });
  assert.deepEqual(zones(undefined, { phone: true, split: true }).search, "bar", "a phone never splits");
  assert.equal(MINI.zoneOf({ modes: { search: "hidden" } }, "search", { split: true }), "menu", "hidden wins over the place");
  assert.equal(MINI.zoneOf({ modes: { tasks: "hidden" } }, "tasks", { phone: true }), "menu", "hidden wins over the phone's room");
  assert.equal(MINI.zoneOf(undefined, "ghost"), null);
});

test("accepts: the panes take only an item offering them, side by side; a phone's bar not one it has no room for, which its More keeps", () => {
  assert.ok(MINI.accepts("search", "pane", { split: true }));
  assert.ok(!MINI.accepts("search", "pane"), "no panes in one pane");
  assert.ok(!MINI.accepts("sync", "pane", { split: true }), "the sync pill offers no pane place");
  assert.ok(!MINI.accepts("tasks", "bar", { phone: true }));
  assert.ok(MINI.accepts("tasks", "bar"));
  assert.ok(MINI.accepts("tasks", "menu", { phone: true }));
  assert.ok(MINI.accepts("tasks", "more", { phone: true }));
  assert.ok(!MINI.accepts("add", "more", { phone: true }), "only what the phone's bar has no room for");
  assert.ok(!MINI.accepts("tasks", "more"), "More keeps nothing apart off a phone");
  assert.ok(!MINI.accepts("ghost", "bar"));
  assert.ok(!MINI.accepts("add", "side"));
});

test("drop: along a zone is a move; into the menu hides at the slot among the hidden ones", () => {
  assert.deepEqual(MINI.drop(undefined, "sync", "bar", 0).order, ["sync", "add", "tasks", "search", "view"]);
  assert.deepEqual(MINI.drop(undefined, "add", "bar", 1), MINI.read(undefined), "where it stands");
  const quiet = { modes: { tasks: "hidden", view: "hidden" } };
  // the menu draws tasks, view; search goes between them
  const hid = MINI.drop(quiet, "search", "menu", 1);
  assert.equal(hid.modes.search, "hidden");
  assert.deepEqual(hid.order.filter((id) => hid.modes[id] === "hidden"), ["tasks", "search", "view"]);
  assert.deepEqual(MINI.drop(quiet, "add", "menu", 0).order, ["add", "tasks", "search", "sync", "view"], "first of the menu, already before tasks");
  assert.deepEqual(MINI.drop(quiet, "add", "menu", 2).order, ["tasks", "search", "sync", "view", "add"], "last of the menu");
  assert.deepEqual(quiet, { modes: { tasks: "hidden", view: "hidden" } }, "the value given is not changed");
});

test("drop: out of the menu an item shows in its default mode, else its first that shows, at the slot among the bar's", () => {
  const hidden = { modes: { sync: "hidden", tasks: "hidden" } };
  // the bar draws add, search, view; sync goes before search
  const back = MINI.drop(hidden, "sync", "bar", 1);
  assert.equal(back.modes.sync, "auto", "the sync pill comes back on the synced pages");
  assert.deepEqual(back.order, ["add", "tasks", "sync", "search", "view"], "before search; the hidden tasks keep their place");
  assert.equal(MINI.drop(hidden, "tasks", "bar", 3).modes.tasks, "always");
  assert.deepEqual(MINI.drop(hidden, "tasks", "bar", 3).order, ["add", "search", "sync", "view", "tasks"], "a slot past the bar's items is last");
  const quiet = defineBar([{ id: "x", modes: ["always", "auto", "hidden"], mode: "hidden" }, { id: "y", modes: ["always", "hidden"] }]);
  assert.equal(quiet.drop(undefined, "x", "bar", 0).modes.x, "always", "hidden by default: its first mode that shows");
});

test("drop: side by side, the bar and the panes set the place; a zone that does not take the item changes nothing", () => {
  const split = { split: true };
  // the panes draw search, view; add goes between them
  const paned = MINI.drop(undefined, "add", "pane", 1, split);
  assert.equal(paned.places.add, "pane");
  assert.deepEqual(paned.order, ["tasks", "search", "sync", "add", "view"], "before view; the sync pill, on the bar, keeps its place");
  const up = MINI.drop(undefined, "view", "bar", 0, split);
  assert.equal(up.places.view, "top");
  assert.equal(up.order[0], "view");
  assert.deepEqual(MINI.drop({ modes: { search: "hidden" } }, "search", "pane", 0, split).modes.search, "always", "shown again, in the panes");
  assert.deepEqual(MINI.drop(undefined, "sync", "pane", 0, split), MINI.read(undefined), "the sync pill stays on the bar");
  assert.deepEqual(MINI.drop(undefined, "add", "pane", 0), MINI.read(undefined), "no panes in one pane");
  assert.equal(MINI.drop(undefined, "add", "bar", 2).places.add, "top", "one pane leaves the places alone");
  assert.equal(MINI.drop({ places: { add: "pane" } }, "add", "bar", 3).places.add, "pane");
});

test("drop: a phone's bar refuses what it has no room for; what More keeps reorders without hiding, and the menu hides", () => {
  const phone = { phone: true };
  assert.deepEqual(MINI.drop(undefined, "tasks", "bar", 0, phone), MINI.read(undefined));
  // More keeps tasks, view (both shown elsewhere): view first
  const moved = MINI.drop(undefined, "view", "more", 0, phone);
  assert.equal(moved.modes.view, "always", "still shown on a desktop");
  assert.deepEqual(moved.order, ["add", "view", "tasks", "search", "sync"]);
  assert.equal(MINI.drop(undefined, "view", "menu", 0, phone).modes.view, "hidden", "into the hidden ones it is hidden");
  assert.equal(MINI.drop(undefined, "add", "menu", 0, phone).modes.add, "hidden", "from the phone's bar into More hides it");
  assert.deepEqual(MINI.drop(undefined, "add", "more", 0, phone), MINI.read(undefined), "the phone's bar has room for Add");
  const back = MINI.drop({ modes: { tasks: "hidden" } }, "tasks", "more", 1, phone);
  assert.equal(back.modes.tasks, "always", "out of the hidden ones it shows again");
  assert.deepEqual(back.order, ["add", "search", "sync", "view", "tasks"], "after view, the one More kept");
});

test("drop: an item Settings leaves out keeps its place", () => {
  const noTasks = (item) => item.id !== "tasks";
  assert.deepEqual(MINI.drop(undefined, "search", "bar", 0, { isVisible: noTasks }).order, ["search", "add", "tasks", "sync", "view"]);
  assert.deepEqual(MINI.drop(undefined, "add", "bar", 2, { isVisible: noTasks }).order, ["tasks", "search", "add", "sync", "view"],
    "tasks stays first while add moves round it");
});
