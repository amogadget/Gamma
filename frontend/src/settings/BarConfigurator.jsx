// A bar arranged as tiles (docs/dev/settings.md "Bars: order and modes"):
// Settings → Toolbars › Top bar, › Page header and › Viewer tools, each a
// TileEditor (TileEditor.jsx) over a defineBar bar
// (shared/model/barLayout.js): this file says what the zones mean for the
// bar and the preview, and draws the miniature over them.
//
// In the one card, under the section's header (its action Reset, whose
// pill offers Undo):
// - a Preview choice, which decides what the zones are: the top bar's One
//   pane ("On the top bar", "In the account menu"), Side by side (and
//   "Beside each pane's tabs") and Phone ("On the bottom bar", "In More",
//   where what the phone's bar has no room for stands muted, out of the
//   drag); the strip's per viewer ("On the strip", "In the ⋯ menu", a tool
//   the viewer lacks faded); the page header has none ("Beside the
//   title", "In the page's ⋯ menu", its state chips muted first);
// - the miniature, a read-only picture of the bar as the layout makes it
//   (the fixed chrome muted, the tile being dragged or whose menu is open
//   marked on it), beside the zones for the strip where the pane has room;
// - the zones of tiles, and a muted line on how they move and what a
//   dashed or a faded tile means while one is drawn.
//
// A drop is one edit, bar.drop (a mode, a place and a move together); the
// tile's menu adds the item's own choices (barItemRows: how it shows,
// where it stands while side by side outside that preview) and the
// caller's `extra` rows. `filter` leaves out what does not apply to this
// account (the Inbox without one): it keeps its place in the order.
import React from "react";
import { Section, Segmented } from "./SettingsKit";
import { TileEditor } from "./TileEditor";
import { barItemRows } from "../app/barItemMenu.jsx";
import {
  ArrowLeftIcon, EyeOffIcon, FileTextIcon, HomeIcon, MenuIcon, MoreIcon, PanelTopIcon, SparklesIcon, UserIcon,
} from "../shared/ui/Icons";
import { T, t } from "../shared/i18n/i18n.js";
import "./barConfigurator.css";

const everyItem = () => true;
const noFade = () => "";
// The dialog's phone layout (SettingsDialog.jsx): there the top bar opens
// on its Phone preview, the bar the person uses.
const PHONE_LAYOUT = "(max-width: 620px)";
const onPhone = () => !!globalThis.matchMedia?.(PHONE_LAYOUT).matches;

