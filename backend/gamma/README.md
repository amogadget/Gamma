# gamma/

The backend package. `app.py` assembles the middleware + routers and serves the built frontend.

```
# Configuration, storage and upgrades
config.py          env config
server_settings.py storage limits admins edit at runtime, and their enforcement
server_options.py  the server options of Settings once environment variables: guests at once, lookups, the model catalog, the vault's keep limit, shared search services
db.py              schemas, SCHEMA_VERSION, per-workspace DB paths, the connect helpers (closed by their with block), account id ↔ name, user prefs
db_maintenance.py  SQLite upkeep on the app's every() loop: idle connections closed, a grown WAL truncated, PRAGMA optimize
migrations.py      versioned data-directory upgrades (snapshot, numbered steps)
backups.py         server backups: snapshots under backups/ (create, zip, delete, restore)
backup_schedule.py named backup tasks: UTC cron, per-task retention, OS locking, an optional copy to the bucket and to Google Drive
backup_store.py    what a backup store is: the Store interface every store's client shares, its two errors, the key rule
snapshot_copies.py the backup tasks' snapshots copied to a store (DESTINATIONS: the bucket, Google Drive, OneDrive): copied, pruned, listed, fetched
offsite.py         the bucket's settings, and the environment's off-site rounds of the databases and uploads (s3.py)
cloud_http.py      the clouds' HTTP: one transport, retries and pauses, how a refusal reads, CloudError
cloud_oauth.py     OAuth for the clouds: device flow, the sign-in page with PKCE, refresh (rotated), revoke
cloud_account.py   the server's cloud connections (CLOUDS, ACCOUNTS): connect by code or page, poll, the folder, Test, disconnect
gdrive.py          Google Drive: how to sign in to Google, and a folder of My Drive as a backup store (drive.file)
onedrive.py        OneDrive: how to sign in to Microsoft, and a folder of it as a backup store (Microsoft Graph)
proxy_settings.py  the server's network proxy setting: stored, checked, the admin API's view, the Test (docs/dev/network_proxy.md)
ws_backup.py       one workspace's backup zip: export, restore, stored snapshots, a deleted workspace's final copy
integrity.py       PRAGMA quick_check of a database; the latest failure per file (the db-damage notice)
normalize.py       content normalization of a workspace's files (migration + restore)

# Accounts, workspaces and sign-in
workspaces.py      workspaces + memberships (roles, billing, personal workspace)
auth.py            session middleware → request.state.user_id / user (read in a worker thread); request → workspace / share
guests.py          guest accounts: throwaway accounts that keep nothing (docs/dev/guests.md)
cloud_auth.py      Sign in with Gamma Cloud: an OpenID Connect client of cloud/, a verified identity → a session
shares.py          a share's invitations by Gamma Cloud username, and the Inbox item a share sends (docs/dev/cloud_accounts.md)
join_requests.py   Gamma Cloud accounts asking to join under the `invited` policy (docs/dev/cloud_accounts.md "Requests to join")
cloud_sync.py      what a linked account's cloud grant does: the hourly grant check, the profile sync, the server list
email_invites.py   invitations by e-mail to this server, a workspace or a share: mailed by the account server, claimed by the sign-in through the link
hosted.py          a hosted container (GAMMA_HOSTED=1) learns its plan's limits from the account server
integrations.py    revocable read / write tokens per account and workspace (MCP, the HTTP API, mirrors)
seed.py            workspace file creation, the Welcome page and Sketchbook new accounts start with, first admin
sketchbook.py      the seeded Sketchbook notebook, its cartoon sheets drawn as code (docs/dev/onboarding.md)
onboarding/        welcome.md, the seeded Welcome page (docs/dev/onboarding.md)

# Blocks, collaboration and sync
blocks_store.py    block tree helpers: subtrees, the change log (touch_page), the folder and label trees
ops.py             block operations: THE write path for a page's blocks
textmerge.py       three-way merge of one block's text (ops.py `set` with `base`)
collab.py          live rooms: who is on a page, the fan-out of applied operations
comments.py        comments: threads on a note, a page or a highlight, following their blocks (docs/dev/comments.md)
agents.py          who an agent is: its id, kind, name and computer, the agent a request or a token writes as, a block's stamp (docs/dev/comments.md "Who wrote a comment")
inbox.py           each account's Inbox: mentions, replies, resolves, shares, invitations and requests to join, settled when read (docs/dev/comments.md)
sync_tree.py       a page's tree as a flat snapshot, and the ops between two (the mirror's pure half)
sync_engine.py     mirrors: a local workspace kept in step with one on another Gamma server (docs/dev/mirror.md)
sync_clock.py      the sync engines' clock: when each linked workspace gets a round, and their users.db rows (LinkTable)
publish.py         publishing a page to the free share host (docs/dev/mirror.md "Publishing")
folder_links.py    synced vaults: the links' rows, making, changing and removing one, the tick and the hot loop (docs/dev/synced_vaults.md)
vault/             the vault engine: a folder of Gamma and a directory kept in step (docs/dev/synced_vaults.md)
vault/sync.py      a vault's rounds: sync, sync_page, the whole round (run: open, push, then pull)
vault/round.py     one round's state and the steps its parts share: Round, Read, a note's Base
vault/journal.py   what a round that died left in the journal, settled
vault/push.py      push: the scan against the rows, the guard, directories renamed, files moved and removed
vault/pages.py     a changed or new file into its page: a note merged, a document read in place, a new page
vault/pull.py      pull: Gamma's changes onto the disk
vault/kinds.py     the class registry: what a file is to a vault by its name (notes, pdf, picture; in a work folder file, any other format as a page), and what a round does with each class
vault/remote.py    what a round reads and writes Gamma through, shared by both remotes: Page, Info, Layout, Edit, the refusals, remote_for
vault/local_remote.py  LocalRemote: this server's workspace, in-process
vault/http_remote.py   HttpRemote: a folder on another Gamma server, over HTTP with the link's token
vault/disk.py      the directory as files: the marker, the scan, the evidence of a move, the writes, the trash
vault/store.py     vaults.db's rows of a vault: the bases, the journal, tombstones, directories, history
vault/merge.py     the three-way merge of a note changed on disk
vault/links.py     links, pictures and highlights, block by block, between the file's text and Gamma's
vault/upgrade.py   a folder kept on disk before synced vaults, taken onto the engine
md_lens.py         the lens between a Markdown file and a page's blocks
linked_files.py    files read where they are on this computer: a vault's PDFs, Opened files, the follow worker
documents/         a page's document (docs/dev/documents.md): formats (the format registry), model (the stored shape and its view), text (a document's text for the index and the chat), text_anchors (a text file's highlight ranges placed again after it changes, docs/dev/highlight_relocation.md "Text files")
work_folders/      a work folder's rules: the library switch, the op rule, .gammaignore, the tracking dialog, the takeover, its Detach (detach), a file's path in it (paths), files found by name or path (file_search) (docs/dev/work_folders.md)
annotations/       the highlights and comment threads of a page, a folder or the library as entries an agent reads and answers, the writing tools' hand (hand: a comment, a reply, a resolve, a highlight as an agent) and their places (places: a PDF quote, a text file's lines, a note, the page), the annotation files a work folder or a followed file writes on disk (docs/dev/annotations.md)
zotero_sync.py     Zotero links: a personal workspace kept in step with a Zotero library (docs/dev/zotero_sync.md): the registry, the round, conflicts, the clock
zotero_sync_rows.py    what the engine's parts share: the link's row, the round's state, pages.db rows, conflict rows and log lines
zotero_sync_reads.py   what a round's units read of both sides: a page, the projections compared, Zotero's objects read ahead
zotero_sync_items.py   an item's unit: the record, tags, collections and trash, with its page
zotero_sync_pdfs.py    an item's PDF and a file's own unit: downloads, uploads, kept copies, Zotero's full storage
zotero_sync_blocks.py  an item's notes and annotations, riding on its unit
zotero_sync_pages.py   a Gamma page's unit: a paper made an item, a standalone PDF given a parent item
zotero_sync_folders.py collections ↔ folders, one pass before the units
zotero_sync_gone.py    the items Zotero removed for good
zotero_sync_first.py   a first link's pairs of pages and items, and the link dialog's preview of them
zotero_sync_resolve.py the field and file conflicts' resolvers
zotero_merge.py    the link's pure decisions: projections, the two bases field by field, note regions, matching
zotero_local.py    the link's writes to Gamma, through the op path as actor and client "zotero"
zotero_remote.py   the link's Zotero side of a round: listings into the queue, batched writes, file transfers
zotero_annotations.py  Zotero annotation items and Gamma's annotation blocks, both ways: positions, colours, comments, ink
zotero_stream.py   Zotero's streaming API: a Live link's round as soon as its library changes
zotero_web.py      Zotero's Web API: the transport and the client a Zotero link syncs through (docs/dev/zotero_sync.md)
zotero_account.py  the Zotero account an account connected: its API key, sealed
zotero_oauth.py    connecting a Zotero account by signing in at zotero.org (OAuth 1.0a)
zotero_fields.py   Zotero item fields and Gamma's paper record, both ways
zotero_schema.json Zotero's item types and their fields (api.zotero.org/schema), which zotero_fields.py reads

# Annotations, files and search
highlights.py      a block's place on a PDF page: the pdf_position shape (highlights, link regions, ink)
highlight_relocate.py  the highlights of a replaced PDF found again by their text and moved, exactly or roughly (dashed, to review), or left lost with their closest match (docs/dev/highlight_relocation.md); its write serves a text file's run too
text_box.py        text boxes: typed text on a PDF page or a sheet of paper (docs/dev/text_boxes.md)
storage.py         uploads (content-addressed, written atomically) + the upload-reference grammar
upload_parts.py    a PDF's upload in parts: the sessions, the parts appended and hashed, stored by a rename
upload_gc.py       unreferenced uploads: recorded, kept 30 days, then purged (background thread)
trash.py           Recently deleted: the trashed pages, their 30-day purge (background sweeper)
ink.py             the gamma-ink stroke file: schema, codec, geometry, renderers, the three-way stroke merge
ink_view.py        handwriting as a picture for a vision model (the view_ink tool)
notebook.py        notebook pages: paper rules, sheets, the notebook as a PDF (docs/dev/notebooks.md)
recording.py       audio recordings: the recording block's rules, its label and export line, the transcribe job
block_index.py     the notes index (block_fts in pages.db, kept by triggers): its queries
search/            the document text index (text_fts in data.db): index (schema, writes, queries), indexer (extraction, the indexing job), hits (the one hit builder)
pdf_meta.py        a PDF's manifest for the viewer: bytes, page count, page sizes (data.db)
pdf_text.py        PDF reading through PyMuPDF: text, glyphs, labels, a page as pixels (page_raster, page_rasters); a recognized page's words in place of its layer
pdf_scan.py        scanned pages: a page told a scan (an invisible OCR layer) or a picture, and a layer's words put back in visual rows
pdf_ocr.py         text recognized from a stored PDF's scanned pages: the store, and the view every reader reads it through (docs/dev/documents.md "Recognized text")
ocr_run.py         the runs that recognize it (on the server, in a window) and the forget that drops it: the page rules, the plan, the finishing steps
ocr_engine.py      the recognition engine (Tesseract through tesserocr, backend/tessdata's models): where text is recognized, the engines lent a page at a time
ocr_auto.py        the automatic recognition of a scan uploaded with no text: the markers, one file at a time, yielding to a person's run
textnorm.py        search text normalization and fuzzy matching (both indexes, block search)

# Jobs, notices and diagnostics
jobs.py            background jobs: exports, backups, restores, imports, the search indexer (docs/dev/tasks.md)
notices.py         the notices behind the red dot on the account button
mentions.py        @ mentions in note text, and each account's reminders found through the notes index (docs/dev/mentions.md)
logbuf.py          in-memory server log (Settings → Server › Log)
version.py         which build this server is, and whether a newer one exists
json_response.py   OrjsonResponse: large JSON answers encoded in the handler's worker thread

# AI: providers, the agent and its reach
ai_protocols/      one adapter per AI wire protocol (request, stream, usage, models, quota)
ai_client.py       provider-agnostic AI transport (open, read, stream, errors)
ai_catalog.py      live model listings, context windows and prices (provider, then models.dev)
ai_settings.py     AI provider entries (GUI-managed keys): each account's own, the server's shared ones
ai_roles.py        the model each task uses (the ai-models pref) and the model a request runs on
chatgpt_oauth.py   ChatGPT subscription sign-in (OAuth PKCE, the flow Codex CLI uses)
gemini_oauth.py    Gemini through a Google sign-in (the flow Gemini CLI uses) and its Code Assist setup
oauth_callback.py  the loopback listener both sign-ins catch their redirect on
ai_usage.py        token usage and estimated cost per AI call (users.db ai_usage), the summary Settings → AI → Usage shows
ai_context.py      PDF attachments, extraction, and chat context assembly
ai_pictures.py     the chat's pictures: one size, the store, the budget, the label lines
chat_export.py     a chat conversation as Markdown with its pictures (docs/dev/chat_history.md)
ai_tools/          the agent's tools: one scope-agnostic registry, a module per tool family
ai_agent.py        the agent tool loop, its two user-facing pauses, and the helper a tool delegates to
ai_permissions.py  the chat tools' Allow / Ask / Off states and the approvals a reply waits on
ai_steer.py        the messages a user steers into their chat reply while it runs
ai_revert.py       taking back one change the agent or a person made: a note change, a property change, pages it renamed, moved or labelled, or a folder or label it deleted; and putting it back
agent_changes.py   the journal of every agent's changes, the chat's and MCP's, and a person's, and the account's Editing or Reviewing mode: kept, undone, or a suggestion a page's editors accept or reject
change_tracking.py a person's own changes in Reviewing as their suggestions, journaled in the op batch; the suggestions every other batch makes moot settled
page_reading.py    Reading: a page one account set to read only, for itself, and the refusals of its writes and its agents'
ai_web.py          the agent's scholarly reach: search_papers, related_papers, fetch_paper (the paper resolver first, then the page) and the papers' cache
openalex.py        OpenAlex: a registry search_papers asks, the citation graph behind related_papers
search_services.py online search: the engines behind search_web (Brave, Tavily, SearXNG, the chat's AI connection), their adapters, and the account's settings
web_fetch.py       reading a URL for the chat: the one guarded GET both fetch tools use, size caps, walls, the caches, fetch_url's reader, the windows
web_page.py        a response body as the text the model reads: decoded, the head's metadata, the main content as Markdown, an outline of its sections
paper_links.py     the links on a web page that may lead to a paper's full text, ranked
fetch_handoff.py   fetches handed to the user's browser when a paper is behind a wall
publisher_sessions.py  publisher cookies the Connector imports, stored encrypted
translate.py       the PDF translated view's paragraph cache: a translation's key, the in-memory LRU, one request's texts against it and the kept ones
translate_store.py the kept translations and briefs of stored papers, in the workspace's data.db
translate_engines.py  machine translation for the PDF's translated view (Microsoft, Google, Youdao)
pdf_font_cmap.py   a Unicode cmap for a paper's composite font that has none, from its ToUnicode (the translated export's own face)

# Assistants (MCP)
mcp_server.py      the MCP endpoint over the chat's tools, plus pasted links (mcp_links) and page files (mcp_export)
mcp_oauth*.py      browser consent for MCP clients; mcp_lazy.py loads the optional SDK on first use

# Import and export
logseq_*.py        Logseq: PDF-highlight importers (EDN / Markdown), a page as a Logseq file graph
markdown_*.py      Markdown import (one document, or a zip: Notion, Obsidian, Gamma's own) and export
zotero_import.py   Zotero RDF library import
zotero_export.py   Zotero RDF library export
zotero_notes.py    a Zotero note's HTML and a block tree, both ways (the HTML read with html_markdown.Parser)
html_markdown.py   HTML as a tree of elements (Parser) and such a tree as Markdown (Markdown, with hooks): the Zotero and Notion imports, the web clipper, the page reader
web_clip.py        a page the Gamma Connector clipped, as note blocks: its fragment as Markdown escaped for a note (html_markdown's writer)
notability*.py     Notability notes: the plists and the .ntb's FlatBuffers log read behind guards, a note's model, its place in Gamma, the import and the export
goodnotes*.py      GoodNotes notebooks: protobuf, Apple LZ4 and tpl read behind guards, a notebook's model, its place in Gamma, the import
note_app_import.py what the Notability and GoodNotes imports share: the run over an upload, the commit, the storing of a note's files
rtf.py             the RTF Cocoa writes (a GoodNotes text box), read as spans
obsidian_export.py an Obsidian vault export
import_*.py        the reviewed library imports: staged uploads, preview and selection, the guarded zip walk
bibtex.py          a page's BibTeX entry (built from its record, or its stored one made valid) and the .bib file
bibtex_format.py   an entry written out valid, in BibTeX's dialect or BibLaTeX's: each one's types, venue fields and field order
bibtex_parse.py    a stored entry read as BibTeX reads it; the issue and month an @article gives its record
bibtex_keys.py     citation keys: cleaned, generated, kept through a rebuild, pinned, unique in a bibliography
bibtex_names.py    the authors as a BibTeX name list, an organisation braced whole
bibtex_latex.py    a field value as ASCII LaTeX: registry markup as macros, MathML as math, accented letters, escapes
bibtex_case.py     the capitals of a title a sentence-case style must keep, braced by Zotero's BibLaTeX rule
citations.py       a paper record as CSL JSON, RIS and BibLaTeX, as Zotero maps it
names.py           an author's name split for the formats that split it, joined from two fields, compared by the Zotero link
meta_fields.py     the record fields a citation needs beyond the year: issue, journal abbreviation, full date, address
item_types.py      what a paper record describes (meta.kind), in Zotero's item-type names
mathml.py          MathML in registry titles, as LaTeX math or as plain text

# PDF writers
pdf_export.py      highlights burned into a PDF as standard annotations
pdf_notes.py       the annotated PDF's notes and comment threads as cards, beside each page or on it
pdf_cards.py       one card: a highlight's notes or a comment thread, typeset from Markdown
pdf_free_space.py  where a PDF page is empty, and the nearest free spot for a card there
pdf_document.py    a note page typeset as a fresh PDF ("Notes as PDF")
pdf_typeset.py     the typesetting engine both PDF writers draw with (+ pdf_glyphs, vector_text, pdf_image)
note_markup.py     the span shape the writers draw, LaTeX approximated as text when it cannot be typeset, and image sizes

# HTTP plumbing and assembly
net_proxy.py       every outbound connection's route: direct or through the proxy (HTTP CONNECT, SOCKS5), the urllib handlers
net_guard.py       outbound-fetch safety: no internal, loopback or metadata hosts, no non-HTTP schemes
ratelimit.py       in-process fixed-window limits per key (bounded; the client address is the peer)
compression.py     gzip for whole JSON answers only (never streams, files or ranges)
html_page.py       the small page a tab lands on outside the app (a sign-in's end, a fetch handoff's /go) and its strict CSP
app.py             assembly + SPA serving
routers/           one module per API area — see routers/README.md
```

