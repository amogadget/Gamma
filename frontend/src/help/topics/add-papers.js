// Help topic "Add papers" (docs/dev/help.md "Topics"): Add's address box
// (App.jsx topbarItem.add, openPdf) and Gamma Connector, the browser
// extension (docs/dev/extension.md). The connector tip (guide/tours/hints.js)
// opens it. Steps name beats of their clips (data-beats in help/clips/).
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "add-papers",
  group: "read",
  ...TITLES["add-papers"],
  keywords: T("add, new paper, import, upload, PDF, link, URL, DOI, arXiv, paste, fetch, download, drag and drop, browser, extension, Chrome, Edge, Gamma Connector, save, clip, journal, paywall, sign-in"),
  needs: [
    { text: T("Gamma Connector in this browser, to save from it"), fact: "connectorHere",
      fix: { url: "https://chromewebstore.google.com/detail/gamma-connector/njpeklephhndnpakmlaancinpnabcomn" } },
  ],
  parts: [
    { clip: "paper-fetch", title: T("From a link"),
      steps: [
        { beat: 0, text: T("Press **+** at the top to open **Add**") },
        { beat: 1, text: T("Paste a link, a DOI or an arXiv id, then press **Enter**") },
        { beat: 3, text: T("The paper opens in its own tab, its title and details looked up") },
        { text: T("Or drop PDFs and folders anywhere on the window") },
      ] },
    { clip: "connector", title: T("From your browser"),
      steps: [
        { beat: 0, text: T("On a paper's page, click the **Gamma Connector** button") },
        { beat: 1, text: T("Check the folder and labels it files the paper under") },
        { beat: 2, text: T("Press **Save to Gamma**") },
        { beat: 3, text: T("The paper lands in that folder, its PDF and details with it") },
      ] },
  ],
  show: {
    missing: T("The **+** button isn't on screen. Close what covers the top bar, then press Show me again."),
    steps: [
      { anchor: "header.add", title: T("**Add** is here: paste a link, or upload files"),
        scene: [{ point: "header.add" }] },
    ],
  },
  guide: "add-papers",
  related: ["getting-started", "zotero", "import-export", "folders-labels"],
};
