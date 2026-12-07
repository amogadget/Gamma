# Data migrations

How the data directory moves from one Gamma release's shapes to the next,
safely and without accumulating patches. Code: `gamma/migrations.py`
(runner + numbered steps), `gamma/normalize.py` (content normalization of a
workspace's files), `db.SCHEMA_VERSION` and `db.WS_VERSION_BASE`,
`manage.py migrate` / `backups`.

## The rules

1. **Two stamps, one number.** `PRAGMA user_version` of `users.db` is the
   data directory's version. Each workspace's `pages.db` has a
   `user_version` of its own: the newest step whose per-workspace part has
   run on that workspace (`db.workspace_version`). A `pages.db` stamped 0
   is at `db.WS_VERSION_BASE` (33): every workspace that existed when the
   stamps came had had every step up to 33 from the runner that walked them
   all, so none had to be walked to get a stamp. A new workspace
   (`seed.create_workspace_files`, which accounts, guests, imports and
   mirrors go through) is stamped `db.SCHEMA_VERSION`, what the running
   code expects. `db.py`'s `CREATE TABLE` statements always describe the
   current shape; nothing is patched on a read.
2. **A release that changes stored shapes ships one numbered step** and
   bumps `SCHEMA_VERSION`. The step is the whole change — moved files,
   rebuilt tables, rewritten rows — written to be re-runnable (it checks
   what it is about to do). Never bump without a step, never add a step
   without bumping. From version 34 on a step declares its scope: a
   *global* part in `migrations.STEPS`, a function of the `users.db`
   connection run at startup, and/or a *workspace* part in
   `migrations.WORKSPACE_STEPS`, a function of one workspace's files run as
   rule 5 says, both under the step's version and name. A global part never
   touches a workspace's files. Steps 20 to 33 are global functions; those
   that change every workspace walk them themselves (`_each_pages_db`,
   which stamps each `pages.db` it changed with the step's version).
   A workspace part also moves `migrations.workspace_format()`, the shape
   two servers syncing a workspace compare: a clone and its origin pause
   until both run the step ([mirror.md](mirror.md) "The data format").
   A workspace part that only adds a column SQLite derives from the rows
   stored before it is the exception (`migrations.DERIVED_STEPS`, steps
   47, 48 and 53): copies on either side of it hold the same data, so
   `workspace_format()` passes it by and a mirror keeps syncing. So is a
   workspace part that changes only tables no copy of the workspace keeps in
   step with another, such as the comments, the Sends of before step 65
   and a computer agent's conversations (`migrations.LOCAL_STEPS`, steps
   54, 58, 59, 60, 62, 63, 64, 65, 66, 68, 69, 73 and 74):
   a mirror never sends them, so two copies on either side of it still
   agree.
   An additive table in a workspace's `pages.db` or `data.db` (a new
   table, nothing existing changed) needs its `CREATE ... IF NOT EXISTS`
   statement in `db.PAGES_SCHEMA` / `DATA_SCHEMA` only, with no workspace
   part and no format bump: every connection applies those statements
   when it opens a file (`db._open_ws_db`), and so do a new workspace, a
   restored copy and the Gamma export. An index over columns or
   expressions the file already has is additive the same way
   (`idx_ub_zotero_key`). The release's versions row says so.
3. **The runner goes first.** `migrations.ensure_current()` is the first
   thing `app.create_app` does, before any table is opened. A data
   directory that is *ahead* of the binary (`NewerDataError`), older than
   `MIN_UPGRADABLE` (`TooOldDataError`) or whose upgrade failed is not
   served: the server comes up as the standby app instead
   (`gamma/standby.py`, "When the server cannot open the library" below),
   the guidance as a 503 JSON under `/api`, which the app's own page shows at
   every address, built by `migrations.guidance()` and printed by `manage.py
   migrate` too. The guidance is `{kind, title, status, summary, steps,
   fallback, details}`: `kind` is `newer`, `too_old`, `workspace` or
   `failed`; `status` is the calm line that comes first (the data is
   intact; the other workspaces are served), `steps` the way forward,
   `fallback` the folded-away other way, `details` the technical lines the
   page folds away. For data a newer Gamma wrote, the way forward is to
   update this one, in one sentence for how it was installed
   (`migrations.UPDATE_STEPS` by `version.channel()`: TestFlight, the
   Android APK, the desktop app's updater, its two stores, a Docker image,
   a checkout); the schema numbers and, on a Docker server or a checkout,
   restoring the newer Gamma's pre-upgrade snapshot to stay on this
   release are its `details`. For data below the floor it names
   the release to run once (below, "Below the floor"). Serving a page
   rather than exiting keeps a restarting container from looping on a log
   line nobody reads.
   `db.connect_users_db()` refuses an outdated file too (`SchemaOutdated`), so
   no code path can read old shapes with new assumptions. That refusal
   covers every `manage.py` command but `migrate`, which is why the Docker
   entrypoint runs `manage.py migrate --global-only` before `manage.py
   setup`. When `migrate` refuses, the entrypoint skips `setup` and starts
   the server anyway, so the page is shown rather than the container
   restarting.
