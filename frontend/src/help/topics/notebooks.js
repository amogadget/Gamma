// Help topic "Notebooks" (docs/dev/help.md "Topics"): sheets of paper in a
// page, the notebook view, and text boxes typed on a page or a sheet
// (docs/dev/notebooks.md, docs/dev/text_boxes.md).
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "notebooks",
  group: "read",
  ...TITLES["notebooks"],
  keywords: T("notebook, sheet, paper, page to write on, handwritten note, /note, pen, stylus, Notability, GoodNotes, ruled, grid, dots, text box, type on a PDF, add text"),
  parts: [
    { clip: "sheet-grow", title: T("A sheet among your notes"),
      steps: [
        { beat: 0, text: T("Type **/note** in an empty note") },
        { beat: 1, text: T("Pick **Handwritten note**: a sheet of paper takes its place") },
        { beat: 2, text: T("Press the sheet's pen: the pen tools open, and you write on it") },
        { beat: 3, text: T("Write near its bottom, and the next sheet is added") },
      ] },
    { clip: "page-notebook", title: T("The notebook view"),
      steps: [
        { beat: 0, text: T("Press **Notebook** at the top of the page") },
        { beat: 1, text: T("The sheets fill the viewer, one under the other") },
        { beat: 2, text: T("Notes lists each sheet as a row") },
        { beat: 3, text: T("**Notes view**, the last of the tools, is the way back to your notes") },
      ] },
    { clip: "text-box", title: T("Type on the page"),
      steps: [
        { beat: 0, text: T("Pick **Text** in the pen tools") },
        { beat: 1, text: T("Drag across the page as wide as the box should be, and type") },
        { beat: 2, text: T("The box is a note too, with a **T** marker") },
      ] },
  ],
  show: {
    missing: T("Open the library or a page, then press Show me again."),
    steps: [
      { anchor: "add.newNotebook", title: T("New notebook starts a page of paper"),
        body: T("It opens in the notebook view, with its title ready to type."),
        scene: [{ point: "add.newNotebook" }] },
      { anchor: "sheet.notebookView", optional: true, title: T("This sheet, full size"),
        body: T("Opens the page's sheets in the notebook view, at this one."),
        scene: [{ point: "sheet.notebookView" }] },
    ],
  },
  tryIt: "sketchbook",
  guide: "notebooks",
  related: ["handwriting", "notes", "recording"],
};
