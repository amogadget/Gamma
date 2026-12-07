// What is left of a subscription's plan (POST /api/ai/providers/<id>/usage,
// read by App as any AI pane opens: `aiKeyUsage`): each window's share
// left and when it starts again, for Settings → AI → Usage › Plans and the
// one line a Models connection card says of it. Pure, so node tests it
// (tests/connectionStatus.test.mjs).
import { fmtDate, t } from "../shared/i18n/i18n.js";

const percent = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
};
const figure = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

// When a window starts again, as briefly as stays clear: the time today,
// the weekday and time within the coming week, else the date and time.
export function resetWords(at, now = new Date()) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  const time = { hour: "numeric", minute: "2-digit" };
  if (d.toDateString() === now.toDateString()) return fmtDate(d, time);
  const days = (d - now) / 86400000;
  return fmtDate(d, days > 0 && days < 6 ? { weekday: "short", ...time } : { month: "short", day: "numeric", ...time });
}

// The plan's windows, each {key, name, used, left, text}: `used` the share
// spent (the meter), `left` what remains, `text` "38% left · resets Fri
// 3:00 PM". None while the answer is out or says it has none.
export function planWindows(usage, now = new Date()) {
  if (!usage?.available) return [];
  return (usage.windows || []).map((window, index) => {
    const used = percent(window.used_percent);
    const left = window.remaining_percent == null ? 100 - used : percent(window.remaining_percent);
    const reset = window.reset_at ? resetWords(window.reset_at * 1000, now) : "";
    return {
      key: `${window.name || ""}-${index}`, name: window.name || "", used, left,
      text: reset ? t("{left}% left · resets {time}", { left: figure(left), time: reset }) : t("{left}% left", { left: figure(left) }),
    };
  });
}

// A connection card's one line of its plan: the window with the least left
// ("5h: 38% left · resets 3:00 PM"), "" when the plan says nothing.
export function planSummary(usage, now = new Date()) {
  const windows = planWindows(usage, now);
  if (!windows.length) return "";
  const tightest = windows.reduce((least, window) => (window.left < least.left ? window : least));
  return tightest.name ? t("{window}: {left}", { window: tightest.name, left: tightest.text }) : tightest.text;
}
