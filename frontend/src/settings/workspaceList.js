// Settings → Workspaces' one list (WorkspaceList.jsx): how many workspaces
// of each kind there are, and the rows a kind, a query and a sort show, the
// workspace open in the tab first. An item is {id, name, kind ("personal",
// "shared" or "synced": a clone or a Zotero link), bytes, current,
// keywords}. Pure, so node tests it (tests/workspaceList.test.mjs).
import { matchesWords, queryWords } from "./listFilter.js";

export const WORKSPACE_KINDS = ["personal", "shared", "synced"];

// {all, personal, shared, synced}: the chips' counts.
export function kindCounts(items) {
  const counts = { all: items.length, personal: 0, shared: 0, synced: 0 };
  for (const item of items) if (item.kind in counts) counts[item.kind] += 1;
  return counts;
}

const byName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""), undefined, { numeric: true, sensitivity: "base" })
  || String(a.id).localeCompare(String(b.id));
// Name: A to Z; Size: the largest first, ties by name.
export const WORKSPACE_SORTS = { name: byName, size: (a, b) => (b.bytes || 0) - (a.bytes || 0) || byName(a, b) };

// The items of `kind` ("all" for every one) whose name or keywords hold
// every word of `query`, in `sort` order, the open one first.
export function listedWorkspaces(items, { kind = "all", query = "", sort = "name" } = {}) {
  const words = queryWords(query);
  const order = WORKSPACE_SORTS[sort] || WORKSPACE_SORTS.name;
  return items
    .filter((item) => (kind === "all" || item.kind === kind) && matchesWords(words, item.name, ...[].concat(item.keywords || [])))
    .sort((a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0) || order(a, b));
}
