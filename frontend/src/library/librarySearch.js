import { DASH_CLASS, buildSearchRegex, normalizeQuery } from "../shared/lib/textnorm.js";
import { filingChips, pagePathLabel, topPageOf } from "./libraryUtils.js";

// Damerau-Levenshtein distance (adjacent transpositions count as one edit),
// capped: returns max+1 as soon as the budget is provably blown. Both inputs
// are short (a query term vs. one title word). Rows are module-level scratch
// reused across calls — this runs for every word of every non-matching title
// on each keystroke, so per-call allocations would dominate.
const EDIT_SCRATCH = [new Array(48), new Array(48), new Array(48)];
function editDistanceWithin(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const n = b.length + 1;
  if (EDIT_SCRATCH[0].length < n) for (let k = 0; k < 3; k++) EDIT_SCRATCH[k] = new Array(n);
  let [prev2, prev, cur] = EDIT_SCRATCH;
  for (let j = 0; j < n; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j < n; j++) {
      let v = Math.min(
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
        prev[j] + 1,
        cur[j - 1] + 1,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    const t = prev2; prev2 = prev; prev = cur; cur = t;
  }
  return prev[n - 1];
}

// One title against one prepared query → relevance score (0 = no hit).
// Quick-open-style tiered heuristic: every term must hit somewhere — as an
// exact (separator-tolerant) substring, or failing that as a typo against a
// title word (Meilisearch's budgets: 1 edit from 5 chars, 2 from 9; shorter
// terms stay exact so "ion" can't blur into "in"). The exact phrase (terms
// adjacent, in order) dominates, word-boundary hits beat mid-word ones,
// typo hits score below both, and dense, early matches in short titles win
// ties. Titles are scanned per query, with scores cached by page id.
// Plain alphabetic terms use indexOf; words are tokenized only for typo matching.
function scoreTitle(title, phraseRe, terms, caseSensitive) {
  if (!title) return 0;
  const hay = caseSensitive ? title : title.toLowerCase();
  let score = 0, matched = 0, first = Infinity;
  let words = null; // lazily tokenized, only when some term needs the typo pass
  for (const { re, text, plain } of terms) {
    let idx = -1, len = 0;
    if (plain) {
      idx = hay.indexOf(text);
      len = text.length;
    } else {
      re.lastIndex = 0;
      const m = re.exec(title);
      if (m) { idx = m.index; len = m[0].length; }
    }
    if (idx >= 0) {
      first = Math.min(first, idx);
      matched += len;
      score += idx === 0 || /[^\p{L}\p{N}]/u.test(title[idx - 1]) ? 12 : 4;
      continue;
    }
    const budget = text.length >= 9 ? 2 : text.length >= 5 ? 1 : 0;
    if (!budget) return 0;
    if (!words) words = [...hay.matchAll(/[\p{L}\p{N}]+/gu)];
    let best = null;
    const t0 = text[0];
    for (const w of words) {
      // Meilisearch's other typo rule: a first-letter typo counts double.
      // Besides matching real typo patterns, this one-char comparison skips
      // the DP for most words, which is what keeps big libraries fast.
      const eff = w[0][0] === t0 ? budget : budget - 1;
      if (eff < 1) continue;
      const d = editDistanceWithin(text, w[0], eff);
      if (d <= eff && (!best || d < best.d)) best = { d, w };
      if (best?.d === 1) break; // d=0 is impossible (the substring pass would have hit)
    }
    if (!best) return 0;
    first = Math.min(first, best.w.index);
    matched += Math.max(1, best.w[0].length - best.d);
    score += best.d === 1 ? 8 : 5;
  }
  phraseRe.lastIndex = 0;
  const pm = phraseRe.exec(title);
  if (pm) score += pm.index === 0 ? 90 : 60;
  score += 20 * (matched / title.length); // coverage: tight titles beat incidental mentions
  return score - Math.min(10, first / 10); // earlier first hit nudges up
}

// A query → the phrase regex plus per-term matchers scoreTitle takes, or null
// for an empty/unusable query.
function prepareQuery(query, { caseSensitive = false, wholeWord = false } = {}) {
  const phrase = buildSearchRegex(query, { caseSensitive, wholeWord });
  if (!query.trim() || !phrase) return null;
  const dashRe = new RegExp(`[${DASH_CLASS}]`);
  const terms = normalizeQuery(query).split(/\s+/).filter(Boolean).map((t) => ({
    re: buildSearchRegex(t, { caseSensitive, wholeWord }),
    text: caseSensitive ? t : t.toLowerCase(),
    plain: !wholeWord && !dashRe.test(t) && !/\d\d/.test(t),
  })).filter((t) => t.re);
  return { phrase, terms };
}

// The workspace search's title ranking, under its case and whole-word options.
export function createTitleScorer(query, { caseSensitive = false, wholeWord = false } = {}) {
  const prepared = prepareQuery(query, { caseSensitive, wholeWord });
  if (!prepared) return null;
  const cache = new Map();
  return (page) => {
    if (!cache.has(page.id)) {
      const title = page.content || "";
      cache.set(page.id, scoreTitle(title, prepared.phrase, prepared.terms, caseSensitive));
    }
    return cache.get(page.id);
  };
}

// The library's own lookups — the home listing's search box, Ctrl+P and the
// chat's page pickers — match a title OR its folder/label chips ("cs229" surfaces that label's
// papers; "cs229 attention" needs both). Same typo-tolerant scoring as
// createTitleScorer, with diacritics folded on both sides. Title hits outrank
// chip-only hits. Returns (title, chips) → score (0 = no hit), or null for an
// empty query.
const TITLE_TIER = 1000;
const foldMarks = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export function createLibraryMatcher(query) {
  const prepared = prepareQuery(foldMarks(query));
  if (!prepared) return null;
  const { phrase, terms } = prepared;
  return (title, chips = []) => {
    const t = foldMarks(title);
    const own = scoreTitle(t, phrase, terms, false);
    if (own > 0) return TITLE_TIER + own;
    return chips.length ? scoreTitle([t, ...chips.map(foldMarks)].join(" "), phrase, terms, false) : 0;
  };
}

// Where the account is in the library, which every page picker weighs:
// `near` is {recentViews, openTabs}, App's recents queue ([{id, at}],
// newest first) and its tab strip ([{id}]).
//
// With no query, and among ties, a page stands by `nearRank`: recently
// viewed first, newest first, then the open tabs, then the rest.
export function nearRank({ recentViews = [], openTabs = [] } = {}) {
  const recent = new Map(recentViews.map((r, i) => [r.id, i]));
  const tabs = new Set(openTabs.map((tab) => tab.id));
  return (id) => recent.get(id) ?? (tabs.has(id) ? recentViews.length : recentViews.length + 1);
}
// Under a query, `nearBonus` adds to a hit's score: an open tab two thirds
// of an exact phrase's bonus (scoreTitle's 60), a page viewed lately up to
// a third, less the longer ago. So among close matches the paper on screen
// or beside it comes first, while a title holding the query as a phrase
// still beats a tab that only holds its words; it never lifts a folder or
// label hit over a title hit (TITLE_TIER).
const TAB_BONUS = 40;
const RECENT_BONUS = 20;
export function nearBonus({ recentViews = [], openTabs = [] } = {}) {
  const recent = new Map(recentViews.map((r, i) => [r.id, i]));
  const tabs = new Set(openTabs.map((tab) => tab.id));
  return (id) => (tabs.has(id) ? TAB_BONUS
    : recent.has(id) ? RECENT_BONUS * (1 - recent.get(id) / recentViews.length) : 0);
}

// The pages a picker offers for a query, best first: Ctrl+P, the chat's @
// picker and its "+" page picker, the link dialog's page list. `pages` are
// the library's page blocks, `tree` its folder and label trees
// (libraryUtils.libraryTree), `recentViews` and `openTabs` where the
// account is (nearRank, nearBonus).
// A query ranks through createLibraryMatcher on the title, and as weaker
// hits the page's folder/label chips and, for a sub-page, the path of pages
// it is in (libraryUtils.pagePathLabel, from the pages' `_parentPage`), with
// nearBonus added. A sub-page's folder chips are its top's
// (libraryUtils.topPageOf, the server's blocks_store.filed_folders): folders
// it carries itself count for nothing.
// Ties, and the whole list with no query, go by nearRank, then the rest by
// last edit; `first` (page ids) goes before them all, in its own order: a
// page picker's suggestions (PagePicker.jsx).
// `exclude` (a Set of ids) are pages it does not list, which still name the
// pages inside them in a row's path (a move picker leaves out the open page).
// Rows are {page, section, time, path}: `section` is "pages" under a
// query, else "first" / "recent" / "tabs" / "rest"; `time` is when a
// recent page was viewed, else its last edit; `path` is the sub-page's
// path ("" for a library page).
export function rankLibraryPages(pages, tree, query, { recentViews = [], openTabs = [], first = [], exclude = null, limit = 40 } = {}) {
  const viewedAt = new Map(recentViews.map((r) => [r.id, r.at]));
  const firstRank = new Map(first.map((id, i) => [id, i - first.length]));
  const near = nearRank({ recentViews, openTabs });
  const bonus = nearBonus({ recentViews, openTabs });
  const tabRank = recentViews.length;
  const match = createLibraryMatcher(query);
  const byId = new Map(pages.map((page) => [page.id, page]));
  const chipNames = (page, path) => {
    const { folders } = filingChips(tree, topPageOf(byId, page.id)?.properties);
    const { labels } = filingChips(tree, page.properties);
    return [...folders, ...labels].map((c) => c.name).concat(path || []);
  };
  return pages
    .filter((page) => !exclude?.has(page.id))
    .map((page) => {
      const path = pagePathLabel(byId, page.id);
      const hit = match ? match(page.content, chipNames(page, path)) : 1;
      return {
        page, path,
        score: match && hit > 0 ? hit + bonus(page.id) : hit,
        rank: firstRank.get(page.id) ?? near(page.id),
      };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => (b.score - a.score) || (a.rank - b.rank)
      || (b.page.updated_at || "").localeCompare(a.page.updated_at || ""))
    .slice(0, limit)
    .map(({ page, path, rank }) => ({
      page, path,
      section: match ? "pages" : rank < 0 ? "first" : rank < tabRank ? "recent" : rank === tabRank ? "tabs" : "rest",
      time: viewedAt.get(page.id) || page.updated_at,
    }));
}
