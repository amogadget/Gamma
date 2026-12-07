// Help's search (src/help/search.js, docs/dev/help.md "Search"): topics by
// title, keywords, summary and steps in either language, the tips' one
// sentence, the shortcuts by name or key, Settings' entries, the empty
// query. What Help's home calls new is tests/whatsNew.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { plainText, searchHelp, searchTopics, tipsOf } from "../src/help/search.js";
import { TOPICS } from "../src/help/topics.js";
import { TOURS } from "../src/guide/tours/index.js";
import { SETTINGS_SEARCH, searchSettings } from "../src/settings/settingsSearch.js";

const TOPICS_FIXTURE = [
  { id: "synced", title: "Synced folders", summary: "A library folder and a folder on your disk.", keywords: "vault, Obsidian",
    parts: [{ clip: "x", title: "Keep a folder in step", steps: [{ text: "Right-click a folder, then **Sync with this computer…**" }] }] },
  { id: "zotero", title: "Zotero", summary: "Link a library; highlights travel both ways.", parts: [] },
  { id: "agent", title: "Library agent", summary: "The chat files pages.",
    parts: [{ clip: "y", title: "Approve", steps: [{ text: "Press {key:Enter} to allow it" }] }] },
];
const ids = (list) => list.map((x) => x.id);

test("topics: the title first, then the keywords, the summary, the steps; each tier in Help's order", () => {
  assert.deepEqual(ids(searchTopics("library", TOPICS_FIXTURE)), ["agent", "synced", "zotero"]);
  assert.deepEqual(ids(searchTopics("obsidian", TOPICS_FIXTURE)), ["synced"], "a keyword");
  assert.deepEqual(ids(searchTopics("sync computer", TOPICS_FIXTURE)), ["synced"], "a step's words, without its markup");
  assert.deepEqual(ids(searchTopics("enter allow", TOPICS_FIXTURE)), ["agent"], "a {key:…} reads as its name");
  assert.deepEqual(ids(searchTopics("folder zotero", TOPICS_FIXTURE)), [], "every word, in one topic");
  assert.deepEqual(ids(searchTopics("ZOTÉRO", TOPICS_FIXTURE)), ["zotero"], "case and accents folded");
});

test("topics: the interface's language and English both find a topic", () => {
  const zh = { "Synced folders": "同步文件夹", "vault, Obsidian": "仓库, Obsidian", Zotero: "Zotero 关联" };
  const t = (s) => zh[s] || s;
  assert.deepEqual(ids(searchTopics("同步", TOPICS_FIXTURE, t)), ["synced"]);
  assert.deepEqual(ids(searchTopics("仓库", TOPICS_FIXTURE, t)), ["synced"], "translated keywords");
  assert.deepEqual(ids(searchTopics("synced", TOPICS_FIXTURE, t)), ["synced"], "and the English beside it");
});

test("the real topics: a word people use finds the topic about it", () => {
  const first = (q) => searchTopics(q, TOPICS, (s) => s)[0]?.id;
  assert.equal(first("synced folders"), "synced-folders");
  assert.equal(first("zotero"), "zotero");
  assert.equal(first("keyboard"), "keyboard");
  assert.ok(searchTopics("label", TOPICS, (s) => s).some((x) => x.id === "folders-labels"), "folders and labels by 'label'");
  assert.equal(first("folder"), "folders-labels", "a title that starts with the word comes before one that has it later");
});

test("tips: the hints that name a topic, found by their one sentence", () => {
  const tours = {
    a: { id: "a", hint: true, topic: "synced", steps: [{ anchor: "files.grip", title: "Your folders and synced folders in one tree; {key:quickOpen} finds a file." }] },
    b: { id: "b", hint: true, steps: [{ anchor: "x", title: "No topic, so no tip in Help." }] },
    c: { id: "c", steps: [{ anchor: "y", title: "A tour, not a tip: folder." }] },
  };
  const tips = tipsOf(tours);
  assert.deepEqual(tips.map((tip) => [tip.id, tip.topic, tip.anchor]), [["a", "synced", "files.grip"]]);
  assert.deepEqual(ids(searchHelp("folder tree", { tips }).tips), ["a"]);
  assert.deepEqual(searchHelp("tour", { tips }).tips, []);
  // every real tip names a topic there is
  for (const tip of tipsOf(TOURS)) assert.ok(TOPICS.some((topic) => topic.id === tip.topic), `${tip.id}: topic ${tip.topic}`);
});

test("shortcuts: by name, by group or by the keys typed, name matches first", () => {
  const shortcuts = [
    { id: "app.search", label: "Search", group: "Navigation", keys: ["Mod-f"] },
    { id: "app.help", label: "Help", group: "Navigation", keys: ["F1", "Mod-Shift-/"] },
    { id: "app.searchAll", label: "Search everything", group: "Navigation", keys: ["Mod-Shift-f"] },
    { id: "pdf.helper", label: "Find in the PDF", group: "PDF", keys: ["Mod-Alt-f"], note: "search help" },
  ];
  assert.deepEqual(ids(searchHelp("help", { shortcuts }).shortcuts), ["app.help"]);
  assert.deepEqual(ids(searchHelp("f1", { shortcuts }).shortcuts), ["app.help"], "a key's name");
  assert.deepEqual(ids(searchHelp("ctrl shift", { shortcuts }).shortcuts), ["app.help", "app.searchAll"], "Mod reads as Ctrl");
  assert.deepEqual(ids(searchHelp("navigation search", { shortcuts }).shortcuts), ["app.search", "app.searchAll"]);
});

test("settings: what Settings' own search finds on the panes this account may open", () => {
  const panes = ["appearance", "keyboard", "diagnostics"];
  const found = searchHelp("theme", { settings: (q) => searchSettings(q, panes) }).settings;
  assert.ok(found.length && found.every((entry) => panes.includes(entry.pane)), "only the panes given");
  assert.equal(found[0].label, SETTINGS_SEARCH.find((entry) => entry.label === "Theme").label);
  assert.deepEqual(searchHelp("public server url", { settings: (q) => searchSettings(q, panes) }).settings, [], "an admin's pane left out");
});

test("the empty query finds nothing; every list is cut at its limit; total counts what is shown", () => {
  for (const q of ["", "   "]) {
    assert.deepEqual(searchHelp(q, { topics: TOPICS, tips: tipsOf(TOURS) }), { topics: [], tips: [], shortcuts: [], settings: [], total: 0 });
  }
  const many = Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, title: `Topic ${i}`, summary: "same", parts: [] }));
  const found = searchHelp("topic", { topics: many, limits: { topics: 5, tips: 1, shortcuts: 1, settings: 1 } });
  assert.equal(found.topics.length, 5);
  assert.equal(found.total, 5);
  assert.equal(searchHelp("nothing-like-this", { topics: TOPICS }).total, 0);
});

test("plainText drops the copy's markup", () => {
  assert.equal(plainText("Press **Add**, then `Ctrl` and *this*"), "Press Add, then Ctrl and this");
  assert.equal(plainText("{key:Tab} accepts").trim(), "Tab  accepts");
});
