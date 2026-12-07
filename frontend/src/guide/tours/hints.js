import { T } from "../../shared/i18n/i18n.js";
// Tips (the guide engine's hints): one card beside a control, no dimming,
// "Got it" and gone. Each is a triggered guide with a single step
// (guide/triggers.js), never started by hand. The copy is one plain
// sentence with its reason; `{key:…}` shows a key as caps — a command's
// the way this account has it bound (guide/keys.js). `topic` names the
// Help topic (help/topics/) its Learn more opens, where one fits
// (docs/dev/onboarding.md "Tips").
//
// The first ones are offered at the moments the old tours were: each keeps
// that tour's id at its version, so whoever was offered the tour gets no
// tip. Then synced-folder, and the rest.

// The third highlight of a load: where its note is, and the way back.
export const highlights = {
  id: "highlights",
  version: 1,
  hint: true,
  topic: "highlights",
  requires: { hasPdf: true, editable: true },
  trigger: { event: "highlight.created", count: 3 },
  steps: [{ id: "highlights", anchor: "pdf.highlight", placement: "bottom",
    title: T("Click a highlight to find its note, and click the note to come back here.") }],
};

// The sixth text highlight of a load, from someone who has never turned a
// highlighter on (docs/dev/settings.md "Text highlighters"). Retired once
// one is turned on.
export const highlighters = {
  id: "highlighters",
  version: 1,
  hint: true,
  topic: "highlights",
  requires: { hasPdf: true, editable: true },
  trigger: { event: "highlight.created", match: { kind: "text" }, count: 6, doneOn: { event: "highlighter.armed" } },
  steps: [{ id: "highlighters", anchor: "viewer.highlighter", placement: "right",
    title: T("Turn a highlighter on and every selection is marked at once; {key:Escape} turns it off.") }],
};

// The open PDF was replaced and left highlights to check
// (docs/dev/highlight_relocation.md "In the web app"): the Document menu
// holds Review. Opening a review card retires it.
export const highlightReview = {
  id: "highlight-review",
  version: 1,
  hint: true,
  topic: "highlights",
  requires: { highlightsToReview: true },
  trigger: { doneOn: { event: "review.opened" } },
  steps: [{ id: "highlight-review", anchor: "page.document",
    title: T("Some highlights moved with the new PDF: **Review**, in this menu, checks them one by one.") }],
};

// The first AI reply that cites a passage.
export const citations = {
  id: "citations",
  version: 1,
  hint: true,
  topic: "ai-chat",
  trigger: { event: "chat.cited" },
  steps: [{ id: "citations", anchor: "chat.citation", placement: "top",
    title: T("Click a citation to open the passage it quotes, marked in the PDF.") }],
};

// A table made (/table, or a pasted spreadsheet or html table) as it first
// renders, never one that was there. Its anchor is the
// table just made (anchors.js, pick: "recent").
export const tables = {
  id: "tables",
  version: 2,
  hint: true,
  topic: "notes",
  requires: { onPage: true, editable: true },
  trigger: { event: "table.created" },
  steps: [{ id: "tables", anchor: "notes.table",
    title: T("Click a cell to type in it; **+** adds a row or column, and the corner selects the whole table.") }],
};

// The eighth note of a load, with a mouse: the ⋮⋮ handle drags and opens
// the note's menu (a finger neither drags it nor has a + beside it).
export const notes = {
  id: "notes",
  version: 1,
  hint: true,
  topic: "notes",
  requires: { onPage: true, editable: true, notebookView: false, touch: false },
  trigger: { event: "block.created", count: 8 },
  steps: [{ id: "notes", anchor: "notes.handle", placement: "left",
    title: T("Drag ⋮⋮ to move a note, a step to the right to nest it; click ⋮⋮ for its menu.") }],
};

// The first recording stopped, its card in the notes (docs/dev/recording.md).
// Playing it answers the card.
export const recording = {
  id: "recording",
  version: 1,
  hint: true,
  topic: "recording",
  requires: { editable: true },
  trigger: { event: "recording.stopped", answeredBy: { event: "recording.played" } },
  steps: [{ id: "recording", anchor: "recording.card", placement: "left",
    title: T("Play brings your writing back as you made it; **Transcribe**, in its menu, writes out the words.") }],
};

