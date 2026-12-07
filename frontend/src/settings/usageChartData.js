// The Usage chart's arithmetic (Settings → AI → Usage, GET /api/ai/usage):
// which bars the pane's period draws, and each bar's counts split by billing.
import { BILLING_KINDS, billingKind } from "../chat/tokenUsage.js";

const FIELDS = ["calls", "input", "output", "cache_read", "cache_write"];
const COUNT_FIELDS = [...FIELDS, "cost", "priced_calls", "unpriced_calls"];

// One bar's stacked segments for the metric, bottom up in BILLING_KINDS
// order, from its split by billing ({billing: counts}; "" is unknown).
// Tokens are input + output; cost stacks the pay-per-token calls alone:
// nothing else is billed per token.
function segmentsOf(bar, metric) {
  const sums = {};
  for (const [billing, part] of Object.entries(bar.billing || {})) {
    const kind = billingKind(billing);
    const value = metric === "cost" ? (kind === "api" ? part.cost || 0 : 0)
      : metric === "calls" ? part.calls || 0 : (part.input || 0) + (part.output || 0);
    sums[kind] = (sums[kind] || 0) + value;
  }
  return BILLING_KINDS.filter((kind) => sums[kind] > 0).map((kind) => ({ kind, value: sums[kind] }));
}

const monthIndex = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;

// The bars a period draws, so the chart always covers what the tiles and the
// tables count: 7 days a bar per day, 30 days a bar per day, 12 months a
// bar per month. All (every row kept) draws a bar per month since the first
// call (`firstAt`), as many as the 365-day calendar holds (`lastDate` its
// last day); kept history of one month or less reads better by day, the
// last 30 days.
export function chartSpan(period, firstAt = "", lastDate = "") {
  if (period === "week") return { interval: "daily", count: 7 };
  if (period === "year") return { interval: "monthly", count: 12 };
  if (period === "all" && firstAt && lastDate) {
    const months = monthIndex(lastDate) - monthIndex(firstAt) + 1;
    if (months > 1) return { interval: "monthly", count: Math.min(months, 13) };
  }
  return { interval: "daily", count: 30 };
}

// The bars of the answer's `daily` (a counts object per UTC day, oldest
// first) for `period` (the API's: week, month, year, all): the latest days,
// or the latest calendar months with their days summed (chartSpan).
// `metric` is "tokens" (input + output), "calls" or "cost". Each bar gets
// its `segments` and `value` (their sum); `ceiling` is the axis top, a
// round number at or above the tallest bar; `interval` says what a bar is.
export function usageChartData(daily, period = "month", metric = "tokens", firstAt = "") {
  const { interval, count } = chartSpan(period, firstAt, daily.at(-1)?.date || "");
  let bars = daily.slice(-count);
  if (interval === "monthly") {
    const months = new Map();
    for (const day of daily) {
      const key = day.date.slice(0, 7);
      if (!months.has(key)) months.set(key, []);
      months.get(key).push(day);
    }
    bars = [...months].slice(-count).map(([key, days]) => ({ date: `${key}-01`, ...sumCounts(days) }));
  }
  bars = bars.map((bar) => {
    const segments = segmentsOf(bar, metric);
    return { ...bar, segments, value: segments.reduce((sum, segment) => sum + segment.value, 0) };
  });
  const peak = Math.max(metric === "cost" ? 0.01 : 1, ...bars.map((bar) => bar.value));
  const magnitude = 10 ** Math.floor(Math.log10(peak));
  const ceiling = [1, 2, 5, 10].find((step) => step * magnitude >= peak) * magnitude;
  return { bars, ceiling, interval };
}

// Several counts objects summed into one ({calls, input, output,
// cache_read, cache_write, cost, priced_calls, unpriced_calls, billing:
// {billing: the same counts}}): a month's bar from its days.
function sumCounts(list) {
  const total = Object.fromEntries(COUNT_FIELDS.map((field) => [field, 0]));
  total.billing = {};
  for (const counts of list) {
    for (const field of COUNT_FIELDS) total[field] += counts[field] || 0;
    for (const [billing, part] of Object.entries(counts.billing || {})) {
      const into = (total.billing[billingKind(billing)] ||= Object.fromEntries([...FIELDS, "cost"].map((field) => [field, 0])));
      for (const field of [...FIELDS, "cost"]) into[field] += part[field] || 0;
    }
  }
  return total;
}
