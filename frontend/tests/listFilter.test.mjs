// Narrowing the Settings lists by what is typed (settings/listFilter.js)
// and the keys that move a roving selection (shared/ui/listKeys.js
// stepIndex): the words a query needs, the marks they leave, a selector's
// groups, a log's levels.
import test from "node:test";
import assert from "node:assert/strict";
import { atLevel, filterLog, filterOptions, groupOptions, logCounts, markParts, matchesWords, queryWords } from "../src/settings/listFilter.js";
import { stepIndex } from "../src/shared/ui/listKeys.js";

test("every typed word must be found, in any of the texts, whatever its case and accents", () => {
  assert.deepEqual(queryWords("  Lab  NOTES "), ["lab", "notes"]);
  assert.equal(matchesWords(queryWords("lab notes"), "Lab", "notes of the week"), true);
  assert.equal(matchesWords(queryWords("lab papers"), "Lab", "notes"), false);
  assert.equal(matchesWords(queryWords("resume"), "Résumé drafts"), true);
  assert.equal(matchesWords([], "anything"), true, "nothing typed matches everything");
});

test("the marks cover what was found, merged where finds overlap, and join back to the text", () => {
  const parts = markParts("Nightly backup of the lab", queryWords("back lab"));
  assert.deepEqual(parts.filter((p) => p.mark).map((p) => p.text), ["back", "lab"]);
  assert.equal(parts.map((p) => p.text).join(""), "Nightly backup of the lab");
  assert.deepEqual(markParts("aaaa", queryWords("aa aaa")).map((p) => [p.text, p.mark]), [["aaaa", true]]);
  assert.deepEqual(markParts("plain", []), [{ text: "plain", mark: false, at: 0 }]);
  assert.deepEqual(new Set(parts.map((p) => p.at)).size, parts.length, "each piece has its own key");
});

test("a selector's options narrow on their name, detail, group and keywords", () => {
  const options = [
    { value: 1, label: "Lab", group: "Your workspaces", detail: "31 · Nov 26" },
    { value: 2, label: "Reading club", group: "Shared with you", keywords: ["books"] },
    { value: 3, label: "Thesis", group: "Your workspaces" },
  ];
  assert.deepEqual(filterOptions(options, "books").map((o) => o.value), [2]);
  assert.deepEqual(filterOptions(options, "nov").map((o) => o.value), [1]);
  assert.deepEqual(filterOptions(options, "shared").map((o) => o.value), [2]);
  assert.deepEqual(filterOptions(options, "").map((o) => o.value), [1, 2, 3]);
});

test("groups come in the order asked, then as they first come; options with no group head the list", () => {
  const options = [{ value: "a", group: "Shared" }, { value: "b", group: "Mine" }, { value: "c" }, { value: "d", group: "Shared" }];
  const groups = groupOptions(options, ["Mine", "Cloud"]);
  assert.deepEqual(groups.map((g) => [g.key, g.options.map((o) => o.value)]), [["", ["c"]], ["Mine", ["b"]], ["Shared", ["a", "d"]]],
    "an asked group with no option is left out");
});

test("a log's levels: warnings and errors together, errors alone; counts and text narrow the lines", () => {
  const lines = [
    { key: 1, text: "started", tone: "" }, { key: 2, text: "slow disk", tone: "warn" },
    { key: 3, text: "disk failed", tone: "error" }, { key: 4, text: "ok again", tone: "" },
  ];
  assert.deepEqual(logCounts(lines), { all: 4, warn: 2, error: 1 });
  assert.equal(atLevel(lines[1], "error"), false);
  assert.deepEqual(filterLog(lines, { level: "warn" }).map((l) => l.key), [2, 3]);
  assert.deepEqual(filterLog(lines, { level: "error" }).map((l) => l.key), [3]);
  assert.deepEqual(filterLog(lines, { query: "disk" }).map((l) => l.key), [2, 3]);
  assert.deepEqual(filterLog(lines, { level: "error", query: "slow" }), []);
});

test("the keys move a roving selection: by one, to the ends, by a page, round only when asked", () => {
  assert.equal(stepIndex("ArrowDown", 2, 5), 3);
  assert.equal(stepIndex("ArrowDown", 4, 5), 4, "the last stays the last");
  assert.equal(stepIndex("ArrowDown", 4, 5, { wrap: true }), 0);
  assert.equal(stepIndex("ArrowUp", 0, 5, { wrap: true }), 4);
  assert.equal(stepIndex("ArrowUp", -1, 5), 4, "from nowhere, up is the last");
  assert.equal(stepIndex("ArrowDown", -1, 5), 0);
  assert.equal(stepIndex("Home", 3, 5), 0);
  assert.equal(stepIndex("End", 0, 5), 4);
  assert.equal(stepIndex("PageDown", 1, 30, { page: 10 }), 11);
  assert.equal(stepIndex("PageUp", 4, 30, { page: 10 }), 0);
  assert.equal(stepIndex("ArrowRight", 1, 3, { axis: "x" }), 2);
  assert.equal(stepIndex("ArrowDown", 1, 3, { axis: "x" }), null, "a row of chips leaves ↑↓ alone");
  assert.equal(stepIndex("PageDown", 1, 3, { axis: "x" }), null);
  assert.equal(stepIndex("a", 1, 3), null);
  assert.equal(stepIndex("ArrowDown", 0, 0), null);
});
