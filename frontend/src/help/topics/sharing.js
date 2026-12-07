// Help topic "Sharing" (docs/dev/help.md "Topics"): a page's share link,
// made and copied in the Share popover (share-link), and working on the
// page together once others open it: their avatars, chips and live carets
// (collab). Each step's beat is an index into its clip's data-beats. Show
// me rings the top bar's Share button and the page's presence stack.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "sharing",
  group: "together",
  ...TITLES["sharing"],
  keywords: T("share, link, copy link, send, invite, people, view, edit, access, anyone, signed in, invited only, stop sharing, folder, publish, Gamma Cloud, collaborate, together, live, cursor, caret, presence, avatar, co-author"),
  needs: [{ text: T("A page or a folder of your library open") }],
  parts: [
    { clip: "share-link", title: T("Share a link"),
      steps: [
        { beat: 0, text: T("Press **Share** in the top bar of the open page") },
        { beat: 1, text: T("Press **Share** in the popover: the page gets its link") },
        { beat: 2, text: T("**Copy link** and send it to whoever should open it") },
        { beat: 3, text: T("They open the same page; **General access** says who may") },
      ] },
    { clip: "collab", title: T("Work together"),
      steps: [
        { beat: 0, text: T("When someone opens the page, their avatar joins the top") },
        { beat: 1, text: T("A small avatar beside a note shows who is on it") },
        { beat: 2, text: T("Type as usual; their words appear as they type them") },
      ] },
  ],
  show: {
    missing: T("Open a page, then press Show me again."),
    steps: [
      { anchor: "header.share", placement: "bottom",
        title: T("Share the open page here"),
        body: T("**Share** makes the link; **Copy link** copies it to send."),
        scene: [{ point: "header.share" }] },
      { anchor: "page.presence", placement: "bottom", optional: true,
        title: T("Who else is on this page"),
        body: T("Click a face to jump to the note they are on.") },
    ],
  },
  settings: "publishing",
  guide: "share-a-page",
  related: ["comments", "workspaces"],
};
