# Offline copies (mirrors)

A **mirror** is a workspace on one Gamma server that keeps a copy of a
workspace on another Gamma server and keeps the two in step: edits made in
the copy go to the original, edits made on the original arrive in the copy.
The everyday case is the desktop app: a local server that holds a copy of a
workspace on the lab's NAS, so the library opens on the train and the notes
written there land on the NAS when it is reachable again.
The sync pill carries the `sync.pill` guide anchor: a hint beside it explains
the pill once a workspace has a copy, before a conflict ever makes it loud
([onboarding.md](onboarding.md)).

Code: `gamma/sync_engine.py` (the engine and the mirror registry),
`gamma/sync_clock.py` (when a mirror gets a round: the clock the Zotero
link's engine shares),
`gamma/sync_tree.py` (snapshots and the diff between them),
`gamma/routers/sync.py` (the change feed and `whoami`, what a mirror reads
on the remote), `gamma/routers/mirrors.py` (the mirror API on the server
that holds the copy), `gamma/publish.py` + `gamma/routers/publish.py`
(publishing a page to the share host, below), `frontend/src/settings/SettingsMirrors.jsx` (Settings →
Workspaces, the list's synced rows), `frontend/src/collaboration/MirrorPopover.jsx`
(the header's sync pill, its settings and review views),
`frontend/src/collaboration/MergeResolver.jsx` (the merge chip on a block
row) with `frontend/src/collaboration/conflictKinds.js` (what each kind of
conflict row says, pure), `desktop/main.js` `keepOffline` (the shell's
one-click flow). Why the
model is ops plus a three-way merge and not a CRDT:
[research/collaboration.md](../research/collaboration.md).

A second engine of the same kind keeps a personal workspace in step with
a Zotero library instead of another Gamma: the **Zotero link**
([zotero_sync.md](zotero_sync.md)). It runs on the same clock ("Rounds and
cadence" below), records its conflicts and log lines in the same
`sync_conflicts` and `sync_log` tables (through `sync_engine._conflict`
and `_note`, read back by `list_conflicts`, `list_log` and
`open_conflict_mark`), and shows on the same surfaces: the pill, its
popover, the conflict card and Settings' synced rows take a `kind`
([zotero_sync.md](zotero_sync.md#frontend)). A workspace is a clone, a
publication or a Zotero link, never two of these: `create_mirror` refuses
a workspace a link keeps (detached included), publishing refuses it too
("Publishing" below), and a link refuses a workspace that has a
`mirrors` row, but for a publication emptied of its pages, which it
forgets once the link is made. A synced vault of the desktop app
([synced_vaults.md](synced_vaults.md#rules-that-keep-files-safe)) may sit in
a clone or a linked workspace only as one that pulls or pushes PDFs: a
full clone (`create_mirror` with no `page_filter`) and a Zotero link refuse
a workspace a vault pushes everything into (`folder_links.pushing_vault`:
"that workspace has a synced folder, kept on this computer or another:
detach it first"), and the vault refuses to push
everything into a clone or a linked workspace (`check_vault`). Publishing
refuses a page a vault keeps. The vault's conflicts share `sync_conflicts`
as kind `file_won` (`sync_engine.VAULT_KINDS`): the mirror's and Zotero's
reads, counts and deletes leave them out (`NOT_VAULT`), and the vault's own
routes read and resolve them.

## The model in one paragraph

The original (the **remote**) is the authority. The copy runs on an
ordinary Gamma server (the **local**) as an ordinary personal workspace of
the person who made it, with one extra row in `users.db` (`mirrors`) and,
per page, the tree it held after the last reconciliation (`sync_pages` in
the copy's `pages.db`). A **round** asks both servers' change feeds which
pages moved since the last round and reconciles each one three ways from
that saved tree: the remote's changes are applied locally through the
normal op path (so the local server's own text merge keeps the local
keystrokes and the page's open editors see them arrive), the edits made
here since are pushed to the remote as op batches under the mirror's write
token (only those: a copy that made no edits writes nothing there), and
the remote's tree is fetched back and becomes the new base. Nothing about
the frontend changes: editing a mirror is editing a workspace.

## What travels

- **Pages and blocks**: the whole tree, root properties included (title,
  the folder and label ids it is filed under, metadata), by block id and
  fractional position. Ids are kept, so a block is the same block on both
  sides forever. A page that comes over whole takes the remote's place in
  the library too (its root's key, when no page here holds it). A
  sub-page's `parent_page` ([home_library.md](home_library.md) "Sub-pages")
  is one of those root properties, so a page inside a page arrives inside
  it; one that lands before its parent reads as a library page until the
  parent does, as a page naming a folder not there yet reads as unfiled.
- **Folders and labels**: the two trees are pseudo-pages, `folders` and
  `labels` ([collab.md](collab.md) "The folder and label trees"), and travel
  as pages do. Both feeds list them. A round reconciles each three ways
  like a page's tree, before the pages (`_round_order`), so a page filed
  in a new folder never arrives before its folder. A rename, a move, a pin
  or a new folder on either side goes over. A folder deleted on one side
  goes on the other, and the delete's refiling of the pages travels with
  the pages. An edit there beats a delete here, as for any block. A round
  never creates or deletes a tree (a side without one is left as it is)
  and never takes one whole from one side: a link's or a force's policy
  (`adopt`, `prune`) does not apply to it, since each side's pages are
  filed in that side's folders. A first round keeps both sides' folders.
  Two copies converted apart by migration step 29 name the
  same folder alike (`normalize.tree_block_id`, derived from the path), so
  a mirror and its remote upgraded separately find the same tree.
- **Files**: every upload a page references (`/api/uploads/<hash>.<ext>` in
  content or properties, the stored file of a block's document, `doc`, of
  any format: [documents.md](documents.md)), by content hash — fetched when
  missing on the copy, uploaded when missing on the original. A re-run
  never duplicates. A stored name is `<hash>.<ext>` with an extension of 1
  to 12 characters (`UPLOAD_NAME_RE`, `formats.EXTENSION_RE`'s length: a
  `.properties` or `.safetensors` travels like a `.pdf`), and lands under
  the same name on the other side: `/upload-file` keeps an image's own
  extension (`<hash>.jpeg` stays `.jpeg`, [api.md](api.md) "Uploads"), so a
  picture document's page reads its file there too. A file past 32 MiB goes
  up in parts of 8 MiB over the remote's `/api/uploads/parts` (a PDF by its
  name, `formats.format_of`, as `kind: pdf`, anything else as `kind:
  file`), read from disk a part at a time, since a proxy in front of the
  remote caps a request's body (Cloudflare at 100 MB); a remote that does
  not echo the kind (an older server) gets it whole. Every fetched tree's files are checked, not only the
  changed blocks', and each round ends with a sweep for files the copy's
  pages name but lack (`missing_uploads`), so a round cut short after a
  page landed but before its PDF did heals by itself. The files that
  travel are the ones the pages show (`storage.upload_refs` with
  `held=False`): the older PDF a pending highlight holds after a
  replacement ([highlight_relocation.md](highlight_relocation.md)) stays
  on the copy that has it, so a page published to the share host never
  carries it. A fetched file is
  stored only when it is what its name says (`storage.matches_name`: a PDF
  must be a PDF, anything else must hash to its name); a captive portal's
  page is dropped with a warning and fetched again next round. It must
  also have arrived whole: a body shorter than the `Content-Length` the
  remote announced (the link dropped mid-file, where a streaming read just
  stops) is an error of the page, never bytes to store (`Remote.get_bytes`).
  A file's download alone follows a redirect (a file may be served from
  another origin), and one to another origin goes without the
  write token, the workspace header or a cookie
  (`sync_engine._OffOriginRedirect`): they are for the remote alone. Every
  other request to the remote, its JSON and its uploads (`post_file`, the
  parts), follows none (`gamma_sync.opener`, [https.md](https.md)): a
  redirect is a `RemoteError` (status 0) with gamma_sync's words, raised
  from `gamma_sync.Redirected` or `Blocked` (a redirect to another path:
  a sign-in page), and a TLS failure from `CertificateRefused` or
  `NotHttps`, so the token never reaches the address it points at and a
  write never turns into a read. What
  is stored goes through the store, written whole
  (`storage.put_upload`, [user_db.md](user_db.md) "Stored files"), and so
  do the presence checks, the missing-file sweep and a push's reads.
- **Deletions**: pages through the tombstones (the change feed's `deleted`
  entries, a page's row of the change log turned `deleted`), blocks
  through the diff. The trash ([home_library.md](home_library.md) "Recently
  deleted") never travels; each side keeps its own.
  - A page moved to Recently deleted turns its row `deleted` as a hard
    delete does, so to the other side it is deleted. The pages inside it
    go with it (`ops.trash_page`, each stamped `deleted_with` the page),
    their rows turned `deleted` after the page's; how a round takes such a
    tree is "Pages inside pages" below.
  - A restored page is touched `live` again, so the other side
    takes it back whole as a new page. That holds for a copy that removed
    its own copy meanwhile too: the tombstone its removal wrote here is no
    deletion made here of a page it has no sync record of, while the
    remote lists the page.
  - `blocks_store.create_page` under an id the trash still holds replaces
    the trashed copy. So does an op inserting a block the trash still holds
    (a block the other side moved out of a page before deleting it).

- **Drawings** merge by stroke, not by the last writer. A diff that
  changes an ink group's `ink_url` carries the drawing it was edited from
  (`base_props`, sync_tree `_set_op`). The remote's change applied here
  merges into a drawing changed here (the local server's op path,
  `ops.merge_ink`), and this copy's push merges there into one the remote
  changed since.
  - Where the remote no longer holds the drawing a push was edited from
    (purged there since), the push uploads it first (`_push_bases`, one
    `HEAD` a drawing), so the remote merges three-way. Only a file this
    copy reads as a drawing goes, and a refusal is let be.
  - A push carries `base_ids` too, the stroke ids of that drawing as this
    copy stores it (`_with_base_ids`; left off when the file is not here),
    so a remote that still lacks the drawing merges by deletions. A
    remote of an older release ignores the key.
  - The remote's answer reports each ink merge by its block
    (`ink_conflicts`), so drawings go in the batches every op goes in
    (`MAX_OPS` ops each). A merge there that was not clean is one
    `ink_merged` conflict row on its group (`_ink_merged`). A clean one,
    or an answer without reports, records nothing.
  - A push of a drawing whose answer was lost goes again, with its
    `base_ids`, unless the remote shows it as sent (`_unlanded`): merging
    a change that landed adds nothing, and one that never arrived would
    otherwise be taken for landed and lost ([handwriting.md](handwriting.md)
    "Two writers, one group"). A resend that reaches the remote first is
    merged and reported like any push. A resend of a batch that had
    landed is answered from the remote's op log, which keeps no report,
    so an unclean merge whose answer was lost leaves no row ("Limits and
    next steps").
- **Text boxes and pictures** merge on either side's server too. A diff
  that changes a box's `text_box` or a picture's `picture` carries the
  value it was changed from (`base_props`, sync_tree `_set_op`), so either
  side's server keeps what the other changed: a box key by key
  (`text_box.merge_text_box`, [text_boxes.md](text_boxes.md) "Merge"), a
  picture by its size, its centre and its other keys
  (`picture.merge_picture`, [pictures.md](pictures.md#model) "Merge").
  Both go through the placed-objects table, `ops.PLACED_KEYS`
  ([collab.md](collab.md) "same-box merge").
- A push whose answer was lost is judged by the parts the merge merges
  (`_unlanded`, `ops.placed_again`, which a Reject of a person's frame
  change shares). What goes again goes onto the remote's
  value, with that value as its base. A part the remote shows as ours, or
  changed since, counts as landed.
  - A text box goes key by key: the keys of ours the remote still shows
    as they were go again.
  - A picture goes as `merge_picture` would merge it
    (`picture.resend_picture`): each key but `x` and `y` on its own, then
    the centre as one. Our shift of the centre goes again, onto the
    remote's centre, when that centre has not moved or our crop goes
    again. A centre both sides moved otherwise stays the remote's. So a
    lost resize sent again after someone moved the picture stays about the
    moved centre.

Not synced: preferences (reading positions, open tabs, recents — they are
per account and per server), the AI chats (in pages.db beside the pages,
but no round reads them; "Limits and next steps"), the comments (in
pages.db beside the pages too: each server keeps its own, and a comment
write moves no change feed, [comments.md](comments.md)),
cover snapshots, search indexes (the copy keeps its own: the notes index
follows the copy's own writes, the document text index is extracted again).

## The page filter

A mirror may name the only pages that travel: `mirrors.page_filter`, a JSON
list of page ids (NULL, what every mirror made by hand has, means every
page; migration step 19). Only publishing makes such a mirror. What such a
round moves is the filter's **reach** (`sync_engine._reach`): the listed
pages, each with the pages inside it here (`sync_engine.carried`, over
`blocks_store.with_sub_pages`: a publication of a page carries its
sub-pages, at any depth), less a page **left out** of it and the pages
inside that one (`left_out` in the mirror's status: a sub-page unpublished
on its own while the page around it stays published, `leave_out`), and
every page with a saved base, which travelled before, so the deletion of a
sub-page, with its parent or on its own, still goes there. A left-out page
is listed until no page of the filter holds it any more (`_prune_filter`:
moved out, or the page around it unpublished) or it is published again
on its own (`filter_add`; a republish or a settings change of a page
already published leaves the left-out pages alone, and a write to a
left-out page asks for no round, `_counts`). The remote's feed adds to the reach a
page this copy never held that sits there inside a page of the reach
(`_made_there`, one `GET /api/pages/{id}/family` each there): a page made
inside a published page through its edit share on the share host, which
then comes here. With a filter a round:

- takes from both change feeds, and from its retry list, only the pages
  of the reach, and fetches only their missing files (`missing_uploads(ws,
  reach)`); a page outside it never travels in either direction, whatever
  the feeds say, and neither does its deletion — nor do the folder and
  label trees: a published page's filing goes along as ids that name no
  folder there, which every read passes by and the op path stores as
  written, so the page here never comes back unfiled;
- treats a page of the reach that has no saved base as new whatever the
  feeds say (`_filtered`): a tombstone on the remote from an earlier
  publication says nothing about this one. So a page added to the filter
  (`filter_add`), or a sub-page made in or moved into a listed page, goes
  over whole at the next round, created there under its id with its files;
- drops from the filter a listed page that was deleted on the remote and not
  here, instead of deleting it here: the copy there was removed (by
  unpublishing, or by its owner on the remote), the page here stays;
- drops a listed page that is gone here and has no base (`_prune_filter`,
  at the start of a round): a page deleted here is deleted there by the
  normal rule first, then leaves the filter;
- deletes there, on a two-way copy, the pages that **left the
  publication** (`_unreached`, read right after `_prune_filter`;
  `_drop_unreached`, once the round's `whoami` says this copy may still
  write there, asked afresh rather than taken from the cache: a token
  lowered to read-only deletes nothing): a page with a saved base that is
  in the library here but no longer inside a listed page, a sub-page moved
  out of the published page or left out of it say. What was
  written there since its last round (a share editor's text) is pulled
  here first, the page's own round in pull mode; while any of those pulls
  fails nothing is deleted that round, since a deletion there takes the
  pages inside the page along. Then a page of the reach that sits inside it
  there is taken out of it there (`spare_inside`), its copy there is
  deleted (`DELETE /api/blocks/{id}`, which a share host does for good),
  and it leaves with its base (`filter_remove`; a copy gone there already
  just leaves); the page here stays. A receive-only copy deletes nothing
  there and leaves such pages be;
- lets a page the remote has no room for wait (`CapDeferred`: a share
  host's 402 on its creation, the plan's cap reached): nothing of it
  landed, so it waits as a page never sent, on the retry list, round after
  round, and the round's status names it under `capped` (`{page id: the
  share host's words}`) rather than as an error; the engine logs it once,
  when it first meets the cap. A page unpublished there, or a plan that
  grows, lets it go at the next round;
- asks nothing of the remote when the filter is empty.

Local writes to pages outside the reach neither mark the copy dirty nor
ask for a sync-on-change round (`ops.commit_listeners` get the page id; the
engine caches each copy's reach in `_filters`, read again at the end of
every round and when the filter changes). A write to a page outside the
cached reach that sits inside a page the reach holds (a sub-page made, or
a page moved in, since the reach was read: `blocks_store.page_ancestors`)
counts, and the reach is read again (`_counts`). Several filtered mirrors of
one remote workspace may coexist (each local workspace that publishes to the
same account has its own); a second unfiltered mirror of the same remote is
refused. Changes to the filter are made under `round_lock(ws)`, the
lock a round holds, so no round sees half of one.

## The change feed (remote side)

`GET /api/sync/changes?since=&limit=` lists, in the order of the remote
workspace's change log, the pages written since a cursor, each with its
latest op `seq`, and the pages deleted since it ([collab.md](collab.md)
"The change feed" has the log and the cursor rules). Nothing is listed
twice for one change and nothing is missed, so a round walks both feeds to
the end (`_feed_all`, `_local_feed_all`: a page listed again in one walk is
what its last entry says) and keeps their cursors on the mirror's row
(`mirrors.remote_cursor`, `local_cursor`: the feed's cursor, a seq as a
string, `''` = from the start). The engine compares each listed
page's `seq` with the one it holds and fetches the tree only when they
differ, so a cursor set back (a force, a direction change) costs
a re-walk and no writes. `GET /api/sync/whoami` tells the engine who its token is,
which workspace and role it has there, and whether it may write. A round
reuses an earlier round's answer for the same link for 15 minutes
(`WHOAMI_TTL_S`); a round that ends with an error forgets it, so a revoked
token or a lowered role shows on the next round.

The local server has the same feed, read in-process, so local edits are
found the same way; the engine's own writes are tagged client `sync` and
diff to nothing on the next round.

## The data format

Both servers must keep the workspace's data in one shape. A release's shape
is `migrations.workspace_format()`: the newest migration step with a
workspace part ([migrations.md](migrations.md) rule 2), or the base when no
step is above it. A step with a global part only (users.db) leaves it as it
is. Every answer of the change feed names it (`format`), and the engine
compares it with its own on each answer it reads (`_feed_all`). The feed is
read every round before anything is written on either side, so a remote
upgraded since the last round is caught by the next one; the whoami cache
does not hide it. When the two differ the round stops (`FormatMismatch`):

- **Either direction.** A copy older than its remote would store shapes its
  code cannot read, and push old shapes the remote's step has already
  rewritten. A copy newer than its remote would take in old shapes that its
  own step, already run, never rewrites. The message names the older side
  as the one to update.
- **Nothing moves.** No cursor, base or file changes. Local edits stay
  `pending_local` and go with the first round after the update, an
  ordinary three-way merge. The upgrade itself sends nothing: a workspace
  step rewrites both copies alike without touching their pages
  ([migrations.md](migrations.md) steps 29, 30 and 52).
- **The status** keeps `version_gap: {here, remote}` beside `last_error`
  until a round gets past the check. Every surface reads it through
  `versionGap` (state `outdated`, an amber dot): *Paused · update Gamma*
  with the download glyph when this server is the older one, *Paused · the
  remote needs an update* with the clock when the remote is. The popover
  and the publish section show the sentence under the state line, and the
  Settings row has an *update needed* tag and the status line.
- **While paused** rounds keep their cadence, each costing a whoami and
  the feed's first answer, as for a remote that is down. A publication is a
  mirror: a publish whose round stops answers 502 with the message.
- **A remote from before the check** names no `format`, and its rounds run
  as before. The check runs in the copy's engine, so it protects copies
  that run this release or a later one.
- **Step 72** (`citations`, [migrations.md](migrations.md)) is the newest
  format move, from 55: a paper's record gains the issue and the month its
  cached BibTeX entry holds, and new keys a citation reads (`issue`,
  `journal_abbr`, `date`, `url`, [citations.md](citations.md#the-record-a-citation-reads)).
  An older copy's metadata popover rebuilds the record from the fields it
  knows, so an edit there would erase them on the other side; until both
  sides run the step, the round pauses. The step rewrites both copies
  alike, the stored bases too, so a pair that has run it has nothing to
  send for it.
- **Step 55** (`positions`, [migrations.md](migrations.md)) moved the
  format from 52: the kind column reads a picture's regions
  (`image_position`) as highlights, and a work folder's file too large to
  keep is a document at `listed` ([documents.md](documents.md) "The listed
  state"), which an older copy's op path refuses as a 400 and would stop a
  push mid-way. Nothing is rewritten: a pair that has run it on both sides
  has nothing to send for it.
- **Step 41** (`ink_v2`, [migrations.md](migrations.md)) is a format move
  of this kind. It rewrites every stroke file to `gamma-ink` version 2 as
  a new content-addressed upload, deterministically, so a pair that has
  run it on both sides agrees on every file's hash with nothing to send
  ([handwriting.md](handwriting.md) "Upgrading version 1"). Until then the
  pause above holds. A remote of an older release that the format check
  did not reach may still refuse a drawing (`400` on an `.ink` push). The
  copy then records one `file` conflict row for it, on the block whose
  `ink_url` names the file (`_draws`), and pushes that block's other
  changes (`sync_engine._push_files`, `_without_files`). From `_sync_page`,
  `_push_whole` and `_adopt_page` (the adopt policy `mine`, a link's or a
  force push's) the page is looked at again next round
  (`_deferred_files`), and the drawing goes once the remote takes it.
  Such a page (`DrawingDeferred`) has been through a link's or a force's
  policy: its other changes landed and its base is saved. So, unlike any
  other failure, it does not hold the policy back (`_round`). Publishing
  such a page answers 502 while it waits on the retry list
  ([Publishing](#publishing), step 3).
- **Step 44** (`picture_kind`) moves the format to 44. It only redefines
  the generated `kind` column, so a pair that has run it on both sides has
  nothing to send for it, and the pause above holds until then.
- **Step 47** (`parent_page`) does not move it. It adds the generated
  `parent_page` column and its index, derived from what the rows already
  store, so two copies on either side of it hold the same data:
  `migrations.DERIVED_STEPS` lists such steps, and `workspace_format()`
  passes them by. The format stays 44 and a pair keeps syncing while one
  side is not upgraded yet. That side lists sub-pages as library pages
  and carries their `parent_page` along untouched, as any property.
- **Step 48** (`deleted_with`) does not move it either: it adds the
  generated `deleted_with` column and its index the same way
  (`DERIVED_STEPS`), and the stamp it reads is a property of rows in
  Recently deleted, which no round sends.
- **Step 52** (`page_documents`) moves the format from 44 to 52. It
  rewrites a block's document from the flat `doc_id`, `source_url`,
  `original_filename` and `linked_file` into one property, `doc`
  ([documents.md](documents.md#older-shapes-migration-step-52)), so a pair
  pauses until both sides have run it, and so does a publication. The step
  rewrites the copy's stored bases (`sync_pages`) the same way, so the
  first round after both upgraded sends nothing for the shape; a push in
  flight from before the upgrade (`~pending`) is resent as it was stored,
  the remote refuses an op that carries a flat key with a value (400),
  `_confirm_push` logs it (what landed stays), and the edit is worked out
  again from the base and the page. The root properties merge one key at
  a time (`props_patch`), so `doc` travels and merges as one value. A
  desktop vault on another server and `gamma_sync` check the format too
  ([synced_vaults.md](synced_vaults.md#a-vault-on-another-server)).

## One round, one page (`sync_engine._sync_page`)

| the page is… | what happens |
|---|---|
| new on the remote | files fetched, then created here under its id and the remote tree laid in |
| new here (two-way) | created there under its id (`POST /pages` with `id` + `properties`), files uploaded, the tree pushed |
| changed there only | the diff base → remote applied here |
| changed here only | the diff base → here pushed there, with each set's `base` text so the remote merges against anything that landed meanwhile |
| changed on both | the remote diff applied here first (merges recorded), then this copy's own edits pushed (below), then the remote tree fetched back |
| gone here with no sync record, listed there | taken back whole as a new page (restored there after this copy's copy went) |
| deleted there, untouched here | moved to Recently deleted here (a local tombstone, the sync state dropped), with the pages inside it here except those edited here ("Pages inside pages") |
| deleted there, edited here | re-created there with the local tree (`page_restored`); so is a page inside one deleted there |
| deleted there, never reconciled here (a link, a restored backup) | the same: the tombstone says nothing about this copy's page (`page_restored`); a receive-only copy keeps it here |
| on both sides, never reconciled, no link or force | both kept: see "Rounds cut short" |
| deleted here, untouched there | deleted there, with the pages inside it there except those edited or moved in there, or still in the library here ("Pages inside pages") |
| deleted here, edited there | re-created here from the remote (`page_restored_from_remote`); so is a page that went to Recently deleted here with one |

Inside a page the same rule holds at block level, **an edit beats a
delete** (a move counts as an edit): a subtree the remote deleted stays when something in it was
edited here (the push re-inserts it there), and a subtree deleted here
comes back whole when the remote edited inside it. A block the remote
moved *out* of a subtree deleted here is not part of that deletion: it
comes back whole (with its own children) where the remote put it
(`_reconcile_remote_ops`, `escaped`), else the push would delete it on
the remote too. The subtree it left stays deleted unless something still
inside it was touched there. Same-block text edits
merge by span through `gamma/textmerge.py` on whichever server applies the
op; two edits to the same characters resolve by the remote's order.

**Only this copy's own edits are pushed.** What still differs after the
remote's changes landed here is split (`_split`): what this copy changed
since the base (`_own_edits`: a block made or deleted here, a place, text
or property changed here), what was typed while the round ran (`_touched`:
the blocks a writer other than the engine touched in the page's op log
since the round read it; a `reload` there, or a log that no longer reaches
back, counts everything as typed) and every block only this copy holds go
there. The rest can differ only through the engine's own writes — a key
the server re-keyed on arrival, a block moved over from another page — and
is put back here as the remote has it (`_strays`, where it can land as it
says) instead of being pushed. So a copy that made no edits writes nothing
to its origin, whatever the remote did. A block is *moved* here only when
it has another parent or a key that puts it elsewhere among its siblings
(`sync_tree.moved`): a key that changed while the base's key still falls
between the same two neighbours is a re-key, not a move — neither pushed
nor an edit that beats the remote's delete. That holds for such keys an
older version left behind too.

Three more rules keep the two trees identical in the odd cases
(`tests/test_mirror_edges.py` and `tests/test_mirror_regressions.py` pin
each):

- **Positions.** The server re-keys a block that lands on a taken key, so
  when the remote's answer moves two siblings past each other, applying
  those moves here in order would re-key one of them and leave this side's
  keys off the remote's. `_parked` (in `_apply_local`) moves the block that
  holds a target key to a fresh key at the end first, so every move lands
  where it says and one round settles it. A key re-keyed anyway (a batch
  that deletes a block and inserts another at its key arrives inserts
  first) is put back by `_strays` once the key is free.
- **Cross-page moves.** A block id lives in one page. When the remote's ops
  insert a block that lives in another page here (moved there on the
  remote), `_move_over` takes it out of that page first: it goes with
  what the remote moved along with it (its subtree there) and with the
  blocks this copy made under it (not in that page's base: they come along
  as new blocks, pushed), while what was under it here and is not under it
  there — moved elsewhere or deleted on the remote — stays in that page,
  parked at its top level. That page's base follows every one of those
  changes (the blocks that left are dropped from it, a parked block's entry
  moves with it), so its own round, whenever it comes, applies the remote's
  place or deletion to them and never reads the move as an edit made here.
  The block arrives with the remote's text, plus what this copy changed in
  it since that page's base (`_carry`: the text merged into the remote's,
  a `merged` conflict when both changed it; the property keys changed here
  laid over the remote's), which the push then sends on. When the round
  reaches the page it left first, that page finds the block gone there and
  kept here only if it was edited here: it stays (`kept_local_edit`), its
  push is refused (`403 … outside this page`) and the page deferred
  (`PageDeferred`: kept on the retry list, not an error), and the receiving
  page's round moves it over with what it was at the base (`_left`, the
  round's memory of such blocks), so the merge above still applies; the
  next round finds nothing left to push.
- **The same edit made on both sides** (or a retried batch) is one edit: an
  op whose content already is the block's text merges nothing (`ops.py`,
  `textmerge.merge`).

Every decision the engine takes on its own is a row of `sync_conflicts`
(`merged`, `diverged`, `dropped`, `kept_local_edit`, `restored_remote_edit`,
`page_restored`, `page_restored_from_remote`) with the texts involved
(a synced vault's `file_won` rows sit in the same table and are none of
the mirror's). Two
kinds name drawings, by upload name. A `file` row is one the remote
refused: `mine` the file, `theirs` the remote's reason. An `ink_merged`
row is one the remote merged by stroke without keeping every change of
both sides: `mine` the drawing sent, `theirs` the remote's report as
JSON (`{clean, lost_ours, returned}`), `result` the merged drawing both
sides hold, `base` the one both changes started from. A
`merged` row also keeps `base`, the text before either side edited it, so
the resolver can show what each side changed. A `dropped` row's text is the
removed block with what was under it as an indented list; its `base` names
the block it was under. Sync never blocks on one: the person looks at the
list and, for a merge, can put back "mine" or "theirs". That is an ordinary
edit that the next round pushes, written from the text the conflict
recorded as its `base`, so words typed into the block since the merge are
kept over the chosen version rather than lost. The text is written into
the page the block is in *now* (it may have moved since) and only then is
the conflict marked resolved; a write the block refuses answers 409 and
leaves the conflict open. Every other kind is only acknowledged:
resolving it writes nothing.

Pull-only mirrors (a read token, or a viewer's, or the *Receive only*
direction) apply the remote's changes and never push; local edits stay
local and survive later remote changes to other spans of the same block,
since the saved base is always the remote's tree. Such a round does not
walk the local feed and leaves the local cursor where it is. The first
round that may push again finds every edit made here meanwhile, and
`pending_local` stays true until then. That round comes once the
direction is back to two-way, or once the remote restores a write token or
role (while either is read-only, a two-way copy's round drops to pull only
and reports that as its error). Switching back to two-way also resets the local cursor, for copies whose
receive-only rounds moved it. The direction of a detached copy cannot be
changed (400): reattaching restores the one it had.

### Pages inside pages

A sub-page is a page like any other to a round: its own base, its own
tombstone, its `parent_page` a root property
([home_library.md](home_library.md) "Sub-pages"). What a round adds is
the order it works pages in and what a deletion takes along, since
`ops.trash_page` takes a page's descendants to Recently deleted with it
and a share host's `DELETE /api/blocks/{id}` deletes them for good
(`ops.delete_page` of a live page). `tests/test_sub_pages_lifecycle.py`
pins each rule.

- **The order.** A round works its pages in `_round_order`: the folder
  and label trees first, then by depth, then by id. A page's depth counts
  how many of the pages up its stored `parent_page` chain (live or in
  Recently deleted here, the stored column) are on the round's list too.
  So a page deleted on either side, with the pages inside it, is worked
  before them, and they go along with it rather than each on its own.
  With no sub-pages the order is the old one, by id.
- **Deleted there.** The page goes to Recently deleted here and its
  descendants with it (`_delete_here`). First the pages inside it that
  were edited here since their last round, never went there, or whose
  creation there is not confirmed are taken out of it here
  (`_keep_edited_here`, the engine's own write), with the pages inside
  them, so the cascade leaves them. A page taken out of a page this way,
  here or there, loses its `parent_page` and is filed in the folders of
  the deleted page's top (`ops.kept_out_of`, over the stored chain, live
  or in Recently deleted), as Move to library files a page, rather than
  landing unfiled. Their own turns then take them as a page deleted there
  but edited here: back there whole (`page_restored`), as library pages
  in those folders. A force (`prune`) keeps none. A page the cascade
  took finds itself gone here at its own turn, its state still kept:
  `_delete_here` notes it `deleted here` and drops the state without
  trashing it again.
- **Deleted here.** Before the deletion goes there, `_keep_edited_inside`
  reads the remote tree of each page that went to Recently deleted here
  with it (`deleted_with`) and has a base. One changed there since comes
  back here alone, as a page deleted here but edited there does
  (`page_restored_from_remote`, laid in whole by `_pull_whole`), with the
  pages that went with it from inside it (`ops.restore_inside`), still
  inside it. Where its parent there is going too, it is taken out of it
  there first (`kept_out_of`, filed where the deleted page's top is), so
  the remote's cascade leaves it. Then the pages inside the page there
  that this deletion is not for are taken out of it there too
  (`spare_inside`): live here, or made or moved in there and never here.
  `spare_inside` walks the remote's
  `GET /api/pages/{id}/family` level by level (a remote too old to answer
  is left as it is), filing such a page where the deleted page's top is
  (`kept_out_of`), and lays the same patch on the page's base, so the
  next round reads the move as the engine's, not the remote's: a page
  live here sends where it is here, one made there comes here filed so.
  What is left goes with the page there, and each one's own turn finds
  the remote's copy gone and drops its state. A page that comes back this
  way is a library page on both sides (its parent stays deleted), filed
  where that page's top is. On a share host it stays published, on its
  own (`_keep_published`: it joins the filter unless the reach still
  carries it), rather than leaving as a page no longer inside a published
  page ("The page filter"); its link there was the deleted page's, so
  Publish again in its Share popover makes one of its own.
- **Moved there into a page deleted here.** A page moved there into a
  page this copy deleted takes the move at its own turn. When that turn
  comes first (id order: the move is not stored here until then), the
  page lands here inside a page in Recently deleted, and the deletion's
  `spare_inside` takes it out there only. So once a two-way round has
  worked its pages, `_settle_parents` takes each page of the mirror's
  reach that is live here with a stored `parent_page` naming a page in
  Recently deleted here, or deleted here for good (its change-log row
  `deleted`, no row left), out of it (`kept_out_of`, the engine's own
  write), and the next round sends what differs there; on a publication
  the page stays published (`_keep_published`). It reads every such
  page, not only the ones the round worked, so a page an earlier release
  left inside a deleted page and nobody has touched since comes out on
  the first round after the upgrade. A page or parent whose own turn
  failed this round is left for the next one (its deletion may still be
  undone), and
  a parent this copy never held (a sub-page published without its
  parent, one a mirror brings before its parent) is no deletion and is
  left as it is. Nothing names the deleted page any more, so restoring
  it does not take the page back inside.
- **Went with its parent here, kept there.** A page in Recently deleted
  here because a page it was inside went there (`deleted_with`), while the
  remote still holds it (moved out of that page there, or restored on its
  own there), is restored here alone (`ops.restore_page`) and merged
  three ways from its base, so what was typed here before the cascade
  stays (`_went_with_here`). It is not laid in anew by `_pull_whole`.
- **A page that comes back alone keeps what is inside it.**
  `ops.restore_page` of a page that went with another one also brings
  back the pages that went with that one from inside it (`went_inside`:
  their stored chain passes through it), so the next round's local feed
  lists them live rather than deleted.
- **A merged cycle.** Two copies may each move one page into the other.
  The engine's own batches (client `sync`, `ops.SYNC_CLIENT`) skip the op
  path's cycle and depth checks, so the merge is stored rather than
  refused every round, and every reader takes such pages for library
  pages (the effective-parent rule); both keep syncing.

### Rounds cut short

A round can stop anywhere: a refused file or push (507 storage full, a
proxy's 413, a revoked token's 403), a dropped link, the app quit. Whatever
it got done stays done and nothing is lost or applied twice, because a
page's base is saved as each step lands, not only at the end:

- **The bare page**, the moment the page exists on both sides: after
  `create_page` here (whose files are fetched first, so a page here never
  names a file this copy lacks), or on the way there already before
  `POST /pages` goes, marked as a creation in flight (`pending`
  `{create}`), and again with its answer. A first push or pull cut short
  then goes on as an ordinary three-way merge from the empty page. A
  creation whose answer was lost is never taken for a page the remote had
  (under a link's adopt policy the remote's empty page would replace this
  copy's), and one that never landed goes again (`creating`).
- **The remote's tree**, right after its changes were applied here, so a
  refused push never has the next round apply them again.
- **What is pushed**, before it goes: its batches, each under a batch id of
  its own (`batch`, [collab.md](collab.md) "Ops"), in the page's state
  (`pending`, under a key of the stored base no block id can take); and
  once it landed, what was pushed, until the remote's answer is read and
  saved last.

A push whose answer never came back (the link dropped on the way back, a
proxy's 504, the app quit) is settled first thing the next round
(`_confirm_push`): each batch goes again under its id, minus what the
remote already shows (`_unlanded`: an insert that is there, a text that
holds the change, a move or property the remote shows or overrode since).
The remote answers a batch it applied without applying it again (the id is
kept on the batch's row of its op log), and applies one it never got. It
also applies one it no longer knows: the row was pruned, or the remote runs
an older release, which kept the ids in memory, and restarted. Only what the
remote does not show goes, so nothing is merged twice. Either way what was
pushed becomes the base, so a collaborator who typed in the pushed block
meanwhile keeps the text and nothing is doubled. A delete of a subtree the remote changed since,
and a change to a block the remote no longer holds, do not go again: the
merge that follows decides (an edit beats a delete). A resend the remote
refuses leaves the base with what landed; this copy's edits beyond it are
pushed the ordinary way. A network error keeps the push pending for the
next round.

A base saved before the remote's answer was read has `remote_seq` −1
(`UNKNOWN_SEQ`): the next round reads the page whatever the feed says, and a
push from it uploads the files of the whole page (the page's own PDF is not
in any op pushed again).

The window left between a pull's writes here and its bookkeeping (the app
quit in between) is covered by two rules of the merge itself:

- **A block both sides hold that the base lacks** counts as known at the
  remote's version, with only the property keys this copy has too (`_known`):
  the remote adds what it alone has, and the text, place and property values
  here stay and are pushed. Nothing is inserted twice or laid over later
  typing; a remote text the text here does not contain is kept in a
  `diverged` conflict.
- **A remote text change the text here already holds**, with more typed
  around it since, is not applied again (`textmerge.contains`: every span
  it deletes is deleted here too and every insertion is here at the same
  place, inside a longer one). Merging it in again would double it.

A page both sides hold with no base at all and no link or force asking for
one side (a round cut short before the bare page's base was saved, say) is
reconciled the same way from an empty base: both sides' blocks are kept,
and a remote text the text here does not contain waits in a `diverged`
conflict. So is a page that appeared there while this round was about to
create it: `POST /pages` answers 409 and the page is deferred to the next
round (`PageDeferred`). Only a link or a force takes one side's version
whole (below).

## Rounds and cadence

The clock is `gamma/sync_clock.py`, shared with the Zotero link
([zotero_sync.md](zotero_sync.md#clock-and-stream)). Each engine registers
an `Engine` there at import (`sync_clock.register`: its rows, its round,
its op-log client, its quiet time) and gets marks and a loop thread of its
own, so a slow Zotero round never holds up a mirror's and one engine's
refresh never touches another's marks. `sync_engine` keeps its old names
(`_pending`, `_last_run`, `_wants_change`, `_dirty`, `_wake`,
`request_sync`, `due_now`, `has_local_changes`) for its engine's objects
and calls. `start_loop` runs at app startup and starts every engine's loop
(`sync_clock.start`; `GAMMA_SYNC_INTERVAL=0` turns them off, the tests).

The mirror's loop ticks every second (`TICK_S`) and gives a round to each
mirror that is due: its
own `poll_s` come round (per copy, `mirrors.poll_s`: 5 = *Live*, 30, 300,
0 = only by hand), or a local edit `DEBOUNCE_S` (1 s) ago when the copy's
`on_change` is set — `ops.commit_listeners` tells each engine about every
committed write (`Engine.on_commit`, which asks for the round and wakes the
loop, so the round
starts the moment the quiet second is over rather than at the next tick;
only the engine's own writes, client `sync`, do not count, and a typing burst
is one round). The same listener marks the copy **dirty** (`_dirty`, in
memory): `has_local_changes(ws)` is true from a local write until a round
that started after it finishes without error, and the API reports it as
`pending_local` (two-way copies only) — the pill's "local edits not
synced yet" state (with *Sync after an edit* on, the pill spins from the
edit until a poll confirms the round is done, since a one-page round is
shorter than the poll interval). The first pass runs
`FIRST_PASS_S` (5 s) after startup, so a copy whose first fill was cut short
by a restart continues at once; "Sync now" (`POST /api/mirrors/{ws}/sync`)
runs one on demand. Rounds of one mirror never
overlap: a second caller waits for the round lock and reads the mirror's
row only once it holds it, so it runs with a page unpublished or a detach
done while it waited. The loop itself never waits on that lock: a mirror
whose round already runs (Sync now, a background round) is looked at
again `BUSY_RETRY_S` (5 s) later, and a round asked for a mirror detached
or removed meanwhile is dropped once it is due. The mirror runs its rounds
on the loop thread, one after another; the Zotero link's engine hands its
rounds to a pool of threads of its own (`workers`). What the person does
*while* a round runs is kept too:

- the round only patches its own keys of the status JSON (`_patch_status`,
  `sync_clock.LinkTable.patch_status`: one read-modify-write under the
  table's lock, the path every writer of the status takes; a status that
  does not read as a JSON object reads as empty);
- it saves the feeds' cursors only when nothing reset them meanwhile;
- a detach makes it stop at its next page (the pages left over go on the
  retry list for the reattach);
- a force is noted as `status.force` and applied by the next round under
  the lock (`_start_force`), never by the running one.

**Sync now answers at once** (`sync_engine.ask_round`), so no request
waits out a round a proxy would cut (a first fill of a big library takes
minutes). It marks the status `asked_at` (`sync_clock.LinkTable.ask`) and
starts the round in the background; the next round to start takes the
mark off in the same write that sets `running` (`drop=(ASKED,)`), and a
round already running when it was asked leaves it on for the round after
it. From the answer to the round's end the status reads `asked_at` or
`running`, so every Sync now in the web app (the pill, Settings' rows,
the publish section) follows it with `GET /api/mirrors/{ws}` until
neither is set (`syncLinks.js` `followSync`, every 2 s, the round's
progress moving meanwhile) and then reports the round's outcome. A
detached copy asks for none. A held round that runs nothing (detached
meanwhile, a filter naming no page) takes the mark off too
(`LinkTable.answered`), as do a detach and the startup reset, so nothing
follows a round that will never come. So does a step that fails before
the round's `running` (the token that no longer reads, a force started,
the filter pruned): `_held_round` records it as the round's `last_error`
before the exception goes on to the thread or the clock that logs it.
`?wait=1` still runs the round in
the request and answers with its status, for scripts and the tests.

A round that cannot reach the remote records the error on the
mirror and moves no cursor. A page that fails inside a round — whatever the
exception — is reported, kept on the mirror's `retry` list with the flags
it had, and worked again next round (the feeds' cursors have moved past
it; a feed that lists the page again has the newer say for its side).
Nothing a round does can leave the `running` flag up: every exception
brings it down with `last_error`, and a process stopped in the middle of a
round (the desktop app quit) is caught at the next startup by
`reset_interrupted` (`LinkTable.reset_interrupted`, which `sync_clock.start`
runs for every engine), which clears the flag and notes `interrupted`; the
next round simply continues, a round is idempotent.

The status the Settings row and the header pill show is the mirror's
`status` JSON: `last_sync`, `last_error`, `pages_pulled`, `pages_pushed`,
`pages_deleted`, `files_pulled`, `files_pushed`, `blocks_added` /
`blocks_removed` / `blocks_changed` (the round's git-style totals), `mode`, `remote_role`,
`remote_user`, `retry`, `interrupted`, what was in the way of the remote
when the round failed on it (`error_kind`, `move_to`, `upgrade`, `cert`,
`blocked`: `gamma_sync.status_fields` of the error, the keys a synced
vault's status has, [synced_vaults.md](synced_vaults.md) "A vault on
another server"; a round that ends without one drops them, and so does a
re-link), and while a round runs `running`
with `progress` (`done`, `total`, `page` — the title being worked —,
`first` for the first fill, `at`, and `file` `{name, done, total, dir}`
while a file travels, updated a few times a second from the streaming
transport), saved before every page so "21 of 79 pages" and "↓ paper.pdf
3.2 / 14 MB" move. What a round did, page by page, is the copy's `sync_log`
(`pulled`, `pushed`, `created here` / `there`, `deleted here` / `there`,
`restored here` / `there`, `replaced here` / `there`; the newest 500 rows,
`GET /api/mirrors/{ws}/log`), each row with its git-style `stats`: `add`
blocks inserted, `del` blocks removed (a delete counts its subtree), `mod`
blocks set or moved — computed from the ops the round applied or pushed
(`_stats`), or the page's size when it came or went whole (`_whole`) — and
its `changes`, what each edit did block by block for the log's diff view
(`_changes`: `{k: add | del | mod | props | move, id, text, old?}`, the
new text and, for `mod`, the old one, capped at 40 entries of 240
characters; a page that came or went whole lists its blocks). Both live in
the row's `stats` JSON; `list_log` hands `changes` out as its own key.

## What the person sees

The UI speaks git: the mirror is a **clone**, the workspace it follows is
its **origin** (the **remote**), a round **pulls** then **pushes** but the
UI only ever says **Sync** (the direction is *Two-way* or *Receive only*),
a block both sides changed is a **conflict** resolved between **local** and
**remote**, a force is **force pull** / **force push**, pausing is
**detach** / **reattach**, and dropping the link is **remove origin**. (The
code and the API keep *mirror*, *remote*, *mine* / *theirs*.)

### The header's sync pill (`MirrorPopover.jsx`)

Shown while a clone is open, in the desktop app and in a browser alike.

- An icon whose state is drawn on it, like the background-tasks button: the
  refresh glyph spinning while a round runs; a count badge when conflicts
  wait; a dot, accent for local edits not synced yet, green when up to date,
  red on a problem; an unlink glyph when detached; a cloud while the first
  fill has not run. With *Sync after an edit* on, the icon spins instead of
  showing the accent dot, until the round is confirmed done.
- No words on it: the state's sentence and the last sync time are the
  tooltip. `data-state` (`busy`, `outdated`, `conflicts`, `error`,
  `pending`, `ok`, `detached`, `new`) is what the browser test reads.
- The pending state is known before the server says so: the page's collab
  session raises `gamma:local-edit` when it queues ops. The pill shows the
  dot at once and polls every 2 s until a poll after a short grace reports
  `pending_local` false.
- `mirrorState(info, {busy, pending})` is the one reading of the status
  (state, icon, tone, line, tooltip, badge or dot) that the pill, the
  popover and the Settings row share.
- Polls the mirror every 20 s, every 2 s while a round runs or an edit is
  pending (the log too while open), only while the pill is shown and the tab
  is visible; a tab coming back reads at once. A publication's pill off its
  pages does not poll, and edits there are not pending for it; it reloads on
  `gamma:mirror` (a publish or unpublish here). When a poll sees the open
  conflicts move (`conflicts_open` / `conflicts_newest`) it raises
  `gamma:mirror-changed` so the page's conflict chips refresh.

Click: a popover of icons and numbers.

- The head: the clone's name with *remote · host*, a **Sync** icon button
  (the round asked for, then followed to its end, spinning meanwhile; the
  log is read again after it) and the gear.
- The state line: the last round's `+3 −1 ~2`, the progress bars while a
  round runs, a *Resolve* button when conflicts wait (it opens the conflict
  cards, each resolved in place or opened on its block).
- The **Log**: a direction arrow per row and its `+3 −1 ~2` block counts.
  Clicking a row opens its changes block by block as a diff (`ChangeList`:
  added blocks tinted green with `+`, removed ones struck red with `−`, a
  changed block as a word diff of old → new with `~`, moves and property
  changes named). The arrow at the row's end opens the page.
- The gear turns the popover into the clone's **sync settings**, built from
  the settings kit's rows: *Automatic sync* (Live / 30 s / 5 min / Manual, a
  `Segmented`), the *Sync after an edit* toggle, *Direction* (*Two-way* /
  *Receive only*), then *Force pull* / *Force push* (confirmed inline; a
  receive-only clone cannot force push), *Detach* / *Reattach*, and a danger
  *Remove origin*.

### The conflict card (`MergeResolver.jsx`, `ConflictCard`)

One surface for every list: the chip on a block row, the pill's conflicts
view, Settings.

- A kind line (a merge glyph for *Auto-merged*, an arrow for a restore, the
  long story as the hint), then the versions: **Local** (this clone) and
  **Remote** (origin) side by side, and for an auto-merge the **Merged**
  text under them.
- With the row's `base` each panel is a git-style word diff (`wordDiff`, an
  LCS over word and space tokens). Local shows what local changed against
  the base, its added words in the local colour and the words it removed
  struck through; remote likewise in the remote colour. The merged text
  shows what the merge did, each added word coloured by the side that wrote
  it (dotted when both did).
- Without a base (a *diverged* block, or a row from before it was kept) the
  two texts are shown against each other and the merged text by
  attribution.
- Every version carries a radio (clicking the panel picks it too). The one
  in the block now is tagged *in the block* and preselected, and one
  **Apply** confirms: on the preselected version it marks the conflict
  resolved as it is, on another it writes that text.
- The non-textual kinds (*Kept local*, *Restored remote*, the page
  restores, *Removed*) show the one text involved and an *OK*. A *Removed*
  row shows the side that lost the block or page (its text with what was
  under it); one whose page is gone here has no button to open it.
- The two handwriting kinds have an *OK* alone too. *Handwriting merged*
  (`ink_merged`) says what the remote's merge left out: a **Local** panel
  counts this clone's stroke changes that were not applied, a **Remote**
  panel the strokes erased there that came back, and with neither, one
  **Merged** panel ("on both sides now") says the drawing was merged. It
  offers no *use mine*: the merged drawing is on both sides already, and
  putting this clone's back whole would erase what remote drew meanwhile.
  *Handwriting not sent* (`file`) shows the remote's reason under
  *Remote · refused*.
- What each kind says (title, sentence, glyph name, whether it is
  textual) is `conflictKinds.js`'s (`MERGE_KIND`, `kindOf`, `isTextual`,
  `inkMergeLines`), and `MergeResolver.jsx` maps the glyph names to icons.
- `useConflicts(wsId)` loads a clone's open conflicts and posts a decision;
  the pill's review view and Settings share it.
- A synced vault's row (`file_won`, `isVaultConflict`) has two sides,
  **This file** (which won, `theirs`) and **Gamma** (`mine`), each shown
  against the text both last agreed on, and Apply on Gamma's puts it back
  into the block, which the next pull writes to the file (`SIDE_VAULT`).

**The chip.** A block the sync merged or had to decide on carries a small
chip at its row's right end; its popover is the card. App owns which chip is
open (`mergeOpen`) and the page's conflicts in tree order (`mergeOrder`):
the card's ‹ n / N › step through them, and a decision opens the next one
down the page, so a page of conflicts is worked through in one pass. App
reads the page's conflicts (`GET /api/mirrors/{ws}/conflicts?page=`) on
open and on `gamma:mirror` / `gamma:mirror-changed` (no timer of its own:
the pill's poll raises the latter), and on a page a synced vault keeps its
vault's too (`GET /api/folder-links/{id}/conflicts?page=`,
`vaultConflictsPath`), resolved there; a decision
is an ordinary edit the next round pushes. The lists in the pill and in
Settings jump to the block (`gamma:jump`).

### Settings → Workspaces (`SettingsMirrors.jsx`)

- A clone is a row of the pane's one list of workspaces, under its Synced
  chip with the Zotero links: a `SyncLinkRow`, the row a publication has
  too, the kit's `Row` as every workspace's is. Its glyph is its state
  (the same reading as the pill: a spinning refresh while a round runs,
  a check when up to date, a warning on a problem, an unlink glyph when
  detached). Beside the name are *open* and
  at most one state word (`syncTag`: *detached*, *update needed*,
  *problem* or *unsent edits*); under it *clone of X · origin host* (with
  *receive only* where it only receives) and one short status line
  (progress and the file in flight while a round runs; *up to date 14:37 ·
  2 pages pulled* after; *local edits not sent yet* while `pending_local`).
  The list is read again every 2 s while any row's round is asked for or
  runs (`useMirrors`), so the progress moves.
- Actions: Open, *Sync* (*Reattach* when detached; it follows the round
  to its end, the row moving meanwhile, and the dialog's status line then
  says how it went), *Conflicts (n)* while some wait (a page in the list's
  place, under the "Workspaces ›" crumb: the same cards, each resolved
  there or opened on its block) and a "more" `ActionMenu`, led by the
  workspace's own rows, every workspace row's: *Manage…* (rename, Duplicate…,
  delete) and Data (export, merge, restore); then under Sync *Force pull*,
  *Force push* (off on a receive-only clone), *Detach* and a danger
  *Remove origin*. A detached clone's Sync group holds only Remove origin,
  Reattach being its button. The forces and the removal are confirmed by
  the shared confirm box.
- *Clone a remote workspace…* is in the list's **New** menu, which waits
  until the clones and links are read, so *Into* never offers a workspace
  one of them holds. It asks for the origin server's address, a write
  token made there, *Into* (a new workspace, or one of yours: an imported
  backup, a clone whose origin was removed, with *If a page differs*: take
  remote's or keep local), a name and the direction as two `IconChoices`
  tiles.

### Publishing (`SharePopover.jsx` `PublishSection`)

A publication is not a clone, and the UI keeps the two apart.
`GET /api/workspaces/mine` and `/api/session` give a workspace that
publishes `publishing: true` and leave its `mirror_of` empty, so it stays a
personal workspace in Settings' list and the desktop switcher never calls
it a clone.
`isPublication(info)` (a non-null `page_filter`) is how the frontend tells a
mirror's own answer apart.

- **The share popover** gets a *Gamma Cloud* section under the local share
  when the server has cloud sign-in on and is not itself a share host
  (`server-config`: `cloud.enabled`, and `guest` not false), never for the
  guest. App owns the data (`loadPublishState`, `publishPage`,
  `unpublishPage`, `syncPublication`) and reads
  `GET /api/pages/{id}/publish` when the popover opens, then every 5 s while
  a round runs or a local edit waits (`pending_local`), else every 20 s.
  - Not published, allowed: "Keep this page reachable while this computer
    is off." and a primary **Publish**. Where the plan caps publishing (the
    answer's `limit` has a `max`) the hint counts instead, "3 of 5 pages
    published". A page with pages inside it (the answer's `pages_inside`)
    says under the row that they go along and each counts against the
    plan. While it runs the button is disabled and shows the
    spinning refresh glyph. A refusal shows its `detail` under the row; the
    cap's refusal (a 409 carrying `limit`) adds an *Open account* button to
    the issuer's portal, the Settings Account row's target, and, when the
    page had pages inside it, how many it counted (`going`: "This page and
    the 2 pages inside it count as 3 published pages."). A page left out
    of the published page around it (`left_out_of`) says so under the row:
    Publish puts it back, with a link of its own.
  - Inside a published page, not published itself (`carried_by`): the
    *Cloud link* row holds that page's link opened on this one (`url` /
    `public_url` with `page=`), *Copy link* and a danger *Leave out*,
    confirmed inline, which is `DELETE /api/pages/{id}/publish`; a line
    names the page it goes with, and the state line follows as for a
    published page.
  - Not published, refused: the `reason` as the row's hint. When the reason
    is the sign-in one, *Link Gamma Cloud account* opens Settings → Account
    & sync, where the link flow runs.
  - Published but without a share there (publishing failed after the page
    reached the share host): the row says so and offers *Publish again*,
    the same `POST`, which finishes the job.
  - Published:
    - the cloud link as the row hint with *Copy link*: the answer's
      `public_url`, the page's pretty address when the share host has page
      hosts, with the token link (which always works) in the row's hover
      title;
    - a danger icon button that asks inline before it unpublishes;
    - the state line (`mirrorState` of the answer's `mirror`, the pill's
      icon and words) with a *Sync now* icon button
      (`POST /api/mirrors/{ws}/sync`, then the publication followed to
      the round's end, its progress on the state line). While the publication is
      detached the button is off, the state line says so (the answer's
      `mirror` carries `mode` and `detached`) and the answer's `reason`
      shows under the row;
    - the cloud share's access as the local share draws it: the three
      audience tiles (their hints in the share host's terms) and the View /
      Edit segmented as the section's action, its summary counting the
      pages inside. A change is
      `POST /api/pages/{id}/publish {audience, role}`, shown at once and
      put back when the server refuses (no round runs for it: only the
      share changes);
    - pages the plan has no room for (`status.capped`), named on a line
      under the state line: this page's wait with the share host's words,
      or how many pages inside published pages wait.
  - A viewer of the workspace sees the state and the link but no buttons.
- **The header's sync pill** shows for a publication only on a published
  page. A clone syncs the whole workspace, so its pill is on every page; a
  publication syncs the pages it publishes, so its pill is on those: the
  mirror's `published_pages` (`sync_engine.published_pages`, the filter's
  pages and the pages inside them, less those left out), which
  `GET /api/mirrors` and the publish answers' `mirror` carry.
  Settings → Toolbars › Top bar › Sync pill (*Synced pages* / *Every
  page* / *Hidden*) can put it on every page instead, or take it off the
  bar: the account menu's Sync status row then opens the same popover, on
  any page ([settings.md](settings.md#bars-order-and-modes)). Its tooltip and name line say
  *Published to Gamma Cloud* with the count of pages and the host. Its gear
  keeps *Automatic sync* and *Sync after an edit* and hides *Direction*,
  the forces, *Detach* and *Remove origin*, which would break it (a
  detached publication still offers *Reattach*). The first publication in
  a workspace sets `publishing` on the open workspace, so the pill appears
  without a reload.
- **Settings → Account & sync** (`SettingsAccount.jsx`, `PublishingSection`
  in `SettingsMirrors.jsx`) lists publications under *Publishing*, shown
  once the account is linked to Gamma Cloud or a publication has pages; the
  pill's gear link opens this pane for a publication and Workspaces for
  a clone. A row is the clones' `SyncLinkRow`: the state glyph, the
  workspace's name with *open* and its one state word (*unsent edits*,
  *update needed*, *problem*), *N published pages · host* (every page
  there, the pages inside the published ones included, as the plan counts
  them), the status line, a *Conflicts (n)* button when any wait, and a
  "more" menu with *Sync now* and a danger *Stop
  publishing all* (confirmed, then `DELETE /api/pages/{id}/publish?ws=`
  for every page in the filter). Open conflicts there raise the
  `publish-conflicts` notice on that pane.

### The desktop switcher

On a remote server every workspace row carries a *clone* chip on hover.
Once a clone exists the chip reads *open clone* and opens it (one clone per
workspace: a second *clone* opens the existing one). On the local server the
clone's row reads *clone* and its *origin* chip opens the workspace it
follows. The shell keeps a map of clones in its registry and starts the
local servers that hold them when the app launches, so clones sync in the
background whichever server the window shows
([desktop/docs/architecture.md](../../desktop/docs/architecture.md)).

## Credentials

The mirror signs in to the remote with an **integration token** of the
`write` scope ([mcp.md](mcp.md) "Manual tokens"; `POST
/api/integrations/tokens {scope: "write"}`, made on the remote by a member
who may write there). On the HTTP API a bearer token is the account behind
it, confined to the token's workspace, never an admin and never a session
that manages tokens or accounts (`auth.py`, `require_ws`). The token is
stored Fernet-encrypted in the copy's `users.db` with the data directory's
key (`publisher_sessions.cipher`). Pushed batches land in the remote's op
log under that account with client `sync`.

**Plain http.** A new copy over http:// to a host on the internet is
refused before any request (`sync_engine._check_remote`,
`remote_servers.refuse_plain_far`: "… Gamma sends its tokens there only
over https://."); one on the local network is made. Reattaching at the
address the copy has keeps working, whatever that address is: a copy made
before this rule keeps its upkeep.

**The remote's address moves** (`POST /api/remote-servers/move`, the
desktop app's own server, the shell's word; [https.md](https.md)): the
account's copies of that server take the new address in the same
transaction as its synced vaults and channels, once the new address
answered `/api/health` with no credential and each token there
(`whoami` naming the copy's `remote_ws`). The bases, cursors and
`remote_ws` stay, as a re-link to the same remote workspace keeps them,
and the status drops what the old address's failure left. Only the copies
of the server that moves them: the shell runs the move on its host alone,
so a copy another local server keeps stays at the old address, its status
saying why its rounds fail ([https.md](https.md) "Moving a server's
address").

## Making one

- **Desktop app**: open the remote server, open the switcher, the *clone*
  chip on the workspace's row. The shell mints the token on the remote with
  the page's session, starts (or makes) a local server, signs into it with
  the seeded admin credentials, creates the mirror there and moves the
  window to it ([desktop/docs/architecture.md](../../desktop/docs/architecture.md)).
- **Any Gamma**: Settings → Workspaces → New → *Clone a remote
  workspace…*: the server address and a write token made there.

**Detach and reattach.** *Detach* (`POST /api/mirrors/{ws}/detach`) sets
the mirror's `mode` to `off`: no round runs and the workspace lists as an
ordinary one (`mirror_of` is empty), but the row keeps the token, the
cursors and every page's base. *Reattach* (`POST /api/mirrors/{ws}/relink`,
optionally a new token or address) checks the remote and switches the mode
back; the next round is a normal three-way merge of what both sides did
meanwhile. A re-link to a different remote workspace drops the bases and
adopts its pages (below). *Remove origin* (`DELETE /api/mirrors/{ws}`)
drops the link and the sync state; the workspace stays.

**Linking an existing workspace, and the adopt policy.** `POST
/api/mirrors` with `workspace_id` links a personal workspace of the caller's
instead of making a new one. Its pages that exist on both sides have no
common base, so the first round **adopts** one side's version whole
(`adopt`: `theirs`, the original's, by default, or `mine`). Every block
whose text differed becomes a `diverged` conflict holding both texts,
resolvable like a merge; a block only the other side had becomes a
`dropped` one holding its text. Both are written before anything is
replaced. The policy is the link's (or a force's) only: once every page
went through it, a page found on both sides without a base keeps both
("Rounds cut short"). A page waiting only for a drawing the remote
refused counts as through ("The data format"); any other failure keeps
the policy for the next round. Pages one side alone has are created on the other,
as always. A page the original deleted that this workspace still has goes
back there whatever the policy (`page_restored`), since the tombstone
predates the link: linking a restored backup to its original keeps the
pages being recovered (a receive-only link keeps them here).

**Force.** *Force pull* / *Force push* (`POST /api/mirrors/{ws}/force`
`{direction: pull | push}`) makes one side identical to the other whatever
happened: the next round starts by clearing the bases and cursors
(`_start_force`, under the round lock; a round already running finishes
as it was), every page goes through the
adopt policy (`theirs` for pull, `mine` for push), and pages the losing side
alone has — including pages the winner deleted after a sync, whose
tombstones say nothing during a force — are deleted there (`prune`); what
the loser had is kept in conflicts: `diverged` for a text replaced,
`dropped` for a block or a page removed. As for a link, `adopt` and
`prune` stay set until a round gets every page through, a page waiting
only for a refused drawing counting as through. A force pull reads the
local feed whatever the direction, so a receive-only clone's own pages go
too.
Cheap when little differs:
a page whose trees are equal costs one read and no write, and only the
differing blocks of a page are pushed, files only when the other side lacks
the hash. Confirmed inline in the popover; a pull-only clone cannot force
push.

## Publishing

A page of a local Gamma (the desktop sidecar, usually) can be published to
the free share host, so its share link works while the laptop is closed
(`gamma/publish.py`, the plan's step 5). The share host is a Gamma with
cloud sign-in under the `provision` policy and the *Accept published pages*
switch on ([cloud_accounts.md](cloud_accounts.md) "The share host"); the
account server names it (`gamma_share_host` in its discovery document).
Publishing is a filtered two-way mirror of the person's default personal
workspace there:

1. `POST /api/pages/{id}/publish` (a workspace editor with a linked Gamma
   Cloud identity holding a token; the page a root block). Refused with 409
   and a message when the account has no identity ("Sign in with Gamma Cloud
   to publish."), when the account server names no share host, when this
   server is itself a share host, when the workspace already follows
   another server, or when a Zotero link keeps it, detached or not ("This
   workspace is kept in step with a Zotero library, so it cannot publish
   pages.", checked before any token is minted; `GET
   /api/pages/{id}/publish` gives the same sentence as its `reason`).
2. No mirror yet: the server asks the account server for an access token
   (`cloud_auth.access_token_for`), trades it at the share host's
   `POST /api/auth/cloud/exchange` for a write token on the person's
   workspace there, and links this workspace to it (`create_mirror` with
   `workspace_id` = this workspace, `adopt: mine`, two-way, `page_filter:
   [id]`, named *Gamma Cloud*). Another local workspace of the same account
   that already publishes lends its token instead, since the share host
   keeps one live token per account and calling server. A mirror that
   exists: the page is added to its filter (with `adopt: mine` for the next
   round), and a token the share host no longer accepts is exchanged again
   for every publishing mirror of the account.
3. One round runs at once; the page must have a base afterwards and not be
   left on the retry list (a first push cut short keeps the bare page's
   base) — else 502 with the round's error.
4. `POST /api/share/{id}` on the share host under the mirror's token makes
   the share (default anyone / view; the request's `audience` / `role` set
   it, on a new link or an existing one through `PUT /api/share-settings`).
   A change of `audience` / `role` on a page already published and
   there (in the filter, its base saved, not on the retry list:
   `publish._published_already`) checks the mirror and its token and
   comes straight here: no round, its edits go at the next one.
   The answer is the link `<share host>/?share=<token>` (`url`; the token
   is the share host's, `<workspace id there>.<secret>`, taken as it is),
   the page's public address (`public_url`, below), the share and the
   mirror's status.

From then on the page is an ordinary mirrored page: edits here go there at
the next round, edits made through an edit share come back, conflicts are
the usual rows. The pages inside it go with it (the filter's reach, "The
page filter"), keeping their `parent_page`, and its share there reaches
them (`ShareScope.allows_page`), so the share link opens them too; a
sub-page made in it later goes over at the next round (one made inside it
there, through an edit share, comes here: `_made_there`), and one moved
out of it is deleted there. `GET /api/pages/{id}/publish` on such a page
answers `carried_by: {page_id, title}` with the published page's link
opened on it, and the mirror's `published_pages` lists it, so the sync
pill covers it and Settings counts it. Unpublishing it (*Leave out* in its
popover) deletes its copy there with the pages inside it, as an unpublish
does, and leaves it out of the page around it (`sync_engine.leave_out`):
the rounds after send it no more while it stays inside, its state answers
`left_out_of`, and publishing it again puts it back with a share of its
own. A page inside a published page that is published on its own as well
is left out the same way when it is unpublished. `DELETE /api/pages/{id}/publish` stops the share
there, deletes the copy there and drops the page and its base from the
filter, all under the round lock (so no round reads the copy's deletion
as the page's); the page here is untouched, and when the share host cannot
be reached nothing changes (502). The share host deletes the live pages
inside the page with it, and they leave the filter with their bases too.
A page inside it that is published on its own, with the pages inside
that one, stays published: it is taken out of the page there first
(`sync_engine.spare_inside`) and keeps its share and its place in the
filter, while it stays inside the page here. An empty filter leaves the
mirror row in place.
`GET /api/pages/{id}/publish` reads whether the page is published, its live
share there and the mirror's raw status, plus `can_publish` / `reason` for
the popover.

**The plan's cap.** The share host limits how many pages a Gamma Cloud
plan may publish (the numbers and their setting:
[cloud_accounts.md](cloud_accounts.md) "The plan's cap"). A person's
workspace there holds only published pages, so the count is its root
pages, the sub-pages a publication carries with its page included. It applies only while the
server is a share host; a self-hosted server never counts.

- **The share host.** The one place a publishing mirror makes a page
  there, `POST /api/pages`, answers 402 once an account's default personal
  workspace is full (`publish.cap_refusal`): "Free plan: up to 5 published
  pages. Unpublish one, or upgrade your Gamma Cloud plan." with `{limit,
  used, plan}`. The check comes after the "id taken" one, so a round
  re-creating a page that is already there, or any round of a page already
  published, is never refused.
- **The publishing side.** `publish` reads `GET /api/publish/limit` on the
  share host before a page's first round there, and needs room there for
  the page and the pages inside it, which go with it (less one left out). A
  workspace too full is exchanged once more first, so an upgrade counts at
  once. Still full, the page leaves the filter again and the answer is 409
  with the share host's words, `limit: {used, max, plan}` and `going`, the
  pages it would have put there. A 402 the round itself met (the workspace
  filled up meanwhile; the round's `capped`) ends the same way. A sub-page
  made later inside a page already published, once the workspace there is
  full, waits without a round error (`CapDeferred`, "The page filter"). `GET
  /api/pages/{id}/publish` carries the same `limit` whenever the account
  holds a publishing token, read fresh on every call.

Unpublishing deletes the copy there, which frees a slot.

**Public addresses.** With `GAMMA_PAGE_HOST` set on the share host
([cloud_accounts.md](cloud_accounts.md) "Page hosts"), every published page
also has a pretty address on a hostname per account,
`https://<username>-pages.gammapdf.com/<slug>-<page id>`.
The slug (`publish.slug`, mirrored in `frontend/src/shared/lib/slug.js`,
pinned by `tests/shared/slug.json`, which pins the page-host match
`page_host_user` / `pageHostUser` too) is the title ASCII-folded (NFKD, marks
dropped), lowercased, runs of anything but `[a-z0-9]` turned into one `-`,
trimmed, at most 60 characters; a title with nothing left (a CJK one) gives
none and the path is just `/<id>`. It is decoration: routing uses only the
trailing id, so a renamed page keeps its links. The publishing server
builds the address (`public_url` in the publish answers) from the share
host's `page_host` in its `/api/server-config`, the account's username
there (the mirror's `remote_user`), the page's title and the share host's
scheme and port; without a pattern it is the token link.

A page host serves the same SPA (asset URLs are root-relative, so any host
loads them). At boot (`PageHostGate` in `App.jsx`) the app reads
`/api/server-config`. When `page_host` is set and the hostname matches it,
it calls `GET /api/pages/resolve-public?host=&path=` and enters the share
view with the token it returns, as if `?share=<token>` were in the URL
(`utils.setShareView`). The address bar keeps the pretty address, its slug
brought in line with the current title. The resolver reads the username out
of the host and takes the page with the trailing id from that account's
default personal workspace. A page id may hold a `-`, so every tail after
a `-` is tried, the longest shared page winning. It answers the page's
share, whose audience and role apply as for the token link. A page inside
the published page, opened from its crumbs, chips or Pages inside panel,
keeps the published page's address with `?page=<its id>` after it
(`openSharedPage`), which the app reads back on a reload, so that address
can be sent on too. Any other path on a
page host, the home included, is the share view's "not found". Cookies are
per host, so on a page host nobody is signed in: a page shared only with
signed-in users or invited people shows the sign-in gate there, and its
token link is the way in.

Limitation: a workspace that is already a copy of another server (a clone
of the lab's NAS) cannot publish: one remote per copy, and the page's home is
that other server. Publish from there (its admin can turn it into a share
host, or its pages can be shared from it directly). The publishing mirror
is listed in `GET /api/mirrors` with the clones; the UI shows it apart
("What the person sees", Publishing).

## API

| method | path | what |
|---|---|---|
| GET | `/api/mirrors` | the caller's mirrors with status |
| POST | `/api/mirrors` | `{remote_url, token, name?, mode?, workspace_id?, adopt?}` → the mirror (validated against the remote's `whoami` first; a read token or a viewer's role makes it `pull`; `workspace_id` links an existing workspace of the caller's under the `adopt` policy); the first fill runs in the background |
| GET | `/api/mirrors/{ws}` | one mirror, with `conflicts_open` and `conflicts_newest` (the newest open conflict's id: the pair changes exactly when the open conflicts do), `pending_local` (a local write no round has pushed yet; two-way copies only), `poll_s`, `on_change`, `detached`, `interval_s` (0 = the loop is off), `page_filter` (null = every page) |
| PATCH | `/api/mirrors/{ws}` | `{poll_s?, on_change?, mode?}` — the cadence and direction |
| POST | `/api/mirrors/{ws}/sync[?wait=1]` | a round now, in the background: `{status, conflicts_open}` at once, `status.asked_at` until the round starts ("Sync now answers at once"); `wait=1` runs it in the request |
| POST | `/api/mirrors/{ws}/detach` | detach (the link is kept) |
| POST | `/api/mirrors/{ws}/relink` | `{token?, remote_url?, adopt?}` — link again, a round in the background |
| POST | `/api/mirrors/{ws}/force` | `{direction: pull \| push}` — replace one side with the other, in the background |
| DELETE | `/api/mirrors/{ws}` | forget the link |
| GET | `/api/mirrors/{ws}/log?limit=` | what the last rounds did, page by page, newest first (`stats` counts, `changes` block by block, `exists`: the page is still here) |
| GET | `/api/mirrors/{ws}/conflicts[?resolved=1][&page=]` | the decisions to look at (`mine`, `theirs`, `result`, and `base` for a merge), one page's with `page` |
| POST | `/api/mirrors/{ws}/conflicts/{id}` | `{choice: keep \| mine \| theirs}` |

Session-only, the mirror's owner only, never a guest. The owner is the
account `mirrors.owner` names (by id) that also owns the copy's workspace
(`routers/mirrors._owns`): anyone else gets 404 and an empty list. The id
survives a rename and is never reused, so a later account that takes an
old name never reaches the copy's sync log, conflict texts or force-push;
the API leaves the owner out of a mirror's info (it is the caller).
Publishing's three endpoints are in [api.md](api.md) "Publishing".

## Testing

`backend/tests/test_mirror.py` runs the whole thing in one process: one
account's workspace is the remote, another account's mirror follows it, and
the engine's transport is a TestClient (`sync_engine.default_fetch`) so
every request is the real HTTP API with the real token. Covered: the first
fill, edits both ways, different-block and same-span merges with the
conflict rows and their resolution, edit-versus-delete both ways, pages
created and deleted on either side, the folder and label trees (a rename, a
move, new folders on both sides, a page filed in a new folder, a folder
deleted there), files by hash, pull-only, stopping. `test_publish.py`'s
filtered mirror keeps a published page's filing on both sides without its
trees.
`test_sync_tree.py` pins the diff, `apply` and `moved`, and
`test_shared_fixtures.py` the same rules' cases in `tests/shared/synctree.json`;
`test_token_api.py` the bearer rules;
`test_sync_feed.py` the feed and `test_page_changes.py` the change log under it
(every writer, racing writers). `test_mirror_edges.py` is the odd cases:
typing while a round is in flight, two clones of one remote editing the
same blocks, a move against a delete (both ways: a block moved here out of
a subtree deleted there, and a block moved there out of a subtree deleted
here), a child added inside a subtree
deleted here, a subtree deleted on both sides, the same position taken on
both sides, the title renamed on both sides, props against text, the same
edit on both sides, a round cut short after its push, resolving a conflict
after more typing, a block moved to another page while edited here, edits
made while the remote is unreachable — each ending with both sides equal. The progress reports, the interrupted-flag
reset, the retry of a page that failed, detach + re-link, linking an
existing workspace, the force in both directions, the cadence and the
sync-on-change trigger, a remote on another data format pausing the round
(either side older, then a remote that names none), a detach and a force
asked for while a round runs,
edits made while the remote had demoted the account, a force pull on a
receive-only clone, a conflict resolved after its block moved to
another page, and Sync now answered before its round (asked while
another runs, the ask outliving that round and taken off by the next;
forgotten on a detach, by a round that runs nothing, at a restart and
with the error of a step before the round) are in `test_mirror.py` too. So are a drawing's pushes.
`base_ids` go when this copy holds the base and are left off when it
does not, and a base the remote purged is uploaded first, so the merge
there is three-way and clean. A push and a resend each leave one
`ink_merged` row, and a clean merge or an older remote none. Several
drawings go in one batch, each merge reported on its own group. A
force's policy ends with a page waiting for its drawing, but not with a
page that failed. `frontend/tests/conflictKinds.test.mjs` checks that every
kind the engine records has its words, and a merged drawing's lines.
`test_sync_clock.py` is the clock both engines share: each engine's own
requests, dirty marks and loop, a write counting for every engine but the
one that made it, a loop passing over a workspace whose round runs and
dropping requests nobody will run, a pool's rounds of several workspaces at
once, and the mirror's names staying aliases of its engine's objects.
`test_mirror_interrupted.py` is
rounds cut short: a first push stopped by a refused file, a dropped link or
half way through its batches, a first pull waiting for its PDF and stopped
after its first batch, a page both sides hold without a base, a force and a
link keeping what they remove, a remote change not applied twice after a
refused push, a refused file or a cut wherever it falls after the push (the
person typing on in between), a push whose answer was lost, a remote
insert of a block already here, and a restored backup linked to its
original under either policy and receive-only. `test_mirror_regressions.py`
is what a campaign against two real servers found: a copy that made no
edits writing nothing to its origin (a delete and an insert at one key, a
receive-only round, a key an older version left, a block moved to another
page there — edited there, holding blocks that had moved out of it, or
edited on both sides whichever page the round reaches first), a move next
to a block made here, typing while a round runs, a push whose answer was
lost (a new block the remote then edited, the app quit after the push, the
same block edited there with the batch remembered or forgotten, typing on
both sides, a batch that never arrived), a page's creation whose answer
was lost under a link, a page restored from the remote's Recently deleted,
a file cut short on the way, and pages keeping the remote's place in the
library. `test_publish.py`
covers the page filter (pages and deletions outside it stay put both ways,
a page added later goes over, a published page removed there leaves the
filter), the share host's exchange against a fake account server, and
publishing end to end: the page and its PDF on the share host, the link
resolving there, an edit through an edit share coming back, unpublishing,
a re-publication, a revoked token exchanged again, and the refusals.
`test_sub_pages_lifecycle.py` is the sub-pages' rounds: a deleted tree
taken as a tree both ways (ids picked so that id order would trash a
sub-page first), a sub-page edited on the side that did not delete its
parent (here and there, nested ones staying nested, each kept page filed
where the deleted page's top was), one moved out there or into the deleted
page there (its turn before the deletion's or after it), a parent this
copy never held left alone, a page coming back alone with the pages
inside it, a merged cycle that keeps syncing, and on the publishing side
a publication carrying its sub-pages (one made later, one made after the
reach was read, one trashed, one a share editor wrote in kept published
on its own after its parent's deletion here), a sub-page moved out of it (with a share
editor's text pulled first, and never by a receive-only copy),
unpublishing a page with one published on its own inside it, and the
plan's cap counting the pages inside a published page.
`test_sub_pages_sharing.py` is the sub-pages' reach: the share settings'
`pages_inside` and `via` and `GET /pages/{id}/reach`, a page made through
an edit share's link (here and on the share host, where the next round
brings it here), a sub-page read as carried, left out and published again,
one waiting for room on the plan without a round error, the cap's
refusal counting the pages inside, and a round that deletes nothing there
while its token is read-only. The browser scenario
drives the row's Sync (asked without `?wait=1`, the clone read until its
round is over), the popover's settings view, detach / link again and the merge chip;
`publish.mjs` publishes end to end against a second Gamma started as the
share host and a stand-in account server
([debugging.md](debugging.md)). The
desktop's flow — the *clone* chip, the registry map, the
*clone* / *origin* cross-links, one copy per workspace — is a step
of `desktop/test/e2e.js`.

## Other consumers of the feed

The iPad app keeps no copy of its own: it shows a server's web app, and
the Gamma server it runs on the device keeps clones like any other
([ipad.md](ipad.md#offline-use-clones)).

A synced vault of the desktop app ([synced_vaults.md](synced_vaults.md))
keeps no copy of the workspace either: it keeps one folder's pages and a
directory on a PC in step as files. Gamma's changes are pulled to the files;
what goes back, as its switch says, is the PDFs (each its page's new file
through the replacement) or everything, a note's changes merged into its
page with the file winning a clash, as client `disk`. A vault of another
server reads it over HTTP with a token (`gamma/vault/http_remote.py`: the change
feed, the subtree and the op log) and writes a page's changes as one plan
(`POST /api/pages/{id}/plan`), refused whole when the page moved meanwhile.
The gamma-sync client ([synced_vaults.md](synced_vaults.md#the-client))
writes a folder's pages from Gamma to disk through
`GET /api/sync/folders/{id}` (the manifest) and `…/notes` beside the change
feed, and sends back only PDFs, each through the replacement route, never
as a merge.

A Zotero link reads the local change feed in-process
(`routers.sync.changes`, from `zotero_state.local_cursor`) to find the
pages, folders and labels to send to Zotero
([zotero_sync.md](zotero_sync.md#the-round)).

## Limits and next steps

- The op log is not replayed: a round works from trees, so a page that
  changed on both sides costs one fetch and one push, and the remote's
  per-batch authors are not carried into the copy's log (its actor is
  `mirror`).
- The change feed lists a page whose row of the change log moved; a writer
  that never touches the page (`touch_page`) would be missed — every writer
  does today (ops, reloads, cross-page moves, page creation, trash and
  restore, imports, restores), and the suite checks it after every test.
- A server whose data directory is put back from an older snapshot hands
  out seqs a copy's cursor already passed. A cursor above the log's newest
  seq is read as from the start, but once the log has grown past it again
  the pages written in between are missed until they move; a force pull
  (or push) after such a restore puts the copies right.
- A mirror of a mirror works but doubles the delay; a workspace mirrored
  from two servers into one copy is refused (one remote per copy).
- Comments do not travel, nor do publications or the share host carry
  them: each server keeps its own threads ([comments.md](comments.md)).
  A comment's author is an account id of its server, which the other side
  cannot name, so syncing them needs the author's name carried along, as
  the Gamma export does (`author_name`). The sync popover says so
  ("Comments stay on each server: a sync carries none.").
- The AI chats do not travel. They are rows in pages.db beside the pages
  (schema version 28), keyed by a block id (a page's or a folder's) or
  `home`. Syncing them is a follow-up: a conversation per bucket, last writer wins by its `updated_at`
  version (what `routers/chats.py` already compares), the history entries
  by id. Nothing in the change feed names them yet.
- An `ink_merged` row comes only from the remote's merge of a push. A
  drawing both sides changed between rounds is merged here first, as the
  remote's change lands through the local op path (`_apply_local`), and
  that merge's report is dropped; the push that follows has nothing left
  to merge there.
- A batch that landed but whose answer was lost is answered again from
  the remote's op log, and the log keeps no merge report: an unclean
  merge in it leaves no `ink_merged` row. Keeping the report needs a
  column on `page_ops` (a workspace step and a data-format change), so
  `_replayed` can answer it.
- Every automated test runs both sides in one process (the backend suite's
  TestClient transport; the browser scenario clones a workspace of the same
  server). Two real servers are not exercised.
