// The days a list is grouped by (shared/lib/dayGroups.js) and what the
// Settings timeline draws (settings/timelineGroups.js): Today, Yesterday,
// the month heads, the day column said only where the day changes, the
// order of heads and lines.
import test from "node:test";
import assert from "node:assert/strict";
import { dayKey, dayLabel, groupRuns, monthLabel, nearDay } from "../src/shared/lib/dayGroups.js";
import { byDay, byMonth, dayColumn, lineTime, stampDate, timelineRows } from "../src/settings/timelineGroups.js";

// Local moments, so the tests mean the same in every time zone.
const at = (month, day, hour = 12, minute = 0, year = 2026) => new Date(year, month - 1, day, hour, minute);
const NOW = at(11, 27, 15).getTime();

test("a day is Today or Yesterday by the reader's midnight, else its date, the year only when another", () => {
  assert.equal(dayLabel(at(11, 27, 0, 5), NOW), "Today");
  assert.equal(dayLabel(at(11, 26, 23, 59), NOW), "Yesterday", "a minute before midnight is yesterday's");
  assert.equal(nearDay(at(11, 25), NOW), "", "the day before yesterday has no name of its own");
  assert.equal(dayLabel(at(11, 24), NOW), "Nov 24");
  assert.equal(dayLabel(at(11, 24), NOW, { weekday: true }), "Tue, Nov 24");
  assert.equal(dayLabel(at(12, 31, 12, 0, 2025), NOW), "Dec 31, 2025");
  assert.equal(dayLabel("not a date", NOW), "");
  assert.equal(dayLabel(at(1, 1, 0, 0), at(1, 1, 23, 59).getTime()), "Today", "New Year's Day all day long");
  assert.equal(dayLabel(at(12, 31, 23, 0, 2025), at(1, 1, 0, 30).getTime()), "Yesterday", "yesterday across the year's turn");
});

test("a month is named, with its year when it is not this one", () => {
  assert.equal(monthLabel(at(11, 3), NOW), "November");
  assert.equal(monthLabel(at(11, 3, 12, 0, 2025), NOW), "November 2025");
  assert.equal(monthLabel(NaN, NOW), "");
});

test("runs are cut where the group changes, a group that comes back runs again", () => {
  const runs = groupRuns(["a1", "a2", "b1", "a3"], (s) => ({ key: s[0], label: s[0].toUpperCase() }));
  assert.deepEqual(runs.map((r) => [r.key, r.label, r.items]), [["a", "A", ["a1", "a2"]], ["b", "B", ["b1"]], ["a", "A", ["a3"]]]);
  assert.deepEqual(groupRuns([], () => ({ key: "", label: "" })), []);
});

test("a server's stamp without a zone is UTC; a Date, a number and a zoned stamp are what they say", () => {
  assert.equal(stampDate("2026-11-27T03:00:00").toISOString(), "2026-11-27T03:00:00.000Z");
  assert.equal(stampDate("2026-11-27T03:00:00+01:00").toISOString(), "2026-11-27T02:00:00.000Z");
  assert.equal(stampDate(0).getTime(), 0);
  assert.ok(Number.isNaN(stampDate(undefined).getTime()));
});

test("the groupers head a timeline by month or by day; an item with no date has no head", () => {
  const month = byMonth((item) => item.at, NOW);
  assert.deepEqual(month({ at: at(11, 3) }), { key: dayKey(at(11, 3)).replace(/-\d+$/, ""), label: "November" });
  assert.deepEqual(month({ at: null }), { key: "", label: "" });
  const day = byDay((item) => item.at, NOW);
  assert.equal(day({ at: at(11, 27, 9) }).label, "Today");
  assert.equal(day({ at: at(11, 24) }).label, "Tue, Nov 24");
  assert.notEqual(day({ at: at(11, 24, 1) }).key, day({ at: at(11, 25, 1) }).key);
  assert.equal(day({ at: at(11, 24, 1) }).key, day({ at: at(11, 24, 23) }).key);
});

test("the day column says Today, Yesterday, else the weekday then the day, as the day heads order them", () => {
  const column = dayColumn((item) => item.at, NOW);
  assert.equal(column({ at: at(11, 27, 1) }), "Today");
  assert.equal(column({ at: at(11, 26, 1) }), "Yesterday");
  assert.equal(column({ at: at(11, 24) }), "Tue 24", "not Intl's own '24 Tue'");
  assert.equal(column({ at: "" }), "");
});

test("a line's time has no leading zero on the hour", () => {
  assert.match(lineTime(at(11, 27, 3, 5)), /^3:05\sAM$/);
  assert.match(lineTime(at(11, 27, 15, 42)), /^3:42\sPM$/);
});

test("the timeline's rows: heads in order, the day said where it changes and on a group's first line", () => {
  const items = [
    { id: 1, at: at(11, 27, 14) }, { id: 2, at: at(11, 27, 3) }, { id: 3, at: at(11, 26, 3) },
    { id: 4, at: at(10, 31, 3) }, { id: 5, at: at(10, 31, 2) },
  ];
  const rows = timelineRows(items, { keyOf: (i) => i.id, groupOf: byMonth((i) => i.at, NOW), dayOf: dayColumn((i) => i.at, NOW) });
  assert.deepEqual(rows.map((g) => g.label), ["November", "October"]);
  assert.deepEqual(rows[0].rows.map((r) => [r.key, r.day]), [["1", "Today"], ["2", ""], ["3", "Yesterday"]]);
  assert.equal(rows[0].rows[1].dayText, "Today", "a screen reader hears the day on every line");
  assert.notEqual(rows[1].rows[0].day, "", "a group's first line says its day");
  assert.equal(rows[1].rows[1].day, "");
});

test("a group that comes back after another is keyed apart; no grouper is one group with no head", () => {
  const items = [{ id: "a", g: "x" }, { id: "b", g: "y" }, { id: "c", g: "x" }];
  const rows = timelineRows(items, { keyOf: (i) => i.id, groupOf: (i) => ({ key: i.g, label: i.g }) });
  assert.deepEqual(rows.map((g) => g.key), ["x", "y", "x#1"]);
  assert.ok(rows.every((g) => g.rows.every((r) => r.day === "")), "no day column without dayOf");
  const flat = timelineRows(items, { keyOf: (i) => i.id });
  assert.deepEqual(flat.map((g) => [g.key, g.label, g.rows.length]), [["", "", 3]]);
});
