// The edits of the account's pen and highlighter presets (docs/dev/
// handwriting.md "What the user sees"), the ones the tool strip's options
// row and Tool menu make (markup/MarkupToolbar.jsx) and Settings ›
// Handwriting › Your pens makes (settings/PenEditor.jsx), apart from
// either. Each takes the list and a preset's id and returns the new list,
// ids stable; the same list where nothing changes. Pure, so node tests it
// (tests/presetList.test.mjs).
import { DEFAULT_TOOLS, MAX_TOOLS, toolId, visibleTools } from "./ink.js";
import { moveVisible } from "../shared/model/barLayout.js";

export const editPreset = (tools, id, patch) => tools.map((x) => (x.id === id ? { ...x, ...patch } : x));

// A second copy right after it, under a new id: {tools, id} (the copy's
// id), or the same list and "" once the strip holds MAX_TOOLS.
export function duplicatePreset(tools, id) {
  const i = tools.findIndex((x) => x.id === id);
  if (i < 0 || tools.length >= MAX_TOOLS) return { tools, id: "" };
  const copy = { ...tools[i], id: toolId() };
  return { tools: [...tools.slice(0, i + 1), copy, ...tools.slice(i + 1)], id: copy.id };
}

// Whether a preset may leave the strip (Remove, Hide): not the last one
// it shows, hidden ones or not, so the strip never empties. A hidden one
// may always be removed.
export const canLeave = (tools, id) => !!tools.find((x) => x.id === id)?.hidden || visibleTools(tools).length > 1;

export const removePreset = (tools, id) => (canLeave(tools, id) ? tools.filter((x) => x.id !== id) : tools);
export const hidePreset = (tools, id) => (canLeave(tools, id) ? tools.map((x) => (x.id === id ? { ...x, hidden: true } : x)) : tools);
// Back on the strip where it was.
export const showPreset = (tools, id) => tools.map((x) => {
  if (x.id !== id) return x;
  const { hidden: _hidden, ...shown } = x;
  return shown;
});

// The preset moved to the strip's visible slot `to` (0 … the visible
// count: before the visible preset at that index, or last) — a drag's
// drop, an arrow key's step. Hidden presets keep their places between the
// visible ones.
export const movePreset = (tools, id, to) => moveVisible(tools, tools.find((x) => x.id === id), to, (x) => !x.hidden);

// One visible slot to the left (`dir` < 0) or right: Move left / right;
// the same list at either end.
export function stepPreset(tools, id, dir) {
  const visible = visibleTools(tools);
  const from = visible.findIndex((x) => x.id === id);
  const to = dir < 0 ? from - 1 : from + 2;
  return from < 0 || to < 0 || to > visible.length ? tools : movePreset(tools, id, to);
}

// Colour, width and style back to the default pen's or highlighter's of
// its kind; a hidden one stays hidden.
export function resetPreset(tools, id) {
  return tools.map((x) => {
    if (x.id !== id) return x;
    const d = DEFAULT_TOOLS.find((p) => p.kind === x.kind);
    return { id: x.id, kind: x.kind, color: d.color, size: d.size, ...(x.hidden ? { hidden: true } : {}) };
  });
}

// The visible preset that takes over when `id` leaves the strip (its
// neighbour), or null when none is left (the strip then holds the hand).
export function neighbourOf(tools, id) {
  const visible = visibleTools(tools);
  const i = visible.findIndex((x) => x.id === id);
  const rest = visible.filter((x) => x.id !== id);
  return rest.length ? rest[Math.min(Math.max(i, 0), rest.length - 1)].id : null;
}
