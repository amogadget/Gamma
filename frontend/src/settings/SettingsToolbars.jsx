// Settings → Toolbars: what the bars offer, in which order and where —
// the top bar's buttons, the page header's and the viewer strip's tools,
// each arranged as tiles dragged between where they show and where they
// are hidden (BarConfigurator over the shared TileEditor,
// docs/dev/settings.md "Bars: order and modes"), then the text
// highlighters, the strip's and the selection bar's buttons, on the same
// editor (TextHighlighters). How things look stays in Appearance; the
// `topbar`, `page-header`, `viewer-tools` and `highlighters` entry points
// open this pane at their section, and `topbar:<id>`, `page-header:<id>` /
// `viewer-tools:<id>` (Customize… on an item) at that item's tile
// (settingsNavigation.js).
import React from "react";
import { PaneHead } from "./SettingsPaneKit";
import { BarConfigurator, GlyphStack } from "./BarConfigurator";
import { TextHighlighters } from "./TextHighlighters";
import { SECTION_PREFS } from "./sectionPrefs.js";
import { BAR_ITEM_WORDS } from "./barItemWords.js";
import { useSettingsNav } from "./settingsNav.js";
import {
  ExportIcon, FileTextIcon, FitWidthIcon, HighlightIcon, InfoIcon, LanguagesIcon, MessageSquareIcon, MicIcon, PanelTopIcon,
  PaperclipIcon, PenIcon, SettingsIcon, SheetIcon, SlidersIcon, TextCursorIcon, TrashIcon, ZoomInIcon, ZoomOutIcon,
} from "../shared/ui/Icons";
import { MenuItem } from "../shared/ui/Menus";
import { TOPBAR } from "../app/topbarItems.js";
import { TOPBAR_ICONS } from "../app/topbarIcons.js";
import { PAGE_HEADER, pageHeaderLayout } from "../app/pageHeaderItems.js";
import { VIEWER_TOOLS, toolWhere } from "../app/viewerToolItems.js";
import { VIEWERS } from "../documents/viewers.js";
import { HighlighterGlyph } from "../pdf/MarkTools.jsx";
import { DEFAULT_PALETTE, normalizePalette } from "../shared/model/palette.js";
import { t } from "../shared/i18n/i18n.js";

// The strip's glyph per item of app/viewerToolItems.js (the top bar's are
// app/topbarIcons.js, which the panes' stand-ins share): a new item there
// is a new tile here, given its glyph below. The Inbox's tile is only for
// an account that has one.
const VIEWER_TOOL_ICONS = {
  zoom: ZoomInIcon, ink: PenIcon, record: MicIcon, highlighter: HighlightIcon, translate: LanguagesIcon, paper: SheetIcon, notesView: FileTextIcon,
  selectMode: TextCursorIcon,
};
// The page header's, per item of app/pageHeaderItems.js, as the header draws them.
const PAGE_HEADER_ICONS = { comment: MessageSquareIcon, attach: PaperclipIcon, info: InfoIcon, export: ExportIcon, delete: TrashIcon };
// The strip's previews: each viewer whose strip has tools
// (documents/viewers.js), by its word.
const STRIP_PREVIEWS = Object.keys(VIEWERS).filter((kind) => VIEWERS[kind].tools.length).map((kind) => [kind, VIEWERS[kind].word]);
const ZOOM_TRIO = [ZoomOutIcon, ZoomInIcon, FitWidthIcon];

// A phone's bottom bar has no room for some items: their tooltip says so.
const topbarNote = (item) => (item.phone === false ? t("On a phone it is always in More") : "");
// A strip tool's tooltip says which viewers have it; the preview fades it
// where the viewer shown lacks it.
const stripNote = (item) => toolWhere(item);
const stripFade = (item, kind) => (VIEWERS[kind]?.tools.includes(item.id) ? "" : t("Not in the {viewer} viewer", { viewer: t(VIEWERS[kind].word) }));

export function ToolbarSettings({ value }) {
  const nav = useSettingsNav();
  const palette = normalizePalette(value.palette) || DEFAULT_PALETTE;
  const hl = value.textHighlighter;
  const strip = VIEWER_TOOLS.read(value.viewerTools);
  // The strip draws Zoom's three buttons together, and a button per shown
  // text highlighter, in its look.
  const stripGlyph = (item) => {
    if (item.id === "zoom") return <GlyphStack icons={ZOOM_TRIO} />;
    if (item.id !== "highlighter" || !hl?.shown?.length) return null;
    return (
      <span className="barMarks">
        {hl.shown.map((p) => <span key={p.id} className="barMark"><HighlighterGlyph preset={p} size={14} /></span>)}
      </span>
    );
  };
  // The text highlighter buttons' menu leads to the highlighters.
  const stripExtra = (item, close) => (item.id === "highlighter" && nav ? [
    <MenuItem key="highlighters" icon={SettingsIcon} onClick={() => { close(); nav.go("highlighters"); }}>{t("Edit highlighters…")}</MenuItem>,
  ] : []);
  // The page header's state chips, which stand before its buttons whenever they apply.
  const headerFixed = [{
    id: "status", label: t("Page status"), glyph: <SlidersIcon size={16} />,
    title: t("The page's editing mode, Notebook, its Zotero and synced-folder chips: shown before the buttons whenever they apply"),
  }];
  return (
    <div className="toolbarSettings">
      <PaneHead icon={PanelTopIcon} title={t("Toolbars")} />

      <BarConfigurator frame="topbar" itemWords={BAR_ITEM_WORDS.topbar} title={t("Top bar")} scope="account" prefs={SECTION_PREFS.toolbars["Top bar"]}
        bar={TOPBAR} value={value.topbar} onChange={value.setTopbar} setStatus={value.setStatus} icons={TOPBAR_ICONS}
        filter={(item) => item.id !== "inbox" || value.hasInbox} note={topbarNote}
        resetSaid={t("Top bar reset.")}
        resetTitle={t("Every button back on the bar in the default order, the sync pill on synced pages, and the page's own buttons in each pane while pages are side by side")} />

      <BarConfigurator frame="header" itemWords={BAR_ITEM_WORDS["page-header"]} title={t("Page header")} scope="account" prefs={SECTION_PREFS.toolbars["Page header"]}
        bar={PAGE_HEADER} value={pageHeaderLayout(value.pageHeader, value.pageExportButton)} onChange={value.setPageHeader}
        setStatus={value.setStatus} icons={PAGE_HEADER_ICONS} fixed={headerFixed}
        resetSaid={t("Page header reset.")}
        resetTitle={t("Every button back beside the page's title, in the default order")} />

      <BarConfigurator frame="strip" itemWords={BAR_ITEM_WORDS["viewer-tools"]} title={t("Viewer tools")} scope="account" prefs={SECTION_PREFS.toolbars["Viewer tools"]}
        bar={VIEWER_TOOLS} value={value.viewerTools} onChange={value.setViewerTools} setStatus={value.setStatus} icons={VIEWER_TOOL_ICONS}
        previews={STRIP_PREVIEWS} fade={stripFade} glyph={stripGlyph} note={stripNote} extra={stripExtra}
        resetSaid={t("Viewer tools reset.")}
        resetTitle={t("Every tool back on the viewer's strip, in the default order")} />

      <TextHighlighters hl={hl} presets={value.highlightPresets} palette={palette}
        stripHidden={strip.modes.highlighter === "hidden"}
        onShowStrip={() => value.setViewerTools(VIEWER_TOOLS.setMode(strip, "highlighter", "always"))} />
    </div>
  );
}
