// A derived map or object is rebuilt on every edit (the tree changes under
// it), while what it holds rarely does: these keep the previous value by
// identity while the next one reads the same, so a memoized consumer that
// takes it as a prop does not re-render for a keystroke elsewhere.

// `prevRef.current` when `equal(prev, next)`, else `next`; the kept value is
// written back to the ref.
export function keepIfSame(prevRef, next, equal) {
  const prev = prevRef.current;
  return (prevRef.current = prev && equal(prev, next) ? prev : next);
}

// Shallow equality of two Maps: the same keys, each value `same` (`===`).
export function sameMap(a, b, same = (x, y) => x === y) {
  return a.size === b.size && [...b].every(([k, v]) => same(a.get(k), v));
}

// Shallow equality of two plain objects: the same keys, each value `same`.
export function sameObject(a, b, same = (x, y) => x === y) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => same(a[k], b[k]));
}

// Two lists of the same items in order, each the same object or reading as
// the same JSON: keepIfSameJson's answer, for a list whose unchanged items
// keep their identity (blockModel.js blocksToHighlights), at the cost of
// serializing only the items that were rebuilt.
export const sameItems = (a, b) =>
  a.length === b.length && a.every((x, i) => x === b[i] || JSON.stringify(x) === JSON.stringify(b[i]));

// `next` with each item that reads as the same JSON as `prev`'s item of
// its id replaced by that one, and `prev` itself when every item is kept
// in its place: a refetched list whose unchanged items keep their identity
// (comment threads, comments/useComments.js; a computer agent's messages,
// chat/computer/useComputerChat.js), so memoized rows draw only what changed.
export function keepEach(prev, next) {
  if (!prev?.length) return next;
  const old = new Map(prev.map((item) => [item.id, item]));
  let same = prev.length === next.length;
  const out = next.map((item, i) => {
    const was = old.get(item.id);
    const kept = was && JSON.stringify(was) === JSON.stringify(item) ? was : item;
    if (kept !== prev[i]) same = false;
    return kept;
  });
  return same ? prev : out;
}

// `prevRef.current.value` while `next` reads as the same JSON, else `next`:
// for a derived list of rebuilt objects, where only their text tells two
// apart. The ref holds `{json, value}` and starts as `{json: "", value: []}`.
export function keepIfSameJson(prevRef, next) {
  const json = JSON.stringify(next);
  if (json === prevRef.current.json) return prevRef.current.value;
  prevRef.current = { json, value: next };
  return next;
}
