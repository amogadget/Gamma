// A text selection on a PDF page that runs across the marks drawn over its
// text: a highlight, a link box, ink (docs/dev/ui-design.md "The PDF
// viewer", docs/dev/handwriting.md "Claiming input"). The pointer's hit
// test stops at a mark, not at the text under it, so while a press selects,
// only the page's text answers it (data-text-drag on the viewer, app.css).
// Three presses come here:
// - A mouse's on the text is the browser's own selection, with its double
//   and triple clicks, Shift and the autoscroll at the viewer's edge. The
//   marks are deaf until the button goes up, so its end may lie in a
//   highlight: over one, the browser put it at the end of the page's text.
// - A mouse's on a mark lands on the mark, and the browser's selection from
//   there never reaches the text.
// - A pen's with no ink tool armed: a stylus selects nothing by itself, the
//   browser pans with it.
// The last two are read here from the pointer's events and the selection
// set from the caret under it: one path for the iPad, Android, a desktop's
// pen and the mouse. InkLayer.jsx decides a pen's press is the page's
// (onPenDrag) and holds the touch: its pan off, fingers as palms; PdfPage
// sends the mouse's.
import { caretAt } from "../shared/lib/caret.js";
import { lastPointer } from "../shared/lib/pointer.js";
import { penLifted } from "../shared/ui/press.js";

// How far the pointer goes before a press is a drag (css px), as InkLayer
// tells a tap from a swipe: a tap selects nothing and still clicks what it
// lands on.
const DRAG_PX = 8;

// The page's text: its text layer's, or a translation's.
const TEXT = ".textLayer, .pdfTransText";

// The text under a point: {node, offset}, or null off the text (over a gap
// the browsers answer the top of the layer, which would throw the
// selection up the page).
function textAt(x, y) {
  const at = caretAt(x, y);
  return at?.node.nodeType === Node.TEXT_NODE && at.node.parentElement?.closest(TEXT) ? at : null;
}

// The press in progress ends; a new one takes its place.
let stopDrag = null;

// Whether a press is selecting: the selection changes as it goes, and only
// its release ends it.
export const textDragging = () => !!stopDrag;

// `press`: the pointerdown; `viewer`: the pages' .pdfViewer;
// `onSelected(released)`: a pen's drag ended with something selected, by
// its lift or, not `released`, by the system. A mouse's ends at its
// mouseup, which the page's listeners read with its point and its keys, so
// it calls nothing. A lift that never came ends the press too, where the
// pointer last was (the pen hovering or down again, penLifted; the mouse
// moving with its button up, or pressing again), so the marks never stay
// deaf to every pointer. A drag read here makes them deaf only once the
// press is a drag, so that a tap still lands on them.
export function beginTextDrag(press, viewer, onSelected) {
  stopDrag?.();
  const { pointerId, clientX: startX, clientY: startY } = press;
  const mouse = lastPointer() === "mouse"; // the press's: read by a capture listener on the window
  const native = mouse && !!press.target?.closest?.(TEXT);
  const textOnly = (on) => {
    if (on) viewer.dataset.textDrag = "";
    else delete viewer.dataset.textDrag;
  };
  const noDefault = (e) => e.preventDefault();
  if (!mouse) press.preventDefault(); // a desktop's pen: no selection of the mouse's beside this one
  else if (!native) {
    // The mousedown would start the browser's selection at the mark: its
    // default goes, not the event, which the page's listeners hear. What
    // else that default does is done here: the focus leaves what had it
    // (nothing round a page takes focus), and the selection goes.
    document.addEventListener("mousedown", noDefault, { capture: true, once: true });
    document.activeElement?.blur?.();
    window.getSelection()?.removeAllRanges();
  }
  textOnly(true);
  let anchor = native ? null : textAt(startX, startY);
  if (!native) textOnly(false);
  let x = startX, y = startY, dragging = false, selected = false, raf = 0;
  const extend = () => {
    const at = textAt(x, y);
    if (!at) return;
    if (!anchor?.node.isConnected) anchor = at;
    window.getSelection()?.setBaseAndExtent(anchor.node, anchor.offset, at.node, at.offset);
    selected = true;
  };
  const stop = () => {
    stopDrag = null;
    cancelAnimationFrame(raf);
    document.removeEventListener("mousedown", noDefault, true);
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerdown", onAgain, true);
    document.removeEventListener("pointerup", onUp, true);
    document.removeEventListener("pointercancel", onCancel, true);
    textOnly(false);
  };
  const lifted = (e) => penLifted(e, pointerId)
    || (mouse && e.pointerId === pointerId && (e.type === "pointerdown" || !(e.buttons & 1)));
  function onMove(e) {
    if (lifted(e)) { lift(); return; }
    if (e.pointerId !== pointerId || native) return;
    x = e.clientX;
    y = e.clientY;
    if (!dragging) {
      if (Math.hypot(x - startX, y - startY) <= DRAG_PX) return;
      dragging = true;
      textOnly(true);
    }
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; extend(); });
  }
  function onUp(e) {
    if (e.pointerId !== pointerId) return;
    x = e.clientX;
    y = e.clientY;
    lift();
  }
  // the lift, at (x, y)
  function lift() {
    if (dragging) extend();
    stop();
    if (selected && !mouse) onSelected(true);
  }
  function onAgain(e) {
    if (lifted(e)) lift();
  }
  // The system took the touch (a pinch, a scroll already running): what was
  // selected stays.
  function onCancel(e) {
    if (e.pointerId !== pointerId) return;
    stop();
    if (selected && !mouse) onSelected(false);
  }
  stopDrag = stop;
  document.addEventListener("pointermove", onMove);
  document.addEventListener("pointerdown", onAgain, true);
  document.addEventListener("pointerup", onUp, true);
  document.addEventListener("pointercancel", onCancel, true);
}
