// Reading: one page locked for this account alone, the third choice of the
// page header's mode menu (editor/ReviewMode.jsx) beside the account's
// Editing and Reviewing. Nothing this account does changes a page it set
// to Reading: App's `readOnly` locks the page's tools while it is open
// (`useReading` of the open page), a tab group's view of it shows it as a
// viewer's (workspace/PagePane.jsx), a chat row's Accept, Undo and Redo of a
// change on it are disabled (chat/AgentChanges.jsx, Settings' connection
// changes), an agent's live preview is not drawn on it, the library does
// not rename it and the Move to page picker leaves it out; the server
// refuses the account's agents there and, as a backstop, the account's own
// writes to it (423 page_reading, gamma/page_reading.py). Its suggestions
// are drawn, not decided. Collaborators are not affected.
//
// The store holds the pages of the open workspace the account set to
// Reading. It is read whole (GET /api/reading) as a workspace is applied,
// on each hello of the page's socket and as the window regains focus. A
// page is known on its own from its tree's answer (GET
// /api/blocks/<id>/subtree `reading`), in the batch that loads the page, so
// the page is never editable for a render; from the server's nudge to the
// account's tabs (the window event gamma:reading {ws, pageId, on},
// collaboration/usePageCollab.js); and from a refusal (gamma:page-reading
// {pageId}, shared/lib/utils.js), which catches a tab that had not heard
// yet. A switch (`setReading`) shows at once, is written through PUT
// /api/pages/<id>/reading and is put back when the write fails. The review
// store's mode guards its reads so (chat/noteReview.js), here per page: a
// page switched or heard of since a read was sent (the whole set's, or its
// tree's) keeps what this tab knows over the read's answer, and while a
// write of it is on its way nothing
// heard of it counts (the write's answer decides), so no read that crossed
// a switch undoes it.
import { useEffect, useSyncExternalStore } from "react";

let pages = new Set(); // the ids of the pages set to Reading
const listeners = new Set();
// The requests: `(path, init)` → the answer, throwing the API's error. The
// app hands its own (app/App.jsx, apiJson), as a test does.
let request = () => Promise.reject(new Error("Reading is not connected"));
// The workspace the store follows: the last one read whole. A nudge about
// another one is not this tab's.
let workspace = "";
// Each switch sent and each fact heard takes the next stamp; a page keeps
// its newest (`touched`), and how many of its writes are on their way
// (`writing`), with its newest write's stamp (`wrote`). `readSeq`: the
// newest whole read sent, whose answer alone is taken.
let stamp = 0;
const touched = new Map();
const writing = new Map();
const wrote = new Map();
let readSeq = 0;

function put(next) {
  if (next === pages) return;
  pages = next;
  for (const listener of listeners) listener();
}
// `pages` with the page set to Reading (`on`) or not: the same set when it
// already is.
function withPage(pageId, on) {
  if (pages.has(pageId) === on) return pages;
  const next = new Set(pages);
  if (on) next.add(pageId); else next.delete(pageId);
  return next;
}

