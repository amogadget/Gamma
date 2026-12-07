// Help topic "Workspaces" (docs/dev/help.md "Topics"): an offline copy of a
// workspace cloned onto this computer by the desktop app, which keeps
// working without a connection and syncs when it is back (offline-copy),
// and switching between your workspaces from the account menu
// (workspaces). Each step's beat is an index into its clip's data-beats.
// Show me rings the account menu's switcher and, for a workspace with a
// copy, the sync pill.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "workspaces",
  group: "together",
  ...TITLES["workspaces"],
  keywords: T("workspace, library, switch, personal, shared, team, lab, members, owner, editor, viewer, role, clone, offline, offline copy, copy, laptop, train, sync pill, mirror, duplicate, copy to workspace"),
  needs: [
    { text: T("The Gamma desktop app, for an offline copy"), fact: "desktop", fix: { url: "https://gammapdf.com/#download" } },
  ],
  parts: [
    { clip: "offline-copy", title: T("Offline copies"),
      steps: [
        { beat: 0, text: T("In the desktop app, open the workspace menu in its top bar") },
        { beat: 1, text: T("Press **clone** on a workspace: a full copy lands here") },
        { beat: 3, text: T("Offline, keep working: your edits wait in the copy") },
        { beat: 4, text: T("Back online, they reach the server; the **sync pill** says so") },
      ] },
    { clip: "workspaces", title: T("Your workspaces"),
      steps: [
        { beat: 0, text: T("Open the account menu: it lists your workspaces") },
        { beat: 1, text: T("Pick one to switch: each is a library of its own") },
        { beat: 2, text: T("**Workspaces…** in the same menu creates and shares them") },
      ] },
  ],
  show: {
    missing: T("Press Show me again once the top bar is in view."),
    steps: [
      { anchor: "account.workspaces", placement: "left",
        title: T("Switch workspaces here"),
        body: T("**Workspaces…** under them creates, shares and duplicates them."),
        scene: [{ point: "account.workspaces" }] },
      { anchor: "sync.pill", placement: "bottom", requires: { clonedWorkspace: true }, optional: true,
        title: T("The sync pill shows how the copy stands"),
        body: T("Open it for the log, conflicts and its settings.") },
    ],
  },
  settings: "workspace-list",
  guide: "workspaces",
  related: ["sharing", "synced-folders", "zotero"],
};
