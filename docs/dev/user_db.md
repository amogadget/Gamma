# Users, workspaces, databases, and accounts

Where state lives on disk, how a request becomes a user and a workspace, and
everything account-shaped: seeding, the CLI, the admin GUI, storage limits,
the server log. Code: `gamma/db.py` (schemas/paths), `gamma/auth.py`
(middleware + workspace resolution), `gamma/workspaces.py`, `gamma/seed.py`,
`gamma/routers/admin.py`, `gamma/server_settings.py`, `gamma/logbuf.py`,
`backend/manage.py`. The workspace model itself: [workspaces.md](workspaces.md);
schema upgrades: [migrations.md](migrations.md).

## Data directory layout

All state is SQLite + files on disk under a data directory (env
`GAMMA_DATA_DIR`, defaults to the repo's `data/`):

- `users.db` — global. Its `PRAGMA user_version` is the data directory's
  schema version (`db.SCHEMA_VERSION`). Every request reads it, so it has
  WAL journal mode and the `db.BUSY_TIMEOUT_S` (10 s) busy timeout like the
  workspace databases: a reader never waits on a writer. `db.connect_users_db`
  sets both, and the session middleware reads it through the same cached
  connections ("Connections" below). An account is keyed
  by `users.id`, a random token (`db.new_account_id`); its unique
  `username` is only the name people see and sign in with ("Accounts are
  named by id" below). Tables:
  - `users` — accounts (`id`, `username`, bcrypt hash), the guest/admin
    flags, nullable per-user storage-limit overrides, `default_workspace`
    (the personal workspace).
    `is_guest = 1` rows are throwaway guest accounts (`guest-<8 chars>`,
    empty hash) that `gamma/guests.py` mints per guest login and deletes
    `guest_ttl_hours` after their `created_at` ([guests.md](guests.md));
  - `sessions` — session tokens, with `via` (`cloud` for one a Gamma Cloud
    sign-in minted, else empty);
  - `identities` — the Gamma Cloud identity linked to an account
    (`provider`, the account server's `subject`, `user_id`, `email`, the
    last verified `claims` — username, plan — the Fernet-encrypted
    `refresh_token` and `revoked_at`, when the account server last refused
    that grant); one per account and provider
    ([cloud_accounts.md](cloud_accounts.md));
  - `workspaces` (`id`, `name`, `created_by`, `kind` personal/shared,
    `access` private/public, `public_role`, `quota_mb`) and
    `workspace_members` (`workspace_id`, `user_id`, `role`
    owner/editor/viewer, `added_by` — a personal workspace has exactly its
    account);
  - `pending_memberships` — shared-workspace invitations by Gamma Cloud
    username, keyed by workspace and cloud `subject`, waiting for that
    person's first sign-in ([workspaces.md](workspaces.md) "Pending
    invitations");
  - `shares` — share links, one per `(workspace_id, page_id)` or per
    `(workspace_id, folder)` (`folder` a folder block's id; the other
    column `''`), with `created_by`,
    `audience` anyone/users/list and `role` view/edit; `share_users`
    (`token`, `user_id`, `role`, `added_at`) — the people a link invites,
    each with their own role, and when they were invited (`''` on the
    invitations from before step 40) ([api.md](api.md) "Shares");
    `pending_share_users` (`token`, `subject`, `username`, `role`,
    `invited_by`, `created_at`) — a link's invitations by Gamma Cloud
    username waiting for that person's first sign-in; all three go
    together (`db.delete_shares`) ([cloud_accounts.md](cloud_accounts.md)
    "A share's invitations by cloud username");
  - `join_requests` — Gamma Cloud accounts the `invited` sign-in policy
    refused, asking to join: one per `subject`, with the `username` and
    `email` they signed in with, the `share_token` of the link they came
    through (`''` from the login page), `status` pending/approved/declined,
    `decided_by`, `created_at` and `updated_at`; a row goes when its
    person's sign-in is admitted ([cloud_accounts.md](cloud_accounts.md)
    "Requests to join");
  - `email_invites` — invitations by e-mail address: to this server
    (`kind` `server`, for someone with no account here), a shared workspace
    (`workspace`, `workspace_id`) or a share (`share`, `share_token`): the
    `id` the lists show, the secret `link_id` the mailed link carries back
    (never listed), `email` as typed and `email_norm` lowercased, `role`,
    `invited_by`, `server_url` (this server's address the last mail went
    out with, where the account server keeps the link), `created_at`,
    `mailed_at` and `expires_at`; one per target and address, gone once
    the mailed link is used, after 14 days, or with their workspace or
    share ([cloud_accounts.md](cloud_accounts.md) "Invitations by e-mail");
  - `content_reports` — reports of a comment, a page or an AI reply
    (gamma/reports.py, [api.md](api.md) "Reports"): `kind`, `reason`, the
    reporter's `details`, the text reported (`content`) and its `author`
    (a comment's, a share's maker, the AI model), the page's `title`,
    `workspace_id`, `page_id`, `comment_id`, a published page's `link`,
    `reporter_id` and `reporter` (`''` for a visitor without an account),
    `state` open/resolved with `resolved_at` and `resolved_by`, and, on a
    server with Gamma Cloud sign-in, `sent_at` once the account server took
    it and `send_error` its last failure; indexed on `(state,
    created_at)`, gone 180 days after it was made (migration step 49);
  - `user_prefs` — small JSON values per `(user_id, workspace_id, key)`,
    under workspace `''`: the account-wide keys (`db.USER_PREF_KEYS`: the
    preference `profile` and its sync base `profile-base`, the model each
    AI task uses (`ai-models`), the account's review mode (`ai-review`,
    `true` for Reviewing, [ai.md](ai.md#reviewing-changes)), the
    AI provider entries, the machine-translation and online
    search services with their secrets, the seen notices, and the connected
    Zotero account, `zotero-account`: the Zotero user, a hint of the key,
    what it could do, how it came and the key itself, sealed with the data
    directory's key; never served by `/api/prefs`, never in the synced
    profile; [zotero_sync.md](zotero_sync.md#accounts-and-access)).
    Everything that names a workspace's pages (open tabs, recents, reading
    positions) is kept in that workspace's pages.db (`workspace_prefs`,
    below) from migration step 34 on. The rows here with a workspace id are
    the copies from before it, which the step's workspace part reads when
    it upgrades a workspace still behind it; they go with their workspace,
    their membership and their account. `db.get_pref` / `set_pref` /
    `update_pref` pick the store by `db.pref_scope`. A value the server
    edits in part (the provider entries, the translation keys, the seen
    notices) is changed through `db.update_pref(user, key, change)`: the
    read and the write share one `BEGIN IMMEDIATE` transaction, so two
    edits of one list never undo each other;
  - `reminders_done` — the reminders each account has dismissed, a row
    per reminder key (`<block id>/<date>/<time>`) with the workspace a
    listing last found it in (`''` until one has) and when; a listing of
    the account's reminders drops the rows whose reminder is gone, and the
    rest go with their workspace and their account ([mentions.md](mentions.md)
    "Reminders");
  - `inbox_items` — each account's Inbox, a row per event that concerns
    it: the recipient (`user_id`), the `kind` (`mention`,
    `comment_mention`, `reply`, `resolved`, `shared`, `invited`,
    `join_request`), the
    `actor` (an account id; `cloud:<subject>` for a request to join), where it happened (`workspace_id`, `page_id`, `block_id` — a
    folder share's folder —, `thread_id`, `comment_id`, `''` where the kind
    has none), the `share_token` when the recipient reaches the page only
    through a share (one naming it, or the one the event came through), a `snippet` of the text at the time, `at`, the
    recipient's `read_at` / `archived_at`, and the agent whose write made
    the item (`''` for a person's): `agent` its name (step 54), `agent_id`
    its id and `agent_owner` its owner's username where it wrote for a
    co-author (step 66; `gamma/agents.py`); indexed per recipient and time,
    per recipient's unread rows (partial) and per comment (partial). No
    unique index: the writers dedupe. A listing archives the items that
    lead nowhere any more, a daily sweep deletes old ones, and they go
    with their workspace, their recipient, a member who leaves and their
    comment ([comments.md](comments.md) "The inbox");
  - `settings` — admin-tunable server settings (KV), including the
    admin-confirmed `public_url`, the shared AI provider entries
    (`ai_providers`, keys encrypted, [ai.md](ai.md)), the `cloud_*`
    keys of the cloud sign-in (below) and the bucket (`offsite`:
    `{bucket, endpoint, region, access_key, secret_key, prefix}` as JSON,
    the secret key encrypted like the AI keys; an older value's `enabled`,
    `interval_s` and `keep` are read as nothing;
    [backups.md](backups.md#snapshots-and-copies-in-a-bucket)), the
    cloud connections (`gdrive` for Google Drive, `onedrive` for
    OneDrive: `{refresh_token, email, name, folder, connected_at,
    client_id}` as JSON, the token encrypted the same way and replaced as
    Microsoft rotates it, "" once disconnected), OAuth clients of the
    server's own in place of Gamma's (`gdrive_client`, the code's,
    `gdrive_desktop_client`, the page's, and `onedrive_client`, OneDrive's
    for both: `{client_id, client_secret}`, set by `manage.py cloud-client
    <store> [--desktop]`, a secret encrypted the same way, "" once
    removed; both in [backups.md](backups.md#cloud-destinations)),
    this server's Zotero app
    (`zotero_app`: `{client_key, client_secret}`, the secret encrypted the
    same way, "" once removed; [zotero_sync.md](zotero_sync.md)) and the
    server options of Settings (`options`: `{guest_max, metadata_lookup,
    model_catalog, citation_styles, vault_keep_mb, searxng_url, openalex_key}` as JSON, only
    those saved, the OpenAlex key encrypted the same way;
    `gamma/server_options.py`), the
    network proxy (`proxy`: `{mode, server, username, password, bypass,
    proxy_dns}` as JSON, the password encrypted the same way;
    [network_proxy.md](network_proxy.md));
  - `publisher_sessions` — encrypted publisher cookie snapshots per
    `(user_id, host)`, each sealed with its account's id, imported by the
    Connector ([extension.md](extension.md));
  - `citation_styles` — the CSL styles each account added beside the
    bundled ones (additive, no step; `gamma/routers/citations.py`,
    [citations.md](citations.md#settings--citations-and-the-style-store)),
    keyed `(user_id, style_id)`: the style's own id (the last segment of
    its `<id>`), what its `<info>` says (`title`, `short_title`, `kind`:
    author-date, numeric, note, label or author; `locale`, its
    default-locale or `''`), `parent` (a dependent style's bundled parent,
    `''` otherwise), the `xml`, `parent_xml` (a dependent's parent fetched
    from the CSL repository when it is no bundled one, `''` otherwise),
    `source` (`repository` or `file`) and `added_at`. At most 50 an
    account, each XML 512 KB at most; on this server only (the profile
    carries just the default style's id), and they go with their account
    (`workspaces.delete_account_workspaces`);
  - `integration_tokens` — hashed assistant tokens per account, each of one
    workspace (with a `scope` — `read`, `write`, `computer`, a
    computer's channel to this server, which opens nothing else
    ([computers.md](computers.md)), or `turn`, the token of one turn of an
    agent on this computer or on another one that takes the turn over its
    channel, which opens MCP alone and lives for the turn
    ([local_agents.md](local_agents.md) "Gamma's tools"); free text, so a scope
    this server does not know reads as `read` — and `workspaces`, what a read
    token's MCP connection reads beside it: `''`, `'*'` or a JSON list; of
    those, `comments`, where it may also comment, reply, resolve and
    highlight (the Comment level, schema step 61, which made the `feedback`
    scope's tokens such read tokens: [mcp.md](mcp.md) "The Comment level";
    [comments.md](comments.md) "Who may comment"), and `edits`, where it may
    also change notes, each `''`, `'*'` or a JSON list; `asks`, whether each
    note change asks first; `deletes`, whether it may also delete notes
    where it edits, step 70), and `mcp_oauth` — the OAuth flow's
    expiring records ([mcp.md](mcp.md));
  - `mirrors` — the offline copies of remote workspaces: the local workspace,
    the remote's address and workspace, the write token (Fernet-encrypted
    with the data directory's key), the feed cursors, the last round's
    status and the `page_filter` of a publication ([mirror.md](mirror.md));
  - `zotero_links` — the personal workspaces kept in step with a Zotero
    library: the workspace (the key), its `owner` (an account id: the link
    syncs with that account's Zotero connection), the `library`
    (`users/<id>` or `groups/<id>`) and its `library_name`, the direction
    (`mode`: `two-way`, `pull`, or `off` while detached), which PDFs come
    (`download`: `all`, or `open` as their pages are opened), whether PDFs
    Zotero lacks go up (`upload`), whether Zotero's automatic tags become
    labels (`auto_tags`), whether PDF pages without a record go as
    documents (`send_unrecorded`), the cadence (`poll_s`, 5 = Live, 0 =
    only by hand; `on_change`), the last round's `status` JSON and
    `created_at`. A unique index on `(owner, library)`: an owner links a
    library once. The row goes with its workspace and its owner's account
    (migration step 45; [zotero_sync.md](zotero_sync.md#data));
  - `folder_links` — the synced vaults of the desktop app's own server, a
    row each, the scope by `kind`: a folder and a directory (`folder`:
    workspace, folder, a block id or `root`, the directory's path, whether
    notes files are written) or one PDF pushed to a page (`file`:
    workspace, `page_id`, the file's path). The direction is `pull`
    (1: Gamma's changes reach the disk; 0 on a file vault, which Gamma
    never writes) and `push` (0 off, 1 PDFs, 2 everything; 1 on a file
    vault; the API's words `off`, `pdfs`, `everything`). A folder vault of
    this server's folder that pushes everything is a work folder
    ([work_folders.md](work_folders.md)); `library` is its switch, whether
    the pages of the files it tracks are library documents too (0 for a new
    one unless it is made with it on; migration step 53 turned it on for the
    vaults it found that became work folders, and turning a kept folder's
    push to everything turns it on, so their pages stay in the library).
    `state` holds the
    vault marker's id (`state.vault`) for a folder vault and what a file
    vault's rounds know of its file. Each keeps the change-log seq the last
    round saw and its status, and for a folder or page on another Gamma
    server that server's address, a token of it (Fernet-encrypted like the
    mirrors') and the token's id. What this computer knows of a vault's
    files is in `vaults.db` (below), never here
    ([synced_vaults.md](synced_vaults.md#what-lands-on-disk));
  - `computers` — what each computer announced over its channel, a row per
    `computer` token: the account, the workspace, the computer's id for
    this server and its name, the vaults it keeps here (folder and page ids,
    paused or not), the assistants there, the app's version, when it was last seen,
    whether the computer lets this server answer what its agents ask
    (`asks`, step 67) and the directories it offers its agents there, by
    id and name (`dirs`, step 68); whether it is online is in memory. Gone with its
    token, its workspace and its account ([computers.md](computers.md));
  - `computer_links` — on the desktop app's own server, this computer's
    channels to other servers, a row per server, workspace there and local
    account: the address, the `computer` token (sealed like a vault's) and
    its id, the account there and the workspace's name there, the
    channel's status, and whether that server may answer what this
    computer's agents ask (`asks`, off until the shell's word; step 67)
    ([computers.md](computers.md#the-host));
  - `server_addresses` — on the desktop app's own server, the other
    servers' addresses this computer's links moved from or to
    (`gamma/remote_servers.py`): the `origin` (`scheme://host[:port]`,
    lowercase), the origin this computer's id for that server is computed
    from (`id_origin`: the first address it was shown at, kept across
    moves, or a generation of its own for a new channel at an address a
    server left) and `moved_to` (`''` for a current address, else the
    address its links went to). A server never moved has no row; additive
    ([computers.md](computers.md#where-the-credential-is-kept));
  - `tls_pins` — on the desktop app's own server, never a hosted one, the
    certificates the shell trusts by their fingerprint, a row per https
    origin: the SHA-256 of the leaf's DER (64 lowercase hex), its subject,
    issuer and validity as shown when it was trusted, and when. The shell
    keeps the list and replaces it whole (`PUT /api/remote-servers/pins`,
    `tls_trust.replace_pins`); kept across restarts, so a round before the
    shell's push has the last list; additive ([https.md](https.md));
  - `jobs` — background jobs (exports, backups, restores, imports, the
    search indexer): owner (an account id, `''` for a workspace's own
    work), workspace, kind, parameters, state, last progress, result, error, the produced
    file's name, type and size, and the server process that runs it. Kept
    24 hours after they end ([tasks.md](tasks.md)).
- `vaults.db` — global, and only on the desktop app's own server
  (`config.folder_links_enabled`; `db.connect_vaults_db` makes it, and every
  caller asks first): what this computer knows of its synced vaults and of
  the files read where they are ([synced_vaults.md](synced_vaults.md)). It
  stays out of every workspace's files, so a workspace backup never carries
  a path that a restored server could be made to read; a server backup and
  the integrity check take it beside users.db, whose `folder_links` rows it
  names. Its statements (`db.VAULTS_SCHEMA`) are `CREATE ... IF NOT EXISTS`,
  applied as a connection opens and never migrated. A file id is text: it
  can pass 63 bits. Tables:
  - `linked_files` — files read where they are, by `(ws, name, path)`: the
    stored name a page reads them by (`<hash><ext>`: a PDF's `.pdf`, a
    work folder's file under its own extension; the page's document at
    `path`, [documents.md](documents.md)), the path, the size,
    time and file id when last read, the page (`''` for a vault's picture),
    the account that opened the file, whom a change of it is made as
    (`actor`), and why the last
    replacement placed no highlights (`relocation_error`). One name may
    have several paths; a path has one page. `idx_linked_files_path` finds
    a path's rows, for the PDF readers' recognized text
    (`pdf_ocr.view_of`, which is handed a path alone);
  - `vault_files` — a vault's files as the last round left them, one row a
    path (`link_id`, `path`; a trashed file's path is its trash path, with
    `was` where it lived): the page, the `kind` (its class, `notes`, `pdf`,
    `picture` or `file`, [synced_vaults.md](synced_vaults.md) "The
    classes"), the hash, size, time and file id and when they were read
    (`read_at`, for the racy rule), a note's base `text`, its `nodes`
    (`[{id, g, m?, a?}]` in document order, `a` the block's anchor) and
    `gone` (the blocks the file dropped, `[{id, hash, anchor, props,
    at}]`), the `title` and first
    filing (`folder`) the base recorded, the page's change-log `seq` it is
    level with, whether pull made the file (`ours`), when a scan first
    missed it (`missing_since`), why it could not be written (`problem`)
    and the journal `pending` (JSON `{token, ...}`)
    ([synced_vaults.md](synced_vaults.md#a-round));
  - `vault_dirs` — a vault's directories, their folders and file ids;
  - `vault_history` — the bytes a write replaced, zlib-compressed, kept a
    few days.
- `jobs/` — the files background jobs produce (`<id>/artifact`, downloaded
  through `/api/jobs/{id}/download`) and the uploads they read
  (`incoming/`). Swept with their rows; not metered against any quota and
  not part of server snapshots.
- `workspaces/<id>/pages.db` — the core data model: the `unified_blocks`
  table. Everything is a block (self-referential `parent_id`, fractional-index
  `position` strings like `a0`, `a0V` from the `fractional-indexing` package).
  Root-level blocks (parent `'root'`) are pages; the pages in Recently deleted
  hang under the reserved `trash` row instead, for 30 days
  ([home_library.md](home_library.md) "Recently deleted"). Folders and labels
  are blocks too, under two more reserved rows, `folders` (nested: a folder's
  children are its subfolders) and `labels` (flat): `content` is the name,
  `position` the order, `properties.pinned` a pin; a page is filed by id, in
  `properties.folders` and `properties.labels` (lists of block ids;
  [home_library.md](home_library.md) "Folders and labels"). A page may CARRY one
  document, of any format ([documents.md](documents.md)): one property, `properties.doc`, `{format, name,
  hash, ext, at, url?, size?, copy?}`, read through
  `documents.model.page_document` ([documents.md](documents.md); its stored
  file is `hash + ext`, read from the uploads, a path on this computer or
  an address by `at`). Highlights, link regions and ink groups on a PDF page
  are blocks with a `pdf_position` in their JSON `properties` column (the
  page, the page size once, the rectangles: `gamma/highlights.py`,
  [api.md](api.md) "The highlight shape"); the block id is the highlight's
  id. Free notes are blocks without. Beside the seven columns blocks always had (`id, parent_id,
  position, content, properties, created_at, updated_at`) are the typed hot
  fields (`db.BLOCK_HOT_COLUMNS`), each indexed:
  - `page_id` — stored, set by every writer: the page a row lives under, the
    page's own id on the page row; `folders` / `labels` on every folder and
    label block (the trees are pseudo-pages to the op path,
    [collab.md](collab.md) "The folder and label trees"). `''` on the
    reserved parentless rows (`root`, `trash`, `folders`, `labels`); a page
    in Recently deleted and its blocks keep theirs
    (the trash entry a 404 names is found through it). Op inserts take the
    batch's page, a move to another page rewrites the moved subtree's
    (`ops.move_across_pages`), and the writers outside the op path —
    `create_page`, the subtree replace, the importers, the clip, a backup
    merge or restore — write it with the row. So "which page is this block
    in" (`blocks_store.page_root_id`, the op batches, a share's reach) is one
    indexed read instead of a walk up the parents. The test suite checks
    every written workspace against the parent walk after each test
    (`tests/conftest.py` `page_id_drift`).
  - `kind` — generated (VIRTUAL: computed when read, never written): NULL on
    the reserved rows, `page` under `root` or `trash`, `folder` / `label`
    in the trees (from `page_id`), else `ink` (an `ink_url` key,
    `highlights.is_ink`), `text_box`, `picture`, `sheet`, `recording` (an
    object there), `link` (a non-empty `link_url` or `link_page_id`,
    `highlights.is_link`), `highlight` (a `pdf_position`, `image_position`
    or `text_position` object: a place on a PDF page, a region of a
    picture, a range of a text file; `highlights.is_highlight`,
    `is_region` and `is_text_range` each read their own key), `note`, tested in that order
    (`db.BLOCK_HOT_COLUMNS`; `picture` since step 44, the region and the
    range since step 55, [migrations.md](migrations.md)). The filters read the column (its
    index); the block dict computes the same rule in Python from the
    properties it has parsed anyway (`blocks_store.block_kind`, checked
    against the column by `tests/test_block_columns.py` on the cases of
    `tests/shared/blockkind.json`, which the client's `blockKind` reads
    too), so a tree read
    selects the stored columns only. Block search reports the column's.
  - `idx_ub_updated` on `updated_at`: the newest-first readers (block
    search, the `[[` picker's suggestions, backlinks) walk it and stop at
    their limit instead of sorting every candidate.
  - `idx_ub_zotero_key` on `json_extract(properties, '$.zotero_key')`
    over root pages: a Zotero import's look-up of the pages an item key
    made (`_zotero_existing_page`), once per item. A query uses it only
    when it names that expression with `parent_id = 'root'`.
  - `doc_id` — generated: the hash of the document the row owns,
    `properties.doc.hash`, NULL on a row without one, on a document shown
    from an address alone and on a copy (`doc.copy`, a duplicated page; its
    definition since migration step 52, [documents.md](documents.md#in-sql)).
    "Which page carries this PDF" (`page_for_doc`, with
    `work_folders.library.SQL_LIBRARY_PDF`) and "which files are still in use"
    read its partial index (`WHERE doc_id IS NOT NULL`).
  - `parent_page` — generated: `properties.parent_page`, the page a
    sub-page is inside ([home_library.md](home_library.md#sub-pages)),
    NULL on every other row (migration step 47). Its partial index
    `idx_ub_parent_page` (`WHERE parent_page IS NOT NULL`) holds the
    sub-pages alone, so "the pages inside P" (`blocks_store.sub_pages`)
    and every live sub-page's parent (`page_parents`, which the library
    listing reads once) are indexed reads, and a library without
    sub-pages pays nothing for it.
  - `deleted_with` — generated: `properties.deleted_with`, the page a page
    in Recently deleted went there with (`ops.trash_page` stamps it on the
    pages inside the page it trashes, [home_library.md](home_library.md#recently-deleted)),
    NULL on every other row (migration step 48). Its partial index
    `idx_ub_deleted_with` holds those rows alone, so "what went with P"
    (`ops._went_with`: a restore, Delete permanently, the mirror) is an
    indexed read, not a walk of the trash's properties.
  - `work_folder` — generated: `properties.work_folder` when it is
    non-empty text, the work folder a page is a file of (its vault stamps
    it, [work_folders.md](work_folders.md)), NULL on every other row
    (migration step 53). `first_folder` — generated:
    `properties.folders[0]`, a file's directory. Four partial indexes read
    them: `idx_ub_listing` on `(parent_id, position)` over the root pages
    the library listing carries (`db.SQL_IN_LISTING`, which a query must
    repeat for SQLite to use it: no work folder, in the library, or
    pinned), `idx_ub_dir` on `(parent_id, first_folder)` over the root
    pages with a `work_folder` (a directory's files and their counts),
    `idx_ub_work_folder` on `work_folder` (a work folder's files, those in
    Recently deleted included), and `idx_ub_file_name` on
    `(db.SQL_FILE_NAME, first_folder, id)` over the root pages with a
    `work_folder` (a file by its name, covering: quick open's files and a
    path's leaf; its readers name it with `INDEXED BY`). The fourth has no
    migration step: it is in `db.BLOCK_HOT_INDEXES`, which `PAGES_SCHEMA`
    makes when a workspace opens ([work_folders.md](work_folders.md)
    "Columns and indexes").

  The op log and the mirror carry `properties` alone; nothing writes `kind`,
  `doc_id`, `parent_page`, `deleted_with`, `work_folder` or `first_folder`.
  Next to it:
  - `page_ops` — the per-page operation log: one row per applied batch,
    `seq` counting up per page, with the client's name for the batch
    (`batch_id`, unique per page and client where it is set) and the
    writer's caret as stored (`cursor`), from which a retry is answered;
    pruned to the newest 300 rows, 24 hours and 2 MB of payload
    ([collab.md](collab.md));
  - `page_changes` — the workspace's change log, one row per page that
    exists or ever existed (`page_id`, `seq` unique across the workspace,
    `kind` `live` or `deleted`, `at`, `actor` an account id like the op
    log's). Every write to a page moves its row to the next seq
    (`blocks_store.touch_page`, inside the write's transaction); trashing
    and deleting for good write `deleted`, creating and restoring `live`.
    The change feed reads it ([collab.md](collab.md) "The change feed"), so
    a copy of the workspace finds what moved and tells a deleted page from
    one it never had;
  - `sync_pages` / `sync_conflicts` / `sync_log` — a mirror's per-page base
    tree, the merges it decided on its own and what its rounds did
    ([mirror.md](mirror.md); empty in a workspace that mirrors nothing); a
    Zotero link records its conflicts and log lines in the last two;
  - `zotero_objects` / `zotero_queue` / `zotero_state` — a Zotero link's
    state ([zotero_sync.md](zotero_sync.md#data); empty in a workspace no
    link keeps), kept here so a workspace backup restores it with the
    pages it describes. `zotero_objects` is a row per Zotero object the
    link knows, by its key: its kind, the page and block it is, its
    parent's key, Zotero's type, the version last seen or written (`-1`
    while a create is sent and not confirmed), its state, the two bases of
    the field-by-field merge (`zbase` Zotero's side, `gbase` Gamma's) and
    the signature `gbase` was taken at, with indexes on `block_id`,
    `page_id`, `(parent, version)` and `(kind, state)`. `zotero_queue` is
    what the rounds still have to visit (Zotero objects listed and not
    applied, `page:<page id>`, `file:<attachment key>`), each with its
    priority, backoff and, for a child, its parent once read, indexed in
    the order a round takes it (`priority DESC, version DESC, id`) and by
    parent for the children. `zotero_state` is the link's one row: the
    library its rows belong to, the Zotero version every change at or below
    which is listed, the local change feed's cursor, the labels as last
    reconciled, a first link in progress, the last restore it has seen and
    the version of the last listing from the start. All three come from
    `db.PAGES_SCHEMA` as the file opens (no workspace step);
  - `upload_orphans` — the stored files nothing references
    (`name`, `since`; "Stored files" below);
  - `upload_retention` — the stored files kept for less than 30 days once
    nothing references them (`name`, `keep_s`, `since`; "Stored files"
    below);
  - `computer_chats` — the chat's computer side
    ([local_agents.md](local_agents.md) "The chat's computer side"): an
    account's conversations with its agent on the computer, one row a
    conversation: its `bucket` (a page's id, a folder's or `home`, as
    `chats`), `dir` (where its agent works: the work folder's id, an
    offered directory's id, or "" for an empty one of its own),
    `computer` (the other computer whose agent it talks to, "" for this
    server's own), its messages as JSON, a `version`, `archived_at` null
    for the active one.
    Private to the account (`ws_backup.PRIVATE_TABLES`: a backup has it
    empty, a restore keeps the live rows), read by no export, mirror or
    share, gone with its page deleted for good (`ops._purge`), filed into
    the library's History with its folder deleted, and an account's rows go
    when its membership ends or the account is deleted
    (`db.delete_workspace_prefs`). Step 59 renamed `page_id` to `bucket`
    and added `dir`, step 68 `computer` ([migrations.md](migrations.md));
  - `computer_chat_runs` — a turn of such a conversation run on another
    computer (step 4d, [local_agents.md](local_agents.md) "The chat on
    another server's page"): the turn, its conversation, its `bucket` and
    account, the turn's agent and the computer last known to take it, the
    computer token holding it and its run once claimed, the last write's
    `seq`, a stop flag, its state, when it was queued and started, and the
    id of the turn's token of this server (`token`, Gamma's tools for that
    computer's agent, deleted at the turn's end), and the answers given here
    to what its agent asks, kept for that computer to take (`answers`, JSON
    `{ask id: {decision, note, by, at}}`, emptied at the turn's end:
    [computers.md](computers.md) "What the agents ask, answered here").
    Private like `computer_chats` (`ws_backup.PRIVATE_TABLES`), gone with
    its page (`ops._purge`) and with its account's rows; `bucket` was
    `page_id` until step 59, `token` came with step 68, `answers` with step
    69;
  - `chats` / `chat_history` — the AI chat
    ([chat_history.md](chat_history.md)): one active conversation per `bucket` (a page's id, a
    folder's id, or `home`) with its `title` and its version
    `updated_at`, and the bucket's earlier conversations by `id`. They live
    with the pages they are about, so a backup, a restore and a Gamma
    export carry them with no code of their own; a page's chats go when the
    page is deleted for good (`ops.delete_page`), not while it is in
    Recently deleted; a deleted folder's are filed into `home`'s history;
  - `comments` — the threads on notes, pages, highlights and handwriting
    ([comments.md](comments.md)): a row per comment with its thread (the
    root's id), its anchor block, the page it was on (a hint for the
    purges), the author's id and username at the time, the text, its
    times, the root's resolution, a tombstone mark and `orphaned_at` (its
    block was deleted; swept seven days on), the agent that wrote it or
    resolved it (`agent`, `agent_id`, `agent_owner`; `resolved_agent`,
    `resolved_agent_id`, `resolved_agent_owner`, step 66) and the root's
    `anchor`, the place it was opened on (step 54). Kept beside the
    blocks, never in them, so no block reader skips them; a backup and a
    Gamma export carry them, a page deleted for good takes its own with
    it, and a comment write touches no page;
  - `agent_stamps` — the stamp (`properties.agent`) of a block an agent
    made, kept by the block's id with its text when an op deletes it, so an
    undo's insert of it gets the stamp back from the server and never from
    the client ([block_centric.md](block_centric.md) "Made by an agent");
    the block's return takes its row, and one deleted more than
    `ops.STAMP_KEEP_DAYS` (7) ago goes at the next such delete. Additive;
    no mirror or Gamma export carries it;
  - `agent_changes` — each change an agent made here (Gamma AI in the
    chat, an MCP connection), and in Reviewing each change a person made
    from their own session, with what drawing it as a suggestion and
    taking it back need ([ai.md](ai.md#reviewing-changes), [mcp.md](mcp.md)
    "Undoing a change"): the account it was made by or for (`account`),
    `source` (`chat`, `mcp` or `person`), the connection (`token_id`, ''
    for a person's chat and a person's own change), its stamp then
    (`agent`, `{}` for a person), `at`, `tool`, `kind`, `block_id`,
    `page_id`, `summary`, the revert record (`revert`), `kept_at` and
    `undone_at` (both `''` while it is a suggestion that waits for a
    decision). Of the decided ones, the newest 500 per account, source and
    connection, a person's newest 100, none older than 30 days
    (`agent_changes.KEEP_PER_CONNECTION`,
    `change_tracking.KEEP_PER_PERSON`, `KEEP_DAYS`); a suggestion stays
    until it is decided. `idx_agent_changes_open` (`page_id, at` of the
    open rows) serves a page's suggestions and `idx_agent_changes_bucket`
    (`account, source, token_id, at`) the prune; both are additive.
    `idx_agent_changes_page` serves no query and goes with the next
    numbered step on this table. `account`, `source` and `kept_at` came
    with step 73 ([migrations.md](migrations.md)).
    This copy's alone: no zip carries it, a restore keeps the live rows and
    closes the open ones as kept, no mirror or Gamma export carries it,
    and a page deleted for good takes its rows with it;
  - `page_reading` — the pages each account set to Reading, locked for
    it alone ([ai.md](ai.md#reading-a-page)): a row per account and page
    (`user_id`, `page_id`, `at`; `WITHOUT ROWID`). Additive, from
    `db.PAGES_SCHEMA` as the file opens (no workspace step). Each account's
    own, like `workspace_prefs`: no zip carries it, a restore keeps the
    live rows, and it goes with the member who leaves
    (`db.delete_workspace_prefs`) and with the page deleted for good, not
    while the page is in Recently deleted;
  - `page_follows` — who hears of every comment on a page
    ([comments.md](comments.md) "Following a page"): a row per page and
    account, `level` `all` or `replies`, `at`. A person who creates, edits
    or comments on a page gets a row at `all` unless they have one; their
    own choice replaces it. Each account's own state, like
    `workspace_prefs`: no zip carries it, a restore keeps the live rows,
    and it goes with the page deleted for good and with the member who
    leaves;
  - `translation_terms` — the workspace's glossary for the PDF translated
    view ([translation.md](translation.md) "The glossary"): per target
    language (`lang`), one translation (`target`) per source term
    (`source`, compared without case: the primary key is `(lang, source)`
    with `source` in `COLLATE NOCASE`), with who set it (`by`, an account
    id) and when (`at`). What people write, so here and not in data.db: a
    backup and a replace carry it with no code of their own; a merge, a
    Gamma page export and a mirror do not, since the glossary belongs to no
    page and another workspace's terms would change how this one's papers
    translate. Its writes touch no page and go in neither log. From
    `db.PAGES_SCHEMA` as the file opens (no workspace step);
  - `workspace_prefs` — each account's prefs that name the workspace's
    pages, per `(user_id, key)`: open tabs (`open-tabs`), recents
    (`recent-views`), reading positions (`read-pos`), every key but the
    account-wide ones, last write wins by `updated_at`
    ([settings.md](settings.md)). The app's most frequent small writes,
    kept with the workspace they are about. Private to the account: a
    backup zip or export of the workspace has the table empty, none of its
    bytes left (`ws_backup.PRIVATE_TABLES`), a restore keeps the live rows,
    and an account's rows go when its membership ends or the account is
    deleted (from the workspaces it was a member of and the public ones);
  - `block_fts` — the notes index ("The notes index" below).

  Open it ONLY through `db.connect_pages_db(ws)`:
  WAL journal mode (readers never wait on a writer — several browsers,
  several members), a 10 s busy timeout, the SQL function the notes
  index calls (`db.register_functions`) and the schema statements (only
  `CREATE … IF NOT EXISTS`: no column is added on connect), all set up
  when the connection opens ("Connections" below). The file has a version
  of its own, its `PRAGMA user_version` (`db.workspace_version`; 0 is
  `db.WS_VERSION_BASE`): a connection that opens one behind on a
  workspace migration step runs the step first, after a copy of the
  workspace's two databases, before the schema statements
  ([migrations.md](migrations.md) rule 5). A raw
  `sqlite3.connect` that writes blocks or reads the notes index (a backup
  copy, a migration step, the Gamma export's in-memory file) registers the
  function itself. A restored backup is brought to the current shape
  before anything reads it or anything live is touched
  (`ws_backup._normalize_copies`, which runs the `normalize.py` steps of
  migrations 26–30 and 33 on a copy stamped below the base, the workspace
  steps above the copy's version and the notes index's rebuild, in the
  order [migrations.md](migrations.md) "Writing a step" gives; step 30's
  `highlight_shape` reshapes `pdf_position` alone, so a region's
  `image_position` and a text range's `text_position` pass through
  untouched). A
  restore never replaces the live
  change log ([workspaces.md](workspaces.md) "Export and backups"). Backups
  copy it with the sqlite backup API, which is WAL-safe. Nothing may
  `VACUUM` a pages.db: `unified_blocks` has no `INTEGER PRIMARY KEY`, so
  VACUUM may give its rows new rowids, which the notes index keys on (no
  code does; keep it that way).
- `workspaces/<id>/data.db` — what the workspace can lose and rebuild: the
  file may be deleted, and everything in it comes back on demand, free but
  for the kept translations (a model's tokens) and the recognized text (a
  run's CPU, hours for a book). Nothing a person wrote lives here. It holds `page_snaps` (the recents-card cover
  thumbnails, synced via `/api/page-snaps` — too big for the prefs KV;
  captured again as a PDF is read), the viewer's per-document manifests
  `pdf_docs` (byte size, page count, page sizes — `gamma/pdf_meta.py`,
  [pdf_loading.md](pdf_loading.md); computed again when a PDF opens), the
  kept translations `pdf_translations` / `pdf_translation_briefs`
  (`gamma/translate_store.py`, [translation.md](translation.md) "Kept
  translations"; asked of the model again, at its cost, when they are
  gone), the text recognized from scanned pages (`gamma/pdf_ocr.py`,
  [documents.md](documents.md#recognized-text)): `pdf_ocr`, a row per
  stored file (`doc_id`; `engine` the engines its live pages were read
  with, " + " between two, `''` after a forget, the `langs` and `ver`
  (`pdf_ocr.VERSION`) of its last apply, its page count `pages`, `scanned`
  its scan and picture pages and `kinds` which (JSON `{"<page>": "scan" |
  "picture"}`), each NULL before a run classified them, `rev` a counter
  for display, `stamp` the readers' caches key on, new at every applied
  change and every forget and `''` before the first, `pending` while the
  finishing steps of an apply or a forget are still to run, `at`; a forget
  keeps the row), `pdf_ocr_pages`, a row per page
  (`doc_id`, `page` 1-based, the `ver` and `langs` it was read with,
  `applied` 0 while a run has it staged and nobody reads it, `kept` when
  the page keeps its own text (a scan page's layer, or a picture page's own
  words) and has no words, `shared` the share of the
  layer's words the recognition read too, NULL without a layer,
  `words`, gzip of `{"lines": [[[text, x0, y0, x1, y1], …], …]}`, and
  `engine`, what read it: the server's Tesseract or `tesseract.js 7.0.0`;
  a forget deletes every row of the file), and `pdf_ocr_auto`, the
  automatic recognition's marker per file (`doc_id`; `state` `queued`,
  `skipped`, `done` or `declined`; `by`, who uploaded it; `at`); kept
  while a block carries the file or the workspace stores it
  (`index.purge_unused`, which asks the store only about the recognized
  files no block carries, `storage.exists`, without listing the uploads),
  and dropped when `upload_gc` purges the file (`pdf_ocr.drop`), the region pictures of a work folder's comment threads
  `annotation_pictures` (JPEG bytes by key, at most 48 MB, the oldest going
  first; drawn again when asked, [annotations.md](annotations.md)) and the
  document text index `text_fts` / `text_fts_docs` (the extracted text of
  the PDFs and text files, a row per PDF page or run of 40 lines — schema
  + queries `gamma/search/index.py`, extraction `gamma/search/indexer.py`;
  extracted again by the next search), with its `text_fts_rows` side table
  mapping a document to its rows' rowids, so a document's rows are deleted
  by rowid instead of a scan of the whole FTS table, and each document's
  bookkeeping on its `text_fts_docs` row (`units`, `ver`, `chars`, what
  `GET /api/metadata/status` reads, `format`, `lines`, `truncated`). The
  index is built on demand (a search or a chat starts the workspace's
  indexing job), in batches of about 500 units per transaction. A PDF's
  text, as the indexer extracts it, records the stamp of the recognized
  text it was read with (`index_doc`'s `ocr_stamp`, `pdf_ocr.stamp`; not
  stored in the index), and `store_docs` and
  `store_doc` store it only while that stamp is still current, checked in
  each write transaction: a text read before a recognition's apply is
  skipped, left for the next pass, and never overwrites the run's
  re-index. The rows
  of documents no block's document names (its `hash`, a duplicated page's
  included) are purged when a page or a document goes
  (`index.purge_unused`), and a replacement drops the one hash it let go
  (`index.purge_doc`). A work folder's file that crosses the keep limit
  (`vault.remote.set_doc`) purges nothing: its old hash's rows linger,
  out of every search (a search reads only the hashes pages carry), until
  the next sweep. Derived data: no migration step — the tables are
  `CREATE ... IF NOT EXISTS`, the index's from `index.SCHEMA`; an index of
  another layout (an older Gamma's `pdf_fts*`, a restored backup's) is
  dropped and made again, empty, on first use (no take-over: every
  document is extracted again by the background job), and the others come
  from `db.DATA_SCHEMA`, which every connection and a restored copy apply.
  Open it through
  `db.connect_data_db(ws)`: WAL and the busy timeout, like pages.db.
  Shared by the workspace's members.

- `workspaces/<id>/uploads/` — PDFs, images and generic file attachments
  (`/api/upload-file`), filenames are content sha256[:24] + extension (dedup;
  a PDF the proxy or a clip cached is named by its URL's hash instead;
  a document's is `hash + ext`, `documents.model.stored_name`), and
  `.partial/`, where a write in progress lives until it is complete
  ("Stored files" below).
- `backups/<time>-<label>/` — snapshots of the whole data directory's
  databases (and, on request, the uploads): the migration runner's `v<N>`
  ones (`users.db`, the workspaces' databases when a step walks them all,
  and each workspace's added as its own steps run, listed in
  `workspaces.jsonl`; newest three kept once an upgrade finishes; `backups/upgrade.json`
  names the snapshot of one that has not) and the ones admins take from
  Settings → Server or `manage.py backups`, never pruned
  ([migrations.md](migrations.md) "Backups").
- `backups/workspaces/<id>/<time>-<label>.zip` — one workspace's
  server-kept snapshots (Settings → Backups): `/api/export` zips, full
  copies, at most 20 manual ones per workspace plus the scheduled and
  "pre-restore" ones, deleted with the workspace
  ([workspaces.md](workspaces.md) "Export and backups").
- `backups/deleted/<id>-<name>-<time>.zip` — the final copy of each deleted
  workspace (the same zip format), kept 90 days: older ones are removed when
  the next copy is written and by the hourly sweep of snapshot work files
  ([workspaces.md](workspaces.md) "Export and backups").
- `backups/integrity.json` — the latest failed integrity check per database
  file (`gamma/integrity.py`), what the admins' `db-damage` notice reads;
  `backups/tasks/` holds the backup tasks.
- `backups/offsite.json` — the off-site copies' state
  (`gamma/offsite.py`): the bucket it is about, the mtime and size of each
  database and its WAL at its last copy, the mtime of each workspace's
  `uploads/` when its files last all went up, this directory's first round
  and how the last round went. Losing it costs one round that copies every
  database again and lists every workspace's files in the bucket.
  `backups/.offsite/` holds a round's database copies on their way up. The
  copies live in the bucket, under `<prefix>offsite/` and
  `<prefix>uploads/` ([debugging.md](debugging.md#the-off-site-rounds)).

**The notes index.** `block_fts` in pages.db is an FTS5 table with
external content: its content is the view `block_fts_src(rowid, block_id,
page_id, content)` over `unified_blocks`, keyed by the block's rowid, and it
holds no text of its own (snippets and the `block_id` / `page_id` columns
are read back through the view). The view shows every block inside a page
(highlights, ink, text boxes and links included) but no page's own row,
since a title is found by the library list, and no reserved row:
`parent_id NOT IN ('root', 'trash') AND page_id != ''`. Folder and label
names are rows of their trees, so they are indexed too; no search reaches
them, since every search names the pages it keeps to. The indexed text is
`textnorm(content)` (`textnorm.normalize_text`, registered on the
connection) cut at `db.NOTES_INDEX_CHARS` (20,000). A page in Recently deleted keeps its rows (its blocks keep
their `page_id`), and every search keeps to the pages it reaches
(`block_index.search_blocks` takes the page ids), so trashing and
restoring, which move only the page's own row, change nothing in the
index. Three triggers keep it current inside the writing transaction, for
the rows the write touched: after an insert, after a delete, and after an
update of `content`, `page_id` or `parent_id` that changes one of them
(the FTS5 `delete` of the old row as the view showed it, then the insert
of the new; a properties-only edit or a reorder costs the index nothing).
So every writer — an op batch, the subtree replace, a
cross-page move, an import, a restore — is searchable the moment it
commits, and inside its own transaction already. Two rules keep it exact:
a trigger's `delete` must hand FTS5 what the current rules make of the old
row, so a change to `normalize_text` ships with a migration step that
rebuilds every workspace's index (`textnorm.INDEX_VERSION` versions the
document text index only); and the rowids must never be renumbered (no `VACUUM`).
`block_index.rebuild` is the whole recovery path: the view, the table and
the triggers put in place again (`IF NOT EXISTS`; a connection applies them
as it opens, a cached one never again, so a trigger that is gone comes back
here), then `INSERT INTO block_fts(block_fts) VALUES('rebuild')`. Migration
step 28 and every restore run it (`normalize.block_fts`), and so does
Settings' rebuild (`POST /api/search-reindex`). An op batch pays the FTS write of each row it
changed: a 5,000-block import takes about 190 ms with the index against
35 ms without, a one-block edit about 0.1 ms more, a rebuild of 5,000
blocks about 55 ms (measured 2026-10).

Workspace ids are random tokens (`workspaces.new_workspace_id`), so renaming
an account or a workspace never moves files. `db.safe_ws_id` / `safe_doc_id`
guard every path built from one. The background passes over every workspace
(startup's schema pass, the trash sweeper, the stored-file reconciliation)
walk `db.workspace_ids()`: the directories on disk whose name is a
workspace id, whether or not users.db still lists them. The migration steps
keep their own walk.

**Accounts are named by id.** An account is `users.id` everywhere it is
stored: the `user_id` columns, `created_by` /
`added_by` / `invited_by` / `owner`, `share_users`, the sealed publisher
snapshots, the backup task files (`owner`), and in every workspace's
`pages.db` the op log's and the change log's `actor` and a trashed page's
`deleted_by` (beside the labels of writers that are no account,
`link:<name>` and `mirror` — `auth.actor_of`). The username is what people
see and type: the API takes and answers usernames (members, invitations,
share people, the admin's user rows, presence), and nothing a client sends
or reads needs an id. The two translations are `db.account_id(conn,
username)` and `db.account_name(conn, user_id)`, each one indexed lookup;
`db.account_names(conn, ids)` is the second in one query for a list, and
lists of people are joined to `users` in their own query, never looked up
row by row. A request carries both (`request.state.user_id`, what storage
takes; `request.state.user`, what is shown and logged), and so does a page
socket's peer. A rename changes `users.username` and nothing else that
names the account ("manage.py CLI" below); a
deleted account's id is never reused, so nothing of it passes to a later
account that takes its name.

**Connections.** `connect_users_db`, `connect_pages_db` and
`connect_data_db` return a `db.Connection` from a cache kept per thread and
per database file. Its `with` block commits (rolls back on an exception)
and hands the connection back instead of closing it, so the WAL check, the
pragmas below, the schema statements and `textnorm` (and, on a pages.db
behind, its pending migration steps) run once per connection, not once
per request: `with connect_pages_db(ws): pass` went
from about 2 ms to under 20 µs on Windows (measured 2026-10). A connection
comes back in the state a fresh one has: its cursors are closed (an
unfinished SELECT would hold its read snapshot into the next block, which
would then read old rows and keep checkpoints from finishing), and
`row_factory` and the progress handler are reset. One still in a
transaction, with a database attached, or in rollback mode is closed
instead. A connection is never used after its `with` block. `close()`
closes one for good, past the cache; that is how the startup pass opens
every workspace without filling it. A raw `sqlite3.connect` (a backup copy,
a snapshot) is wrapped in `contextlib.closing`. The request handlers that
open connections are sync defs, in the threadpool
([debugging.md](debugging.md) "Gotchas worth knowing").

- **Per thread.** A sqlite3 connection is used by one thread at a time, and
  AnyIO's worker threads go from one request to the next. A block that
  opens a file while its thread's cached connection to it is in a `with`
  block (a helper called inside one) gets a connection of its own, closed
  at its end: sharing one would let the inner block's commit end the outer
  block's transaction, and its rollback undo it. Connections are opened
  with `check_same_thread=False` only so that another thread may close an
  idle one.
- **Bounds.** A thread keeps at most `db.CACHE_FILES_PER_THREAD` (8) idle
  connections and the process `db.CACHE_MAX_IDLE` (128, each holding its
  file and WAL open), the least recently used going first. One idle for
  `db.CACHE_IDLE_S` (120 s) is closed by the next acquire on any thread or
  by the maintenance tick, and so are the idle ones of a thread that ended.
  Before it reuses a connection, the cache checks that the path still names
  the file the connection opened (device and inode), so a file replaced
  behind it is opened afresh.
- **Removing or replacing files.** `db.close_workspace_connections(ws)`
  closes every idle connection to a workspace's databases, whichever
  thread's, and flags the ones in a `with` block to close at its end.
  `workspaces.remove_files` runs it before each try of the rename and of
  the removal, `remove_leftovers` before it removes a `.deleting-*`
  directory, and `backups.restore` closes every connection
  (`db.close_connections`, also run at exit) before it copies files back.
  On Windows an open handle keeps a directory on disk and its WAL files
  locked; elsewhere a cached connection would go on reading the old file.
  A workspace restore (`ws_backup`) writes into the live files through
  SQLite (an attached copy, the backup API) and needs neither. Code that
  removes, moves or replaces a database file calls it first.
- **Pragmas**, set once per connection beside WAL and
  `synchronous=NORMAL`: `cache_size` 4 MiB (`db.CACHE_KIB`, twice SQLite's
  default: at most 512 MiB over 128 idle connections, far less in practice,
  since the cache holds only pages read since the file last changed and a
  write by another connection empties it), `temp_store=MEMORY`,
  `journal_size_limit` 64 MiB (`db.JOURNAL_SIZE_LIMIT`, what a WAL is cut
  back to when it starts over), and on pages.db `mmap_size` 256 MiB
  (`db.MMAP_BYTES`; address space, not memory: its reads come through the
  OS's page cache instead of the connection's).
- **Maintenance.** `gamma/db_maintenance.py`'s `tick` runs every five
  minutes (`EVERY_S`) from the app's `every()` loop. It closes the idle
  connections due to go (`db.evict_idle`). It truncates a WAL larger than
  16 MB (`WAL_TRUNCATE_BYTES`) with `PRAGMA wal_checkpoint(TRUNCATE)` on a
  connection that never waits: a writer at work or a reader on an older
  snapshot makes it give up until the next round, rather than hold new
  writers back. It runs `PRAGMA optimize=0x10002` (with `analysis_limit`
  1000, `ANALYSIS_LIMIT`) on each database the cache holds a connection to
  (`db.cached_files`), four hours (`OPTIMIZE_EVERY_S`) after this process
  first saw it in use and every four hours after. It reads file sizes and
  the cache and never opens every workspace, and logs one `[db]` line when
  it truncated or optimized something.

The journal mode lives in the file. A new workspace's `pages.db` and
`data.db` are created in WAL mode (`seed.create_workspace_files`), and the
startup pass opens every existing one (but a workspace behind on its
migration steps, which the background walk after it opens). A connection
reads the mode and
switches a file still in rollback mode (`db._wal`), without waiting: the
switch needs the file to itself, and SQLite answers "database is locked" at
once while another connection has it open. A connection that cannot switch
works in the file's mode and is closed at the end of its block rather than
cached, so a later one tries again.

## Stored files

`gamma/storage.py` writes and keeps them, and `gamma/upload_gc.py` keeps
track of the ones nothing uses.

- **The store.** A workspace's files live in its `uploads/`, one file per
  name, on the data directory's disk. The store's calls in `storage.py`
  are `put`, `exists`, `size`, `stat` (size and mtime of one file),
  `open_path`, `delete`, `delete_workspace`, `list` (name, size, mtime),
  `touch`, `usage`, `partial_dir` / `put_path` (a file assembled in
  `.partial/`, stored by a rename) and `sweep_partial`; `check_name`
  refuses a name that is not one path segment. Every read and write of a
  stored file goes through them. The writers are `storage.store_pdf` /
  `store_file` (hashed names, dedup, quota), `storage.store_pdf_stream` (an
  upload spooled to disk and hashed as it arrives, `storage.Spool`),
  `storage.store_pdf_path` (the
  same for an upload in parts, below), `storage.put_upload` (bytes under
  a name chosen elsewhere: a clip, a mirror's pull, a restore, a stripped
  PDF, the AI chat's re-download) and `storage.put_path` (a file spooled
  to `.partial/` under such a name: the proxy's cache, an off-site pull).
  `storage.find_upload_file` gives a stored file's path to read
  (`pdf_text`'s MuPDF reads, the zip writers, the PDF exporters); a module
  that reads stored files as it works (the exporters, `ink.read_upload`,
  the PDF writers, a mirror's ink merge) is handed them as one callable,
  `storage.files(ws)` (`name -> Path | None`), and builds no path of its
  own. The presence checks, the GC's listing and
  purge, the quota, the backup zips and a workspace's deletion call the
  store directly; only what works on the directory whole (a server backup,
  the off-site copy, a migration) goes past it. A bucket only ever holds
  the files' off-site copies
  ([backups.md](backups.md#snapshots-and-copies-in-a-bucket)).
- **Linked files.** On the desktop app's own server a name may instead be
  a PDF read where it is on this computer: a page's document at `path`
  ([documents.md](documents.md)), whose stored name a `vaults.db`
  `linked_files` row maps to the path
  ([synced_vaults.md](synced_vaults.md#a-file-read-where-it-is)).
  `open_path`, and what reads through it, find one when its size and time
  are as recorded; one whose stat moved reads as nothing and the read tells
  `gamma/linked_files.py` (`storage.linked_moved`), whose worker hashes it
  and replaces the page's PDF. `storage.readable` asks whether a name can
  be read at all; `exists`, `size`, `stat`, `touch` and `list` stay
  "stored here", which keeps a linked file out of the quota, the orphan
  purge, backups, the off-site copy and a mirror. `storage.linked_stat` is
  the one look at such a file: at most one stat a path a second, and a disk
  that does not answer is offline for 30 seconds with no look at all.
- **Written whole.** Every writer above goes through `put`, and `put`
  through `storage.write_atomic`. The bytes go to a temp file in
  `uploads/.partial/`, are flushed to disk and renamed over the name. A
  write cut short (a full disk, a killed process) leaves nothing under the
  name, never a truncated file that a later upload of the same bytes would
  take for stored.
- **In parts.** A PDF past 32 MiB comes in parts (`gamma/upload_parts.py`,
  `POST /api/uploads/parts`, [api.md](api.md)): a proxy in front of the
  server caps a request's body (Cloudflare at 100 MB), and a part stays
  well under that. `kind: file` takes any other file the same way and
  stores it as `POST /upload-file` would (its name's extension, the same
  refusals; a mirror pushes its large files so). The parts are appended, one request each and in order,
  to a file in `uploads/.partial/` (`storage.partial_dir`) and hashed as
  they land; finishing checks the PDF header and stores the file under its
  digest by a rename (`storage.store_pdf_path` → `storage.put_path`), so
  the last request is as quick as a small upload's. The size and quota
  checks run when the upload is opened, before a byte travels; a dedup hit
  at the end adds nothing, like a re-upload. The sessions live in the
  process (one per token, bound to the workspace, at most 8 open per
  workspace, dropped after an hour untouched); a restart forgets them and
  the client starts over, and the files they left go with the partial
  sweep below. The web client (`shared/lib/uploadParts.js`) resends a part
  the network lost from the byte the server says it holds and asks the
  server to drop an upload it stopped; the browser extension speaks the
  same protocol (`extension/worker.js`), and so does the import review's
  upload, into its staging rather than the store
  ([import_export.md](import_export.md)).
- **Dedup repairs.** A dedup hit compares the sizes and rewrites a copy an
  older write left short. For a PDF only when the stored bytes are the start
  of the new ones: a PDF whose embedded annotations were stripped keeps its
  name with other bytes.
- **Checked names.** Bytes that arrive under a name someone else chose (a
  mirror's pull) are checked first (`storage.matches_name`: a PDF must be a
  PDF, anything else must hash to its name). Bytes that are not what the
  name says are dropped, so a captive portal's page never becomes a stored
  PDF. Nor does half of one: a pull that ends short of the length the
  remote announced is refused before the check ([mirror.md](mirror.md)).
- **What counts as a reference.** `storage.upload_refs`, the one grammar:
  `/api/uploads/<name>` anywhere in a block's content or properties (images,
  file chips, `ink_url`, a picture's `picture.url`, a document's `doc.url`
  when that is an upload's address), a block's document (its stored file,
  `hash + ext`, the view's `file`: stored, read in place, a URL page's
  cached copy and a duplicated page's original alike;
  [documents.md](documents.md)), and a highlight's
  `pdf_position.doc_id` and `pdf_position.prev.doc_id` (a picture's
  region names the version it was drawn on in `image_position.hash`, which
  holds nothing: regions are never relocated, and the version a thread on
  one needs is held by the thread's anchor; a range of a text file names
  the version it was measured on in `text_position.hash`, and its `prev`
  and `closest` a `hash` each, which hold nothing either: a range carries
  its own quote and context, so the run that places it again reads the new
  version alone and keeps no old one). Those two name the
  file a highlight's rectangles were measured on, after a replacement: a
  pending highlight's `prev` (and a lost one's `doc_id`) is its reference,
  the version it is matched from at every later replacement, and stays
  until the highlight is resolved (Accept, Use closest match, a move,
  Discard, or a run that places it solid), however many replacements come
  between; the stamp on rectangles a run then moves (an in-between
  version's) goes with that run. So **a pending highlight holds the file it
  is matched from**: its review card's Before picture and every later run
  read it ([highlight_relocation.md](highlight_relocation.md#the-reference)).
  `unstored` names no file. A mirror's file transfer and
  a page export's file list read references through it too, with
  `held=False` where a copy goes elsewhere: a mirror (and a page published
  to the share host) and an export through a share carry what the pages
  show, not the older PDF a pending highlight holds, which a share would
  not serve (`GET /api/uploads/<name>?share=` answers only a page's own
  file and the `/api/uploads/` names in it). The owner's own export and a
  backup carry it. A saved AI
  conversation's pictures count as well: `/api/uploads/<name>` in the
  `chats` and `chat_history` messages ([ai.md](ai.md#pictures));
  `upload_gc.referenced` reads both. So does the PDF an open `zotero_file`
  conflict keeps (its `base`'s `doc_id`, `<doc_id>.pdf`, which
  `upload_gc` reads itself, since no block holds it): Zotero's file, kept when Gamma's
  went over it, for that conflict's "theirs"
  ([zotero_sync.md](zotero_sync.md#pdfs)). Once the conflict is kept or the
  link is removed it is an ordinary file again; "theirs" makes it the
  page's PDF. And **an open thread holds the version it was opened on**:
  the file its root's `anchor.doc_id` names (`annotations.anchors.held_file`,
  `<doc_id>.pdf`) while the root is neither resolved nor orphaned, held
  (in `names`, never in `shown`), so a work folder's build that a
  comment was made on outlives the rebuilds after it until the thread is
  resolved ([annotations.md](annotations.md) "The commented version kept").
  And **the journal of changes holds the files its records name**: every
  `agent_changes` row's `revert` (`upload_gc._references`), decided or
  not, since a rejected new picture's or drawing's file is named nowhere
  else and a Redo puts it back ([ai.md](ai.md#reviewing-changes)). The rows
  go with their page deleted for good, and with the journal's prune, so
  those files are collected then.
- **Unreferenced files are kept for 30 days.** When the last reference to a
  file goes (its block deleted, a page's PDF detached or replaced by a new
  version), the file stays on disk and is served as before. Its name is
  recorded in `upload_orphans` with the time. An undo, a cut pasted in a
  later batch, a block moved to another page, an AI edit or a re-attached
  PDF brings a reference back. The writer then clears the record in its own
  transaction (`upload_gc.claim`: the op batches, `PUT
  /blocks/{id}/children`, `blocks_store.create_page`). An upload of the same
  bytes re-dates the file (`storage.touch`: `os.utime`), which restarts
  both the upload grace and the 30 days. It does so under the workspace's `upload_gc.guard`, the
  lock the purge holds from its check to its delete, so a re-upload lands
  either before the check (the file stays) or after the delete (the bytes
  are written again). Until it is purged, an unreferenced file counts against
  the quota like any other.
- **A shorter life.** `upload_gc.retain(ws, name, keep_s)` keeps one file
  for `keep_s` seconds instead of 30 days once nothing references it: a
  row of `upload_retention` (`name`, `keep_s`, `since`). The replacement
  writes it for the file a page let go of when it was asked
  `keep_old_days` ([api.md](api.md) `PUT /pages/{page_id}/attachment`),
  which every PDF sent back from disk asks, for a day
  ([synced_vaults.md](synced_vaults.md#a-round)). A file nothing
  references then gets its `upload_orphans` record at once, past no upload
  grace (it was attached, not just uploaded). A file only highlights hold
  keeps its row for when the last of them goes, and then goes after its own
  keep, unless the run that follows made it a highlight's reference (a
  pending one's `prev`, a lost one's `doc_id`): the run claims the files its
  written positions name, which removes the row, so the version a highlight
  waits on keeps the usual 30 days once it is let go. A file some block still shows (another page's
  document, a duplicated page's included, an image) gets no row: it is
  no build let go of, and keeps its 30 days for when that reference goes
  too. The keep counts from both the record and the mtime, as the 30 days
  do. A reference written to the file again removes the row
  (`upload_gc.claim`), and the purge and the full pass drop the rows of
  the files they delete or no longer find, and the full pass those of
  files a block shows again (a writer past the op path).
- **Who notices.** An op batch knows the names it stopped referencing
  (`dropped_uploads` on `apply_ops`'s result; `ops.delete_page` and the
  subtree replace likewise). It hands them to `upload_gc.schedule`, a check
  on the module's own thread a couple of seconds later, never in the
  request. A batch that drops nothing (typing in a block that keeps its
  image, a folder change on a PDF page) costs nothing.
- **The full pass.** `upload_gc.reconcile` is one scan of the blocks and
  the AI chats that mention an upload, diffed against the directory's listing
  (`storage.list`). It runs for every
  workspace a minute after startup and every six hours, and catches what
  writers outside the op path (imports, a restore, a mirror) left behind. It
  records unreferenced files older than the 15-minute upload grace (an
  upload is stored before the block that names it). It clears the records
  of files that are referenced again or gone, removes day-old temp files
  from `.partial/` (an upload in parts that never finished among them),
  and purges. A workspace whose
  pages.db cannot be opened is logged as an error and the pass goes on to
  the next.
- **The purge.** A file whose record and mtime are both older than its
  keep (30 days, or its `upload_retention` row's) is deleted
  (`storage.delete`); a purged PDF's recognized text (`pdf_ocr`,
  `pdf_ocr_pages` and `pdf_ocr_auto` in data.db) goes with it after the commit
  (`pdf_ocr.drop`). The references are read again under
  the workspace's write lock first, so no batch can add one meanwhile, and
  each due file's date with them, one file at a time (`storage.stat`,
  never a listing of the workspace while writers wait; once the purge has
  its cap's worth it asks no more). The purge refuses (a
  warning in the server log, nothing deleted) when the pages.db looks wrong:
  no root row, no pages, a failing `PRAGMA quick_check`. One purge deletes
  at most `upload_gc.purge_cap` files: 100, or a fifth of the workspace's
  files when that is fewer, but never fewer than 10. It takes the longest
  due first; the rest wait for the next full pass, and a warning in the
  server log says how many. So a backlog goes a cap every six hours: an
  Empty of Recently deleted that let 300 PDFs go makes them all due on one
  day, thirty days on, and in a workspace of 1,000 files they go in three
  passes, within a day. The cap still bounds what one pass can take from a
  pages.db that reads wrong in a way the checks miss. A restore starts the
  restored records' 30 days over and drops the shorter lives
  (`upload_gc.restart_clocks`), so it never makes a file due soon.
- **Elsewhere.** A workspace's deletion removes its files with its
  directory (`workspaces.remove_files`, `storage.delete_workspace`). A
  backup zip reads the files through the store, and a restore puts the ones
  the workspace lacks.

## Schema versions

`db.py` always creates the current shape and alters nothing on connect. An
existing data directory is brought up to it by the numbered steps in
`gamma/migrations.py`, with a snapshot first: the global ones at every
server start (`users.db`'s `user_version` is the data directory's
version), each workspace's own ones when it is first opened after the
upgrade or by the background walk after startup (its `pages.db` has a
`user_version` of its own; a new workspace is stamped current). A
directory this build cannot upgrade (newer, or below `MIN_UPGRADABLE`) is
not served: the server shows one page saying what to do instead
(`gamma/standby.py`).
`db.connect_users_db()` raises
`SchemaOutdated` on an old file so nothing reads it with new assumptions;
a workspace whose own step fails answers a 503 with the guidance while the
others are served. A backup restore runs the workspace steps above the
backup's version, and the content normalization of a workspace's files
(`gamma/normalize.py`) on a copy stamped below the base. Rules,
versions, the floor and how to write a step:
[migrations.md](migrations.md). A server linked to Gamma Cloud
reports its schema version, with its build, to the account server
([cloud_accounts.md](cloud_accounts.md), "The server list").

## Auth model

`session` cookie → middleware resolves `request.state.user_id` and
`request.state.user` (+ `is_guest`, `is_admin`, `default_ws`);
`require_user_id` / `require_personal_user_id` hand an endpoint the id,
`require_user` / `require_admin` the username. It reads users.db in a worker thread
(`auth._off_loop`, with its own `AUTH_THREADS` tokens), never on the event
loop, and caches nothing: a session revoked by a logout, a password change
or `manage.py` (another process) ends with the next request. A guest
account past its lifetime is deleted by the middleware on its next request
(which then runs signed out), or by the sweeper `gamma/guests.py` runs in the app lifespan every 10 minutes. Both go
through `workspaces.delete_account`, the one account deletion, which the
admin API and `manage.py delete-user` use too ([guests.md](guests.md)).

Which workspace a request reads or writes is a second decision
(`require_ws` / `resolve_ws` / `require_ws_writer` —
[workspaces.md](workspaces.md)): `?ws=` or the `X-Gamma-Workspace` header,
else the account's default workspace, gated by membership and role. Share
tokens grant access to ONE page (any page — paper or plain notes), or to the
pages filed in ONE folder or below it (by the folder's id), of one workspace for the audience the sharer
chose: endpoints that support shared views resolve the workspace from the
share token (`resolve_ws` — the token wins over the visitor's own session
for choosing whose data is read) and confine reads to the pages in reach
(`share_scope` + `assert_block_in_scope`). A stored file is in reach when
a block of those pages names it, or when an edit share's visitor has just
stored it through that share (`routers/uploads.py`
`_share_reads_own_upload`, remembered for `SHARE_READ_TTL_S`, 5 min), so a
picture dropped on a shared page shows before its block is saved. Write
endpoints require a member
with the editor or owner role (`require_ws(write=True)`), except the block
writers, which accept an `edit` share through `require_ws_writer` under the
same scope, and the comment writers, which take any member and any signed-in
account a share admits (`require_commenter`, [comments.md](comments.md) "Who
may comment"). Keep that distinction when touching endpoints. Full
endpoint/auth table: [api.md](api.md).

**Sign in with Gamma Cloud** (`gamma/cloud_auth.py`,
[cloud_accounts.md](cloud_accounts.md)) is a second way to mint a session
row, not a second identity: the callback verifies the account server's ID
token, finds the `identities` row (or links, claims or provisions one per
the admin's policy), inserts the same `sessions` row the password login
does (marked `via = 'cloud'`) and sets the same cookie. The hourly grant
check (`gamma/cloud_sync.py`) deletes those rows, and only those, once the
account server refuses the account's grant. An account the cloud
provisioned has an EMPTY password hash and the password login refuses it.
`manage.py set-password` gives it one. The settings live in the `settings`
KV: `cloud_issuer`, `cloud_client_id`, `cloud_client_secret`
(Fernet-encrypted with the data directory's key), `cloud_policy` and
`cloud_share_host`. A provisioned container takes them from `GAMMA_CLOUD_*`
instead. The same KV keeps `cloud_device_id` (this install's name at the
account server) and `cloud_server_url` (a sidecar's loopback address for the
server list).

## First-run seeding

The APP seeds the first admin, not launcher scripts — `seed.ensure_admin_seed()`
runs at startup and creates an "admin" account (with its personal workspace)
and a RANDOM password printed once to the console (env-overridable via
`GAMMA_ADMIN_USER` / `GAMMA_ADMIN_PASSWORD`) ONLY while zero non-guest
accounts exist. Deliberately not keyed on "no admin exists": auto-adding an
admin login to an upgraded multi-user instance would be a backdoor — those
get a startup hint to run `manage.py set-admin`. `seed.create_workspace_files`
writes a workspace's empty files. `workspaces.ensure_personal` gives an
account its personal workspace; with `welcome=True` (every account-creating
path) `seed.seed_welcome` adds the Welcome page, its sample PDF and the
Sketchbook ([onboarding.md](onboarding.md)). No guest account is seeded: each guest
login makes its own.

## manage.py CLI

User CRUD: `create-user` (without a password: an account the password
login refuses until `set-password`), `set-password`, `set-admin`,
`rename-user`, `delete-user` (`workspaces.delete_account`: also the
workspaces only that account owned, each copied to `backups/deleted/`
first — refused when a copy cannot be written; guest accounts too), `list-users`,
`list-identities` / `link-identity` / `unlink-identity` (the Gamma Cloud
identity of an account, [cloud_accounts.md](cloud_accounts.md)),
`hosted-sync` (a hosted container's plan sync, run once and printed;
[cloud_accounts.md](cloud_accounts.md) "Hosted containers"),
`sweep-guests [--all]` (delete the expired guest accounts now; `--all`
every guest), `setup` (idempotent: a personal workspace for every account +
missing files; creates no guest). Workspaces: `list-workspaces`,
`create-workspace <name> <owner> [shared [public [viewer|editor]]]`, `set-member
<ws> <user> <owner|editor|viewer|none>`, `set-access <ws> <private|public>
[viewer|editor]`. Data directory: `migrate`
(`--status`, `--dry-run`; `--global-only` runs the users.db steps and leaves
each workspace's own to the server), `backups` (list, naming automatic and damaged
ones; `--create [--uploads]`, `--delete`, `--restore`, `--prune` — the
automatic pre-upgrade snapshots only), `offsite` (`--list [ws|users]`,
`--restore <ws|users|all> [--at <stamp>] [--uploads]`: the off-site copies
in the bucket, [debugging.md](debugging.md) "The off-site rounds")
and `litestream-config [--out <path>]`. Every command but `migrate`,
`backups`, `offsite` and `litestream-config` refuses an outdated data
directory.

`rename-user` changes the account's username and nothing else that names
it: every row, file and op log names the id. The one convention that
follows is the name of a personal workspace of the account still named
after it. Sessions, share links, tokens, backup tasks and running jobs go
on as they were, and no file moves. `routers/admin.rename_account` is the
one rename, shared with the Users pane. Commands take usernames throughout
and translate them to ids (`db.account_id`).

`set-password` revokes the account's existing browser sessions and integration
tokens, matching password changes through the admin API.

## User management GUI

`gamma/routers/admin.py` (`/api/admin/users*`, `/api/admin/workspaces`),
frontend [SettingsUsers.jsx](../../frontend/src/settings/SettingsUsers.jsx): admins
manage accounts from Settings → Users: a searchable list (People · Admins ·
Guests), one editor per account (rename, password, the admin privilege,
the storage quota, delete), the default quota, who waits to join, sign-in,
guests and reports. Everyone's own page is Account & sync
([SettingsAccount.jsx](../../frontend/src/settings/SettingsAccount.jsx)),
which reads no `/api/admin/*` path: its storage is `/api/workspaces/mine`'s
`account`, and an admin's head leads to their row in Users. Each account row lists the account's personal workspaces
(from `/api/admin/workspaces`) with Open / Manage — the workspace dialog in
admin mode. Shared workspaces are not per account: an admin sees every
one in Settings → Workspaces' list and makes them from its New menu
([SettingsWorkspacesAdmin.jsx](../../frontend/src/settings/SettingsWorkspacesAdmin.jsx),
on top of `/api/admin/workspaces` + the workspace API, which admins pass
without membership — [workspaces.md](workspaces.md)). Backups are not here: every workspace's
export/import lives on its row in Settings → Workspaces and its snapshots
in Settings → Backups ([workspaces.md](workspaces.md)); admins reach any
workspace from Settings → Server (`/api/export?user=` still serves an
account's default workspace to scripts). A guest's workspace can be
exported but never restored into. Rails: a guest account takes storage
limits and deletion but no password, admin flag or new name; no
self-delete; the last admin can't be demoted or deleted. Deleting an
account (`workspaces.delete_account`) deletes its personal workspaces and
the shared ones it alone owned (the job's result lists them); shared
workspaces with another owner survive. Each deleted workspace is copied to
`backups/deleted/` first, all or nothing: when a copy cannot be written the
account stays and the job fails with which workspace ("nothing was
deleted — …"; 507 from the scripts' `DELETE /api/admin/users/{name}`). The
pane deletes through an `account-delete` job ([tasks.md](tasks.md)): the
account's row shows its progress with Stop and offers nothing else
meanwhile, and the listing reads again once it ends; a second start of
the same delete answers its job. Who may delete whom is checked as it
starts, again as it runs, and at its point of no return, under the users.db
write lock in the transaction that takes the account's admin flag and its
sessions away: of two admins deleting each other at once, the second finds
its starter no admin any more and is refused, its copies gone again.
Account deletes pass their
final copies one at a time, so of two co-owners deleted together the
second sees its shared workspace now going with it, and stops ("delete it
again") instead of taking it without a copy.

## Storage limits

`gamma/server_settings.py`: the per-account total quota (`quota_mb`, 0 =
unlimited); the server-wide default in the users.db `settings` KV, per-user
overrides in the nullable `users.quota_mb` column (NULL = inherit, explicit
JSON null clears). One file has no size cap: the `users.max_upload_mb`
column and the `max_upload_mb` settings key are not read. An account's
quota applies to uploads into its PERSONAL
workspaces, and its usage is their stored files together
(`storage.usage`) — nothing anyone uploads into a shared workspace counts
against a person. A shared workspace is checked against its own
`workspaces.quota_mb` (NULL = unlimited; admins set it in Settings →
Workspaces or Members & sharing). `workspace_quota(ws)` resolves the quota
that applies. `check_upload_allowed(ws, n)` hard-gates `/api/uploads`, `/api/upload-image`,
`/api/upload-file` and the imports (507 over quota;
already-stored hashes always pass — dedup adds no bytes); `can_store`
soft-gates best-effort caches (proxy `save=1`, ai_context re-download).
A check reads the usage without walking the files. `storage.usage` lists
a workspace's `uploads/` once, keeps the total for a minute, adjusts it on
the store's own writes and deletes, and lists again once the directory's
mtime moved (a file added or removed by anything else). The
check runs on every stored write, an ink merge's under the workspace's
write lock: with 2,000 files it takes 0.12 ms, where two walks of the
directory took 48 ms (Windows, measured 2026-10).
`GET /api/quota` = the request's workspace: the limits that apply,
`used_bytes` (the account's total for a personal workspace, the workspace's
own for a shared one), `workspace_bytes` (this workspace's), and `account`
— the person whose limits these are, "" for a shared workspace;
deliberately NOT part of `/api/session` (identity only). Backup-restore imports are unmetered.
Details + UI in [settings.md](settings.md).

## Server dashboard and log

Settings → Server opens with an **Overview** (`GET /api/admin/server-info`,
`gamma/version.py`, [api.md](api.md)): tiles for the build (`v<version>`
from `GAMMA_VERSION`, stamped by the Docker build and the desktop shell;
"dev build" for a checkout), uptime, the warnings and errors logged since
startup (`logbuf.counts()`; the tile opens the Log filtered to them), the
network, the last database check and the newest snapshot — then
**Updates**, whose row compares the build with
the newest GitHub release (cached; "Check now" refetches; `GAMMA_UPDATE_CHECK=off`
for air-gapped servers, where the row says the check is off and offers no
Check now). A Docker image built from a push or a branch
rather than a release is `v<tag>-dev.<n>` (`n` commits after the newest
`v*` tag) and also compares against its branch (`GAMMA_BRANCH`): commits
there that this build lacks are an update to `v<tag>-dev.<m>`, the version
that branch's next image carries, with a "What's new" link to GitHub's
comparison. A Docker server cannot update itself, so an
available update only says which image to pull. The desktop app's server
says who installs it instead (`GAMMA_UPDATES` from the shell): `desktop`,
the app's own updater, or `store`, the Microsoft Store. The Store has a
release only once Microsoft certifies it, one to three days after GitHub.
So a Store install shows the release without the warning tone, with an
Open Store button (`ms-windows-store://downloadsandupdates`), and raises
no notice. The Mac App Store build's server (`mas`) may point at no other
way to update. The shell switches its check off (`GAMMA_UPDATE_CHECK=off`),
and the row only says the App Store delivers updates, with no Check now.
The server inside the iPad and Android apps (`app`, set with the check
off by `backend/gamma_mobile.py`, [ipad.md](ipad.md) "The environment")
is part of the app on that device, which brings its updates: the row says
so, with no Check now and no pull instructions, the build tile reads
"Inside the Gamma app" when the server has no commit, and neither `mas`
nor `app` raises an update notice.
Things worth an admin's eye are logged at WARNING — a
share-link visitor over the write throttle, an address probing unknown
share links ([api.md](api.md) "Link visitors") — so the tile turns amber
and the log's "Warnings and errors" filter shows them. An admin who never opens the
pane still hears of a newer release and of logged errors: both are notices
(`gamma/notices.py`, `GET /api/notices`), the red dot on the account
button whose links lead to the Latest version row and to the Log at its errors — [settings.md](settings.md) "Notices".

The bucket is set up, and the environment's off-site rounds followed, in
Settings → Backups, not here (`/api/admin/offsite`,
[backups.md](backups.md#snapshots-and-copies-in-a-bucket)). The rounds'
status (`offsite.status`) reads no database: the last round is kept in
memory and in the state file, so a restart still shows it.

**Data safety › Check databases** (`POST /api/jobs/db-check`, `gamma/integrity.py`):
"Check now" runs SQLite's `PRAGMA quick_check` on `users.db` and on every
workspace's `pages.db` and `data.db` as they are, changing nothing, and
lists each damaged file with what SQLite found. A server of many big
workspaces reads for minutes, so the check is a background job (`db-check`,
[tasks.md](tasks.md)) whose progress counts the files under the row; a
workspace being deleted is left out. `POST /api/admin/check-databases`
answers the same in one request, for scripts. Every snapshot checks its
database copies the same way (server backups, workspace snapshots, the
copy a restore is about to put in place). The latest failure per file is
kept in `backups/integrity.json` until a later check of that file passes,
and while any is there admins get the `db-damage` notice. A damaged file is
best replaced from a backup: a workspace restore, or a server snapshot with
the server stopped.

`gamma/logbuf.py`, `GET /api/admin/logs?after=<seq>`: all backend logging goes
through `logbuf.log` (a `logging` logger — use it, not `print()`), which tees
to the console and a scrubbed in-memory ring buffer (2000 entries, gone on
restart; the latest 200 warnings and 200 errors are also kept in rings of
their own and listed before it, so busy info lines never push out what the
Overview's Log tile counts) shown admin-only in Settings → Server → "Log",
with a level filter (All / Warnings and errors / Errors) and a badge per
non-info line. Secret-shaped
substrings (Bearer/sk- keys, `password=`/`token=` pairs, 40+-char urlsafe runs
— session/share tokens) are masked at insert time; the one-time seeded admin
password in `seed.py` stays a raw `print()` on purpose and must never route
through the logger. `uvicorn.access` is deliberately not captured (its lines
carry `?share=` query strings); the middleware's `[http]` line covers requests
path-only.
