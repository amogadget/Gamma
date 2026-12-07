# App.jsx decomposition plan

The file organization is in place ([source map](../../frontend/src/README.md):
functional folders directly under `src/`, alongside `app/` and `shared/`,
without an extra `features/` layer), and so are the startup bundle split
([Lazy boundaries](#lazy-boundaries)) and the rule that keeps new state
out of App ([New state](#new-state)). The state decomposition below is
still mostly a proposal: modules have moved, most of their state
ownership has not been redesigned, and `app/App.jsx` is still the largest
file by far (its counts are in `frontend/tests/app-state-baseline.json`).
Four steps are taken: the block tree holds the document only, and
the viewer's own state (the open editor, their folding) is App's `view`
beside it (`shared/model/blockModel.js`, [collab.md](collab.md)); the AI
connect dialog's form state is `useProviderEditor`
(`settings/providerEditor.js`); the account's models, each task's and the
favorites are `useAiModels` (`ai/useAiModels.js`, [ai.md](ai.md#models-for-each-task));
and App's handwriting state lives in
owners in `ink/` that App composes (the `ink/` row below,
[handwriting.md](handwriting.md) "Client"). The tabs' arrangement into
groups side by side is `workspace/`'s, a pure model and the frames that
draw it ([tab_groups.md](tab_groups.md)); App still holds the one open
page, so one group is live and the others show views of their pages
drawn as the live page would draw them, and the page session's
extraction below is what makes every group a workbench.
Everything from "Goal and current constraints" on is open work, but for
those rows.

## Lazy boundaries

Built, unlike the plan below. The startup bundle is `main.jsx` plus the
`App` chunk it imports once the locale catalog is in (in a browser new to
the account, once the session has said the account's language too:
`app/boot.js`). What the first screen
does not show comes in chunks of its own, through `lazySurface` and
`LazyBoundary` (`shared/ui/lazy.jsx`):

| Surface | Mounts | Shown while it loads |
|---|---|---|
| Settings dialog and its panes | on first opening, then stays mounted (`useLatch`) | nothing |
| Chat dock | with its dock window | the window's frame (`DockWindow`), body empty |
| Guide overlay (`guide.css`) | when a tour, offer or finish card first shows, then stays | nothing |
| Ctrl+P / Ctrl+Shift+P palette | on first opening, then stays | nothing |
| Import, Export, import review, Recently deleted, Report a problem | while open | nothing |
| Share popover | while open | nothing |
| Thread popover (comments) | while open | nothing |
| Properties popover (`editor/BlockProperties.jsx`, `blockProperties.css`) | while open | nothing |
| Margin cards (comments) | beside a PDF's page, a picture or a text file's code view with room and an open thread | nothing |
| Comments window | with its dock window | the window's frame (`DockWindow`), body empty |
| Files window (`explorer/FilesWindow.jsx` with `FileTree.jsx`, `fileTree.js` and `filesWindow.css`; App imports nothing of them, and its owners `useFilesWindow.js`, `useFilesTree.js`, `useDirectoryRows.js`, `directoryRows.js` and `workPaths.js` are small and in the App chunk) | with its dock window or its phone overlay; fetched at startup when it is open on a desktop, else on the View menu's hover | the window's frame (`DockWindow`), body empty |
| Inbox panel | while open | nothing |
| Background tasks panel (`tasks/TasksPanel.jsx`; its button and badge are `TasksTray.jsx`'s, in the `App` chunk) | while open | nothing |
| Paper metadata popover (`citations/MetadataPopover.jsx`, with its drafts, text check and requests; App keeps the record) | while open | nothing |
| Markup tool strip (`markup/MarkupToolbar.jsx`; the ink and markup layers stay in the `App` chunk) | while handwriting is open | nothing |
| Highlight review card (`pdf/HighlightReview.jsx`, a `lazySurface` of PdfViewer's; which card is open is `pdf/useHighlightReview.js`, on every PDF) | while a card is open | nothing |
| The MCP and device sign-in consent page (`auth/McpConsent.jsx`) and the standby page of a server that cannot open its library (`auth/StandbyPage.jsx`) | in place of the app, on `?gamma_oauth=` or `?gamma_device=`, or when the config read answers `STANDBY_ERROR` (`app/boot.js`) | the splash |
| A vault page's Edit the file (`vault/FileSourceDialog.jsx`) and an opened PDF's Add to library… (`vault/FolderPickerDialog.jsx`) | while open | nothing |
| The code view (`documents/viewers/TextViewer.jsx`, with `@codemirror/search` and `@codemirror/language-data`; each grammar a chunk of its own, fetched when a file of it opens; its marks, popup, Find row and margin layers, `textMarks.js`, `TextTip.jsx`, `FindPanel.jsx` and `TextOverlay.jsx`, come with it, and it imports nothing of pdf.js: the popup's frame is `shared/ui/TipFrame.jsx`, the marks' tools `pdf/MarkTools.jsx` and `pdf/selectionTip.js`, none of which loads it) and the picture, the player and the file pane (`documents/viewers/FileViews.jsx`) | with a page whose document is of their format (`documents/DocumentPane.jsx`); App fetches the chunk as the page starts to open (`preloadViewer`) | the pane's empty shell (`.docViewSkeleton`) |
| pdf.js and its worker | `loadPdfEngine()` in `pdf/PdfViewer.jsx`, awaited just before `getDocument` | the viewer's skeleton and status pill |
| The code highlighter (`highlight.js/lib/common`, its ~37 languages; 165 KB, 40 KB in Brotli) | through the one literal `import()` in `editor/codeHighlight.js` (`loadCodeHighlight`), asked for by the first fence that names a language; App preloads it with a deep-linked page's tree and once the library is idle | the code as plain text (the unknown language's fallback), coloured in place once it lands: the notes' and chat's code re-render through `useCodeHighlightReady`, the editor's code card refills its own code |
| The citation engine (`citations/cslCore.js` with citeproc and `cslAssets.js`; DOMPurify it shares with `shared/lib/svgSanitize.js`), and each bundled style and CSL locale as a raw chunk of its own (`import.meta.glob` with `?raw`), fetched the first time a render needs it | through the one literal `import("./cslCore.js")` in `citations/render.js`, which nothing else may bypass; `preloadCitations()` fetches it on pointer-enter or focus of what renders (the page and selection menus' citation rows, the highlight menu's Copy with citation), as the share popover or the metadata popover's Reference line opens, and as the Export dialog's Bibliography card is picked; `preloadStyle(id)` a style's XML as its row is hovered ([citations.md](citations.md#the-engine-behind-a-lazy-boundary)) | the surface's "Formatting…" or nothing; a copy waits inside its click (`copyPayload`) |
| The window's text recognition (`pdf/ocrTab.js` with tesseract.js and `pdf/ocrLoop.js`; 73 KB, 17 KB in Brotli), its worker script (111 KB, 28 KB) and its one core (`tesseract-core-simd-lstm.wasm.js`, 3.9 MB, 1.1 MB), the last two hashed assets fetched by the engine itself | when a scan's pages are first read in the window: `pdf/ocrRuns.js`, which is small and in the `App` chunk, imports it, through a loader its tests replace ([pdf_loading.md](pdf_loading.md#recognized-words)) | nothing: the Document menu's row and the task's row show the run |

Mermaid was already loaded this way (`shared/lib/mermaidRenderer.js`), and
so is the SVG diagrams' sanitizer (`shared/lib/svgSanitize.js` with
DOMPurify, which the citation engine's chunk shares): through the one
literal `import()` in `shared/ui/DiagramFigure.jsx`, with the first `svg`
fence drawn, the figure showing "Rendering diagram…" until it is in
([diagrams.md](diagrams.md#svg)).

The preload rule: no click waits on the network for a chunk, and the first
screen downloads only what it paints.

- A surface opened from a button is fetched when the pointer enters or focus
  reaches the button: the account button (Settings, Tours, Report a problem,
  and the View rows a phone shows there), the View menu (Import/Export, the
  AI Chat toggle and the Comments window), Share, Recently deleted, a
  comment control (a row's, the page title's: the thread popover), the
  Properties rows of the ⋮⋮ handle, tab, Home and highlight menus and the
  ⋮⋮ handle itself (the Properties popover), the Inbox's bell and its row in the phone's More sheet (the Inbox panel), the
  Background tasks button and its account-menu row (the tasks panel), the
  page header's ⓘ and its ⋯ row (the metadata popover), the viewer's pen
  button, its ⋯ row and a sheet's pen (the markup strip), and
  in the chat the buttons that open Settings: the setup card's tiles, an
  error card's fix, the connection check's Fix… (ChatDock is a chunk of its
  own, so App hands it `preloadSettings`). The import review is fetched
  while the Import dialog is open, since a picked file opens it already
  uploading. The palette has no button: it is fetched when the main thread
  is idle after the library is up, and so are the markup strip (a Pencil,
  a strip key or a tour opens it with no button) and the SVG sanitizer.
  The highlight review card is fetched once a PDF page shows a highlight
  to review. A command run from the palette (Share,
  Recently deleted, Block properties, Page properties) fetches its surface
  when it runs.
- A surface on the first screen is fetched with the startup requests: the
  chat dock on a desktop, the PDF engine when the address names a page, a
  share or a PDF, the thread popover when it names a thread. A PDF page
  opening fetches the margin cards with its tree (as it is asked for, when
  the library lists the page as a PDF; else as the tree lands), so they
  come with its threads.
  On the library the engine waits until the listing has been
  in for 1.5 s and the main thread is idle, so it is warm for the first PDF
  without competing with the library.
- What every page paints at first render stays in the `App` chunk: the
  block editor (BlockTree and CodeMirror; an empty page opens with its seed
  block in the editor), note rendering (react-markdown, rehype-raw and its
  parse5, KaTeX), the PDF viewer component, the ink and markup layers.
  What only some pages show once something is pressed is not: the markup
  strip, the highlight review card, an SVG diagram's sanitizer. Code
  colouring is not either: a fence shows its code as plain text until the
  highlighter is in, which needs no layout change.
- The `App` chunk itself is imported once the locale catalog is in
  (`main.jsx`), a round trip after the entry; the build puts a `modulepreload`
  for it and its stylesheet in the page's head (`preloadApp` in
  `vite.config.js`), so its bytes start arriving with the entry's.

Adding one: import the module only through `lazySurface` (one static import
anywhere in the `App` chunk's graph puts it back, and `npm run budget`
fails on that), and move the small exports App itself needs into a module
of their own, as
`settings/providerEditor.js`, `settings/workspaceRoles.js` and the
`settingsNavigation.js` / `settingsSearch.js` split did, and as
`chat/agentIcons.js` and `chat/agentActions.js` (the agent's icons and
what its calls changed, beside the chat's wording), `transfers/transferFormats.js`
(the formats, beside the dialogs' `transferDialog.js`),
`settings/storeNames.js`, `settings/SettingsKit.jsx` (the rows, beside
`DialogKit.jsx`'s dialogs and forms), `ink/InkLayer.jsx`'s `inkToolName`
and `app/boot.js`'s `STANDBY_ERROR` do. A surface that
used to stay mounted while closed mounts on first use and then stays, so its
state between openings is kept. CSS imported by a lazy module ships with its
chunk and is appended after the `App` CSS: check that none of its rules ties
with one that used to follow it. A chunk that cannot be fetched (a deploy
replaced the hashed files under an open tab) leaves the fallback in place
instead of unmounting the app; a reload fetches the new files. Sizes and
what each first screen downloads: [the bundle note](../research/bundle.md).

### The startup budget

`npm run budget` (`tools/bundleBudget.mjs`) reads a build: `frontend/dist`
after `npm run build`, or another with `--dist <dir>`. `check.yml`'s
frontend job runs it after the build, and the merge skill after its scratch
build. The startup graph is what `index.html` loads before App renders: its
module entry and its modulepreloads (the `App` chunk), followed through
their static imports, never through `import()`. Startup CSS is the head's
stylesheets. A file's Brotli bytes are its `.br` copy's size, which is what
the backend sends. It fails, one line per broken rule, when:

- `index.html` has other than one module entry.
- A module the source imports with a literal `import("…")` (each
  `lazySurface`, pdf.js, mermaid) has no chunk of its own, or its chunk is
  in the startup graph. `App` must be modulepreloaded instead.
- The build has other than one pdf.js worker.
- A measured file of 1 KB or more has no `.br` or no `.gz` copy
  (`precompress` in `vite.config.js`).
- Startup JS (Brotli and raw) or startup CSS (Brotli) is over its ceiling,
  or more than 20% under it.

The ceilings are in `frontend/tests/bundle-budget.json`, each with the date
it was set, the bytes it was set on and why. `npm run budget -- --reset
"<reason>"` sets every ceiling 10% over the build, rounded up to 1,000
bytes; figure names after the reason (`startupJsBrotli`, `startupJsRaw`,
`startupCssBrotli`) reset only those. It refuses a build that breaks one of
the other rules. A change that grows startup past a
ceiling takes something off the first screen, or raises the ceiling in the
same change with a reason that says what grew. A change that leaves a figure
more than 20% under its ceiling, which is about 12% under the build a reset
set it on, lowers it the same way, so the saving is kept. Raw bytes are gated
beside Brotli because the iPad and Android apps load the build from a server
on the device, where the download is free and parsing is not. The lazy
chunks' sizes, the pdf.js worker, the locale catalogs and the build's total
JS are printed, not gated. Chunks are found by Vite's default file names
(`[name]-[hash].js`), so a `chunkFileNames` or `manualChunks` setting makes
the lazy rule fail until the tool reads it. Why the ceilings sit where they
do: [the bundle note](../research/bundle.md#a-month-later-november-2026).

## New state

Built, like the lazy boundaries. A feature's new state, and the effects
that keep it, go into an owner module beside the feature, never into
`app/App.jsx`. The owner is a `use…` hook, as the `ink/` owners,
`comments/useComments.js`, `inbox/useInbox.js`, `vault/useVault.js` (a
page's synced-vault standing, its banner, the vault dialogs and, on the
desktop, the workspace's folder vaults and the tracking dialog) and
`explorer/useFolderTree.js` / `useSummaries.js` (a work folder's folder
view, its sort, open directories and rows, and the pages the listing
leaves out), `explorer/useWorkFolderActions.jsx` (what may be done with a
work folder's files and folders, the library requests and menu rows for
its files, and the computers that keep the synced folders), `explorer/useFilesWindow.js` (the
Files window's showing, open folders, keys' row, selection and the file
rows it hands App), `explorer/useFilesTree.js` with `useDirectoryRows.js`
(its directory reads, first slot and reveal: a second owner, since what it
needs of App — the page rows, the phone flag — is made after the known
rows the first feeds), `explorer/useFileSearch.js` (quick open's files,
QuickOpen's own), `comments/useInkThreads.js` (what a comment thread on
an ink group does to the ink) and `pdf/useHighlightWait.js` (what the PDF's
next press or selection is for while a note's ⊕ or a highlight waits for
one: a link, a new place, another passage) and `citations/useCitations.js`
(the account's citation style, language and Quick Copy format as they
apply here, the bibliography answers and every copy of a citation,
[citations.md](citations.md)) are. State that must
outlive a component, or be read outside React, is a store with listeners
that components read through `useSyncExternalStore` (`pdf/translateState.js`,
`recording/recorderStore.js`, `replay/playback.js`,
`settings/settingsReads.js`, and `citations/citationApi.js`, the account's
added styles, which the copies, Settings and the Export dialog share). App calls the owner and hands its commands on.

- **An owner is tested.** Its rules are a pure module with a node test,
  since the frontend has no component tests: `ink/stripState.js` under
  `useInkStrip.js`, `ink/inkSaver.js` under `useInkSave.js`,
  `inbox/inboxText.js` under `useInbox.js`, `vault/vaultState.js` under
  `useVault.js`, `explorer/knownPages.js` beside `useSummaries.js`,
  `explorer/workFolderActions.js` under `useWorkFolderActions.jsx`,
  `explorer/trackSelection.js` under `TrackDialog.jsx`,
  `explorer/directoryRows.js` under `useDirectoryRows.js`, `layoutKeeping`
  in `useFilesWindow.js`, `explorer/fileSearch.js` under
  `useFileSearch.js`, `pdf/highlightWait.js` under
  `useHighlightWait.js`, `ai/modelsSync.js` under `useAiModels.js` and
`citations/citeRules.js` under `useCitations.js`.
- **An owner is narrow.** It takes the few inputs it reads and returns
  state and stable commands. A hook that takes App's variables wholesale
  moves code without giving it an owner.
- **A fix adds no state to App.** A fix that needs one more value folds it
  into state that App or an owner already holds: a failed read is a field
  of that read's state, not a second flag. Or it takes out an App hook it
  makes unneeded.

`frontend/tests/appState.test.mjs` holds App to
`frontend/tests/app-state-baseline.json`, and `frontend/tools/appState.mjs`
does the counting (its commands below run from `frontend/`). It reads
`app/App.jsx` with its comments, strings and regex literals blanked, and
counts two things:

- **Hooks:** the calls of `useState`, `useReducer`, `useRef`, `useEffect`
  and `useLayoutEffect`, and of the shared helpers that each hold one state
  for their caller: `usePersistedState`, `usePersistedFlag` and `useCopied`.
  They are one sum, so moving a value from a state to a ref, or an effect
  into a handler's ref read, is net zero.
- **Code lines:** lines with code on them. Blank lines and comments, a JSX
  comment's braces included, cost nothing.

`useMemo` and `useCallback` are not counted. They are the glue a
composition root keeps, and often the fix itself: a new row prop needs a
stable identity ([Goal and current constraints](#goal-and-current-constraints)).
The shared helpers of the same kind are not counted either: `useStableActions`,
`useWheelPan` (a callback ref) and `useLatch`, the mount latch that
[a new lazy surface](#lazy-boundaries) takes. Nor are `useSyncExternalStore`
and the calls of owner hooks, `shared/`'s `useTextScale` among them, since
they are how App composes its owners. The tool prints the uncounted hooks
from React and `shared/` with their counts. A feature's own owner hooks are
not listed.

The test fails in four ways:

- **A hook from React or `shared/` that the tool does not list.** The tool
  reads named and default imports and calls on a namespace import, as
  `React.useId()` or `W.useToggle()`. Such a hook goes
  into the tool's `STATE` when it holds a value for its caller, as
  `useCopied` does, and into `INFO` when it is glue or a shared owner.
- **More hooks than the baseline.** The new state goes into an owner.
  `node tools/appState.mjs --list` prints every counted call with its line.
- **Fewer hooks than the baseline.** `node tools/appState.mjs --baseline`
  records the lower count in the same commit, so the next feature cannot
  spend it. The diff then shows App's progress.
- **More code lines than the ceiling.** The ceiling is the smallest size
  recorded plus 1,000 code lines. Move code out of App first, in a commit
  of its own: dead code, a view section, or a group of handlers into its
  feature's folder ([Proposed ownership](#proposed-ownership)).

`--baseline` never raises anything. While App holds more hooks than
recorded, it prints both counts, writes nothing and exits 1. It sets the
ceiling to the lower of the recorded one and the current size plus 1,000.
A hook newly counted is the one rise, and it is written into the
baseline's `hooks` by hand, in the commit that changes the list. With no
option the tool prints each hook's count (the uncounted ones too), the code
lines and the ceiling.

Only App is tracked (the tool's `FILES`). The other large components are
their feature's own home already and hold many small components, so a
per-file count would fail a subcomponent's local state. CI runs the test
only on the pull request to main, so a change to `app/App.jsx` runs it
locally ([test selection](debugging.md#local-changes-test-the-affected-modules)).

## Goal and current constraints

`frontend/src/app/App.jsx` still combines session checks,
library mutations, account preference synchronization, page loading and saving,
PDF state, AI provider state, dock geometry, and most workspace markup. So
every keystroke in a note renders App. The outliner's rows are memoized
(`BlockTree.jsx`). A keystroke is meant to re-render App and the edited row
only: `updateBlockTree` copies just the edited path; row callbacks get one
stable wrapper each (`makeStableActions`, `shared/lib/stableActions.js`);
rows read the tree through `lookupBlock` / `getTree`; `[[ref]]` labels are
resolved per tree change (`editor/refLabels.js`); the derived maps every
row takes keep their identity while they read the same
(`shared/lib/keepIfSame.js`). A row renders again for its own block, its
depth and its place among its siblings (`place`, `siblings`: what the
editing bar's move and indent buttons read from the tree's order). A new
row prop must follow that rule or every row renders again. No browser
profile has measured this yet
([research/performance.md](../research/performance.md)). The React Compiler
was tried on this code and compiles none of `LibraryApp`, `BlockRow` or
`BlockTree` ([research/react-19.md](../research/react-19.md)), so hand
memoization stays the rule until the state owners below exist. The pure
walks App runs for a key are timed and held to a budget in
`tests/perf/keystroke.perf.mjs`, through `app/treeDerived.js`, which holds
the memos' bodies while the memos stay in App
([debugging.md](debugging.md#performance-budgets)).

The goal is a small composition root with explicit state owners and commands.
Extraction should remove coupled responsibilities, not merely move long
sections into hooks that accept every variable from App. Keep the existing
React stack, URL formats, API contracts, and stored preference keys. Follow
the [block-centric model](block_centric.md): a page owns its block tree and
may carry a document (`properties.doc`, [documents.md](documents.md)).

## Proposed ownership

Paths below are relative to `frontend/src/`. The folders exist except
`app/preferences/` and `pages/`; the hooks and state owners in this table
are proposals, but for the `ink/` and `documents/` rows', which are built,
and the tab groups of the `workspace/` row.

| Module or area | Responsibility | Existing code to extract |
|---|---|---|
| `app/App.jsx` | Compose session gate, navigation, active page, library, and workspace shell | The final route/view decision and connections between features |
| `app/useSession.js` | Identity, login/logout, conflict detection, session refresh | `checkSession`, `doLogin`, `doGuestLogin`, session event listeners |
| `app/navigation.js`, `app/useNavigation.js` | Parse/build URLs, home/page transitions, link-jump back stack | `homeUrlFor`, initial query parsing, `openBlock`, `goHome`, `pushNav`, `goBackNav` orchestration |
| `app/preferences/` | Account-scoped tabs, recents, appearance, and reading positions | `pushPrefSoon`, `applyServerTabs`, read-position and recents synchronization |
| `pages/usePageSession.js` | Active page identity, tree, load state, and metadata updates | Page fields, `loadBlocksForBlock`, the data-loading portion of `openBlock` |
| `collaboration/` (existing: `usePageCollab.js`) | Queued writes, debounce, retries, explicit flush, unload handling — the live session hook `usePageCollab` ([collab.md](collab.md)); App keeps the transition effect and the remote-apply glue | `commit`, `flush`, `onRemoteOps` |
| `editor/` | Block editing, caret/focus, undo, and notes rendering | Existing editor files, `editTail`, notes-window markup and editor actions |
| `library/` | Listing derivation, selection, page/folder/label operations, and library UI | `pageBlocks` through `homeItems`, click handlers, filing, rename/move/delete, carousels |
| `explorer/` (built: `workFolders.js`, `workFolderActions.js`, `knownPages.js`, `trackSelection.js`, `useFolderTree.js`, `useSummaries.js`, `useWorkFolderActions.jsx`, `FolderTree.jsx`, `TrackDialog.jsx`, the trees' `TreeRow.jsx`, `useTree.js` and `fileTree.js`, the Files window's `useFilesWindow.js`, `useFilesTree.js`, `useDirectoryRows.js`, `directoryRows.js`, `FilesWindow.jsx`, `FileTree.jsx`, the path twin `workPaths.js`, quick open's `useFileSearch.js` and `fileSearch.js`, [work_folders.md](work_folders.md)) | Work folders: the rules a file and the folders of one follow, what the menus, drops and open page ask of them, Add to library, Remove from library and Save a copy, a directory's folder view as a tree read a page of rows at a time, the pages the listing does not carry, the tracking dialog; the Files window, a file's crumbs and path, quick open's files | Extracted: the rules (node-tested twins of the server's), what App asks of them (`workFolderActions.js`, node-tested), the commands and the menus' library rows (`useWorkFolderActions.jsx`), the trees' rows, keys and reads, the Files window's state; App merges the rows into `knownBlocks`, hands the folder view and the window's tree the library's row actions, mounts the window in its dock and gates its own menus and drops on the answers |
| `workspace/` (built: the tab groups, `tabLayout.js`, `TabGroups.jsx`, `PagePane.jsx`, [tab_groups.md](tab_groups.md); the dock arrangement itself is still App's) | Dock arrangement, visibility, panel sizes, drag geometry, and phone presentation; the open tabs' groups side by side | `moveWindow`, `startWindowDock`, `renderSlotGroup`, per-page layout snapshots |
| `documents/` (built: `pageDocument.js`, `documentView.js`, `viewers.js`, `codeLanguages.js`, `DocumentPane.jsx`, `viewerSurface.js`, `viewers/`, `formats.js`, [documents.md](documents.md)) | What a page carries and which viewer it shows: one rule for the live page and a tab group's (`documentView`), the registry of panes and what each brings to the frame (`viewers.js`), the pane that mounts the viewer it names, the viewers of its own (the code view, the picture, the player, the file pane) and the surface they take | Extracted: the viewer decision (App reads it as `docView` and its gates from `spec`, never a pane's id), the viewer switch, and the surface's memo and the viewer's report ref (`useViewerSurface`, stable closures over App's handlers); App keeps the PDF's and the notebook's render functions and their props |
| `pdf/` | Viewer controls, PDF/notes jumps, scroll restoration, translation, and snapshots | Existing viewer/translation files, `restorePdfScroll`, zoom and capture logic |
| `ink/` (built: `buildFence.js`, `useInkStrip.js`, `useInkLive.js`, `useInkSave.js` over `inkSaver.js`, `useInkSurfaces.js`, `useInkDocument.js`, `useInkStrokes.js`, `useInkSelection.js`, `useInkRuler.js`, `useInkZoom.js`, `useStripKeys.js`, `usePencil.js`) | The strip's tools, a page's ink edits and history, saving, the lasso and clipboard, ruler, zoom window, strip keys, Pencil | Extracted: the build fence; `inkUi` with its presets and commands; live co-drawing; `flushInk` and `scheduleInk` (the save as a node-tested factory); the ink by surface and `pasteTarget`; `applyInk`, the stroke history and the erasers; `handleInkStroke` and `handleInkStrokes`; the lasso selection, its actions and the clipboard; the ruler; the zoom window; the strip's key handler; the Pencil's gestures and haptics; their pure parts, node-tested (`stripState.js`, `inkHistory.js`, `inkEdits.js`, `selectionEdits.js`, `inkSurfaces.js`, `inkCommands.js`). App keeps the composition, the page tools, navigation, the chat half of Transcribe ([handwriting.md](handwriting.md) "Client") |
| `transfers/` | Upload/import/export operations | `uploadFiles`, format imports, backup transfer functions (the Background tasks store, tray and the job handlers in `useAppJobs.js` already live in `tasks/`) |
| `sharing/` | Share-link resolution/gates and owner share controls | `resolveShare`, `loadShareSettings`, invitation mutations (the popover itself, `SharePopover.jsx`, already lives here) |
| `settings/` | Settings panels and AI provider form/request state | Existing settings files plus the provider list, Test, usage and login-check handlers App still holds (the connect dialog's form, catalog and sign-in are already `useProviderEditor`) |
| `ai/` (built: `useAiModels.js`, `modelsSync.js`, `aiModels.js`, `modelMenu.js`, `ModelMenu.jsx`, [ai.md](ai.md#models-for-each-task)) | The account's models, each task's model and the favorites, and the one model menu | Done: App reads `aiInfo`, `modelFor` and the writes from `useAiModels` |
| `chat/` | Chat attachments and page-change notifications | `addBlockToChat`, `addHighlightToChat`, image selection, existing `ChatDock` |
| `shared/ui/`, `shared/lib/` | Reusable controls, API transport, and small shared functions | Menus, icons, selected parts of `shared/ui/Widgets.jsx` and `shared/lib/utils.js` |

Split the larger areas into focused files as their state owners emerge.
For example, library listing selectors, selection state, mutations, and
`LibraryView` should be separate; do not create one giant `useLibrary` hook.
Existing helpers such as `pageDocument`, `documentView` and `useBlockHistory`
remain the source of truth throughout the moves.

## Logic cleanup to do with the extraction

### 1. Navigation and page state

Currently `openBlock` fetches a subtree, sets many page fields, changes the
URL, restores dock ratios and zoom, updates tabs/recents, and triggers other
page work. `goHome`, share resolution, and attachment operations manage related
state in separate places.

Separate loading a page from choosing where to navigate. Parse route inputs
in one helper, preserving `src`/`url`, `block`/`page`, share, folder, category,
and unlabelled aliases. A page session owns the loaded page and tree; display
values derive from that page, with separate draft state only for edits that
can be cancelled. Commit a loaded page as one transition rather than scattering
identity, attachment, and title resets among callers.

Use a navigation generation or abort signal so an earlier request cannot
replace a page opened later. Cancel delayed dock/scroll restoration on page
changes. Keep the existing distinction between link-jump Back history and
ordinary tab/library navigation.

### 2. Saving and undo

Keep `useBlockHistory` as the one undo stack per page. Page loads, collapse,
and edit-mode changes must retain their existing treatment; maintain caret
restoration and typing groups.

The existing `collaboration/collabSession.js` already serializes op batches
per page and retains pending page sessions across navigation. The module tests
cover navigating during a slow save and retrying failed batches. Preserve `flush`
and `hasPending`, the current typing/structural debounce policy (350/80 ms),
and immediate commits where requested. Audit account changes and callers such
as cross-page block moves before extracting more state: they must await the
required write before reparenting or fetching replacement data.

Navigation can render the next page while the old page's queue finishes, but
must not discard the old queue. Failed saves must remain identifiable and
retryable. Share-edit saves retain scoped access; read-only shares never queue
writes. Keep unload saving best-effort and do not claim it guarantees delivery.

### 3. Dock arrangement

Layout is currently split between `layout`, collapse/visibility flags,
`pageLayoutsRef`, panel handles, `openBlock`, and drag/render functions.
Create one layout state model with pure operations: move, collapse, toggle
visibility, snapshot, and restore. Validate persisted data: known window IDs,
valid slots, arrays, and no duplicates. Keep existing storage keys and migrate
values on read where needed.

Put pointer geometry in a small DOM adapter that emits layout commands.
`pointercancel` should clear the drag preview without committing a move;
currently it shares the drop handler. Preview and drop must use the same target
calculation. Keep collapsed headers outside percentage-sized panels, preserve
window order, and restore ratios only when the target panel structure exists.
Make all retry timers cancellable on navigation and unmount.

Done of this so far: a fourth window (Files) joined through tables rather
than another branch per site (the grip anchors' `GRIP_GUIDE`, the
fold-forget effect's table of hidden flags), and a page's saved layout keeps
a window whose place is the browser's where it is (`layoutKeeping`, with its
fold); `windowFrame` and `renderWindow` still branch on the id, and the
rest of this section is open.

Phone overlays should derive from the same visible-window model while retaining
the desktop arrangement for the switch back to a wider viewport. Preserve
notes in the center for pages without a document pane (`documentView`'s
`center`) and layout inheritance for pages without a saved arrangement.

### 4. Preference synchronization

Centralize scheduling, cancellation, account checks, and error handling, while
keeping each preference's merge policy explicit. Tabs and recents use server
state with their existing local rules; reading positions and snapshots merge
per page. Do not force all of them through one generic merge algorithm.

Capture account identity when scheduling a write, and reject stale responses
after an account change. Move side effects out of React state-updater functions
so updater replay cannot issue duplicate writes. Put browser preference
declarations in `PREFS` (`app/prefDefs.js`), including the home sort/kind/layout declarations
currently scattered through App, retaining legacy key migration.

### 5. Library, providers, and shared UI

Extract pure selectors for folder/label rollups, sorting, search dimming, and
visible slices. Keep one command path for operations invoked by cards, menus,
drag/drop, and keyboard shortcuts. Preserve folder refinement rules and the
ordering of folder-chat moves before folder navigation changes.

The AI connect dialog's drafts, busy/error state, catalog requests and OAuth
sign-in live in the settings feature (`useProviderEditor`,
`settings/providerEditor.js`), and the models each task uses in
`ai/useAiModels.js`. App still holds the provider list, the Test and Usage
results and the login check.

Split `shared/ui/Widgets.jsx` by ownership: generic controls stay shared;
workspace docks (`DockWindow`) and chat/editor rendering
(`ChatMarkdown`, `GammaLinkCard`, `BlockDropIndicator`) belong with their
feature. The transfer dialogs already live in `transfers/`, and the tab
strip (`OpenTabs`) in `workspace/`.
The colour palette is `shared/model/palette.js` (its React context
`shared/ui/paletteContext.js`) and the zoom limits are
`shared/model/zoom.js`, so neither the block editor nor the notebook viewer
imports the PDF viewer for constants. Split `shared/lib/utils.js` into API transport and
domain helpers as actual consumers are moved; avoid another catch-all folder.

## Implementation order

1. **Establish behavioral checks.** Cover fast page switching after an edit,
   failed saves across two pages, cross-page block moves, undo/caret behavior,
   account switches with pending preference writes, and dock restore/cancel.
   Use deterministic unit tests for queues and pure layout operations; browser
   checks exercise the user flows. Keep this separate from mechanical moves.
2. **Extract leaf modules and view sections.** Move settings/provider form
   logic (done: `useProviderEditor`), library selectors, URL helpers, and
   reusable UI. Extract `LibraryView`, `NotesPane`, `WorkspaceTopbar`, and
   feature dialogs with narrow inputs and command callbacks. These are
   manageable initial changes with clear owners.
3. **Extract dock state and rendering.** Add the layout model, drag adapter,
   `DockSlot`, and phone shell. Implement validation/cancellation corrections
   with the corresponding checks. Keep PDF scroll restoration separate from
   dock geometry.
4. **Extract page saving, then navigation.** Establish the page/account save
   queues before moving the page lifecycle. Then introduce the page session,
   navigation commands, and generation-guarded restoration.
5. **Extract sync and longer operations.** Move account preference sync,
   transfers, sharing, metadata, and chat integration into their owners. Features
   communicate via explicit callbacks such as `onPageChanged` and
   `onTransferUpdated`, not an application-wide bag of setters.
6. **Finish the composition root and styles.** Done so far: App lives in
   `app/`, library and settings CSS are colocated, and `main.jsx` keeps the
   stylesheet order. Reduce App's responsibilities further and split the
   remaining shared styles only when cascade interactions can be checked.

Each stage should build and remain usable on its own. Keep file moves and
behavior corrections distinguishable in the diff. No router library, global
state dependency, API redesign, or backend package reorganization is needed
for this work.

## Validation and documentation

- Build the frontend after each stage; use targeted behavioral tests for the
  changed owner rather than a test that only repeats its implementation.
- Exercise home folders/labels/pins, page creation, PDF and notes editing,
  sharing, import/export, tabs/Back, and phone/desktop layout as relevant.
- For save changes, verify two pages cannot overwrite each other's queued
  data, retries preserve newer edits, and stale account work cannot write.
- For layout changes, verify resize ratios, drag/reorder/cancel, collapsed
  headers, inherited/per-page layouts, and notes-only pages.
- For navigation, verify rapid A → B → C transitions leave C active, preserve
  A's edits, and never apply A/B's scroll or layout to C.
- Update `frontend/src/README.md`, `frontend/README.md`, `docs/dev/README.md`, and the
  relevant `docs/dev/` topic files as each owner moves. Mark completed stages
  here so proposed paths are never mistaken for the implemented layout.

Completion means App only composes the session/view and feature boundaries;
it does not implement save queues, provider forms, folder mutations, or
pointer geometry. A few hundred lines is a useful direction, not a line-count
target that justifies hiding complexity in a replacement giant hook.
