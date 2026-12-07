// The field a table's cell is edited in (MdTableWrap, MdTools.jsx): the
// note's own editor, BlockCmEditor, laid over the cell with a note's
// formatting (its `formatting`), so a cell edits as the text around the
// table does — its marks, math, chips and links drawn as they are typed,
// the selection toolbar over selected text, Ctrl+B and the other
// formatting keys. What a cell cannot hold it leaves to the table: GFM
// keeps a cell on one line, so every Enter, Tab, Escape and ↑ / ↓ is the
// table's (`onKey`), and the block commands (move, indent, a new block) are
// not here. Its keys stay in it, as a text field's do, and it keeps its own
// undo: what is typed reaches the note when the cell commits (MdTableWrap),
// so the page's block history has none of it to undo yet.
//
// `rect`: where it goes over the table (MdTableWrap's measureCell); `text`:
// the cell's source as it opens. The caret goes to `at`, the point a click
// opened it at; with `select` (a key moved here) the whole text is
// selected, as a spreadsheet's cell opens, so typing replaces it and ← / →
// step on at once; with neither (a rewrite remounted the table under the
// typing) it goes to the end. `onText(text)` follows every change,
// `onKey(e, editor)` has the table's keys, `onClose()` is a blur.
import React, { useContext, useRef } from "react";
import { BlockCmEditor } from "./BlockCmEditor";
import { MentionContext } from "./MentionMenu";
import { composing } from "../shared/lib/hotkeys.js";
import { uploadFilesAsLines } from "../transfers/FileChip";

const stop = (e) => e.stopPropagation();

export default function TableCellField({ rect, text, at, select, refLabels, onText, onKey, onClose }) {
  const ref = useRef(null);
  const mentions = useContext(MentionContext);

  // A picture (or any file) pasted in is uploaded and goes in at the caret
  // as its markdown, as a paste in the note's editor brings one; the field
  // moved on or closed by then, it is left out.
  const pasteFiles = async (e) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (!files.length) return;
    e.preventDefault();
    const view = ref.current?.view;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const md = (await uploadFilesAsLines(files)).join(" ");
    if (!md || ref.current?.view !== view) return;
    view.dispatch({ changes: { from, to, insert: md }, selection: { anchor: from + md.length }, userEvent: "input.paste" });
  };

  return (
    <div className="mdTableCellInput" onMouseDown={stop} onClick={stop}
      style={{ left: rect.left, top: rect.top, minWidth: rect.width, maxWidth: Math.max(rect.width, rect.room), "--cell-height": `${rect.height}px` }}>
      <BlockCmEditor
        ref={ref}
        autoFocus
        ownHistory
        pinScroll
        formatting
        className="blockEditorCm"
        clickPos={at}
        selectAll={select}
        value={text}
        refLabels={refLabels}
        mentions={mentions}
        onChange={(e) => onText(e.target.value)}
        onPaste={pasteFiles}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (!composing(e)) onKey(e, ref.current);
        }}
        onBlur={onClose}
      />
    </div>
  );
}
