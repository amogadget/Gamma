// The commands the whole app answers to, wherever focus is (docs/dev/hotkeys.md):
// App.jsx's one window keydown listener dispatches this catalog
// (shared/lib/hotkeys.js) with a ctx of handles it refreshes every render;
// the command palette (Ctrl+Shift+P) lists the same entries, and Settings →
// Keyboard rebinds them. Only the long-standing keys, Ctrl+Shift+P, F2,
// Delete, Ctrl+, Ctrl+Shift+O (the translation shown or hidden) and Help's
// F1 and Ctrl+Shift+/ have defaults, and in the desktop app Ctrl+W and Zotero's Ctrl+Shift+A / C
// (the citation copies); the rest are palette entries until the account
// gives them a chord.
// ctx: { shareMode, homeMode, hasPage, hasPdf (the open page shows a PDF),
// hasDoc (it carries a document of any format), readOnly, commentsOn (the
// page shows comments: not a publication, readable), homePick (the one
// page selected on the home library), homePicks (how many), organize (the
// library may be changed: library/libraryAccess.js), citePicks (the pages a
// citation copy takes: the home library's selection, else the open page)
// and copyCitations(bibliography) (citations/useCitations.js), search(all),
// palette(prefix), back(), closeTab() (the active tab), undo(redo), renameTitle(), deletePages(), recentlyDeleted(), toggleChat(),
// toggleComments(), togglePdf(), toggleNotes(), toggleFiles() (the Files
// window; on a phone its overlay), splitTab(side) and joinGroups()
// with phone (one view at a time: no groups) and groups (how many tab groups),
// openSettings(pane), exportAs(format),
// downloadPdf(), importDialog(), newPage(), share(), metadata(), pageProperties(), attach(),
// reportProblem(), and for the handwriting group (docs/dev/handwriting.md
// "Copy, cut and paste"): inkOpen (the markup strip is open), inkTool (a
// tool other than the hand is armed), inkSelected (the lasso holds a
// selection), inkClip (the handwriting clipboard holds strokes or
// pictures), inkCopy(), inkCut(), inkPaste(), inkDuplicate(),
// inkSelectAll(), and translation (the PDF's translated view,
// docs/dev/translation.md "The button"; null where the translate button
// does not apply): {pages, shown, running, current, docDone, as the viewer
// reports them, toggle(), page(), document()}, and highlighter (the text
// highlighters, docs/dev/settings.md "Text highlighters"; null where they
// do not apply): {toggle(), next()} }.
import { t } from "../shared/i18n/i18n.js";
import { isTextField } from "../shared/lib/hotkeys.js";
import { IS_DESKTOP } from "../shared/lib/connector.js";
import { helpBus } from "../help/helpBus.js";

export const GROUP_NAVIGATION = t("Navigation");
export const GROUP_PAGE = t("Page");
export const GROUP_VIEW = t("View");
export const GROUP_LIBRARY = t("Library");
export const GROUP_HANDWRITING = t("Handwriting");
export const GROUP_PDF = t("PDF");

const cmd = (id, label, group, keys, run, extra = {}) => ({ id, label, group, keys, run, ...extra });
// A held key (docs/dev/hotkeys.md "Held keys"): a lone modifier the PDF
// viewer reads off its pointer and key events, so it never dispatches and
// the palette leaves it out. The pane rebinds it to another modifier; it
// cannot be unbound.
const held = (id, label, keys) => cmd(id, label, GROUP_PDF, keys, () => false, { held: true, palette: false });

// The open dialog on top, if any: every modal (Settings and its sub-dialogs,
// Import, Export, the palette, the confirm box…) sits in a `.reportOverlay`,
// a nested one later in the DOM than its parent. A closed one's copy on its
// way out (data-leaving, shared/ui/leave.js), and what it holds, is not open.
function topDialog() {
  const all = document.querySelectorAll(".reportOverlay:not([data-leaving], [data-leaving] *)");
  return all.length ? all[all.length - 1] : null;
}
// While a dialog is open it owns the keys: only the commands whose
// `inDialog(dialog)` holds dispatch. The rest act on the page behind it,
// out of sight: Ctrl+Z would undo a note from inside Settings.
export function liveAppCommands() {
  const dialog = topDialog();
  return dialog ? APP_COMMANDS.filter((cmd) => cmd.inDialog?.(dialog)) : APP_COMMANDS;
}
// Ctrl+F inside a dialog: the dialog's own search box (marked `data-find`),
// else the browser's find. With several (Settings' search above the Keyboard
// pane's filter) the innermost — the last — comes first, and pressing again
// from one goes to the one before it.
function findInDialog(dialog) {
  const boxes = [...dialog.querySelectorAll("[data-find]")].filter((el) => el.getClientRects().length && !el.closest("[inert]"));
  if (!boxes.length) return false;
  const at = boxes.indexOf(document.activeElement);
  const box = boxes[(at < 0 ? boxes.length : at) - 1] || boxes[boxes.length - 1];
  box.focus();
  box.select?.();
  return true;
}
const inPalette = (dialog) => dialog.classList.contains("quickOpenOverlay");

