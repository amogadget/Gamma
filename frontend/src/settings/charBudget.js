// A text budget in characters (how much paper text a chat message, the
// metadata task or a tool's read takes), as its sliders set it: the
// kit's CharSlider (the chat popover) and BudgetSlider (Settings › Chat).
// Budgets span 100 … 1,000,000, so the slider is log-scaled over 1000
// steps and snaps to round numbers; a box beside it still takes any exact
// value. The max matches the backend's request-model ceiling (READ_CHARS_MAX
// in gamma/ai_tools/base.py) — keep the two in sync. Pure, so node tests it
// (tests/charBudget.test.mjs).
export const CHARS_MIN = 100;
export const CHARS_MAX = 1000000;
export const SLIDER_STEPS = 1000;
const SPAN = Math.log(CHARS_MAX / CHARS_MIN);

export const clampChars = (n) => Math.min(CHARS_MAX, Math.max(CHARS_MIN, n));

// A budget's place on the slider, 0 … SLIDER_STEPS.
export const toSlider = (v) => Math.round((SLIDER_STEPS * Math.log(clampChars(v) / CHARS_MIN)) / SPAN);

// The slider's place as a budget, snapped to 100 below 10,000, to 1,000
// below 100,000 and to 10,000 above.
export function fromSlider(s) {
  const raw = CHARS_MIN * Math.exp((s / SLIDER_STEPS) * SPAN);
  const step = raw < 10000 ? 100 : raw < 100000 ? 1000 : 10000;
  return clampChars(Math.round(raw / step) * step);
}

// A box's text as a budget, clamped, or null when it is no number.
export function charsOf(text) {
  const n = Number.parseInt(String(text), 10);
  return Number.isFinite(n) ? clampChars(n) : null;
}

// ~1800 characters is about one dense page of a paper — enough to make an
// abstract character budget mean something. At least one.
export const CHARS_PER_PAGE = 1800;
export const pageCount = (chars) => Math.max(1, Math.round(chars / CHARS_PER_PAGE));
