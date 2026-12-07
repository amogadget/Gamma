// Small shared helpers: API base, fetch wrapper, ids, hashing, formatting.

import { useEffect, useState } from "react";
// The one id generator, owned by the pure block model (re-exported below).
import { makeId } from "../model/blockModel";
import { t } from "../../shared/i18n/i18n.js";
import { escapeHtml, fmtBytes } from "./format.js";
import { canCopyImage } from "./copyImage.js";
import { keepaliveFetch } from "./keepalive.js";
import { dispositionName, saveBlob } from "./saveFile.js";
import { sha256Hex } from "./sha256.js";
import { pdfProxyUrl } from "../../documents/pageDocument.js";
// An incoming file is a PDF (re-exported below): the library's routing rule.
import { isPdfFile } from "../../transfers/fileRouting.js";
// The paper metadata source wording (re-exported below), a module of its own
// so the node tests import it without the browser.
import { isUnverifiedPaperMeta, metaSourceInfo } from "./metaSource.js";

const API = "/api";

// ---- Session identity guard -------------------------------------------------
// The session cookie is shared by every tab of the browser, so logging in from
// a second tab silently switches this tab's identity — and its autosaves would
// write into the other account. Each tab declares who it believes is signed in
// via an X-Gamma-User header on every API call; the backend answers 409 when
// the cookie no longer matches. The header is injected in a window.fetch
// wrapper so all call sites (autosave, keepalive unload flushes, uploads,
// chat streams) are covered without touching each one.

let expectedUser = null;

function setExpectedUser(user) {
  expectedUser = user || null;
}

// ---- Workspace -------------------------------------------------------------
// Which library this tab works in (docs/dev/workspaces.md). App.jsx picks it
// once the session resolves (the URL's ?ws=, the page a deep link names, the
// last one used, else the account's personal workspace) and every API call
// then carries it as X-Gamma-Workspace — again injected here so no call site
// can forget it. The websocket and copied links carry it as ?ws= instead.
let currentWorkspace = "";

function setCurrentWorkspace(ws) {
  currentWorkspace = ws || "";
}

function getCurrentWorkspace() {
  return currentWorkspace;
}

// ---- Link visitors -----------------------------------------------------------
// In a share view opened without an account, the visitor's display name
// (collaboration/linkName.js) goes out as X-Gamma-Name on every API call —
// percent-encoded, since header values cannot carry non-Latin-1 text — and
// as ?name= on the page socket. The server records writes as `link:<name>`.
let linkName = "";

function setLinkName(name) {
  linkName = name || "";
}

function getLinkName() {
  return linkName;
}

