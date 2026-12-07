// Days and months as a list is grouped by (docs/dev/ui-design.md, "One
// control set, everywhere" › Timeline): a local day's or month's key, its
// label in the reader's time zone and the interface language, and the runs
// of a list cut wherever the group changes. Pure, so node tests it
// (tests/timelineGroups.test.mjs). The Inbox's days (inbox/inboxText.js
// inboxDays) and the Settings timeline (settings/timelineGroups.js) are
// both made of these, so there is one Today and one Yesterday.
import { fmtDate, t } from "../i18n/i18n.js";

const asDate = (at) => (at instanceof Date ? at : new Date(at));
export const validDate = (d) => d instanceof Date && !Number.isNaN(d.getTime());

// "2026-11-27", "2026-11": the local calendar's, so a day ends at the
// reader's midnight.
export const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
export const monthKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}`;

// "Today" or "Yesterday" when the day is one of those, else "".
export function nearDay(at, now = Date.now()) {
  const d = asDate(at);
  if (!validDate(d)) return "";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const key = dayKey(d);
  return key === dayKey(new Date(now)) ? t("Today") : key === dayKey(yesterday) ? t("Yesterday") : "";
}

// Today, Yesterday, else the date ("Nov 24"; "Mon, Nov 24" with `weekday`),
// the year only when it is not this one; "" for no date.
export function dayLabel(at, now = Date.now(), { weekday = false } = {}) {
  const d = asDate(at);
  if (!validDate(d)) return "";
  const near = nearDay(d, now);
  if (near) return near;
  const today = new Date(now);
  return fmtDate(d, {
    ...(weekday ? { weekday: "short" } : {}), month: "short", day: "numeric",
    ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}

// The month's name ("November"), with the year when it is not this one
// ("November 2025"); "" for no date.
export function monthLabel(at, now = Date.now()) {
  const d = asDate(at);
  if (!validDate(d)) return "";
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return fmtDate(d, sameYear ? { month: "long" } : { month: "long", year: "numeric" });
}

// The runs of `items` in their order, a new run wherever `groupOf(item)`
// ({key, label}) names another key than the item before: [{key, label,
// items}]. A key that comes back after another starts a run of its own.
export function groupRuns(items, groupOf) {
  const runs = [];
  for (const item of items) {
    const { key, label } = groupOf(item);
    let run = runs[runs.length - 1];
    if (!run || run.key !== key) {
      run = { key, label, items: [] };
      runs.push(run);
    }
    run.items.push(item);
  }
  return runs;
}
