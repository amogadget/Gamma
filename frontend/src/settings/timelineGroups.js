// What the Settings timeline (settings/Timeline.jsx) draws, worked out
// apart from the drawing: the groupers its `groupOf` and `dayOf` take (by
// month, by day, the day column), a line's time, and the order of heads
// and lines with the day column said only where the day changes. Pure, so
// node tests it (tests/timelineGroups.test.mjs). The days' words are
// shared/lib/dayGroups.js's, the Inbox's too.
import { fmtDate, localeTag } from "../shared/i18n/i18n.js";
import { parseStamp } from "../library/libraryUtils.js";
import { dayKey, dayLabel, groupRuns, monthKey, monthLabel, nearDay, validDate } from "../shared/lib/dayGroups.js";

// A moment as the items hold it: a Date, epoch milliseconds or an ISO
// stamp; a server's stamp without a zone is UTC (libraryUtils parseStamp).
export const stampDate = (at) => (at instanceof Date ? at : typeof at === "string" ? parseStamp(at) : new Date(at ?? NaN));

const NO_GROUP = { key: "", label: "" };

// `groupOf` for a timeline grouped by month: "November", "November 2025".
// `at(item)` is the item's moment.
export const byMonth = (at, now = Date.now()) => (item) => {
  const d = stampDate(at(item));
  return validDate(d) ? { key: monthKey(d), label: monthLabel(d, now) } : NO_GROUP;
};

// `groupOf` for a timeline grouped by day: "Today", "Yesterday", "Mon, Nov
// 24", "Mon, Nov 24, 2025".
export const byDay = (at, now = Date.now()) => (item) => {
  const d = stampDate(at(item));
  return validDate(d) ? { key: dayKey(d), label: dayLabel(d, now, { weekday: true }) } : NO_GROUP;
};

// A day as the column says it: its weekday, then its number, each in the
// language's words ("Thu 26", "周四 26"), the way the day heads ("Thu, Nov
// 26") put the weekday first; Intl's own order for the pair alone varies
// ("26 Thu" in English).
function weekdayDay(d) {
  const parts = new Intl.DateTimeFormat(localeTag(), { weekday: "short", day: "numeric" }).formatToParts(d);
  const part = (type) => parts.find((p) => p.type === type)?.value || "";
  return `${part("weekday")} ${part("day")}`.trim();
}

// `dayOf` beside month heads, which say the month and the year: "Today",
// "Yesterday", else the weekday and the day ("Thu 26").
export const dayColumn = (at, now = Date.now()) => (item) => {
  const d = stampDate(at(item));
  return validDate(d) ? nearDay(d, now) || weekdayDay(d) : "";
};

// A line's time of day as the language writes it, the hour without a
// leading zero where it has none ("9:17 PM"; "09:17" in a 24-hour
// language); timeline.css lines the times up in a right-aligned column.
export const lineTime = (at) => fmtDate(stampDate(at), { hour: "numeric", minute: "2-digit" });

// The timeline's rows in order: [{key, label, rows: [{key, item, day,
// dayText}]}], one entry per run of a group (`groupOf(item)` → {key,
// label}; none: one group with no head), each line's `day` the day
// column's words where they differ from the line above and on a group's
// first line, else "" (the line above says it); `dayText` the words
// either way (what a screen reader hears on every line). Group keys are
// unique: a group that comes back after another is keyed apart.
export function timelineRows(items, { keyOf, groupOf = null, dayOf = null }) {
  const runs = groupRuns(items, groupOf || (() => NO_GROUP));
  const seen = new Map();
  return runs.map((run) => {
    const n = seen.get(run.key) || 0;
    seen.set(run.key, n + 1);
    let before = null;
    const rows = run.items.map((item) => {
      const words = dayOf ? dayOf(item) || "" : "";
      const day = words !== before ? words : "";
      before = words;
      return { key: String(keyOf(item)), item, day, dayText: words };
    });
    return { key: n ? `${run.key}#${n}` : run.key, label: run.label, rows };
  });
}