const TOPBAR_PREVIEWS = [["one", T("One pane")], ["split", T("Side by side")], ["phone", T("Phone")]];
// Each zone's name (its box's head, the live region's) and its row in a
// tile's menu, per kind of preview.
const ZONE_WORDS = {
  topbar: {
    bar: [T("On the top bar"), T("Show on the top bar")],
    pane: [T("Beside each pane's tabs"), T("Show beside each pane's tabs")],
    menu: [T("In the account menu"), T("Hide in the account menu")],
  },
  phone: { bar: [T("On the bottom bar"), T("Show on the bottom bar")], menu: [T("In More"), T("Hide in More")] },
  strip: { bar: [T("On the strip"), T("Show on the strip")], menu: [T("In the ⋯ menu"), T("Hide in the ⋯ menu")] },
  header: { bar: [T("Beside the title"), T("Show beside the title")], menu: [T("In the page's ⋯ menu"), T("Hide in the page's ⋯ menu")] },
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Chrome that is always there: drawn muted.
function Fixed({ icon: Icon, className = "" }) {
  return <span className={`barFixed ${className}`}><Icon size={14} /></span>;
}

// A sketch of a page's text: a few lines of different lengths.
function Sketch({ lines = 3, className = "" }) {
  return (
    <span className={`barSketch ${className}`}>
      {Array.from({ length: lines }, (_, i) => <span key={i} className="barSketchLine" />)}
    </span>
  );
}

// The bar as the layout makes it, a picture: `chips(zone)` its items in a
// zone; `more` whether its ⋯ shows (the strip's, the page header's).
function Miniature({ frame, preview, chips, more }) {
  if (frame === "strip") {
    return (
      <div className="barWin viewer">
        <div className="barMiniStrip">{chips("bar")}{more ? <Fixed icon={MoreIcon} /> : null}</div>
        <span className="barMiniSheet"><Sketch lines={6} /></span>
      </div>
    );
  }
  if (frame === "header") {
    return (
      <div className="barWin pageHead">
        <div className="barMiniHead">
          <span className="barMiniTitle">{t("Patterns in nature")}</span>
          <span className="barMiniHeadBtns">{chips("bar")}{more ? <Fixed icon={MoreIcon} /> : null}</span>
        </div>
        <div className="barWinBody"><Sketch lines={2} /></div>
      </div>
    );
  }
  if (preview === "phone") {
    return (
      <div className="barWin phone">
        <div className="barWinBody tall"><Sketch lines={4} /></div>
        <div className="barMini phoneBar">
          <span className="barMiniViews"><Fixed icon={HomeIcon} /><Fixed icon={FileTextIcon} /><Fixed icon={SparklesIcon} /></span>
          {chips("bar")}
          <Fixed icon={MenuIcon} className="more" />
        </div>
      </div>
    );
  }
  const split = preview === "split";
  const pane = (on) => (
    <div className="barMiniPane">
      <div className="barMiniPaneBar">
        <span className="barMiniTabs"><span className={`barMiniTab${on ? " on" : ""}`} /></span>
        {chips("pane")}
      </div>
      <div className="barWinBody"><Sketch /></div>
    </div>
  );
  return (
    <div className="barWin">
      <div className="barMini top">
        <Fixed icon={HomeIcon} /><Fixed icon={ArrowLeftIcon} className="back" />
        <span className="barMiniTabs">{split ? null : <><span className="barMiniTab on" /><span className="barMiniTab" /></>}</span>
        {chips("bar")}
        <Fixed icon={UserIcon} className="avatar" />
      </div>
      {split ? <div className="barMiniPanes">{pane(true)}{pane(false)}</div> : <div className="barWinBody"><Sketch lines={2} /></div>}
    </div>
  );
}

// `frame` "topbar" (previews One pane, Side by side, Phone), "strip"
// (`previews` [[id, word]], `fade(item, preview)` the words why a tool is
// faded there, "" where it applies) or "header". `icons` each item's
// glyph, `glyph(item)` its own drawing on the miniature (the strip's zoom
// trio, its highlighters); `itemWords` the bar's entry of barItemWords.js
// (each item's hint, its tile tooltip's line); `note(item, preview)` words
// for its tile's tooltip; `extra(item, close)` rows of its tile's menu; `fixed` the
// header's muted tiles before its items. `setStatus(msg, action)` the
// app's pill, for Reset's Undo (`resetSaid`).
export function BarConfigurator({ itemWords, frame = "topbar", bar, value, onChange, setStatus, title, scope, prefs, resetTitle, resetSaid,
  icons, glyph, filter = everyItem, previews, fade = noFade, note, extra, fixed,
}) {
  const strip = frame === "strip";
  const header = frame === "header";
  const layout = bar.read(value);
  const choices = strip ? previews : header ? null : TOPBAR_PREVIEWS;
  const [preview, setPreview] = React.useState(() => (frame === "topbar" && onPhone() ? "phone" : choices?.[0][0] || ""));
  const phone = frame === "topbar" && preview === "phone";
  const where = frame === "topbar" ? { split: preview === "split", phone } : {};
  // what the phone's bar has no room for is not moved in its preview
  const roomless = (x) => phone && x.phone === false;
  const movable = (x) => filter(x) && !roomless(x);
  const all = layout.order.map(bar.item).filter(filter);
  const items = all.filter((x) => !roomless(x));
  const words = header ? ZONE_WORDS.header : strip ? ZONE_WORDS.strip : phone ? ZONE_WORDS.phone : ZONE_WORDS.topbar;
  const zoneIds = preview === "split" ? ["bar", "pane", "menu"] : ["bar", "menu"];
  const faded = (x) => (strip ? fade(x, preview) : "");
  const glyphOf = (x, size = 16) => (icons[x.id] ? React.createElement(icons[x.id], { size }) : null);

  const apply = (next) => {
    if (same(next, layout)) return false;
    onChange(next);
    return true;
  };
  const reset = () => {
    const before = layout;
    onChange(bar.DEFAULT);
    setStatus?.(resetSaid, { label: t("Undo"), run: () => onChange(before) });
  };

  const zones = zoneIds.map((id) => ({
    id, label: t(words[id][0]), moveTo: t(words[id][1]), tray: id === "menu",
    icon: id === "menu" ? (phone ? MenuIcon : EyeOffIcon) : id === "pane" ? PanelTopIcon : null,
    accepts: (item) => bar.accepts(item, id, where),
    why: id === "pane" ? () => t("It stays on the top bar") : undefined,
    empty: id === "menu" ? t("Nothing hidden. Drag a tile here to hide it.") : t("Drag a tile here"),
    fixed: id === "menu" && phone ? all.filter(roomless).map((x) => ({
      id: x.id, label: t(x.label), glyph: glyphOf(x), title: t("A phone's bar has no room for {label}: it is always in More", { label: t(x.label) }),
    })) : id === "bar" && fixed ? fixed : undefined,
    fixedAt: header ? "start" : undefined,
  }));
  const tile = (x) => {
    const auto = layout.modes[x.id] === "auto";
    const off = faded(x);
    const label = t(x.label);
    return {
      label, glyph: glyphOf(x), auto, faded: !!off,
      title: [itemWords?.[x.id]?.hint ? `${label}: ${t(itemWords[x.id].hint)}` : label, auto ? t(bar.modeTip(x, "auto")) : "", note?.(x, preview) || "", off].filter(Boolean).join("\n"),
      state: [auto ? t(bar.modeLabel(x, "auto")) : "", off].filter(Boolean).join(", "),
    };
  };
  const menuTop = (x, close) => [
    ...barItemRows({ bar, value: layout, id: x.id, onChange: apply, close, places: preview !== "split" }),
    ...(extra?.(x, close) || []),
  ];
  // The miniature's chips in a zone, the dragged or menu's tile marked.
  const shownIn = (z) => all.filter((x) => bar.zoneOf(layout, x.id, where) === z);
  const stage = (active) => (
    <Miniature frame={frame} preview={preview}
      more={(strip || header) && all.some((x) => layout.modes[x.id] === "hidden" && !faded(x))}
      chips={(z) => (
        <span className="barZone">
          {shownIn(z).map((x) => (
            <span key={x.id} className={`barChip${layout.modes[x.id] === "auto" ? " auto" : ""}${faded(x) ? " faded" : ""}${active === x.id ? " active" : ""}`}>
              {glyph?.(x) || glyphOf(x, 14)}
            </span>
          ))}
        </span>
      )} />
  );
  const autoDrawn = items.some((x) => layout.modes[x.id] === "auto");
  const fadedOne = items.find((x) => faded(x));
  const caption = (
    <>
      <span>{t("Drag a tile to move or hide it, or press it for more")}</span>
      {autoDrawn ? <span className="barLegend"><span className="barLegendMark auto" />{t("Shows only when it has something to show")}</span> : null}
      {fadedOne ? <span className="barLegend"><span className="barLegendMark faded" />{faded(fadedOne)}</span> : null}
    </>
  );
  return (
    <Section title={title} scope={scope} prefs={prefs} plain
      action={(
        <button type="button" className="uiBtn sm" disabled={bar.isDefault(layout)} title={resetTitle} onClick={reset}>
          {t("Reset")}
        </button>
      )}>
      <TileEditor label={title} frame={frame} className="barTiles" stage={stage} zones={zones} items={items}
        zoneOf={(id) => bar.zoneOf(layout, id, where)} tile={tile} menuTop={menuTop} caption={caption}
        onDrop={(id, zone, to) => apply(bar.drop(layout, id, zone, to, { ...where, isVisible: movable }))}
        head={choices ? (
          <div className="barPreview" role="group" aria-label={t("Preview")}>
            <span className="barPreviewLabel" aria-hidden="true">{t("Preview")}</span>
            <Segmented value={preview} onChange={setPreview} options={choices} />
          </div>
        ) : null} />
    </Section>
  );
}

// A chip that stands for several buttons the bar keeps together (the
// strip's Zoom: zoom out, zoom in and fit), drawn as they stand.
export function GlyphStack({ icons }) {
  return <span className="barStack">{icons.map((Icon, i) => <Icon key={i} size={14} />)}</span>;
}