// The account's first job on the server (an export, a backup, a restore,
// an import): it outlives the dialog and the tab (docs/dev/tasks.md). On a
// phone the tray is a row of the More sheet with no anchor of its own.
export const tasks = {
  id: "tasks",
  version: 1,
  hint: true,
  topic: "tasks",
  requires: { phone: false },
  trigger: { event: "job.started" },
  steps: [{ id: "tasks", anchor: "header.tasks", placement: "bottom",
    title: T("This runs on the server: close the tab if you like, and pick up its file here.") }],
};

// A page or a folder got its first share link, the Share popover showing
// the access it now has.
export const sharing = {
  id: "sharing",
  version: 2,
  hint: true,
  topic: "sharing",
  trigger: { event: "share.created" },
  steps: [{ id: "sharing", anchor: "share.link", placement: "left",
    title: T("Copy the link to send it; below it, choose who may open or edit, and **Stop sharing** turns it off.") }],
};

// The account belongs to a shared workspace: someone added it, often
// without saying so. Opening the account menu, which lists it, answers it.
export const workspaces = {
  id: "workspaces",
  version: 1,
  hint: true,
  topic: "workspaces",
  requires: { sharedWorkspace: true },
  trigger: { answeredBy: { event: "popover.opened", match: { name: "user" } } },
  steps: [{ id: "workspaces", anchor: "header.account", placement: "bottom",
    title: T("You were added to a shared workspace: switch to it from this menu.") }],
};

// A Notability import finished (docs/dev/import_export.md): its card in the
// corner, the View menu that started it closed.
export const notability = {
  id: "notability",
  version: 1,
  hint: true,
  topic: "import-export",
  requires: { phone: false, guest: false },
  trigger: { event: "import.finished", match: { source: "notability" } },
  steps: [{ id: "notability", anchor: null,
    title: T("Your Notability handwriting stays live here, and Export → **Notability** sends a page back as a .note.") }],
};

// A new synced folder's files were chosen (Choose files' first Save,
// docs/dev/work_folders.md "The tracking dialog"); its first round follows,
// and its page shows the listing.
export const syncedFolder = {
  id: "synced-folder",
  version: 1,
  hint: true,
  topic: "synced-folders",
  trigger: { event: "track.saved", match: { fresh: true } },
  steps: [{ id: "synced-folder", anchor: "explorer.tree", placement: "top",
    title: T("Each file you ticked is a page now, kept in step with its file on disk.") }],
};

// Version 2: Tab, not Enter, accepts a \command suggestion (October 2026),
// so people who saw the first wording hear it again.
export const mathKeys = {
  id: "math-keys",
  version: 2,
  hint: true,
  topic: "notes",
  trigger: { event: "math.previewed" },
  steps: [{ id: "math-keys", anchor: "editor.mathPreview", placement: "top", title: T("{key:Tab} accepts a suggestion, or jumps to the next { }; {key:\\} looks up a symbol.") }],
};

// Enter broke a line in a note that has text, on an account whose Enter
// makes a new line (Settings → Reading & editing › Notes; the default makes a note): which
// key makes a note there is not obvious. Retired once the user has made a
// note with the right key.
export const newNoteKey = {
  id: "new-note-key",
  version: 1,
  hint: true,
  topic: "notes",
  requires: { enterNewBlock: false, editable: true },
  trigger: { event: "note.lineBreak", doneOn: { event: "block.created" } },
  steps: [{ id: "new-note-key", anchor: "notes.editor", placement: "left",
    title: T("{key:Shift-Enter} starts a new note; {key:Tab} nests it under the one above.") }],
};

// The / menu came up: opening it is already the intent, so the hint comes
// with it.
export const slashMenu = {
  id: "slash-menu",
  version: 1,
  hint: true,
  topic: "notes",
  trigger: { event: "slash.opened" },
  steps: [{ id: "slash-menu", anchor: "editor.slashMenu", placement: "right",
    title: T("Keep typing to filter: `/eq` for an equation, `/red` for colour.") }],
};

