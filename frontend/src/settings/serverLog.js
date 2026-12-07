// The server log the Server pane holds (GET /api/admin/logs, gamma/logbuf.py):
// what it keeps of the lines, and which level a jump to it opens at. Pure,
// so tests/serverLog.test.mjs reads it without a DOM.

// The latest lines the pane keeps, and before them the latest warnings and
// the latest errors of each level (logbuf's _NOTABLE_ENTRIES), so a level
// the Overview's Log tile counts still has lines to show once the chatty
// info lines have pushed it out of the last LOG_KEEP.
export const LOG_KEEP = 500;
export const NOTABLE_KEEP = 200;

// A server line's level as LogBox tones it: "error", "warn" or "".
export const logTone = (level) => (level === "ERROR" || level === "CRITICAL" ? "error" : level === "WARNING" ? "warn" : "");

// What the pane keeps of `entries` ({seq, level, …}, oldest first): the
// latest `keep`, after the latest `notable` warnings and `notable` errors
// from before them, in their order.
export function keepServerLog(entries, keep = LOG_KEEP, notable = NOTABLE_KEEP) {
  if (entries.length <= keep) return entries;
  const cut = entries.length - keep;
  const left = { warn: notable, error: notable };
  const older = [];
  for (let at = cut - 1; at >= 0; at -= 1) {
    const tone = logTone(entries[at].level);
    if (tone && left[tone] > 0) { left[tone] -= 1; older.push(entries[at]); }
  }
  return [...older.reverse(), ...entries.slice(cut)];
}

// The level the Log tile's jump opens the log at: the errors when there
// are any, else the warnings and errors when there are any, else every
// line. Read from the lines the pane holds (`entries`, once read), else
// from what the server counted since its start (`counts`, server-info's
// log_counts), so the filter it lands on is never empty for want of them.
export function jumpLevel(entries, counts) {
  if (entries) {
    const tones = new Set(entries.map((entry) => logTone(entry.level)));
    return tones.has("error") ? "error" : tones.has("warn") ? "warn" : "all";
  }
  return counts?.error ? "error" : counts?.warning ? "warn" : "all";
}
