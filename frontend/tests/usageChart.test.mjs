import test from "node:test";
import assert from "node:assert/strict";
import { chartSpan, usageChartData } from "../src/settings/usageChartData.js";

// GET /api/ai/usage's days: a counts object each, split by billing ("" for
// calls recorded before the billing was).
const counts = (calls, input, output, cost = 0, extra = {}) => ({ calls, input, output, cache_read: 0, cache_write: 0, cost, ...extra });
const daily = Array.from({ length: 365 }, (_, i) => ({
  date: new Date(Date.UTC(2023, 3, 2 + i)).toISOString().slice(0, 10),
  ...counts(1, 100, 10, 0, { cache_read: 20, cache_write: 5 }), priced_calls: 0, unpriced_calls: 0,
  billing: { "": counts(1, 100, 10, 0, { cache_read: 20, cache_write: 5 }) },
}));

test("the period picks the bars: 7 and 30 days by day, 12 months by month, the chart never disagreeing with the tiles", () => {
  const week = usageChartData(daily, "week");
  assert.equal(week.bars.length, 7);
  assert.equal(week.bars.at(-1).date, "2024-03-31");
  assert.equal(week.interval, "daily");
  const month = usageChartData(daily, "month");
  assert.equal(month.bars.length, 30);
  assert.equal(month.bars[0].date, "2024-03-02");
  assert.equal(month.ceiling, 200);
  assert.equal(usageChartData(daily, "month", "calls").ceiling, 1);
  const year = usageChartData(daily, "year");
  assert.equal(year.bars.length, 12);
  assert.equal(year.interval, "monthly");
  assert.equal(year.bars.at(-1).date, "2024-03-01");
  assert.deepEqual(usageChartData([]), { bars: [], ceiling: 1, interval: "daily" });
});

test("All draws a month a bar since the first call, as many as the calendar holds; a month or less of history by day", () => {
  assert.deepEqual(chartSpan("all", "2024-01-15T10:00:00", "2024-03-31"), { interval: "monthly", count: 3 });
  assert.deepEqual(chartSpan("all", "2022-01-01T00:00:00", "2024-03-31"), { interval: "monthly", count: 13 }, "older rows than the calendar");
  assert.deepEqual(chartSpan("all", "2024-03-20T00:00:00", "2024-03-31"), { interval: "daily", count: 30 }, "one month of history");
  assert.deepEqual(chartSpan("all", "", "2024-03-31"), { interval: "daily", count: 30 }, "nothing recorded yet");
  const all = usageChartData(daily, "all", "tokens", "2024-01-15T10:00:00");
  assert.deepEqual(all.bars.map((bar) => bar.date), ["2024-01-01", "2024-02-01", "2024-03-01"]);
  // the calendar runs April 2, 2023 to March 31, 2024: twelve months, the first partial
  assert.equal(usageChartData(daily, "all", "tokens", "2020-01-01").bars.length, 12, "every month the calendar holds");
});

test("monthly bars sum calls and all token fields across leap day without modifying daily data", () => {
  const before = structuredClone(daily);
  const result = usageChartData(daily, "year");
  const february = result.bars.find((bar) => bar.date === "2024-02-01");
  assert.deepEqual(
    { calls: february.calls, input: february.input, output: february.output, cache_read: february.cache_read, cache_write: february.cache_write },
    { calls: 29, input: 2900, output: 290, cache_read: 580, cache_write: 145 });
  assert.deepEqual(february.segments, [{ kind: "unknown", value: 3190 }], '"" is unknown');
  assert.equal(usageChartData(daily, "all", "calls", "2020-01-01").bars.reduce((sum, bar) => sum + bar.calls, 0), 365);
  assert.deepEqual(daily, before);
  assert.equal(usageChartData(daily, "year", "calls").ceiling, 50);
});

const split = [
  { date: "2024-05-01", ...counts(3, 900, 100, 0.05), billing: { api: counts(1, 450, 50, 0.05), subscription: counts(1, 250, 50), "": counts(1, 200, 0) } },
  { date: "2024-05-02", ...counts(3, 4000, 100), billing: { local: counts(1, 100, 0), shared: counts(2, 3900, 100) } },
];

test("bars stack by billing, bottom up in a fixed order, for tokens and calls", () => {
  const tokens = usageChartData(split, "month", "tokens");
  assert.deepEqual(tokens.bars[0].segments, [{ kind: "api", value: 500 }, { kind: "subscription", value: 300 }, { kind: "unknown", value: 200 }]);
  assert.equal(tokens.bars[0].value, 1000);
  assert.deepEqual(tokens.bars[1].segments.map((s) => s.kind), ["shared", "local"], "the order is the kind's, not the data's");
  assert.equal(tokens.ceiling, 5000);
  const calls = usageChartData(split, "month", "calls");
  assert.deepEqual(calls.bars[1].segments, [{ kind: "shared", value: 2 }, { kind: "local", value: 1 }]);
  assert.equal(calls.ceiling, 5);
});

test("cost stacks the pay-per-token calls alone, on an axis sized to cents", () => {
  const cost = usageChartData(split, "month", "cost");
  assert.deepEqual(cost.bars[0].segments, [{ kind: "api", value: 0.05 }]);
  assert.deepEqual(cost.bars[1].segments, [], "a day of subscription, shared and local calls costs nothing to chart");
  assert.ok(Math.abs(cost.ceiling - 0.05) < 1e-12, `ceiling ${cost.ceiling}`);
  // a period with no priced call does not draw a one-dollar axis
  assert.ok(Math.abs(usageChartData(split.slice(1), "month", "cost").ceiling - 0.01) < 1e-12);
});

test("a month sums its days' split, the unknown kind included", () => {
  const [may] = usageChartData(split, "year", "tokens").bars;
  assert.deepEqual(may.segments, [{ kind: "api", value: 500 }, { kind: "subscription", value: 300 }, { kind: "shared", value: 4000 },
    { kind: "local", value: 100 }, { kind: "unknown", value: 200 }]);
  assert.equal(may.calls, 6);
  assert.ok(Math.abs(usageChartData(split, "year", "cost").bars[0].value - 0.05) < 1e-12);
});
