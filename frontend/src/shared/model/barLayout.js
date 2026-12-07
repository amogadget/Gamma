// A bar's layout (docs/dev/settings.md "Bars: order and modes"): the order
// its items stand in and a mode per item, the one model the top bar
// (app/topbarItems.js) and the viewer's side strip (app/viewerToolItems.js)
// share. Pure (no React, no DOM), so node tests it
// (tests/barLayout.test.mjs).
//
// A bar is a registry, its items in their default order. Each item has an
// `id` (its key in the preference), `modes` (the choices offered) and
// `mode` (its default, else the first it offers in BAR_MODES' order), and
// may carry its own word and tooltip per mode (`labels`, `tips`) where the
// bar's generic ones would read wrong. A Settings card offers an item's
// modes and places in the bar's one order (`modesOf`, `placesOf`), never
// the registry's, so the same choice stands in the same spot from one
// item to the next whatever each one's default. The preference is
// { order: [ids], modes: { id: mode }, places: { id: place } }; defineBar
// gives the codec that reads it back, the edits Settings makes, and where
// each item goes.
//
// The modes:
// - "always": on the bar;
// - "auto": on the bar while it has something to say (`active`) or its
//   popover is open, else where the hidden ones go;
// - "hidden": off the bar, a row of the bar's menu instead (the account
//   menu for the top bar, the ⋯ menu for the strip): one click further,
//   never gone.
//
// An item may also offer `places`, where it stands while the page's place
// is split into panes (the top bar's, docs/dev/tab_groups.md), with `place`
// its default (else the first in BAR_PLACES' order): "top", on the bar, or
// "pane", at the end of each pane's tab strip, acting on that pane. Only
// the items offering them have a place in the preference; a bar without
// panes (the viewer's strip) has none.
//
// Settings arranges a bar as tiles in zones (settings/BarConfigurator.jsx:
// the bar, each pane's strip, the menu its hidden items go to; a phone's
// More keeps what the bar has no room for): `zoneOf` says where an item
// is drawn, `accepts` which zones take it, and `drop` is a move into a
// zone, a mode, a place and a move in one edit.
import { T } from "../i18n/locales.js";

export const BAR_MODES = ["always", "auto", "hidden"];
export const BAR_PLACES = ["top", "pane"];

const MODE_LABELS = { always: T("Shown"), hidden: T("Hidden") };
// What `offered` holds of `all`, in `all`'s order.
const inOrder = (all, offered = []) => all.filter((v) => offered.includes(v));

// Whether the bar shows an item in `mode`: always; auto while it has
// something to say or its popover is open; hidden never.
export function barShows(mode, { active = false, open = false } = {}) {
  return mode === "always" || (mode === "auto" && (active || open));
}

// `list` with `item` moved to the visible slot `to` (0 … the visible
// count: before the visible element at that index, or last) — the drop of
// a drag, and a key's step. The elements `isVisible` rejects keep their
// places between the visible ones. The same list when the slot is where
// the item already stands, or the item is not a visible one.
export function moveVisible(list, item, to, isVisible) {
  const visible = list.filter(isVisible);
  const from = visible.indexOf(item);
  if (from < 0 || to === from || to === from + 1) return list;
  const rest = list.filter((x) => x !== item);
  const restVisible = visible.filter((x) => x !== item);
  const j = to > from ? to - 1 : to;
  const at = j >= restVisible.length ? rest.length : rest.indexOf(restVisible[j]);
  return [...rest.slice(0, at), item, ...rest.slice(at)];
}

