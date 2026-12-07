// Where a scroller has more to show, for the fades and shades that say so:
// a ScrollBox's edges, a PaneIndex's chip strip, a Segmented too long for
// its line (settings/). A hook of its own, without a stylesheet, so the
// startup kit (SettingsKit.jsx) and the lazy widgets share it.
import React from "react";

// Marks on `ref`'s element where it has more to show (data-more "start",
// "end" or both, none while it all shows) as it scrolls, as it resizes and
// as its content (the children it has as it mounts) does, without a
// render. `axis` "y" or "x". The element need not scroll yet: one whose
// content overflows it is marked "end", so a stylesheet can make it scroll.
export function useScrollEdges(ref, axis = "y") {
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let frame = 0;
    const read = () => {
      frame = 0;
      const at = axis === "x" ? Math.abs(el.scrollLeft) : el.scrollTop; // a right-to-left strip scrolls negative
      const room = axis === "x" ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
      const more = [at > 1 ? "start" : "", at < room - 1 ? "end" : ""].filter(Boolean).join(" ");
      if ((el.dataset.more || "") === more) return;
      if (more) el.dataset.more = more;
      else delete el.dataset.more;
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(read); };
    read();
    el.addEventListener("scroll", soon, { passive: true });
    // A size is read in the frame it changes, before it paints: a box that
    // starts to overflow scrolls at once, never spilling for a frame. The
    // marks change no size, so this asks for no second round.
    const sizes = new ResizeObserver(read);
    sizes.observe(el);
    for (const child of el.children) sizes.observe(child);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", soon);
      sizes.disconnect();
    };
  }, [ref, axis]);
}
