// The rows of the chat's transcript near its view (docs/dev/ai.md "A long
// conversation"), found as the PDF viewer finds its pages (pdf/PdfViewer.jsx
// useWithin): IntersectionObservers on the scroller tell each row when it
// comes within a view's height of what is shown, to be drawn, and when it
// is three views away, to be let go. Reading back and forth over a few
// views draws nothing again.
//
// A row the reader is using is not let go: one the selection reaches into
// (a copy or Ask about this still takes it), or one holding the focus (a
// list ticked in Save to library, an Undo under way). When the selection
// or the focus moves on, the rows held for it are asked about again. A
// selection over rows let go draws them, so a copy takes them whole. A
// transcript out of sight (a folded window keeps its size, hidden) or with
// no room says nothing.
import { useEffect, useMemo } from "react";

// Whether the browser keeps what a view shows in place as something above
// it changes height (CSS scroll anchoring): not Safari 26 and older.
export const ANCHORS = CSS.supports("overflow-anchor", "auto");

// The rows' window on the scroller `box` (null without one):
//   observe(el, {draw(now), away(height)}) → the call that stops: draw the
//     row (`now`: at once, for a selection; else when there is time), or
//     let it go, standing at `height`
//   drawn(el, stood)  the row `el` was drawn where it stood at `stood`: a
//     browser without scroll anchoring moves the view by what a row above
//     it grew, as one with it does
export function useNearRows(box) {
  const rows = useMemo(() => {
    if (!box) return null;
    const fns = new Map();
    const held = new Set();
    const shown = () => !box.checkVisibility || box.checkVisibility({ visibilityProperty: true });
    const inUse = (el) => {
      const selection = document.getSelection();
      return (!!selection && !selection.isCollapsed && selection.containsNode(el, true)) || el.contains(document.activeElement);
    };
    const near = new IntersectionObserver((entries) => {
      if (!shown()) return;
      for (const e of entries) if (e.isIntersecting && e.rootBounds?.height) fns.get(e.target)?.draw(false);
    }, { root: box, rootMargin: "100% 0px" });
    const far = new IntersectionObserver((entries) => {
      if (!shown()) return;
      for (const e of entries) {
        if (e.isIntersecting || !e.rootBounds?.height) continue;
        if (inUse(e.target)) held.add(e.target);
        else { held.delete(e.target); fns.get(e.target)?.away(e.boundingClientRect.height); }
      }
    }, { root: box, rootMargin: "300% 0px" });
    // The selection or the focus moved, looked at once a frame: the rows a
    // selection in the transcript covers are drawn and held for it, and
    // those held that are no longer used are observed afresh, which reports
    // them again at once.
    let frame = 0;
    const moved = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        const selection = document.getSelection();
        if (selection && !selection.isCollapsed && selection.containsNode(box, true)) {
          for (const [el, fn] of fns) {
            if (!selection.containsNode(el, true)) continue;
            fn.draw(true);
            held.add(el);
          }
        }
        for (const el of held) {
          if (inUse(el)) continue;
          held.delete(el);
          far.unobserve(el);
          far.observe(el);
        }
      });
    };
    document.addEventListener("selectionchange", moved);
    document.addEventListener("focusout", moved);
    return {
      observe(el, fn) {
        fns.set(el, fn);
        near.observe(el);
        far.observe(el);
        return () => { fns.delete(el); held.delete(el); near.unobserve(el); far.unobserve(el); };
      },
      drawn(el, stood) {
        // At the end the browser's clamp has kept the view there already.
        if (ANCHORS || box.scrollHeight - box.scrollTop - box.clientHeight < 1) return;
        const { top, height } = el.getBoundingClientRect();
        if (height !== stood && top + stood <= box.getBoundingClientRect().top) box.scrollTop += height - stood;
      },
      stop() {
        near.disconnect();
        far.disconnect();
        cancelAnimationFrame(frame);
        document.removeEventListener("selectionchange", moved);
        document.removeEventListener("focusout", moved);
      },
    };
  }, [box]);
  useEffect(() => () => rows?.stop(), [rows]);
  return rows;
}