// The Paste as chooser: where "Copy link to block" pays off.
export const pasteAs = {
  id: "paste-as",
  version: 1,
  hint: true,
  topic: "page-links",
  trigger: { event: "paste.offered" },
  steps: [{ id: "paste-as", anchor: "editor.pasteAs", placement: "right",
    title: T("Choose how it lands; a block link can become a live **Synced block**.") }],
};

// The @ menu: people and pages, and reminders, whose dates are English words.
export const mentions = {
  id: "mentions",
  version: 1,
  hint: true,
  topic: "page-links",
  trigger: { event: "mention.opened" },
  steps: [{ id: "mentions", anchor: "editor.mentionMenu", placement: "right",
    title: T("Mention a page or a person, or type `@fri 3pm` for a reminder.") }],
};

// A picture, table or diagram selected in the notes: its menu is a
// right-click away (a long press on a touch screen, where this copy would
// be wrong, so not there).
export const objects = {
  id: "objects",
  version: 1,
  hint: true,
  topic: "notes",
  requires: { editable: true, touch: false },
  trigger: { event: "object.selected" },
  steps: [{ id: "objects", anchor: "notes.object", placement: "top",
    title: T("Right-click it to edit its source, move it or delete it.") }],
};

export const blockRefs = {
  id: "block-refs",
  version: 1,
  hint: true,
  topic: "page-links",
  trigger: { event: "ref.search" },
  steps: [{ id: "block-refs", anchor: "editor.refSearch", placement: "right", title: T("Pick one to link it here; start with `![[` to embed it instead.") }],
};

// Offered on the fourth trip back to the library in one sitting, unless the
// palette has been used already — never on the phone layout, where Home is
// the bottom bar's Library tab and there is no keyboard shortcut to teach.
export const quickOpen = {
  id: "quick-open",
  version: 1,
  hint: true,
  requires: { phone: false },
  trigger: { event: "home.opened", count: 4, doneOn: { event: "palette.opened" } },
  steps: [{ id: "quick-open", anchor: "header.home", placement: "bottom", title: T("{key:app.quickOpen} jumps to any page without going home.") }],
};

// Offered after the first link jump (a citation, a page link, a chat
// citation): Back returns to the exact spot. Retired silently once the user
// has gone back on their own.
export const back = {
  id: "back",
  version: 1,
  hint: true,
  topic: "reading",
  trigger: { event: "nav.pushed", doneOn: { event: "nav.back" } },
  steps: [{ id: "back", anchor: "header.back", placement: "bottom", title: T("Back, or {key:app.back}, returns you to the same spot.") }],
};

// A clone conflict's versions came up (the block chip's popover, the sync
// pill's list): one calm sentence beside the choice — true for the merged
// three-column case and the diverged two-column one alike.
export const conflicts = {
  id: "conflicts",
  version: 1,
  hint: true,
  topic: "workspaces",
  trigger: { event: "conflict.shown" },
  steps: [{ id: "conflicts", anchor: "merge.versions", placement: "left", title: T("Nothing was lost: pick the version to keep, then Apply.") }],
};

export const folders = {
  id: "folders",
  version: 1,
  hint: true,
  topic: "folders-labels",
  requires: { view: "home", unfiledLibrary: true },
  trigger: {},
  steps: [{ id: "folders", anchor: "home.listing", placement: "bottom", title: T("File pages into folders: right-click one, then Move to folder.") }],
};

// iPad and iPhone Safari: the installed app gets the whole screen.
export const install = {
  id: "install",
  version: 1,
  hint: true,
  requires: { installable: true },
  trigger: {},
  steps: [{ id: "install", anchor: null, title: T("For full screen, tap Share, then Add to Home Screen.") }],
};

