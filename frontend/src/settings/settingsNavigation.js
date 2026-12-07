// Settings pane names: what App needs to open the dialog at a pane (the
// search catalog is settingsSearch.js).
import { T } from "../shared/i18n/locales.js";
import { PAGE_HEADER } from "../app/pageHeaderItems.js";
import { TOPBAR } from "../app/topbarItems.js";
import { VIEWER_TOOLS } from "../app/viewerToolItems.js";

// Each pane's rail label (SettingsDialog's rail, its head, the e2e
// harness's settingsPane()), and what names a pane elsewhere: a Help
// topic's "Open Settings › {pane}".
export const PANE_LABELS = {
  account: T("Account & sync"),
  appearance: T("Appearance"),
  toolbars: T("Toolbars"),
  reading: T("Reading & editing"),
  handwriting: T("Handwriting"),
  citations: T("Citations"),
  translation: T("Language & translation"),
  keyboard: T("Keyboard"),
  agents: T("Local agents"),
  ai: T("Models"),
  usage: T("Usage"),
  assistant: T("Chat"),
  tools: T("Tools & permissions"),
  integrations: T("Integrations"),
  workspaces: T("Workspaces"),
  backups: T("Backups"),
  maintenance: T("Maintenance"),
  users: T("Users"),
  server: T("Server"),
  diagnostics: T("Help & diagnostics"),
};

// sessionStorage: the Settings pane to reopen after a reload that leaves the
// page (a language change, a round trip through the account server).
export const REOPEN_SETTINGS_KEY = "gamma-reopen-settings";
// Section entry points: a name that opens a pane at one of its sections, its
// pane and the label of the row SettingsDialog jumps to (the row's
// data-setting). Every other name is a pane's own.
// (The markup strip's More → Handwriting settings… names the Handwriting
// pane itself, `handwriting`.) A Help topic's `settings` names one of these
// (help/topics/, tests/help.test.mjs): its "Open Settings › {pane}".
export const SECTIONS = {
  // Settings opened without naming a pane (the account menu's Settings…
  // with no notice, Ctrl+,): Account & sync, and on a phone the category
  // index first (SettingsDialog's `home`).
  home: ["account", ""],
  // Customize… on a right-click or held finger on the top bar's background,
  // the page header's buttons or the viewer strip, and the strip's and the
  // page header's ⋯ menus' Customize…: Toolbars, at the Top bar, the Page
  // header or the Viewer tools section (on one of their items, at its
  // tile: settingsItem below).
  topbar: ["toolbars", T("Top bar")],
  "page-header": ["toolbars", T("Page header")],
  // Edit highlighters… (the selection popup's fold, a strip highlighter's
  // menu): Toolbars, at the Text highlighters section.
  highlighters: ["toolbars", T("Text highlighters")],
  "viewer-tools": ["toolbars", T("Viewer tools")],
  // Manage skills… (the chat's "/" menu that matches none, the card of a
  // skill gone before the send): Chat, at Your skills.
  skills: ["assistant", T("Your skills")],
  // The chat's setup card's "share one with everyone" (an admin's): Models,
  // at Shared with everyone.
  "shared-ai": ["ai", T("Shared with everyone")],
  // More styles… (a citation style menu's action, the share popover's
  // Reference): Citations, at Your styles, where a style is added. The
  // pane's own name, `citations`, opens it at the top.
  "citation-styles": ["citations", T("Your styles")],
  // The admins' notices about the server (app/notices.js noticeTarget):
  // Server at its Log, filtered to the errors (the third element is the
  // jump's intent, which the log's useJumpIntent takes), at Check
  // databases, and at This server's Latest version row (there whenever an
  // update is known, which the notice is about).
  "server-log": ["server", T("Log"), { level: "error" }],
  databases: ["server", T("Check databases")],
  updates: ["server", T("Latest version")],
  // The chat's network failures' Fix… (chat/chatErrors.js), an admin's:
  // Server, at Network proxy (a pane of its own once; links still name it).
  proxy: ["server", T("Network proxy")],
  // The account's notices (app/notices.js noticeTarget): Account & sync at
  // Storage, at Gamma Cloud (linking, the settings sync) and at Publishing.
  storage: ["account", T("Storage")],
  cloud: ["account", T("Gamma Cloud")],
  publishing: ["account", T("Publishing")],
  // The failed-task notice: Backups, at Automatic backups, where the failed
  // run's reason is under its row.
  "backup-tasks": ["backups", T("Automatic backups")],
  // A Zotero link's Reconnect (the sync pill's settings): Workspaces, at
  // the account's Zotero connection, which the links sync with.
  zotero: ["workspaces", T("Zotero")],
  // The clones' and the Zotero links' conflict notices: Workspaces, at its
  // list, showing the synced workspaces (the list's useJumpIntent takes
  // the kind), whose rows carry their Conflicts.
  "synced-workspaces": ["workspaces", T("Your workspaces"), { kind: "synced" }],
  // Users: Account & sync's Set up and the cloud-setup notice at the
  // sign-in switch, the join-requests notice at Waiting to join, the
  // reports notice at Reports, on the open ones.
  "cloud-setup": ["users", T("Sign in with Gamma Cloud")],
  "join-requests": ["users", T("Waiting to join")],
  reports: ["users", T("Reports"), { shown: "open" }],
  // Help topics' Open Settings › {pane} (help/topics/): the pane, at the
  // section the topic is about ("" at the pane's top).
  "local-agents": ["agents", ""],
  "agent-dirs": ["agents", T("Directories")],
  assistants: ["integrations", T("Connect an assistant")],
  "workspace-list": ["workspaces", T("Your workspaces")],
  "chat-sending": ["assistant", T("Sending")],
  "chat-tools": ["tools", T("Tools")],
  "ai-connections": ["ai", T("Connections")],
  pens: ["handwriting", T("Your pens")],
  "translate-pdfs": ["translation", T("Translating PDFs")],
  "highlight-matching": ["reading", T("Highlight matching")],
  "reading-notes": ["reading", T("Notes")],
  "linked-from": ["reading", T("Linked from")],
  snapshots: ["backups", T("Saved snapshots")],
  shortcuts: ["keyboard", ""],
};
// A bar's entry point may name one of its items after a colon (Customize…
// on a top bar button or a strip tool: "topbar:search", settingsItem):
// Toolbars then opens at that item's tile, whose data-setting is the
// item's label, and focuses it (settings/TileEditor.jsx).
const BARS = { topbar: TOPBAR, "page-header": PAGE_HEADER, "viewer-tools": VIEWER_TOOLS };
export const settingsItem = (entry, id) => `${entry}:${id}`;
const entryOf = (pane) => {
  const at = typeof pane === "string" ? pane.indexOf(":") : -1;
  return at > 0 && BARS[pane.slice(0, at)] ? [pane.slice(0, at), pane.slice(at + 1)] : [pane, ""];
};
export const resolveSettingsPane = (pane) => SECTIONS[entryOf(pane)[0]]?.[0] || pane;
// The untranslated label of the row a section entry point jumps to, or "".
export const settingsSection = (pane) => {
  const [name, item] = entryOf(pane);
  return (item && BARS[name].item(item)?.label) || SECTIONS[name]?.[1] || "";
};
// What a section entry point hands its target (useJumpIntent), or undefined.
export const settingsIntent = (pane) => SECTIONS[entryOf(pane)[0]]?.[2];