// Append the workspace to an in-app URL (links, history entries) so a reload
// or a copied link lands in the same library. Share URLs never carry it.
function withWorkspace(url) {
  if (!currentWorkspace || typeof url !== "string" || /[?&]ws=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}ws=${encodeURIComponent(currentWorkspace)}`;
}
// The link to a block, as Copy link to block copies it: the app's origin
// with ?block=<id>, in the current workspace.
function blockLinkUrl(blockId) {
  return withWorkspace(`${window.location.origin}/?block=${encodeURIComponent(blockId)}`);
}

// A same-origin picture URL — an upload (`/api/uploads/<hash>.ext`) or the
// AI's page and handwriting pictures (`/api/ai/page-image/…`,
// `/api/ai/ink-image/…`) — for a browser-issued request — an <img> src, a
// download link — which bypasses the fetch wrapper and so carries neither the
// workspace header nor the share token. Block content and the model's replies
// hold the bare URL; every RENDER site passes it through here so the server
// looks in the right library (a non-default workspace's picture would
// otherwise 404 or show another workspace's page) and a share viewer is admitted.
const ASSET_PREFIXES = [`${API}/uploads/`, `${API}/ai/page-image/`, `${API}/ai/ink-image/`];
function assetUrl(url) {
  if (typeof url !== "string" || !ASSET_PREFIXES.some((p) => url.startsWith(p))) return url;
  return withShare(withWorkspace(url));
}

// For the rare non-fetch transport (the backup-import XHR) that must carry
// the same identity guard the fetch wrapper injects.
function getExpectedUser() {
  return expectedUser;
}

// Auth endpoints legitimately inspect or change the session — never guard them.
const AUTH_PATHS = new Set([`${API}/login`, `${API}/login-guest`, `${API}/logout`, `${API}/session`]);

// A change refused because its workspace is being deleted (423 with
// X-Gamma-Workspace-Deleting, docs/dev/workspaces.md "Deleting a
// workspace"): the window hears gamma-workspace-deleting {workspace}, on
// which App turns the tab read-only and says why. The fetch wrapper and
// xhrUpload both ask; `header(name)` reads the answer's header.
const DELETING_HEADER = "X-Gamma-Workspace-Deleting";
function noteDeletingWorkspace(status, header) {
  const ws = status === 423 ? header(DELETING_HEADER) : null;
  if (ws === null || ws === undefined) return;
  window.dispatchEvent(new CustomEvent("gamma-workspace-deleting", { detail: { workspace: ws } }));
}
// A change refused because the account set its page to Reading (an answer
// with X-Gamma-Page-Reading, gamma/page_reading.py, whatever its status: a
// batch's 423, a suggestion decided's 403, a clip's; a tab that had not heard of
// the lock yet): the window hears gamma:page-reading {pageId}, on which the
// page locks here too.
const READING_HEADER = "X-Gamma-Page-Reading";
function notePageReading(header) {
  const pageId = header(READING_HEADER);
  if (pageId) window.dispatchEvent(new CustomEvent("gamma:page-reading", { detail: { pageId } }));
}

const rawFetch = window.fetch.bind(window);
// A same-origin API path, whether the caller wrote it relative or absolute —
// pdf.js resolves the URL it is given against the document before fetching,
// so "/api/uploads/x.pdf" arrives here as "http://host/api/uploads/x.pdf".
// Any other origin is left alone: not ours to tag.
function apiPathOf(url) {
  try {
    const u = new URL(url, window.location.href);
    return u.origin === window.location.origin ? u.pathname : "";
  } catch {
    return "";
  }
}

window.fetch = function (input, options) {
  const url = typeof input === "string" ? input : (input && input.url) || "";
  const path = apiPathOf(url);
  const isApi = path.startsWith(`${API}/`);
  // Don't copy sign-in errors into diagnostics: a failed provider response
  // could include the one-time code or other authorization details.
  const sensitive = path.startsWith(`${API}/ai/claude-account/`);
  const method = String(options?.method || input?.method || "GET").toUpperCase();
  const expectedAtStart = expectedUser;
  const started = performance.now();
  if ((expectedUser || currentWorkspace || linkName) && isApi && !AUTH_PATHS.has(path)) {
    options = { ...(options || {}) };
    const extra = {};
    if (expectedUser) extra["X-Gamma-User"] = expectedUser;
    if (currentWorkspace) extra["X-Gamma-Workspace"] = currentWorkspace;
    if (linkName) extra["X-Gamma-Name"] = encodeURIComponent(linkName);
    if (options.headers instanceof Headers) {
      options.headers = new Headers(options.headers);
      for (const [k, v] of Object.entries(extra)) options.headers.set(k, v);
    } else {
      options.headers = { ...(options.headers || {}), ...extra };
    }
  }
  const promise = rawFetch(input, options);
  promise.then((r) => {
    if (r.status === 409 && r.headers.has("X-Gamma-Session-User")) {
      const who = r.headers.get("X-Gamma-Session-User");
      window.dispatchEvent(new CustomEvent(
        who ? "gamma-user-mismatch" : "gamma-auth-expired",
        { detail: { user: who } },
      ));
    }
    noteDeletingWorkspace(r.status, (name) => r.headers.get(name));
    notePageReading((name) => r.headers.get(name));
    if (!isApi) return;
    const elapsed = Math.round(performance.now() - started);
    if (r.ok && !AUTH_PATHS.has(path) && elapsed < 2000) return;
    const requestId = r.headers.get("X-Gamma-Request-ID") || "";
    const timing = `${elapsed} ms${requestId ? `, request ${requestId}` : ""}`;
    const emit = (detail = "") => {
      let explanation = detail;
      if (r.status === 409 && r.headers.has("X-Gamma-Session-User")) {
        const actual = r.headers.get("X-Gamma-Session-User") || "signed out";
        explanation = `session changed from ${expectedAtStart || "unknown"} to ${actual}`;
      } else if (r.status === 401 && !explanation) {
        explanation = "authentication required or session expired";
      }
      window.dispatchEvent(new CustomEvent("gamma-api-log", {
        detail: {
          message: `API ${method} ${path} → ${r.status} in ${timing}${explanation ? ` — ${explanation}` : ""}`,
          tone: r.status >= 500 ? "error" : r.status >= 400 ? "warn" : "",
        },
      }));
    };
    if (r.ok || sensitive) {
      emit("");
    } else {
      r.clone().json()
        .then((body) => emit(typeof body?.detail === "string" ? body.detail : ""))
        .catch(() => emit(""));
    }
  }).catch((error) => {
    if (!isApi) return;
    const elapsed = Math.round(performance.now() - started);
    window.dispatchEvent(new CustomEvent("gamma-api-log", {
      detail: {
        message: `API ${method} ${path} failed after ${elapsed} ms — ${(!sensitive && error?.message) || "network error"}`,
        tone: "error",
      },
    }));
  });
  return promise;
};
// -----------------------------------------------------------------------------

// ---- Hashing ------------------------------------------------------------------
// SHA-256 of the text's UTF-8 as hex, the digest the server's ids and upload
// names are made of. crypto.subtle exists only in secure contexts (https /
// localhost), so a server reached over plain HTTP from another machine gets
// the pure digest of sha256.js, which gives the same hex.
async function sha256(text) {
  const data = new TextEncoder().encode(text);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return sha256Hex(data);
  const hash = await subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

// The stem a PDF read from an address is kept under, its document's hash
// (gamma/documents/model.py url_hash, the twin).
async function getDocIdForUrl(sourceUrl) {
  return (await sha256(sourceUrl)).slice(0, 24);
}

// A localStorage-persisted preference: reads the key once, writes on change.
// `parse` maps the stored string to the state value (return undefined to fall
// back to `initial`); `serialize` maps state back to a string. Plain strings
// need neither.
function usePersistedState(key, initial, { parse, serialize } = {}) {
  const [value, setValue] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return initial;
      const parsed = parse ? parse(raw) : raw;
      return parsed === undefined ? initial : parsed;
    } catch { return initial; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, serialize ? serialize(value) : String(value)); } catch {}
  }, [key, value]);
  return [value, setValue];
}

const FLAG_CODEC = { parse: (raw) => raw === "1", serialize: (v) => (v ? "1" : "0") };

// Boolean variant, stored as "1"/"0".
function usePersistedFlag(key, initial) {
  return usePersistedState(key, initial, FLAG_CODEC);
}

// ---- Clipboard ----------------------------------------------------------------
// navigator.clipboard exists only in secure contexts (https / localhost); Gamma
// is typically reached over plain-HTTP LAN, so every copy needs the legacy
// hidden-textarea + execCommand fallback.

// `plain` with other flavours beside it ({type: data}: text/html for Word
// and PowerPoint, Gamma's own blocks, editor/blockClipboard.js), written at
// once, in the gesture: into `dataTransfer` when the browser's own copy event
// is being handled (Edit ▸ Copy), else through a hidden textarea whose
// execCommand("copy") fires a copy event that takes them. Only a copy event
// writes a type of its own (the async clipboard takes text, html and
// images); it works over plain HTTP, in every engine, inside a keydown or a
// click. The textarea carries data-gamma-copy, so a copy listener knows the
// event for its own. True when the clipboard took it.
function copyFlavours(plain, flavours = {}, dataTransfer = null) {
  const put = (dt) => {
    dt.setData("text/plain", plain);
    for (const [type, data] of Object.entries(flavours)) if (data) dt.setData(type, data);
  };
  if (dataTransfer) {
    put(dataTransfer);
    return true;
  }
  const ta = document.createElement("textarea");
  ta.value = plain;
  ta.setAttribute("readonly", "");
  ta.setAttribute("data-gamma-copy", "");
  ta.style.cssText = "position:fixed;top:0;left:0;width:2em;height:2em;opacity:0";
  const active = document.activeElement;
  document.body.appendChild(ta);
  ta.addEventListener("copy", (e) => {
    e.preventDefault();
    put(e.clipboardData);
  });
  ta.select();
  ta.setSelectionRange(0, plain.length); // iOS Safari ignores select()
  let ok = false;
  try { ok = document.execCommand("copy"); } catch {}
  ta.remove();
  try { active?.focus?.(); } catch {}
  return ok;
}


// Copy plain text; resolves true when the text made it to the clipboard.
async function copyText(text) {
  const plain = text || "";
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(plain); return true; } catch {}
  }
  return copyFlavours(plain);
}

// Plain text as HTML that pastes the same: escaped, line breaks kept.
const plainHtml = (text) => escapeHtml(text).replace(/\r?\n/g, "<br>");

// Copy what is still being made: `payload`, a promise of {text, html?} (a
// citation being rendered, a bibliography being fetched). Call it in the
// click itself, before anything is awaited. With the async clipboard the
// ClipboardItem is made at once with promised blobs, so Safari and the
// iPad's web view keep the gesture while the payload comes (copyImage.js
// does the same); without it (plain-HTTP LAN) the payload is awaited and
// the legacy copy runs, which only works while the browser still counts
// the click. `html: false` copies text/plain alone (BibTeX, a key
// command); otherwise text/html goes too, the payload's html or, when it
// has none, its text as HTML. Resolves true when the copy landed, false
// when the clipboard refused (offer a Copy action for a fresh gesture);
// rejects with the payload's own failure.
async function copyPayload(payload, { html = true } = {}) {
  const made = Promise.resolve(payload);
  const htmlOf = (value) => value?.html || plainHtml(value?.text || "");
  if (canCopyImage()) {  // the async clipboard, which takes a ClipboardItem
    try {
      const blob = (type, pick) => {
        const promised = made.then((value) => new Blob([pick(value)], { type }));
        promised.catch(() => {});  // a failed payload is reported below
        return promised;
      };
      const flavours = { "text/plain": blob("text/plain", (value) => value?.text || "") };
      if (html) flavours["text/html"] = blob("text/html", htmlOf);
      await navigator.clipboard.write([new ClipboardItem(flavours)]);
      return true;
    } catch {}
  }
  const value = await made;
  return copyFlavours(value?.text || "", html ? { "text/html": htmlOf(value) } : {});
}

// Copy HTML with its plain-text flavour: copyPayload of what is in hand.
const copyRich = (html, plain) => copyPayload({ html, text: plain });

// FastAPI errors come as {"detail": "..."} — show the human message, not raw JSON.
// The thrown Error carries `status` and the parsed JSON body as `data`, so
// callers can act on structured conflicts (e.g. a 409 naming another page).
async function apiError(r) {
  const text = await r.text().catch(() => "");
  let err;
  try {
    const j = JSON.parse(text);
    err = new Error(proxyRefusal(r.status, j) || (typeof j?.detail === "string" ? j.detail : text || `HTTP ${r.status}`));
    err.data = j;
  } catch {
    err = new Error(proxyRefusal(r.status, null) || text || `HTTP ${r.status}`);
  }
  err.status = r.status;
  return err;
}

// A 413 whose body is not Gamma's JSON came from a proxy in front of the
// server (Cloudflare's or nginx's HTML page), whose request-body limit is
// smaller than the file; Gamma's own 413s carry a {detail}, and Gamma caps
// no file's size. Named, since the bare status reads as Gamma's refusal.
// Big PDFs go up in parts for this reason (shared/lib/uploadParts.js).
function proxyRefusal(status, data) {
  if (status !== 413 || typeof data?.detail === "string") return "";
  return t("refused as too large by a proxy in front of the server, not by Gamma (HTTP 413)");
}

// The share view (/?share=<token>): every same-origin API call carries the
// token, so reads — and, when the link grants editing, writes — resolve to
// the sharing owner's page rather than the visitor's own account. Callers
// that already put a share= on the URL are left alone. A page host's pretty
// address sets the token it resolved to before the app mounts (setShareView).
let SHARE_TOKEN = new URLSearchParams(window.location.search).get("share") || "";
let SHARE_VIEW = Boolean(SHARE_TOKEN);
function setShareView(token) {
  SHARE_TOKEN = token || "";
  SHARE_VIEW = true;
}
// The share view's token (""), for in-app URLs that must stay in the share —
// a folder share's library navigation (App's homeUrlFor).
function getShareToken() {
  return SHARE_TOKEN;
}
function withShare(url) {
  if (!SHARE_TOKEN || typeof url !== "string" || !url.startsWith(`${API}/`)) return url;
  if (/[?&]share=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}share=${encodeURIComponent(SHARE_TOKEN)}`;
}

