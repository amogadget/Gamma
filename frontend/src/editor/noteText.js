// Text selected across notes (docs/dev/ui-design.md "Selecting notes"): one
// selection of the page's, from a character in one note's rendered view to
// one in another's, which a drag that leaves the note it started in makes
// (useBlockSelection.js). It runs in document order through the rows
// between, their buttons and handles too; what it holds is each note's part
// of it, the range cut to that note's rendered view, which a copy, the
// chat's chips and Esc read.
import { caretAt } from "../shared/lib/caret.js";
import { NOT_OWN_TEXT } from "./clickToSource.js";

const ROW = ".blockRowWrap[data-block-id]";

// A note row's rendered view, null while its editor is open: the row's own,
// not one drawn inside it (a table in its editor, an embedded note).
export const ownRendered = (row) => row?.querySelector(":scope > .blockRow > .blockBody > .blockRendered") || null;

const elementOf = (node) => (node?.nodeType === 3 ? node.parentElement : node);

// The selection's part in each note it touches, in document order:
// [{id, rendered, range, fromStart, toEnd}], `range` the selection cut to
// the note's rendered view, `fromStart` / `toEnd` whether the selection runs
// past that end of the view. [] for a collapsed selection or one that holds
// no note's text.
export function noteTextParts(sel = window.getSelection()) {
  if (!sel?.rangeCount || sel.isCollapsed) return [];
  const range = sel.getRangeAt(0);
  const common = elementOf(range.commonAncestorContainer);
  const inRow = common?.closest(ROW);
  const rows = inRow ? [inRow] : [...(common?.querySelectorAll(ROW) || [])];
  const parts = [];
  for (const row of rows) {
    const rendered = ownRendered(row);
    if (!rendered || !range.intersectsNode(rendered)) continue;
    const part = range.cloneRange();
    part.selectNodeContents(rendered);
    const fromStart = range.compareBoundaryPoints(range.START_TO_START, part) <= 0;
    const toEnd = range.compareBoundaryPoints(range.END_TO_END, part) >= 0;
    if (!fromStart) part.setStart(range.startContainer, range.startOffset);
    if (!toEnd) part.setEnd(range.endContainer, range.endOffset);
    if (!part.collapsed) parts.push({ id: row.dataset.blockId, rendered, range: part, fromStart, toEnd });
  }
  return parts;
}

// Where a drag's pointer at (x, y) puts the selection's end in `row`'s note:
// on the text under it, brought in from the side when the pointer is beside
// the note; above the note its start, below it its end. Null for a row with
// no rendered view.
export function notePointAt(row, x, y) {
  const rendered = ownRendered(row);
  if (!rendered) return null;
  const r = rendered.getBoundingClientRect();
  const start = { node: rendered, offset: 0 };
  const end = { node: rendered, offset: rendered.childNodes.length };
  if (y < r.top) return start;
  if (y >= r.bottom) return end;
  const hit = caretAt(Math.max(r.left + 1, Math.min(x, r.right - 1)), y);
  const el = elementOf(hit?.node);
  if (el && rendered.contains(el) && !el.closest(NOT_OWN_TEXT)) return hit;
  return y < (r.top + r.bottom) / 2 ? start : end;
}
