// A log, newest line first (docs/dev/settings.md "Settings primitives"):
// one rendering for this browser's log (Help & diagnostics) and the
// server's (Server). It is a section of its own, named once: its title,
// Copy (the lines shown) on its rule, what the caller puts before the
// lines (a switch that traces more into them), then the lines in a
// ScrollBox of a fixed height whose head filters them by level (All ·
// Warnings and errors · Errors, each with its count) and by text, the
// words found marked, and whose foot counts what is shown and says what
// the log holds. A filter that leaves no line says so in the middle of
// the box, with Show all. An empty log is one quiet line in the
// section's card (the kit's Empty, at the rows' text column), with
// nothing to filter or copy and no box. Its own module (and stylesheet),
// out of the startup chunk SettingsKit.jsx is in.
import React from "react";
import { copyText } from "../shared/lib/utils";
import { fmtDate, t, tn } from "../shared/i18n/i18n.js";
import { Empty, Section, Segmented } from "./SettingsKit";
import { FilterField, Marked, ScrollBox } from "./ScrollBox.jsx";
import { filterLog, logCounts, queryWords } from "./listFilter.js";
import { ListIcon } from "../shared/ui/Icons";
import "./logBox.css";

// A log line's time, 24-hour with seconds ("09:05:03"), shown and copied.
const logTime = (ms) => fmtDate(ms, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const prefix = (entry) => (entry.tone ? `[${entry.tone === "error" ? "ERROR" : "WARNING"}] ` : "");

// What the box says when its filters leave no line, by why: one table.
// An empty log says the caller's `emptyText` (where it comes from: "since
// the server started"), or that it is being read.
const EMPTY = {
  all: () => t("Nothing logged yet."),
  warn: () => t("No warnings or errors in this log."),
  error: () => t("No errors in this log."),
  query: (query) => t("No line matches “{query}”.", { query }),
};

// Entries are {key, timeMs, text, tone?} — tone "warn" / "error" adds a
// badge. `title` names the section (its data-setting, a jump's target)
// and the box; `description` (what the log holds) sits in the box's foot;
// `children` go in the section's card before the lines, and without them
// the box is the card (a `plain` section). `levels` (on) and `search`
// (on) are the box's filters; `level` with `onLevelChange` holds the
// level filter from outside (a jump that opens the log at its errors),
// else it starts at "all"; `loading`: the empty line says the log is
// being read, and fades in only after a moment (Empty's `loading`).
// `height` the box's once it holds lines (200 px at 100 %); `chip`,
// `scope` and `prefs` its Section's (the pane index's count, the tag saying
// where the settings in it live).
export function LogBox({ title, description, entries, emptyText, loading = false, copyStatus, setStatus,
  levels = true, search = true, level: heldLevel, onLevelChange, height = 200, chip, scope, prefs, children = null }) {
  const [ownLevel, setOwnLevel] = React.useState("all");
  const level = levels ? heldLevel ?? ownLevel : "all";
  const setLevel = (next) => {
    if (heldLevel === undefined) setOwnLevel(next);
    onLevelChange?.(next);
  };
  const [query, setQuery] = React.useState("");
  const typed = search ? query.trim() : "";
  const words = queryWords(typed);
  const counts = React.useMemo(() => logCounts(entries), [entries]);
  const shown = React.useMemo(() => filterLog(entries, { level, query: typed }), [entries, level, typed]);
  function copy() {
    const text = shown.map((entry) => `${logTime(entry.timeMs)} ${prefix(entry)}${entry.text}`).join("\n");
    copyText(text).then((ok) => setStatus(ok ? copyStatus : t("Copy failed—copy manually.")));
  }
  const showAll = () => { setQuery(""); setLevel("all"); };
  // Lines to act on: the box, its filters, Copy and its fixed height come with them.
  const any = !loading && entries.length > 0;
  const filters = any && (levels || search) ? (
    <>
      {levels ? (
        <Segmented value={level} onChange={setLevel} options={[
          ["all", t("All"), null, null, counts.all],
          ["warn", t("Warnings and errors"), null, null, counts.warn],
          ["error", t("Errors"), null, null, counts.error],
        ]} />
      ) : null}
      {search ? <FilterField value={query} onChange={setQuery} label={t("Filter the log")} placeholder={t("Filter lines…")} /> : null}
    </>
  ) : null;
  const copyButton = any ? <button type="button" className="uiBtn sm" disabled={!shown.length} onClick={copy}>{t("Copy")}</button> : null;
  // Every line keeps its level's slot, empty on an untoned one, so the
  // messages start in one column (logBox.css).
  return (
    <Section title={title} action={copyButton} chip={chip} scope={scope} prefs={prefs} plain={any && !React.Children.toArray(children).length}>
      {children}
      {any ? (
        <ScrollBox className="sysLogBox" label={title} focusable height={height} head={filters}
          count={{ shown: shown.length, total: entries.length, label: tn("{n} line", "{n} lines", entries.length) }}
          foot={description || null}>
          {shown.length ? [...shown].reverse().map((entry) => (
            <div key={entry.key} className={`sysLogRow${entry.tone ? " toned" : ""}`}>
              <span className="sysLogTime">{logTime(entry.timeMs)}</span>
              <span className={`sysLogLevel ${entry.tone || ""}`.trim()}>{entry.tone === "error" ? "ERR" : entry.tone ? "WARN" : ""}</span>
              <span className="sysLogMsg"><Marked text={entry.text} words={words} /></span>
            </div>
          )) : (
            <div className="sysLogEmpty">
              <span>{typed ? EMPTY.query(typed) : EMPTY[level]()}</span>
              <button type="button" className="uiBtn sm" onClick={showAll}>{t("Show all")}</button>
            </div>
          )}
        </ScrollBox>
      ) : <Empty icon={ListIcon} loading={loading}>{emptyText || EMPTY.all()}</Empty>}
    </Section>
  );
}
