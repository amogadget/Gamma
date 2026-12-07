// Help topic "Windows and tabs" (docs/dev/help.md "Topics"): docking and
// folding a window by its title (window-dock; App.jsx startWindowDock,
// renderSlotGroup), two pages side by side (split-panes; workspace/
// TabGroups.jsx, tabLayout.js) and Chrome's tab groups in the strip
// (tab-groups; workspace/useStripGroups.jsx, stripGroups.js). Each step's
// beat is an index into its clip's data-beats.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "windows-tabs",
  group: "library",
  ...TITLES["windows-tabs"],
  keywords: T("window, dock, move, drag, fold, collapse, bar, Chat, Notes, Comments, Files, layout, split, pane, side by side, two pages, live pane, join panes, tab, strip, tab group, chip, colour, color, name"),
  needs: [
    { text: T("A screen wider than a phone's: on a phone each window opens full screen"), fact: "!phone" },
  ],
  parts: [
    { clip: "window-dock", title: T("Arrange windows"),
      steps: [
        { beat: 0, text: T("Drag a window by its title; a lit box shows where it will dock") },
        { beat: 1, text: T("Drop it there: the window docks and the page makes room") },
        { beat: 2, text: T("Double-click a title to fold the window to a bar; click the bar to open it") },
      ] },
    { clip: "split-panes", title: T("Two pages side by side"),
      steps: [
        { beat: 0, text: T("Right-click a tab, then **Split right**") },
        { beat: 2, text: T("Its page opens in a pane of its own; pages open in the ringed pane") },
        { beat: 3, text: T("Click in the other pane to work there: the ring moves with you") },
        { beat: 4, text: T("Drag a tab onto the other pane's tabs to move it across") },
      ] },
    { clip: "tab-groups", title: T("Group your tabs"),
      steps: [
        { beat: 1, text: T("Right-click a tab, then **Add tab to new group**") },
        { beat: 2, text: T("Type the group's name, and pick a colour if you like") },
        { beat: 3, text: T("Drag another tab onto the group's tabs to add it") },
        { beat: 4, text: T("Click the group's chip to fold its tabs away; click again to open") },
      ] },
  ],
  show: {
    requires: { phone: false },
    missing: T("Open a paper, so its tabs and a window are on screen, then press Show me again."),
    steps: [
      { anchor: "chat.grip", open: "app.toggleChat", placement: "left",
        title: T("Drag a window by its title to dock it"),
        body: T("Double-click the title to fold the window to a bar."),
        scene: [{ drag: "chat.grip", to: { zone: "left", window: "chat" } }] },
      { anchor: "header.tabs", placement: "bottom", optional: true,
        title: T("Right-click a tab for **Split right** and **Add tab to new group**"),
        scene: [{ click: "header.tabs", at: [0.06, 0.5], button: "right" }] },
    ],
  },
  guide: "windows-and-tabs",
  related: ["tasks", "notes", "keyboard"],
};
