# Repository layout and assets

The deployable applications stay at the repository root. Docker, the local
launcher, and desktop release workflows use these locations.

| Location | Owns |
|---|---|
| `backend/gamma/` | FastAPI application, routers, and backend logic |
| `backend/tests/` | Backend tests using temporary data directories; `test_perf.py` the server's timing budgets, marked `perf` and run only with `-m perf` ([debugging.md](debugging.md#performance-budgets)) |
| `frontend/tests/` | `node --test` tests of the pure modules; `e2e/` the Playwright browser suite (`npm run e2e`, [debugging.md](debugging.md)); `perf/` the timing budgets of the pure hot paths (`npm run test:perf`, [debugging.md](debugging.md#performance-budgets)); `bench/` scripts that time a change before and after, against another copy of the modules |
| `tests/shared/` | JSON cases for rules mirrored between backend and frontend (search normalization, published pages' slugs and page hosts, the ink and text merges, text boxes, pictures, notebook paper, block kinds, item types, colours, share-link names, person colours, the chat's passage budget, what a page carries, a file's format by its name, sibling keys, pasted math, the AI models' task resolution, usage sums and keyless connections, the mirror's tree rules), read by both test suites (the mirror's tree rules and the text merge by the backend's alone, the held pen shape by the node and native suites alone; `test_shared_fixtures.py` checks every other file has a reader on each side) |
| `tests/testrun.py` | What a pytest run does about its temp files and its stalls, shared by the server's and the account server's suites ([debugging.md](debugging.md#what-a-run-leaves-behind)). |
| `frontend/src/` | React code grouped by function (`editor/`, `pdf/`, `settings/`, etc.), orchestration in `app/`, reused code/assets in `shared/`; [source map](../../frontend/src/README.md) |
| `frontend/public/` | Files copied as-is into the frontend build |
| `cloud/` | The Gamma Cloud account server (`gammacloud` package, `manage.py`, `tests/`, its own Dockerfile and requirements); imports nothing from `backend/` ([cloud_accounts.md](cloud_accounts.md)) |
| `desktop/` | Electron shell and desktop packaging |
| `ipad/` | The native iPad app: a Swift shell over the web app with a native Pencil layer, and the Gamma server inside it (CPython 3.13 for iOS; its entry and pins are `backend/gamma_mobile.py` and `backend/requirements-mobile.txt`, shared with the Android app; `scripts/build-python.sh` the bundle's Python, wheels and web app, all generated and ignored); XcodeGen project ([ipad/README.md](../../ipad/README.md), [ipad.md](ipad.md)) |
| `android/` | The Android app: a Kotlin shell over the web app with a native pen layer for any stylus, and the Gamma server inside it on Chaquopy's CPython 3.13 (the same entry and pins as the iPad's); a Gradle project whose build takes `backend/`, the built web app and `desktop/ui/` from the repository. `app/src/main/` the app, `app/src/test/` the JVM tests, `app/src/androidTest/` the device tests, `store/` the Play listing art (generated) ([android/README.md](../../android/README.md), [android.md](android.md)) |
| `extension/` | Browser connector, loaded unpacked without a build step; `scripts/zip.sh` makes the zip a release attaches and the Chrome Web Store takes, which `desktop.yml` and `check.yml` both run |
| `sites/` | The gammapdf.com website: static pages deployed as a Cloudflare Worker; its build copies the branding, badges, demos and screenshot from `docs/assets/` and the Inter font from `desktop/ui/fonts/`, shows `docker-compose.yml.example` on the front page, and renders the user guide, the design pages, the privacy policy, the terms and the account-deletion page (`DELETE_ACCOUNT.md`) as pages ([sites/README.md](../../sites/README.md)) |
| `docs/dev/` | Architecture, implementation notes, and plans |
| `docs/research/` | Design research: surveys, findings, and the reasoning behind chosen shapes |
| `docs/user_guide/` | The user guide (`user_guide.md`), the Help topics on one page (`help.md`) and the clips both show (`clips/`), the last two generated from the app's clips and topics by `npm run help-clips` ([help.md](help.md)); published at gammapdf.com/docs |
| `docs/design/` | How Gamma is designed, for users and as a reference: the look, the interaction rules, the data model, the library, sync, the AI, the architecture; published at gammapdf.com/docs/design. `assets/` holds the colour and file-icon sheets `frontend/tools/designSheets.mjs` draws |
| `docs/assets/` | Documentation images and animations |
| `tools/readme-media/` | README capture scripts, renderers, and recording recipes |
| `design/brand/` | Authoritative Gamma artwork, variant guidance and output provenance |
| `design/posters/` | A4 posters for print and the web, one HTML page each, rendered to PDF and PNG by `tools/posters/render.mjs` ([README](../../design/posters/README.md)) |
| `tools/branding/` | Unified asset generation and consistency checks; README and Store layout recipes |
| `tools/check_doc_links.mjs` | Every relative link and `#anchor` of the tracked Markdown, checked against the files and headings by GitHub's ids, Node's built-ins only (`node tools/check_doc_links.mjs [files]`); the website's `--strict` build checks only the pages it renders ([debugging.md](debugging.md#local-changes-test-the-affected-modules)) |
| `tools/check_mobile_pins.sh` | Resolves every pin of `backend/requirements-mobile.txt` for the iPad's and Android's platforms, installing nothing; `check.yml`'s `mobile-pins` job runs it ([ipad.md](ipad.md#the-wheels)) |
| `tools/*codex*`, `tools/*dsh*`, `tools/*plugins*` | Assistant plugin (Codex, Claude Code, DeepSeek Harness) packaging, release and installer scripts with their unit tests; `codex-plugin.yml` runs them and `desktop.yml` builds the release assets |
| `plugins/gamma/` | The assistant plugin source: the `gamma` skill, its `.codex-plugin/` and `.claude-plugin/` manifests, and the DeepSeek Harness layer (`dsh-gamma.js`, `cordis.patch.yml`) |
| `artifacts/` | Ignored local sources and outputs; [retention guide](../../artifacts/README.md) |
| `data/` | Ignored runtime databases and uploads, controlled by `GAMMA_DATA_DIR` |

Desktop-specific developer documentation remains in `desktop/docs/`.
The [frontend refactor plan](frontend-refactor.md) covers what remains of the
App.jsx decomposition.

## Documentation conventions

The [developer guide](README.md) indexes shared architecture and topic docs.
Keep implementation details in the relevant `docs/dev/` file, and surveys and
design rationale in [research notes](../research/README.md). Label plans and
dated inventories so they are not mistaken for the current implementation.
The root `CLAUDE.md` is an ignored local guide for machine setup and general
working rules; shared project documentation belongs here. Code, comments,
docs and commit messages are in English, whatever language a request was
written in.

One file per topic. `docs/dev/` files are named in snake_case
(`frontend-refactor.md` and `ui-design.md` keep their older names because
source comments cite them), research notes in kebab-case. Source comments cite
a doc by its path and section title, so a renamed file or heading needs a
search of the code as well as of the docs. When a topic outgrows its file,
move the section into a file of its own, leave a short pointer behind, and
add its row to the developer guide ([translation.md](translation.md),
[chat_history.md](chat_history.md) and [pdf_typesetting.md](pdf_typesetting.md)
are such files). When a plan or a research gap is built, describe the
mechanics in the topic doc and mark the plan or note with one clause; the
[research index](../research/README.md) keeps what each note still leaves open.

A doc describes the code as it is. A section about a feature that was
removed, an implementation that was replaced, or a plan that was dropped
is deleted, not marked as old: git keeps the history. A built plan keeps
only its open steps. A research note keeps its survey and the reasoning
behind the shape chosen, and loses any sentence about Gamma that is no
longer true. The `cleanup` skill does this for the docs its range touches;
the `audit-docs` skill patrols the rest, a few files a run
([workflow.md](workflow.md#patrols)).

The user guide is also a page of gammapdf.com (`/docs/`), rendered from its
file by the website build on every push to `main`
([sites/README.md](../../sites/README.md)), and so are the design pages
(`/docs/design/`); `docs/dev/` and `docs/research/` stay on GitHub, where a
link from the guide or a design page to them lands.

The [design pages](../design/README.md) explain how Gamma is designed and
why, for people who use it: the models, the rules and the reasoning, in
the user guide's plain words. Each leads with what a user can count on
and the idea behind it, stays brief on the rest, states a rule rather than
its mechanics, and ends by linking the `docs/dev/` and `docs/research/`
files that hold those. A model with parts and arrows is a `mermaid` fence,
which GitHub draws and the site draws at build time: give it an
`accTitle`, define each node before the edges that use it, prefer
flowcharts and sequence diagrams, and keep it within the column (the
site's strict build fails a diagram wider than 720px). A `text` fence is
for a picture made of characters, such as a file tree. GitHub's
`> [!NOTE]` and `> [!IMPORTANT]` set off what a page promises
([sites/README.md](../../sites/README.md#what-the-build-does)). A
change to a rule a design page states updates that page in the same
commit, as it does the topic doc. A design page names a number only where
the number is the design (30 days in Recently deleted), not a tunable
default. Its pictures of the themes, the palette and the file icons are drawn from
the tokens, `palette.js` and `fileIcons.js` (`node tools/designSheets.mjs`
in `frontend/`),
and `tests/themes.test.mjs` fails while they are out of date. Link between
documents with relative paths to the `.md` files and use GitHub's heading
anchors; the build turns those into site links and leaves a link to any other
file in the repository pointing at GitHub. A link or anchor that resolves to
nothing fails the site's check, so a renamed heading needs its links updated.

The root README is for users: plain headings without emoji or icons, "Read
from any place" first, pictures linked to the matching section of the
[user guide](../user_guide/user_guide.md), and a "→ Guide:" line per feature section.
Keep its copy consistent with the website and Store listing. Typed text in
generated illustrations uses `branding.typewriter()`; see the
[branding workflow](../../tools/branding/README.md).

## Asset ownership

| Location | Contents and consumers |
|---|---|
| `docs/assets/branding/` | Generated Gamma PDF logo, hero SVG/PNG pairs and README illustrations; edit sources in `design/brand/` and `tools/branding/` |
| `docs/assets/badges/` | Store badges kept as files, used by the README, the website and the release notes: Apple's *Download on the Mac App Store* (`mac-app-store.svg`, exactly as Apple's marketing guidelines publish it, which allow no change) and Google's *Available in the Chrome Web Store* badge (unmodified, only resized); the Microsoft Store badge is linked from Microsoft. Two are drawn here in the Microsoft badge's frame and size, for distribution with no badge of its own: `testflight-ipad.svg` with Apple's logo, and `android-apk.svg`, the APK on GitHub Releases, with the Android robot (both from simple-icons; the robot is Google's, CC BY 3.0). Google Play's own badge replaces the APK's only once the app is public there |
| `docs/assets/demos/` | README demos as small animated WebP images |
| `docs/assets/screenshots/` | Documentation stills |
| `backend/gamma/onboarding/welcome.md` | The seeded Welcome page ([onboarding.md](onboarding.md)); Docker copies it with `gamma/`, the desktop freeze adds it with `--add-data` |
| `backend/tessdata/` | The text recognition models, `eng`, `fra` and `deu.traineddata` from tessdata_fast (gamma/ocr_engine.py, [documents.md](documents.md#recognized-text)), with their `LICENSE` (Apache-2.0), a `README.md` naming the repository, the commit, each file's size and SHA-256 (`test_ocr_engine.py` checks them; `.gitattributes` marks `*.traineddata` binary, so git never converts their line endings) and a `NOTICE` carrying the notices of Tesseract, Leptonica and the libraries the tesserocr wheels bundle, and of tesseract.js and tesseract.js-core with what their worker and core bundle (the window's engine, below). Kept beside the gamma package, not in it, so the Docker image's code layer does not carry them: Docker copies the folder to `/app/tessdata` in a layer of its own (`GAMMA_TESSDATA_DIR`), the desktop freeze adds it as `tessdata` with `--add-data` and `--copy-metadata tesserocr` for the Windows wheel's licence files ([desktop/docs/architecture.md](../../desktop/docs/architecture.md)). The apps carry it beside their `gamma/`, 6.8 MB (Android's Chaquopy source set, about 3.4 MB in the APK; the iPad's `build-python.sh`), and their server sends the models to the window that reads the pages ([android.md](android.md#what-runs), [ipad.md](ipad.md#what-runs)) |
| `tesseract.js/dist/worker.min.js`, `tesseract.js-core/tesseract-core-simd-lstm.wasm.js` (npm, both pinned at 7.0.0) | The window's text recognition engine: imported with `?url` by `pdf/ocrTab.js`, so the build ships them as content-hashed files under `/assets/` and tesseract.js fetches nothing from a CDN; only this one core of the package's builds is shipped. Apache-2.0; their notices, and those of the libraries the worker and the core bundle, are in `backend/tessdata/NOTICE`, which ships wherever the models are served ([pdf_loading.md](pdf_loading.md#recognized-words)) |
| `backend/gamma/zotero_schema.json` | Zotero's item types, their fields and creator types, the part of `https://api.zotero.org/schema` a Zotero link's field mapping reads (`gamma/zotero_fields.py`, whose docstring says how to refresh it; [zotero_sync.md](zotero_sync.md#merging)); Docker and the iPad bundle copy it with `gamma/`, the desktop freeze adds it with `--add-data` |
| `frontend/public/media/icons/` | Favicon, served at `/media/icons/favicon.svg` |
| `frontend/public/media/gamma-scene-light.svg` | The demo server's landing picture: a generated crop of the hero composition |
| `desktop/assets/icon.png` | Electron window and installer icon |
| `desktop/assets/icons/` | The Linux `.deb`'s icon set, 16 to 512 px (the icon theme has no 1024 px size) |
| `desktop/assets/entitlements.mac.plist` | macOS signing entitlements |
| `desktop/assets/appx/` | Microsoft Store package tiles, splash screens, and scale variants |
| `desktop/assets/store/` | Store listing artwork and listing text |
| `desktop/ui/tokens.css`, `desktop/ui/fonts/` | The shell's committed copies of the design tokens and the Latin Inter file; `npm run copy-tokens` in `frontend/` refreshes them ([ui-design.md](ui-design.md#the-desktop-shell-and-the-extension)), and the website's build copies the Inter file from here |
| `extension/assets/icons/` | Connector toolbar, manifest, and notification icons |
| `extension/tokens.css`, `extension/fonts/` | The Connector's committed copies of the same tokens and font, refreshed by the same command |
| `android/app/src/main/res/mipmap-*/`, `mipmap-anydpi/`, `values/ic_launcher_background.xml` | The Android app's adaptive launcher icon, generated from the mark ([brand guide](../../design/brand/README.md)); hand-made pictures belong in vector-drawable XML, since the branding check treats every PNG or SVG under `res/` as brand output |
| `android/store/` | The Play Store icon and feature graphic, generated as well; Play screenshots belong elsewhere |

Keep generated assets with their consumer so the frontend build and the extension
archive remain self-contained. Edit authoritative brand sources in
[`design/brand/`](../../design/brand/README.md), then run
`node tools/branding/build.mjs`; `--check` validates all published copies in CI.
All marks derive from `design/brand/marks/favicon.svg`; the desktop, plugin, MCP,
extension and Android PNGs are rendered from this same source, with grayscale disabled
connector variants. The managed folders the check scans for unregistered
assets include the Android app's `res/` and `store/`. React SVG components in `frontend/src/shared/ui/Icons.jsx`
and inline shell glyphs remain source code; they are not duplicate image files
to move into a media directory.

The frontend's `/assets/` URL namespace belongs to Vite's generated,
content-hashed bundles. The backend sends those files with an immutable,
one-year cache policy. Unversioned public files belong under `/media/`, sent
`no-cache` with a real `304` on revalidation (`gamma/app.py`) — the favicon,
the web app manifest and the home-screen icons ([ipad.md](ipad.md)).

The static route explicitly sets MIME types for HTML, CSS, JavaScript (`.js`
and `.mjs`), the web manifest and WOFF2 fonts. These must not depend on the
host's MIME table: Windows registry entries can label `.mjs` as `text/plain`,
which browsers refuse to execute as a module. Both desktop sidecars and
Docker use this route. `backend/tests/test_static.py` covers incorrect OS
mappings for hashed assets, public files and the SPA fallback.

The pdf.js worker is one of those hashed assets: `frontend/src/pdf/PdfViewer.jsx`
imports `pdfjs-dist/legacy/build/pdf.worker.min.mjs?url`, so it is always the
installed package's legacy build and is cached like the bundle. Nothing to
copy or check when `pdfjs-dist` is upgraded. Its data files, the CMaps and
the standard fonts' data, are copied from the installed package into the build
under `assets/pdfjs-<version>/` by the `pdfjsData` plugin in
`frontend/vite.config.js`, so they follow an upgrade too
([pdf_loading.md](pdf_loading.md)).
The worker URL carries a stable `?mime=js` query, so a browser holding an
immutable copy of the worker under a wrong MIME type (from an older server)
fetches it again.

## Desktop inputs and outputs

`desktop/electron-builder.cjs` explicitly sets `directories.buildResources`
to `assets`. This lets the packager discover `assets/appx/` and the app icon.
Its application file list includes `assets/icon.png` for the Electron window;
Store artwork and signing inputs do not need to ship inside the application.

`npm run store-art` runs the unified `tools/branding/build.mjs` generator,
which refreshes all brand outputs, including `desktop/assets/store/` and
`desktop/assets/appx/`. It uses the frontend's locked Playwright/Chromium, Python 3,
and the hero's system font stack; generation works offline. See the
[brand guide](../../design/brand/README.md).

Generated PyInstaller intermediates remain under `desktop/build/`; frozen
servers, installers, Microsoft Store packages and Mac App Store packages go
into `dist-backend/`, `dist/`, `dist-store/` and `dist-mas/`, respectively.
These outputs are ignored. Do not delete
`desktop/assets/` as build cleanup.

## Updating documentation media

The recording instructions and helpers live in [tools/readme-media/](../../tools/readme-media/README.md).
`.claude/skills/readme-media/SKILL.md` is a short entry point to that workflow.
Published assets live in `docs/assets/demos/` and `docs/assets/screenshots/`;
raw captures, workspace exports and QA frames stay in ignored `artifacts/readme-media/`.
Keep the README's
relative image links in sync when renaming media. Existing user-authored links
are not rewritten.