// The bar for a registry: `items` in their default order; `tips` the
// bar's own tooltip per mode (where its hidden items go); `placeLabels`
// and `placeTips` the word and tooltip of each place, for a bar whose
// items offer them.
export function defineBar(items, { tips = {}, placeLabels = {}, placeTips = {} } = {}) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const item = (id) => byId.get(id) || null;
  const placed = items.filter((x) => x.places?.length);
  // An item's choices in the bar's order, and its defaults.
  const modesOf = (x) => inOrder(BAR_MODES, x.modes);
  const placesOf = (x) => (x.places?.length ? inOrder(BAR_PLACES, x.places) : null);
  const DEFAULT = Object.freeze({
    order: Object.freeze(items.map((x) => x.id)),
    modes: Object.freeze(Object.fromEntries(items.map((x) => [x.id, x.mode || modesOf(x)[0]]))),
    places: Object.freeze(Object.fromEntries(placed.map((x) => [x.id, x.place || placesOf(x)[0]]))),
  });

  // The preference as stored, back to a whole layout: an unknown id is
  // dropped, a repeated one kept where it first stands, and an item the
  // order lacks (one a later release added) goes right after the item
  // before it in the registry, at the start when it is the first; a mode
  // or a place its item does not offer takes the item's default. Anything
  // but an object is undefined (the codec's default).
  function normalize(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const order = [...new Set(Array.isArray(value.order) ? value.order.filter((id) => byId.has(id)) : [])];
    items.forEach((x, i) => {
      if (order.includes(x.id)) return;
      order.splice(i ? order.indexOf(items[i - 1].id) + 1 : 0, 0, x.id);
    });
    const stored = value.modes && typeof value.modes === "object" ? value.modes : {};
    const modes = Object.fromEntries(items.map((x) => [x.id, x.modes.includes(stored[x.id]) ? stored[x.id] : DEFAULT.modes[x.id]]));
    const at = value.places && typeof value.places === "object" ? value.places : {};
    const places = Object.fromEntries(placed.map((x) => [x.id, x.places.includes(at[x.id]) ? at[x.id] : DEFAULT.places[x.id]]));
    return { order, modes, places };
  }
  const read = (value) => normalize(value) || DEFAULT;

  function isDefault(value) {
    const { order, modes, places } = read(value);
    return order.every((id, i) => id === DEFAULT.order[i]) && items.every((x) => modes[x.id] === DEFAULT.modes[x.id])
      && placed.every((x) => places[x.id] === DEFAULT.places[x.id]);
  }

  // A mode the item does not offer leaves the layout as it is.
  function setMode(value, id, mode) {
    const layout = read(value);
    if (!item(id)?.modes.includes(mode)) return layout;
    return { ...layout, modes: { ...layout.modes, [id]: mode } };
  }

  // A place the item does not offer leaves the layout as it is.
  function setPlace(value, id, where) {
    const layout = read(value);
    if (!item(id)?.places?.includes(where)) return layout;
    return { ...layout, places: { ...layout.places, [id]: where } };
  }

  // `id` moved to the visible slot `to` among the items `isVisible` keeps
  // (the rows a Settings list draws), the others keeping their places.
  function move(value, id, to, isVisible = () => true) {
    const layout = read(value);
    const order = moveVisible(layout.order, id, to, (x) => isVisible(byId.get(x)));
    return order === layout.order ? layout : { ...layout, order };
  }

  // Where each item goes, [{id, item, at: "bar" | "pane" | "menu"}] in the
  // layout's order: on the bar, on each pane's strip, or a row of the bar's
  // menu. `phone`, the compact layout, whose bar has no room for the items
  // marked `phone: false`; `split`, the page's place in panes, where an
  // item shown whose place is "pane" goes to the panes; `guide`, a tour or
  // hint on screen, whose steps point at every item; `open`, the open
  // popover's name; `active`, the items with something to say ({id:
  // bool}); `pinned`, the items in use, which stay on the bar whatever
  // their mode. Whether an item applies here at all is the caller's to
  // say; this says where it would go.
  function place(value, { phone = false, split = false, guide = false, open = null, active = {}, pinned = {} } = {}) {
    const { order, modes, places } = read(value);
    return order.map((id) => {
      const x = byId.get(id);
      if (phone && x.phone === false) return { id, item: x, at: "menu" };
      const shown = guide || !!pinned[id] || barShows(modes[id], { active: !!active[id], open: open != null && open === x.popover });
      return { id, item: x, at: !shown ? "menu" : split && places[id] === "pane" ? "pane" : "bar" };
    });
  }

  // The zone of Settings' tiles (settings/BarConfigurator.jsx) an item is
  // drawn in: "menu" (the tray) while it is hidden; in the phone's preview
  // "more" for one shown that the phone's bar has no room for (a row of
  // More whatever its mode, drawn muted in its tray); "pane" in the
  // side-by-side preview (`split`) when its place is the panes; else "bar".
  // An auto item is drawn on its bar, where it shows whenever it has
  // something to say. Null for an id the bar lacks.
  function zoneOf(value, id, { split = false, phone = false } = {}) {
    const x = byId.get(id);
    if (!x) return null;
    const { modes, places } = read(value);
    if (modes[id] === "hidden") return "menu";
    if (phone && x.phone === false) return "more";
    return split && !phone && places[id] === "pane" ? "pane" : "bar";
  }

  // Whether a zone of Settings' tiles takes `id`: the menu an item that can
  // be hidden, the panes (side by side alone) one offering that place, a
  // phone's bar any but one it has no room for, and a phone's "more" only
  // those.
  function accepts(id, zone, { split = false, phone = false } = {}) {
    const x = byId.get(id);
    if (!x) return false;
    if (zone === "menu") return x.modes.includes("hidden");
    if (zone === "pane") return split && !phone && !!x.places?.includes("pane");
    const roomless = phone && x.phone === false;
    if (zone === "more") return roomless;
    return zone === "bar" && !roomless;
  }

  // A drop in Settings' tiles: `id` into `zone` at the slot `to` among the
  // zone's items as they were drawn (the item counted among them when it
  // stood in that zone already, else not), the others keeping their places.
  // Into the menu it is hidden; out of it, it takes its default mode where
  // that shows (the sync pill's "Synced pages"), else its first that does,
  // on a phone's bar or in what its More keeps alike; on the bar or the
  // panes of the side-by-side preview an item offering places takes that
  // place. A zone that does not take the item (`accepts`) leaves the
  // layout as it is. `isVisible` is move's: the items Settings draws
  // (the Inbox only for an account that has one).
  function drop(value, id, zone, to, { split = false, phone = false, isVisible = () => true } = {}) {
    const layout = read(value);
    const where = { split, phone };
    if (!accepts(id, zone, where)) return layout;
    const x = byId.get(id);
    const from = zoneOf(layout, id, where);
    let next = layout;
    if (zone === "menu") {
      if (from !== "menu") next = setMode(next, id, "hidden");
    } else {
      const back = DEFAULT.modes[id] !== "hidden" ? DEFAULT.modes[id] : modesOf(x).find((m) => m !== "hidden");
      if (next.modes[id] === "hidden") next = setMode(next, id, back);
      if (split && x.places) next = setPlace(next, id, zone === "pane" ? "pane" : "top");
    }
    const inZone = (y) => isVisible(y) && zoneOf(next, y.id, where) === zone;
    if (from === zone) return move(next, id, to, inZone);
    const shown = next.order.filter((y) => inZone(byId.get(y)));
    const others = shown.filter((y) => y !== id);
    return move(next, id, to >= others.length ? shown.length : shown.indexOf(others[to]), inZone);
  }

  // A mode's word and tooltip in an item's Settings card (untranslated:
  // the card's Segmented translates them).
  const modeLabel = (x, mode) => x.labels?.[mode] || MODE_LABELS[mode] || mode;
  const modeTip = (x, mode) => x.tips?.[mode] || tips[mode] || "";
  const placeLabel = (where) => placeLabels[where] || where;
  const placeTip = (where) => placeTips[where] || "";

  return Object.freeze({
    items, item, DEFAULT, normalize, read, isDefault, setMode, setPlace, move, place, zoneOf, accepts, drop,
    modesOf, placesOf, modeLabel, modeTip, placeLabel, placeTip,
  });
}
