// Settings → Keyboard's lists (src/settings/shortcutViews.js): which rows a
// view, the filter and a pressed chord leave in each group, and the counts
// the views show.
import test from "node:test";
import assert from "node:assert/strict";
import { fixedShown, narrowed, shortcutGroups, shortcutRows, viewCounts } from "../src/settings/shortcutViews.js";

const COMMANDS = [
  { id: "a.search", label: "Search", group: "Navigation", keys: "Mod-f" },
  { id: "a.palette", label: "Command palette", group: "Navigation", keys: ["Mod-Shift-p", "F1"] },
  { id: "b.delete", label: "Delete line", group: "Notes", keys: "Mod-Shift-k" },
  { id: "b.rename", label: "Rename page", group: "Page", keys: "F2" },
  { id: "p.area", label: "Hold to box a region", group: "PDF", keys: "Mod", held: true },
];
const GROUPS = ["Navigation", "Page", "PDF", "Notes"];
const names = (groups) => groups.map((g) => `${g.group}:${g.rows.map((r) => r.cmd.id).join("+")}`).join(" ");

test("a row knows its keys, its defaults, whether the account changed it and who shares its keys", () => {
  const rows = shortcutRows(COMMANDS, { "b.rename": "Mod-Shift-k" });
  const rename = rows.find((r) => r.cmd.id === "b.rename");
  assert.deepEqual(rename.keys, ["Mod-Shift-k"]);
  assert.deepEqual(rename.defaults, ["F2"]);
  assert.equal(rename.modified, true);
  assert.deepEqual(rename.others.map((c) => c.id), ["b.delete"]);
  assert.deepEqual(rows.find((r) => r.cmd.id === "b.delete").others.map((c) => c.id), ["b.rename"], "both rows are flagged");
  assert.deepEqual(viewCounts(rows), { all: 5, changed: 1, clashes: 2 });
  // an unbound command (null) is changed and has no keys
  const unbound = shortcutRows(COMMANDS, { "a.search": null }).find((r) => r.cmd.id === "a.search");
  assert.deepEqual([unbound.keys, unbound.modified], [[], true]);
});

test("a view keeps the changed or the clashing rows, in the groups' order, with each group's total", () => {
  const rows = shortcutRows(COMMANDS, { "b.rename": "Mod-Shift-k" });
  assert.equal(names(shortcutGroups(rows, GROUPS)), "Navigation:a.search+a.palette Page:b.rename PDF:p.area Notes:b.delete");
  assert.equal(names(shortcutGroups(rows, GROUPS, { view: "changed" })), "Navigation: Page:b.rename PDF: Notes:");
  assert.equal(names(shortcutGroups(rows, GROUPS, { view: "clashes" })), "Navigation: Page:b.rename PDF: Notes:b.delete");
  assert.equal(shortcutGroups(rows, GROUPS, { view: "changed" })[0].total, 2, "a group's total is all its rows");
});

test("the filter's words are found in the label, the group or the keys as they read; a pressed chord finds who answers to it", () => {
  const rows = shortcutRows(COMMANDS, {});
  const by = (opts) => names(shortcutGroups(rows, GROUPS, opts).filter((g) => g.rows.length));
  assert.equal(by({ query: "line delete" }), "Notes:b.delete", "every word, in any order");
  assert.equal(by({ query: "navigation" }), "Navigation:a.search+a.palette", "by the group");
  assert.equal(by({ query: "ctrl+shift+k" }), "Notes:b.delete", "by the keys' words");
  assert.equal(by({ query: "f1" }), "Navigation:a.palette", "a second chord counts");
  assert.equal(by({ chord: "Shift-Mod-k" }), "Notes:b.delete", "a chord in any spelling");
  assert.equal(by({ chord: "Mod" }), "PDF:p.area", "a lone modifier finds the held key");
  assert.equal(by({ chord: "Mod-k" }), "");
  assert.equal(by({ chord: "Mod-Shift-k", query: "rename" }), "", "the chord and the words together");
});

test("the fixed keys show in All alone, found by what they do, their keys or their group's name", () => {
  const fixed = [[["Enter"], "New note", "newNote"], [["Mod-c", "Mod-x", "Mod-d"], "Copy, cut, duplicate", "selectCopy"]];
  assert.equal(fixedShown(fixed).length, 2);
  assert.equal(fixedShown(fixed, { view: "changed" }).length, 0);
  assert.deepEqual(fixedShown(fixed, { query: "duplicate" }).map((f) => f[2]), ["selectCopy"]);
  assert.deepEqual(fixedShown(fixed, { chord: "Enter" }).map((f) => f[2]), ["newNote"]);
  assert.equal(fixedShown(fixed, { query: "built", label: "Built-in keys" }).length, 2);
});

test("only a view other than All, words or a chord narrow the list", () => {
  assert.equal(narrowed({}), false);
  assert.equal(narrowed({ query: "   " }), false);
  assert.equal(narrowed({ query: "x" }), true);
  assert.equal(narrowed({ chord: "Mod-k" }), true);
  assert.equal(narrowed({ view: "clashes" }), true);
});
