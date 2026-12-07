// Help topic "Zotero" (docs/dev/help.md "Topics"): linking a Zotero library
// to a workspace (zotero-link, which the zotero-link setup guide also shows)
// and what then travels both ways (zotero-sync). Each step's beat is an
// index into its clip's data-beats. The setup guide is the topic's primary
// action (Set it up), so there is no Show me.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "zotero",
  group: "files",
  ...TITLES["zotero"],
  keywords: T("Zotero, reference manager, library, link, sync, two-way, receive only, zotero.org, API key, collections, tags, annotations, group library, sync pill, conflicts, citations"),
  needs: [
    { text: T("A Zotero account: the link dialog connects it the first time") },
    { text: T("An account of your own, not a guest's"), fact: "!guest" },
  ],
  parts: [
    { clip: "zotero-link", title: T("Link a library"),
      steps: [
        { beat: 0, text: T("In **Settings › Workspaces**, press **Link a Zotero library…**") },
        { beat: 1, text: T("Pick the library, keep **Two-way**, and press **Link**") },
        { beat: 2, text: T("The new workspace fills while its first sync runs") },
        { beat: 3, text: T("Press the sync button: it reads **Up to date**") },
      ] },
    { clip: "zotero-sync", title: T("Both ways"),
      steps: [
        { beat: 1, text: T("Highlight in Gamma, and it shows up in Zotero too") },
        { beat: 2, text: T("It goes through zotero.org; Zotero need not be open") },
        { beat: 4, text: T("Change it in Zotero, and Gamma follows") },
      ] },
  ],
  tour: "zotero-link",
  settings: "zotero",
  guide: "zotero-link",
  related: ["import-export", "workspaces", "highlights"],
};