// `keepalive`, a priority ('critical' | 'normal' | 'low'): the request goes
// through the page's keepalive ledger (shared/lib/keepalive.js), with
// keepalive when its body fits that priority's room, else as a plain fetch.
async function apiJson(url, options = {}, { keepalive } = {}) {
  const init = { ...options, credentials: "include" };
  const r = await (keepalive ? keepaliveFetch(withShare(url), init, { priority: keepalive }) : fetch(withShare(url), init));
  if (r.status === 401) {
    if (!SHARE_VIEW) {
      window.dispatchEvent(new CustomEvent("gamma-auth-expired"));
    }
    throw Object.assign(new Error("401 Unauthorized"), { status: 401 });
  }
  if (!r.ok) throw await apiError(r);
  return r.json();
}

// apiJson's options for a JSON request: the method, the JSON content type
// and `body` as JSON, or, with none (a DELETE, a POST that only asks), no body.
function jsonInit(method, body) {
  return { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) };
}

async function resolvePdfUrl(rawUrl, allowOa = true, { signal } = {}) {
  // {source_url, note} — note explains e.g. that an open-access preprint was
  // substituted because the published PDF is paywalled. `signal` stops it
  // (the task row's Stop).
  return apiJson(`${API}/resolve-pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source_url: rawUrl, allow_oa: allowOa }),
    signal,
  });
}

// Headers-only check that the proxy can really deliver this PDF: resolution
// only picks a candidate URL, and the download behind it still fails on
// paywalls, blocked server-side fetches, or HTML pretending to be a paper.
// The proxy already rejects all of those with a human-readable 400, so this
// just needs its headers — the body is cancelled the moment they land, which
// costs one upstream connection and no download (and never `save`: a
// cancelled stream is not cached anyway).
async function probePdfUrl(sourceUrl, { signal } = {}) {
  const r = await fetch(pdfProxyUrl(sourceUrl), { credentials: "include", signal });
  if (!r.ok) throw await apiError(r); // reads the error body — cancel only the good stream
  try { await r.body?.cancel(); } catch {}
}

// Fetch a file and save it (saveFile.js), named by the response's
// Content-Disposition (its UTF-8 form first), else `fallbackName`; resolves
// to the name. Fetch + blob rather than a navigation, so a refusal throws
// with the server's words instead of replacing the app with an error page.
// An app that will not take the file throws too.
async function downloadFetched(url, options, fallbackName) {
  const r = await fetch(url, { ...options, credentials: "include" });
  if (!r.ok) throw await apiError(r);
  const filename = dispositionName(r.headers.get("Content-Disposition"), fallbackName);
  if (!(await saveBlob(await r.blob(), filename))) throw new Error(t("The app did not take {filename}.", { filename }));
  return filename;
}

// Read an NDJSON response as it arrives: `onBatch(events)` once per network
// chunk with the JSON objects of the lines it completed (a trailing partial
// line waits for its rest). Throwing from onBatch ends the read.
async function readNdjson(res, onBatch) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    const events = lines.filter((l) => l.trim()).map((l) => JSON.parse(l));
    if (events.length) onBatch(events);
  }
}

export { API, makeId, fmtBytes, escapeHtml, sha256, getDocIdForUrl, isPdfFile, isUnverifiedPaperMeta, metaSourceInfo, apiJson, jsonInit, apiError, proxyRefusal, noteDeletingWorkspace, setShareView, getShareToken, withShare, withWorkspace, blockLinkUrl, assetUrl, setCurrentWorkspace, getCurrentWorkspace, setLinkName, getLinkName, resolvePdfUrl, probePdfUrl, setExpectedUser, getExpectedUser, usePersistedState, usePersistedFlag, copyFlavours, copyText, copyRich, copyPayload, readNdjson, downloadFetched };
