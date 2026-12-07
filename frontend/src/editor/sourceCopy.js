// The note source Gamma last put on the clipboard: a copy or cut in a
// BlockCmEditor, an object or notes copied whole. Its \[ … \] and \( … \)
// are what the note says (an escaped bracket an older note holds, a formula
// kept as copied), so a paste of exactly that text is left as it is
// (pasteMath.js). It is this tab's memory: a copy made in another tab
// converts like any other text, unless its clipboard data says it is
// Gamma's (editor/blockClipboard.js).
let last = null;
// The notes it was, when it was notes copied whole: their clipboard JSON
// (blockClipboard.js encodeBlocks), which a paste falls back on when the
// clipboard has the text without the JSON (a plain-text paste's Blocks
// row, an engine that drops the custom type).
let lastBlocks = "";
// The marks of the code it came out of (fences.codeMarksAt), which its lines hold.
let lastMarks = null;

export function sourceCopied(text, { blocks = "", marks = null } = {}) {
  last = (text || "").replace(/\r\n?/g, "\n");
  lastBlocks = blocks;
  lastMarks = marks;
}

export const isSourceCopy = (text) => last !== null && text === last;

export const copiedBlocks = (text) => (isSourceCopy(text) ? lastBlocks : "");

export const copyMarks = (text) => (isSourceCopy(text) ? lastMarks : null);

// The text CodeMirror's copy puts on the clipboard (its copiedRange): the
// selected ranges, or with nothing selected the lines the carets are on.
export function copiedText(state) {
  const picked = state.selection.ranges.filter((r) => !r.empty).map((r) => state.sliceDoc(r.from, r.to));
  if (picked.length) return picked.join(state.lineBreak);
  const lines = [];
  let upto = -1;
  for (const { from } of state.selection.ranges) {
    const line = state.doc.lineAt(from);
    if (line.number > upto) lines.push(line.text);
    upto = line.number;
  }
  return lines.join(state.lineBreak);
}