export const APP_COMMANDS = [
  // The built-in search over notes, highlights and PDF text — not the
  // browser's find. In a dialog it goes to the dialog's search box; focus in
  // the chat window leaves the key to ChatDock's find-in-chat, and in the
  // code view (documents/viewers/TextViewer.jsx) to CodeMirror's own Find
  // panel; on the home library the plain key goes to the listing's search
  // box (only rendered there — DOM presence stands in for homeMode) and
  // Ctrl+Shift+F still opens the full panel.
  cmd("app.search", t("Search"), GROUP_NAVIGATION, "Mod-f", (c) => {
    const dialog = topDialog();
    if (dialog) return findInDialog(dialog);
    if (document.activeElement?.closest?.(".chatPanel, .docTextView")) return false;
    return c.search(false);
  }, { inDialog: () => true }),
  cmd("app.searchAll", t("Search everything"), GROUP_NAVIGATION, "Mod-Shift-f", (c) => {
    if (document.activeElement?.closest?.(".chatPanel, .docTextView")) return false;
    return c.search(true);
  }),
  // A share view has no library to pick from. In the open palette the two
  // keys switch between pages and commands, or close it.
  cmd("app.quickOpen", t("Go to page"), GROUP_NAVIGATION, "Mod-p", (c) => { c.palette(""); }, { when: (c) => !c.shareMode, inDialog: inPalette }),
  cmd("app.commandPalette", t("Command palette"), GROUP_NAVIGATION, "Mod-Shift-p", (c) => { c.palette(">"); }, { palette: false, inDialog: inPalette }),
  cmd("app.back", t("Back to where you were"), GROUP_NAVIGATION, "Alt-ArrowLeft", (c) => { c.back(); }),
  // The active tab, as the tab's own Close. Ctrl+W is the desktop app's
  // alone: a browser keeps it for its own tab, so there it starts unbound.
  cmd("app.closeTab", t("Close tab"), GROUP_NAVIGATION, IS_DESKTOP ? "Mod-w" : null, (c) => { c.closeTab(); }, { when: (c) => c.hasPage && !c.shareMode }),
  cmd("app.settings", t("Open settings"), GROUP_NAVIGATION, "Mod-,", (c) => { c.openSettings(); }, { when: (c) => !c.shareMode }),
  // Help (help/helpBus.js key): closed, it opens with its search focused;
  // open with the focus elsewhere, the focus goes into it; with the focus in
  // it, it closes. F1 and ⌘? as the platforms have them; over a dialog too
  // (Help opened from Settings sits in its column), and the browser's own
  // F1 help never opens (dispatch prevents the default).
  cmd("app.help", t("Help"), GROUP_NAVIGATION, ["F1", "Mod-Shift-/"], () => { helpBus.key(); },
    { when: (c) => !c.shareMode, inDialog: () => true }),
  cmd("app.keyboardSettings", t("Keyboard shortcuts…"), GROUP_NAVIGATION, null, (c) => { c.openSettings("keyboard"); }, { when: (c) => !c.shareMode }),
  cmd("app.workspaces", t("Workspaces…"), GROUP_NAVIGATION, null, (c) => { c.openSettings("workspaces"); }, { when: (c) => !c.shareMode }),

  // The page's one undo history — from a block editor too (it has no
  // history of its own). Other inputs keep the browser's own undo, so the
  // command declines there.
  cmd("app.undo", t("Undo"), GROUP_PAGE, "Mod-z", (c) => c.undo(false)),
  cmd("app.redo", t("Redo"), GROUP_PAGE, ["Mod-y", "Mod-Shift-z"], (c) => c.undo(true)),
  cmd("app.renameTitle", t("Rename page"), GROUP_PAGE, "F2", (c) => {
    if (isTextField(document.activeElement) && !document.activeElement.closest(".cm-editor")) return false;
    c.renameTitle();
  }, { when: (c) => (c.hasPage && !c.readOnly) || !!c.homePick }),
  cmd("app.share", t("Share this page…"), GROUP_PAGE, null, (c) => { c.share(); }, { when: (c) => c.hasPage && !c.shareMode }),
  cmd("app.metadata", t("Paper metadata…"), GROUP_PAGE, null, (c) => { c.metadata(); }, { when: (c) => c.hasPdf }),
  cmd("app.pageProperties", t("Page properties"), GROUP_PAGE, null, (c) => { c.pageProperties(); }, { when: (c) => c.hasPage }),
  cmd("app.attach", t("Attach a document…"), GROUP_PAGE, null, (c) => { c.attach(); }, { when: (c) => c.hasPage && !c.hasDoc && !c.readOnly }),
  cmd("app.exportAnnotated", t("Export the annotated PDF"), GROUP_PAGE, null, (c) => { c.exportAs("pdf"); }, { when: (c) => c.hasPdf }),
  cmd("app.exportNotesPdf", t("Export the notes as a PDF"), GROUP_PAGE, null, (c) => { c.exportAs("notespdf"); }, { when: (c) => c.hasPage }),
  cmd("app.exportMarkdown", t("Export the notes as Markdown"), GROUP_PAGE, null, (c) => { c.exportAs("markdown"); }, { when: (c) => c.hasPage }),
  cmd("app.downloadPdf", t("Download the PDF file"), GROUP_PAGE, null, (c) => { c.downloadPdf(); }, { when: (c) => c.hasPdf }),

  cmd("app.toggleChat", t("Show or hide the chat"), GROUP_VIEW, null, (c) => { c.toggleChat(); }, { when: (c) => !c.shareMode }),
  cmd("app.toggleComments", t("Show or hide the comments"), GROUP_VIEW, null, (c) => { c.toggleComments(); }, { when: (c) => c.hasPage && c.commentsOn }),
  cmd("app.togglePdf", t("Show or hide the PDF"), GROUP_VIEW, null, (c) => { c.togglePdf(); }, { when: (c) => c.hasPdf }),
  cmd("app.toggleNotes", t("Show or hide the notes"), GROUP_VIEW, null, (c) => { c.toggleNotes(); }, { when: (c) => c.hasPdf }),
  cmd("app.toggleFiles", t("Show or hide the Files window"), GROUP_VIEW, null, (c) => { c.toggleFiles(); }, { when: (c) => !c.shareMode }),
  // Panes (docs/dev/tab_groups.md): the page's place splits once, the open
  // page's tab into a pane of its own on the right, and every tab back in
  // one pane. A phone has one view at a time, so no panes.
  cmd("app.splitRight", t("Split right"), GROUP_VIEW, null, (c) => { c.splitTab("right"); }, { when: (c) => !c.shareMode && !c.phone && c.hasPage && c.groups < 2 }),
  cmd("app.joinGroups", t("Join panes"), GROUP_VIEW, null, (c) => { c.joinGroups(); }, { when: (c) => c.groups > 1 }),

  cmd("app.newPage", t("New page"), GROUP_LIBRARY, null, (c) => { c.newPage(); }, { when: (c) => !c.shareMode }),
  // The file manager's Delete: the pages selected on the home library, after
  // the usual confirmation (the page menu shows the key next to Delete).
  cmd("app.deletePages", t("Delete the selected pages"), GROUP_LIBRARY, "Delete", (c) => {
    if (isTextField(document.activeElement)) return false;
    c.deletePages();
  }, { when: (c) => c.homePicks > 0 }),
  // The deleted pages of the last 30 days, to restore or delete for good.
  cmd("app.recentlyDeleted", t("Recently deleted"), GROUP_LIBRARY, null, (c) => { c.recentlyDeleted(); },
    { when: (c) => c.organize }),
  // Zotero's Quick Copy (docs/dev/citations.md): the in-text citation and
  // the bibliography of the pages selected on the home library, in the
  // list's order, else of the open page, in the Quick Copy format; a
  // viewer copies as an editor does. Zotero's keys in the desktop app
  // alone: a browser keeps Ctrl+Shift+C for its inspector.
  cmd("app.copyCitation", t("Copy citation"), GROUP_LIBRARY, IS_DESKTOP ? "Mod-Shift-a" : null, outsideFields((c) => { c.copyCitations(false); }),
    { when: (c) => c.citePicks > 0 }),
  cmd("app.copyBibliography", t("Copy bibliography"), GROUP_LIBRARY, IS_DESKTOP ? "Mod-Shift-c" : null, outsideFields((c) => { c.copyCitations(true); }),
    { when: (c) => c.citePicks > 0 }),
  cmd("app.import", t("Import…"), GROUP_LIBRARY, null, (c) => { c.importDialog(); }, { when: (c) => !c.shareMode }),
  cmd("app.exportObsidian", t("Export the library as an Obsidian vault"), GROUP_LIBRARY, null, (c) => { c.exportAs("obsidian"); }, { when: (c) => !c.shareMode }),
  cmd("app.exportGamma", t("Export the library as a Gamma backup"), GROUP_LIBRARY, null, (c) => { c.exportAs("gamma"); }, { when: (c) => !c.shareMode }),
  cmd("app.reportProblem", t("Report a problem…"), GROUP_LIBRARY, null, (c) => { c.reportProblem(); }, { when: (c) => !c.shareMode }),

  // Handwriting on the markup strip (docs/dev/handwriting.md "Copy, cut and
  // paste"): the keys every editor gives copy, cut, paste, duplicate and
  // select all, kept to the strip's selection and clipboard by their
  // `when`. A key that arrived in a text field is declined, so Ctrl+C in a
  // caption stays the browser's; the strip's More menu and the selection
  // menu run the same commands.
  cmd("ink.copy", t("Copy handwriting"), GROUP_HANDWRITING, "Mod-c", outsideFields((c) => c.inkCopy()), { edits: true, when: (c) => !!c.inkSelected }),
  cmd("ink.cut", t("Cut handwriting"), GROUP_HANDWRITING, "Mod-x", outsideFields((c) => c.inkCut()), { edits: true, when: (c) => !!c.inkSelected }),
  cmd("ink.paste", t("Paste handwriting"), GROUP_HANDWRITING, "Mod-v", outsideFields((c) => c.inkPaste()),
    { edits: true, when: (c) => !!c.inkOpen && !!c.inkTool && !!c.inkClip && textCollapsed() }),
  cmd("ink.duplicate", t("Duplicate handwriting"), GROUP_HANDWRITING, "Mod-d", outsideFields((c) => c.inkDuplicate()), { edits: true, when: (c) => !!c.inkSelected }),
  cmd("ink.selectAll", t("Select all handwriting on this page"), GROUP_HANDWRITING, "Mod-a", outsideFields((c) => c.inkSelectAll()),
    { edits: true, when: (c) => !!c.inkOpen && !!c.inkTool }),

  // The translated view (docs/dev/translation.md "The button"), as the
  // translate button and its menu have it. Showing the translation of a paper
  // with none translates the page being read, as the button's click does;
  // while a job runs, the rows that start one wait for it.
  cmd("pdf.toggleTranslation", t("Show or hide the translation"), GROUP_PDF, "Mod-Shift-o", (c) => { c.translation.toggle(); },
    { when: (c) => !!c.translation && (c.translation.pages > 0 || !c.translation.running) }),
  cmd("pdf.translatePage", t("Translate this page"), GROUP_PDF, null, (c) => { c.translation.page(); },
    { when: (c) => !!c.translation && !c.translation.running && !c.translation.current }),
  cmd("pdf.translateDocument", t("Translate whole document"), GROUP_PDF, null, (c) => { c.translation.document(); },
    { when: (c) => !!c.translation && !c.translation.running && !c.translation.docDone }),
  // The text highlighters, as the strip's buttons: on (the one armed last,
  // else the first) or off, and the next one; unbound, so a reader binds
  // one with a modifier, which a note being typed into lets through.
  cmd("pdf.textHighlighter", t("Text highlighter on or off"), GROUP_PDF, null, (c) => { c.highlighter.toggle(); },
    { when: (c) => !!c.highlighter }),
  cmd("pdf.nextHighlighter", t("Next text highlighter"), GROUP_PDF, null, (c) => { c.highlighter.next(); },
    { when: (c) => !!c.highlighter }),
  // Mod, not Ctrl: a Mac's Ctrl+click is the right click, so it boxes with ⌘.
  held("pdf.areaDrag", t("Hold to box a region of the PDF"), "Mod"),
  held("pdf.peekOriginal", t("Hold to see the original of a translated page"), "Alt"),
];

// A run declined for a key pressed in a text field or a note's editor (the
// field keeps its own copy and paste, and its Ctrl+Shift+A / C): the
// handwriting commands and the citation copies. From the palette or a
// menu there is no event.
function outsideFields(fn) {
  return (c, e) => {
    if (e && isTextField(e.target)) return false;
    return fn(c);
  };
}
// No text is selected on the page (a paste then belongs to the handwriting,
// not to a selection the browser would replace). True outside a browser.
function textCollapsed() {
  return typeof window === "undefined" || window.getSelection?.()?.isCollapsed !== false;
}
