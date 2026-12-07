// usePageCollab: the page's live session (collabSession.js — the state
// machine: op batches out, remote ops and presence in, same-block
// reconciliation, catch-up, the op log polled where the socket can't
// connect) wired to the app. ONE hook per open page. This file owns only
// what needs the browser or React: the fetch wrapper, the socket URL (share
// token / workspace), the tab's visibility (a hidden tab polls nothing), the
// keepalive sends as the tab closes or is hidden and their claim on the
// page's keepalive room, and `peers` / `me` as React state.
import { useEffect, useRef, useState } from "react";
import { keepaliveFetch, keepaliveShare, registerKeepaliveClaim } from "../shared/lib/keepalive.js";
import { API, apiJson, getLinkName, makeId, withShare, withWorkspace } from "../shared/lib/utils";
import { createCollabSession } from "./collabSession";

export const CLIENT_ID = makeId().slice(0, 10); // one per tab

function socketUrl(pageId) {
  // A share view carries its token (the share names the workspace); a
  // member's socket carries ?ws= — the handshake has no headers to inject.
  const base = `${API}/ws/page/${encodeURIComponent(pageId)}?client=${CLIENT_ID}`;
  let path = withShare(base) === base ? withWorkspace(base) : withShare(base);
  // A visitor without an account joins under its display name (presence).
  if (path !== base && getLinkName()) path += `&name=${encodeURIComponent(getLinkName())}`;
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}${path}`;
}

// opts (read through a ref, so callers may pass fresh closures):
//   pageId        — the open page (root block id); "" / null → idle
//   enabled       — false on the home library
//   canWrite      — false in a read-only share view (presence only)
//   onRemoteOps(ops, pageId, pos) — apply a batch from another client to the
//                 tree (pos: the shared id → position map blockOps needs)
//   onReload(pageId)          — refetch the tree (a change ops can't express)
//   onStatus(text)            — the status line
//   onSaveNotice(text, kind)  — the lasting save notice (collabSession.js)
//   onGone(pageId, gone)      — the page went to Recently deleted, or is back (null)
//   onInkLive(msg)            — a peer's handwriting stroke in progress (ink/inkLive.js)
//   onBuild(build)            — the server's build, from the socket's hello (or a poll's answer)
//   onComments(msg)           — a comment was written on the page, or the socket
//                               (re)joined or the poll came round (null): refetch
//                               its threads
//   onVault()                 — a synced vault's round touched the page, or the socket
//                               (re)joined or the poll came round: refetch its
//                               standing (vault/useVault.js)
//   onComputer()              — a computer that keeps the account's vaults came or
//                               went (the account's nudge, on any page), or the
//                               socket (re)joined or the poll came round: refetch
//                               the page's computers (vault/usePageComputer.js)
//   onOcr(msg)                — a stored PDF's recognized text changed ({t: "ocr",
//                               doc_id, stamp}: the workspace file's nudge, on any
//                               page), or the socket joined again after it dropped
//                               or the poll came round (null): refetch that file's
//                               recognition, or the one on screen (pdf/ocrState.js)
//   onChanges(pageId, changes) — the journal's rows a batch on the page made or
//                               changed, from its ack or its fan-out, before its ops
//                               land (chat/noteReview.js merge)
// A `{t: "inbox"}` nudge (the account's inbox has news) becomes the window
// event gamma:inbox, an `{t: "ai_changes"}` one (a suggestion on a page was
// made, dropped, accepted, rejected, undone or redone) gamma:ai-changes, as
// does every hello for the socket's page (one the socket missed while it
// was away) and a poll's round, a `{t: "reading"}` one (the account set a
// page to Reading, or lifted it) gamma:reading {ws, pageId, on}, and a
// `{t: "review_mode"}` one (the account's Editing / Reviewing changed, or
// the socket joined again after it dropped) gamma:review-mode, whatever
// page it arrived on.
// Returns the session's commit/flush/hasPending/sendCursor/sendInkLive/overlay/
// reloadFailed/tooLong/gone/textPending, `peers`, `me`, and `reconnect` (reopen the
// socket — after a display-name change, since the name travels in the
// handshake). While edits are unsaved, leaving the tab asks first
// (beforeunload); a tab going to the background sends the next batch with
// keepalive (a phone may kill it without a pagehide), and the browser coming
// back online or the window regaining focus retries a failed save at once
// (and reads the log of a page followed without a socket); coming back
// online also tries the socket at once.
export function usePageCollab(opts) {
  const o = useRef(opts);
  o.current = opts;
  const { pageId, enabled } = opts;
  const [peers, setPeers] = useState([]);       // other clients on the page
  const [me, setMe] = useState({ client: CLIENT_ID, connected: false, via: null });

  const ref = useRef(null);
  if (!ref.current) {
    ref.current = createCollabSession({
      clientId: CLIENT_ID,
      api: (path, init, opts) => apiJson(`${API}${path}`, init, opts),
      openSocket: (id) => new WebSocket(socketUrl(id)),
      // The queued edits have no other copy: they come first in the page's
      // keepalive room (shared/lib/keepalive.js, docs/dev/collab.md "Keepalive").
      keepalivePost: (path, body) => {
        keepaliveFetch(withShare(`${API}${path}`), {
          method: "POST", headers: { "Content-Type": "application/json" },
          body, credentials: "include",
        }, { priority: "critical" }).catch(() => {});
      },
      opts: () => o.current,
      // Where the socket can't connect (a proxy that drops the upgrade),
      // the op log is read every 2 s while the tab shows (docs/dev/collab.md
      // "The client").
      fallback: true,
      hidden: () => document.visibilityState === "hidden",
      onPeers: setPeers,
      onMe: setMe,
      // a clone's sync pill (MirrorPopover) marks local edits as not pushed yet
      onQueued: () => window.dispatchEvent(new CustomEvent("gamma:local-edit")),
      onInbox: () => window.dispatchEvent(new CustomEvent("gamma:inbox")),
      // the page's suggestions are read again, when something on screen
      // draws it (chat/noteReview.js watch)
      onAiChanges: (pageId) => window.dispatchEvent(new CustomEvent("gamma:ai-changes", { detail: { pageId } })),
      // a page's Reading for this account, set or lifted in another tab or on another device
      onReading: ({ ws, page_id, on }) => window.dispatchEvent(new CustomEvent("gamma:reading",
        { detail: { ws: ws || "", pageId: page_id || "", on: !!on } })),
      // the account's Editing / Reviewing, switched elsewhere (chat/noteReview.js loadMode)
      onReviewMode: () => window.dispatchEvent(new CustomEvent("gamma:review-mode")),
    });
  }
  const session = ref.current;

  // The tab closing or reloading: every unsaved edit goes at once with
  // keepalive (session.hide), and the browser's "leave site?" while
  // anything is unsaved. Going hidden, the next batch goes with keepalive
  // and the rest follows its answer, in order (hide(false)). A close fires
  // pagehide and then visibilitychange (hidden) in one task, and Firefox
  // can stop a pagehide listener (docs/research/keepalive-abort.md):
  // visibilitychange sends nothing more after a pagehide that sent
  // everything, everything after one stopped part way, and the next batch
  // after none. `closing`: pagehide began in this task (1) or sent
  // everything (2). Until then the bytes a close will send are claimed from
  // the page's keepalive room, so the lower priorities (handwriting, the
  // profile) leave it free; none once sent, until the next task or the
  // page shows again (pageshow from the back-forward cache, or visible).
  useEffect(() => {
    let closing = 0;
    const unclaim = registerKeepaliveClaim("page-edits",
      () => (closing === 2 ? 0 : keepaliveShare(session.pendingKeepaliveBodies().map((b) => b.body))));
    const onHide = () => {
      closing = 1;
      session.hide();
      closing = 2;
      setTimeout(() => { closing = 0; });
    };
    const onShow = () => { closing = 0; };
    const onLeave = (e) => {
      if (!session.hasPending()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") onShow();
      else if (closing === 1) onHide();
      else if (!closing) session.hide(false);
    };
    const onOnline = () => session.retryNow({ socket: true });
    const onFocus = () => session.retryNow();
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("beforeunload", onLeave);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", onFocus);
    return () => {
      unclaim();
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("beforeunload", onLeave);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onFocus);
    };
  }, [session]);

  useEffect(() => {
    if (!enabled || !pageId) { session.disconnect({ clearPresence: true }); return; }
    session.connect(pageId);
    return () => session.disconnect();
  }, [session, pageId, enabled]);

  return {
    commit: session.commit, flush: session.flush, hasPending: session.hasPending, peers, me,
    sendCursor: session.sendCursor, sendInkLive: session.sendInkLive, overlay: session.overlay, reloadFailed: session.reloadFailed,
    tooLong: session.tooLong, gone: session.gone, applied: session.applied, textPending: session.textPending,
    reconnect: () => { if (enabled && pageId) session.connect(pageId); },
  };
}