// The first time the assistant asks before a change: four answers whose
// differences matter, and the one that is easy to miss (a declined call can
// say what to do instead). A card, not a tour — answering it takes the
// anchor away (docs/dev/ai.md, "Asking before a call").
export const approvals = {
  id: "approvals",
  version: 3,
  hint: true,
  topic: "library-agent",
  trigger: { event: "approval.shown" },
  steps: [{ id: "approvals", anchor: "chat.approval", placement: "top",
    title: T("Allow once or for this chat; Don't allow can suggest another way.") }],
};

// A page with the user's own work on it, the moment they open the menu that
// holds Export — the row is only on screen while that menu is, so the hint
// comes with it rather than on the highlight that earned it.
export const exportPage = {
  id: "export-page",
  version: 1,
  hint: true,
  topic: "import-export",
  requires: { onPage: true, annotatedPage: true },
  trigger: { event: "popover.opened", match: { name: "menu" } },
  steps: [{ id: "export-page", anchor: "page.export", placement: "left",
    title: T("Export the PDF with your highlights drawn on it, or Markdown.") }],
};

// This workspace has an offline copy or a publication, so it carries a sync
// pill: one calm sentence about it before a conflict ever makes it loud.
export const cloneSync = {
  id: "clone-sync",
  version: 1,
  hint: true,
  topic: "workspaces",
  requires: { clonedWorkspace: true },
  trigger: {},
  steps: [{ id: "clone-sync", anchor: "sync.pill", placement: "bottom",
    title: T("This workspace syncs with a copy: the pill shows what's pending and opens its log.") }],
};

// The first paper fetched from an address, where this browser has no Gamma
// Connector (shared/lib/connector.js asked it): the extension is the
// browser's half of that job — it saves from the tab you are already on,
// and lends the server your journal sign-ins for the PDFs it cannot get by
// itself. Never in the desktop app, whose Connector would live in the
// system browser, out of this page's reach.
export const connector = {
  id: "connector",
  version: 1,
  hint: true,
  topic: "add-papers",
  requires: { connectorHere: false, editable: true },
  trigger: { event: "paper.fetched" },
  steps: [{ id: "connector", anchor: "header.add", placement: "bottom",
    title: T("**Gamma Connector** (`gammapdf.com/connector`) gets paywalled papers with your own journal sign-ins.") }],
};

// A setting that travels with the account was just changed, on a server
// that offers Gamma Cloud sign-in to an account that has not linked one:
// linking is what carries these settings to the user's other Gamma servers,
// and what lets it publish pages for free.
export const cloudAccount = {
  id: "cloud-account",
  version: 1,
  hint: true,
  topic: "cloud-sync",
  requires: { cloudLinkable: true, prefsChanged: true },
  trigger: {},
  steps: [{ id: "cloud-account", anchor: "header.account", placement: "bottom",
    title: T("Link **Gamma Cloud** (Settings → Account & sync) to take settings to your other servers and publish pages for free.") }],
};

// A window closed with its × (desktop): it waits in the View menu, and a
// page without a layout of its own keeps it closed. Retired without showing
// if the user brings one back by themselves first; opening View answers the
// card, which would otherwise cover the menu's Windows rows.
export const windowClosed = {
  id: "window-closed",
  version: 1,
  hint: true,
  topic: "windows-tabs",
  requires: { phone: false },
  trigger: { event: "window.closed", doneOn: { event: "window.shown" },
    answeredBy: { event: "popover.opened", match: { name: "menu" } } },
  steps: [{ id: "window-closed", anchor: "header.view", placement: "bottom",
    title: T("Closed windows wait in **View**: tick one to bring it back.") }],
};

// The native app's own server bar, hidden by the shell itself (its chevron,
// or ⌘⇧B on the iPad and Ctrl+Shift+B on Android): nothing of the shell is
// on screen then, so the way back is the View menu's Server bar row — the
// More sheet's on a phone and on an iPad held upright, which the card points
// at instead (`phoneAnchor`). Retired without showing if the bar comes back
// by itself; opening that menu answers the card, which would otherwise cover
// the row it names.
export const shellBar = {
  id: "shell-bar",
  version: 1,
  hint: true,
  trigger: { event: "shellBar.hidden", doneOn: { event: "shellBar.shown" },
    answeredBy: { event: "popover.opened", match: { name: ["menu", "user"] } } },
  steps: [{ id: "shell-bar", anchor: "header.view", phoneAnchor: "header.account", placement: "bottom",
    title: T("The server bar waits in this menu: **Server bar** brings it back.") }],
};

