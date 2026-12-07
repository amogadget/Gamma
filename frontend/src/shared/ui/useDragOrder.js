// Reorder by dragging (docs/dev/ui-design.md, docs/dev/handwriting.md
// "Reorder by dragging"): the one drag that moves an item along a row or
// down a list, for the handwriting strip's presets, the chat's queue and
// Settings' tile editors (settings/TileEditor.jsx: the bars' and the text
// highlighters' tiles).
//
// The caller marks each slot inside `containerRef` with data-order-id={id};
// their DOM order is the visible order. `sourceProps(id)` goes on what is
// pressed: with `start` "hold" the slot's own button, which a mouse drags
// past DRAG_PX and a finger or pen after HOLD_MS held (shared/ui/press.js's
// long press, with its HOLD_SLOP) and then moved, while a hold that never
// moved stays the button's ordinary click. A finger that moves before the
// hold is a scroll where the source lets the page pan (`touch-action:
// pan-y`, a tile in a scrolling pane): the browser takes it and the press
// ends; once the hold has begun the drag, a touchmove inside the container
// is cancelled (a listener on the container alone, so a touch anywhere
// else never waits on it), and the finger moves the item instead; with
// "handle" a grip button
// (touch-action: none, no click of its own) that any pointer drags past
// DRAG_PX. The pointer is captured (setPointerCapture) and `drag` follows
// it: { id, x, y, to, bar }, the client point for a ghost (the caller's
// `.dragGhost`), the visible slot under the pointer along `axis` (0 … the
// slot count: before the slot at that index, or last) and the 2 px
// `.dropBar` marking it, in the container's coordinates (a vertical bar on
// axis "x", a horizontal one on "y"). The release inside `bounds()` (the
// container's rect by default) calls onMove(id, to) and swallows the click
// the press would get; outside, Escape, a window blur or a pointercancel
// leaves the order, and outside `bar` is null, so no slot shows where a
// release would not land. onStatus says "Drop to reorder." as a drag begins.
// A pen's press whose lift never came (press.js penLifted: the pen hovering,
// or down again) leaves the order as a cancel does.
//
// `keyProps(id)` moves the focused item a slot with the arrow keys along
// `axis` (Up / Down, or Left / Right), or to either end with Home / End,
// through the same onMove(id, to).
//
// `zones` (optional, in place of the one container): several containers an
// item moves among, [{id, ref, axis, wrap, accepts(itemId), bounds()}] (a
// bar and the menu its hidden items go to, a strip and its hidden row).
// The point picks the first zone whose `bounds()` (its rect by default)
// hold it and whose `accepts` takes the item, so a zone drawn inside
// another (a group of the tray) is listed before it. `drag` then also
// names it (`zone`, null over none), its slot is among that zone's own
// data-order-id slots along its axis (`wrap`: a row that may wrap onto
// more lines, a grid of tiles, whose bar stands in the gap between two
// slots of a line, and after a line's last slot for a point on that line),
// and the release calls onMove(id, to, zone). Over zones that
// all refuse the item `drag.refused` names the first, and a release there
// calls onRefuse(id, zone), for the caller to say why. An empty zone has
// no bar: the caller marks the zone named by `drag.zone`. `keyProps` moves
// within the zone its slot stands in. Without `zones` the one container's
// drag is as described above, its onMove(id, to).
import { useCallback, useEffect, useRef, useState } from "react";
import { HOLD_MS, HOLD_SLOP, penLifted, swallowClick } from "./press.js";
import { t } from "../i18n/i18n.js";

export const DRAG_PX = 6;

