// A text budget's slider (src/settings/charBudget.js): log-scaled over
// 100 … 1,000,000 characters, snapping to round numbers, read in pages.
import test from "node:test";
import assert from "node:assert/strict";
import { CHARS_MAX, CHARS_MIN, SLIDER_STEPS, charsOf, clampChars, fromSlider, pageCount, toSlider }
  from "../src/settings/charBudget.js";

test("the slider spans the budgets from end to end, and a budget past either end stays there", () => {
  assert.equal(toSlider(CHARS_MIN), 0);
  assert.equal(toSlider(CHARS_MAX), SLIDER_STEPS);
  assert.equal(toSlider(10), 0, "under the least");
  assert.equal(toSlider(5000000), SLIDER_STEPS, "over the most");
  assert.equal(fromSlider(0), CHARS_MIN);
  assert.equal(fromSlider(SLIDER_STEPS), CHARS_MAX);
  // log-scaled: each decade is a quarter of the track
  assert.equal(toSlider(1000), 250);
  assert.equal(toSlider(10000), 500);
  assert.equal(toSlider(100000), 750);
});

test("a place on the slider snaps to a round number for its size, and a round budget comes back to itself", () => {
  for (let s = 0; s <= SLIDER_STEPS; s += 7) {
    const chars = fromSlider(s);
    const step = chars < 10000 ? 100 : chars < 100000 ? 1000 : 10000;
    assert.equal(chars % step, 0, `${chars} at ${s} is a multiple of ${step}`);
  }
  for (const chars of [6000, 20000, 60000, 120000, 240000]) {
    assert.equal(fromSlider(toSlider(chars)), chars, `${chars} survives the slider`);
  }
});

test("the box's text becomes a budget in range, or nothing", () => {
  assert.equal(charsOf("42000"), 42000);
  assert.equal(charsOf("12"), CHARS_MIN, "clamped up");
  assert.equal(charsOf("9999999"), CHARS_MAX, "clamped down");
  assert.equal(charsOf(""), null);
  assert.equal(charsOf("pages"), null);
  assert.equal(clampChars(500), 500);
});

test("pages: about 1800 characters each, never fewer than one", () => {
  assert.equal(pageCount(60000), 33);
  assert.equal(pageCount(1800), 1);
  assert.equal(pageCount(100), 1);
  assert.equal(pageCount(0), 1);
});
