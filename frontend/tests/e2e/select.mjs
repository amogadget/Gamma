// Which browser-suite groups a change needs (docs/dev/debugging.md): the
// groups themselves, and RULES mapping every source path to the groups that
// can break when it changes. `npm run e2e -- --changed` runs the groups the
// working tree's changes select; tests/e2eSelect.test.mjs keeps every source
// file matched by a rule other than the fallback, so a new module forces a
// decision instead of silently selecting nothing.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SCENARIOS = path.join(ROOT, "frontend", "tests", "e2e", "scenarios");

// Longest first, so the long ones never start last. `s` is the seconds a
// group took in CI (3 workers on the runner's 4 cores; its log's
// "── <group>  (N s" lines): the queue order, and what --shard balances.
// A group must not need another group's data: scenarios that hand data
// along share a group (notes → pdf → share).
export const GROUPS = [
  { id: "notes-pdf-share", files: ["notes.mjs", "pdf.mjs", "share.mjs"], s: 425 },
  { id: "settings", files: ["settings.mjs"], s: 345 },
  { id: "local-agents", files: ["localAgents.mjs"], s: 198 },
  { id: "remote-chat", files: ["remoteChat.mjs"], s: 185 },
  { id: "ink", files: ["ink.mjs"], s: 175 },
  { id: "chat-navigation", files: ["chatNavigation.mjs"], s: 153 },
  { id: "transfers", files: ["transfers.mjs"], s: 153 },
  { id: "ink-editing", files: ["inkEditing.mjs"], s: 152 },
  { id: "touch", files: ["touch.mjs"], s: 133 },
  // measured alone (one worker) after the Help rework, not yet from CI
  { id: "guide", files: ["guide.mjs"], s: 122 },
  { id: "pictures", files: ["pictures.mjs"], s: 116 },
  { id: "translation", files: ["translation.mjs"], s: 111 },
  { id: "ipad", files: ["ipad.mjs"], s: 103 },
  { id: "textbox", files: ["textBoxes.mjs"], s: 91 },
  { id: "remote-asks", files: ["remoteAsks.mjs"], s: 88 },
  { id: "comments", files: ["comments.mjs"], s: 87 },
  { id: "cloud-sign-in", files: ["cloudSignIn.mjs"], s: 85 },
  // measured alone (one worker) after the Help rework, not yet from CI
  { id: "triggered-guide", files: ["triggeredGuide.mjs"], s: 81 },
  { id: "motion", files: ["motion.mjs"], s: 77 },
  { id: "sub-pages", files: ["subPages.mjs"], s: 68 },
  { id: "zotero-link", files: ["zotero-link.mjs"], s: 67 },
  // measured alone (one worker), not yet from CI: it grew to 25 steps and two more servers
  { id: "scan-layer", files: ["scanLayer.mjs"], s: 66 },
  { id: "pdf-load", files: ["pdfload.mjs"], s: 65 },
  { id: "collab", files: ["collab.mjs"], s: 59 },
  { id: "files", files: ["files.mjs"], s: 54 },
  { id: "android", files: ["android.mjs"], s: 52 },
  { id: "viewers", files: ["viewers.mjs"], s: 50 },
  // estimated, not yet measured in CI
  { id: "help", files: ["help.mjs"], s: 50 },
  { id: "computers", files: ["computers.mjs"], s: 46 },
  { id: "work-folders", files: ["workFolders.mjs"], s: 44 },
  { id: "vaults", files: ["vaults.mjs"], s: 42 },
  { id: "https", files: ["https.mjs"], s: 42 },
  { id: "quick-open", files: ["quickOpen.mjs"], s: 41 },
  { id: "tab-groups", files: ["tabGroups.mjs"], s: 42 },
  { id: "publish", files: ["publish.mjs"], s: 37 },
  { id: "pdf-touch", files: ["pdfTouch.mjs"], s: 34 },
  { id: "inbox", files: ["inbox.mjs"], s: 33 },
  { id: "diagrams", files: ["diagrams.mjs"], s: 31 },
  { id: "explorer", files: ["explorer.mjs"], s: 31 },
  { id: "text-anchors", files: ["textAnchors.mjs"], s: 30 },
  { id: "auth", files: ["auth.mjs"], s: 28 },
  { id: "block-properties", files: ["blockProperties.mjs"], s: 28 },
  { id: "text-search", files: ["textSearch.mjs"], s: 28 },
  { id: "notebooks", files: ["notebooks.mjs"], s: 27 },
  { id: "recording", files: ["recording.mjs"], s: 27 },
  { id: "pen", files: ["pen.mjs"], s: 25 },
  { id: "review", files: ["review.mjs"], s: 25 }, // measured in a run of three workers, not yet from CI
  { id: "mentions", files: ["mentions.mjs"], s: 24 },
  { id: "chat-skills", files: ["chatSkills.mjs"], s: 24 },
  { id: "collab-soak", files: ["collabSoak.mjs"], s: 23 },
  { id: "ink-shapes", files: ["inkShapes.mjs"], s: 23 },
  { id: "folders", files: ["folders.mjs"], s: 23 },
  { id: "remote-work", files: ["remoteWork.mjs"], s: 22 },
  { id: "ink-zoom", files: ["inkZoom.mjs"], s: 22 },
  { id: "ink-ai", files: ["inkAi.mjs"], s: 21 },
  // measured in a run of three workers, not yet from CI
  { id: "citations", files: ["citations.mjs"], s: 20 },
  { id: "mcp", files: ["mcp.mjs"], s: 19 },
  // measured alone (one worker) after the Help rework, not yet from CI
  { id: "contextual-guide", files: ["contextualGuide.mjs"], s: 18 },
  { id: "note-mentions", files: ["noteMentions.mjs"], s: 17 },
  { id: "mirror", files: ["mirror.mjs"], s: 15 },
  { id: "trash", files: ["trash.mjs"], s: 14 },
  { id: "standby", files: ["standby.mjs"], s: 8 },
  { id: "i18n", files: ["i18n.mjs"], s: 7 },
];

// The groups of `ids` that shard k of n runs: each group, longest first,
// goes to the shard with the least time so far, so the shards end close
// together. Every shard computes the same split.
export function shardOf(ids, k, n) {
  const time = Object.fromEntries(GROUPS.map((g) => [g.id, g.s]));
  const load = Array(n).fill(0);
  const mine = new Set();
  for (const id of [...ids].sort((a, b) => time[b] - time[a])) {
    const i = load.indexOf(Math.min(...load));
    load[i] += time[id];
    if (i === k - 1) mine.add(id);
  }
  return ids.filter((id) => mine.has(id));
}

