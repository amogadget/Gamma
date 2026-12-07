// What a change of a drawing's strokes did (a suggestion, chat/noteReview.js:
// ink/InkLayer.jsx tints it over the drawing, markup/ReviewLayer.jsx frames
// it): the group as drawn now against the file it was drawn onto before, by
// stroke id. Pure: tests/inkReview.test.mjs.
import { sameStroke, strokeBounds, unionBox } from "./ink.js";

// A file's strokes by id, built once per file.
const byIds = new WeakMap();
function byId(ink) {
  if (!byIds.has(ink)) byIds.set(ink, new Map(ink.strokes.map((s) => [s.id, s])));
  return byIds.get(ink);
}
// Whether a stroke drawn now is the one of its id before, compared once
// per pair: a drawing edited here keeps every stroke an edit did not touch
// as the same object (ink.js eraseAlong, inkStore's adoptStrokes), so each
// draft after the first compares only the strokes it changed.
const compared = new WeakMap(); // stroke drawn now → {was, same}
function unchanged(was, stroke) {
  const known = compared.get(stroke);
  if (known?.was === was) return known.same;
  const same = sameStroke(was, stroke);
  compared.set(stroke, { was, same });
  return same;
}

// `now`'s strokes against `before`'s: {added: those new or changed, erased:
// those gone (`before`'s), box: around them all}; null when no stroke
// changed. A piece of a stroke the eraser cut (ink.js restroke: an id of
// its own, `from` its first stroke's) is what was kept of that stroke: it
// is drawn as it is, not as added, and the stroke it was cut from counts
// as erased, so drawn faded beneath it what was rubbed out shows.
export function strokeDiff(before, now) {
  const was = byId(before);
  const ids = new Set(now.strokes.map((s) => s.id));
  const erased = before.strokes.filter((s) => !ids.has(s.id));
  const cut = new Set(erased.map((s) => s.from ?? s.id));
  const added = now.strokes.filter((s) => (was.has(s.id) ? !unchanged(was.get(s.id), s) : !cut.has(s.from)));
  let box = null;
  for (const s of [...added, ...erased]) box = unionBox(box, strokeBounds(s));
  return box ? { added, erased, box } : null;
}
