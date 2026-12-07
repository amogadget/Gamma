// The export formats and import sources (docs/dev/import_export.md): what
// each one is, as the export jobs, the file pickers and the bibliography
// routes read it at startup: its id, server mode, name, dialog row,
// options and file picker. What the Export and Import dialogs say about
// each (a card's hint, an import's instructions, the switches' text, the
// summaries) and how they resolve a choice are the dialogs' own,
// transfers/transferDialog.js, which only they load.
import { T } from "../shared/i18n/i18n.js";
import { FILE_FORMATS, formatName } from "../citations/formats.js";

// `mode`: the server's name for the format (POST /api/jobs/export,
// routers/export.py); `category` the dialog's row it is on (CATEGORIES in
// transferDialog.js); `editable` the options its dialog offers as switches,
// `fixed` the values the others take; `review` a review step of its own. A
// folder exports the annotated PDFs of all its papers, so there that format
// is "Papers" (`folder`: what a folder's export changes).
export const EXPORT_FORMATS = [
  { id: "pdf", mode: "annotated-pdf", label: T("Annotated PDF"), category: "This paper",
    editable: ["highlights", "notes", "notesAt", "comments"], fixed: { bundle: false },
    folder: { category: "Papers" } },
  // A bibliography in one of BIBLIOGRAPHY_FORMATS, picked in its review
  // step (the payload's `bibFormat`), which shows the real entries, so it
  // has one without any switch. Its server mode is that format's.
  { id: "bibliography", label: T("Bibliography"), category: "This paper",
    editable: [], fixed: { highlights: false, notes: false, bundle: false }, review: true,
    folder: { category: "Papers" } },
  { id: "notespdf", mode: "notes-pdf", label: "PDF", category: "Notes",
    editable: ["highlights", "notes"], fixed: { bundle: false } },
  { id: "markdown", mode: "readable", label: T("Markdown"), category: "Notes",
    editable: ["highlights", "notes", "bundle"] },
  // A note holds everything a page has but its highlights, so it has no
  // switches.
  { id: "notability", mode: "notability", label: "Notability", category: "Handwriting apps",
    editable: [], fixed: { highlights: false, notes: true, bundle: true } },
  // A notebook holds the page's highlights, handwriting, boxes and pictures,
  // never its notes or recordings, so it has no switches either.
  { id: "goodnotes", mode: "goodnotes", label: "GoodNotes", category: "Handwriting apps",
    editable: [], fixed: { highlights: true, notes: false, bundle: true } },
  // Its zip holds the images the switches leave (notionFiles) and never the
  // PDFs (routers/export.py _NotionBuilder), so it has no Bundle switch.
  { id: "notion", mode: "notion", label: "Notion", category: "Notes",
    editable: ["highlights", "notes"], fixed: { bundle: true } },
  { id: "obsidian", mode: "obsidian", label: T("Obsidian"), category: "Library",
    editable: ["highlights", "notes", "bundle"] },
  { id: "logseq", mode: "logseq-graph", label: T("Logseq"), category: "Library",
    editable: ["bundle"], fixed: { highlights: true, notes: true } },
  { id: "zotero", mode: "zotero-rdf", label: T("Zotero"), category: "Library",
    editable: ["highlights", "notes", "bundle"] },
  { id: "gamma", mode: "gamma", label: T("Gamma"), category: "Library",
    editable: [], fixed: { highlights: true, notes: true, bundle: true } },
];

// What the Bibliography card writes: the server's citation files, each an
// export mode of its own (routers/export.py _CitationBuilder), or Formatted,
// a reference list in a citation style that the browser renders
// (citations/render.js) and saves or copies itself, with no export job.
// The files are citations/formats.js FILE_FORMATS, under its names; `bib`:
// a .bib for LaTeX, whose review offers the Overleaf steps.
const FILE_HINTS = {
  bibtex: T("For LaTeX with BibTeX or natbib"),
  biblatex: T("For LaTeX with biblatex and Biber"),
  ris: T("For EndNote, Mendeley, Zotero and other reference managers"),
  csljson: T("For Pandoc and other tools that read CSL"),
};
export const BIBLIOGRAPHY_FORMATS = [
  ...FILE_FORMATS.map((id) => ({ id, label: formatName(id), hint: FILE_HINTS[id], server: true, bib: id === "bibtex" || id === "biblatex" })),
  { id: "formatted", label: T("Reference list"), hint: T("A reference list in a citation style, as HTML, RTF or text") },
];
export const bibliographyFormat = (id) => BIBLIOGRAPHY_FORMATS.find((f) => f.id === id) || BIBLIOGRAPHY_FORMATS[0];
// The server mode a bibliography payload exports as, and the format its
// review reads (Formatted has none of its own: BibTeX's, for the CSL items).
export const bibliographyMode = (bibFormat) => (FILE_FORMATS.includes(bibFormat) ? bibFormat : "bibtex");

