// Tiles arranged by dragging them between zones (docs/dev/settings.md
// "Settings primitives" and "Bars: order and modes"), as a phone's quick
// settings are edited: the one editor of Settings → Toolbars, for the top
// bar, the page header and the viewer's strip (BarConfigurator.jsx, a
// defineBar bar's adapter) and for the text highlighters
// (TextHighlighters.jsx). It knows nothing of what its tiles stand for:
// the caller gives the zones, which zone holds each item, a tile's face
// and the one edit a move is.
//
// What it draws, as one card (`.tileCard`, a role="group" named `label`):
// - `head`, a row at its top (a bar's Preview choice, a notice);
// - `stage`, a read-only picture of the result beside or over the zones
//   (a bar's miniature); a function gets the id of the tile being dragged
//   or whose menu is open, so the picture can mark it;
// - the zones, each a labelled box (a tray, `tray`, dashed: where hidden
//   things go) holding a wrapping grid of tiles. A tile is a glyph over its
//   label, the same in every zone, a dashed border for one that shows
//   only while it has something to show (`auto`), faded for one that does
//   not apply to what is previewed, with an optional badge (a key). A
//   zone's `fixed` tiles are drawn muted and stay where they are, out of
//   the drag (a phone's More keeps what its bar has no room for);
// - `caption`, a muted line under the zones, and `below`, an editor of the
//   selected tile (a highlighter's).
//
// Moving a tile: a press dragged (useDragOrder with a zone per box, "hold":
// a mouse past 6 px, a finger or pen held, so a finger's vertical swipe
// still scrolls the pane) along its zone or into another, a bar in the gap
// where it would land; a zone that refuses it (`accepts`) dims and says
// why (`why`), in its head and in the live region, and a release there
// calls `onRefuse`. A press that does not drag is the tile's tap: it opens
// the tile's menu, or with `onSelect` selects it for the editor below (the
// menu is then the right-click's). The menu: the caller's rows
// (`menuTop`), a row per other zone (`moveTo`, off with `why` where it
// refuses), Move earlier and Move later, the caller's last rows
// (`menuEnd`).
//
// The keyboard: each zone is a listbox, one tab stop; the arrow keys walk
// it (up and down by line), Home and End to its ends; Alt with ← or →
// moves the tile a place, with Home or End to an end, with ↑ or ↓ to the
// end of the zone before or after; Enter or Space is the tap; Shift+F10
// or the context menu key opens the menu. Every move is said in a polite
// live region ("Search: Beside each pane's tabs, 1 of 3"), and the moved
// tile keeps the focus.
//
// `onDrop(id, zone, to)` makes the one edit, `to` the slot among the zone's
// tiles as drawn (the tile counted where it stands in that zone already),
// and returns whether anything changed.
import React from "react";
import { createPortal } from "react-dom";
import { Caption } from "./SettingsPaneKit";
import { ContextMenu, MenuItem, menuGroups } from "../shared/ui/Menus";
import { menuAnchor } from "../shared/ui/placement.js";
import { useDragOrder } from "../shared/ui/useDragOrder.js";
import { ArrowLeftIcon, ArrowRightIcon } from "../shared/ui/Icons";
import { t } from "../shared/i18n/i18n.js";
import "./tileEditor.css";

// A zone's drop area: its box, a little larger, never reaching the next
// zone (the zones stand a text block's pad apart).
const around = (el, by = 4) => {
  const r = el?.getBoundingClientRect();
  return r ? { left: r.left - by, right: r.right + by, top: r.top - by, bottom: r.bottom + by } : null;
};