const ALL = "all";
const GUIDES = ["guide", "contextual-guide", "triggered-guide"];
const CHAT = ["chat-navigation", "mentions", "chat-skills", "contextual-guide", "triggered-guide", "notes-pdf-share", "touch"];
// every group that opens a PDF in the viewer
const PDF_VIEW = ["notes-pdf-share", "translation", "scan-layer", "pdf-load", "pdf-touch", "ink", "ink-editing", "ink-shapes", "ink-zoom", "pen", "textbox", "pictures", "collab", "comments", "files", "transfers", "touch", "zotero-link", "citations", ...GUIDES];
const EXPORTS = ["transfers", "files", "ink", "diagrams"];
// what a change to the handwriting (src/ink/) can break: a text box's menu and a
// picture's are placed and labelled by the ink layer's helpers; ipad, android: the host
// claim path; comments: a press with a pen or the Text tool armed leaves a margin card alone;
// ink-ai: the selection menu's Convert, its requests and the edits their answers make
const INK = ["ink", "ink-editing", "ink-shapes", "ink-zoom", "ink-ai", "pen", "pdf-touch", "triggered-guide", "notebooks", "textbox", "pictures", "touch", "ipad", "android", "comments"];
// what a page surface carries (ink, text boxes and pictures) and the tool strip, whose anchors the ink tour uses;
// ink-ai: Convert to text places a text box
const MARKUP = ["ink", "ink-editing", "ink-shapes", "ink-zoom", "ink-ai", "pen", "pdf-touch", "triggered-guide", "notebooks", "textbox", "pictures", "touch", "comments"];
// what the notes' editor (src/editor/) can break (text-search: a note's line link is a pill;
// text-anchors: a text range's row, its dot and its title)
const EDITOR = ["notes-pdf-share", "sub-pages", "diagrams", "files", "collab", "comments", "transfers", "mcp", "guide", "triggered-guide", "textbox", "pictures", "touch", "zotero-link", "block-properties", "text-search", "text-anchors"];

