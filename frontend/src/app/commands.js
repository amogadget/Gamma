// Every command in one list, for the surfaces that show them all: the
// command palette (library/QuickOpen.jsx, ">" mode), Settings → Keyboard
// (settings/SettingsKeyboard.jsx) and the tests that keep the cheat sheet
// in docs/user_guide/user_guide.md honest. The catalogs themselves live next to their
// dispatchers: app/appCommands.js (App's window listener) and
// editor/blockCommands.js (a block row's keydown).
import { createContext } from "react";
import { t } from "../shared/i18n/i18n.js";
import { APP_COMMANDS, GROUP_HANDWRITING, GROUP_LIBRARY, GROUP_NAVIGATION, GROUP_PAGE, GROUP_PDF, GROUP_VIEW } from "./appCommands.js";
import { BLOCK_COMMANDS, GROUP_FORMAT, GROUP_NOTES } from "../editor/blockCommands.js";
import { effectiveKeys } from "../shared/lib/hotkeys.js";

export const ALL_COMMANDS = Object.freeze([...APP_COMMANDS, ...BLOCK_COMMANDS]);

const BY_ID = new Map(ALL_COMMANDS.map((cmd) => [cmd.id, cmd]));
export const commandById = (id) => BY_ID.get(id) || null;

// The chord a command answers to under these bindings (the account's
// `keybindings`: rebound in Settings → Keyboard), the first when it has
// several; "" when it is unbound or no such command exists. What a menu
// row's key hint and the guide's {key:…} tokens show.
export function commandChord(id, bindings) {
  const cmd = BY_ID.get(id);
  return (cmd && effectiveKeys(cmd, bindings)[0]) || "";
}

// The account's keybindings, which App provides to everything under it:
// what a note editor's formatting keys and its selection toolbar's titles
// follow (BlockCmEditor's `formatting`), wherever that editor is.
export const KeybindingsContext = createContext(undefined);

// The pane's order.
export const GROUPS = Object.freeze([GROUP_NAVIGATION, GROUP_PAGE, GROUP_VIEW, GROUP_LIBRARY, GROUP_PDF, GROUP_HANDWRITING, GROUP_NOTES, GROUP_FORMAT]);

// Keys the outliner and its popups own outright — no command, no rebinding —
// listed so the pane and the cheat sheet can show the whole picture. Each
// is [chords, what it does, id] (the id names its icon in
// app/commandIcons.jsx); `enterNewBlock` (Settings → Reading & editing › Notes) swaps the
// two Enter rows, so the caller picks with `fixedKeys(enterNewBlock)`.
export function fixedKeys(enterNewBlock) {
  return [
    [[enterNewBlock ? "Enter" : "Shift-Enter"], t("New note (splits at the caret, continues a list)"), "newNote"],
    [[enterNewBlock ? "Shift-Enter" : "Enter"], t("Line break (continues a list)"), "lineBreak"],
    [["Tab", "Shift-Tab"], t("Indent / outdent · hop between {} arguments in math · hop table cells"), "indent"],
    [["Backspace"], t("Delete an empty note · after a list marker: remove it · at a note's start: join the note above"), "backspace"],
    [["ArrowLeft", "ArrowRight"], t("At the text's edge: collapse / expand the children"), "fold"],
    [["/"], t("Command menu in a note"), "slash"],
    [["Escape"], t("Close popups, clear selections, cancel modes"), "escape"],
    // With whole blocks selected (editor/useBlockSelection.js: a box from the
    // blank beside them, Shift+click, Esc in a note or over its selected text).
    [["ArrowUp", "ArrowDown", "Shift-ArrowUp", "Shift-ArrowDown"], t("Selected blocks: select the one above / below · with Shift, grow or shrink the selection"), "selectStep"],
    [["Mod-Shift-ArrowUp", "Mod-Shift-ArrowDown"], t("Selected blocks: move them up / down"), "selectMove"],
    [["Enter"], t("Selected blocks: edit the last one picked"), "selectEdit"],
    [["Backspace", "Delete"], t("Selected blocks: delete them"), "selectDelete"],
    [["Tab", "Shift-Tab"], t("Selected blocks: indent / outdent them"), "selectIndent"],
    [["Mod-c", "Mod-x", "Mod-d"], t("Selected blocks: copy / cut (Markdown in other apps, the blocks as they are in Gamma), duplicate"), "selectCopy"],
    [["Mod-v"], t("Selected blocks: paste after them"), "selectPaste"],
    [["Mod-a"], t("Select every block (in a note, once all its text is selected)"), "selectAll"],
    [["Mod-/"], t("Selected blocks: open their menu"), "selectMenu"],
  ];
}
