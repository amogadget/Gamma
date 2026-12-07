// The edits of the pen and highlighter presets (src/ink/presetList.js),
// the tool strip's and Settings › Handwriting › Your pens' alike.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TOOLS, MAX_TOOLS } from "../src/ink/ink.js";
import {
  canLeave, duplicatePreset, editPreset, hidePreset, movePreset, neighbourOf, removePreset, resetPreset, showPreset, stepPreset,
} from "../src/ink/presetList.js";

const pen = (id, extra = {}) => ({ id, kind: "pen", color: "#000000", size: 2, ...extra });
const ids = (tools) => tools.map((x) => x.id + (x.hidden ? "~" : ""));

test("an edit changes the one preset; a copy lands after it under a new id, none past the strip's limit", () => {
  const tools = [pen("a"), pen("b")];
  assert.deepEqual(editPreset(tools, "b", { color: "#ff0000" })[1], pen("b", { color: "#ff0000" }));
  const copy = duplicatePreset(tools, "a");
  assert.deepEqual([copy.tools.length, copy.tools[1].id === copy.id, copy.id !== "a"], [3, true, true]);
  assert.deepEqual({ ...copy.tools[1], id: "a" }, tools[0], "the copy keeps its style");
  const full = Array.from({ length: MAX_TOOLS }, (_, i) => pen(`p${i}`));
  assert.deepEqual(duplicatePreset(full, "p0"), { tools: full, id: "" });
});

test("hiding and removing never empty the strip; a hidden one may always go, and comes back where it was", () => {
  const tools = [pen("a"), pen("b", { hidden: true }), pen("c")];
  assert.deepEqual(ids(hidePreset(tools, "a")), ["a~", "b~", "c"]);
  const last = hidePreset(tools, "a");
  assert.equal(canLeave(last, "c"), false);
  assert.equal(hidePreset(last, "c"), last, "the last one shown stays");
  assert.equal(removePreset(last, "c"), last);
  assert.deepEqual(ids(removePreset(last, "b")), ["a~", "c"], "a hidden one may be removed");
  assert.deepEqual(ids(showPreset(tools, "b")), ["a", "b", "c"]);
  assert.equal("hidden" in showPreset(tools, "b")[1], false);
});

test("a move counts the strip's visible slots, the hidden ones keeping their places", () => {
  const tools = [pen("a"), pen("h", { hidden: true }), pen("b"), pen("c")];
  assert.deepEqual(ids(movePreset(tools, "c", 0)), ["c", "a", "h~", "b"]);
  assert.deepEqual(ids(stepPreset(tools, "a", 1)), ["h~", "b", "a", "c"]);
  assert.deepEqual(ids(stepPreset(tools, "b", -1)), ["b", "a", "h~", "c"]);
  assert.equal(stepPreset(tools, "a", -1), tools, "the first goes nowhere left");
  assert.equal(stepPreset(tools, "c", 1), tools, "the last goes nowhere right");
  assert.equal(movePreset(tools, "h", 0), tools, "a hidden one has no slot");
});

test("a reset takes its kind's defaults, a hidden one staying hidden; the neighbour takes over as one leaves", () => {
  const hl = DEFAULT_TOOLS.find((x) => x.kind === "highlighter");
  const tools = [pen("a", { brush: "pencil", dash: "dotted" }), { id: "h", kind: "highlighter", color: "#00ff00", size: 20, hidden: true }, pen("b")];
  const pens = DEFAULT_TOOLS.find((x) => x.kind === "pen");
  assert.deepEqual(resetPreset(tools, "a")[0], { id: "a", kind: "pen", color: pens.color, size: pens.size });
  assert.deepEqual(resetPreset(tools, "h")[1], { id: "h", kind: "highlighter", color: hl.color, size: hl.size, hidden: true });
  assert.deepEqual([neighbourOf(tools, "a"), neighbourOf(tools, "b"), neighbourOf([pen("a")], "a")], ["b", "a", null]);
});