// The first New chat that kept a conversation: where it went, and the
// Alt+click that throws one away instead. Opening History answers it.
export const newChat = {
  id: "new-chat",
  version: 1,
  hint: true,
  topic: "ai-chat",
  trigger: { event: "chat.archived", match: { discard: false },
    answeredBy: { event: "popover.opened", match: { name: "chathistory" } } },
  steps: [{ id: "new-chat", anchor: "chat.history", placement: "bottom",
    title: T("Your last conversation is in **History**; {key:Alt}+click **+** to discard one instead.") }],
};

// The first message that took the whole PDF with it: figures count, and so
// do the tokens.
export const pdfSwitch = {
  id: "pdf-switch",
  version: 1,
  hint: true,
  topic: "ai-chat",
  trigger: { event: "chat.sent", match: { pdf: true } },
  steps: [{ id: "pdf-switch", anchor: "chat.pdfSwitch", placement: "top",
    title: T("The whole PDF goes with each message, figures too; toggle **PDF** to send its text only.") }],
};

// The first reply that changed the library or the notes: each change can be
// taken back, which is what makes "Allow" comfortable.
export const assistantChanges = {
  id: "assistant-changes",
  version: 1,
  hint: true,
  topic: "library-agent",
  trigger: { event: "chat.changed" },
  steps: [{ id: "assistant-changes", anchor: "chat.changes", placement: "top",
    title: T("Every change it made is listed here, each with its own undo.") }],
};

// Handwriting selected: what the box and its handles do.
export const inkSelection = {
  id: "ink-selection",
  version: 1,
  hint: true,
  topic: "handwriting",
  requires: { editable: true },
  trigger: { event: "ink.selected" },
  steps: [{ id: "ink-selection", anchor: "ink.selection", placement: "bottom",
    title: T("Drag to move it; the handles resize and rotate, and {key:Shift} snaps to 15°.") }],
};

// A paper whose details nothing has confirmed (the ⓘ button's red "!"),
// with the button on screen. Opening it answers the card.
export const paperDetails = {
  id: "paper-details",
  version: 1,
  hint: true,
  topic: "reading",
  requires: { unverifiedMeta: true, editable: true },
  trigger: { answeredBy: { event: "popover.opened", match: { name: "meta" } } },
  steps: [{ id: "paper-details", anchor: "page.metadata", placement: "bottom",
    title: T("The **!** means unchecked details: open it to fix them and pin a cite key.") }],
};

// A folder's bibliography in the Export dialog: the link that keeps an
// Overleaf project's .bib in step with the folder.
export const bibLink = {
  id: "bib-link",
  version: 1,
  hint: true,
  topic: "import-export",
  trigger: { event: "bibtex.shown", match: { folder: true } },
  steps: [{ id: "bib-link", anchor: "transfer.bibLink", placement: "top",
    title: T("**Keep this .bib up to date** gives Overleaf a link that follows the folder.") }],
};

// The third Ctrl+P of a load: the same box runs every command, the unbound
// ones (the window toggles among them) included. Retired once the command
// palette has been found.
export const commandPalette = {
  id: "command-palette",
  version: 1,
  hint: true,
  topic: "keyboard",
  requires: { phone: false },
  trigger: { event: "palette.opened", count: 3, doneOn: { event: "commands.opened" } },
  steps: [{ id: "command-palette", anchor: "palette.input", placement: "bottom",
    title: T("Type `>` here, or press {key:app.commandPalette}, to run any command.") }],
};

