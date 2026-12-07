// Help topic "Notes" (docs/dev/help.md "Topics"): Markdown that renders as
// you write, moving and nesting notes by their ⋮⋮ handle, and tables edited
// in place. Show me rings a note's handles (mouse only: on a touch screen
// the handle neither drags nor has a + beside every note).
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "notes",
  group: "notes",
  ...TITLES["notes"],
  keywords: T("Markdown, outline, nest, indent, drag, reorder, move, heading, to-do, checkbox, callout, list, table, row, column, slash, LaTeX"),
  parts: [
    { clip: "notes-markdown", title: T("Write in Markdown"),
      steps: [
        { beat: 0, text: T("Click under your notes and type Markdown, such as `##`") },
        { beat: 1, text: T("Go on to the next note, and the one you left renders") },
        { beat: 3, text: T("Type `- [ ]` and a space, and it turns into a box") },
        { beat: 4, text: T("Tick the box right in the notes") },
      ] },
    { clip: "notes-move", title: T("Move and nest notes"),
      steps: [
        { beat: 0, text: T("Point at a note, then drag its **⋮⋮** handle") },
        { beat: 1, text: T("The line shows where the note will land") },
        { beat: 2, text: T("Drag further right to nest it under the note above") },
        { beat: 3, text: T("Let go. {key:Tab} nests the note you are typing in, too") },
      ] },
    { clip: "table-grow", title: T("Edit a table"),
      steps: [
        { beat: 0, text: T("Click **+** under a table to add a row") },
        { beat: 1, text: T("Click **+** on its right to add a column") },
        { beat: 2, text: T("Click a cell to type in it; {key:Tab} hops to the next") },
      ] },
  ],
  show: {
    requires: { onPage: true, editable: true, touch: false },
    missing: T("Open a page with a note on it, then press Show me again."),
    steps: [
      { anchor: "notes.handle", placement: "left", title: T("Drag ⋮⋮ to move a note"),
        body: T("Drop it further right to nest it."),
        scene: [{ drag: "notes.handle", to: { offset: [40, -24] } }] },
      { anchor: "notes.addBelow", placement: "left", title: T("**+** adds a note below"),
        body: T("{key:Alt}+click adds it above."),
        scene: [{ click: "notes.addBelow" }] },
    ],
  },
  tryIt: "welcome",
  settings: "reading-notes",
  guide: "notes",
  related: ["page-links", "highlights", "editing-modes"],
};
