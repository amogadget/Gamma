// What a suggestion did to a drawing (src/ink/inkReview.js): the strokes
// it added, changed and erased, a stroke the eraser cut drawn as what was
// kept of it, and the strokes an edit did not touch compared once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeStroke, eraseAlong } from "../src/ink/ink.js";
import { strokeDiff } from "../src/ink/inkReview.js";

const line = (id, y, n = 50) => encodeStroke({ id, samples: Array.from({ length: n }, (_, k) => ({ x: 10 + k * 2, y, p: 0.5 })) });
// The file as fetched on its own (after a reload, on another screen): the
// same strokes, other objects.
const copied = (ink) => JSON.parse(JSON.stringify(ink));

test("a stroke rubbed out in part is what is left of it, not new ink; the stroke before counts as erased", () => {
  const before = { strokes: [line("word", 50), line("other", 90)] };
  const { ink: now } = eraseAlong(before, [{ x: 100, y: 50 }, { x: 108, y: 50 }], 4); // the word's tail
  assert.ok(now.strokes.some((s) => s.from === "word"), "the eraser kept the rest of the word as a piece of it");
  const diff = strokeDiff(copied(before), now);
  assert.deepEqual([diff.added.map((s) => s.id), diff.erased.map((s) => s.id)], [[], ["word"]]);
  // a new stroke is added, a changed one too
  const more = { strokes: [...now.strokes.map((s) => (s.id === "other" ? { ...s, color: "#ff0000" } : s)), line("new", 130)] };
  assert.deepEqual(strokeDiff(before, more).added.map((s) => s.id).sort(), ["new", "other"]);
  assert.equal(strokeDiff(before, copied(before)), null, "nothing changed");
});

test("the strokes an edit did not touch are compared once, however many drafts follow", () => {
  const before = { strokes: Array.from({ length: 20 }, (_, i) => line(`s${i}`, 10 + i * 5)) };
  // drawn from its own copy of the file: equal strokes, other objects, whose samples a compare reads
  let reads = 0;
  const drawn = copied(before).strokes.map((s) => {
    const { pts, ...rest } = s;
    return Object.defineProperty(rest, "pts", { enumerable: true, get: () => { reads += 1; return pts; } });
  });
  strokeDiff(before, { strokes: drawn });
  const first = reads;
  assert.ok(first >= drawn.length, "the first diff compares each");
  // the next drafts (an eraser's flushes) keep the untouched strokes as they are
  for (let i = 0; i < 3; i++) strokeDiff(before, { strokes: [...drawn, line(`n${i}`, 200)] });
  assert.equal(reads, first, "no stroke compared again");
});
