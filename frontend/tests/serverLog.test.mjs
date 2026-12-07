// The Server pane's log (settings/serverLog.js): what it keeps of the lines,
// and the level the Log tile's jump opens it at.
import test from "node:test";
import assert from "node:assert/strict";
import { jumpLevel, keepServerLog, logTone } from "../src/settings/serverLog.js";

const line = (seq, level = "INFO") => ({ seq, level, msg: `line ${seq}` });

test("a server level tones as LogBox draws it", () => {
  assert.deepEqual(["INFO", "WARNING", "ERROR", "CRITICAL", "DEBUG"].map(logTone), ["", "warn", "error", "error", ""]);
});

test("the pane keeps the latest lines, and before them the latest warnings and errors of each level", () => {
  const few = [line(1), line(2, "ERROR")];
  assert.equal(keepServerLog(few, 5, 1), few, "under the cap, everything as it came");
  const entries = [line(1, "WARNING"), line(2, "ERROR"), line(3), line(4, "WARNING"), line(5, "CRITICAL"), line(6, "WARNING"),
    line(7), line(8), line(9, "WARNING")];
  assert.deepEqual(keepServerLog(entries, 3, 2).map((entry) => entry.seq), [2, 4, 5, 6, 7, 8, 9],
    "the last three, after the two latest errors (a critical one too) and the two latest warnings before them, in order");
  assert.deepEqual(keepServerLog(entries, 3, 0).map((entry) => entry.seq), [7, 8, 9], "none kept past the cap");
});

test("the Log tile's jump opens the log at the worst level it holds, else at what the server counted", () => {
  assert.equal(jumpLevel([line(1), line(2, "WARNING"), line(3, "ERROR")]), "error");
  assert.equal(jumpLevel([line(1), line(2, "WARNING")], { error: 3 }), "warn", "the lines held decide once read");
  assert.equal(jumpLevel([line(1)]), "all", "nothing to filter to: the whole log");
  assert.equal(jumpLevel(null, { warning: 2, error: 1 }), "error", "before the log is read: the counts");
  assert.equal(jumpLevel(null, { warning: 2, error: 0 }), "warn");
  assert.equal(jumpLevel(null, undefined), "all");
});
