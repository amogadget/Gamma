// Narrowing the Settings lists by what is typed (FilterField, SearchSelect,
// LogBox): the words of a query, whether an item's texts hold them all,
// the pieces of a text with the words marked, a selector's options grouped
// in order, and a log's lines by level. Pure, so node tests it
// (tests/listFilter.test.mjs).

// What is typed, as the words every match must hold: case and accents
// left out ("Resume" finds "résumé").
const fold = (text) => String(text ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
export const queryWords = (query) => fold(query).split(/\s+/).filter(Boolean);

// Whether every word is in one of `texts` (no words: everything matches).
export function matchesWords(words, ...texts) {
  if (!words.length) return true;
  const hay = texts.map(fold);
  return words.every((word) => hay.some((text) => text.includes(word)));
}

// `text` cut into [{text, mark, at}] pieces (`at` the piece's offset, a
// key), the places the words are found marked, overlapping finds merged;
// the pieces join back to `text`.
export function markParts(text, words) {
  const source = String(text ?? "");
  const whole = [{ text: source, mark: false, at: 0 }];
  if (!words.length || !source) return whole;
  // Folding can change a text's length (a ligature, an accent); mark only
  // where it does not, so the offsets are the text's own.
  const folded = fold(source);
  if (folded.length !== source.length) return whole;
  const hits = [];
  for (const word of words) {
    for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + 1)) hits.push([at, at + word.length]);
  }
  if (!hits.length) return whole;
  hits.sort((a, b) => a[0] - b[0]);
  const spans = [];
  for (const [from, to] of hits) {
    const last = spans[spans.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else spans.push([from, to]);
  }
  const parts = [];
  let at = 0;
  for (const [from, to] of spans) {
    if (from > at) parts.push({ text: source.slice(at, from), mark: false, at });
    parts.push({ text: source.slice(from, to), mark: true, at: from });
    at = to;
  }
  if (at < source.length) parts.push({ text: source.slice(at), mark: false, at });
  return parts;
}

// A SearchSelect's options ({value, label, detail, keywords, group}) that
// hold every word of `query`, in their order.
export function filterOptions(options, query) {
  const words = queryWords(query);
  return words.length
    ? options.filter((o) => matchesWords(words, o.label, o.detail, o.group, ...[].concat(o.keywords || [])))
    : options;
}

// Options under their headings: [{key, label, options}], the groups named
// in `order` first, in its order, then the others as they first come; the
// options without a group are one group with no heading, at the top.
export function groupOptions(options, order = []) {
  const groups = new Map();
  const add = (key) => {
    if (!groups.has(key)) groups.set(key, { key, label: key, options: [] });
    return groups.get(key);
  };
  if (options.some((o) => !o.group)) add("");
  for (const key of order) add(key);
  for (const option of options) add(option.group || "").options.push(option);
  return [...groups.values()].filter((g) => g.options.length);
}

// A log line's level filter (LogBox): "all", "warn" (warnings and errors)
// or "error". A line's `tone` is "", "warn" or "error".
export const atLevel = (entry, level) => level === "all" || (level === "warn" ? !!entry.tone : entry.tone === "error");

// How many lines each level shows: {all, warn, error}.
export function logCounts(entries) {
  let warn = 0, error = 0;
  for (const entry of entries) {
    if (entry.tone === "error") { error += 1; warn += 1; } else if (entry.tone) warn += 1;
  }
  return { all: entries.length, warn, error };
}

// The lines a level and a query show, in their order.
export function filterLog(entries, { level = "all", query = "" } = {}) {
  const words = queryWords(query);
  return entries.filter((entry) => atLevel(entry, level) && matchesWords(words, entry.text));
}