// [glob, groups], first match wins. `**` spans folders, `*` stays in one.
// ALL is for what every scenario goes through (the app shell, shared UI,
// sign-in, block storage and the page's write path); [] for what the browser
// suite never loads.
export const RULES = [
  ["**/*.md", []],
  // the suite itself: a scenario file selects its group and every scenario importing it (see scenarioImporters)
  ["frontend/tests/e2e/select.mjs", []],
  ["frontend/tests/e2e/latexEditor.mjs", []], // its own runner: npm run e2e:latex
  ["frontend/tests/e2e/harness.mjs", ALL],
  ["frontend/tests/e2e/webkit.mjs", ALL],
  ["frontend/tests/e2e/run.mjs", ALL],
  ["frontend/tests/e2e/**", []],
  ["frontend/tests/**", []],
  ["frontend/tools/**", []],

  ["frontend/src/shared/i18n/locales/**", ["i18n", "settings"]],
  ["frontend/src/shared/illustrations/**", GUIDES],
  ["frontend/src/shared/**", ALL],
  ["frontend/src/app/**", ALL],
  // the panes a document of another format than PDF gets (the code view, the picture, the player,
  // the file pane; docs/dev/documents.md "Viewers"): a work folder's files are pages of theirs, a
  // tab group's pane reads one, a share's visitor sees one (the share steps are notes-pdf-share's);
  // text-search: a line link marks its line in the code view; text-anchors: the ranges drawn in it,
  // its selection's popup and its comment column
  ["frontend/src/documents/viewers/**", ["viewers", "work-folders", "tab-groups", "notes-pdf-share", "text-search", "text-anchors"]],
  ["frontend/src/documents/**", ALL], // the document a page carries decides its layout
  // the tab groups' pure model and the read view of a page in a group that is not live
  // (viewers: a code view read in a pane)
  ["frontend/src/workspace/tabLayout.js", ["tab-groups"]],
  ["frontend/src/workspace/stripGroups.js", ["tab-groups"]], // the strip groups' rules (strip groups step)
  ["frontend/src/workspace/PagePane.jsx", ["tab-groups", "viewers"]],
  ["frontend/src/workspace/**", ALL], // the frames every page stands in
  ["frontend/src/main.jsx", ALL],
  // the guide opens Help (its finish card) and Help starts the guide's tours
  ["frontend/src/guide/**", [...GUIDES, "help"]],
  // the Help panel, its store, its topics and its (?), and the clips a tour's card plays too
  ["frontend/src/help/**", ["help", ...GUIDES]],
  // the handwriting state App composes (docs/dev/handwriting.md "Client"): a
  // file on collab's paths (the ink-live socket, the build fence, the save)
  // or on the player's (Play disarms the strip, clears the lasso, stops a
  // group's replay, lists the page's ink groups) selects that group too;
  // an owner's pure parts select its groups (inkEdits.js: both owners')
  ["frontend/src/ink/inkLive.js", [...INK, "collab"]], // collab.mjs holds the ink-live steps
  ["frontend/src/ink/useInkLive.js", [...INK, "collab"]],
  ["frontend/src/ink/buildFence.js", [...INK, "collab"]], // the socket hello's build
  ["frontend/src/ink/inkSaver.js", [...INK, "collab"]], // the save marks live strokes saved (collab's drop step)
  ["frontend/src/ink/useInkSave.js", [...INK, "collab"]],
  ["frontend/src/ink/useInkDocument.js", [...INK, "collab", "recording"]], // applyInk's live drop, a group's replay stop
  ["frontend/src/ink/inkHistory.js", [...INK, "collab", "recording"]], // collab's drop is an undo before the save
  ["frontend/src/ink/inkEdits.js", [...INK, "collab", "recording"]], // a recorded or shared stroke's group block
  ["frontend/src/ink/useInkStrip.js", [...INK, "recording"]], // Play disarms through it
  ["frontend/src/ink/stripState.js", [...INK, "recording"]],
  ["frontend/src/ink/useInkSelection.js", [...INK, "recording"]], // Play clears the lasso through it
  ["frontend/src/ink/selectionEdits.js", [...INK, "recording"]],
  ["frontend/src/ink/useInkSurfaces.js", [...INK, "recording"]], // the player's ink groups
  ["frontend/src/ink/inkSurfaces.js", [...INK, "recording"]],
  ["frontend/src/ink/inkReview.js", [...INK, "review"]], // what a suggestion did to a drawing
  ["frontend/src/ink/**", INK], // inkCommands.js too: the commands' keys are ink-editing's and ipad's steps
  ["frontend/src/markup/usePictures.js", [...MARKUP, "ipad"]], // the images the iPad app is handed go through its placeInView
  // a suggestion's frame on a PDF page or a page of paper (the chat's highlight, an MCP connection's text box)
  ["frontend/src/markup/ReviewLayer.jsx", [...MARKUP, "chat-navigation", "mcp", "review"]],
  ["frontend/src/markup/**", MARKUP],
  ["frontend/src/notebook/**", ["notebooks", "textbox", "pictures", "touch"]],
  // the replay store every handwriting replay and a recording's player run on
  ["frontend/src/replay/**", ["ink", "ink-editing", "notebooks", "recording"]],
  ["frontend/src/recording/**", ["recording"]],
  // the row control, the thread popover, the Comments window, the page's threads over the socket;
  // local-agents: the byline of a reply an agent on this computer wrote, a comment sent to it and its
  // thread's chip; text-anchors: the code view's column and badges, a thread's place after its file
  // changed; remote-chat: a comment sent to the agent of the computer that keeps the folder
  ["frontend/src/comments/**", ["comments", "collab", "inbox", "work-folders", "local-agents", "text-anchors", "remote-chat"]],
  // the bell, its panel and the jumps (a thread's opens through comments/)
  ["frontend/src/inbox/**", ["inbox", "work-folders"]],
  ["frontend/src/pdf/**", PDF_VIEW],
  // (a text box's editor and read mode are the notes')
  // the "N pages inside" panel and the crumbs over a sub-page's title (/page makes one in notes)
  ["frontend/src/editor/SubPagesPanel.jsx", ["sub-pages", "notes-pdf-share"]],
  ["frontend/src/editor/PageCrumbs.jsx", ["sub-pages", "notes-pdf-share", "explorer"]],
  // the @ menu and its chips (the reminders are App's, under app/**); remote-chat: the agent row and
  // chip of the computer that keeps the folder
  ["frontend/src/editor/mentions.js", ["note-mentions", "notes-pdf-share", "remote-chat"]],
  ["frontend/src/editor/MentionMenu.jsx", ["note-mentions", "notes-pdf-share", "inbox", "remote-chat"]],
  // the @ menu's state and keys, a note row's and a comment field's
  ["frontend/src/editor/useMentionMenu.js", ["note-mentions", "notes-pdf-share", "comments", "inbox"]],
  // a note's link by path, opened through the work folder it is in (the e2e explorer group)
  ["frontend/src/editor/PathLink.jsx", ["sub-pages", "notes-pdf-share", "explorer"]],
  ["frontend/src/editor/pathLinkContext.js", ["sub-pages", "notes-pdf-share", "explorer"]],
  // the page header's Editing / Reviewing button and a suggestion's ✓ and ✗, which draw the chat's
  // and an MCP connection's changes
  ["frontend/src/editor/ReviewMode.jsx", [...EDITOR, "chat-navigation", "review"]],
  ["frontend/src/editor/ReviewButtons.jsx", [...EDITOR, "chat-navigation", "review"]],
  // the pages the account set to Reading: the header's third choice, the page locked for its writer, a
  // chat row's Undo held on one, the PDF popup's read tools (review)
  ["frontend/src/editor/pageReading.js", [...EDITOR, "chat-navigation", "review"]],
  ["frontend/src/editor/**", EDITOR],
  // the account's models for each task and the model menu: the chat's model chip, Settings → AI → Models,
  // Translate with, and the model the translation and handwriting requests go to
  ["frontend/src/ai/**", [...CHAT, "settings", "translation", "ink-ai", "local-agents", "remote-chat"]],
  // skills in the chat (docs/dev/skills.md): the "/" menu's pure pieces and the catalog every composer reads
  // (local-agents: a skill turn to Codex; settings: the Skills pane tells the catalog of its writes)
  ["frontend/src/chat/skills.js", [...CHAT, "local-agents"]],
  ["frontend/src/chat/useSkills.js", [...CHAT, "local-agents", "settings"]],
  // the composer and its "@" and "/" pickers, Gamma AI's and the computer side's
  ["frontend/src/chat/ComposerPicker.jsx", [...CHAT, "local-agents", "remote-chat"]],
  ["frontend/src/chat/ChatComposerInput.jsx", [...CHAT, "local-agents", "remote-chat"]],
  // the chat's computer side: the strip, a turn of the agent on this computer, Stop, New chat and History
  // (remote-chat: the same on another server's page, run on the computer that keeps the work folder;
  // remote-asks: what it asks there, said to wait on that computer, no card)
  ["frontend/src/chat/computer/**", ["local-agents", "remote-chat", "remote-asks"]],
  // the agents the chat, the comment fields and Settings list, and the chip that picks one
  // (remote-chat: the agent a comment names on another server's page)
  // (review: a suggestion's author named, a person's or the viewer's)
  ["frontend/src/chat/agents.js", [...CHAT, "local-agents", "remote-chat", "remote-asks", "review"]],
  ["frontend/src/chat/useLocalAgents.js", [...CHAT, "local-agents", "settings"]],
  ["frontend/src/chat/AgentPicker.jsx", [...CHAT, "local-agents", "remote-chat", "remote-asks"]],
  // an agent's icon: the picker's and History's, and the avatar of what an agent wrote (a comment, an
  // Inbox item, a highlight's row)
  ["frontend/src/chat/agentIcons.js", [...CHAT, "comments", "inbox", "local-agents", "remote-chat", "remote-asks"]],
  ["frontend/src/chat/ModelChip.jsx", [...CHAT, "local-agents", "settings"]],
  ["frontend/src/shared/ui/StopSlider.jsx", ["chat-navigation", "local-agents", "settings"]],
  ["frontend/src/shared/ui/stopSlider.css", ["chat-navigation", "local-agents", "settings"]],
  // the picker of that side; text-anchors: a selection of lines as the chat's chip
  ["frontend/src/chat/ChatDock.jsx", [...CHAT, "ink-zoom", "text-search", "text-anchors", "local-agents", "remote-chat", "remote-asks"]],
  // the one transcript, its cards and History, which draw a computer agent's conversation as Gamma AI's
  ["frontend/src/chat/ChatTranscript.jsx", [...CHAT, "ink-zoom", "text-search", "text-anchors", "local-agents", "remote-chat", "remote-asks"]],
  ["frontend/src/chat/ApprovalCard.jsx", [...CHAT, "local-agents", "remote-asks"]],
  ["frontend/src/chat/AgentChanges.jsx", [...CHAT, "local-agents", "remote-chat"]],
  ["frontend/src/chat/ChatHistoryPop.jsx", [...CHAT, "local-agents", "remote-chat"]],
  // the page's suggestions, anyone's, as the notes and the page's layers draw them, and the account's mode
  // (mcp: a connection's drawn where they land; review: a person's and a collaborator's)
  ["frontend/src/chat/noteReview.js", [...CHAT, "ink-zoom", "text-search", "text-anchors", "remote-chat", "mcp", "review"]],
  // ink-zoom: a selection's Transcribe reaches the chat's request; text-search: a reply's line link;
  // text-anchors: a selection of lines as the chat's chip
  ["frontend/src/chat/**", [...CHAT, "ink-zoom", "text-search", "text-anchors", "remote-chat"]],
  // the Inbox notifications row; help: Help's search lands on its Dark PDF pages row
  ["frontend/src/settings/SettingsAppearance.jsx", ["settings", "i18n", "mirror", "cloud-sign-in", "mcp", "publish", "triggered-guide", "ipad", "inbox", "zotero-link", "help"]],
  // the Zotero link's dialog, opened from Workspaces › Zotero only (the account's row is SettingsZotero.jsx, below)
  ["frontend/src/settings/ZoteroLinkDialog.jsx", ["zotero-link"]],
  // the translation speed and Keep translations, which the translated view's scenario sets
  ["frontend/src/settings/SettingsTranslation.jsx", ["settings", "i18n", "mirror", "cloud-sign-in", "mcp", "publish", "triggered-guide", "ipad", "zotero-link", "translation"]],
  // Settings → AI → Local agents: this computer's agents (local-agents lists them in a browser), and the servers it
  // answers (remote-asks drives the desktop window's)
  ["frontend/src/settings/SettingsAgents.jsx", ["settings", "i18n", "mirror", "cloud-sign-in", "mcp", "publish", "triggered-guide", "ipad", "android", "zotero-link", "local-agents", "remote-asks"]],
  ["frontend/src/settings/answeredServers.js", ["settings", "remote-asks"]],
  // Settings → Chat's skills sections, whose writes reach the chat's "/" menu
  ["frontend/src/settings/SettingsSkills.jsx", ["settings", "chat-skills", "i18n"]],
  // Settings → Citations, and the style menus and the Add style dialog it shares with the Export
  // dialog's Formatted bibliography: the citations group drives both
  ["frontend/src/settings/SettingsCitations.jsx", ["settings", "i18n", "citations"]],
  ["frontend/src/settings/CitationStyles.jsx", ["settings", "i18n", "citations"]],
  // ipad: Apple Pencil, under its host; android: the Stylus section and the server inside the app (SettingsServer.jsx)
  ["frontend/src/settings/SettingsServer.jsx", ["settings", "i18n", "mirror", "cloud-sign-in", "mcp", "publish", "triggered-guide", "ipad", "android", "zotero-link", "scan-layer"]],
  // the Maintenance pane, whose OCR section (SettingsOcr.jsx) draws the rows scan-layer saves
  ["frontend/src/settings/SettingsOcr.jsx", ["settings", "i18n", "mirror", "cloud-sign-in", "mcp", "publish", "triggered-guide", "ipad", "android", "zotero-link", "scan-layer"]],
  ["frontend/src/settings/SettingsMaintenance.jsx", ["settings", "i18n", "mirror", "cloud-sign-in", "mcp", "publish", "triggered-guide", "ipad", "android", "zotero-link", "scan-layer"]],
  // the editor dialogs and their forms, which the import, export and folder dialogs, Recently deleted,
  // the share popover and the chat's budget slider use beside Settings
  ["frontend/src/settings/DialogKit.jsx", ["settings", "transfers", "explorer", "work-folders", "trash", "notes-pdf-share", "chat-navigation"]],
  // help: the dialog holds Help's column, its pane names are what a topic opens, Help's search reads the
  // settings catalog (settingsSearch.js) and lands on a row (settingsNav.js), and a section's (?) is SettingsKit's
  ["frontend/src/settings/**", ["settings", "i18n", "mirror", "cloud-sign-in", "mcp", "publish", "triggered-guide", "ipad", "android", "zotero-link", "help"]],
  // the sync pill and its popover, the conflict cards: a clone's, a publication's, a Zotero link's
  ["frontend/src/collaboration/MirrorPopover.jsx", ["mirror", "publish", "zotero-link"]],
  ["frontend/src/collaboration/MergeResolver.jsx", ["mirror", "zotero-link", "vaults"]],
  ["frontend/src/collaboration/conflictKinds.js", ["mirror", "zotero-link", "vaults"]], // the conflict card's words
  // which API a clone, a publication or a Zotero link calls: the pill, its popover, Settings › Workspaces' synced rows
  ["frontend/src/collaboration/syncLinks.js", ["mirror", "publish", "settings", "zotero-link"]],
  // a Zotero-linked page's PDF card and read-only badges
  ["frontend/src/collaboration/ZoteroPage.jsx", ["zotero-link"]],
  ["frontend/src/collaboration/zoteroLink.css", ["zotero-link"]],
  ["frontend/src/collaboration/**", ALL], // the page's live session carries every edit
  // a page's standing with this computer in the desktop app: the chip, its card and dialogs, the banner, the notes lock
  // (local-agents: the agent the maker's comments name and the chat's computer side talks to)
  // (computers: on any other server, the chip of the computer that keeps the page, read by usePageComputer.js)
  // (remote-chat: the page's computers, whose agents chat/agents.js farAgents reads)
  ["frontend/src/vault/vaultState.js", ["vaults", "work-folders", "local-agents", "computers", "remote-chat"]],
  ["frontend/src/vault/usePageComputer.js", ["computers", "remote-chat"]],
  ["frontend/src/vault/**", ["vaults", "work-folders", "computers", "remote-chat"]],
  // the pages the listing does not carry, merged into every page list the app has
  ["frontend/src/explorer/knownPages.js", ALL],
  // the work-folder rules every page and folder menu, drop and the open page's title ask
  ["frontend/src/explorer/workFolders.js", ["work-folders", "vaults", "folders", "sub-pages", "trash", "files", "quick-open"]],
  // quick open's Files group: the server's rows and marks
  ["frontend/src/explorer/fileSearch.js", ["quick-open", "sub-pages", "explorer"]],
  ["frontend/src/explorer/useFileSearch.js", ["quick-open", "sub-pages", "explorer"]],
  // a file's path, its crumbs and a note's relative link (BlockTree's renderer asks isRelativeHref)
  ["frontend/src/explorer/workPaths.js", ["work-folders", "vaults", "explorer", "notes-pdf-share", "sub-pages"]],
  // a work folder's folder view and the tracking dialog; the Files window, its owner and the rows both trees draw
  // remote-work: the tracking dialog of a work folder of another server (what goes there, its secrets, the
  // window handed back), the folder view there and the folder menu's Stop syncing… there; viewers: the folder
  // view's Format column
  ["frontend/src/explorer/trackRemote.js", ["remote-work", "work-folders"]],
  ["frontend/src/explorer/DetachDialog.jsx", ["work-folders", "vaults", "explorer", "remote-work"]],
  ["frontend/src/explorer/detach.js", ["work-folders", "vaults", "explorer", "remote-work"]],
  ["frontend/src/explorer/TrackDialog.jsx", ["work-folders", "vaults", "explorer", "remote-work"]],
  ["frontend/src/explorer/useWorkFolderActions.jsx", ["work-folders", "vaults", "explorer", "remote-work"]],
  ["frontend/src/explorer/workFolderActions.js", ["work-folders", "vaults", "explorer", "remote-work"]],
  ["frontend/src/explorer/FolderTree.jsx", ["work-folders", "vaults", "explorer", "remote-work", "viewers"]],
  ["frontend/src/explorer/useFolderTree.js", ["work-folders", "vaults", "explorer", "remote-work", "viewers"]],
  ["frontend/src/explorer/TreeRow.jsx", ["work-folders", "vaults", "explorer", "remote-work", "viewers"]],
  ["frontend/src/explorer/useTree.js", ["work-folders", "vaults", "explorer", "remote-work", "viewers"]],
  ["frontend/src/explorer/tree.css", ["work-folders", "vaults", "explorer", "remote-work", "viewers"]],
  ["frontend/src/explorer/fileTree.js", ["work-folders", "vaults", "explorer", "remote-work", "viewers"]],
  ["frontend/src/explorer/**", ["work-folders", "vaults", "explorer"]],
  ["frontend/src/library/QuickOpen.jsx", ["quick-open", "sub-pages", "explorer"]],
  ["frontend/src/library/RecentlyDeleted.jsx", ["trash", "sub-pages"]],
  // the library's bulk actions: delete (a folder's pages too), file and label, move into a page, duplicate
  ["frontend/src/library/pageBatch.js", ["trash", "folders", "quick-open", "sub-pages", "files"]],
  ["frontend/src/library/**", ALL], // the home view every scenario opens on
  // folders, sub-pages: the panel's filter chips and typed qualifiers; text-search: the Files group
  ["frontend/src/search/**", ["notes-pdf-share", "quick-open", "folders", "sub-pages", "text-search"]],
  // cloud-sign-in: the people invited by e-mail and the requests to join
  ["frontend/src/sharing/**", ["notes-pdf-share", "publish", "collab", "cloud-sign-in"]],
  // the citation engine and its copies: the share popover's Citation section (notes-pdf-share), the
  // Export dialog's Bibliography (transfers); citations drives each of them, the library's and a
  // quote's copies and Settings → Citations
  // the page header's Paper metadata popover: its fields and Verify (notes-pdf-share), its text status
  // (scan-layer), a work folder's file once in the library, its motion
  ["frontend/src/citations/MetadataPopover.jsx", ["notes-pdf-share", "scan-layer", "transfers", "work-folders", "motion", "citations"]],
  ["frontend/src/citations/**", ["notes-pdf-share", "transfers", "settings", "citations"]],
  // the Zotero account and links' calls (Workspaces › Zotero, the link dialog)
  ["frontend/src/transfers/zoteroApi.js", ["settings", "mirror", "zotero-link"]],
  // the files a native app was given, which only the ipad and android stand-in shells hand over
  ["frontend/src/transfers/openedFiles.js", ["ipad", "android"]],
  // a native host: no folder picker under the Android app; a chip's file saved through the app
  ["frontend/src/transfers/folderZip.js", [...EXPORTS, "android"]],
  ["frontend/src/transfers/FileChip.jsx", [...EXPORTS, "android"]],
  // the export dialog's "Include pages inside" and the import review's pages under their page
  // (citations: the Bibliography card's formats, its downloads and its Formatted list)
  ["frontend/src/transfers/transferFormats.js", [...EXPORTS, "sub-pages", "citations"]],
  ["frontend/src/transfers/ImportExport.jsx", [...EXPORTS, "sub-pages", "citations"]],
  ["frontend/src/transfers/BibliographyReview.jsx", [...EXPORTS, "citations"]],
  ["frontend/src/transfers/importReview.js", [...EXPORTS, "sub-pages"]],
  ["frontend/src/transfers/ImportTree.jsx", [...EXPORTS, "sub-pages"]],
  // the bibliography answers (the GET preview, the POST of a selection) that every citation copy
  // and the share popover's Citation section read
  ["frontend/src/transfers/exportApi.js", [...EXPORTS, "citations", "notes-pdf-share"]],
  ["frontend/src/transfers/**", EXPORTS],
  ["frontend/src/tasks/**", [...EXPORTS, "settings", "ipad", "android", "remote-chat", "remote-asks", "scan-layer"]], // the Background tasks tray and its store; android: a job's file saved through the app; remote-chat: a turn on another computer; remote-asks: one that waits there for an answer; scan-layer: the OCR rows
  ["frontend/src/support/**", ["settings"]],
  ["frontend/src/auth/StandbyPage.jsx", ["standby"]], // the page a server shows while it cannot open its library
  ["frontend/src/auth/**", ["auth", "cloud-sign-in", "publish", "ipad", "standby"]], // ipad: the sign-in page's Server link
  ["frontend/public/**", ["ipad"]],
  ["frontend/index.html", ALL],
  ["frontend/vite.config.js", ALL],
  ["frontend/package.json", ALL],
  ["frontend/package-lock.json", ALL],

  ["backend/tests/notability_fixtures.py", ["transfers"]], // the Notability note the transfers scenario imports
  ["backend/tests/goodnotes_fixtures.py", ["transfers", "ipad"]], // the GoodNotes notebooks they import and hand over
  // the fake Zotero the Zotero link scenario's second Gamma talks to, and the library it serves
  ["backend/tests/zotero_fake.py", ["zotero-link"]],
  // the fake Google and Microsoft the settings group's cloud steps talk to, and what they share
  ["backend/tests/gdrive_fake.py", ["settings"]],
  ["backend/tests/onedrive_fake.py", ["settings"]],
  ["backend/tests/cloud_fake.py", ["settings"]],
  ["backend/tests/zotero_fixtures.py", ["zotero-link"]],
  // the printed scan the scan-layer scenario has recognized, and the models that read it
  ["backend/tests/ocr_fixtures.py", ["scan-layer"]],
  ["backend/tessdata/**", ["scan-layer"]],
  // the 20,000 files the explorer group's quick open searches
  ["backend/tests/seed_work_folder.py", ["explorer"]],
  // the stand-ins for Codex and Claude Code the local agents scenario's server starts
  ["backend/tests/fake_agents/**", ["local-agents", "remote-chat", "remote-asks"]],
  ["backend/tests/**", []],
  ["backend/gamma/ai_protocols/**", [...CHAT, "settings"]],
  // the AI client is the translated view's path to the model too
  ["backend/gamma/ai_client.py", [...CHAT, "settings", "ink-zoom", "translation"]],
  // load_skill, the library agent's own pick of a skill (mcp: absent from its tools)
  ["backend/gamma/ai_tools/skills.py", [...CHAT, "settings", "mcp"]],
  // the skills' catalog, their rendering into a turn and their routes (local-agents, remote-chat: a skill
  // turn's instructions in an agent's prompt, here and claimed from another server)
  ["backend/gamma/skills.py", [...CHAT, "settings", "local-agents", "remote-chat"]],
  ["backend/gamma/builtin_skills/**", ["chat-skills", "local-agents"]],
  ["backend/gamma/routers/skills.py", ["chat-skills", "settings"]],
  // text-search: read_page by lines and search_library's file hits, over MCP
  ["backend/gamma/ai_tools/**", [...CHAT, "settings", "ink-zoom", "text-search"]],
  ["backend/gamma/ai_*.py", [...CHAT, "settings", "ink-zoom"]],
  ["backend/gamma/chatgpt_oauth.py", ["settings"]],
  ["backend/gamma/routers/ai.py", [...CHAT, "settings", "ink-zoom", "translation"]],
  ["backend/gamma/routers/chats.py", CHAT],
  // a line link read through read_gamma_link
  ["backend/gamma/mcp_links.py", ["mcp", "text-search"]],
  ["backend/gamma/mcp_server.py", ["mcp", "text-search"]],
  ["backend/gamma/mcp_*", ["mcp"]],
  // (computers: the `computer` scope the desktop app mints for its channel)
  ["backend/gamma/integrations.py", ["mcp", "mirror", "settings", "computers"]],
  ["backend/gamma/routers/integrations.py", ["mcp", "mirror", "settings", "computers"]],
  // synced vaults and PDFs read where they are: the routes a page reads and the engine behind them
  // (the vaults scenario; the shell's side is the desktop app's suite, desktop/test/e2e.js);
  // work-folders: a work folder's rounds write its annotation files and keep the commented version;
  // viewers: the engine's class `file` makes a page of every file a work folder tracks;
  // local-agents: a work folder's agent on this computer, turned on and off by the PATCH
  // computers: a vault of another server is what the computer's channel announces there
  // remote-work: a work folder of another server made, chosen and pushed there
  // remote-chat: an agent turned on for a work folder of another server
  // https: a vault of a NAS over https refused, with what was in its way
  ["backend/gamma/folder_links.py", ["vaults", "work-folders", "local-agents", "computers", "remote-work", "remote-chat", "https"]],
  ["backend/gamma/routers/folder_links.py", ["vaults", "work-folders", "local-agents", "computers", "remote-work", "remote-chat", "remote-asks", "https"]],
  ["backend/gamma/linked_files.py", ["vaults", "work-folders"]],
  // (text-anchors: a text file's ranges placed again inside the round that replaced it)
  // (remote-work: the rounds over HTTP into a work folder of another server, vault/http_remote.py)
  // (https: a vault of a NAS over https, what is in its way named in its status)
  ["backend/gamma/vault/http_remote.py", ["vaults", "work-folders", "viewers", "explorer", "text-anchors", "remote-work", "https"]],
  ["backend/gamma/vault/**", ["vaults", "work-folders", "viewers", "explorer", "text-anchors", "remote-work"]],
  // the annotations of a page or a folder: the reader, the pictures, the SyncTeX map, the files and the routes
  // (viewers: a region of a picture and a thread on a picture's page as entries with their pictures)
  // (local-agents: a thread a turn of an agent on this computer is told of and answers)
  // (text-anchors: a range of a text file's lines as an entry, placed again after a change)
  // (remote-chat: a thread's turn of a work folder a computer keeps, its entry claimed there and its
  // source line found on the computer)
  ["backend/gamma/annotations/hand.py", ["work-folders", "viewers", "local-agents", "text-anchors", "remote-chat", "comments", "mcp"]],
  ["backend/gamma/annotations/places.py", ["work-folders", "comments", "mcp"]],
  ["backend/gamma/annotations/sources.py", ["work-folders", "viewers", "local-agents", "text-anchors", "remote-chat"]],
  // (work-folders: a highlight in a synced folder's file reaching its .gamma/annotations/open.md)
  ["backend/gamma/annotations/files.py", ["work-folders", "viewers", "local-agents", "text-anchors", "remote-chat"]],
  ["backend/gamma/annotations/**", ["work-folders", "viewers", "local-agents", "text-anchors"]],
  ["backend/gamma/routers/annotations.py", ["work-folders", "local-agents", "remote-chat"]],
  // the agents on this computer (docs/dev/local_agents.md): finding the CLIs, the
  // drivers, the runner, what this computer keeps, and GET /api/local-agents
  // (remote-chat: the chat's computer side there: the seat, the turn run on the computer, its chat home)
  ["backend/gamma/local_agents/home.py", ["local-agents", "remote-chat", "remote-asks"]],
  ["backend/gamma/local_agents/mention.py", ["local-agents", "remote-chat"]],
  ["backend/gamma/local_agents/runner.py", ["local-agents", "remote-chat", "remote-asks"]],
  ["backend/gamma/local_agents/**", ["local-agents", "remote-chat", "remote-asks"]],
  ["backend/gamma/routers/local_agents.py", ["local-agents", "remote-chat", "remote-asks"]],
  // a computer's channel and presence (docs/dev/computers.md): the server's registry and routes, the
  // computer's links and their threads
  // (remote-chat: the binding of a work folder to its computer's agent, the channel's chat turns,
  // the models announced)
  // (https: the channel to a NAS over https, a redirect or a certificate in its way, the id kept across a move)
  ["backend/gamma/computers/channel.py", ["computers", "remote-chat", "remote-asks", "https", "remote-work"]],
  ["backend/gamma/computers/**", ["computers", "remote-chat", "remote-asks", "remote-work"]],
  ["backend/gamma/routers/computers.py", ["computers", "remote-chat", "remote-asks"]],
  ["backend/gamma/routers/computer_links.py", ["computers", "https"]],
  ["backend/gamma/md_lens.py", ["vaults"]],
  // a file's path in its work folder: the annotation entries' file, a search hit's path, read_page(path=…),
  // quick open's file rows and a path link's file
  ["backend/gamma/work_folders/paths.py", ["work-folders", "vaults", "text-search", "explorer"]],
  // work folders: the library rule, the op rule, .gammaignore, the takeover (docs/dev/work_folders.md);
  // files by name (file_search.py)
  // (remote-work: a work folder of another server, its mark refused in a clone or a Zotero-linked workspace
  // (elsewhere.py), its tracking dialog over HTTP (selection.py) and its Detach (detach.py, takeover.let_go))
  ["backend/gamma/work_folders/**", ["work-folders", "vaults", "explorer", "remote-work"]],
  ["backend/gamma/folder_sync.py", []],
  // (https: the client every vault and channel of another server speaks through: redirects refused, TLS failures named)
  ["backend/gamma/gamma_sync.py", ["https"]],
  // the clones' engine and the clock the Zotero link's rounds run on (sync_clock.py), its conflicts and log tables (sync_engine.py)
  ["backend/gamma/sync_*.py", ["mirror", "publish", "zotero-link"]],
  // the same-block merge: a mirror's sync, two tabs typing in one block, the soak's crowd
  ["backend/gamma/textmerge.py", ["mirror", "collab", "collab-soak"]],
  // (remote-work: whoami's work_folders, which the computer asks before it marks a folder there)
  ["backend/gamma/routers/sync.py", ["mirror", "publish", "remote-work", "remote-asks"]], // remote-asks: whoami's computer_asks
  ["backend/gamma/routers/mirrors.py", ["mirror", "publish"]],
  ["backend/gamma/cloud_*.py", ["cloud-sign-in", "publish"]],
  ["backend/gamma/routers/cloud_auth.py", ["cloud-sign-in", "publish", "scan-layer"]], // scan-layer: /api/server-config's ocr
  ["backend/gamma/hosted.py", ["cloud-sign-in"]], // a hosted container's plan (read-only gates every write only there)
  ["backend/gamma/publish.py", ["publish"]],
  ["backend/gamma/routers/publish.py", ["publish"]],
  // transfers: the Notability import writes its strokes through ink.py (encode_points, the file's checks, group_files)
  ["backend/gamma/ink.py", ["ink", "ink-editing", "ink-shapes", "triggered-guide", "notebooks", "transfers"]],
  ["backend/gamma/routers/ink.py", ["ink", "ink-editing", "ink-shapes", "triggered-guide", "notebooks"]],
  ["backend/gamma/notebook.py", ["notebooks", "transfers"]], // transfers: a Notability note's paper pages (paper_ops)
  ["backend/gamma/recording.py", ["recording", ...EXPORTS]],
  ["backend/gamma/routers/recordings.py", ["recording"]],
  // what the exports, the notebook PDF and the agent's outline read of a text box
  ["backend/gamma/text_box.py", [...EXPORTS, "notebooks", "textbox", "pictures", ...CHAT]],
  // the picture rules the server keeps (the kind, the merge), and what the exports and the AI read of one
  ["backend/gamma/picture.py", [...EXPORTS, "notebooks", "pictures", ...CHAT]],
  ["backend/gamma/pdf_meta.py", PDF_VIEW],
  ["backend/gamma/pdf_text.py", PDF_VIEW],
  // the one reader of a document's text: the index's of every format, the chat's and the tools' of a text file
  // (text-anchors: the lines a text file's ranges are placed again on)
  ["backend/gamma/documents/text.py", ["notes-pdf-share", "quick-open", "folders", "sub-pages", "text-search", "text-anchors"]],
  // a text file's ranges found again after it changed (the ladder, the inline run and the job's)
  ["backend/gamma/documents/text_anchors.py", ["text-anchors"]],
  ["backend/gamma/search/**", ["notes-pdf-share", "quick-open", "folders", "sub-pages", "text-search"]], // the document text index
  // the highlights found again in a replaced PDF, and the write a text file's run shares
  ["backend/gamma/highlight_relocate.py", ["notes-pdf-share", "text-anchors", "scan-layer"]], // scan-layer: the quotes respelled after a recognition
  ["backend/gamma/routers/pdf.py", PDF_VIEW],
  ["backend/gamma/textnorm.py", ["notes-pdf-share", "quick-open"]],
  ["backend/gamma/block_index.py", ["notes-pdf-share", "quick-open"]],
  ["backend/gamma/routers/search.py", ["notes-pdf-share", "quick-open", "folders", "sub-pages", "text-search"]],
  ["backend/gamma/markdown_zip_import.py", [...EXPORTS, "sub-pages"]], // a Notion export's pages inside pages
  ["backend/gamma/markdown_zip_links.py", [...EXPORTS, "sub-pages"]], // a parent: is read as a link
  ["backend/gamma/notion_import.py", [...EXPORTS, "sub-pages"]],
  ["backend/gamma/markdown_zip_dialects.py", [...EXPORTS, "sub-pages"]], // which directory is a page's
  ["backend/gamma/notion_html.py", [...EXPORTS, "sub-pages"]], // an HTML page's links, a flat zip's tree
  ["backend/gamma/notion_*.py", EXPORTS],
  ["backend/gamma/export_walk.py", EXPORTS],
  ["backend/gamma/markdown_*.py", EXPORTS],
  ["backend/gamma/obsidian_export.py", EXPORTS],
  ["backend/gamma/logseq_*.py", EXPORTS],
  // the Zotero link (docs/dev/zotero_sync.md): the Workspaces pane's Zotero account row reads the account (and
  // whether it may sign in); the Workspaces pane lists the links beside the clones; an import asks whether a link
  // keeps its workspace (zotero_sync.get_link); the link's engine shares the Zotero import's note and
  // record rules; the rest (the engine, its Zotero client, zotero_schema.json) only the scenario drives
  ["backend/gamma/routers/zotero.py", ["zotero-link", "settings"]],
  ["backend/gamma/zotero_account.py", ["zotero-link", "settings"]],
  ["backend/gamma/zotero_oauth.py", ["zotero-link", "settings"]],
  ["backend/gamma/routers/zotero_sync.py", ["zotero-link", "mirror", "publish", "settings"]],
  ["backend/gamma/zotero_sync.py", ["zotero-link", "mirror", "publish", "settings", "transfers"]],
  ["backend/gamma/zotero_sync_rows.py", ["zotero-link", "mirror", "publish", "settings", "transfers"]],
  ["backend/gamma/zotero_import.py", [...EXPORTS, "zotero-link"]],
  ["backend/gamma/zotero_notes.py", [...EXPORTS, "zotero-link"]],
  ["backend/gamma/zotero_export.py", EXPORTS],
  ["backend/gamma/zotero_*", ["zotero-link"]],
  ["backend/gamma/import_*.py", EXPORTS],
  ["backend/gamma/notability*.py", EXPORTS],
  ["backend/gamma/goodnotes*.py", EXPORTS],
  ["backend/gamma/note_app_import.py", EXPORTS], // what the Notability and GoodNotes imports share
  ["backend/gamma/rtf.py", EXPORTS], // a GoodNotes text box's RTF
  ["backend/gamma/pdf_export.py", EXPORTS],
  ["backend/gamma/pdf_document.py", EXPORTS],
  ["backend/gamma/pdf_typeset.py", EXPORTS],
  ["backend/gamma/pdf_glyphs.py", EXPORTS],
  ["backend/gamma/pdf_image.py", EXPORTS],
  ["backend/gamma/pdf_notes.py", EXPORTS],
  ["backend/gamma/vector_text.py", EXPORTS],
  ["backend/gamma/note_markup.py", EXPORTS],
  ["backend/gamma/fonts/**", EXPORTS],
  // a page's export with the pages inside it; citations: the bibliography answer and its files
  ["backend/gamma/routers/export.py", [...EXPORTS, "sub-pages", "citations"]],
  // a record as CSL, RIS and BibLaTeX, and the names they split: the bibliography answer every
  // citation copy and the Bibliography card read (the share popover's, notes-pdf-share)
  ["backend/gamma/citations.py", ["citations", "transfers", "notes-pdf-share"]],
  ["backend/gamma/names.py", [...EXPORTS, "citations", "notes-pdf-share"]], // the Zotero export's names too
  // the account's added styles (Settings → Citations' Add from file, the repository's switch)
  ["backend/gamma/routers/citations.py", ["citations"]],
  ["backend/gamma/routers/imports.py", EXPORTS],
  ["backend/gamma/jobs.py", [...EXPORTS, "settings", "notes-pdf-share", "scan-layer"]], // exports, backups, the search indexer, the recognition's lane
  ["backend/gamma/routers/jobs.py", [...EXPORTS, "settings", "remote-chat", "remote-asks"]], // remote-chat: a chat turn on another computer; remote-asks: one that waits there
  ["backend/gamma/backup_schedule.py", ["settings"]],
  ["backend/gamma/backups.py", ["settings"]],
  ["backend/gamma/ws_backup.py", ["settings"]],
  ["backend/gamma/routers/backup_tasks.py", ["settings"]],
  ["backend/gamma/routers/ws_backups.py", ["settings"]],
  ["backend/gamma/notices.py", ["settings"]],
  ["backend/gamma/routers/notices.py", ["settings"]],
  ["backend/gamma/version.py", ["settings"]],
  ["backend/gamma/server_settings.py", ["settings", "mcp", "cloud-sign-in"]],
  ["backend/gamma/routers/admin.py", ["settings", "mcp", "cloud-sign-in", "scan-layer"]], // scan-layer: Maintenance › OCR
  ["backend/gamma/routers/shares.py", ["notes-pdf-share", "publish", "collab", "inbox", "cloud-sign-in", "sub-pages"]],
  // a share's invitations by Gamma Cloud username (claimed on every cloud sign-in) and its Inbox item
  ["backend/gamma/shares.py", ["notes-pdf-share", "publish", "collab", "inbox", "cloud-sign-in", "sub-pages"]],
  // requests to join: the invited policy's refused sign-ins, their Inbox items and the admins' list
  ["backend/gamma/join_requests.py", ["cloud-sign-in", "inbox", "settings"]],
  ["backend/gamma/routers/links.py", ["notes-pdf-share", "guide"]],
  ["backend/gamma/routers/metadata.py", ["notes-pdf-share", "guide"]],
  ["backend/gamma/translate_engines.py", ["settings", "notes-pdf-share", "translation"]],
  ["backend/gamma/translate_context.py", ["translation", "notes-pdf-share"]],
  ["backend/gamma/translate.py", ["translation", "notes-pdf-share"]],
  // the translated view's endpoint, and the services' keys Settings stores
  ["backend/gamma/routers/translate.py", ["settings", "notes-pdf-share", "translation"]],
  // deleting a folder or a label (the trees' other writes are ops, ALL below); a work folder's
  // directory read, its files by name (GET /files) and a path resolved (GET /folders/{id}/at)
  ["backend/gamma/routers/folders.py", ["folders", "notes-pdf-share", "work-folders", "explorer", "remote-work"]],
  // comments: their storage and API, and the hooks every block writer runs
  // (orphan, place and purge on deletes, moves and page purges; the copies
  // of a backup merge and an import; after_write feeds the inbox)
  // work-folders: an agent's writes, the anchors and the listeners that keep the annotation files current
  // local-agents: a computer agent's comment (agent_kind, agent_on) and a thread's turn
  ["backend/gamma/comments.py", ["comments", "inbox", "notes-pdf-share", "collab", "transfers", "work-folders", "local-agents"]],
  // who an agent is: the comments it signs, here and on another server, the Inbox's items and the blocks it stamps
  ["backend/gamma/agents.py", ["comments", "inbox", "local-agents", "remote-chat", "mcp"]],
  // (remote-chat: a mention of the agent of the computer that keeps the folder)
  ["backend/gamma/routers/comments.py", ["comments", "inbox", "work-folders", "remote-chat"]],
  // the Inbox: its producers' items, the listing and its settle, the marks
  ["backend/gamma/inbox.py", ["inbox", "comments", "work-folders"]],
  ["backend/gamma/routers/inbox.py", ["inbox"]],
  ["backend/gamma/publisher_sessions.py", ["settings"]],
  ["backend/gamma/routers/publisher_sessions.py", ["settings"]],
  ["backend/gamma/routers/clip.py", []], // the browser extension's ingest
  ["backend/gamma/offsite.py", ["settings"]], // the Off-site copies section of Backups
  ["backend/gamma/gdrive.py", ["settings"]], // Backups › Backup destinations › Google Drive
  ["backend/gamma/onedrive.py", ["settings"]], // … › OneDrive
  ["backend/gamma/cloud_*.py", ["settings"]], // what the clouds share: HTTP, OAuth, the connection
  ["backend/gamma/snapshot_copies.py", ["settings"]], // the copies in every backup destination
  ["backend/gamma/s3.py", ["settings"]],
  ["backend/gamma/backup_store.py", ["settings"]], // what every backup destination shares
  // the core every scenario goes through: app, auth, db, migrations, workspaces, blocks, ops, uploads, prefs, collab …
  // the chat's pictures of handwriting (view_ink, an attached group, a transcribed selection): the AI modules' groups
  ["backend/gamma/ink_view.py", [...CHAT, "settings", "ink-zoom"]],
  // Redraw as shapes and Convert to text (docs/dev/handwriting_ai.md): their routes and their pure module
  ["backend/gamma/ink_ai.py", ["ink-ai"]],
  ["backend/gamma/ai_draw.py", ["ink-ai"]],
  ["backend/gamma/routers/ink_ai.py", ["ink-ai"]],
  // HTTPS with a NAS (docs/dev/https.md): the pins, the plain-http scope, the address move and its routes
  // (computers, remote-work, mirror: a new channel, vault or copy over http:// to the internet refused)
  ["backend/gamma/tls_trust.py", ["https"]],
  ["backend/gamma/host_scope.py", ["https"]],
  ["backend/gamma/remote_servers.py", ["https", "computers", "remote-work", "remote-asks", "mirror"]],
  ["backend/gamma/routers/remote_servers.py", ["https"]],
  ["backend/gamma/standby.py", ["standby"]],
  ["backend/gamma/**", ALL],
  ["backend/app.py", ALL],
  ["backend/manage.py", ALL],
  ["backend/requirements.txt", ALL],
  ["backend/requirements-dev.txt", ["transfers"]], // the Zotero fixture
  ["backend/**", []],
  // the Android app's page-side scripts, which the android group runs as they are, and the chrome
  // pages it shows them in (the desktop's own suite drives desktop/ui under Electron)
  ["android/app/src/main/assets/shell/**", ["android"]],
  ["desktop/ui/**", ["android"]],
  // docs, desktop, extension, cloud, sites, tools, plugins, CI, the Android app's Kotlin …
  ["**", []],
];

