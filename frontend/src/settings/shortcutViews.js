// What Settings → Keyboard shows (SettingsKeyboard.jsx, docs/dev/hotkeys.md):
// every command as a row (its keys under the account's bindings, its
// defaults, whether the account changed it, the commands it shares a chord
// with), the rows a view (All, Changed, Clashes), the filter's words and a
// pressed chord leave in each group, and the outliner's fixed keys the same
// way. Pure, so node tests it (tests/shortcutViews.test.mjs).
import { chordLabel, conflicts, effectiveKeys, normalizeChord } from "../shared/lib/hotkeys.js";
import { matchesWords, queryWords } from "./listFilter.js";

export const VIEWS = ["all", "changed", "clashes"];

// [{cmd, keys, defaults, modified, others}]: `others` the commands that
// answer to one of its keys too, each once.
export function shortcutRows(commands, bindings = {}) {
  const clashes = conflicts(commands, bindings);
  return commands.map((cmd) => {
    const keys = effectiveKeys(cmd, bindings);
    const others = [...new Set(keys.flatMap((k) => (clashes.get(k) || []).filter((c) => c.id !== cmd.id)))];
    return { cmd, keys, defaults: effectiveKeys(cmd, {}), modified: Object.prototype.hasOwnProperty.call(bindings, cmd.id), others };
  });
}

// How many rows each view holds: {all, changed, clashes}.
export function viewCounts(rows) {
  return { all: rows.length, changed: rows.filter((r) => r.modified).length, clashes: rows.filter((r) => r.others.length).length };
}

// Whether anything narrows the list: a view other than All, words typed,
// keys pressed. While it does, every group with a match shows open.
export const narrowed = ({ view = "all", query = "", chord = "" } = {}) => view !== "all" || queryWords(query).length > 0 || !!chord;

const hasChord = (keys, chord) => {
  const wanted = normalizeChord(chord);
  return !!wanted && keys.some((k) => normalizeChord(k) === wanted);
};
// A row's texts for the filter: what it does, its group, and its keys as
// they read ("ctrl+shift+k" finds Delete line).
const matches = (words, chord, keys, ...texts) => (!chord || hasChord(keys, chord))
  && matchesWords(words, ...texts, ...keys.map((k) => chordLabel(k)));

// The groups in `groups` order: [{group, total, rows}], `rows` what the
// view, the query and the chord leave of the group's `total`.
export function shortcutGroups(rows, groups, { view = "all", query = "", chord = "" } = {}) {
  const words = queryWords(query);
  return groups.map((group) => {
    const all = rows.filter((r) => r.cmd.group === group);
    const shown = all.filter((r) => (view === "changed" ? r.modified : view === "clashes" ? r.others.length > 0 : true)
      && matches(words, chord, r.keys, r.cmd.label, group));
    return { group, total: all.length, rows: shown };
  });
}

// The fixed keys (app/commands.js fixedKeys: [chords, what, id]) the query
// and the chord leave; none in Changed or Clashes, which they never are.
// `label` is their group's name, which the filter reads too.
export function fixedShown(fixed, { view = "all", query = "", chord = "", label = "" } = {}) {
  if (view !== "all") return [];
  const words = queryWords(query);
  return fixed.filter(([chords, what]) => matches(words, chord, chords, what, label));
}
