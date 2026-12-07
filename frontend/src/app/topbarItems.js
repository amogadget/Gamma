// The topbar's configurable items (Settings → Toolbars › Top bar), in the
// bar's default order, and where each one goes. Pure (no React, no DOM), so
// node tests it (tests/topbarItems.test.mjs): App places the items with
// TOPBAR.place, the pane draws them as tiles (settings/BarConfigurator.jsx)
// dragged into order and into the account menu's zone.
//
// The `topbar` preference (app/prefDefs.js) is a bar layout
// (shared/model/barLayout.js), { order, modes }: the order the items stand
// in, and a mode per item:
// - "always": on the bar;
// - "auto": on the bar while it has something to say (`active`: a task
//   running, failed or waiting to be downloaded; an unread Inbox item),
//   else a row of the account menu. The sync pill's auto is "on the pages
//   that sync", which the pill judges itself (collaboration/MirrorPopover.jsx),
//   so App passes it as active;
// - "hidden": a row of the account menu instead (the More sheet on a
//   phone): one click further, never gone.
// An open popover keeps its button, so an auto item does not vanish under
// the pointer while its news is read. While a tour runs or a hint is
// offered every item is on the bar, since their steps point at them. The
// phone's bottom bar has no room for the items marked `phone: false`: they
// are rows of its More sheet whatever their mode.
//
// While the page's place is split into two panes (docs/dev/tab_groups.md)
// an item shown stands on the top bar or at the end of each pane's tab
// strip, its `places` (`place` its default), and a press on one in a pane
// acts on that pane's page. The page's own buttons (Search, Share, the View
// menu) go to the panes; the rest stay on top. The sync pill has no pane
// place: the panes hold the tabs and what acts on their pages, and the pill
// reports the workspace's sync as much as the page's.
//
// Home, Back, the tabs and Account & settings are not items and keep their
// places (Account last): the account menu is where the others go, and the
// way back to this setting.
import { T } from "../shared/i18n/locales.js";
import { defineBar } from "../shared/model/barLayout.js";

// Each item: `id` (its key in the preference), `popover` (App's
// openPopover name for its panel), `label` (its Settings tile and search
// entry; what Settings says about it, its hint and search synonyms, is
// settings/barItemWords.js, off the first screen), `modes` (the choices
// offered, listed in the bar's order, which
// is the order its card offers them in) with `mode` its default where that
// is not the first, and per mode its own word (`labels`, where the generic
// Shown / Hidden would read wrong; every item offering auto names it) and
// tooltip (`tips`); `places`, where it stands while split, with `place`
// its default where that is not the top bar.
export const TOPBAR_ITEMS = Object.freeze([
  {
    id: "add", popover: "add", label: T("Add"),
    modes: ["always", "hidden"], places: ["top", "pane"],
  },
  {
    id: "tasks", popover: "downloads", label: T("Background tasks"),
    modes: ["always", "auto", "hidden"], phone: false, places: ["top", "pane"],
    labels: { always: T("Always"), auto: T("When active") },
    tips: { auto: T("While a task runs, or one failed or has a file to download") },
  },
  {
    id: "search", popover: "search", label: T("Search"),
    modes: ["always", "hidden"], places: ["top", "pane"], place: "pane",
  },
  {
    id: "share", popover: "share", label: T("Share"),
    modes: ["always", "hidden"], places: ["top", "pane"], place: "pane",
  },
  {
    id: "sync", popover: "mirror", label: T("Sync pill"),
    modes: ["always", "auto", "hidden"], mode: "auto",
    labels: { auto: T("Synced pages"), always: T("Every page") },
    tips: {
      auto: T("Only on the pages that sync with Gamma Cloud; a clone of another server syncs every page"),
      always: T("On every page of a workspace that syncs some"),
    },
  },
  {
    id: "inbox", popover: "inbox", label: T("Inbox"),
    modes: ["always", "auto", "hidden"], phone: false, places: ["top", "pane"],
    labels: { always: T("Always"), auto: T("When unread") },
    tips: { auto: T("Only while something is unread") },
  },
  {
    id: "view", popover: "menu", label: T("View menu"),
    modes: ["always", "hidden"], phone: false, places: ["top", "pane"], place: "pane",
  },
]);

// The bar (shared/model/barLayout.js): the preference's default and codec,
// the edits its Settings tiles make, and where each item goes.
export const TOPBAR = defineBar(TOPBAR_ITEMS, {
  tips: { hidden: T("Hidden, it is a row of the account menu (of More on a phone)") },
  placeLabels: { top: T("Show on the top bar"), pane: T("Show in each pane") },
  placeTips: {
    top: T("While pages are side by side, on the top bar"),
    pane: T("While pages are side by side, at the end of each pane's tabs, acting on that pane's page"),
  },
});
