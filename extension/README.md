# Gamma Connector

A Chrome (Manifest V3) extension that saves papers into your Gamma library
with one click — like the Zotero Connector. Design and server contract:
[docs/dev/extension.md](../docs/dev/extension.md).

## Install

1. Add it from the
   [Chrome Web Store](https://chromewebstore.google.com/detail/gamma-connector/njpeklephhndnpakmlaancinpnabcomn);
   it updates itself. Edge installs it from the same page once
   *Allow extensions from other stores* is on.
2. Or load it unpacked (zips and .crx files can't be double-click
   installed): clone the repo, or download `gamma-connector-<version>.zip`
   from the [latest release](https://github.com/tim4431/Gamma/releases/latest)
   and unzip it somewhere permanent (Chrome loads it from that path); then
   `chrome://extensions` → enable **Developer mode** → **Load unpacked** →
   pick the folder. An unpacked copy does not update itself, and it has a
   different extension ID from the store copy, so a browser with both runs
   two Connectors until one is removed.
3. Click the γ icon → enter your server address **with its scheme** (e.g.
   `https://gamma.example.com` or `http://192.168.1.20:9001`) → **Connect** →
   sign in. Signing in from Gamma's own tab also works: the session cookie is
   shared. The server must run a Gamma version that has `/api/clip`
   (see `docs/dev/extension.md`).

   With the **desktop app**, use the address of its local server, shown
   beside the server in the bar menu and on its card in the launcher (e.g.
   `http://127.0.0.1:58534`; the card's copy button copies it). Sign in with
   the user and password under the card's key button. The address stays the
   same across restarts. The Connector can reach the server only while the
   app runs, so turn on *Keep running in the background* to save with the
   window closed. If the same browser also uses another Gamma at
   `127.0.0.1`, the two share one sign-in. Use `http://localhost:<port>` for
   one of them.

Releases: the `desktop` GitHub workflow (the `release` skill dispatches it;
no tags to push) zips the extension as `gamma-connector-<version>.zip`, with
the release's version written into the zipped manifest
(`scripts/zip.sh`, which leaves out the store listing), and attaches it to
the same GitHub Release as the desktop app; `chrome-store.yml` then submits
it to the Chrome Web Store. The one-time store and sign-in setup:
[STORE.md](STORE.md).

Edge and other Chromium browsers load it the same way. Firefox needs a
`background.scripts` manifest variant (not included yet).

## Use

- In options, enter an address and **Connect** to remember it. Each saved
  server has its own row: click the address to switch or **×** to forget it.
  Click the server name in the popup's footer for the same switcher, including
  when signed out or offline. The current server has a checkmark; removing it
  disconnects the Connector until you choose another address. Switching or
  removing an address does not sign out of its browser session. Saving
  defaults remain shared across servers, except the default folder: each
  server remembers its own (picked in options, or the one you last saved
  into).
- With more than one library (workspace) you can write to, a **Workspace**
  row appears at the top of the popup and in options. Saves, folders,
  labels, the "already saved" check and *Open in Gamma* follow the library
  picked there; to save a paper that is already in one library into
  another, pick the other one. Each server remembers its own choice, and
  each library its own default folder.
- *Open in Gamma* uses a Gamma tab you already have open: the page opens
  there without reloading it, and the tab comes forward. With no Gamma tab
  open it opens a new one. To always open a new tab, turn off *Open in
  Gamma uses a Gamma tab that's already open* in options.
- On a paper's landing page or PDF tab the icon shows **PDF / arX / DOI**;
  click it, pick a folder and labels, **Save to Gamma**. The folder field
  opens your folders as a tree: a folder's arrow shows what is inside it, its
  **+** names a new subfolder there, and **New folder…** makes one at the top
  (the arrow keys work too, and `+` on a highlighted folder). Type in it to
  find a folder (`phys/c` finds *Physics / Clocks*) or name a new one; the
  labels field works the same way, with **New label…**. The popup names the
  paper (title, authors, year, venue looked up from the DOI / arXiv id when
  the tab is a bare PDF). ✓ means the paper is already in your library, and
  clicking opens it. If that library page carries a different title, the
  popup says so.
- On a page that isn't a paper (a blog post, a news story, an issue), the
  popup offers **Save as** **Article**, **Selection** or **Link**: the
  page's article as notes (its headings, lists, code, tables, pictures and
  math, without the site's menus and footers), the text you selected, or
  only the link. Pictures are fetched by your browser and stored in Gamma;
  one it can't fetch keeps its web address. Text selected when you open the
  popup picks Selection; otherwise the popup starts with what you picked
  last between Article and Link, which the shortcut and *Save page to
  Gamma* use too.
- Paywalled PDF your browser can see (institutional login, a bot check you
  passed)? The bytes are uploaded from your browser automatically when the
  server can't fetch them itself, also from a publisher's PDF reader such as
  science.org's ePDF. Only when the browser can't either does the page save
  as a link to its web source.
- A save went wrong? **Copy the save log** at the bottom of the popup (or
  *Copy recent saves* on the options page, for the shortcut and the context
  menu) gives a step-by-step report to paste into a bug report: what was
  detected, each download tried and the server's answers.
- Right-click: *Save link to Gamma*, *Save page to Gamma* (a page that isn't
  a paper as a web clip), *Clip selection to Gamma* (a quoted block under the
  matching paper, else a "Web clips" page).
- <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> saves the current page.

## Connect a publisher session

Reload the extension after upgrading to 0.2.0. Open a publisher article or PDF
over HTTPS and sign in there if needed. The cookie button in the Connector's
footer turns blue on a supported journal; click it and then **Connect this
journal**. Chrome asks for the optional cookie permission the first time. The
card names the publisher host, and the text under it the Gamma server and
account the cookies go to. While the snapshot uploads the cookie spins, and
a green check confirms the connection.

This explicitly transfers the publisher cookies to Gamma for later backend
PDF downloads, including the AI chat's **Fetch documents** tool. The AI receives
the fetched text, never the cookie values. Settings → AI → Tools & permissions → Tools controls
**Use journal sign-ins** separately for folder, PDF and notes chats. Normal Save
actions still transfer only the PDF. Connected
journals are **refreshed automatically**: when you visit one and Gamma's copy
of its cookies is over an hour old, the Connector sends a fresh copy (at most
once every ten minutes per journal). Journals you never connected are never
read. Turn this off with the switch in the drawer or on the options page;
**Refresh now** re-sends by hand, and the × next to a host deletes the
backend's copy. Connections can be managed from the popup on any tab.

Requires a personal Gamma account and an HTTPS server (HTTP localhost is also
supported). Guest and incognito sessions cannot connect. Only cookies applicable
to the selected publisher host are sent; university SSO and partitioned cookies
are excluded. Some browser challenges bind sessions to a browser or IP, so a
connected session is not a guarantee of access; browser PDF uploads still work.

The server encrypts the snapshot and limits reuse to that account and exact
HTTPS host. Session cookies last at most 24 hours; persistent cookies last until
their original expiry or 30 days, whichever comes first. Automatic refresh can
be disabled; **Refresh now** remains available in the popup. Uninstalling the
Connector does not delete sessions already stored on Gamma.
See [backend storage details](../docs/dev/paper_metadata.md#connected-publisher-sessions).

## Files

| File | Role |
|---|---|
| `manifest.json` | MV3 manifest: service worker, content scripts, popup, options, command, the `scripting` permission the web clipper is injected with |
| `worker.js` | per-tab detection state + badge, save pipeline, context menus, popup message API, the tabs that fetch PDFs for the AI chat |
| `handoff.js` | which URLs the browser tries for a save or a chat fetch, and when a chat fetch's tab needs the user, pure |
| `saveLog.js` | a save's step-by-step log, the text the popup and options page copy, pure |
| `ids.js` | DOI-in-path and arXiv-id rules shared by the content script and the worker |
| `detect.js` | content script: identifier extraction (meta tags, URL, JSON-LD, DOI fallback) |
| `clip.js`, `lib/Readability.js` | the web clipper, injected only when a clip starts: the page's article (Mozilla's Readability, Apache-2.0) or selection as clean HTML |
| `bridge.js` | content script: answers the Gamma app's questions about the Connector (installed, can it fetch this request) |
| `api.js` | settings in `chrome.storage.sync` + the fetch wrapper (cookie session, error parsing) |
| `publisherSessions.js` | publisher-host validation, connection flow, automatic-refresh rules and session status text |
| `popup.html/js/css` | the popup (setup → offline → sign-in → save); styling reads the app's design tokens and repeats its control recipes |
| `tokens.css`, `fonts/` | committed copies of the app's design tokens and the Latin subset of Inter; `npm run copy-tokens` in `frontend/` refreshes them |
| `theme.js` | sets Light or Dark (the tokens' `data-theme` / `data-scheme`) from the OS before the stylesheets paint |
| `options.html/js` | server, account, saving defaults, copying recent save logs |
| `ui.js`, `serverList.js` | controls shared by popup and options: icons, menu rows and their placement, the workspace picker, the folder and label fields, the saved-server rows |
| `assets/icons/` | enabled/disabled toolbar icons, manifest icons, and notification icon |

No build step: plain ES modules.
