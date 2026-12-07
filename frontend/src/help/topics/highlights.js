// Help topic "Highlights" (docs/dev/help.md "Topics"): making a highlight
// and its note, finding the passage again from the note, and the text
// highlighters that mark a selection at once. Steps name beats of their
// clips (data-beats in help/clips/); Show me rings a highlight, its note and
// the strip's highlighters on the open PDF.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "highlights",
  group: "read",
  ...TITLES["highlights"],
  keywords: T("highlight, highlighter, mark, marker, colour, color, yellow, underline, wavy, strikethrough, annotate, annotation, select text, passage, quote, jump, find, keys, dashed, review, new version, replace"),
  needs: [{ text: T("A paper with its PDF open"), fact: "hasPdf" }],
  parts: [
    { clip: "highlight-note", title: T("Highlight a passage"),
      steps: [
        { beat: 0, text: T("Drag across a sentence in the PDF to select it") },
        { beat: 1, text: T("Move the mouse on: a bar of colours opens") },
        { beat: 2, text: T("Pick a colour, and the passage is highlighted") },
        { beat: 3, text: T("Its note lands in **Notes**, linked to the passage") },
      ] },
    { clip: "highlight-jump", title: T("Find it again"),
      steps: [
        { beat: 0, text: T("In **Notes**, click the coloured dot beside a highlight") },
        { beat: 1, text: T("The PDF scrolls to its passage") },
        { beat: 2, text: T("The passage flashes, so you can spot it") },
      ] },
    { clip: "highlighters", title: T("Highlight as you select"),
      steps: [
        { beat: 0, text: T("Turn on a highlighter on the viewer's strip") },
        { beat: 1, text: T("Select text: it is marked in that colour as you let go") },
        { beat: 2, text: T("Click another highlighter to switch to it") },
        { beat: 3, text: T("Select the next passage: it takes the new colour") },
      ] },
  ],
  show: {
    requires: { hasPdf: true },
    missing: T("Open a paper's PDF, then press Show me again."),
    steps: [
      { anchor: "pdf.highlight", placement: "bottom", optional: true,
        title: T("Click a highlight to find its note"),
        body: T("Right-click it to recolour, restyle, link or delete it."),
        bodyTouch: T("Long-press it to recolour, restyle, link or delete it."),
        scene: [{ point: "pdf.highlight", at: [0.3, 0.5] }] },
      { anchor: "notes.highlight", placement: "left", optional: true,
        title: T("Its dot in Notes takes you back to the passage"),
        scene: [{ point: "notes.highlight", at: [0, 0.2] }] },
      { anchor: "viewer.highlighter", placement: "right", requires: { editable: true },
        title: T("Your text highlighters"),
        body: T("Turn one on, and what you select is marked at once. Keys 1 to 9 switch between them once you have left the new note."),
        scene: [{ point: "viewer.highlighter" }] },
    ],
  },
  settings: "highlighters",
  guide: "highlight-and-annotate",
  related: ["notes", "comments", "handwriting", "reading"],
};