export function useDragOrder({ containerRef, axis = "x", start = "hold", onMove, onStatus, onRefuse, bounds, zones }) {
  const [drag, setDrag] = useState(null);     // {id, x, y, to, bar: {left, top, width, height}, zone?, refused?} while live
  const press = useRef(null);                 // the press: {id, pointerId, el, x, y, timer, live, moved}
  const latest = useRef(null);
  latest.current = { onMove, onStatus, onRefuse, bounds, zones };
  const end = useCallback(() => {
    const p = press.current;
    if (!p) return;
    clearTimeout(p.timer);
    try { p.el.releasePointerCapture(p.pointerId); } catch {}
    press.current = null;
    setDrag(null);
  }, []);
  const slotsIn = (box) => [...(box?.querySelectorAll("[data-order-id]") || [])];
  const slots = () => slotsIn(containerRef.current);
  // The visible slot a point drops into, and where the bar for it goes (in
  // the container's own coordinates, as its absolute children are placed):
  // the container's, or a zone's `box` along its own axis. In a row that
  // may wrap (`wrap`) the point's line counts first, the point held to the
  // slots' lines.
  const slotAt = (x, y, box = containerRef.current, ax = axis, wrap = false) => {
    const rects = slotsIn(box).map((el) => el.getBoundingClientRect());
    const down = ax === "y";
    const grid = wrap && !down && rects.length > 0;
    const py = grid ? Math.min(Math.max(y, rects[0].top), rects[rects.length - 1].bottom) : y;
    let to;
    if (grid) to = rects.findIndex((r) => py < r.top || (py <= r.bottom && x < r.left + r.width / 2));
    else to = rects.findIndex((r) => (down ? y < r.top + r.height / 2 : x < r.left + r.width / 2));
    if (to < 0) to = rects.length;
    let r = rects[Math.min(to, rects.length - 1)];
    if (!r) return { to, bar: null };
    let after = to >= rects.length;
    // in a grid, a point on a line past its last slot drops after that slot
    // (the next line's first is the same slot, drawn where the point is)
    const prev = rects[to - 1];
    if (grid && !after && prev && r.top >= prev.bottom - 1 && py <= prev.bottom) { r = prev; after = true; }
    const c = box.getBoundingClientRect();
    const ox = c.left + box.clientLeft - box.scrollLeft, oy = c.top + box.clientTop - box.scrollTop;
    let edge = down ? (after ? r.bottom : r.top) : (after ? r.right : r.left);
    // in a grid, the bar stands in the middle of the gap to a neighbour on its line
    const near = grid ? rects[rects.indexOf(r) + (after ? 1 : -1)] : null;
    if (near && Math.abs(near.top - r.top) < 1) edge = (edge + (after ? near.left : near.right)) / 2;
    return {
      to,
      bar: down
        ? { left: Math.round(r.left - ox), top: Math.round(edge - oy) - 1, width: Math.round(r.width), height: 2 }
        : { left: Math.round(edge - ox) - 1, top: Math.round(r.top - oy), width: 2, height: Math.round(r.height) },
    };
  };
  const inside = (x, y) => {
    const area = latest.current.bounds ? latest.current.bounds() : containerRef.current?.getBoundingClientRect();
    return !!area && x >= area.left && x <= area.right && y >= area.top && y <= area.bottom;
  };
  // With zones: the first zone whose bounds hold the point and that takes
  // the item → {zone}; over none that takes it, `refused` the first that
  // holds the point (null over none at all).
  const zoneAt = (id, x, y) => {
    let refused = null;
    for (const z of latest.current.zones) {
      const r = z.bounds ? z.bounds() : z.ref.current?.getBoundingClientRect();
      if (!r || x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      if (!z.accepts || z.accepts(id)) return { zone: z, refused: null };
      refused ??= z.id;
    }
    return { zone: null, refused };
  };
  // The drag at a point: the slot it would drop into, and its bar only
  // where a release there would move it.
  const dragAt = (id, x, y) => {
    if (latest.current.zones) {
      const { zone: z, refused } = zoneAt(id, x, y);
      if (!z) return { id, x, y, to: 0, bar: null, zone: null, refused };
      const { to, bar } = slotAt(x, y, z.ref.current, z.axis || axis, z.wrap);
      return { id, x, y, to, bar, zone: z.id, refused: null };
    }
    const { to, bar } = slotAt(x, y);
    return { id, x, y, to, bar: inside(x, y) ? bar : null };
  };
  const begin = (p) => {
    p.live = true;
    latest.current.onStatus?.(t("Drop to reorder."));
    setDrag(dragAt(p.id, p.x, p.y));
  };
  useEffect(() => {
    const escape = (e) => { if (e.key === "Escape" && press.current?.live) { e.stopPropagation(); end(); } };
    const lost = (e) => {
      const p = press.current;
      if (!p?.pen || !penLifted(e, p.pointerId)) return;
      if (p.live) swallowClick();
      end();
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", end);
    window.addEventListener("pointerdown", lost, true);
    window.addEventListener("pointermove", lost, true);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", end);
      window.removeEventListener("pointerdown", lost, true);
      window.removeEventListener("pointermove", lost, true);
      end();
    };
  }, [end]);
  // A finger dragging an item does not pan the page under it: a
  // non-passive touchmove on the container (moved with it when the caller
  // draws another), cancelled while a touch drag is live.
  const panHeld = useRef(null);
  useEffect(() => {
    const el = containerRef.current;
    if (el === panHeld.current?.el) return;
    panHeld.current?.el.removeEventListener("touchmove", panHeld.current.hold);
    const hold = (e) => { if (press.current?.live && press.current.touch && e.cancelable) e.preventDefault(); };
    // (a pointer event cannot hold the pan back; only a cancelled touchmove can)
    el?.addEventListener("touchmove", hold, { passive: false });
    panHeld.current = el ? { el, hold } : null;
  });
  useEffect(() => () => panHeld.current?.el.removeEventListener("touchmove", panHeld.current.hold), []);
  const sourceProps = (id) => ({
    onPointerDown: (e) => {
      if (press.current || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
      const p = { id, pointerId: e.pointerId, pen: e.pointerType === "pen", touch: e.pointerType === "touch", el: e.currentTarget, x: e.clientX, y: e.clientY, timer: 0, live: false, moved: false };
      press.current = p;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      if (start === "hold" && e.pointerType !== "mouse") p.timer = setTimeout(() => { if (press.current === p) begin(p); }, HOLD_MS);
    },
    onPointerMove: (e) => {
      const p = press.current;
      if (!p || p.pointerId !== e.pointerId) return;
      const d = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      if (!p.live) {
        if (p.timer) { if (d > HOLD_SLOP) { clearTimeout(p.timer); p.timer = 0; } return; }  // a held finger that wandered: a plain press
        if ((start === "handle" || e.pointerType === "mouse") && d >= DRAG_PX) begin(p); else return;
      }
      if (d >= DRAG_PX) p.moved = true;
      setDrag(dragAt(p.id, e.clientX, e.clientY));
    },
    onPointerUp: (e) => {
      const p = press.current;
      if (!p || p.pointerId !== e.pointerId) return;
      if (!p.live || !p.moved) { end(); return; }   // a click, or a hold that never moved: the button's own tap
      swallowClick();
      if (latest.current.zones) {
        const { to, zone, refused } = dragAt(p.id, e.clientX, e.clientY);
        end();
        if (zone != null) latest.current.onMove?.(p.id, to, zone);
        else if (refused != null) latest.current.onRefuse?.(p.id, refused);
        return;
      }
      const lands = inside(e.clientX, e.clientY);
      const { to } = slotAt(e.clientX, e.clientY);
      end();
      if (lands) latest.current.onMove?.(p.id, to);
    },
    onPointerCancel: (e) => { if (press.current?.pointerId === e.pointerId) { if (press.current.live) swallowClick(); end(); } },
    onLostPointerCapture: (e) => { if (press.current?.pointerId === e.pointerId && !press.current.live) end(); },
  });
  // One slot back or on, or to an end (within the zone its slot stands in,
  // with zones); a key that would not move it is left to the page.
  const keyProps = (id) => ({
    onKeyDown: (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const zs = latest.current.zones;
      const zone = zs?.find((z) => slotsIn(z.ref.current).some((el) => el.dataset.orderId === String(id)));
      if (zs && !zone) return;
      const ids = (zone ? slotsIn(zone.ref.current) : slots()).map((el) => el.dataset.orderId);
      const from = ids.indexOf(String(id));
      if (from < 0) return;
      const [back, on] = (zone?.axis || axis) === "y" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
      const to = { [back]: from - 1, [on]: from + 2, Home: 0, End: ids.length }[e.key];
      if (to === undefined || to < 0 || to > ids.length || to === from || to === from + 1) return;
      e.preventDefault();
      if (zone) latest.current.onMove?.(id, to, zone.id);
      else latest.current.onMove?.(id, to);
    },
  });
  return { sourceProps, keyProps, drag };
}
