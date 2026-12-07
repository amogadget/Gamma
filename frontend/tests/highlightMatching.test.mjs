// Reading & editing › Opening & replacing PDFs › Highlight matching
// (settings/highlightMatching.js): one slider over how alike a changed
// passage must read to move, the shortest rough match following it on one
// line; the defaults lie on it, and so do the old presets.
import test from "node:test";
import assert from "node:assert/strict";
import { MATCH_STOPS, exactFor, onLine } from "../src/settings/highlightMatching.js";
import { PREFS, readProfile } from "../src/app/prefDefs.js";

test("the defaults lie on the slider's line, so a new account's slider stands on them", () => {
  assert.ok(onLine(PREFS.relocateMinMatch.default, PREFS.relocateExactChars.default));
});

test("the stops run 50 to 100 by 5, each a pair the profile keeps as it is", () => {
  assert.deepEqual(MATCH_STOPS, [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100]);
  for (const min of MATCH_STOPS) {
    const pair = { relocateMinMatch: min, relocateExactChars: exactFor(min) };
    assert.deepEqual(readProfile(pair), pair, String(min));
  }
});

test("the shortest rough match grows with the threshold, where the old presets stood", () => {
  assert.deepEqual([50, 65, 80, 100].map(exactFor), [0, 6, 12, 20], "any length, Loosely, Balanced, Strictly");
  const exacts = MATCH_STOPS.map(exactFor);
  assert.deepEqual(exacts, [...exacts].sort((a, b) => a - b));
});

test("a pair off the line is told apart, one number off included", () => {
  assert.equal(onLine(80, 13), false);
  assert.equal(onLine(82, exactFor(82)), false, "no stop between 80 and 85");
  assert.equal(onLine(100, 12), false);
  assert.equal(onLine(100, 20), true);
});
