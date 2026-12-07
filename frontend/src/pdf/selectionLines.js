// A text selection's rects as one rect per line: what a highlight made from
// it stores and draws (PdfViewer layerSelection). The range's client rects
// come per span, and twice for a span it takes whole (the span's box and its
// text's), and a line's type is not all one size: a superscript or a
// subscript (f with "Dirac" over "nJ", n²) is a span of its own, smaller,
// above or below the line's text, and a tall bracket may reach over two
// lines. Each stored rect is drawn as its own multiplied wash, so the lines
// must not overlap one another and must leave no rect inside them: where
// two overlap, the colour shows twice.

import { COLUMN_GAP } from "./noteAnchor.js";

// Text within this ratio of a line's type is that type, whose height the
// line takes: smaller type (a superscript or a subscript, some two thirds
// of it) or a taller glyph widens the line, never heightens it.
const BODY = 0.8;

const height = (r) => r.bottom - r.top;
const overlapY = (a, b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
const sized = (h, r) => height(r) >= h * BODY && height(r) <= h / BODY;

// The height most of the selection's width is set in: its running text,
// not the smaller or taller type among it.
function typeHeight(rects) {
  const byHeight = [...rects].sort((a, b) => height(a) - height(b));
  const half = byHeight.reduce((s, r) => s + r.right - r.left, 0) / 2;
  let run = 0;
  for (const r of byHeight) if ((run += r.right - r.left) >= half) return height(r);
  return height(byHeight.at(-1));
}

// `rects`: viewport rects ({top, left, right, bottom}) of the selected text.
// Returns {top, left, right, bottom} per line, top to bottom and left to
// right: the rects that share a line, unless a column's gutter (a gap wider
// than COLUMN_GAP of the line's height) lies between them, in which case
// each column's part is a line of its own.
export function selectionLines(rects) {
  if (!rects.length) return [];
  // The rows. The selection's own type places first and starts a row where
  // it overlaps none by half its height; taller type then joins a row by
  // half the row's height (a heading starts its own), and smaller type the
  // row it overlaps most (a subscript hangs below its line, half out of it).
  // A row is as high as the type that started it.
  const type = typeHeight(rects);
  const rank = (r) => (sized(type, r) ? 0 : height(r) > type ? 1 : 2);
  const rows = [];
  for (const r of [...rects].sort((a, b) => rank(a) - rank(b) || height(b) - height(a))) {
    const small = rank(r) === 2;
    let row = null, most = 0;
    for (const w of rows) {
      const o = overlapY(w, r);
      if (o > most && (small || o >= Math.min(height(r), height(w)) / 2)) { row = w; most = o; }
    }
    if (!row) rows.push({ top: r.top, bottom: r.bottom, type: height(r), parts: [r] });
    else {
      row.parts.push(r);
      if (sized(row.type, r)) { row.top = Math.min(row.top, r.top); row.bottom = Math.max(row.bottom, r.bottom); }
    }
  }
  // Each row split at its gutters, each part as high as the row's type in it.
  const lines = [];
  for (const row of rows) {
    const gap = height(row) * COLUMN_GAP;
    const close = (run) => {
      const own = run.filter((r) => sized(row.type, r));
      const body = own.length ? own : run;
      lines.push({
        top: Math.min(...body.map((r) => r.top)), bottom: Math.max(...body.map((r) => r.bottom)),
        left: Math.min(...run.map((r) => r.left)), right: Math.max(...run.map((r) => r.right)),
      });
    };
    let run = [], right = -Infinity;
    for (const r of [...row.parts].sort((a, b) => a.left - b.left)) {
      if (run.length && r.left > right + gap) { close(run); run = []; right = -Infinity; }
      run.push(r);
      right = Math.max(right, r.right);
    }
    close(run);
  }
  lines.sort((a, b) => a.top - b.top || a.left - b.left);
  // Lines set closer than their type is high still overlap where one lies
  // over the other: they meet halfway instead.
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j];
      if (b.top >= a.bottom || b.bottom <= a.bottom) continue;
      if (Math.min(a.right, b.right) <= Math.max(a.left, b.left)) continue;
      a.bottom = b.top = (a.bottom + b.top) / 2;
    }
  }
  return lines;
}