// A later visit of someone who finished the first tour: Settings, which no
// guide points into (it has no anchors), is a key away. Opening the account
// menu, which holds Settings…, answers the card.
export const settings = {
  id: "settings",
  version: 1,
  hint: true,
  requires: { firstRunDone: true, phone: false },
  trigger: { answeredBy: { event: "popover.opened", match: { name: "user" } } },
  steps: [{ id: "settings", anchor: "header.account", placement: "bottom",
    title: T("{key:app.settings} opens Settings: theme, language, keys and smooth scrolling.") }],
};

// The fourth tab of a load: a tab pins from its right-click menu, in the
// strip or to the library. Opening that menu answers the card.
// Version 2: a tab's menu also puts its page beside this one (Split right,
// November 2026), so people who saw the first wording hear it again.
export const tabs = {
  id: "tabs",
  version: 2,
  hint: true,
  topic: "windows-tabs",
  requires: { phone: false },
  trigger: { event: "tab.opened", count: 4, answeredBy: { event: "tab.menu" } },
  steps: [{ id: "tabs", anchor: "header.tabs", placement: "bottom",
    title: T("Right-click a tab to pin it, or **Split right** to see its page beside this one.") }],
};

// The Files window came up (the View menu, the palette): the library's
// folders and the synced folders' files in one tree, and Ctrl+P finds a
// file by its name too (docs/dev/work_folders.md "The Files window").
// The phone shows it over the page, with no grip to point at.
export const filesWindow = {
  id: "files-window",
  version: 1,
  hint: true,
  topic: "synced-folders",
  requires: { phone: false },
  trigger: { event: "window.shown", match: { id: "files" } },
  steps: [{ id: "files-window", anchor: "files.grip", placement: "left",
    title: T("Your folders and synced folders in one tree; {key:app.quickOpen} finds a file by name too.") }],
};

// The first suggestion drawn where it landed with its buttons, a person's
// edit or an AI's made in Reviewing (docs/dev/ai.md "Reviewing
// changes"): its ✓ and ✗ decide it. The approvals hint has the asking kind.
export const noteReview = {
  id: "note-review",
  version: 4,
  hint: true,
  topic: "editing-modes",
  requires: { editable: true },
  trigger: { event: "note.aiChange" },
  steps: [{ id: "note-review", anchor: "notes.review", placement: "bottom",
    title: T("In Reviewing mode edits are suggestions, yours, a collaborator's or the AI's: **✓** accepts one, **✗** rejects it.") }],
};

// A picture put on a PDF page or a sheet (docs/dev/pictures.md "Adding a
// picture"): it comes selected, with its bar.
export const pictures = {
  id: "pictures",
  version: 1,
  hint: true,
  requires: { editable: true },
  trigger: { event: "picture.placed" },
  steps: [{ id: "pictures", anchor: "picture.toolbar", placement: "top",
    title: T("Drag the picture to move it; its bar crops, flips, layers or locks it.") }],
};

// Writing a comment where an agent can be asked (docs/dev/local_agents.md
// "A comment sent to an agent"): the tick under the field is how. Retired
// once a comment has asked one.
export const sendToAgent = {
  id: "send-to-agent",
  version: 1,
  hint: true,
  topic: "agent-comments",
  requires: { guest: false },
  trigger: { event: "comment.agentOffered", doneOn: { event: "comment.created", match: { agent: true } } },
  steps: [{ id: "send-to-agent", anchor: "comments.sendTo", placement: "bottom",
    title: T("Tick **Send to**, and the agent works on your comment and answers in the thread.") }],
};

// In the order they win a moment two of them could take: the third
// highlight's before the sixth text highlight's.
export default [highlights, highlighters, highlightReview, citations, sharing, tables, notes, recording, tasks, workspaces,
  notability, syncedFolder,
  mathKeys, blockRefs, quickOpen, back, conflicts, folders, install, approvals, exportPage,
  cloneSync, connector, cloudAccount, windowClosed, shellBar, newChat, pdfSwitch, assistantChanges, inkSelection,
  newNoteKey, slashMenu, pasteAs, mentions, objects, paperDetails, bibLink, commandPalette, settings, tabs, filesWindow,
  noteReview, pictures, sendToAgent];
