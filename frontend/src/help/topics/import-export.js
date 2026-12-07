// Help topic "Import and export" (docs/dev/help.md "Topics"): the Export
// dialog (export), a Notability note brought in through Import
// (notability-export) and a page sent back to Notability (notability-sync).
// Each step's beat is an index into its clip's data-beats. Show me rings the
// View menu's Import… and Export… (the menu opens through the anchors'
// registry path).
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "import-export",
  group: "files",
  ...TITLES["import-export"],
  keywords: T("import, export, download, annotated PDF, Markdown, BibTeX, bibliography, Notion, Obsidian, Logseq, Notability, GoodNotes, Zotero RDF, .note, iPad, zip, Overleaf, backup"),
  parts: [
    { clip: "export", title: T("Export a page or a folder"),
      steps: [
        { beat: 0, text: T("Press **Export** by the page's title, or **Export…** in the View menu") },
        { beat: 1, text: T("Pick a format (**Annotated PDF** is first), then **Next**") },
        { beat: 2, text: T("Choose what to include, then press **Export**") },
        { beat: 3, text: T("The file downloads by itself once it is ready") },
      ] },
    { clip: "notability-export", title: T("From Notability"),
      steps: [
        { beat: 0, text: T("In Notability, export the note with the format **Note**") },
        { beat: 2, text: T("In Gamma, open **Import…** and pick **Notability & GoodNotes**") },
        { beat: 3, text: T("Press **Choose files…** and pick the `.note` files") },
        { beat: 4, text: T("Its handwriting is ink: press the pen and keep writing") },
      ] },
    { clip: "notability-sync", title: T("Back to Notability"),
      steps: [
        { beat: 1, text: T("In **Export**, pick **Notability** (or **GoodNotes**)") },
        { beat: 3, text: T("Open the `.note` on the iPad from Files, or AirDrop it") },
        { beat: 4, text: T("Notability opens the same page, handwriting and all") },
      ] },
  ],
  show: {
    requires: { phone: false },
    missing: T("Open the library or a page, then press Show me again."),
    steps: [
      { anchor: "view.import", title: T("**Import…** brings in another app's notes"),
        body: T("A Zotero library, Notability, GoodNotes, Obsidian, Notion, Markdown…"),
        scene: [{ point: "view.import" }] },
      { anchor: "page.export", optional: true, title: T("**Export…** takes a page or a folder out"),
        body: T("The Export button by a page's title opens the same dialog.") },
    ],
  },
  guide: "import-and-export",
  related: ["zotero", "synced-folders", "handwriting"],
};
