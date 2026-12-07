// Help topic "Handwriting" (docs/dev/help.md "Topics"): the pen, the eraser
// and the lasso, and the Shapes tool, each a part with its clip. The steps'
// beats are the clips' data-beats: ink-pen (the pen, the underline, the
// note, landed, the word), ink-lasso (the eraser, the erase, the lasso, the loop,
// the drag), ink-shape (More, Shapes, Rectangle, the drag).
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "handwriting",
  group: "read",
  ...TITLES["handwriting"],
  keywords: T("pen, stylus, Apple Pencil, ink, draw, write, sketch, scribble, markup, annotate, eraser, lasso, select, move, shapes, rectangle, arrow, ruler"),
  needs: [{ text: T("A page you can edit"), fact: "editable" }],
  parts: [
    { clip: "ink-pen", title: T("Write on the page"),
      steps: [
        { beat: 0, text: T("Press the **pen** in the viewer's tool column") },
        { beat: 1, text: T("Write on the page: the strip above holds pens and highlighters") },
        { beat: 2, text: T("The first stroke starts a handwriting note in **Notes** at once") },
        { beat: 3, text: T("Later strokes on that page join the same note") },
      ] },
    { clip: "ink-lasso", title: T("Erase and move"),
      steps: [
        { beat: 0, text: T("Pick the **Eraser**, then touch a stroke to take it away") },
        { beat: 3, text: T("Pick the **Lasso** and draw a loop round some strokes") },
        { beat: 4, text: T("Drag the box to move them; its menu recolours or deletes") },
      ] },
    { clip: "ink-shape", title: T("Draw clean shapes"),
      steps: [
        { beat: 0, text: T("Open **More** (⋯) on the strip, then **Shapes**") },
        { beat: 2, text: T("Pick a line, an arrow, a rectangle or an ellipse") },
        { beat: 3, text: T("Drag on the page from one corner to the other") },
      ] },
  ],
  show: {
    requires: { hasPdf: true, editable: true },
    missing: T("Open a PDF you can edit, then press Show me again."),
    steps: [
      { anchor: "pdf.inkButton", placement: "right", title: T("The pen opens the handwriting tools"),
        scene: [{ point: "pdf.inkButton" }] },
      { anchor: "ink.toolbar", placement: "bottom", title: T("Pens, the eraser and the lasso are on this strip") },
      { anchor: "ink.more", placement: "bottom", title: T("**More** holds Shapes and the ruler"),
        scene: [{ point: "ink.more" }] },
    ],
  },
  settings: "pens",
  tryIt: "sketchbook",
  guide: "draw-and-type-on-the-page",
  related: ["recording", "notebooks", "highlights"],
};
