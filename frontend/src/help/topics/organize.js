// Help topic "Organize your library" (docs/dev/help.md "Topics"): acting on
// several pages at once (Select mode, App.jsx's listing bar and the
// selection's menu) and the workspace search with its filter chips
// (search/SearchPanel.jsx). Folders and labels are a topic of their own
// (folders-labels). Each step's beat is its clip's data-beats index.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "organize",
  group: "library",
  ...TITLES["organize"],
  keywords: T("select, several, many, multiple, bulk, batch, move, file, pin, delete, search, find, full text, filter, chip, query"),
  parts: [
    { clip: "library-select", title: T("Act on several at once"),
      steps: [
        { beat: 0, text: T("Press **Select** in the listing bar") },
        { beat: 1, text: T("Click each paper you want; a check marks it") },
        { beat: 2, text: T("Press **⋯** beside the count for one menu for all of them") },
        { beat: 3, text: T("**Move to folder**, **Add label**, **Pin** or **Delete** acts on all") },
      ] },
    { clip: "search-filter", title: T("Search within a folder"),
      steps: [
        { beat: 0, text: T("Press **Search**, or {key:app.searchAll} anywhere") },
        { beat: 1, text: T("Type the start of a folder's or a label's name") },
        { beat: 2, text: T("Press {key:Tab}: the folder becomes a chip, and the search keeps to it") },
        { beat: 3, text: T("Type a word: titles, notes and PDF text in that folder answer") },
      ] },
  ],
  show: {
    missing: T("Close what covers the top bar, then press Show me again."),
    steps: [
      { anchor: "home.select", optional: true,
        title: T("**Select** picks several papers"),
        body: T("Then the **⋯** beside the count acts on all of them."),
        scene: [{ point: "home.select" }] },
      { anchor: "header.search",
        title: T("**Search** looks through titles, notes and PDFs"),
        body: T("Type a folder's or a label's name, press Tab, then type the word."),
        scene: [{ point: "header.search" }] },
    ],
  },
  guide: "library",
  related: ["folders-labels", "add-papers", "keyboard"],
};
