import { test } from "node:test";
import assert from "node:assert/strict";
import { selectionLines } from "../src/pdf/selectionLines.js";

const r = (left, top, right, bottom) => ({ left, top, right, bottom });
const round = (lines) => lines.map((l) => r(...[l.left, l.top, l.right, l.bottom].map((v) => Math.round(v * 10) / 10)));

// No two lines overlap: each is drawn as a multiplied wash of its own.
function assertApart(lines) {
  for (const [i, a] of lines.entries()) {
    for (const b of lines.slice(i + 1)) {
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      assert.ok(x <= 0 || y <= 0, `lines overlap: ${JSON.stringify(a)} ${JSON.stringify(b)}`);
    }
  }
}

test("a selection over superscripts and subscripts is one band per line, as high as its text", () => {
  // Chromium's rects for "f^Dirac_nJ is the Dirac eigenvalue (∝1/n² in leading
  // order), whereas / the second term f^QED_nlJ (∝1/n³ in leading order) contains
  // the corrections / from bound-state QED, …, vacuum polarization" (Nature
  // s41586-026-10124-3, p. 1): a span's box and its text's for each span,
  // "Dirac", "nJ", "²", "QED", "nlJ", "³" each a smaller span of their own.
  const rects = [
    r(141, 994.9, 146.3, 1012.1), r(146.4, 996.8, 150.4, 1012.8), r(146.4, 994.9, 150.4, 1012.1),
    r(146.6, 1006.8, 156.4, 1017.8), r(146.6, 1004.9, 156.4, 1016.3), r(149.3, 992, 175.9, 1003),
    r(149.3, 990.1, 175.9, 1001.5), r(175.8, 992, 178.6, 1003), r(175.8, 990.1, 178.6, 1001.5),
    r(177.4, 996.2, 364.1, 1012), r(177.4, 994.3, 364.1, 1011.5), r(364.8, 996.2, 372.7, 1012),
    r(364.8, 994.3, 372.7, 1011.5), r(374, 994.4, 378.7, 1003.9), r(374, 992.5, 378.7, 1002),
    r(379.1, 994.4, 381.5, 1003.9), r(379.1, 992.5, 381.5, 1002), r(381.3, 996.2, 563.5, 1012),
    r(381.3, 994.3, 563.5, 1011.5), r(75.8, 1018.6, 190, 1034.4), r(75.8, 1016.7, 190, 1033.9),
    r(189.8, 1018.6, 193.8, 1034.4), r(189.8, 1016.7, 193.8, 1033.9), r(195.6, 1019.3, 200.9, 1035.3),
    r(195.6, 1017.4, 200.9, 1034.6), r(201, 1019.3, 205, 1035.3), r(201, 1017.4, 205, 1034.6),
    r(201.1, 1029.3, 214.2, 1040.3), r(201.1, 1027.4, 214.2, 1038.9), r(204.4, 1014.5, 226.6, 1025.5),
    r(204.4, 1012.6, 226.6, 1024), r(226.7, 1014.5, 229.4, 1025.5), r(226.7, 1012.6, 229.4, 1024),
    r(228.1, 1018.6, 255.6, 1034.4), r(228.1, 1016.7, 255.6, 1033.9), r(256.4, 1018.6, 264.3, 1034.4),
    r(256.4, 1016.7, 264.3, 1033.9), r(265.7, 1016.9, 270.4, 1026.4), r(265.7, 1015, 270.4, 1024.6),
    r(270.8, 1016.9, 273.2, 1026.4), r(270.8, 1015, 273.2, 1024.6), r(273, 1018.6, 563.6, 1034.4),
    r(273, 1016.7, 563.6, 1033.9), r(75.8, 1037.2, 559.6, 1054.4),
  ];
  assert.deepEqual(round(selectionLines(rects)), [
    r(141, 994.3, 563.5, 1012.8),
    r(75.8, 1016.7, 563.6, 1035.3),
    r(75.8, 1037.2, 559.6, 1054.4),
  ]);
});

test("the foot of one column and the top of the next are two lines, not the gutter", () => {
  const lines = selectionLines([r(100, 500, 300, 516), r(306, 500, 380, 516), r(400, 100, 600, 116)]);
  assert.deepEqual(lines, [r(400, 100, 600, 116), r(100, 500, 380, 516)]);
  // Two columns whose lines share a height stay apart at the gutter.
  assert.deepEqual(selectionLines([r(100, 500, 300, 516), r(330, 502, 520, 518)]),
    [r(100, 500, 300, 516), r(330, 502, 520, 518)]);
});

test("a bracket reaching over two lines widens its line and heightens neither", () => {
  const lines = selectionLines([
    r(100, 380, 200, 392), r(212, 380, 400, 392), r(202, 372, 210, 411), r(100, 400, 380, 412),
  ]);
  assert.deepEqual(lines, [r(100, 380, 400, 392), r(100, 400, 380, 412)]);
});

test("a heading touching its first line keeps its own height and meets it halfway", () => {
  const lines = selectionLines([r(100, 70, 300, 106), r(100, 104, 500, 120), r(100, 124, 480, 140)]);
  assert.deepEqual(lines, [r(100, 70, 300, 105), r(100, 105, 500, 120), r(100, 124, 480, 140)]);
});

test("lines set closer than their type is high meet halfway", () => {
  const lines = selectionLines([r(100, 100, 500, 120), r(100, 116, 500, 136), r(100, 132, 300, 152)]);
  assertApart(lines);
  assert.deepEqual(lines, [r(100, 100, 500, 118), r(100, 118, 500, 134), r(100, 134, 300, 152)]);
});

test("nothing selected is no lines", () => {
  assert.deepEqual(selectionLines([]), []);
});
