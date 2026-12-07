// Help topic "Background tasks" (docs/dev/help.md "Topics"): a server job
// outlives the window and the tab that started it (tasks-outlive;
// docs/dev/tasks.md, transfers/ImportExport.jsx ExportJobStep, tasks/
// TasksPanel.jsx). Each step's beat is an index into its clip's data-beats.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "tasks",
  group: "library",
  ...TITLES["tasks"],
  keywords: T("job, progress, running, export, import, backup, snapshot, restore, download, upload, stop, server, close the tab, spinner, finished, clear finished"),
  parts: [
    { clip: "tasks-outlive", title: T("Tasks keep going"),
      steps: [
        { beat: 0, text: T("Close an export's window, or the tab: the export goes on") },
        { beat: 1, text: T("Press **Background tasks** at the top to see how far it got") },
        { beat: 2, text: T("Once it is done, **Download** its file from its row") },
      ] },
  ],
  show: {
    requires: { phone: false },
    missing: T("Put **Background tasks** back on the top bar (Settings › Toolbars), then press Show me again."),
    steps: [
      { anchor: "header.tasks", placement: "bottom",
        title: T("**Background tasks** lists the work that goes on without you"),
        body: T("Exports, imports, backups and downloads run on the server: closing the window or the tab doesn't stop them."),
        scene: [{ point: "header.tasks" }] },
    ],
  },
  guide: "background-tasks",
  related: ["import-export", "backups", "workspaces"],
};
