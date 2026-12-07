# The startup bundle

Findings from October 2026, from one question: the frontend shipped one
2.7 MB main chunk behind a single lazy boundary (`main.jsx` importing
`app/App.jsx` once the locale catalog is in); what did it hold, what does
each first screen need, and how far does splitting it by surface go without
changing what a page paints? The mechanics that came out of it, the lazy
boundaries and the preload rule, are in
[frontend-refactor.md](../dev/frontend-refactor.md#lazy-boundaries). How
startup grew in the month after, and the budget that now holds it:
[A month later](#a-month-later-november-2026); what a trim took off it
when the budget failed: [Trimmed in late November](#trimmed-in-late-november-2026).

## How it was measured

Bundle composition: a treemap from `rollup-plugin-visualizer` through a
temporary Vite config outside the repository (no dependency added), and
minified bytes per module from `source-map-explorer` over a build with
source maps. The visualizer's own sizes are before minification and run
about twice as large.

First screens: a backend from the e2e harness (free port, throwaway data
directory) serving the build, Chromium with a fresh context and the cache
disabled, and the page's resource timing read the moment the first screen
is up: the library when its card for a page shows, a PDF page at its first
`pdf-painted` mark, a notes page when its first block row shows. Whatever
starts in the next 3 s (6 s throttled) counts as "after". One run each,
unthrottled and at 20 Mbps / 40 ms; the byte counts repeat exactly, the
times move by tens of milliseconds between runs.

## What the main chunk held

2,691,705 bytes, 691 KB as Brotli. The ten largest modules, minified:

| Module | KB | Pulled in by |
|---|---|---|
| `pdfjs-dist/legacy/build/pdf.mjs` | 380 | the PDF viewer |
| `katex` | 264 | note and chat Markdown (`rehype-katex`), the LaTeX editor's preview and lint; mermaid's math (already lazy) |
| `app/App.jsx` | 228 | the root: library, page, docks, menus |
| `@codemirror/view` | 152 | the block editor (`BlockCmEditor`, also text boxes); the guide's typing demo |
| `chat/ChatDock.jsx` | 61 | the chat dock |
| `parse5` parser | 47 | `rehype-raw` in note rendering |
| `parse5` tokenizer | 47 | the same |
| `@codemirror/state` | 46 | the block editor |
| `editor/BlockTree.jsx` | 45 | the notes outliner |
| `pdf/PdfViewer.jsx` | 43 | the PDF viewer |

By package or folder: the Settings panes 250 KB, CodeMirror altogether
245 KB, `highlight.js` 165 KB over 37 modules (`lib/common`, for code
fences in notes, chat replies and the editor's code widget), `parse5` with
`entities` 159 KB, the chat 116 KB, the guide 80 KB. `diff-match-patch` is
not in the web bundle (only the iPad's replica used it, since removed); `perfect-freehand`
is 4 KB.

Every first screen also downloaded the pdf.js worker, 1.4 MB (333 KB as
Brotli): it was created at module scope, so the library and notes pages
fetched it too.

## What splitting by surface reached

Settings with its panes, the chat dock, the guide overlay, the palette, the
import, export and review dialogs, Recently deleted, Report a problem, the
share popover and pdf.js became chunks of their own. The main chunk went to
1,883,010 bytes (494 KB Brotli, 605 KB gzip); JavaScript files in the build
from 67 to 80. Three moves made it possible beyond `React.lazy` itself: App's
own needs from the Settings modules moved into small modules
(`providerEditor.js`, `workspaceRoles.js`, `settingsNavigation.js` without
the search catalog), and the worker is created with the engine.

First screens, Brotli bodies of the static files (KiB), first screen up at
20 Mbps / 40 ms:

| First screen | Before | After |
|---|---|---|
| Library | 1207 (JS 1041), up at 1.17 s | 719 (JS 556), up at 1.08 s; then pdf.js, its worker and the palette (423) 1.5 s after the listing |
| PDF page | 1207 (JS 1041), up at 1.30 s | 1139 (JS 976), up at 1.14 s |
| Notes page | 1249 (JS 1041), up at 1.16 s | 1180 (JS 976), up at 1.17 s |

Unthrottled, the library was up at 352 ms instead of 484 and a PDF page at
405 instead of 520. A notes page still fetches pdf.js and the worker at
startup: a page address does not say whether the page has a PDF, and
starting the engine with the app keeps a PDF page's cold open where it was
(the e2e probe: 0.50 to 0.54 s from `open` to first paint, four runs). The
chat dock is on a desktop's first screen by default, so its chunk (31 KB)
goes out with the startup requests.

## What stayed in, and why

1.88 MB is not under the 1.5 MB that was hoped for. What is left: KaTeX
263 KB, `App.jsx` 249, `highlight.js` 165, CodeMirror 245, the editor
folder 139, `parse5` 127, shared UI and helpers 92, the PDF viewer
component 58, the guide's engine and tour data 50, collaboration 48, ink 39.

- Note rendering (react-markdown, `rehype-raw` and its parse5, KaTeX)
  paints every page's notes at first render. Loading any of it late shows
  raw `$…$` or raw HTML for a moment. `highlight.js` was later moved out
  (November 2026): uncoloured code for a moment is plain text, not wrong
  text, and it costs no layout; App preloads it once the library is idle
  ([frontend-refactor.md](../dev/frontend-refactor.md#lazy-boundaries)).
- CodeMirror: an empty page opens with its seed block in the editor, and
  the editor's ref is used right after a block opens (caret, focus).
- `App.jsx` holds the library and the page markup alike; it splits only
  with the [decomposition](../dev/frontend-refactor.md).
- The guide's hook and tour data decide offers on every screen; only its
  overlay moved out.
- Not split for size against coupling: the search panel (14 KB: its header
  button lives in it, it keeps a pinned search live while closed, and the
  editor's `[[` picker imports its `MarkedText`), the mirror popover (18 KB:
  its sync pill is on screen in a clone or publishing workspace), the
  notebook view (7 KB, a notebook page's first screen), the ink and markup
  layers (painted on pages that carry ink), the login page (the first screen
  when signed out).
- In November the parts of these that a first screen does not show moved
  out ([Trimmed in late November](#trimmed-in-late-november-2026)): the
  markup tool strip (not a layer: it shows once handwriting opens), the
  SVG diagrams' DOMPurify, the Markdown writers no note needs, the chat's
  wording the top bar's avatars pulled in.

The rest of the way to 1.5 MB is the page surface: the block editor with
CodeMirror, note rendering, the PDF viewer, ink and the notebook are about
1 MB of the chunk that the library never paints. Splitting there needs the
page view out of `App.jsx` first, and its chunk fetched beside the `App`
chunk whenever the address names a page, so no page waits on a second round
trip.

## Found on the way

The import review's e2e step held `/api/import/review` behind a gate that
never matched: the upload's URL carries `?ws=`, which a Playwright glob
without `*` does not cover, so the step had been racing the upload. The
glob now ends in `*`.

## A month later (November 2026)

Startup JS, the entry plus the `App` chunk, in a build of dev once a week
since the split (bytes; Brotli is the build's `.br` copies):

| Build | Raw | Brotli |
|---|---|---|
| Oct 3, the split (066707b9) | 2,029,033 | 535,344 |
| Oct 9 | 2,123,865 | 562,403 |
| Oct 17 | 2,211,796 | 586,977 |
| Oct 24 | 2,505,612 | 674,014 |
| Oct 31 | 2,662,319 | 715,844 |
| Nov 5 (48ed8452) | 2,717,864 | 731,215 |

That is 37% more Brotli in five weeks. The `App` chunk alone went from
1,883,010 bytes (493,886 Brotli) to 2,568,929 (688,802). No lazy boundary
broke: the 14 `lazySurface` modules, pdf.js and mermaid each still had a
chunk of its own. The growth is 174 modules new to the `App` chunk:
DOMPurify and `hast-util-sanitize`, the handwriting's shapes, selection,
`finishStroke` and `inkAi`, pictures, the PDF translated view, the
highlight review, `pageRaster`, `syncLinks`, mentions, and `App.jsx` itself
(116 KB more before minification). Nothing reported it: this note still
said 494 KB.

The zh catalog, which App waits for on a Chinese interface (`main.jsx`),
went from 282,217 bytes (82,014 Brotli) to 452,703 (125,826). It grows with
every translated string, so the budget prints it and does not gate it.

`npm run budget` now checks the build
([frontend-refactor.md](../dev/frontend-refactor.md#the-startup-budget)).
Its byte ceilings sit 10% over the build they were set on. At October's
pace (42 KB Brotli a week on average, 87 KB in the week of Oct 17-24) that
is about two weeks of growth, so each trip is a decision: split something
off, or raise the ceiling with a reason. An exact ratchet like the design
tokens' (`tests/design-baseline.json`) suits counts whose target is zero.
Bytes grow with every feature that needs them, and every weekly build here
grew.

A byte ceiling does not guard a boundary. One static `import SettingsDialog`
in `App.jsx` folded Settings into the `App` chunk and took startup to
3,027,392 bytes (803,178 Brotli): just over the raw ceiling and just under
the Brotli one. A small surface such as the Inbox panel (3,466 bytes, 1,285
Brotli) would pass any ceiling. So the boundaries are yes-or-no rules beside
the bytes: each literal `import()` in the source has a chunk of its own
outside the startup graph.

How it was measured: each commit built into a scratch output directory,
the startup graph read from `index.html` (the entry and the modulepreload)
and the chunks' static imports. The budget's reading of those imports
matched Rollup's own `chunk.imports`, dumped by a temporary config outside
the repository, on all 87 chunks of the November build and all 80 of
October's.

## Trimmed in late November (2026)

The budget failed at 926,572 Brotli bytes of startup JS against its
926,000 ceiling (3,414,995 raw). Eleven moves took code no first screen
shows off the startup graph, each a lazy boundary or a split of a module
along what the startup bundle reads. Measured one after another, each over
the one before (`npm run budget`; raw and Brotli are the startup JS):

| Move | Raw saved | Brotli saved |
|---|---|---|
| The SVG sanitizer and DOMPurify behind one literal `import()` in `DiagramFigure.jsx` | 32,124 | 9,474 |
| Parse-only GFM and math plugins (`shared/lib/markdown.js`): `mdast-util-to-markdown`, `markdown-table` and the writer halves out | 18,607 | 4,109 |
| The agent icons (`chat/agentIcons.js`) and what its calls changed (`chat/agentActions.js`) apart from the chat's wording, so `computerChat.js`, `AgentPicker.jsx` and `agentSteps.js` left with it | 29,064 | 7,141 |
| The markup tool strip a lazy surface (`inkToolName` to `InkLayer.jsx`) | 22,110 | 5,372 |
| `transferFormats.js` split: the dialogs' text and resolvers into `transferDialog.js` | 18,147 | 4,582 |
| The highlight review card lazy inside PdfViewer (its state hook `useHighlightReview.js` stays) | 11,586 | 2,818 |
| The MCP consent and standby pages lazy, behind the splash | 16,712 | 3,850 |
| The background tasks panel lazy (`TasksPanel.jsx`) | 3,187 | 752 |
| `SettingsKit.jsx` split: the editor dialogs and forms into `DialogKit.jsx` | 7,448 | 1,802 |
| The tasks tray names a store from `storeNames.js`, not `backupStores.js` | 3,214 | 914 |
| The Paper metadata popover a lazy surface that owns its drafts (App: 8 hooks fewer) | 9,536 | 1,975 |
| Together | 171,735 | 42,789 |

Startup JS went to 3,243,260 raw and 883,783 Brotli. Every new chunk
preloads before it is wanted: on the hover or focus of its button, once
the library is idle (the strip, which a Pencil, a key or a tour opens with
no button, and the sanitizer), once a PDF page shows a highlight to review
(the card), or behind the splash (the two pages). Left in for later, as
the survey judged them: KaTeX behind one math front door, the sync pill and
merge card, the search popover, the guide's content, the AI connect
editor, the PDF viewer component and the markup layers.
