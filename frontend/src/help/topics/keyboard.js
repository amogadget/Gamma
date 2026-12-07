// Help topic "Keyboard shortcuts" (docs/dev/help.md "Topics"): no clip.
// Help draws the shortcut list from the command catalog with KeyCaps
// (`shortcuts: true`, so no parts); a shortcut found in Help's search opens
// this topic at it. Settings → Keyboard rebinds them (docs/dev/hotkeys.md).
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "keyboard",
  group: "account",
  ...TITLES["keyboard"],
  keywords: T("keyboard, shortcut, hotkey, keys, keybinding, rebind, chord, command palette, Ctrl+Shift+P, cheat sheet, F1, clash, Reset all"),
  shortcuts: true,
  parts: [],
  settings: "shortcuts",
  guide: "shortcut-cheat-sheet",
  related: ["cloud-sync"],
};
