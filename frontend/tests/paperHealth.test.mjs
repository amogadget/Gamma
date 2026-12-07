// Settings › Maintenance's papers (settings/paperHealth.js): the tiles'
// counts, the papers each tile shows, the title search and the column sort.
import test from "node:test";
import assert from "node:assert/strict";
import { paperCounts, shownPapers } from "../src/settings/paperHealth.js";

const paper = (id, fields) => ({ id, title: id, doc_id: `doc-${id}`, has_file: true, has_meta: true, meta_source: "doi",
  meta_unverified: false, text_chars: 4000, indexed: true, index_stale: false, updated_at: "2026-01-01T00:00:00Z", ...fields });
const papers = [
  paper("Verified", { meta_at: "2026-02-01T00:00:00Z" }),
  paper("No record", { has_meta: false, meta_source: null, meta_error_at: "2026-03-01T00:00:00Z" }),
  paper("AI guess", { meta_source: "ai", meta_unverified: true, meta_at: "2025-12-01T00:00:00Z" }),
  paper("Scan", { text_chars: 3, indexed: true }),
  paper("Unvisited", { text_chars: null, indexed: false }),
  paper("Note page", { doc_id: null, has_file: false, text_chars: null, indexed: false, updated_at: "2026-05-01T00:00:00Z" }),
];
const titles = (list) => list.map((p) => p.title).join(" | ");

test("the tiles count what something can be done for, each of the whole", () => {
  assert.deepEqual(paperCounts(papers), { total: 6, attention: 4, meta: 2, text: 1, index: 1 });
  assert.deepEqual(paperCounts([]), { total: 0, attention: 0, meta: 0, text: 0, index: 0 });
});

test("a pressed tile shows the papers it counts, no more", () => {
  const shown = (filter) => titles(shownPapers(papers, { filter, sort: "paper" }));
  assert.equal(shown("meta"), "AI guess | No record");
  assert.equal(shown("text"), "Scan", "a text layer not looked at yet is index work, not a missing one");
  assert.equal(shown("index"), "Unvisited", "a note page without a file has nothing to index");
  assert.equal(shown("attention"), "AI guess | No record | Scan | Unvisited", "a note page without a file has nothing to fix");
  for (const filter of ["attention", "meta", "text", "index"]) {
    assert.equal(shownPapers(papers, { filter }).length, paperCounts(papers)[filter], `${filter}: the tile's count is what it shows`);
  }
  assert.equal(shownPapers(papers, { filter: "all" }).length, 6);
});

test("the search narrows by title, every word", () => {
  assert.equal(titles(shownPapers(papers, { query: "no", sort: "paper" })), "No record | Note page");
  assert.equal(titles(shownPapers(papers, { query: "no rec" })), "No record");
});

test("each column sorts worst first, and its head turns it round", () => {
  assert.equal(titles(shownPapers(papers, { sort: "meta" })).split(" | ").slice(0, 2).join(" | "), "No record | AI guess",
    "what a fetch fixes first");
  assert.equal(titles(shownPapers(papers, { sort: "fetched" })).split(" | ").slice(0, 3).join(" | "), "No record | Verified | AI guess",
    "the newest lookup first");
  assert.equal(titles(shownPapers(papers, { sort: "text" })).split(" | ").slice(0, 3).join(" | "), "Note page | Unvisited | Scan",
    "not looked at, then no text");
  assert.equal(titles(shownPapers(papers, { sort: "index" })).split(" | ")[0], "Unvisited");
  assert.equal(titles(shownPapers(papers, { sort: "paper", dir: "desc" })).split(" | ")[0], "Verified");
});
