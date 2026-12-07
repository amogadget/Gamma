// Help topic "Editing, reviewing and reading" (docs/dev/help.md "Topics"):
// the page header's mode button and its menu (editor/ReviewMode.jsx), a
// suggestion drawn where it landed with its Accept and Reject
// (editor/ReviewButtons.jsx, app.css del.mdDiff / ins.mdDiff). Editing and
// Reviewing are the account's; Reading is one page's, for this account.
// The steps' beats are review-suggest's data-beats.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "editing-modes",
  group: "notes",
  ...TITLES["editing-modes"],
  keywords: T("track changes, suggest, suggestion, suggestions, review, Reviewing, Editing, Reading, accept, reject, Accept all, Reject all, read only, lock, protect, Overleaf, Word, AI edits, assistant edits"),
  since: "0.4.14",
  needs: [{ text: T("A page you can edit"), fact: "editable" }],
  parts: [
    { clip: "review-suggest", title: T("Suggest a change"),
      steps: [
        { beat: 0, text: T("Press **Editing** among the page's buttons, choose **Reviewing**") },
        { beat: 1, text: T("Edit a note as usual: an accent edge runs down its left") },
        { beat: 2, text: T("Click away: what went is struck out, what came is tinted") },
        { text: T("Anyone who edits the page can accept **✓** or reject **✗** it") },
      ] },
  ],
  show: {
    requires: { onPage: true, editable: true },
    missing: T("Open a page, then press Show me again."),
    steps: [
      { anchor: "page.reviewMode", title: T("Editing, Reviewing or Reading"),
        body: T("Choose how your edits and the AI's reach this page."), scene: [{ click: "page.reviewMode" }] },
    ],
  },
  guide: "editing-reviewing-and-reading",
  related: ["library-agent", "assistants", "sharing"],
};