4. **Backup, then step, then stamp.** Before an upgrade changes anything,
   `users.db` is snapshotted with the backup API into
   `backups/<time>-v<N>/` (relative paths kept, plus `manifest.json`),
   even when every pending step is a workspace one and `users.db` gains
   only its stamp. Every workspace's databases join it only when a pending
   step walks them (33 or below). Uploads are never copied: steps move
   directories, never rewrite files. The one exception is step 41: it
   writes a *new* upload beside each stroke file it converts and rewrites
   no file in place. The files are content-addressed, so the old one stays
   until the orphan cleanup, and the pre-upgrade snapshot's references
   still resolve. A workspace's own steps copy its
   `pages.db` and `data.db` into that snapshot, at `workspaces/<id>/`,
   just before they run (`backups.add_workspace`). The copy goes into the
   newest automatic snapshot (`backups.latest_auto`) when it holds a data
   directory at least as new as the workspace, else into a new one of
   `users.db` alone. Each copy is a line of the snapshot's
   `workspaces.jsonl`, which the listing adds to the manifest's files and
   checks, so a walk over every workspace never rewrites a growing
   manifest. A workspace the snapshot holds already keeps its first copy.
   So restoring the snapshot gives `users.db` and every workspace as they
   were before the upgrade. Steps run in order; the version is stamped
   after each one (in `users.db` for a global part; in the `pages.db`, in
   the step's own transaction, for a workspace part), so an interrupted
   upgrade resumes at the step that did not finish. An unfinished upgrade
   and its snapshot are named in `backups/upgrade.json` until its global
   steps are done, and every retry reuses that snapshot. So a restart loop
   over a failing step neither piles up copies nor pushes the clean
   pre-upgrade one out. A snapshot that cannot be written (a full disk)
   stops the upgrade before any step, as a `MigrationError`. Once an
   upgrade finishes, the marker goes and only the newest `KEEP_BACKUPS` (3)
   automatic snapshots are kept; hand-made backups are never pruned.
5. **A workspace is upgraded when it is opened.** `db._open_ws_db` reads a
   `pages.db`'s stamp when a connection first opens it, so no request pays
   for the check. When a workspace step is pending for it,
   `migrations.upgrade_workspace` takes this process's lock for that
   workspace (another thread opening it waits there, not on SQLite's busy
   timeout), reads the stamp again, copies the two databases (rule 4) and
   runs the pending steps in order (`migrations.run_workspace_steps`).
   Each runs in one `BEGIN IMMEDIATE` transaction on `pages.db` that also
   writes its stamp, with `data.db` in a transaction of its own, committed
   just before. Then the connection applies the schema statements and
   opens as usual. A step that fails is rolled back and raises a
   `MigrationError` that names the workspace. That workspace answers a 503
   with the startup page's guidance (`migrations.guidance`, error
   `workspace_not_upgradable`) and stays at its last completed step; every
   other one is served, and the next open tries again. After startup a
   background walk (`migrations.warming`, in the app's lifespan) opens
   every workspace still behind (`migrations.is_behind`), one at a time.
   It rests after each as long as it took, at most
   `migrations.WARM_PAUSE_MAX_S` (1 s), so most are upgraded before anyone
   opens them. While no workspace step is above the base it starts nothing
   and opens nothing. The startup pass (`app._startup_maintenance`) leaves
   a workspace that is behind to it. `manage.py migrate` runs the global
   steps and then every workspace's (`migrations.upgrade_workspaces`), for
   an operator who wants the whole upgrade done at once.
6. **Nothing piles up.** Old steps are deleted once `MIN_UPGRADABLE` is
   raised past them; a data directory that old must first run the release
   named in `UPGRADE_VIA`, the newest one that still carries them, and the
   refusal says so. The floor is 19: a directory at 19 or later upgrades
   here (every step from 20 on). The normalizers are the one exception: they also
   run on a backup restore (`/api/import-data`), because a backup can be
   older than any step, so they stay for as long as such backups are
   accepted. A restored copy stamped below the base goes through the
   normalizers of the steps that walked every workspace: one stamped 0
   was taken before the stamps, so it can be of any age up to the base,
   and so can a scoped Gamma export (`/api/export`'s `gamma` format) from
   before release 52, which carried no stamp; one from 52 on is stamped
   with its release. Every copy runs the workspace steps above its stamp (0
   counting as the base) before the schema statements, has its notes
   index built again, and is stamped current
   (`ws_backup._normalize_copies`). A copy stamped at the base or above
   has had every older normalizer already and keeps its content as it
   is. From 34 on, a step's workspace part is its own restore normalizer.

## Below the floor

`MIN_UPGRADABLE` is 19, so a directory at version 19 or later upgrades
here, and `UPGRADE_VIA` names the way up from anything older: the server
image `ghcr.io/tim4431/gamma:sha-8708ebb`, built from
the release of 2026-10-01, which carries steps 1 to 24 and brings any data
directory to version 24. Run it once on the same data directory, wait for
its "data directory upgraded" log line, then start the current release,
which takes it from there. The page a blocked server shows spells this out
for Compose, plain Docker and the desktop app, and says first that nothing
has been changed. Raising the floor again is one commit: delete the steps
below it, their frozen schema statements and their tests, move
`MIN_UPGRADABLE`, and point `UPGRADE_VIA` at the newest image that still
has them. Do it once your own deployments have passed the new floor.

## When the server cannot open the library

`standby.standby_app(guide)` is what `create_app` returns when the runner
refuses. It never opens a database the way the app does: no router, no
background round, and never `db.connect_users_db`, which would apply this
build's schema statements to a newer file. What it reads goes through
`standby._reading`, a `query_only` connection, with queries that name only
columns every release has had; a file that answers them otherwise counts
as not known. Its responses carry the app's baseline security headers
(`auth.SECURITY_HEADERS`, which the app's middleware adds and the
standby's own adds too).

Every `/api` path answers the guidance as a 503 JSON (`error:
data_directory_not_upgradable`, the shells' health rule), and every other
address the app's own shell (`spa.serve`, the built frontend's files and
`index.html`, as the app serves them). The app's first read, the server's
config, gets that 503 (`STANDBY_ERROR` in `app/boot.js`), and
`PageHostGate` shows `auth/StandbyPage.jsx` instead of mounting the app,
a chunk of its own fetched behind the splash, which the shell serves as it
serves the app's other files: the page follows [ui-design.md](ui-design.md)
"Sign-in and status pages" (`AuthShell`, the app's buttons and boxes, the
account's theme and language). A server without a frontend build (a
checkout run by hand, whose page is Vite's) answers the guidance in a plain
page. A library too old to upgrade, or an upgrade that stopped, shows the
guidance's own words for whoever runs the server. For a library a newer
Gamma wrote (`kind` `newer`):

- **The page** leads with the calm line (a `LoginNotice`), a one-line lead
  and one primary button to where Gamma is updated, by how it was
  installed: the 503's `install` (`version.install_info`, the dashboard's
  build fields) carries `channel` (`version.channel`: the server's
  `GAMMA_UPDATES`, the system for the mobile apps, a stamped version for
  Docker), which the page words with Settings → Server's Latest version row
  (`shared/lib/updates.js`): TestFlight on the iPad (`itms-beta://`, which
  the shell hands to the system), the releases page for the Android APK
  and a GitHub desktop install (whose line names the app's own updater,
  which a server's page cannot start), the Microsoft Store's updates page,
  the Mac App Store's listing. A Docker server or a checkout gets no
  button, only the line its admin acts on (pull the image, build the
  branch, update the checkout). Under a "Can't update right now?" rule
  comes the copy to save, and the schema numbers, the build, the data
  folder and a server's restore route fold under Technical details.
- **Sign-in.** `GET /api/session` (200 `{user, default_workspace: "",
  workspaces: [], standby: true}`) and `POST /api/login` keep the app's
  contract, so the desktop, iPad and Android shells sign their seeded
  account in as on any start and their users never see a form; a browser
  gets one. The login is checked as `routers/auth.login` checks it (the
  same rate limits, never a guest or an account without a password) and
  kept in this process's memory under the cookie `gamma_standby`; the
  app's own `session` cookie is recognised too, read and never written.
  Nothing is written to `users.db`.
- **Save a copy.** As Settings → Workspaces offers it, with its widgets
  (`Section`, `Row`, `ActionMenu`): the admin's own workspaces under
  Personal and Shared, each with Export (Everything or Databases only),
  and Export all on Personal, every personal workspace's export in one zip
  (`ws_backup.write_bundle`, which Export all's job writes too). The page
  reads `GET /api/standby` (`{user, admin, workspaces, export}`); `POST
  /api/standby/export` makes the copy in a thread (`standby.Export`, with
  `ws_backup.zip_files` and the names read here), reported in a
  workspace-export job's shape so the page shows it as Settings shows one
  (`TaskBlock`), then downloads it from `GET /api/standby/export/file`
  through `saveUrl`, the browser's download or the iPad's and Android's
  own save. The copy lives in this process's temp folder until the next
  one. An up-to-date Gamma restores each export from Settings →
  Workspaces, a row's ⋯ menu under Data. A member is told to ask an admin: the newer files
  may hold tables of each member's own, or rules on who sees what, that
  this build does not know, while an admin holds the files already. On a
  device's own server the seeded account is the admin.

Going back to the newer Gamma's pre-upgrade snapshot stays the operator's
route under Technical details on a server (`manage.py backups --restore`,
server stopped), and is no button: rewinding a library restarts its links
(published pages, Zotero, offline copies, folders on disk) from the older
state and brings back what was revoked since. `tests/test_standby.py`
covers the guidance on each channel, the app's shell and the plain page,
the sign-in writing nothing, a member, and an admin's copies (one
workspace's and Export all's) restoring in a current Gamma; the browser
suite's `standby` group the page itself.

## Versions

Steps 20 to 33 are global: they run at startup, and those that change the
workspaces walk every one of them. From 34 on a row says which parts a step
has (rule 2).

| version | step | what it does |
|---|---|---|
| 0–19 | *(removed)* | The unversioned layout and the first nineteen steps (the baseline, the move to `workspaces/<id>/`, the workspace kinds, publisher sessions, integration tokens, MCP OAuth, AI usage, mirrors and their cadence, the sync log and conflict columns, identities, pending memberships, the profile pref, the cloud grant, the mirror page filter). Below the floor: run `UPGRADE_VIA` first ("Below the floor" above) |
| 20 | `guest_accounts` | Guests became throwaway accounts minted per login ([guests.md](guests.md)): the legacy shared `guest` account (`is_guest = 1`) is deleted with its sessions, memberships, prefs, shares, tokens and usage rows, and its personal workspace's rows, directory and stored snapshots (a directory that will not go is logged and left as an orphan). Any other `is_guest` row — what `manage.py create-user` without a password used to make — becomes a normal password-less account, so the guest expiry never deletes it |
| 21 | `folder_shares` | `shares` gains `folder`: a share names a page (`page_id`) or a folder-label path (`folder`, the pages filed there or below it, read live), the other column `''`; the page unique index becomes partial (`WHERE page_id != ''`) and a folder twin joins it ([api.md](api.md) "Shares") |
| 22 | `upload_orphans` | Every workspace's `pages.db` gains `upload_orphans` (`name`, `since`): a stored file nothing references any more is kept 30 days before it is purged, instead of being deleted with its last reference ([user_db.md](user_db.md) "Stored files"). The table starts empty; the first background pass after startup records what is unreferenced |
| 23 | `page_trash` | Every workspace's `pages.db` gains the reserved `trash` row beside `root` (parentless, position `a1`): the parent of the pages in Recently deleted ([home_library.md](home_library.md) "Recently deleted"). Written now so no block can take the id before the first delete; new workspaces get it from `seed.create_workspace_files`, and `ops.trash_page` writes it where a restored older backup lacks it. A workspace where a block already holds the id is named in the log and left as it is |
| 24 | `jobs` | Adds the `jobs` table (+ owner and workspace indexes) in `users.db`: background jobs — exports, backups, restores, imports, the search indexer — with their parameters, progress, result, error and produced file ([tasks.md](tasks.md)). Nothing else changes |
| 25 | `account_ids` | Accounts are keyed by a stable id ([user_db.md](user_db.md) "Accounts are named by id"): `users` is rebuilt with `id` (a random token, the primary key) beside a unique `username`. In `users.db`, as one transaction: the `username` columns of `sessions`, `identities`, `integration_tokens`, `publisher_sessions`, `workspace_members`, `user_prefs` and `ai_usage` become `user_id` (tables rebuilt, rows naming no account dropped); `workspaces.created_by`, `workspace_members.added_by`, `pending_memberships.invited_by`, `mirrors.owner` and `jobs.owner` hold the id (a name no account has becomes `''`; a job of one is deleted); `shares.allowed_users` becomes `share_users` rows (names no account has dropped) and the column goes; the publisher snapshots are re-sealed under the id (one that no longer opens is dropped); the minutes-long OAuth records that name an account (`mcp_oauth` kinds `consent`, `code`, `cloud_login`) are dropped. Then every workspace's `page_ops.actor`, `deleted_pages.actor` and trashed pages' `deleted_by`, and the backup task files' `owner`, name the id (`link:<name>`, `mirror` and `''` stay; a name no account has becomes `''`) — rewritten where they still hold a name, so a rerun after a crash finishes them with the ids already stored |
| 26 | `block_columns` | Every workspace's `unified_blocks` gains its typed hot fields, indexed ([user_db.md](user_db.md) "pages.db"): `page_id` (stored; filled in by a recursive walk down from the reserved rows — a page's own id on it and every block below it, kept in Recently deleted, `''` on `root` / `trash` and on a row whose parent is gone) and the generated VIRTUAL `kind` and `doc_id`, with `idx_ub_page`, `idx_ub_kind` and the partial `idx_ub_doc`. `ALTER TABLE ADD COLUMN` and the backfill in one transaction per file (`normalize.block_columns`, which a restored older backup goes through as well); a file that has them is left as it is |
| 27 | `page_changes` | Every workspace's `pages.db` gains its change log, `page_changes` ([collab.md](collab.md) "The change feed"), in place of the `deleted_pages` tombstones (`normalize.page_changes`, which a restored older backup goes through too; one transaction per file): a row per page, seqs in the order the pages were last written (`updated_at`, then the id) — `live` under `root`, `deleted` in Recently deleted (its tombstone's time and actor, else its trash stamps) — then a `deleted` row per tombstone of a page that is gone, in the order they went; `deleted_pages` is dropped. In `users.db` every mirror's `remote_cursor` and `local_cursor` (cursors of the old time-ordered feed) start over as `''`: the next round walks both feeds whole and writes nothing for a page that did not move |
| 28 | `chats_and_notes_index` | Every workspace's `pages.db` takes the AI chats and the notes index ([user_db.md](user_db.md) "pages.db", "The notes index"): `chats` (`block_id` renamed `bucket`; a row without a title gets `''`) and `chat_history` are copied in from the workspace's `data.db` and dropped there once the copy is committed (`normalize.pages_db_chats`), the notes index is created in `pages.db` — the view `block_fts_src`, the external-content FTS5 table `block_fts`, its three triggers — and built from the blocks (`normalize.block_fts`), and `data.db` drops its own `block_fts`, `block_fts_meta` and `block_fts_rows` (`normalize_data_db`). A restored older backup goes through the same. The step applies no frozen pages.db statements first (`_each_pages_db(..., schema=())`): its files are at step 27's shape. Re-runnable: rows already copied are kept, the index is built again. data.db is left holding only derived data |
| 29 | `folder_blocks` | Folders and labels become blocks ([home_library.md](home_library.md) "Folders and labels"). Every workspace's `pages.db`, one transaction per normalizer: the generated `kind` gains its `folder` / `label` cases (`normalize.block_columns` drops the outdated column with its index, and `doc_id` after it, and adds them again in a fresh table's order), then `normalize.folder_blocks`: the reserved rows `folders` and `labels`; a folder block for every path the pages' `properties.folder` (comma-separated `/` paths, in the library and in Recently deleted) and the folder chats' `home:<path>` buckets name — so an empty folder's chat keeps its folder —, nested by segment, new siblings ordered by name under ids derived from the path (`normalize.tree_block_id`: two copies converted apart name a folder alike); a label block for every name of `properties.category`; each page's filing rewritten to `properties.folders` / `labels` (ids, in the old order) without stamping or touching the page (refiling is no edit); each folder chat's bucket moved to its folder's id (`home:` alone to `home`; a conversation whose new bucket has one already is filed into that bucket's history); a `live` row of the change log for each tree, so a mirror pulls them. Then in `users.db`, per workspace: a folder share names its folder's id (a path no folder answers to — its pages filed elsewhere since — deletes the share and its invitations), and each account's `pinned-folders` pref (`[{path, at}]`) becomes `properties.pinned` on those folder blocks — the newest pin of any member, a folder being one block for all of them — before every `pinned-folders` row is deleted. The step applies no frozen pages.db statements (`schema=()`). A restored older backup goes through `block_columns` and `folder_blocks` too. Re-runnable: a converted file has nothing of the old shape, and the users.db half resolves what it finds against the trees (an id stays, a path is looked up) |
| 30 | `highlight_shape` | The highlight shape ([api.md](api.md) "The highlight shape", `gamma/highlights.py`). Every workspace's `pages.db`, one transaction per normalizer: the generated `kind`'s `highlight` case reads a `pdf_position` object instead of a `highlight_id` (`block_columns`), then `normalize.highlight_shape` over the rows a `LIKE` finds: every `pdf_position` in the stored shape (`highlights.from_scaled`: the page and its size once from the position's or its first measured rect's size, a rect measured at another size scaled into it, no `pageNumber` / `width` / `height` per rect, `area` at the top, the page from `pdf_page` when the position named none; one with no page anywhere goes); a highlight (a `highlight_id`) with no position but a `pdf_page` keeps its page as `pdf_position: {pageNumber}`; `highlight_id` goes, and `pdf_page` but on a text box (its only page); a link region's `link_highlight_id` becomes `link_block_id`, the block that had that highlight id on the page it links to (`link_page_id`; the block of that id when there is one, else the first by id), a note's `linked_highlight_id` the block that had it on its own page — one that resolves to nothing goes; a `source_url` that is the row's `doc_id`'s stored copy (`/api/uploads/<doc_id>.pdf`) goes. Nothing is stamped or touched (a shape is no edit): what a row becomes depends on the file's rows alone, so a mirror and its remote upgraded apart rewrite their copies of a page alike and the next round finds nothing to send (a filtered mirror may resolve a link to a page only one side has differently). `users.db` is untouched. `schema=()`. A restored older backup goes through `block_columns` and `highlight_shape` too, after the content normalizers (whose oldest step still writes a page's `sourceUrl` as `source_url`). Re-runnable: a converted row rewrites to itself |
| 31 | `session_columns` | `sessions` loses `guest_date`, a column the guest login wrote and nothing read: the table is rebuilt in its current shape with its rows, so no one is signed out. Step 25 builds the table as its own time had it, column included (`_V25_USERS_SCHEMA`), so every upgrade passes through here; a table without the column is left as it is |
| 32 | `share_token_workspace` | A share token carries its workspace, `<workspace id>.<secret>` ([api.md](api.md) "Auth model"), so a router can place share traffic by the prefix without a lookup. In `users.db`, as one transaction: every token of `shares` without a dot (the bare secret every share had) gains its share's `workspace_id` and a `.` in front, and the `share_users` rows keyed by it follow. Links sent out before this version stop working: their bare token names no share any more, and opening one counts as an unknown token. The shares keep their settings and invitations; the Share popover shows the new link. Re-runnable: a token with a dot is left as it is |
| 33 | `page_ops_batch_id` | A batch's id is kept on its row of the op log ([collab.md](collab.md) "Ops"), so a retry is answered from the row, across restarts, instead of from memory. Every workspace's `page_ops` gains `batch_id` and `cursor` (`''` on the rows logged before) and the partial unique index `idx_page_ops_batch` on page, client and batch id (`normalize.page_ops_batch_id`, one transaction per file, which a restored older backup goes through too, before the schema statements). A file without an op log is left to the schema statements. `users.db` is untouched; `schema=()`. Re-runnable: a file that has the columns and the index is left as it is |
| 34 | `workspace_prefs` | A workspace part only (`users.db` gains just its stamp). The prefs that name a workspace's pages — open tabs, recents, reading positions: every key but the account-wide ones, which the step freezes as `_V34_ACCOUNT_WIDE` — move into the workspace ([user_db.md](user_db.md) "pages.db"): its `pages.db` gains `workspace_prefs` (`user_id`, `key`, `value`, `updated_at`), filled from the `users.db` `user_prefs` rows under its id, read through a connection of the step's own, when the workspace is first opened after the upgrade (or walked). A row the workspace has at the same or a later time is kept (`ON CONFLICT … WHERE excluded.updated_at > …`), so a rerun never undoes a write made since. A restored backup's copy (`ws` `''`) gets the table empty. `users.db` is not written: its rows stay where a rerun, or a workspace still behind the step, reads them, and go with their workspace, their membership and their account |
| 35 | `folder_links` | A global part only. `users.db` gains `folder_links` ([synced_vaults.md](synced_vaults.md#kept-folders-and-the-upgrade)): the folders kept as directories on disk, with the change-log seq and the status of their last round, and for a folder of another Gamma server that server's address and a token of it (`remote_url`, `token`, `token_id`), created from the step's frozen statement (`_V35_FOLDER_LINKS`, `IF NOT EXISTS`, so a rerun changes nothing). No workspace is touched |
| 36 | `folder_links_remote` | A global part only. `folder_links` in step 35's frozen shape wherever release 0.2.16 shaped it otherwise: that release created the table with `workspace_id` a foreign key to `workspaces` and without `remote_url`, `token`, `token_id`, and added the columns as its own step 36, so its data is stamped 36 already. The release after folded the columns into step 35, dropped the foreign key (a link to another server's workspace cannot satisfy it) and, by mistake, the version with it, which made that data "newer" than the code and showed its users the blocked page. This step makes 36 current again: a 0.2.16 directory is simply current (its foreign key stays, inert, since no connection turns `foreign_keys` on), and a directory at 35 gets the table created if missing, each missing column added, and a table that has the foreign key rebuilt without it, rows kept. Re-runnable. No workspace is touched. The lesson: a version a commit has reached is never lowered, even on `dev`; fold steps together only before the first commit that carries them |
| 38 | `recording_kind` | A workspace part only (`users.db` gains just its stamp). The generated `kind` gains its `recording` case (a `recording` object in the properties, after `sheet`: [api.md](api.md) "The block dict", `gamma/recording.py`): `normalize.block_columns` finds the stored definition outdated and drops and adds `kind` again, with `doc_id` after it and their indexes, as steps 29 and 30 did. That normalizer commits its rebuild itself, ahead of the stamp; a rerun finds the current definition and changes nothing. Nothing is stamped or touched: the column is derived |
| 39 | `reminders_done` | A global part only. `users.db` gains `reminders_done` ([mentions.md](mentions.md) "Reminders"), a row per reminder an account has dismissed, created from the step's frozen statement (`_V39_REMINDERS_DONE`). It replaces the account-wide `reminders-done` pref, one JSON object `{key: when}` that kept only the latest 500: each account's pref becomes its rows under workspace `''`, which the account's next listing of its reminders fills in. Re-runnable: a row there already is kept (`INSERT OR IGNORE`). The pref rows are left as they are: nothing reads them after the step, and they go with their account. No workspace is touched |
| 40 | `comments_inbox` | A global part only. `users.db` gains `inbox_items` with its three indexes ([comments.md](comments.md) "The inbox"; per recipient and time, the unread rows, the comment), and `share_users` gains `added_at` (`''` on the invitations already there), from the step's frozen statements (`_V40_INBOX_ITEMS`, `_V40_SHARE_USERS_ADDED_AT`). Re-runnable: the table and indexes are `IF NOT EXISTS`, the column is added only where `_columns()` lacks it. The workspaces' `comments` table ([comments.md](comments.md) "Threads") is additive: it comes from `db.PAGES_SCHEMA` as each `pages.db` opens (rule 2), so the step has no workspace part and leaves `workspace_format()` as it is (step 41 moves it). No workspace is touched |
| 41 | `ink_v2` | A workspace part only (`users.db` gains just its stamp). Every workspace stamped below 41 runs it, those created by a release at 40 (stamped 40, rule 1) included. The stroke file moves to `gamma-ink` version 2 ([handwriting.md](handwriting.md) "Upgrading version 1"). For every block of the workspace whose properties carry an `ink_url` (`/api/uploads/<sha>.ink`), the step reads the file from the workspace's uploads. A version 1 (or unversioned) file is converted with `ink.upgrade_v1` (the baked `w` channel appended to pressure pens, keys sorted; deterministic, pinned by `tests/shared/inkv2.json`). Its `ink.dumps` bytes are written as a **new** upload named by their sha256 (the naming `POST /api/upload-ink` uses), and the block's `ink_url` is set to that name, `ink_strokes` and `pdf_position` untouched. The old file is left for the orphan cleanup. A version 2 file is skipped, and a file that cannot be read or converted is logged and its block left as it is. The first step that writes upload files (rule 4's exception). Because the conversion is pure, every copy of the workspace (server, desktop mirror, iPad) mints the same hashes, so the mirror's digest sync agrees once both sides have run it. `workspace_format()` moves to 41, and a mixed pair pauses until then ([mirror.md](mirror.md) "The data format"). `ink.MAX_BYTES` moves from 4 to 6 MB with it. The uploads directory is the one beside the `pages.db` the step runs on (`PRAGMA database_list`), so a restored older backup goes through the step too (rule 6), on its unpacked copy. The converted files appear beside the zip's and the restore copies them in with the rest, so a zip made before the upgrade comes back converted. `ws_backup` refuses a zip stamped above `SCHEMA_VERSION`. Re-runnable: a converted block names a version 2 file and is skipped |
| 42 | `cloud_invitations` | A global part only. `users.db` gains `pending_share_users` (a share's invitations by Gamma Cloud username: token, subject, username, role, inviter, time; one per share and subject) with its subject index, and `join_requests` (Gamma Cloud accounts the `invited` policy refused, asking to join: one per subject, with username, e-mail, the share link it came through, status, who decided, first and last asked), from the step's frozen statements (`_V42_CLOUD_INVITATIONS`, [cloud_accounts.md](cloud_accounts.md) "A share's invitations by cloud username", "Requests to join"). Re-runnable: both are `IF NOT EXISTS`. No workspace is touched, and `workspace_format()` stays at 41 |
| 43 | `email_invites` | A global part only. `users.db` gains `email_invites` (invitations by e-mail address to this server, a shared workspace or a share: an `id` the lists show, a secret `link_id` the mailed link carries back, the address as typed and lowercased, the kind, the workspace or the share's token, the role, the inviter, the server address its last mail went out with, when it was made, last mailed and expires) with a unique index per target and address and a unique one on `link_id`, from the step's frozen statements (`_V43_EMAIL_INVITES`, [cloud_accounts.md](cloud_accounts.md) "Invitations by e-mail"). Re-runnable: all three are `IF NOT EXISTS`. No workspace is touched, and `workspace_format()` stays at 41 |
| 44 | `picture_kind` | A workspace part only (`users.db` gains just its stamp). The generated `kind` gains its `picture` case (a `picture` object in the properties, after `text_box`: [api.md](api.md) "The block dict", `gamma/picture.py`, [pictures.md](pictures.md)). Before it a picture read as `note`, or as `highlight` where it carried a `pdf_position`. `normalize.block_columns` finds the stored definition outdated and drops and adds `kind` again, with `doc_id` after it and their indexes, as step 38 did. That normalizer commits its rebuild itself, ahead of the stamp; a rerun finds the current definition and changes nothing, and a copy without `unified_blocks` (an old backup) gets the table from the schema statements. Nothing is stamped or touched: the column is derived. `SCHEMA_VERSION` is 44, and `workspace_format()` moves from 41 to 44: a clone and its origin pause until both have run the step ([mirror.md](mirror.md) "The data format"). A restore keeps a picture's `pdf_page`: a copy stamped below the base goes through `normalize.highlight_shape`, which drops `pdf_page` from every block but a text box and a picture, and a scoped Gamma export from before release 52 carries no stamp, so it is such a copy and may hold pictures |
| 45 | `zotero_links` | A global part only. `users.db` gains `zotero_links` (the personal workspaces kept in step with a Zotero library: the workspace, its owner, the library and its name, the direction, which PDFs come and go, the automatic tags, PDF pages without a record, the cadence, the status, when it was made) and its unique index on `(owner, library)`, from the step's frozen statements (`_V45_ZOTERO_LINKS`, [zotero_sync.md](zotero_sync.md#data)). Re-runnable: both are `IF NOT EXISTS`, and before the index is made, of the links one owner has of one library only the oldest stays. A link's state in each workspace (`zotero_objects`, `zotero_queue`, `zotero_state`) is additive: it comes from `db.PAGES_SCHEMA` as each `pages.db` opens (rule 2), so the step has no workspace part. No workspace is touched. `SCHEMA_VERSION` is 45, and `workspace_format()` stays at 44 |
| 46 | `folder_links_push` | A global part only. `folder_links` gains `kind` (`folder`, what every link so far is, or `file`), `page_id`, `push` and `state` (`_V46_COLUMNS`; [synced_vaults.md](synced_vaults.md#kept-folders-and-the-upgrade)): a link may now make one PDF on disk a page's file each time it changes, and a folder link may send the PDFs changed in its directory back. The table is created first where it is missing, in step 35's frozen shape with step 36's columns. Re-runnable: a column is added only where `_columns()` lacks it. The workspaces' `upload_retention` table (the shorter life of a PDF a sync replaced, [user_db.md](user_db.md) "Stored files") is additive: it comes from `db.PAGES_SCHEMA` as each `pages.db` opens (rule 2), so the step has no workspace part. No workspace is touched. `SCHEMA_VERSION` is 46, and `workspace_format()` stays at 44 |
| 47 | `parent_page` | A workspace part only (`users.db` gains just its stamp). `unified_blocks` gains the generated VIRTUAL column `parent_page` (a sub-page's `properties.parent_page`, [home_library.md](home_library.md#sub-pages)) and its partial index `idx_ub_parent_page` (`WHERE parent_page IS NOT NULL`, [user_db.md](user_db.md) "pages.db"). `normalize.block_columns` adds the missing column after the others, with the index; that normalizer commits what it added itself, ahead of the stamp. A rerun finds the column and changes nothing, and a copy without `unified_blocks` (an old backup) gets the table from the schema statements. Nothing is stamped or touched: the column is derived, and the properties it reads travel as before. So the step is in `migrations.DERIVED_STEPS` (rule 2): `SCHEMA_VERSION` is 47 and a workspace that ran it is stamped 47, but `workspace_format()` stays at 44, and a clone keeps syncing with an origin on either side of the step. `tests/test_migrations.py` follows it through every upgrade path and pins a fresh workspace's columns |
| 48 | `deleted_with` | A workspace part only (`users.db` gains just its stamp). `unified_blocks` gains the generated VIRTUAL column `deleted_with` (the page a page in Recently deleted went there with, its `properties.deleted_with` that `ops.trash_page` stamps, [home_library.md](home_library.md#recently-deleted)) and its partial index `idx_ub_deleted_with` (`WHERE deleted_with IS NOT NULL`, [user_db.md](user_db.md) "pages.db"), so `ops._went_with`, which Delete permanently, a restore and the mirror ask, is an indexed read instead of a scan of the trash's properties. `normalize.block_columns` adds the missing column after the others, with the index, as step 47 does, and commits it ahead of the stamp; a rerun changes nothing, and a copy without `unified_blocks` gets the table from the schema statements. The column is written wherever the stamp is (it is derived from the properties), so nothing is stamped or touched and the step is in `migrations.DERIVED_STEPS`: `SCHEMA_VERSION` is 48, a workspace that ran it is stamped 48, and `workspace_format()` stays at 44. `tests/test_sub_pages_lifecycle.py` gives a workspace stamped 47 the column and checks that `_went_with`'s own statement (`ops.WENT_WITH_SQL`) is planned on the index; `tests/test_migrations.py` follows it through every upgrade path |
| 49 | `content_reports` | A global part only. `users.db` gains `content_reports` (reports of a comment, a page or an AI reply: kind, reason, the reporter's words, the text reported and who wrote it, the page's title, the workspace, page and comment, a published page's link, the reporter's id and name, `open` / `resolved` with when and by whom, and when Gamma Cloud took it or its last failure; [api.md](api.md) "Reports") and its index on `(state, created_at)`, from the step's frozen statements (`_V49_CONTENT_REPORTS`). Re-runnable: both are `IF NOT EXISTS`. No workspace is touched: `SCHEMA_VERSION` is 49, and `workspace_format()` stays at 44 |
| 50 | `folder_links_pull` | A global part only. `folder_links` gains `pull` (`_v50_folder_links_pull`; [synced_vaults.md](synced_vaults.md#kept-folders-and-the-upgrade)), whether Gamma's changes reach the disk: 1, what a folder link has always done, and 0 on every file link (`kind` `file`), which Gamma never writes. `push` keeps its column and may now say 2, everything (0 off, 1 PDFs). Re-runnable: the column is added only where `_columns()` lacks it, and the update sets a file link's 0 again. A folder link whose directory holds the gamma-sync state file is taken onto the vault engine at its first round, not here (`gamma/vault/upgrade.py`), and `vaults.db`, where the engine keeps what this computer knows, is never migrated: its statements are additive ([user_db.md](user_db.md#data-directory-layout)). No workspace is touched. `SCHEMA_VERSION` is 50, and `workspace_format()` stays at 44 |
| 51 | `integration_workspaces` | A global part only. `integration_tokens` gains `workspaces` (`_v51_integration_workspaces`; [mcp.md](mcp.md#permissions-and-credentials)), the workspaces a read token's MCP connection may read beside its own: `''` (its own workspace alone, what every token so far reads), `'*'` (every workspace the account can open, now and later) or a JSON list of ids. Every existing token gets `''`, so nothing it reads changes. Re-runnable: the column is added only where `_columns()` lacks it. No workspace is touched. `SCHEMA_VERSION` is 51, and `workspace_format()` stays at 44 |
| 52 | `page_documents` | A workspace part only (`users.db` gains just its stamp). A block's document becomes one property, `doc` ([documents.md](documents.md)). `normalize.page_documents` rewrites the flat `doc_id`, `source_url` (or `sourceUrl`), `original_filename` and `linked_file` of every row that has them, nested and in Recently deleted too, through `normalize.document_shape` (each state and what it becomes: [documents.md](documents.md#older-shapes-migration-step-52), pinned by `tests/shared/document.json` `legacy`; `original_filename` stays only on a page made from a Markdown file), and the block entries of the mirror's stored bases (`sync_pages`; a push in flight, `~pending`, is left as it was, and so is `synced_at`). Then `normalize.block_columns` gives the generated `doc_id` its definition, the hash of the document a row owns (`$.doc.hash`; NULL on a copy and on a document shown from an address alone), dropping and adding `doc_id`, `parent_page` and `deleted_with` with their indexes, and commits the rewrite with it. Nothing is stamped or touched (a shape is no edit), so two copies rewritten apart end byte-equal. A rerun finds no flat key and the columns current, and a copy without `unified_blocks` gets the table from the schema statements. Not in `DERIVED_STEPS`: stored properties change, so `SCHEMA_VERSION` is 52 and `workspace_format()` moves from 44 to 52, and a clone and its origin, or a publication and the share host, pause until both have run it ([mirror.md](mirror.md) "The data format"). As the restore's normalizer it converts an older backup and an unstamped scoped Gamma export; `highlight_shape` (step 30) reads the flat `doc_id` itself, since on the global path it runs before this step. Tests: `tests/test_migrations.py` (`test_v52_*`: every state as root, trashed and nested rows, the mirror's bases, two copies rewritten apart, the lazy upgrade) and `tests/test_restore_consistency.py` (backups stamped 51 and 0, an unstamped export) |
| 53 | `work_folders` | A global part and a workspace part ([work_folders.md](work_folders.md)). The global part (`_v53_folder_links_library`): `folder_links` gains `library`, a work folder's switch (whether the pages of the files it tracks are library documents too), 0 by default and 1 on every link that becomes a work folder at its first round after the upgrade (`kind` `folder`, `push` 2, no `remote_url`, a folder other than `root`), so their pages stay in the library. Re-runnable: the column is added only where `_columns()` lacks it, and the update sets the same rows again. The workspace part (`_v53_work_folders`): `unified_blocks` gains the generated VIRTUAL columns `work_folder` (`properties.work_folder` when it is non-empty text) and `first_folder` (`properties.folders[0]`) and the partial indexes `idx_ub_listing`, `idx_ub_dir` and `idx_ub_work_folder` ([user_db.md](user_db.md) "pages.db"); `normalize.block_columns` adds the missing columns after the others, with the indexes, as step 47 does, and commits them ahead of the stamp. A rerun changes nothing, and a copy without `unified_blocks` gets the table from the schema statements. No stamp of a file is written here: which links exist only the desktop's users.db knows, so the vault stamps its pages at its first round (`gamma/work_folders/takeover.py`). The columns are derived, so the step is in `DERIVED_STEPS`: `SCHEMA_VERSION` is 53, a workspace that ran it is stamped 53, and `workspace_format()` stays at 52. Tests: `tests/test_migrations.py` (`test_v53_*`, and every upgrade path) and `tests/test_work_folders_library.py` (the indexes the listing and a directory's read are planned on) |
| 54 | `feedback` | A global part and a workspace part ([annotations.md](annotations.md), [comments.md](comments.md)). The global part (`_v54_inbox_agent`): `inbox_items` gains `agent` (`TEXT NOT NULL DEFAULT ''`), the display name of the integration token whose write made an item, `''` on every item so far; added only where `_columns()` has the table and lacks the column. The workspace part (`_v54_comment_agents`): `comments` gains `agent`, `agent_id`, `resolved_agent` (each `TEXT NOT NULL DEFAULT ''`) and `anchor` (`TEXT`, the place a thread was opened on), each where `_columns()` lacks it, in that order, inside the runner's transaction; a copy without the table gets it from the schema statements. No anchor is filled in: a root from before the step reads its place from its block. A rerun changes nothing. The Sends' tables (`feedback_requests`, `feedback_request_threads`) and `data.db`'s `feedback_pictures` were additive and came from the schema statements alone, until step 65 dropped the Sends'. Comments never leave a workspace's own copy, so the workspace part is in `LOCAL_STEPS`: `SCHEMA_VERSION` is 54, a workspace that ran it is stamped 54, and `workspace_format()` stays at 52; clones, publications and the vaults of other servers keep syncing across it. A backup or Gamma export made at 53 runs it in `ws_backup._normalize_copies` before its comments are read. Tests: `tests/test_migrations.py` (`test_v54_*`, a copy at 53 merged, and every upgrade path) |
| 55 | `positions` | A workspace part only (`users.db` gains just its stamp). The generated `kind` reads a region of a picture (an `image_position` object, [api.md](api.md) "The highlight shape", `gamma/highlights.py` `is_region`) and a range of a text file (a `text_position` object, a later step's writer, defined now so one rebuild serves both) as `highlight`, beside `pdf_position`. `normalize.block_columns` finds the stored definition outdated and drops and adds `kind` again, with the five generated columns after it (`doc_id`, `parent_page`, `deleted_with`, `work_folder`, `first_folder`) and the indexes that name them (eight with `idx_ub_file_name`, which `db.BLOCK_HOT_INDEXES` gained after this step with no step of its own, [work_folders.md](work_folders.md) "Columns and indexes"), as steps 38 and 44 did; no rowid moves. That normalizer commits its rebuild itself, ahead of the stamp; a rerun finds the current definition and changes nothing, and a copy without `unified_blocks` gets the table from the schema statements. Nothing is stamped or touched, but the step is in neither `DERIVED_STEPS` nor `LOCAL_STEPS`: an older copy reads a region as a note and refuses a listed document ([documents.md](documents.md) "The listed state"), which lands with this step, so `SCHEMA_VERSION` is 55 and `workspace_format()` moves from 52 to 55: a clone and its origin, a publication and the share host, and a desktop vault of another server pause until both sides have run it ([mirror.md](mirror.md) "The data format"). `gamma_sync.DOCUMENT_FORMAT` stays 52: it reads notes and PDFs, and a listed document is never one. Tests: `tests/test_migrations.py` (`test_v55_*` and every upgrade path), `tests/test_mirror.py` (a remote at 52 pauses the round), `tests/test_work_folder_scale.py` (the rebuild timed over 20,000 files, `-m perf`) |
| 56 | `integration_edits` | A global part only. `integration_tokens` gains `edits` (`_v56_integration_edits`; [mcp.md](mcp.md#editing-notes)), the workspaces of those a read or feedback token's MCP connection reads whose notes it may also change: `''` (none, what every token so far gets), `'*'` (every one it reads, now and later) or a JSON list of ids. Nothing a token may do changes. Re-runnable: the column is added only where `_columns()` lacks it. No workspace is touched, so `workspace_format()` stays 55 and a mirror keeps syncing; `SCHEMA_VERSION` is 56. Tests: `tests/test_migrations.py` (`test_v56_*` and every upgrade path) |
| 57 | `integration_asks` | A global part only. `integration_tokens` gains `asks` (`_v57_integration_asks`; [mcp.md](mcp.md#asking-first)), whether a connection that may edit notes asks the person before each change: 1 on every token so far. Re-runnable: the column is added only where `_columns()` lacks it. No workspace is touched, so `workspace_format()` stays 55; `SCHEMA_VERSION` is 57. Tests: `tests/test_migrations.py` (`test_v56_*`, which runs both, and every upgrade path) |
| 58 | `request_via` | A workspace part only (`users.db` gains just its stamp, [local_agents.md](local_agents.md)). `feedback_requests` gains `via` (`TEXT NOT NULL DEFAULT ''`), how a Send was made: `session` (a person in Gamma) or `token` (an integration token), written by `POST /api/feedback/requests`; `''` on every Send so far, which nobody can tell apart now. An agent on this computer took only a session's Send, so one a script holding the maker's token made never started it, and a Send from before the step was never taken either. Added where `_columns()` has the table and lacks the column; a rerun changes nothing, and a copy without the table is passed by (step 65 drops it). Requests never leave a workspace's own copy, so the step is in `LOCAL_STEPS`: `SCHEMA_VERSION` is 58, a workspace that ran it is stamped 58, and `workspace_format()` stays at 55. Tests: `tests/test_migrations.py` (`test_v58_*` and every upgrade path) |
| 59 | `computer_chat_buckets` | A workspace part only (`users.db` gains just its stamp, [local_agents.md](local_agents.md) "The chat's computer side"). A computer agent's conversation is about any bucket, as an AI chat is: `computer_chats`' `page_id` becomes `bucket` (`ALTER TABLE … RENAME COLUMN`, its index `idx_computer_chats_page` dropped first; the schema statements make `idx_computer_chats_bucket` after the step) and it gains `dir` (`TEXT NOT NULL DEFAULT ''`), where its agent works; every conversation so far is of a file of a work folder, so its `dir` is that work folder, the page's `properties.work_folder`, "" for a page that is no file of one any more. `computer_chat_runs`' `page_id` becomes `bucket`. Each table changes where `_columns()` has it with `page_id`; a rerun changes nothing, and a copy without them gets them from the schema statements. Neither table leaves a workspace's own copy (`ws_backup.PRIVATE_TABLES`), so the step is in `LOCAL_STEPS`: `SCHEMA_VERSION` is 59, a workspace that ran it is stamped 59, and `workspace_format()` stays at 55. Tests: `tests/test_migrations.py` (`test_v59_*` on a pages.db of step 58, and every upgrade path) |
| 60 | `comment_agent_ids` | A workspace part only (`users.db` gains just its stamp, [comments.md](comments.md) "Who wrote a comment"). A comment a computer's agent wrote is named by the id every agent has (`gamma/agents.py`): `agent_id` `local:<name>` becomes `computer:<computer>:<name>` (`_v60_comment_agent_ids`). The computer is the run's that answered the Send its thread was in: the newest `feedback_request_runs` row of a request naming the thread, of that agent, that read it before the comment was written (another computer held the run) gives its channel token, and users.db's `computers` row of that token its id for this server; a Send of the thread with no such row was run on this computer (`agents.here_id()`, where agents run on this server: `local_agents.enabled`, else ""); a Send swept since (90 days after it ended), or a token whose `computers` row is gone, leaves `""`, which `agents.read_all` reads as that agent on a computer no longer known (the agent's name alone). The comment's `agent` (the name) is kept. A rerun finds no `local:` id and changes nothing; a copy without the table is passed by. Comments never leave a workspace's own copy, so the step is in `LOCAL_STEPS`: `SCHEMA_VERSION` is 60, a workspace that ran it is stamped 60, and `workspace_format()` stays at 55. Tests: `tests/test_migrations.py` (`test_v60_*` on a pages.db of step 59, and every upgrade path) |
| 61 | `integration_comments` | A global part only. `integration_tokens` gains `comments` (`_v61_integration_comments`; [mcp.md](mcp.md) "The Comment level"), the workspaces of those a read token's connection reads that it may also comment in (comments, replies, resolves, highlights): `''` (none, what every token so far gets), `'*'` (every one it reads, now and later) or a JSON list of ids, shaped as `edits` is. The scope `feedback` goes with it: such a token (a reply and a resolve on a work folder's files) becomes a `read` token at the Comment level in every workspace it reads (`'*'` for one reading every workspace, else its list, or its own workspace alone), its `edits` kept. Re-runnable: the column is added only where `_columns()` lacks it, and a rerun finds no `feedback` token. No workspace is touched, so `workspace_format()` stays 55 and a mirror keeps syncing; `SCHEMA_VERSION` is 61. Tests: `tests/test_migrations.py` (`test_v61_*`, `test_v56_*`, and every upgrade path) |
| 62 | `computer_chat_threads` | A workspace part only (`users.db` gains just its stamp, [local_agents.md](local_agents.md) "A comment sent to an agent"). A comment sent to a computer's agent is a turn of a conversation of its thread: `computer_chats` gains `thread_id` (`TEXT NOT NULL DEFAULT ''`), the comment thread a conversation answers, `''` on every conversation so far (each is a chat's), added where `_columns()` has the table and lacks the column (`_v62_computer_chat_threads`); the schema statements make its partial index `idx_computer_chats_thread` (`thread_id, user_id`, where it is not `''`) after the step. A rerun changes nothing, and a copy without the table gets it from the schema statements. The table never leaves a workspace's own copy (`ws_backup.PRIVATE_TABLES`), so the step is in `LOCAL_STEPS`: a workspace that ran it is stamped 62, and `workspace_format()` stays at 55. Tests: `tests/test_migrations.py` (`test_v62_*` on a table of step 61, and every upgrade path) |
| 63 | `computer_chat_owners` | A workspace part only (`users.db` gains just its stamp, [local_agents.md](local_agents.md) "A co-author's turn"). A co-author may use another account's agent: `computer_chats` gains `owner` (`TEXT NOT NULL DEFAULT ''`), the account whose agent a conversation talks to, set to its own `user_id` on every conversation so far (each was its owner's), added where `_columns()` has the table and lacks the column (`_v63_computer_chat_owners`). A rerun changes nothing, and a copy without the table gets it from the schema statements. The table never leaves a workspace's own copy (`ws_backup.PRIVATE_TABLES`), so the step is in `LOCAL_STEPS`: `SCHEMA_VERSION` is 63, a workspace that ran it is stamped 63, and `workspace_format()` stays at 55. Tests: `tests/test_migrations.py` (`test_v63_*` on a table of step 62, and every upgrade path) |
| 64 | `comment_agent_owners` | A workspace part only (`users.db` gains just its stamp, [comments.md](comments.md) "Who wrote a comment"). A comment a computer's agent wrote for a co-author keeps whose agent it was: `comments` gains `agent_owner` (`TEXT NOT NULL DEFAULT ''`), the username of the agent's owner when it was written, `''` on every comment so far (none was written for a co-author before the column), added where `_columns()` has the table and lacks the column (`_v64_comment_agent_owners`). A rerun changes nothing, and a copy without the table gets it from the schema statements. Comments never leave a workspace's own copy, so the step is in `LOCAL_STEPS`: `SCHEMA_VERSION` is 64, a workspace that ran it is stamped 64, and `workspace_format()` stays at 55. Tests: `tests/test_migrations.py` (`test_v64_*` on a table of step 63, and every upgrade path) |
| 65 | `drop_requests` | A workspace part only (`users.db` gains just its stamp, [annotations.md](annotations.md), [local_agents.md](local_agents.md) "A comment sent to an agent"). The Feedback dialog's Send goes (step 3.7 of [agents-as-participants-plan.md](../research/agents-as-participants-plan.md)): a comment ticked *Send to* is a turn of its thread's conversation, so `feedback_requests`, `feedback_request_threads` and `feedback_request_runs` are dropped with their indexes (`_v65_drop_requests`, `DROP TABLE IF EXISTS`), the requests made before with them; `db.PAGES_SCHEMA` no longer makes them. A rerun, and a copy that never had them, finds nothing to drop. A backup or Gamma export made before the step runs it on its copy (`ws_backup._normalize_copies`) and restores without them. vaults.db's `agent_runs` and `agent_threads`, the runs of this computer's agents on Sends, stay, unread: vaults.db is additive. The tables never left a workspace's own copy, so the step is in `LOCAL_STEPS`: `SCHEMA_VERSION` is 65, a workspace that ran it is stamped 65, and `workspace_format()` stays at 55. Tests: `tests/test_migrations.py` (`test_v65_*`, a backup made before it restored, and every upgrade path) |
| 66 | `agent_ids` | A global part and a workspace part ([comments.md](comments.md) "Who wrote a comment" and "The inbox"). What names an agent beside what it did keeps its id, so the client words it in the reader's language (step 3.7 of [agents-as-participants-plan.md](../research/agents-as-participants-plan.md)), as a comment and a block's stamp do. Global (`_v66_inbox_agents`): `inbox_items` gains `agent_id` and `agent_owner` (`TEXT NOT NULL DEFAULT ''`), and an item's `agent`, its English label until now, becomes the agent's name where users.db knows the label's agent (`_v66_label_agent`: Gamma AI by its name; a connection of the actor's by its display name; a computer's agent by the catalog's name and the computer the actor's channel announced under that name in `computers`, or this computer, its id `agents.here_id` of the install's id read from `settings` and its host name, where agents run here); an unknown label stays as it was, read as words. Workspace (`_v66_resolved_agents`): `comments` gains `resolved_agent_id` and `resolved_agent_owner`, and a root's `resolved_agent`, a label too, becomes the agent's name and id: Gamma AI's by its name, another's from the newest comment of the thread its resolver's account wrote through an agent the label names (its name, or its name and " on " a computer); one no comment names stays as words. Re-runnable: the columns are added where `_columns()` lacks them, and a row given an id is not read again; a copy without the tables gets them from the schema statements. pages.db's new `agent_stamps` (a deleted agent's block's stamp, kept for an undo: [block_centric.md](block_centric.md) "Made by an agent") is additive and comes from `db.PAGES_SCHEMA`. Comments never leave a workspace's own copy, so the workspace part is in `LOCAL_STEPS`: `SCHEMA_VERSION` is 66, a workspace that ran it is stamped 66, and `workspace_format()` stays at 55. Tests: `tests/test_migrations.py` (`test_v66_*`, and every upgrade path), `tests/test_inbox.py`, `tests/test_comments.py` |
| 67 | `computer_asks` | A global part only ([computers.md](computers.md) "The servers this computer answers"). A computer linked to another server lets that server answer what its agents ask, or not (decision 7 of [agents-as-participants-plan.md](../research/agents-as-participants-plan.md)): `computer_links`, the desktop app's own server's, gains `asks` (`INTEGER NOT NULL DEFAULT 0`: off on every link so far, until the shell's word turns it on) and `workspace_name` (`TEXT NOT NULL DEFAULT ''`, the workspace's name there, filled at the channel's next announce), and `computers`, every server's record of what a computer announced, gains `asks` (0 until the computer announces otherwise) (`_v67_computer_asks`). Re-runnable: a column is added only where `_columns()` has the table and lacks it; a users.db without the tables gets them from the schema statements. No workspace is touched, so `workspace_format()` stays 55; `SCHEMA_VERSION` is 67, and a workspace stays stamped at its newest workspace step. Tests: `tests/test_migrations.py` (`test_v67_*`, and every upgrade path) |
| 68 | `far_chats` | A global part and a workspace part, the latter in `LOCAL_STEPS` ([computers.md](computers.md) "The agents' turns there", [local_agents.md](local_agents.md) "Another server's chat"). A computer's agents are offered on any page of a server it is linked to (step 4.2 of [agents-as-participants-plan.md](../research/agents-as-participants-plan.md)): users.db `computers` gains `dirs` (`TEXT NOT NULL DEFAULT '[]'`, the directories the computer offers its agents there by id and name, `_v68_computer_dirs`); pages.db `computer_chats` gains `computer` (`TEXT NOT NULL DEFAULT ''`, the other computer a conversation talks to, "" for this server's own agent) and `computer_chat_runs` gains `token` (`TEXT NOT NULL DEFAULT ''`, a far turn's token of this server) (`_v68_far_chats`). Every far conversation so far worked in a work folder: it takes the computer of its newest run's holder (users.db `computers.computer` of that token), else of its owner's computer that announced a vault of its work folder in the workspace last, else none (its next turn then begins another conversation). Re-runnable: a column is added only where `_columns()` has the table and lacks it, and a conversation is filled only while its `computer` is ""; a copy without the tables gets them from the schema statements. The workspace part changes only tables no copy keeps in step (`LOCAL_STEPS`), so `workspace_format()` stays 55; `SCHEMA_VERSION` is 68, and a workspace is stamped 68. Tests: `tests/test_migrations.py` (`test_v68_*`, and every upgrade path) |
| 69 | `far_answers` | A workspace part only, in `LOCAL_STEPS` (`users.db` gains just its stamp, [computers.md](computers.md) "What the agents ask, answered here"). What a far turn's agent asks is answered on the server where the computer relays its asks (step 4.3 of [agents-as-participants-plan.md](../research/agents-as-participants-plan.md)): pages.db `computer_chat_runs` gains `answers` (`TEXT NOT NULL DEFAULT '{}'`, the answers kept for that computer to take; none so far) (`_v69_far_answers`). Re-runnable: the column is added only where `_columns()` has the table and lacks it; a copy without the table gets it from the schema statements. The table never leaves a workspace's own copy, so `workspace_format()` stays 55; `SCHEMA_VERSION` is 69, and a workspace is stamped 69. Tests: `tests/test_migrations.py` (`test_v69_*`, and every upgrade path) |
| 70 | `integration_deletes` | A global part only. `integration_tokens` gains `deletes` (`_v70_integration_deletes`; [mcp.md](mcp.md) "Editing notes"), whether a connection that may edit notes may also delete them (`delete_block`), which the person allows on its row in Settings: 0 on every token so far, so no grant made before gains it. Re-runnable: the column is added only where `_columns()` lacks it. No workspace is touched, so `workspace_format()` stays 55; `SCHEMA_VERSION` is 70, and a workspace stays stamped at its newest workspace step. Tests: `tests/test_migrations.py` (`test_v70_*`, and every upgrade path) |
| 71 | `ai_models` | A global part only ([ai.md](ai.md) "Models for each task" and "Token usage"). Models are picked per task from every connection, and usage says how each call was paid for (`_v71_ai_models`). `ai_usage` gains `billing` (`TEXT NOT NULL DEFAULT ''`) and `cost` (`REAL`, USD, NULL = unknown), and `billing` is filled only where the stored rows prove it: a `server:` provider id was the server's shared entry (`shared`), an id that is one of the account's own ChatGPT sign-ins a `subscription` (a saved entry never changes between a sign-in and a key); every other row stays `''`, shown as unknown, and no cost is guessed. Each account's `ai-provider` pref (the one connection the client offered models from) becomes the chat pick of a new `ai-models` pref, that entry's first model with `chat_migrated: true`, when the account has no `ai-models` yet and the entry (its own, or a shared `server:` one) still exists with a model picked; then every `ai-provider` row goes. The browser's own old picks move later, once, through `POST /api/ai/models/import`. Re-runnable: the columns are added only where `_columns()` lacks them, only rows whose billing is `''` are filled, an existing `ai-models` is never touched, and once the `ai-provider` rows are gone there is nothing left to move. `db.py`'s `CREATE TABLE ai_usage` has the two columns too, so a new database matches an upgraded one. No workspace is touched, so `workspace_format()` stays 55; `SCHEMA_VERSION` is 71. Tests: `tests/test_migrations.py` (`test_v71_*`), `tests/test_lazy_migrations.py` |
| 72 | `citations` | A workspace part only (`users.db` gains just its stamp; [citations.md](citations.md), [paper_metadata.md](paper_metadata.md) "The fields a citation needs"). The users.db table `citation_styles` that came with it, the CSL styles each account adds, is additive and has no step: `db.py`'s schema statements create it on every open ([user_db.md](user_db.md), rule 2). `_v72_citation_fields`: a paper's record gains the issue and the month of publication its cached BibTeX entry already holds (`_v72_promoted` over `bibtex_parse.record_from_entry`: an `@article`'s `number` as `meta.issue`, read back to plain text, `3--4` as `3–4`, cut to `meta_fields.CITED_MAX`, and its `month` as `meta.date`, `YYYY-MM`, only while the entry's year is the record's, since doi.org may date the print issue a year after the online one), each only where the record has none: every row that keeps a record and an entry, in the library, in Recently deleted or anywhere else, and every block entry of a mirror's stored bases (`sync_pages`; a push in flight, `~pending`, is left as it was), so the first round after both sides upgraded sends nothing for it. Properties alone: no `updated_at`, no change-log or op-log row, the entry's bytes as they were. `_v72_keyed`: a record with no cached entry and no pinned key whose first author is in `names.join_name`'s comma form ("Pereira Campos, Jorge Fernando", typed, imported or given through the API), which `bibtex_keys.default_key` keys by its surname from 72 where it keyed by its last word, gets the entry it was cited by (`bibtex_keys.last_word_key`), so a .tex file citing the old key keeps working and a rebuild keeps it (`bibtex_keys.rebuilt_key`); a mirror's bases get the same. `_v72_zotero_names`: each item row of a Zotero link stored before 72 (no `detail.names`) moves every stored author to the form a sync compares names in from 72 (`names.given_first` for Zotero's side, `names.sent_form` for Gamma's; [zotero_sync.md](zotero_sync.md#names)): its bases (`zotero_objects` `zbase`, `gbase`), the item a create whose answer was lost was sent as (`detail.sent`, which its confirmation takes as both bases) and the Zotero side an open `zotero_field` row of its page kept (`sync_conflicts` `base.zbase`), so an item unchanged on both sides reads as unchanged and its first trash, restore or removal decides as before; and it gets the page's split as it last synced (`detail.names.g`, `zotero_fields.page_splits` of the old `gbase`'s authors; none of Zotero's, which 71 never kept; an empty `names` where the base holds no authors), so a name split anew here after the upgrade goes to Zotero. A rerun finds every record holding what its entry gives or holding an entry, and every item row with its `names`, and moves nothing again (`given_first` is not a fixed point of every name); a copy without the tables gets them from the schema statements. In neither `DERIVED_STEPS` nor `LOCAL_STEPS`: an older copy's popover edit rebuilds the record from the fields it knows and would erase the new ones, so `workspace_format()` moves from 55 to 72 and a clone and its origin, a publication and the share host, and a desktop vault of another server pause until both sides have run it ([mirror.md](mirror.md) "The data format"). `SCHEMA_VERSION` is 72. Tests: `tests/test_migrations.py` (`test_v72_*` and every upgrade path), `tests/test_lazy_migrations.py`, `tests/test_mirror.py` (a copy's format is 72), `tests/test_zotero_sync_items.py` (a link stored by 71 after the step) |
| 73 | `agent_changes` | A workspace part only, in `LOCAL_STEPS` (`users.db` gains just its stamp; [ai.md](ai.md#reviewing-changes)). Every agent's changes are journaled, Gamma AI's in the chat as an MCP connection's, and each waits for the person's review. pages.db `agent_changes` gains four columns, each `TEXT NOT NULL DEFAULT ''` (`_v73_agent_changes`): `account` (the account a change was for), `source` (`chat` or `mcp`), `kept_at` (when the person kept it) and `cleared_at` (when they cleared a kept one's mark). Every row so far is an MCP connection's, none made to be reviewed, so each takes `source` `mcp`. One still standing is kept and cleared as of when it was made (`kept_at` = `cleared_at` = `at`), so no note starts drawing or marking changes made before the step. An undone one stays undone. `account` stays `''`, since the connection's row in Settings finds them by their token. Re-runnable: a column is added only where `_columns()` has the table and lacks it, and only rows still `''` are filled. A copy without the table gets it from the schema statements, with the index `idx_agent_changes_page` (`account, page_id`). The table never leaves a workspace's own copy, so `workspace_format()` stays 72. `SCHEMA_VERSION` is 73, and a workspace that ran it is stamped 73. Step 74 drops `cleared_at`. Tests: `tests/test_migrations.py` (`test_v73_*`, and every upgrade path) |
| 74 | `review_mode` | A workspace part only, in `LOCAL_STEPS` (`users.db` gains just its stamp; [ai.md](ai.md#reviewing-changes)). An agent's change is a suggestion only while its account reviews its agents' changes (Reviewing, the account pref `ai-review`), and a kept change leaves no mark (`_v74_review_mode`). Every change still open, neither kept nor undone, is kept as of when it was made (`kept_at` = `at`), since none was made in Reviewing, which came with this step. An undone one stays undone. pages.db `agent_changes` loses `cleared_at` (`ALTER TABLE … DROP COLUMN`). Re-runnable: a copy without the table is left alone, only rows neither kept nor undone are filled, and the column is dropped only where `_columns()` has it. `db.py`'s `CREATE TABLE agent_changes` has no `cleared_at`, so a new database matches an upgraded one. The table never leaves a workspace's own copy, so `workspace_format()` stays 72. `SCHEMA_VERSION` is 74, and a workspace that ran it is stamped 74. pages.db's `page_reading` (the pages each account set to Reading, [ai.md](ai.md#reading-a-page)) and the indexes `idx_agent_changes_open` and `idx_agent_changes_bucket` (a page's open suggestions, the journal's prune) are additive and have no step (rule 2); `idx_agent_changes_page` serves no query and goes with the next numbered step on `agent_changes`. Tests: `tests/test_migrations.py` (`test_v74_*`, which compares the upgraded table's indexes with a fresh one's, and every upgrade path) |

## Backups (`gamma/backups.py`)

The runner's snapshots are one use of a general facility: a backup is
`backups/<time>-<label>/` with every SQLite file at its relative path (taken
with the SQLite backup API, so consistent while the server runs), the
`uploads/` directories when asked, and a `manifest.json` (time, label, schema
version, file list, `workspaces`: whether every workspace's databases are
in it, whether uploads are included, `auto` for the runner's, and
`integrity`: each database copy's `PRAGMA quick_check` result,
`gamma/integrity.py`). The workspace copies the runner adds to its
snapshot later (each written under a dot-name and renamed once whole) are
listed as lines of `workspaces.jsonl` beside the manifest, and the listing
counts them among its files. The snapshot is written as `.<name>.part` and renamed
once the manifest, written last, is in. Making that directory claims the name:
a second snapshot of the same label in the same second (another thread, or
`manage.py` beside the server) takes the next second's name instead of
writing into the first one's copy. A failure removes it, so a full disk
never leaves a half copy. A directory without a manifest (a crash mid-copy)
is never listed or pruned; delete it by hand. A database SQLite cannot read
is copied byte for byte instead of failing the whole snapshot, and its
damage is recorded. A damaged copy raises the admins' `db-damage` notice.

- **Take one**: Settings → Server › Data safety › *Server backups* (admins; *Databases
  only* or *Everything*), `POST /api/admin/backups` (507 when it cannot be
  written), or `manage.py backups --create [--uploads] [--label x]`. The
  migration runner takes a databases-only one labelled `v<N>`, marked
  `auto` (`users.db`, every workspace's databases only when a step that
  walks them is pending, and each workspace's added as its own steps run:
  rule 4), and after a finished upgrade keeps the newest
  `backups.KEEP_BACKUPS` of those; hand-made ones are never pruned.
- **See / download / delete**: the same pane, `GET /api/admin/backups`
  (each snapshot's size is the `size_bytes` its manifest, and each line of
  a workspace added to it, recorded; one from before them is measured),
  `GET /api/admin/backups/{name}/download` (a zip of the directory,
  streamed as it is made, so the download starts at once),
  `DELETE /api/admin/backups/{name}`; `manage.py backups [--delete <name>]
  [--prune]` (`--prune` thins the automatic ones only).
- **Restore**: `manage.py backups --restore <name>` with the server stopped
  — copies the files back over the data directory (WAL/SHM sidecars of the
  live files are dropped first) and leaves everything the snapshot lacks as
  it is (in a runner's snapshot without the workspaces: every workspace its
  upgrade had not reached, whose files are still from before it); uploads
  come back only from a backup that carried them. Start the
  server afterwards; it migrates the restored data if the snapshot predates
  the binary (a restore abandons an unfinished upgrade, so that start takes a
  fresh snapshot). Deliberately not an HTTP endpoint: a whole-directory swap
  under a running server is not safe.

Per-workspace backups — the snapshots users keep on the server from
Settings → Backups and the `/api/export` zips — are `gamma/ws_backup.py`
([workspaces.md](workspaces.md) "Export and backups"), a different, smaller thing.
A backup task may also copy its snapshots to a bucket, from where Settings
→ Backups restores them (`gamma/snapshot_copies.py`). With the
environment's off-site rounds on, each database is also copied to the
bucket every interval it changed, with the uploaded files, and those
copies come back with `manage.py offsite --restore` instead
(`gamma/offsite.py`,
[debugging.md](debugging.md#the-off-site-rounds)).

## Running it

- **Automatically**: the global steps at every server start (Docker, the
  desktop sidecar, dev), the workspace steps as each workspace is opened
  and in the background walk after it (rule 5). The startup log names the
  snapshot, the steps applied and the workspace steps left to the
  workspaces; the walk logs how many it upgraded. On Windows an upgrade
  that moves directories needs no other process holding the files — which
  is the case at startup. The Docker entrypoint runs `manage.py migrate
  --global-only` before the server, which leaves the workspaces to it.
- **By hand** (server stopped): `python manage.py migrate` runs the global
  steps and then every workspace's pending ones. `--global-only` leaves
  the workspaces to the server, and `--dry-run` lists what would run.
  `--status` only reports, with the number of workspaces behind
  (`migrations.workspaces_behind`: one read of every workspace's
  `pages.db`, which `migrations.status()` leaves out to stay cheap).
  `python manage.py backups` sees, takes, thins or restores snapshots.

A failed step leaves the version at the last completed step; the server
serves the guidance page (rule 3) naming the cause and the snapshot. Fix
the cause and start again (the step resumes, with the same snapshot), or
restore the snapshot with `manage.py backups --restore <name>` and run
the previous release. A failed workspace step refuses that workspace alone
(rule 5); the guidance it answers names the copy of its files in the
snapshot, and the next open, the next walk or `manage.py migrate` tries it
again.

A step that walks every workspace's `pages.db` (22, 23, 25–30 and 33 —
`migrations._each_pages_db`) does not fail on one damaged file. That
workspace is logged as an error and skipped, and the upgrade goes on: one
broken library never keeps every other account's server from starting. The
skipped workspace stays at the old shape; after restoring its file from the
step's snapshot, the step has to be run on it again. Startup follows the
same rule: a workspace whose files cannot be opened is logged and left out,
and the others are served.

Never run an older Gamma on an upgraded data directory: it refuses when it
knows about versions, and an older one that does not would create empty
accounts next to the moved data. Roll back by restoring the snapshot.

## Writing a step

```python
def _v35_something(conn: sqlite3.Connection) -> None:
    """One sentence on the new users.db shape."""
    if "new_col" not in _columns(conn, "users"):      # re-runnable: check first
        conn.execute("ALTER TABLE users ADD COLUMN new_col TEXT NOT NULL DEFAULT ''")
    conn.commit()


def _v35_something_workspace(ws: str, pages: sqlite3.Connection, data: sqlite3.Connection | None) -> None:
    """One sentence on the new pages.db shape."""
    cols = _columns(pages, "page_ops")
    if cols and "new_col" not in cols:  # re-runnable; an old copy without the table gets it from the schema
        pages.execute("ALTER TABLE page_ops ADD COLUMN new_col TEXT NOT NULL DEFAULT ''")

STEPS = [..., (35, "something", _v35_something)]                      # its global part, if it has one
WORKSPACE_STEPS = [..., (35, "something", _v35_something_workspace)]  # its workspace part, if it has one
SCHEMA_VERSION = 35   # gamma/db.py
```

- A global part gets an open `users.db` connection and commits its work.
  From 34 on it touches no workspace's files. Steps up to 33 that did
  open them did so themselves (`closing(sqlite3.connect(...))` — leave no
  handle open, Windows locks moved directories otherwise), and one that
  changed every workspace's `pages.db` went through
  `_each_pages_db(step, fn)`, which skips a damaged file instead of
  failing the upgrade.
- A workspace part gets the workspace's id (`''` on a backup's copy), its
  `pages.db` connection, with `db.register_functions` (the notes index's
  triggers call `textnorm` on every block write), and its `data.db`
  connection (None when the workspace or the backup has none). It runs
  inside the runner's transactions, so it does not commit, and before the
  schema statements: it sees the file as the version before left it, and
  `PAGES_SCHEMA` may index what it adds. It is also the restore's
  normalizer (rule 6), so it runs on copies of every shape since the base:
  a table it changes may be missing on an old one, and the schema
  statements create that one. It reaches the files through the two
  connections only; opening the workspace through `db.connect_*` would
  wait on the lock its own run holds.
- Update `USERS_SCHEMA` / `DATA_SCHEMA` / `PAGES_SCHEMA` to the new shape at
  the same time, so a fresh install and an upgraded one end up identical.
  An older step that creates a table from those lists must keep creating
  the shape of its time, so when a step changes a table's shape, freeze the
  statements the older steps used. Steps 20–24 create users.db tables from
  `migrations._V24_USERS_SCHEMA` (users.db at version 24). Step 25 rebuilds
  the users.db tables it re-keys from `migrations._V25_USERS_SCHEMA` (those
  tables at versions 25–30: `sessions` still with `guest_date`); step 31,
  the newest to rebuild one, rebuilds `sessions` from `db.USERS_SCHEMA` itself
  (`migrations._rebuild_table` takes the list), and the next step that
  changes a users.db table freezes what step 31 used. `_each_pages_db`
  applies `migrations._V25_PAGES_SCHEMA` (pages.db at version 25) to every
  workspace's file before the step's own work — the steps up to 27 that
  walk the workspaces (22, 23, 25–27) rely on it — unless the step passes
  `schema=()`, as steps 28–30 and 33 do: that list still has
  `deleted_pages`, which step 27 drops. A workspace part applies no
  statements of its own time first: the file is at the version before it.
- The restore brings a backup's copy to the current shape
  (`ws_backup._normalize_copies`). A copy stamped below the base goes
  through the normalizers of the steps that walked every workspace, in
  `normalize.py`, before the schema statements: `block_columns` (steps 26,
  29 and 30), `page_changes` (step 27), `pages_db_chats` (step 28) and
  `page_ops_batch_id` (step 33). Then every copy runs the workspace steps
  above its stamp, and after the schema statements every copy's notes
  index is built again (`block_fts`, step 28). On a copy stamped below the
  base `folder_blocks` (step 29) follows, then the content normalizers,
  whose rewrites the index's triggers follow, then `highlight_shape`
  (step 30); a copy stamped at the base or above has had all three, and
  its content is left as it is. From 34 on a step needs no
  normalizer apart from its workspace part. `block_columns`' column
  definitions are `db.BLOCK_HOT_COLUMNS`, and it replaces a generated
  column whose stored definition is not the current one (drop every index
  whose statement names it, its condition included, `ALTER TABLE DROP
  COLUMN`, add it again, re-index — with every generated column after it,
  keeping a fresh table's column order): a step that
  redefines a generated column changes it there and runs `block_columns`
  again (`kind`: steps 29, 30, 38 and 44; `doc_id`: step 52), and a step
  that adds a generated column defines it there and runs `block_columns`
  (steps 47, 48 and 53). The normalizers read the current definitions on
  purpose (`folder_blocks` inserts `blocks_store.BLOCK_COLUMNS`,
  `block_columns` adds `BLOCK_HOT_COLUMNS`), and they run on files of every
  older shape, so a step that adds a stored block column defines it in
  `BLOCK_HOT_COLUMNS`: `block_columns`, which runs before every other block
  normalizer, then gives an older file the column before `folder_blocks`
  writes it.
- A change to the search normalization (`textnorm.normalize_text`) is a
  step too: the notes index's triggers delete a row's old text as the
  current rules make it, so a workspace's index must be rebuilt
  (`normalize.block_fts`, in a workspace part) before the server writes a
  block of it under the new rules, which the workspace part's run on first
  open guarantees — a restore rebuilds a backup's on its own. Bump
  `textnorm.INDEX_VERSION` with it: that re-extracts the document text
  index, which is versioned per document.
- A change to block *content* shapes (a renamed property, a syntax) goes into
  `normalize.py` as a `LIKE`-filtered idempotent rewrite, called from the
  step's workspace part, which a restore runs too (step 52's
  `page_documents`, which rewrites the mirror's stored bases as well, so
  the first round after an upgrade sends nothing for the shape). Never repair a shape on
  a read path (a listing, a fetch): reads write nothing, so two copies of a
  workspace only ever differ by what the op log and the change log record.
- Test a global part in `tests/test_migrations.py`: build the old layout by
  hand in a temp data directory (`v24_users_db()` there builds users.db as
  version 24 shaped it), run `ensure_current()`, assert the new shape, run
  it again (no-op), and cover the interrupted-run resume. Test a workspace
  part as `tests/test_lazy_migrations.py` does its test-only step: a
  workspace stamped as the version before, opened (and walked, restored,
  failed and retried).
