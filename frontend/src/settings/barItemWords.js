// What Settings says about each bar item (app/topbarItems.js,
// viewerToolItems.js, pageHeaderItems.js): `hint`, the line its tile's
// tooltip and its search entry show, and `keywords`, English synonyms for
// the settings search. Kept here, in the lazy Settings chunk, rather than
// in the registries the first screen loads, since only Settings reads
// them; tests/settingsSearch.test.mjs makes sure every item has its words
// and no words are left without an item. By bar, then item id.
import { T } from "../shared/i18n/locales.js";

export const BAR_ITEM_WORDS = Object.freeze({
  topbar: {
    add: { hint: T("New pages and notebooks, uploads, a paper by its link"), keywords: "plus new page notebook upload URL DOI arXiv" },
    tasks: { hint: T("Exports, backups, imports, downloads and uploads"), keywords: "auto tasks progress activity spinner" },
    search: { hint: T("Its shortcut opens it either way"), keywords: "find magnifier" },
    share: { hint: T("The open page's link, or the open folder's"), keywords: "link sharing" },
    sync: { hint: T("A page's sync with Gamma Cloud, or a clone's with its server"), keywords: "sync status publish published pages Gamma Cloud clone every page" },
    inbox: { hint: T("Mentions, replies, shares and invitations"), keywords: "auto bell unread notifications" },
    view: { hint: T("Windows, undo and redo, the palettes, import and export"), keywords: "hamburger windows import export" },
  },
  "viewer-tools": {
    zoom: { hint: T("Zoom out, zoom in and fit to width, together"), keywords: "zoom in out fit width magnify scale" },
    ink: { hint: T("The pen, highlighter, eraser and the rest of the markup strip"), keywords: "pen pencil ink draw markup highlighter eraser" },
    record: { hint: T("What you write meanwhile replays in step with it"), keywords: "microphone mic audio recording voice" },
    highlighter: { hint: T("A button per text highlighter; with one on, a selection is marked at once"), keywords: "highlight marker colour color select text quick preset underline wavy squiggly strikethrough definition question copy duplicate" },
    translate: { hint: T("The page in another language"), keywords: "translation language translated view translation button translate button shortcut" },
    paper: { hint: T("A page's size, pattern and color"), keywords: "paper sheet ruled grid lined background" },
    notesView: { hint: T("The pages among the notes"), keywords: "notes outline back to notes" },
    selectMode: { hint: T("A drag selects text, or draws an area note"), keywords: "select text rectangle area touch finger" },
  },
  "page-header": {
    comment: { hint: T("The page's own comment thread"), keywords: "comment thread discuss reply" },
    attach: { hint: T("Attach a document, or the attached one's menu"), keywords: "attach PDF file upload replace detach download paperclip" },
    info: { hint: T("Authors, venue, DOI and cite key"), keywords: "metadata info citation authors DOI cite key" },
    export: { hint: T("This page as a PDF, Markdown and more; Export… stays in the View menu"), keywords: "export download annotated PDF markdown" },
    delete: { hint: T("Move this page to the trash"), keywords: "delete trash remove bin" },
  },
});

// An item's words, by its bar's key in BAR_ITEM_WORDS.
export const barItemWords = (bar, id) => BAR_ITEM_WORDS[bar]?.[id] || { hint: "", keywords: "" };
