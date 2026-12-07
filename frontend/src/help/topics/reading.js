// Help topic "Reading a paper" (docs/dev/help.md "Topics"): following a
// citation and coming back (App.jsx handleDocLink, the External link dialog,
// the top bar's Back), translating a page in place (docs/dev/translation.md
// "The button") and a paper's details (docs/dev/paper_metadata.md, the ⓘ
// button and citations/MetadataPopover.jsx). Each step's beat is its clip's.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "reading",
  group: "read",
  ...TITLES["reading"],
  keywords: T("citation, reference, link, jump, back, fetch, DOI, arXiv, translate, translation, language, Chinese, peek, original, metadata, details, authors, title, year, BibTeX, cite key"),
  needs: [{ text: T("A paper open with its PDF"), fact: "hasPdf" }],
  parts: [
    { clip: "links", title: T("Follow a citation"),
      steps: [
        { beat: 0, text: T("Click a citation to jump to its reference") },
        { beat: 1, text: T("A paper's link opens it, or offers **Fetch into Gamma** if it's new") },
        { beat: 2, text: T("The fetched paper opens in a tab of its own") },
        { beat: 3, text: T("**Back** ({key:app.back}) returns you to each place you were") },
      ] },
    { clip: "translate", title: T("Translate a page"),
      steps: [
        { beat: 0, text: T("Press **Translate** (文A) beside the page") },
        { beat: 1, text: T("The page is redrawn in your language; figures stay as printed") },
        { beat: 2, text: T("Hold {key:pdf.peekOriginal} to peek at the original") },
      ] },
    { clip: "metadata", title: T("Check a paper's details"),
      steps: [
        { beat: 0, text: T("Press **ⓘ** beside the page title for the paper's details") },
        { beat: 1, text: T("A red **!** means they may be wrong: type the right DOI") },
        { beat: 2, text: T("Press **Save metadata**; the rest fills in from doi.org") },
      ] },
  ],
  show: {
    requires: { hasPdf: true },
    missing: T("Open a paper with its PDF, then press Show me again."),
    steps: [
      { anchor: "viewer.translate", title: T("Translate this page"),
        body: T("Press it to translate the page you are reading. Right-click it for the whole document and the language."),
        scene: [{ point: "viewer.translate" }] },
      { anchor: "page.metadata", title: T("The paper's details"), optional: true, open: "app.toggleNotes",
        body: T("Title, authors, year and DOI, filled in when the paper was added. A red **!** here means they need checking."),
        scene: [{ point: "page.metadata" }] },
    ],
  },
  settings: "translate-pdfs",
  guide: "follow-links-and-translate",
  related: ["add-papers", "highlights", "ai-services"],
};