## Data model — everything is a block

Each workspace's `pages.db` has the `unified_blocks` table (plus the `page_ops`
and `page_changes` logs, the AI chats and the notes index — docs/dev/user_db.md).
Rows form a tree via `parent_id`;
sibling order is the lexicographic `position` (fractional-index strings like `a0`, `a0V`).

```
parent_id = 'root'                         ← pages
   │  props.doc_id  → PDF page
   │  props.folders = [folder ids]         → filed in those folders
   │  props.labels = [label ids]           → its labels
   │
   ├─ block  (plain text)                  ← free note
   ├─ block  props.pdf_position            ← highlight on the PDF (its id is the block id)
   │     props.link_url / link_page_id         → clickable reference link
   │     (+ link_block_id: a highlight there)
   └─ block  …nested children (indent/outdent)

parent_id = 'trash'                        ← pages in Recently deleted (30 days;
                                             props.deleted_at / deleted_by) — no page
                                             until restored (trash.py)

parent_id = 'folders' (or a folder)        ← folders: content = name, nested
parent_id = 'labels'                       ← labels: content = name, flat
                                             (pseudo-pages to the op path;
                                             docs/dev/home_library.md)
```

Key columns: `id, parent_id, position, content, properties (JSON), created_at, updated_at`, the stored `page_id`, and the generated `kind` and `doc_id` (docs/dev/user_db.md).

Invariants:
- Positions come from `generate_key_between` — never hand-write them. The one
  exception is the reserved parentless rows, written with fixed positions
  because nothing orders them: `root` (`'a0'`, `seed.create_workspace_files`)
  and `trash`, `folders`, `labels` (`'a1'`, `ensure_reserved`).
- `PUT /blocks/{id}/children` replaces the whole subtree (delete + reinsert, one
  transaction; never `root`'s); the upload names it drops go to the orphan check.
- A file nothing references is kept 30 days, then purged
  (`upload_gc.py`, docs/dev/user_db.md "Stored files").
- Timestamps are UTC ISO strings with a `Z` suffix (`page_now()`).
