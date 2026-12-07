// Help topic "Links between pages" (docs/dev/help.md "Topics"): [[ links and
// the Linked from section under the page they reach (editor/RefPicker.jsx,
// editor/BacklinksPanel.jsx; shown on the open page once Settings › Reading &
// editing › Linked from is on, prefDefs.js backlinksVisible), and pages
// inside pages made with /page, their crumbs and their list under the notes
// (editor/PageCrumbs.jsx, editor/SubPagesPanel.jsx). The steps' beats are the clips' data-beats.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "page-links",
  group: "notes",
  ...TITLES["page-links"],
  keywords: T("link, links, wikilink, [[, backlink, backlinks, Linked from, mention, @, reference, embed, synced block, Ctrl+K, sub-page, subpage, nested page, child page, page inside, crumbs, breadcrumbs, /page, Move into page"),
  parts: [
    { clip: "page-links", title: T("Link a page"),
      steps: [
        { beat: 0, text: T("Type `[[` in a note: a list of pages opens") },
        { beat: 1, text: T("Pick a page, then click away: the link shows as a chip") },
        { beat: 3, text: T("Click the chip: the page opens, listing the note under **Linked from**") },
        { text: T("**Linked from** starts off: turn it on in Settings › Reading & editing") },
      ] },
    { clip: "sub-pages", title: T("Pages inside pages"),
      steps: [
        { beat: 0, text: T("Type `/page` in a note and press Enter") },
        { beat: 1, text: T("A new page opens inside this one: type its title") },
        { beat: 2, text: T("The names above its title lead back up, where it is listed") },
      ] },
  ],
  show: {
    requires: { onPage: true, editable: true },
    missing: T("Open a page of notes, then press Show me again."),
    steps: [
      { anchor: "dock.notes", open: "app.toggleNotes", title: T("Type [[ in any note here"),
        body: T("Pick a page, then click away: the link shows as a chip."),
        scene: [{ point: "dock.notes", at: [0.5, 0.3] }] },
      { anchor: "page.crumbs", optional: true, title: T("The pages this one is inside"),
        body: T("Click one to go back up, or drop a page on it to move it inside."),
        scene: [{ point: "page.crumbs", at: [0.15, 0.5] }] },
    ],
  },
  settings: "linked-from",
  tryIt: "welcome",
  guide: "outline-and-links-between-pages",
  related: ["notes", "folders-labels", "editing-modes"],
};
