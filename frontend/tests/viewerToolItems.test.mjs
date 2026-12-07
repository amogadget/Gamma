// The viewer's side strip (app/viewerToolItems.js): its items, the
// preference that orders them, and the translate switch it replaced.
import test from "node:test";
import assert from "node:assert/strict";
import { PREFS } from "../src/app/prefDefs.js";
import { VIEWER_TOOLS, VIEWER_TOOL_ITEMS } from "../src/app/viewerToolItems.js";
import { BAR_ITEM_WORDS } from "../src/settings/barItemWords.js";

const ORDER = ["zoom", "ink", "record", "highlighter", "translate", "paper", "notesView", "selectMode"];

test("every tool has its row's parts and is on the strip or in its ⋯ menu", () => {
  assert.equal(VIEWER_TOOLS.items, VIEWER_TOOL_ITEMS);
  assert.deepEqual(VIEWER_TOOL_ITEMS.map((item) => item.id), ORDER, "the strip's own order");
  for (const item of VIEWER_TOOL_ITEMS) {
    assert.ok(item.label, `${item.id} has a label`);
    assert.deepEqual(item.modes, ["always", "hidden"], `${item.id}: on the strip by default, or hidden`);
    assert.equal(VIEWER_TOOLS.modeLabel(item, "always"), "Shown");
    assert.equal(VIEWER_TOOLS.modeTip(item, "hidden"), "Hidden, it is in the ⋯ menu at the end of the strip");
  }
});

test("the preference stores the layout, and the old translate switch is gone", () => {
  assert.equal(PREFS.viewerTools.key, "gamma-viewer-tools");
  assert.equal(PREFS.viewerTools.scope, "account");
  assert.equal(PREFS.viewerTools.default, VIEWER_TOOLS.DEFAULT);
  assert.deepEqual(VIEWER_TOOLS.DEFAULT.order, ORDER);
  const value = VIEWER_TOOLS.setMode(VIEWER_TOOLS.move(undefined, "record", 0), "translate", "hidden");
  assert.deepEqual(PREFS.viewerTools.parse(PREFS.viewerTools.serialize(value)), value);
  assert.equal(PREFS.viewerTools.parse("{"), undefined);
  assert.equal(PREFS.translateEnabled, undefined, "Translate hidden is the switch now");
});

test("a stored layout from before the text highlighter gets it after Record, on the strip", () => {
  const stored = { order: ["record", "zoom", "ink", "translate", "paper", "notesView", "selectMode"], modes: { translate: "hidden" } };
  const read = VIEWER_TOOLS.read(stored);
  assert.deepEqual(read.order, ["record", "highlighter", "zoom", "ink", "translate", "paper", "notesView", "selectMode"]);
  assert.equal(read.modes.highlighter, "always");
  assert.equal(read.modes.translate, "hidden", "the rest keep their modes");
});

test("the text highlighter's colour is stored as a highlight stores it, or empty for the popup's first", () => {
  const def = PREFS.highlighterColor;
  assert.equal(def.key, "gamma-highlighter-color");
  assert.equal(def.scope, "account");
  assert.equal(def.default, "");
  assert.equal(def.parse(""), "");
  assert.equal(def.parse("#AAEBAAA6"), "#aaebaaa6");
  assert.equal(def.parse("green"), undefined, "a value that is no colour falls back to the default");
});

test("a tool in use stays on the strip whatever its mode", () => {
  const value = { modes: { record: "hidden", translate: "hidden" } };
  const at = (options) => Object.fromEntries(VIEWER_TOOLS.place(value, options).map((x) => [x.id, x.at]));
  assert.equal(at().record, "menu");
  assert.equal(at({ pinned: { record: true } }).record, "bar", "while it records");
  assert.equal(at({ pinned: { record: true } }).translate, "menu");
});

test("where a tool applies is worded from the viewers that have it, never by hand", async () => {
  const { toolViewers, toolWhere } = await import("../src/app/viewerToolItems.js");
  const { VIEWERS } = await import("../src/documents/viewers.js");
  for (const item of VIEWER_TOOL_ITEMS) {
    assert.ok(toolViewers(item.id).length, `${item.id} is on some viewer's strip`);
    assert.ok(!/only|touch screens/i.test(BAR_ITEM_WORDS["viewer-tools"][item.id].hint), `${item.id}'s hint leaves where it applies to toolWhere`);
  }
  assert.deepEqual(toolViewers("translate"), ["pdf"]);
  assert.deepEqual(toolViewers("selectMode"), Object.keys(VIEWERS).filter((kind) => VIEWERS[kind].tools.includes("selectMode")));
  assert.equal(toolWhere(VIEWER_TOOLS.item("translate")), "In the PDF viewer");
  assert.equal(toolWhere(VIEWER_TOOLS.item("highlighter")), "In the PDF and Text viewers");
  assert.equal(toolWhere(VIEWER_TOOLS.item("zoom")), "In the PDF, Notebook, and Picture viewers");
  assert.equal(toolWhere(VIEWER_TOOLS.item("selectMode")), "In the PDF and Picture viewers, on touch screens");
});
