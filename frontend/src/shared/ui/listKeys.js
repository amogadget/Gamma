import { composing } from "../lib/hotkeys.js";

// Where a key moves a roving selection in a list of `count` items from
// `at` (-1: none yet): ↑/↓ by one (←/→ along `axis: "x"`), Home and End to
// the ends, PageUp/PageDown by `page`. Without `wrap` it stops at the ends;
// with it the arrows go round. null for any other key, or an empty list.
// The Settings timeline's lines, a pane index's chips, a selector's rows.
export function stepIndex(key, at, count, { page = 10, axis = "y", wrap = false } = {}) {
  if (!count) return null;
  const last = count - 1;
  const [back, ahead] = axis === "x" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
  if (key === ahead) return at < 0 ? 0 : at < last ? at + 1 : wrap ? 0 : last;
  if (key === back) return at < 0 ? last : at > 0 ? at - 1 : wrap ? last : 0;
  if (key === "Home") return 0;
  if (key === "End") return last;
  if (axis === "y" && key === "PageDown") return Math.min(last, Math.max(at, 0) + page);
  if (axis === "y" && key === "PageUp") return Math.max(0, at - page);
  return null;
}

// ↑/↓ between a search box and the results listed under it (Settings'
// search, the move-to-page filter, the chat's page picker): ↓ from the box
// focuses the first result, ↑/↓ walk the results, ↑ from the first goes back
// to the box. `items` are the focusable results in order; a result that is a
// button or a checkbox already answers Enter / Space itself. Returns true
// when the key was handled.
export function stepList(event, box, items) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return false;
  if (composing(event) || event.altKey || event.ctrlKey || event.metaKey) return false;
  const down = event.key === "ArrowDown";
  const active = document.activeElement;
  const at = items.indexOf(active);
  let next = null;
  if (active === box) next = down ? items[0] : null;
  else if (at >= 0) next = !down && at === 0 ? box : items[at + (down ? 1 : -1)] || active;
  if (!next) return false;
  event.preventDefault();
  next.focus();
  return true;
}

// What a dialog's Tab trap goes round (DialogKit's SubDialog, the Settings
// dialog, Help in Settings' column), in document order: the controls under
// `root` that are shown and not inert. A tree's or a list's one row in the
// tab order counts (tabindex 0), and a link (Get a key at…).
const TABBABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';
export const tabbables = (root) => (root ? [...root.querySelectorAll(TABBABLE)]
  .filter((el) => el.getClientRects().length && !el.closest("[inert]")) : []);
