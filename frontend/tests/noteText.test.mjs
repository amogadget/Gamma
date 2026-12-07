// Text selected across notes (editor/noteText.js): the selection cut into
// each note's part of it, never the rows' buttons between them, and the
// source range each part stands for (editor/clickToSource.js), an end the
// selection runs past being the source's own end. jsdom draws the rows as
// BlockTree does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const { window } = new JSDOM("<body></body>");
globalThis.document = window.document;
globalThis.NodeFilter = window.NodeFilter;
const { noteTextParts } = await import("../src/editor/noteText.js");
const { renderedPointAt, sourceRangeOfSelection } = await import("../src/editor/clickToSource.js");

// A notes list of rows, each `[id, html]` its rendered view's markup, with a
// fold button before its body as the rows have.
function list(rows) {
  const el = document.createElement("div");
  el.className = "blockList";
  el.innerHTML = rows.map(([id, html]) => `<div class="sortableBlockWrap"><div class="blockRowWrap" data-block-id="${id}">`
    + `<div class="blockRow"><button class="collapseBtn">▸</button><div class="blockBody"><div class="blockRendered">${html}</div></div></div>`
    + "</div></div>").join("");
  document.body.replaceChildren(el);
  return el;
}
const textOf = (el, id) => el.querySelector(`[data-block-id="${id}"] .blockRendered p`).firstChild;
// A selection from `a` to `b`, each [text node, offset].
function selection([an, ao], [bn, bo]) {
  const range = document.createRange();
  range.setStart(an, ao);
  range.setEnd(bn, bo);
  return { rangeCount: 1, isCollapsed: range.collapsed, getRangeAt: () => range };
}
const brief = (parts) => parts.map((p) => [p.id, p.range.toString(), p.fromStart, p.toEnd]);

test("a selection across notes is each note's part of it, the rows' buttons left out", () => {
  const el = list([["a", "<p>alpha one</p>"], ["b", "<p>bravo</p>"], ["c", "<p>charlie two</p>"]]);
  const parts = noteTextParts(selection([textOf(el, "a"), 6], [textOf(el, "c"), 7]));
  assert.deepEqual(brief(parts), [["a", "one", false, true], ["b", "bravo", true, true], ["c", "charlie", true, false]]);
});

test("a selection inside one note is that note's part, and one that only touches a note leaves it out", () => {
  const el = list([["a", "<p>alpha one</p>"], ["b", "<p>bravo</p>"]]);
  assert.deepEqual(brief(noteTextParts(selection([textOf(el, "a"), 2], [textOf(el, "a"), 5]))), [["a", "pha", false, false]]);
  // Ending where the next note's text starts selects nothing of it.
  const rendered = el.querySelector('[data-block-id="b"] .blockRendered');
  assert.deepEqual(brief(noteTextParts(selection([textOf(el, "a"), 6], [rendered, 0]))), [["a", "one", false, true]]);
  assert.deepEqual(noteTextParts(selection([textOf(el, "a"), 2], [textOf(el, "a"), 2])), []);
});

test("each part stands for its source range: the ends it runs past are the source's own, markup and all", () => {
  const el = list([["a", "<p>some <strong>bold</strong> words</p>"], ["b", "<h2>Middle</h2>"], ["c", "<p>last <em>one</em> here</p>"]]);
  const sources = { a: "some **bold** words", b: "## Middle", c: "last *one* here" };
  const em = el.querySelector('[data-block-id="c"] em').firstChild;
  const parts = noteTextParts(selection([el.querySelector('[data-block-id="a"] strong').firstChild, 2], [em, 1]));
  const ranges = parts.map((p) => {
    const at = sourceRangeOfSelection(p.rendered, sources[p.id], p.range, [], p);
    return sources[p.id].slice(at.from, at.to);
  });
  assert.deepEqual(ranges, ["ld** words", "## Middle", "last *o"]);
});

test("a source offset is placed on the rendered text it shows as", () => {
  const el = list([["a", "<p>some <strong>bold words</strong> here</p>"]]);
  const rendered = el.querySelector(".blockRendered");
  const src = "some **bold words** here";
  const point = renderedPointAt(rendered, src, src.indexOf("ld words"));
  assert.equal(point.node.data, "bold words");
  assert.equal(point.offset, 2);
});