// The option a line up or down from `at`, nearest across: the next line's
// (or the previous line's) whose middle is closest to this one's; null on
// the first or last line.
function lineStep(options, at, down) {
  const rects = options.map((el) => el.getBoundingClientRect());
  const here = rects[at];
  const other = rects.filter((r) => (down ? r.top > here.bottom - 1 : r.bottom < here.top + 1));
  if (!other.length) return null;
  const top = down ? Math.min(...other.map((r) => r.top)) : Math.max(...other.map((r) => r.top));
  const mid = here.left + here.width / 2;
  let best = null;
  rects.forEach((r, i) => {
    if (Math.abs(r.top - top) >= 1) return;
    if (best == null || Math.abs(r.left + r.width / 2 - mid) < Math.abs(rects[best].left + rects[best].width / 2 - mid)) best = i;
  });
  return best;
}

// `zones`: [{id, label, icon?, detail?, empty?, tray?, moveTo (its menu
// row's words), accepts?(id), why?(id), fixed?: [{id, label, glyph,
// title}], fixedAt?: "start"}]. `items`: the movable things, in order,
// each with an `id`. `zoneOf(id)` the zone holding one. `tile(item)` its
// face: {label, glyph, title?, state? (spoken after the label), badge?,
// auto?, faded?}.
export function TileEditor({
  label, frame, head, stage, zones, items, zoneOf, tile, onDrop, onRefuse, menuTop, menuEnd, selected, onSelect,
  caption, below, className = "",
}) {
  const uid = React.useId();
  const [said, setSaid] = React.useState("");
  const [menu, setMenu] = React.useState(null); // {id, x, y, flipY, el}
  const [stops, setStops] = React.useState({}); // zone → the tile holding its tab stop
  const rootRef = React.useRef(null);
  const grids = React.useRef({});
  const boxes = React.useRef({});
  const moved = React.useRef(null); // a tile just moved: said, and given the focus once drawn
  const byId = new Map(items.map((x) => [x.id, x]));
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const inZone = (z) => items.filter((x) => zoneOf(x.id) === z);
  const takes = (z, id) => !z.accepts || z.accepts(id);
  const why = (z, id) => z?.why?.(id) || t("It can't go there");

  const move = (id, zone, to) => {
    if (!onDrop(id, zone, to)) return false;
    moved.current = id;
    return true;
  };
  const refuse = (id, zone) => {
    setSaid(why(zoneById.get(zone), id));
    onRefuse?.(id, zone);
  };
  const { sourceProps, drag } = useDragOrder({
    containerRef: rootRef, start: "hold", onStatus: setSaid, onRefuse: refuse,
    onMove: (id, to, zone) => move(id, zone, to),
    zones: zones.map((z) => ({
      id: z.id, wrap: true, accepts: (id) => takes(z, id), bounds: () => around(boxes.current[z.id]),
      ref: { get current() { return grids.current[z.id] || null; } },
    })),
  });

  // A move, said once drawn: the tile's zone and its place there; the
  // focus goes to the tile unless its menu stays open (Move earlier/later).
  React.useLayoutEffect(() => {
    const id = moved.current;
    if (!id) return;
    moved.current = null;
    const x = byId.get(id);
    const z = x && zoneById.get(zoneOf(id));
    if (!z) return;
    const list = inZone(z.id);
    setSaid(t("{label}: {where}, {n} of {count}", { label: tile(x).label, where: z.label, n: list.indexOf(x) + 1, count: list.length }));
    setStops((s) => (s[z.id] === id ? s : { ...s, [z.id]: id }));
    if (!menu) rootRef.current?.querySelector(`.tile[data-order-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  });

  const openMenu = (id, el) => setMenu({ id, el, ...menuAnchor(el.getBoundingClientRect()) });
  const closeMenu = () => {
    const el = menu?.el;
    setMenu(null);
    // back to its tile from the menu (Escape, a row), not from a press elsewhere
    const a = document.activeElement;
    if (el?.isConnected && (!a || a === document.body || a.closest?.(".ctxMenu"))) el.focus({ preventScroll: true });
  };

  // A zone's keys (see the head comment); the target is one of its options.
  const keys = (e, z) => {
    const el = e.target.closest?.('[role="option"]');
    if (!el || !e.currentTarget.contains(el)) return;
    const id = el.dataset.orderId;
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      if (id) { e.preventDefault(); openMenu(id, el); }
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      if (!id) {
        // a fixed tile moves nowhere, but the chord is still the editor's, not the browser's (Alt+← is Back)
        if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) e.preventDefault();
        return;
      }
      const list = inZone(z.id);
      const at = list.findIndex((x) => x.id === id);
      const within = { ArrowLeft: at - 1, ArrowRight: at + 2, Home: 0, End: list.length }[e.key];
      if (within !== undefined) {
        e.preventDefault();
        if (within >= 0 && within <= list.length && within !== at && within !== at + 1) move(id, z.id, within);
        return;
      }
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const next = zones[zones.indexOf(z) + (e.key === "ArrowUp" ? -1 : 1)];
      if (!next) return;
      if (takes(next, id)) move(id, next.id, inZone(next.id).length);
      else refuse(id, next.id);
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const options = [...e.currentTarget.querySelectorAll('[role="option"]')];
    const at = options.indexOf(el);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: options.length - 1 }[e.key]
      ?? (e.key === "ArrowUp" || e.key === "ArrowDown" ? lineStep(options, at, e.key === "ArrowDown") : undefined);
    if (to == null || to < 0 || to >= options.length) return;
    e.preventDefault();
    options[to].focus();
  };

  const tileEl = (x, z, stop) => {
    const face = tile(x);
    const on = selected != null && selected === x.id;
    return (
      <button key={x.id} type="button" role="option" aria-selected={stop} tabIndex={stop ? 0 : -1}
        aria-current={on ? "true" : undefined} aria-haspopup={onSelect ? undefined : "menu"}
        aria-label={[face.label, face.state].filter(Boolean).join(", ")} title={face.title || face.label}
        aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Shift+F10"
        data-order-id={x.id} data-setting={face.label}
        className={`tile${face.auto ? " auto" : ""}${face.faded ? " faded" : ""}${on ? " selected" : ""}${drag?.id === x.id ? " lifted" : ""}`}
        onClick={(e) => (onSelect ? onSelect(x.id) : openMenu(x.id, e.currentTarget))}
        // ui-allow context-menu: a held finger is the tile's drag (useDragOrder "hold"), so a right-click alone opens its menu
        onContextMenu={(e) => {
          e.preventDefault();
          // ui-allow pointer-kind: a finger's long press is the drag's hold, not a menu
          if (e.nativeEvent.pointerType !== "touch") openMenu(x.id, e.currentTarget);
        }}
        onFocus={() => { if (stops[z] !== x.id) setStops((s) => ({ ...s, [z]: x.id })); }}
        {...sourceProps(x.id)}>
        <span className="tileIcon" aria-hidden="true">{face.glyph}</span>
        <span className="tileLabel">{face.label}</span>
        {face.badge ? <span className="tileBadge" aria-hidden="true">{face.badge}</span> : null}
      </button>
    );
  };
  // A fixed tile is a control as its neighbours are (it zooms with the
  // Interface size), inert, and a jump's target by its label (a search for
  // an item the phone keeps in More lands on it).
  const fixedEl = (f, stop) => (
    <button key={f.id} type="button" role="option" aria-selected="false" aria-disabled="true" tabIndex={stop ? 0 : -1} className="tile fixed"
      data-setting={f.label} title={f.title || f.label}>
      <span className="tileIcon" aria-hidden="true">{f.glyph}</span>
      <span className="tileLabel">{f.label}</span>
    </button>
  );
  const zoneEl = (z) => {
    const list = inZone(z.id);
    const fixed = z.fixed || [];
    const stopId = list.some((x) => x.id === stops[z.id]) ? stops[z.id] : list[0]?.id;
    const fixedStop = !list.length ? fixed[0]?.id : null;
    const refused = drag?.refused === z.id;
    const Icon = z.icon;
    const lead = z.fixedAt === "start" ? fixed.map((f) => fixedEl(f, f.id === fixedStop)) : null;
    const tail = z.fixedAt === "start" ? null : fixed.map((f) => fixedEl(f, f.id === fixedStop));
    return (
      <div key={z.id} ref={(el) => { boxes.current[z.id] = el; }} data-zone={z.id}
        className={`tileZone${z.tray ? " tray" : ""}${drag?.zone === z.id ? " dropping" : refused ? " refused" : ""}`}>
        <div className="tileZoneHead">
          {Icon ? <Icon size={14} /> : null}
          <span className="tileZoneLabel" id={`${uid}-${z.id}`}>{z.label}</span>
          {refused || z.detail ? <span className={`tileZoneDetail${refused ? " why" : ""}`}>{refused ? why(z, drag.id) : z.detail}</span> : null}
        </div>
        <div className="tileGrid" role="listbox" aria-labelledby={`${uid}-${z.id}`} aria-orientation="horizontal"
          ref={(el) => { grids.current[z.id] = el; }} onKeyDown={(e) => keys(e, z)}>
          {lead}
          {list.map((x) => tileEl(x, z.id, x.id === stopId))}
          {tail}
          {!list.length && !fixed.length ? <span className="tileEmpty">{z.empty || t("Drag a tile here")}</span> : null}
          {drag?.zone === z.id && drag.bar ? <span className="dropBar tileDropBar" style={drag.bar} aria-hidden="true" /> : null}
        </div>
      </div>
    );
  };

  const m = menu ? byId.get(menu.id) : null;
  let menuEl = null;
  if (m) {
    const z = zoneById.get(zoneOf(m.id));
    const list = z ? inZone(z.id) : [];
    const at = list.indexOf(m);
    menuEl = (
      <ContextMenu x={menu.x} y={menu.y} flipY={menu.flipY} onClose={closeMenu} aria-label={t("Actions for {name}", { name: tile(m).label })}>
        {menuGroups(
          menuTop?.(m, closeMenu) || [],
          zones.filter((o) => o !== z).map((o) => {
            const ok = takes(o, m.id);
            return (
              <MenuItem key={o.id} icon={o.icon} disabled={!ok} title={ok ? undefined : why(o, m.id)}
                onClick={() => { setMenu(null); move(m.id, o.id, inZone(o.id).length); }}>{o.moveTo}</MenuItem>
            );
          }),
          z ? [
            <MenuItem key="earlier" icon={ArrowLeftIcon} keys="Alt+←" disabled={at <= 0} onClick={() => move(m.id, z.id, at - 1)}>
              {t("Move earlier")}
            </MenuItem>,
            <MenuItem key="later" icon={ArrowRightIcon} keys="Alt+→" disabled={at < 0 || at >= list.length - 1} onClick={() => move(m.id, z.id, at + 2)}>
              {t("Move later")}
            </MenuItem>,
          ] : [],
          menuEnd?.(m, closeMenu) || [],
        )}
      </ContextMenu>
    );
  }
  const dragged = drag ? byId.get(drag.id) : null;
  const ghost = dragged ? tile(dragged) : null;
  const active = drag?.id || menu?.id || null;
  return (
    <div className={`tileCard ${className}`.trim()} data-frame={frame || undefined} ref={rootRef} role="group" aria-label={label}>
      {head ? <div className="tileCardHead">{head}</div> : null}
      <div className="tileCardBody">
        {stage ? <div className="tileStage" aria-hidden="true">{typeof stage === "function" ? stage(active) : stage}</div> : null}
        <div className="tileZones">
          {zones.map(zoneEl)}
          {caption ? <Caption className="tileCaption">{caption}</Caption> : null}
        </div>
      </div>
      {below}
      <span className="srOnly" aria-live="polite">{drag?.refused ? why(zoneById.get(drag.refused), drag.id) : said}</span>
      {menuEl}
      {ghost ? createPortal(
        <div className="dragGhost tileGhost" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          <span className="tileIcon">{ghost.glyph}</span>{ghost.label}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
