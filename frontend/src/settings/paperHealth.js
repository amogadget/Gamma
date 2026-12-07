// Settings › Maintenance's papers (SettingsMaintenance.jsx), each a row of
// GET /api/metadata/status: what a paper lacks, the tiles' counts and the
// papers each tile shows (what it counts), and the table's order by
// column. Pure, so node tests it (tests/paperHealth.test.mjs).
import { isUnverifiedPaperMeta } from "../shared/lib/metaSource.js";
import { matchesWords, queryWords } from "./listFilter.js";

// Text a PDF yielded, at the threshold /api/pdf-text-status uses.
export const textOk = (p) => (p.text_chars ?? 0) >= 50;
// A record nothing tied to its document (an AI-extracted paper, an
// unconfirmed identifier): the red "!" of the metadata button.
export const unverified = (p) => !!p.has_meta && isUnverifiedPaperMeta(p.meta_source, p.meta_kind, p.meta_unverified);
// What a batch (re)fetch can fix: no record, or an unverified one.
export const fetchable = (p) => !p.has_meta || unverified(p);
// A text layer known to be missing (a scan), not one not looked at yet.
export const noText = (p) => p.text_chars !== null && !textOk(p);
// Index work, the per-row button's rule: a file the index does not cover,
// holds at an older extractor version, or has not visited yet.
export const needsIndex = (p) => !!(p.doc_id && p.has_file && (!p.indexed || p.index_stale || p.text_chars === null));
// When the record was looked up or edited, or a lookup found nothing.
export const fetchedAt = (p) => (p.has_meta ? p.meta_at : p.meta_error_at) || "";

// What each tile counts and, pressed, shows: every paper something can be
// done for (need attention), what a fetch can fix (to fetch), a text layer
// known to be missing (without text) and index work (to index), the
// batch row's own rules, so a tile and the button it leads to agree.
export const PAPER_FILTERS = {
  all: () => true,
  attention: (p) => fetchable(p) || noText(p) || needsIndex(p),
  meta: fetchable,
  text: noText,
  index: needsIndex,
};
export const PAPER_TILES = ["attention", "meta", "text", "index"];

// The tiles' counts, each of `total`.
export function paperCounts(papers) {
  const counts = { total: papers.length };
  for (const key of PAPER_TILES) counts[key] = papers.filter(PAPER_FILTERS[key]).length;
  return counts;
}

const rank = (test) => (a, b) => (test(a) ? 0 : 1) - (test(b) ? 0 : 1);
// Each column's ascending order: worst first where there is a worst.
const COLUMN_ORDER = {
  paper: (a, b) => String(a.title || "").localeCompare(String(b.title || ""), undefined, { numeric: true, sensitivity: "base" }),
  meta: rank(fetchable),
  fetched: (a, b) => fetchedAt(a).localeCompare(fetchedAt(b)),
  text: (a, b) => (a.text_chars ?? -1) - (b.text_chars ?? -1),
  index: rank(needsIndex),
};
export const PAPER_COLUMNS = Object.keys(COLUMN_ORDER);
// Where a column starts when its head is first clicked: the newest
// lookup first, everything else ascending.
export const SORT_START = { paper: "asc", meta: "asc", fetched: "desc", text: "asc", index: "asc" };
// Ties go by the page's last change, the newest first (ISO stamps compare
// as text).
const recency = (a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || ""));

// The papers a tile (`filter`), a query on the title and a column sort
// (`sort`, `dir` "asc" | "desc") show.
export function shownPapers(papers, { filter = "all", query = "", sort = "meta", dir = SORT_START[sort] } = {}) {
  const words = queryWords(query);
  const keep = PAPER_FILTERS[filter] || PAPER_FILTERS.all;
  const order = COLUMN_ORDER[sort] || COLUMN_ORDER.meta;
  const sign = dir === "desc" ? -1 : 1;
  return papers.filter((p) => keep(p) && matchesWords(words, p.title)).sort((a, b) => sign * order(a, b) || recency(a, b));
}
