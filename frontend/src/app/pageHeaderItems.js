// The page header's configurable buttons (Settings → Toolbars › Page
// header), in the header's default order, and where each one goes. Pure
// (no React, no DOM), so node tests it (tests/pageHeaderItems.test.mjs):
// App draws the live page's buttons from pageHeaderPlaces, a pane's
// stand-ins (workspace/PagePane.jsx) the same, and Settings arranges them
// as tiles (settings/BarConfigurator.jsx).
//
// The `pageHeader` preference (app/prefDefs.js) is a bar layout
// (shared/model/barLayout.js), each button "always" beside the title or
// "hidden": a row of the ⋯ at the end of the page's buttons, which shows
// while a hidden one applies to the page. The comment on the page, the
// Document menu and Delete have no other way in, so hidden is never gone.
// The state chips beside them (the editing mode, Notebook, the Zotero
// badges, the synced folder) are no buttons of this bar: they say what the
// page is, and stand before the buttons whenever they apply.
import { T } from "../shared/i18n/locales.js";
import { defineBar } from "../shared/model/barLayout.js";

// Each item: `id` (its key in the preference), `label` (its tile and
// search entry; what Settings says about it is settings/barItemWords.js),
// and its modes: shown, the default, or hidden.
export const PAGE_HEADER_ITEMS = Object.freeze([
  {
    id: "comment", label: T("Comments"), modes: ["always", "hidden"],
  },
  {
    id: "attach", label: T("Document"), modes: ["always", "hidden"],
  },
  {
    id: "info", label: T("Paper metadata"), modes: ["always", "hidden"],
  },
  {
    id: "export", label: T("Export"), modes: ["always", "hidden"],
  },
  {
    id: "delete", label: T("Delete"), modes: ["always", "hidden"],
  },
]);

export const PAGE_HEADER = defineBar(PAGE_HEADER_ITEMS, {
  tips: { hidden: T("Hidden, it is a row of the ⋯ menu at the end of the page's buttons") },
});

// The preference while no layout is stored: an empty object, which the
// profile keeps as it keeps any other.
export const PAGE_HEADER_UNSET = Object.freeze({});
export const isUnset = (value) => !!value && typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length;

// The layout in effect: the one stored, or while none is, the default with
// Export hidden for an account that turned the former Export button switch
// off (`pageExportButton` false).
export const pageHeaderLayout = (stored, exportButton = true) => (stored && !isUnset(stored) ? PAGE_HEADER.read(stored)
  : exportButton === false ? PAGE_HEADER.setMode(undefined, "export", "hidden") : PAGE_HEADER.DEFAULT);

// The buttons on a page, from the layout and what applies there
// (`applies`: {id: bool}): `all`, the ids that apply in the layout's order
// (a hidden popover's anchor keeps its place among them), `shown`, those
// beside the title, and `more`, those the ⋯ menu lists; `opts` the bars'
// place options (`guide`: a tour or a hint on screen shows every button,
// since its steps point at them).
export function pageHeaderPlaces(layout, applies, opts = {}) {
  const placed = PAGE_HEADER.place(layout, opts).filter((x) => applies[x.id]);
  const ids = (at) => placed.filter((x) => !at || x.at === at).map((x) => x.id);
  return { all: ids(), shown: ids("bar"), more: ids("menu") };
}
