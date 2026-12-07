// The chat's tool permissions as people read them; what each does is
// chat/chatSettings.js's. The groups they are shown in, each permission's
// name and hint (and, for two, the line its row's title adds), the synonyms
// Settings search finds it by, the chat kinds, and the line that counts a
// kind's tools by state. Plain, so settings/settingsSearch.js builds an
// entry per permission from it and node tests it; settings/AssistantTools.jsx
// draws it with a glyph per key.
import { T, tn } from "../shared/i18n/i18n.js";
import { permState, toolsForKind } from "./chatSettings.js";

// [group, heading], in display order (chatSettings.js permGroup).
export const PERMISSION_GROUPS = [
  ["library", T("Read your library")],
  ["web", T("Web research")],
  ["edit", T("Make changes")],
];

// One per permission, in chatSettings.js's order: {key, label, hint,
// detail, keywords}. `keywords` are English synonyms for search.
export const PERMISSION_TEXT = [
  { key: "list", label: T("List pages"), hint: T("Browse page titles, folders, metadata and Recently deleted"),
    keywords: "browse titles folders metadata recently deleted listing" },
  { key: "read", label: T("Read pages"), hint: T("Read PDF text, highlights, notes and citation records, and export them on request"),
    keywords: "read PDF text highlights notes citations export" },
  { key: "block_read", label: T("Read note blocks"), hint: T("Read individual notes and their outline"),
    keywords: "read notes outline blocks" },
  { key: "view", label: T("View pages and handwriting"), hint: T("Look at figures, tables, scanned pages and your handwriting"),
    keywords: "view look figures tables scans handwriting images pictures vision ink" },
  { key: "search", label: T("Search library"), hint: T("Find text in your notes and PDFs"),
    keywords: "search find library text notes PDFs" },
  { key: "show", label: T("Show pages"), hint: T("Open a page for you at a PDF page, a passage or a note"),
    keywords: "show open navigate jump page passage" },
  { key: "skills", label: T("Use skills on its own"), hint: T("Load one of your skills when a request fits it"),
    keywords: "skills slash commands instructions load_skill" },
  { key: "web_search", label: T("Search online"), hint: T("Search the web and Crossref, arXiv and OpenAlex, and follow papers' citations"),
    keywords: "web internet research papers references citations crossref arxiv openalex" },
  { key: "web_read", label: T("Fetch documents"), hint: T("Read a web page, DOI or URL without saving it to your library"),
    detail: T("Fetched documents are temporary; to keep one, save it (Save papers, or Save to library under the reply)."),
    keywords: "download web internet page site PDF DOI URL fetch" },
  { key: "publisher_cookies", label: T("Use journal sign-ins"), hint: T("Use connected publisher cookies when fetching documents"),
    detail: T("Manage journal sign-ins in the Gamma Connector. Turning access off here keeps your connections saved."),
    keywords: "cookies publisher journals session access sign-in connector paywall" },
  { key: "save", label: T("Save papers"), hint: T("Add papers found online to your library on request"),
    keywords: "save add import papers library download" },
  { key: "create", label: T("Create pages"), hint: T("Make new pages of notes on request. You can undo it from the reply."),
    keywords: "create new pages notes make" },
  { key: "rename", label: T("Rename pages"), hint: T("Change page titles on request"),
    keywords: "rename title pages" },
  { key: "move", label: T("Move pages"), hint: T("Organize pages into folders"),
    keywords: "move organize folders pages file" },
  { key: "restore", label: T("Restore deleted pages"), hint: T("Bring pages back from Recently deleted on request"),
    keywords: "restore undelete recently deleted bring back trash" },
  { key: "delete", label: T("Delete pages"), hint: T("Move pages to Recently deleted on request. You can undo it from the reply."),
    keywords: "delete remove trash pages recently deleted" },
  { key: "organize", label: T("Organize folders and labels"), hint: T("Rename folders, and make, rename and apply labels, on request"),
    keywords: "organize folders labels tags rename apply" },
  { key: "organize_delete", label: T("Delete folders and labels"), hint: T("Delete a folder or a label on request, never its pages. You can undo it from the reply."),
    keywords: "delete remove folders labels tags" },
  { key: "block_edit", label: T("Edit note blocks"), hint: T("Create, edit and move notes, and transcribe handwriting, on request"),
    keywords: "edit write notes blocks transcribe handwriting" },
  { key: "comment", label: T("Comments and highlights"), hint: T("Comment on passages, reply in and resolve comment threads, and highlight passages and areas, under its own name"),
    keywords: "comment reply resolve highlight threads annotations" },
  { key: "draw", label: T("Draw on pages"), hint: T("Draw shapes, add text boxes, pictures and pages of paper on a page, on request. You can undo it from the reply."),
    keywords: "draw shapes text boxes pictures paper ink sketch" },
];
const TEXT_OF = Object.fromEntries(PERMISSION_TEXT.map((row) => [row.key, row]));
// A permission's words, or null for a key the catalog does not have.
export const permissionText = (key) => TEXT_OF[key] || null;

// The chat kinds (app/prefDefs.js CHAT_KINDS): {kind, label, hint, short},
// `short` the comparison table's column head.
export const CHAT_KIND_TEXT = [
  { kind: "folder", label: T("Folder chat"), hint: T("Home and folder views"), short: T("Folder") },
  { kind: "pdf", label: T("PDF chat"), hint: T("Pages with a PDF"), short: T("PDF") },
  { kind: "notes", label: T("Notes chat"), hint: T("Note pages"), short: T("Notes") },
];

// How many of a kind's tools stand in each state, {allow, ask, off}, over
// that kind's permission map (`perms` is agentPerms[kind]).
export function permissionCounts(kind, perms) {
  const counts = { allow: 0, ask: 0, off: 0 };
  for (const key of toolsForKind(kind)) counts[permState(perms, key)] += 1;
  return counts;
}

// The counts as a line, "17 allowed · 4 ask first", a state with none
// left out: the Settings kind's summary and the chat popover's Each tool.
export function countsLine({ allow, ask, off }) {
  return [
    allow ? tn("{n} allowed", "{n} allowed", allow) : "",
    ask ? tn("{n} asks first", "{n} ask first", ask) : "",
    off ? tn("{n} off", "{n} off", off) : "",
  ].filter(Boolean).join(" · ");
}