export const pageReading = {
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: () => pages,
  // How the store reaches the server: `fn(path, init)` (app/App.jsx; tests).
  setRequest(fn) { request = fn; },
  // Whether the account set the page to Reading, as last known.
  reading: (pageId) => !!pageId && pages.has(pageId),
  // The workspace's Reading pages, read again (GET /api/reading → {pages});
  // `ws`, the workspace now followed (the last one, by default). The server
  // away leaves them as last known.
  async loadReading(ws = workspace) {
    if (!ws) return;
    workspace = ws;
    const seq = ++readSeq;
    const sent = stamp;
    let answer;
    try {
      answer = await request("/reading");
    } catch {
      return;
    }
    if (seq !== readSeq || ws !== workspace) return;
    const held = (id) => writing.has(id) || (touched.get(id) || 0) > sent;
    const next = new Set((Array.isArray(answer?.pages) ? answer.pages : []).filter((id) => typeof id === "string" && id && !held(id)));
    for (const id of pages) if (held(id)) next.add(id);
    put(next.size === pages.size && [...next].every((id) => pages.has(id)) ? pages : next);
  },
  // The stamp a read of one page takes as it is sent (its tree's), handed
  // back with its answer to knowReading.
  mark: () => stamp,
  // What the server said of one page (`on`: set to Reading): its tree's
  // answer, its nudge, a refusal. Not while a switch of it is on its way;
  // nor, for a read sent at `since` (mark()), when the page was switched,
  // a switch of it answered or it was heard of after the read was sent.
  knowReading(pageId, on, since = null) {
    if (!pageId || typeof on !== "boolean" || writing.has(pageId)) return;
    if (since !== null && (touched.get(pageId) || 0) > since) return;
    touched.set(pageId, ++stamp);
    put(withPage(pageId, on));
  },
  // Set the page to Reading (`on`) or lift it: shown at once, written to
  // the account (PUT /api/pages/<id>/reading {on}), and put back as it was
  // when the write fails, whose error it throws, unless a newer switch of
  // the page was sent meanwhile. Its answer takes a stamp too: a read sent
  // before it may have been served before the write landed.
  async setReading(pageId, on) {
    if (!pageId) return;
    const was = pages.has(pageId);
    const mine = ++stamp;
    touched.set(pageId, mine);
    wrote.set(pageId, mine);
    writing.set(pageId, (writing.get(pageId) || 0) + 1);
    put(withPage(pageId, !!on));
    try {
      await request(`/pages/${encodeURIComponent(pageId)}/reading`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: !!on }),
      });
    } catch (err) {
      if (wrote.get(pageId) === mine) put(withPage(pageId, was));
      throw err;
    } finally {
      touched.set(pageId, ++stamp);
      const left = (writing.get(pageId) || 1) - 1;
      if (left) writing.set(pageId, left); else writing.delete(pageId);
    }
  },
  // Hear the server's word on `target` (the window): a page's nudge
  // (gamma:reading), a refusal (gamma:page-reading), and the whole set read
  // again as it regains focus. Returns what to call to stop.
  listen(target) {
    if (typeof target?.addEventListener !== "function") return () => {};
    const onNudge = (e) => {
      const { ws, pageId, on } = e.detail || {};
      if (!ws || ws === workspace) pageReading.knowReading(pageId, on);
    };
    const onRefused = (e) => pageReading.knowReading(e.detail?.pageId, true);
    const onFocus = () => { pageReading.loadReading(); };
    target.addEventListener("gamma:reading", onNudge);
    target.addEventListener("gamma:page-reading", onRefused);
    target.addEventListener("focus", onFocus);
    return () => {
      target.removeEventListener("gamma:reading", onNudge);
      target.removeEventListener("gamma:page-reading", onRefused);
      target.removeEventListener("focus", onFocus);
    };
  },
};

// App's: while `on` (an account's tab, never a share view's), the store
// follows workspace `ws`, read whole as it is applied and again on each
// hello of the page's socket (`me`, usePageCollab's, a new object each
// time it connects), and hears the window.
export function useReadingStore({ ws, on, me }) {
  useEffect(() => (on ? pageReading.listen(window) : undefined), [on]);
  useEffect(() => { if (on && ws) pageReading.loadReading(ws); }, [on, ws]);
  useEffect(() => { if (on && me?.connected) pageReading.loadReading(); }, [on, me]);
}

// Whether the account set the page to Reading. Each reads the store as it
// stands on the server's renderer too (a test draws a component so).
export const useReading = (pageId) => {
  const now = () => pageReading.reading(pageId);
  return useSyncExternalStore(pageReading.subscribe, now, now);
};
// Every page set to Reading (a set stable until one is set or lifted).
export const useReadingPages = () => useSyncExternalStore(pageReading.subscribe, pageReading.getSnapshot, pageReading.getSnapshot);