// The bibliography endpoint for a page or a folder (its id; routers/export.py
// ?mode=, one of the server's BIBLIOGRAPHY_FORMATS). `base` is
// `<origin>/api`: the link someone pastes into Overleaf. With `share` it
// carries a share token, which names the workspace and so needs neither a
// session nor a ?ws=. `subPages`: a page's with the pages inside it
// (`sub_pages=1`).
export function bibliographyUrl(base, { pageId = "", folder = "", share = "", subPages = false, mode = "bibtex" } = {}) {
  const token = share ? `&share=${encodeURIComponent(share)}` : "";
  const fmt = bibliographyMode(mode);
  return folder
    ? `${base}/folders/${encodeURIComponent(folder)}/export?mode=${fmt}${token}`
    : `${base}/pages/${encodeURIComponent(pageId)}/export?mode=${fmt}${subPages ? "&sub_pages=1" : ""}${token}`;
}

// The review the dialog reads before it downloads anything
// (routers/export.py GET /api/bibliography): the same entries, keys and
// left-out pages the file will have, and the file itself, in `format` (a
// bibFormat: Formatted reads BibTeX's). `subPages`: a page's with the
// pages inside it (`sub_pages=1`), as its export would hold them.
export function bibliographyPreviewUrl(base, { pageId = "", folder = "", subPages = false, format = "bibtex" } = {}) {
  const fmt = `format=${bibliographyMode(format)}`;
  return folder
    ? `${base}/bibliography?folder=${encodeURIComponent(folder)}&${fmt}`
    : `${base}/bibliography?page_id=${encodeURIComponent(pageId)}${subPages ? "&sub_pages=1" : ""}&${fmt}`;
}

// The format a server export mode is (an export job's params name the
// mode), or a card's id. A citation file's mode is the Bibliography card
// under that file's own name and `bibFormat`, so its job is titled
// "… as RIS" and its last step says what to do with an .ris.
export function exportFormatOf(mode) {
  const file = FILE_FORMATS.includes(mode) && bibliographyFormat(mode);
  if (file) return { ...EXPORT_FORMATS.find(({ id }) => id === "bibliography"), mode, label: file.label, bibFormat: file.id };
  return EXPORT_FORMATS.find((format) => format.mode === mode || format.id === mode) || null;
}

// What an export job is asked to do: the dialog's payload for a page or a
// folder, in the server's terms (routers/export.py ExportJob). A page's
// says whether the pages inside it come along (`sub_pages`); a folder's
// always bring them. A bibliography's mode is its file's.
export function exportJobBody(payload, { pageId = "", folder = "" } = {}) {
  const format = exportFormatOf(payload.format);
  const body = { ...(folder ? { folder } : { page_id: pageId, sub_pages: Boolean(payload.subPages) }),
    mode: (format?.id === "bibliography" ? bibliographyMode(payload.bibFormat) : format?.mode) || "readable",
    pdf: Boolean(payload.bundle), highlights: Boolean(payload.highlights), notes: Boolean(payload.notes) };
  // The annotated PDF's own options go with it alone.
  return format?.editable.includes("comments")
    ? { ...body, comments: Boolean(payload.comments), notes_at: payload.notesAt === "page" ? "page" : "beside" }
    : body;
}

// `category` the dialog's row; `strip` the sources that send the Settings
// preference to strip embedded annotations; `archive` the ones that read a
// .zip; `actionLabel` the button that picks a source's file, `folderLabel`
// the one that picks its folder instead, first where the browser can pick
// folders (folderZip.js), the .zip then a link; `filterFolder` leaves out of
// a picked folder what a dropped directory leaves out (fileRouting.js
// dropFilter: dot-paths such as a vault's .obsidian, .trash and .git, none
// of which Obsidian reads); `accept` what the source's file picker takes
// (`multiple`: several files, packed into one .zip named after the source,
// folderZip.js `filesUpload`).
export const IMPORT_SOURCES = [
  { id: "annots", label: T("Annotations in this PDF"), category: "This paper", strip: true, actionLabel: T("Import") },
  { id: "zotero", label: T("Zotero library"), category: "Library", strip: true, archive: true, actionLabel: T("Choose .zip…"), folderLabel: T("Choose folder…"), accept: ".zip,application/zip" },
  { id: "markdown", label: T("Markdown notes"), category: "Notes", archive: true, actionLabel: T("Choose file…"), accept: ".md,.markdown,.zip,text/markdown,application/zip" },
  { id: "noteapps", label: T("Notability & GoodNotes"), category: "Notes", archive: true, actionLabel: T("Choose files…"), accept: ".note,.ntb,.goodnotes,.zip,application/zip", multiple: true },
  { id: "notion", label: T("Notion pages"), category: "Notes", archive: true, actionLabel: T("Choose .zip…"), accept: ".zip,application/zip" },
  { id: "obsidian", label: T("Obsidian vault"), category: "Library", archive: true, actionLabel: T("Choose .zip…"), folderLabel: T("Choose vault folder…"), filterFolder: true, accept: ".zip,application/zip" },
  { id: "logseq", label: T("Logseq highlights"), category: "This paper", actionLabel: T("Choose files…") },
  { id: "gamma", label: T("Gamma export (.zip)"), category: "Library", archive: true, actionLabel: T("Choose .zip…"), accept: ".zip,application/zip" },
];

export const importSource = (id) => IMPORT_SOURCES.find((format) => format.id === id);