const regexCache = new Map();
function globRegex(glob) {
  if (!regexCache.has(glob)) {
    const re = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: NUL holds the place of ** while * is rewritten
      .replace(/\*\*\/?/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
    regexCache.set(glob, new RegExp(`^${re}$`));
  }
  return regexCache.get(glob);
}

// The rule a path falls under: { glob, groups } (groups is ALL or ids).
export function ruleFor(file) {
  const [glob, groups] = RULES.find(([g]) => globRegex(g).test(file));
  return { glob, groups };
}

// Scenario file → the groups it and its importers belong to (a helper in
// notes.mjs or pdf.mjs is used across the suite). Also covers the suite's
// other modules (fakeCloud.mjs, …).
export function scenarioImporters(file) {
  const e2e = "frontend/tests/e2e/";
  if (!file.startsWith(e2e)) return [];
  const name = path.basename(file);
  const groupOf = (f) => GROUPS.filter((g) => g.files.includes(f)).map((g) => g.id);
  const out = new Set(file.startsWith(`${e2e}scenarios/`) ? groupOf(name) : []);
  let files = [];
  try { files = fs.readdirSync(SCENARIOS).filter((f) => f.endsWith(".mjs")); } catch {}
  for (const f of files) {
    const src = fs.readFileSync(path.join(SCENARIOS, f), "utf8");
    if (new RegExp(`from "\\.\\.?/${name.replace(/\./g, "\\.")}"`).test(src)) groupOf(f).forEach((g) => out.add(g));
  }
  return [...out];
}

// A changed line naming a guide anchor can break a tour whatever file it is in
// (docs/dev/onboarding.md).
const ANCHOR = /data-guide/;

// { groups: [id], reasons: {id: [file]}, all: file | null } for these changes;
// `lines(file)` gives the file's changed lines (for the anchor rule).
export function selectGroups(files, lines = () => []) {
  const reasons = {};
  let all = null;
  const add = (id, file) => { (reasons[id] ||= []).push(file); };
  for (const file of files) {
    const { groups } = ruleFor(file);
    if (groups === ALL) { all ||= file; continue; }
    for (const id of groups) add(id, file);
    for (const id of scenarioImporters(file)) add(id, file);
    if (file.startsWith("frontend/src/") && lines(file).some((l) => ANCHOR.test(l))) {
      for (const id of GUIDES) add(id, `${file} (guide anchor)`);
    }
  }
  const ids = all ? GROUPS.map((g) => g.id) : GROUPS.map((g) => g.id).filter((id) => reasons[id]);
  return { groups: ids, reasons, all };
}

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });

// What changed: the working tree (staged or not) plus untracked files, against
// HEAD, or against where this branch left `ref` (`--changed main`).
export function changedFromGit(ref) {
  const base = ref ? git("merge-base", ref, "HEAD").trim() : "HEAD";
  const tracked = git("diff", "--name-only", base).split("\n").filter(Boolean);
  const untracked = git("ls-files", "--others", "--exclude-standard").split("\n").filter(Boolean);
  const files = [...new Set([...tracked, ...untracked])];
  const untrackedSet = new Set(untracked);
  const lines = (file) => {
    try {
      if (untrackedSet.has(file)) return fs.readFileSync(path.join(ROOT, file), "utf8").split("\n");
      return git("diff", "-U0", base, "--", file).split("\n").filter((l) => /^[+-][^+-]/.test(l));
    } catch { return []; }
  };
  return { base, files, lines };
}
