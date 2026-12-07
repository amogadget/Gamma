// The viewer's side strip (the PDF's and the notebook's, Settings →
// Toolbars › Viewer tools): its configurable items in the strip's
// default order. Pure (no React, no DOM), so node tests it
// (tests/viewerToolItems.test.mjs): App places the strip's buttons with
// VIEWER_TOOLS.place, the pane draws them as tiles dragged into order
// (settings/BarConfigurator.jsx).
//
// The `viewerTools` preference (app/prefDefs.js) is a bar layout
// (shared/model/barLayout.js), { order, modes }, each item "always" on the
// strip or "hidden": a row of the ⋯ menu at the strip's end, which shows
// while some tool that applies here is hidden. A tool in use stays on the
// strip whatever its mode (App pins it): Record while recording, Translate
// while it translates or shows a translation, the pen while its tools are
// open, the armed text highlighter (its button alone) while one is on.
// Translate hidden is how the translate button is turned off.
//
// The default order is the strip's own: the PDF and the notebook viewer
// share the run up to Record, in the same places, so the viewer tours
// teach it once; what only one of them has comes after. Which viewers have
// a tool is documents/viewers.js's (`tools`), which `toolWhere` words for
// Settings; whether it applies to the open one (a touch screen's selection
// mode, nothing to draw with on a read-only page) is App's to say.
import { T } from "../shared/i18n/locales.js";
import { localeTag, t, tn } from "../shared/i18n/i18n.js";
import { defineBar } from "../shared/model/barLayout.js";
import { VIEWERS } from "../documents/viewers.js";

// Each item: `id` (its key in the preference, and its data-guide after
// "viewer."), `label` (its Settings tile and search entry; what Settings
// says about it, its hint and search synonyms, is settings/barItemWords.js,
// off the first screen), `modes` (the choices offered, in the bar's order;
// the first, Shown, the default), and
// `touch` for one App offers on touch screens alone.
export const VIEWER_TOOL_ITEMS = Object.freeze([
  {
    id: "zoom", label: T("Zoom"),
    modes: ["always", "hidden"],
  },
  {
    id: "ink", label: T("Handwriting tools"),
    modes: ["always", "hidden"],
  },
  {
    id: "record", label: T("Record audio"),
    modes: ["always", "hidden"],
  },
  {
    id: "highlighter", label: T("Text highlighter buttons"),
    modes: ["always", "hidden"],
  },
  {
    id: "translate", label: T("Translate"),
    modes: ["always", "hidden"],
  },
  {
    id: "paper", label: T("Notebook paper"),
    modes: ["always", "hidden"],
  },
  {
    id: "notesView", label: T("Notes view"),
    modes: ["always", "hidden"],
  },
  {
    id: "selectMode", label: T("Selection mode"),
    modes: ["always", "hidden"], touch: true,
  },
]);

// The strip (shared/model/barLayout.js): the preference's default and
// codec, the edits its Settings tiles make, and where each item goes.
export const VIEWER_TOOLS = defineBar(VIEWER_TOOL_ITEMS, {
  tips: { hidden: T("Hidden, it is in the ⋯ menu at the end of the strip") },
});

// The viewers whose strip has a tool (documents/viewers.js), in the
// registry's order.
export const toolViewers = (id) => Object.keys(VIEWERS).filter((kind) => VIEWERS[kind].tools.includes(id));

// Where a tool applies, in words, from the viewers that have it: "In the
// PDF and Notebook viewers", and ", on touch screens" for a `touch` one.
export function toolWhere(item) {
  const kinds = toolViewers(item.id);
  const list = new Intl.ListFormat(localeTag(), { type: "conjunction" }).format(kinds.map((kind) => t(VIEWERS[kind].word)));
  const where = tn("In the {list} viewer", "In the {list} viewers", kinds.length, { list });
  return item.touch ? t("{where}, on touch screens", { where }) : where;
}
