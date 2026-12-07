// Help topic "Backups" (docs/dev/help.md "Topics"): Settings → Backups'
// Saved snapshots and Automatic backups (docs/dev/settings.md "Automatic
// backups", "Snapshots and restores as background jobs"). One part,
// backups; each step's beat is an index into its data-beats. No Show me:
// the topic's action is Open Settings › Backups, at Saved snapshots.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "backups",
  group: "account",
  ...TITLES["backups"],
  keywords: T("backup, snapshot, restore, Replace, Merge, Before restore, roll back, undo, deleted, lost, Automatic backups, schedule, daily, weekly, Back up, download, Google Drive, OneDrive, S3, upgrade"),
  needs: [
    { text: T("To replace a workspace you own it; an editor can merge a snapshot in") },
  ],
  parts: [
    { clip: "backups", title: T("Snapshots and restores"),
      steps: [
        { beat: 0, text: T("**Automatic backups** take a snapshot on a schedule, such as **Daily**") },
        { beat: 1, text: T("Lost something past **Recently deleted**? A snapshot still has it") },
        { beat: 2, text: T("Pick a snapshot on the timeline, then press **Restore**") },
        { beat: 4, text: T("Choose **Replace…** and confirm; a **Before restore** snapshot is kept") },
      ] },
  ],
  settings: "snapshots",
  guide: "backups-and-upgrades",
  related: ["workspaces", "import-export"],
};
