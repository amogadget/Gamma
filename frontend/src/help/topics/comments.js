// Help topic "Comments" (docs/dev/help.md "Topics"): a comment on a passage
// of the PDF, made from the selection's popup and written in the margin
// beside it (comment-passage). The step's beats are indexes into the
// clip's data-beats. Show me rings the viewer (with a PDF open) and the
// Inbox's bell, where replies and mentions arrive.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "comments",
  group: "together",
  ...TITLES["comments"],
  keywords: T("comment, reply, thread, discuss, conversation, mention, @, resolve, reopen, inbox, bell, notification, margin, speech bubble, passage, note, highlight, review, feedback"),
  needs: [
    { text: T("An account of your own: guests cannot comment"), fact: "!guest" },
    { text: T("A paper with its PDF open, to comment on a passage"), fact: "hasPdf" },
  ],
  parts: [
    { clip: "comment-passage", title: T("Comment on a passage"),
      steps: [
        { beat: 0, text: T("Select a passage in the PDF") },
        { beat: 1, text: T("Press the speech bubble after the colours") },
        { beat: 2, text: T("Write your comment in the card beside the passage") },
        { beat: 3, text: T("Send it: everyone who can open the page can reply") },
      ] },
  ],
  show: {
    requires: { guest: false },
    missing: T("Open a paper's PDF, then press Show me again."),
    steps: [
      { anchor: "pdf.viewer", placement: "inside", requires: { hasPdf: true }, optional: true,
        title: T("Select a passage, then the speech bubble"),
        body: T("A note's own speech bubble, at the right of its row, comments on the note.") },
      { anchor: "header.inbox", placement: "bottom",
        title: T("Replies and mentions reach your Inbox") },
    ],
  },
  guide: "comments-and-inbox",
  related: ["sharing", "agent-comments", "highlights"],
};
