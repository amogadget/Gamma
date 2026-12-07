// Settings → Workspaces' one list (settings/workspaceList.js): the chips'
// counts, and the rows a kind, a query and a sort show, the open one first.
import test from "node:test";
import assert from "node:assert/strict";
import { kindCounts, listedWorkspaces } from "../src/settings/workspaceList.js";

const items = [
  { id: "a", name: "Zeta notes", kind: "personal", bytes: 10 },
  { id: "b", name: "Lab", kind: "shared", bytes: 900, keywords: ["can edit"] },
  { id: "c", name: "alpha", kind: "personal", bytes: 50, current: true },
  { id: "d", name: "Zotero papers", kind: "synced", bytes: 400, keywords: ["Zotero", "My Library"] },
  { id: "e", name: "Lab 2", kind: "shared", bytes: 900 },
];
const ids = (list) => list.map((item) => item.id).join(" ");

test("the chips count each kind and every one", () => {
  assert.deepEqual(kindCounts(items), { all: 5, personal: 2, shared: 2, synced: 1 });
  assert.deepEqual(kindCounts([]), { all: 0, personal: 0, shared: 0, synced: 0 });
});

test("the open workspace comes first, then by name, case and numbers read as people read them", () => {
  assert.equal(ids(listedWorkspaces(items)), "c b e a d");
  assert.equal(ids(listedWorkspaces(items, { sort: "size" })), "c b e d a", "the largest first, ties by name");
});

test("a kind shows its own, the open one first only where it belongs", () => {
  assert.equal(ids(listedWorkspaces(items, { kind: "shared" })), "b e");
  assert.equal(ids(listedWorkspaces(items, { kind: "personal" })), "c a");
  assert.equal(ids(listedWorkspaces(items, { kind: "synced" })), "d");
});

test("a query matches the name or the keywords, every word of it", () => {
  assert.equal(ids(listedWorkspaces(items, { query: "lab" })), "b e");
  assert.equal(ids(listedWorkspaces(items, { query: "my library" })), "d", "a Zotero link by its library");
  assert.equal(ids(listedWorkspaces(items, { query: "lab edit" })), "b");
  assert.equal(ids(listedWorkspaces(items, { query: "lab", kind: "personal" })), "");
});
