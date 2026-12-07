# Real-time collaboration

Several people can edit a page together through a shared workspace or an
editable page share. Their changes and cursor positions appear live. Two
browsers signed into the same account also work. Backend: `gamma/ops.py`, `gamma/collab.py`,
`gamma/routers/collab.py`. Frontend: `src/collaboration/usePageCollab.js`, `src/shared/model/blockOps.js`,
`src/collaboration/Presence.jsx`, plus small hooks in `app/App.jsx`, `editor/BlockTree.jsx`,
`editor/BlockCmEditor.jsx` and `editor/blockHistory.js`.

Block undo/redo returns a description of the action (`describeTransition`):
note creation/deletion/move, a text edit with a short preview, a properties
or highlight edit, a text box's creation, deletion, text edit, move, style
change or resize ([text_boxes.md](text_boxes.md)), a picture's creation,
deletion, caption edit, move, resize, rotation, flip or crop
([pictures.md](pictures.md)). It is derived from the
before/after trees, so a rebased remote change is never named as ours.
The status pill shows it. Undo never
takes back what someone else changed after the step was recorded (see
"reconciliation" below): what it had to leave alone is said ("Undone: … —
kept what someone else changed since"), a step with nothing of ours left
says "Can't undo: someone else changed this since", and a step that changes
nothing any more is passed over, never reported as undone. The
handwriting stroke history is separate ([handwriting.md](handwriting.md)).

## The model in one paragraph

A page's editor sends small **operations** on blocks. The server applies each batch in one transaction, orders
it (a per-page `seq`), logs it, and fans it out to everyone on the page over a
websocket. A tab whose socket can't connect reads the same log every 2 s
instead ("The client" below, "without a socket"). Edits to different blocks or property keys can coexist, and two
people typing in one block keep both edits unless they change the same
characters (a three-way merge, below). Structural changes can conflict, such
as editing a block someone else deletes. Presence helps people coordinate
but does not prevent conflicts.

SQLite is the source of truth; there is no OT or CRDT. Concurrent edits of
one block's text are reconciled by a stateless three-way merge at apply
time (`gamma/textmerge.py`, below).
Presence is temporary: standalone cursor messages and optional cursors on
operation batches are broadcast, not logged. The one exception is a named
batch's caret, kept on its row of the operation log only so that a retry
gets the same answer ("Ops" below).

## Ops (`gamma/ops.py`)

| op | fields | notes |
|---|---|---|
| `set` | `id`, `content?`, `base?`, `props?`, `base_props?`, `quiet?` | `content` replaces the text; with `base` (the text it was edited from) it is merged into a block changed meanwhile ("same-block merge" below); `props` is a PATCH (`{key: value \| null}`, null deletes), so unrelated properties never conflict; `base_props` holds the values the patch was computed from — an ink group's new `ink_url` whose base is not the stored one is merged into the stored drawing by stroke ([handwriting.md](handwriting.md) "Two writers, one group"), a text box's `text_box` into the stored box key by key and a picture's `picture` into the stored picture ("same-box merge" below), other keys stay last-writer-wins; `quiet` (the vault's or the mirror's set of a page root, ignored from anyone else) leaves the page's `updated_at` as it is, and a batch of quiet sets writes the page's row of the change log without stamping the page ("The work-folder rule" below) |
| `insert` | `id`, `parent`, `position?`, `content`, `props` | the client mints id and position (fractional-indexing, the same algorithm on both sides, npm's and PyPI's, held to the same keys by `tests/shared/fractionalkeys.json`); a position no client could mint, the empty one and one with a character outside the base-62 alphabet included, is a 400 (`ops.order_key_error`); a position colliding with a sibling is re-keyed and the applied op echoes the final key; re-inserting an id the page already has (a retry, a rescue) leaves the block as it is, so nobody's newer edit or move is undone, and echoes it |
| `move` | `id`, `parent`, `position?` | cycle-checked (400), collision-re-keyed |
| `delete` | `id` | the subtree; an unknown id is a no-op (a retry) |
| `merge` | `id`, `into`, `marker?`, `base?` | block `id` joined to the end of `into`: both texts as they are when the op arrives, `id`'s without a leading `marker` (its list or heading marker), its children as they are then in reading order (in its place when `into` is its parent, else last under `into`), `id` gone. Refused with conflict `missing`, `moved` or `cycle` when either block is gone, in another page, or `into` is inside `id`, and then nothing of it happens. Applied, it logs and fans out as the moves, the `set` and the `delete` it came to, so the log, a catch-up and a mirror's round see no new op. A join past `MAX_CONTENT` is 413 like a `set`. `base` is the text `into` had in the writer's tab, which the server never reads: a rescue sends it ("a block joined to another" below). Not on the folder and label trees (400), never with the page root (403) |

Rules: every touched block and every insert parent must be inside the page
(403 otherwise, 404 unknown), judged by its stored `page_id`. An insert
writes the batch's page there; ops carry no `page_id` or `kind`, since the
server keeps both ([user_db.md](user_db.md) "pages.db"). The page root may only be `set` (a share
editor: its content, never its properties) and is never moved, deleted or
inserted. `parent: "root"` is refused: ops never create pages. A bad op
fails the whole batch and nothing is written. A page root's filing
(`properties.folders` / `labels`) must be a list of block ids (400
otherwise); it is stored as written, an id of a folder this copy does not
have included (next section). A work folder's file, and the folders of a
work folder, go by the work-folder rule as well ("The work-folder rule"
below).

A page root's `parent_page`, the page a sub-page is inside
([home_library.md](home_library.md#sub-pages)), goes through
`ops._parent_patch` after the filing check. Null or `""` removes the key;
anything but a block id (a reserved one included) is 400 `parent_page must
be a page id`. The page itself is 400 with conflict `cycle`, and so is a
target that is a page, live or in Recently deleted, whose stored chain of
parents passes through the page (it is inside the page, or would be once
restored) or that already sits `MAX_PAGE_DEPTH - 1` (63) pages below its
top. A target that is no page is stored as written, as a folder id is: a
mirror may bring a sub-page before its parent, and a parent that is not
there reads as none. A set also sets `folders` to null in the same patch,
since a sub-page is filed where its top is, and the echo carries both. A
batch sent with client `"sync"` (`ops.SYNC_CLIENT`, a mirror's) skips the
chain test: two copies may each have moved one page into the other, and
the cycle their merge makes is stored, and read as two library pages,
rather than refused on every round. Over HTTP the routes take `"sync"` and
`"disk"` only from an integration token (`auth.writer_client`, next
section), and the skip grants nothing anyway: whoever may set a page
root's properties may already move, refile or delete the page, a share
editor may set none, and every reader takes a cycle for no parent.

Such a set is an op on the moved page, so only that page's room hears it:
nothing reaches the rooms of the page it leaves or the page it goes into,
nor does a page made inside another (`POST /api/pages` with
`parent_page`) reach its parent's room. An open parent's Pages inside panel
reads the change when the window comes back, with the library listing
([home_library.md](home_library.md#sub-pages)).

### The work-folder rule

A work folder's files and folders keep the place and the name their vault
gives them ([work_folders.md](work_folders.md#the-op-rule)). The op path
holds every batch to that rule beside the page-root rule above, by the
writer its op client names (`work_folders.filing.writer_of`): `"sync"` the
mirror, which passes it; `"disk"` the vault, held to the shape a file
keeps; any other a person, a share editor and the agent included. A
person's `set` of a file's root (`_Batch.work_patch`) changes neither
stamp the vault names it by (`work_folder`, `file_name`), nor its
document, nor its directory (`folders[0]`); `library` it sets to true or
clears, the library folders going with it. A note where the work folder
pulls may be renamed and moved between its directories, which pull
carries to its file, and a file
in the library may take library folders and a title of its own. A share
editor's rename of a file goes by the same rule. No page of the library is
filed in a folder of a work folder, and no `parent_page` names a file. On
the `folders` tree (`_Batch.tree_rule`) a person renames, moves, deletes
and makes no folder inside a work folder (a reorder and a pin pass), may
rename the work folder's own folder and move it out of every work folder
but never delete it, and never writes the mark. `trash_page`,
`restore_page`, `tree_deletion` (so the agent's preview card too),
`create_page` and `insert_page_tree` hold their writes to the same rule.
Putting a file in the library (`library: true`) needs its bytes stored on
this server and no other library page owning them.

A refusal is a 403 with conflict `locked` and the rule's words as `detail`,
never a 409, which the ops route retries for ever. The tab drops that op
alone and says why: the `detail`, translated where it is one of the rule's
words (`workFolders.WORDS`), else as sent ("That file's name and place
follow its work folder." when there is none); its title field and menus
offer nothing the rule refuses, so only a stale tab meets it.

Over HTTP a writer names itself by its batch's `client`, or by the
`X-Gamma-Client` header on a route that takes no batch
(`auth.writer_client`). `"disk"` and `"sync"` are taken only from an
integration token on a request with no `?share=`; from a session or a
share link they read as `""`, a person. A token that claims `"disk"` is
trusted as a vault: the rule keeps the app's own writers consistent, and
is no guard against a script that holds a token.

A page root's `set` may carry `quiet: true`, honoured for the vault and the
mirror only: the root keeps its `updated_at`, and a batch of nothing but
quiet sets writes the page's row of the change log
(`touch_page(…, quiet=True)`) without stamping the page, so a vault that
stamps its pages moves nobody's recent pages.

### The folder and label trees

Folders and labels are blocks ([home_library.md](home_library.md) "Folders
and labels"), under two reserved parentless rows beside `root` and `trash`:
`folders` and `labels` (`blocks_store.TREES`). To the op path each is a
**pseudo-page**: a batch may name `folders` or `labels` as its page
(`POST /pages/folders/ops`), and its ops touch the blocks under it, whose
stored `page_id` is the tree's id. A new folder is one `insert` (parent
`folders` or a folder), a rename one `set` of its content, a move or a
reorder one `move`, a pin a `set` of `properties.pinned`; a label is an
`insert` under `labels` and stays flat (another parent: 400 "labels do not
nest"). The reserved row itself is never set, moved or deleted (403), and a
block of a tree never moves into a page or a page's block into a tree (403
"outside this page"). None of it touches a page: a rename is one row of the
tree, not a rewrite of every page filed below the folder. Deleting a folder
or a label is the one change that reaches pages, so it has its own
endpoint: `DELETE /folders/{id}` / `DELETE /labels/{id}`
(`routers/folders.py` over `ops.delete_tree`, [api.md](api.md) "Folders
and labels"). One transaction runs the subtree's `delete` on the tree and
one `set` per page that carried an id of it (`ops.apply_batches`; `ops.apply_each` runs
batches that stand or fall one by one, each in a savepoint of one transaction, for the
library's bulk patches, `POST /blocks/bulk`). The tree's `delete` op
itself files the folder chats into the library chat's history and
`ops.after_commit` stops the folder's shares, so a folder deleted by a
plain tree batch (a mirror round or the iPad relaying one) is cleaned up
the same way; only the pages' refiling is the endpoint's own. A tree has everything a page has: its op log
(`GET /pages/folders/ops?since=`), its row of the change log (touched
`live` by every batch), its room (`/ws/page/folders`) and a subtree read
with `seq` (`GET /blocks/folders/subtree`). Only members reach a tree: no
share link does, and the share view reads its folder in the listing
instead.

A page's `folders` / `labels` may name an id with no block (a dangling id:
its folder deleted by a raw op or on another copy, or not brought by a
mirror yet). Every reader passes it by, nothing repairs it on a read, and
the op path stores a filing as written — a mirror's page must not lose an
id its tree has not reached, nor a published page the ids of folders the
share host never sees. The writers that refile a page by intent (the
clip, the agent, an import's merge, a backup merge, a folder delete) keep
only the ids that exist (`blocks_store.existing_in`), so a dangling id goes
with the page's next refiling.

When the op was fine but the page changed under it, the answer adds
`conflict` and `index` (the op's place in the batch): `missing` (its block
or parent is gone, 404), `moved` (it lives in another page now, 403
"outside this page") or `cycle` (the move would make one, 400). A client can
then tell a race from a malformed batch and drop just that op. The statuses
match what a server without conflict codes answers, so an offline copy's
engine can match on them against a server of any version. A synced vault's
plan adds `stale` (409, no `index`): the page's log moved past the seq the
plan was made at, so the vault plans again from what the page holds now.
`locked` (403) is no race: the work-folder rule refuses the op ("The
work-folder rule" above), and a client drops it alone all the same.
`untrackable` (403) is none either: a Reviewing person's change too large
to keep as a suggestion ("Who a batch is from" below), dropped alone too.

Lone UTF-16 surrogates (half an emoji) in any string of a batch are stored
as U+FFFD (`ops.storable`, also on the block create and update bodies).
SQLite cannot encode them, and one would fail its batch on every retry.
A number that is not finite (`NaN`, `Infinity`, `-Infinity`, or `1e999`,
too big for a float) fails its batch with 400 `not a finite number: NaN`,
and nothing is written. Python's JSON reader takes them bare, SQLite would
store them, and no JSON answer can carry one back. The block create and
update bodies refuse one with the same 400 and wording, as do the other
bodies built on `ops.StorableBody` (the metadata edit, the chat writes).
A value stored before the rule stays; the tree reads send it as null.

Only touched rows get `updated_at`; the page is touched once per batch
(`blocks_store.touch_page`: the root's stamp — home-feed order — and the
page's row of the workspace change log, "The change feed" below). The notes
index follows the touched rows inside the batch's transaction (its triggers,
[user_db.md](user_db.md) "The notes index"). A batch tracks the upload
names its ops stop and start referencing. The names it takes up clear their
`upload_orphans` rows in the same transaction. The names it dropped
(`dropped_uploads` on the result; a cut and paste within the batch drops
nothing) go to `upload_gc.schedule`, a check on its own thread, never in
the request ([user_db.md](user_db.md) "Stored files"). The data.db purge
(`search.index.purge_unused`, the index rows of documents nothing carries) runs only
when a deleted block carried a PDF.

A batch may carry `batch`, the client's id for it, the same on every retry.
The batch's row of the op log keeps the id (`batch_id`) and the writer's
caret as stored, remapped by a merge (`cursor`), one row per page, client
and id ("The op log" below). A retry looks that row up first thing under
the batch's write lock and gets the first attempt's answer from it (seq,
time, actor, the ops as applied, the caret) instead of being applied
twice, which the three-way merge would otherwise do to the same
keystrokes. Nothing is fanned out or derived again. The
answer is in the database, so it survives a restart. The limit is pruning:
once the log has dropped the row, a retry is applied again, which the
create-if-absent insert and the merge's "already the text" rule make
mostly harmless. A refused batch writes no row, so the same id, fixed and
sent again, applies. An offline copy names its pushes the same way and
keeps the ids in its state until the answer is read, sending again only
what the remote does not show yet ([mirror.md](mirror.md) "Rounds cut
short").

`apply_ops(conn, page_id, ops, actor=, client=, share_scoped=, cursor=, batch_id=, person=)` applies and
commits; `after_commit(ws, conn, result)` does the derived-data work and
publishes; `commit_ops(ws, page_id, ops, actor=)` is both on a fresh
connection; `apply_batches(conn, [(page_id, ops), …], actor=, client=, batch_id=)`
applies several pages' batches in the caller's transaction, each logged on
its page, `batch_id` on the first (a synced vault's journal looks for it
after a crash; the caller commits, then `after_commit`s each); `after_commits(ws,
conn, results)` is that loop with the folder-share check run once for the
lot (the AI page tools, a folder or label deletion, a revert);
`commit_plan(ws, page_id, ops, actor=, client=, batch_id=, seq=)` is a synced
vault's plan from another computer (`POST /pages/{id}/plan`): up to
`MAX_PLAN_OPS` ops in one transaction, in `MAX_OPS` batches, refused whole
with conflict `stale` (409) when the page's log moved past `seq`, and a
`batch_id` the log holds answered from its row; `ensure_filing(ws,
conn, paths=, labels=, under=, actor=, client=)` makes the folders and
labels a writer files by name where they are missing (one committed batch
per tree); `tree_deletion(conn, tree, id, client=)` / `delete_tree(ws, conn, tree,
id, actor=, client=)` read and run a folder's or label's deletion (the
endpoints, the agent, a revert's redo), both refusing a person a folder of
a work folder or one that holds one. In all
of them `ws` is the workspace id and `actor` who makes the change
(`auth.actor_of`: the account's id, or a label for a writer that is no
account). Every server-side writer
goes through them — the single-block endpoints in `routers/blocks.py` are thin
wrappers, page attach/replace/detach, the metadata write, the clip endpoints, the
attachment-marker backfill of `get_or_create_doc_page`, the `annot_stripped`
marks after an embedded-annotation strip, and the AI
tools (`edit_block`, `create_block`, `move_block`, `rename_page`, `move_page`,
`rename_folder`, `rename_label`, `create_label`, `label_page`, and
`delete_folder` / `delete_label` through `ops.delete_tree`)
call them directly — so everything a page's viewers see comes from one path
and one log. Reads never write: a stored shape that needs repairing is a
`normalize.py` step ([migrations.md](migrations.md)), not a fix-up on a
listing. The two exceptions settle an account's own bookkeeping rows in
users.db, never content: the reminders' done marks
([mentions.md](mentions.md) "Reminders") and the Inbox's items
([comments.md](comments.md) "The inbox"). Pages themselves are not blocks of any page: creating one is
`blocks_store.create_page` (a plain insert). Deleting one is `ops.trash_page`,
which moves the page, with the pages inside it, under the reserved `trash`
block for 30 days (`ops.trash_pages` many in one transaction, each in a
savepoint of it, so a page that is gone already is refused alone)
([home_library.md](home_library.md) "Recently deleted"; a share host
deletes for good at once). A batch on a page
there is refused like one on a deleted page (404), and a block it holds is
outside every live page. `ops.restore_page` brings it back, and the pages
inside it with it. Deleting for good is `ops.delete_page`: the subtree and
the page's log rows go in one transaction, with those of the pages that
went to the trash with it, and the page's row of the change log turns
`deleted`, so
another copy of the workspace can tell "deleted" from "never seen".
Trashing turns it `deleted` already, and a later `delete_page` keeps that
row; creating the id again turns it `live`. Writers that rewrite a tree wholesale (`PUT
/blocks/{id}/children`, imports into an existing page, the target half of a
cross-page move) log and publish a `reload` instead; a cross-page move's
source page gets a `delete` (`record_ops`). The tab that made the move
with "Move to page…" takes the block off through that delete too, never
one of its own, which the server would refuse once the block lives on the
other page. The moved subtree's rows take the target's `page_id` (`ops.move_across_pages`, the one cross-page
move: `/blocks/{id}/reorder`, the agent's `move_block`, a revert). The
subtree replace and the cross-page move each run in one transaction under the write lock
(`blocks_store.write_lock`), so the checks and the writes see one state and
a failure half way leaves the old tree. `blocks_store.delete_subtree` /
`delete_children` start with `DELETE` (and `move_subtree_to_page` with
`UPDATE`) for that reason: Python's sqlite3
opens its implicit transaction only before a statement that begins with
INSERT, UPDATE, DELETE or REPLACE, so a `WITH … DELETE` would commit on the
spot.

### Who a batch is from

A batch names its writer by `actor` and `client`. A person's own session
also passes `person`, an `ops.Person(account, tracked)` from
`auth.person_of(request, client)`: the account, and whether it was
Reviewing when the request came ([ai.md](ai.md#reviewing-changes)). The
routes that pass one are `POST /pages/{id}/ops` (`routers/collab.post_ops`),
the `/blocks` routes (`routers/blocks._ops`: POST, PUT and DELETE, and the
same-page reorder) and the cross-page reorder. Nothing else does.

- **No person.** An integration token, a share link (`?share=`, its
  visitor signed in or not), a request with no account, and the clients
  `sync` and `disk`. No rule keys on `client`: the client `""` is shared by
  a dozen machine writers. The machines (the mirror, the vault, Zotero, the
  metadata, OCR, the imports, the clip, the seed, the agents' `ai`, a
  revert's `revert`) never track and are never refused for Reading.
- **Reading.** A person's batch on a page they set to Reading is refused
  before its op loop with 423 `page_reading` (`page_reading.PageReading`;
  [ai.md](ai.md#reading-a-page)), never a 409 or a `conflict`, so a client
  neither retries it nor drops one op. `ops._reading_allows` lets through a
  set of the page root with no text whose keys are all filing
  (`READING_FILING`), a set of a note whose keys are all `UNTRACKED_PROPS`
  (a fold, a recording under way), and an empty set. Collaborators are not
  affected.
- **Reviewing.** For a tracked person, `ops._Batch` collects a step per op
  while it holds its before and after, and `change_tracking.track`
  journals them on the batch's connection before it commits. Every other
  batch settles the suggestions its writes make moot
  (`change_tracking.settle`), an Editing person's, a machine's and a
  revert's included.
- **Too large.** A step whose suggestion would be too large to keep refuses
  that op alone: 403 with conflict `untrackable` and its `index`, the rest
  of the batch applied.
- **The answer.** When the journal moved, `apply_ops`'s result carries
  `changes` (`{rows, dropped, closed: {id: kept | undone}}`, rows in
  `agent_changes.wire_rows`' shape), and `nudge` when a row was made,
  dropped or closed (a fold is not). `post_ops` answers `changes`.
  `after_commit` hands the result to `collab.publish_ops`, which puts
  `changes` on the `ops` message for the peers that see suggestions
  (`Peer.reviews`) alone, then sends `agent_changes.nudge` when `nudge` is
  set. Any batch can carry `changes`, a machine's included, since every
  batch settles.
- **A move to another page.** `ops.move_across_pages(…, person=)` reads the
  block's place first, carries the open rows on the subtree to the
  destination (`change_tracking.carry`), journals a Reviewing person's move
  there, commits, and nudges both pages. `/blocks/{id}/reorder` checks
  Reading on both pages (423) and answers an `OpError` through
  `routers/blocks.op_refusal` (`{detail, conflict}`, so `untrackable` too).
- **A page deleted for good** (`ops._purge`) deletes its journal rows and
  its `page_reading` rows.

## The op log

`page_ops(page_id, seq, actor, client, at, ops, batch_id, cursor)` in each workspace's `pages.db`
(`db.PAGES_SCHEMA`), one row per applied batch, `seq` counting up per page
(the write lock is taken up front with `BEGIN IMMEDIATE`, so it never
collides). `actor` is the id of the account that made the change (a share
editor's own; [user_db.md](user_db.md) "Accounts are named by id"), or a
label for a writer that is no account: `link:<name>` for a link visitor,
`mirror` for a mirror's round, `zotero` for a Zotero link's round
(`auth.ZOTERO_ACTOR`, shown as "Zotero"); `''` for the server's own writes. An actor is
shown by name only where a list shows people (`auth.actor_names`, Recently
deleted's `deleted_by`); the log, the batches on the socket and the change
feed carry it as stored. `client` the tab's id, `"ai"` (the agent's tools),
`"sync"` (a mirror's round and the pushes it sends; its `parent_page`
sets skip the cycle check, "Ops" above), `"zotero"` (a Zotero
link's writes, [zotero_sync.md](zotero_sync.md#writing-to-gamma)), `"disk"`
(`auth.DISK_CLIENT`: a synced vault's writes, actor the account that made
the vault, which write no Inbox item and wake no hot round of the vault's
own, [synced_vaults.md](synced_vaults.md#a-round); over HTTP, like
`"sync"`, only from an integration token, "The work-folder rule"), `"revert"` (the
user taking an agent change back from the chat, [ai_tools.md](ai_tools.md)
"Reverting a note change") or `"meta"` (the
paper-metadata worker's property writes — the one content write opening a
page can cause, [paper_metadata.md](paper_metadata.md)). `batch_id` is the
client's name for the batch and `cursor` its caret as stored (JSON); both
are `''` on a batch without a name, which covers every server-side writer
(`record_ops`, `log_reload`, `apply_batches` and the rest) but one:
`PUT /blocks/{id}` logs the `batch` its writer names (the handwriting's
save, [handwriting.md](handwriting.md) "Fences") under client `''`, so
every such writer shares that client's ids; the save's are
`ink-<tab>-<n>`, the tab's random id and a count. A partial unique index
(`idx_page_ops_batch`, where `batch_id != ''`) allows one row per page,
client and id. A batch whose row the log has pruned since (below) is
applied again when it is sent again. The catch-up below returns neither column: an old
batch's caret would place a peer who may have left.

A `set` logs the block's whole text, so typing in one long block writes that
text once per flush. The log is therefore bounded three ways per page:
`KEEP_OPS` rows (300), `KEEP_OPS_HOURS` of age (24) and `KEEP_OPS_BYTES` of
payload (2 MB). The bounds are checked every `PRUNE_EVERY` batches (16), and
at once after a batch bigger than its share of the bytes (`ops._prune`).
Only the oldest rows go and the newest always stays, so `seq` keeps counting
from it and a gap is still told by the lowest seq left. A batch's id goes
with its row, so a retry that arrives after its row was pruned is applied
again ("Ops" above).

`GET /api/pages/{id}/ops?since=` returns the batches after a seq, with the
latest `seq` and the server's `build` (as the socket's hello carries it:
the read is the whole live channel of a tab without a socket, and the
handwriting fence compares the build). It answers
410, and the client reloads the tree, in three cases: the log no longer
reaches back; what follows is more than a catch-up should replay
(`CATCHUP_MAX_BATCHES` 200, `CATCHUP_MAX_BYTES` 1 MB); or the log cannot
continue from `since` at all, because it ends before it or skips the batch
right after it. A backup restore leaves the last case
([workspaces.md](workspaces.md) "Export and backups"). It puts a page's log
from the backup in place, then logs a `reload` one above the highest seq the
live log or the backup had (`log_reload(after=)`). A replace reads the live
log, copies the backup's pages.db in (all but the change log, which carries
on: "The change feed" below) and writes those `reload`s in one write
transaction (`ws_backup._replace`), so a batch posted meanwhile waits and
lands above the `reload` instead of taking a seq the restored log hands out
again. That way a page's seq never goes back, and a tab that was anywhere before the restore reloads
instead of dropping the next batches as already seen. The restore also tells
the open rooms to reload.

`GET /blocks/{id}/subtree` on a page carries the `seq` its tree reflects,
both read in one snapshot (a batch committed between two separate reads
would be counted but missing from the tree).

## Commit listeners

`ops.commit_listeners` is a list of `fn(ws, client, page_id)` that
`ops.notify_commit` calls after every committed write: a batch
(`after_commit`), a page deletion, trashing or restore, a cross-page move's
`record_ops`, a `note_reload`, and a backup restore (`page_id` "",
`ws_backup._announce`). `record_ops`, `move_across_pages` and
`note_reload` take the writer's `client` as a batch does, so a sync
engine's own cross-page move or reload is known as its own. Each sync
engine's clock registers one at import (`sync_clock.register`: the
mirror's and the Zotero link's, [mirror.md](mirror.md) "Rounds and
cadence"), for its dirty marks and its sync-on-change. A listener that
raises is logged and never breaks the write.

## The change feed (`gamma/routers/sync.py`)

`page_changes(page_id, seq, kind, at, actor)` in each workspace's `pages.db`
is the workspace-wide log the per-page op log lacks: one row per page that
exists or ever existed, `kind` `live` or `deleted`. Every write to a page
calls `blocks_store.touch_page(conn, page_id, actor, kind)` inside its own
transaction: the row takes the next seq of the workspace (`MAX(seq) + 1`),
and a `live` touch also stamps the root's `updated_at` and makes the writer
follow the page (`follow_page`, [comments.md](comments.md) "Following a
page"). The writers that
touch `live` are `apply_ops` (once per batch, a tree's batch touching the
tree), `record_ops` (a cross-page
move's source), `log_reload` (a subtree replace, an import into an existing
page, a cross-page move's target, every page a backup restore wrote),
`create_page` (a page made, or made again under an id the log has as
deleted), `restore_page` and the raw import paths (the Markdown and Zotero
imports' new pages, the Logseq import's new page once its notes are in).
`trash_page` and `delete_page` (of a page not in Recently deleted already)
touch `deleted`. A page's sub-pages go with it, and the feed lists them
after it, in order, parents before the pages inside them, so a copy
reading it in seq order meets the page before what is inside it:
`trash_page` touches the page `deleted` and then each of its descendants,
`restore_page` touches the page `live` and then each page that went with
it, and `delete_page` of a page still in the library (a share host's
delete) touches its live descendants `deleted` after it; the pages that
went to the trash with a page keep the `deleted` row their trashing
wrote ([home_library.md](home_library.md) "Recently deleted"). Each
holds the workspace's write lock (`write_lock`, or the
transaction's first write takes it), so seqs are handed out in commit order
and never twice. `tests/test_page_changes.py` names the writers, and every
pages.db the suite writes is checked after each test (`page_changes_drift`:
a page of the library has a `live` row no older than its stamp, a page in
Recently deleted a `deleted` one, a tree with blocks a `live` one no older
than its newest block). The trees are listed like pages (their ids are
`folders` and `labels`); they are never deleted.

`GET /api/sync/changes?since=&limit=` lists the rows with `seq > since` in
seq order, at most `limit`: a live page with its latest op `seq` (`pages`),
a deleted one as a tombstone (`deleted`, its `at` and `actor`), `cursor`
the highest seq listed (or `since`), `more` while rows remain. It exists
for anything that keeps a copy of a workspace in step (a mirror,
[mirror.md](mirror.md); a Zotero link reads it in-process,
[zotero_sync.md](zotero_sync.md#the-round)) so it can
find out *which* pages to look at without walking the library; what
actually changed on a page is still its op log (`seq`,
`GET /pages/{id}/ops?since=`), and a page whose log no longer reaches back
is refetched whole.

The feed is exact. A change is listed once to any cursor below it: a page
has one row, so a page written again moves to its new seq and is listed
there again. Nothing slips behind a cursor: a reader never
sees a seq before every seq below it has committed. A consumer walks the
feed to the end and keeps the cursor; a page listed twice in one walk
(written again meanwhile) is what its last entry says. The cursor is a
decimal string the consumer stores as it is (`""` = from the start). One
the log cannot have given out (not a count, or above its newest seq: a
workspace put back whole from an older snapshot) reads as from the start,
which costs a consumer a re-walk and nothing else, since it compares each
page's op `seq` with its own.

Deleting a page (`ops.delete_page`) drops its log rows and leaves its
`deleted` row; creating the id again turns it `live`. A page moved to
Recently deleted (`ops.trash_page`) keeps its op log, but its row turns
`deleted`, so to a copy it is deleted. Restoring it turns the row `live`,
so the page is listed again as if created. A backup restore never replaces
the live change log, so a copy's cursor in it stays good: a replace touches
every page it wrote and turns `deleted` every page that is no page of the
library afterwards, a merge touches the pages it brings back
([workspaces.md](workspaces.md) "Export and backups"). The page's room
hears both: `trashed` when it goes (an open tab keeps what its typist has
not sent yet and says the page was deleted, instead of reloading into a
404) and `reload` when it comes back — from the trash (`ops.restore_page`)
or with a merge restore that takes it out of the trash (`ws_backup._merge`)
— so the tab refetches and sends what it kept.

## Rooms and the socket (`gamma/collab.py`, `routers/collab.py`)

One in-memory room per `(workspace, page_id)` — Gamma is one uvicorn process
everywhere (Docker, the desktop sidecar), so nothing is shared across
workers. `publish` schedules sends on the loop the sockets live on and is
safe from threadpool code. `POST /pages/{id}/ops` is a sync def, like the
other block writers and the sync AI chat endpoint that runs the tools: a
batch may wait on the workspace's write lock, which must never happen on the
loop. Batches committed one after the other by several worker threads are
published in seq order as a rule, because `after_commit` fans out before the
data.db cleanup; the client's ordered inbox takes the exception. A handler
being torn down announces its leave through `publish` too, never by awaiting
inside a possibly cancelled scope.

`WS /api/ws/page/{page_id}[?ws=id&share=token&client=id]`. The HTTP
middleware does not run for websockets, so the handler resolves the session
cookie itself (`auth.session_lookup`), the workspace (`?ws=`, else the
account's default — `auth.workspace_access`) and the share token. Whether
they admit the viewer, and with edit rights, is
`collab.peer_access(ws, page, account, is_guest, token)`, the HTTP rules
(`auth.share_access` for a token): a member joins with their workspace role
(viewers presence-only), a share token admits its audience (view or edit —
an anyone-with-the-link edit share admits a visitor without an account, who
joins under the display name in `?name=`, [api.md](api.md) "Link
visitors"). The rooms of the `folders` and `labels` trees admit members
only. Anything else is refused before accept: the handler closes it with
4403, which uvicorn answers as an HTTP 403 to the handshake, and a browser
reports that as a close with 1006, like a dropped connection. So a refused
tab tries again on its backoff; one that polls stops at its read's 401 or
403 ("The client" below, "without a socket"). The handshake
runs these reads (`_socket_access`) and the read of the log position in
worker threads; the room itself only ever changes on the loop. Once the peer
is in the room and has its hello (still the first message a socket gets),
`peer_access` runs once more: a revoke that landed between the first check
and the join found no peer for `revalidate` to close, so this check closes
it (4403), announcing its `leave`. A
client gone at any point of the handshake (navigated away as the socket
opened) is an ordinary close, never an ASGI error.

The socket's path asked as plain HTTP (`GET /api/ws/page/{id}`, a sync
def in `routers/collab.py`) answers 426 with `Upgrade: websocket`; without
the route the SPA's catch-all answered it 200 with `index.html`. A request
carrying `Sec-WebSocket-Key` is a browser's socket whose upgrade a proxy
dropped. It logs one warning an hour at most, so Settings → Server shows
it: "[collab] a page socket reached the server as plain HTTP: the proxy in
front drops WebSocket upgrades; …", naming the fix (`README.md`, the
reverse-proxy paragraph). The route reads nothing and checks no access,
since its answer reveals nothing. Each attempt also leaves an `[http] GET
/api/ws/page/… status=426` line.

An authenticated peer also keeps the session that admitted it, never exposed
in presence. `collab.live_sessions` rechecks that session before the hello,
each incoming presence message, and every outgoing room or account message.
The reads run in a worker thread, once per distinct session in a broadcast.
Logout, password reset, session expiry, and deletion by a separate process
therefore stop an already-open socket from receiving subsequent edits or
relaying cursors and live ink. The next message closes it with 4403; an idle
socket need not close until then. Anonymous share visitors have no session
binding and retain the share's normal access checks. Regression coverage:
`backend/tests/test_collab_session_revocation.py`.

`collab.revalidate(ws)` runs `peer_access` again for every peer of the
workspace's rooms whenever access there changes: a share updated or stopped
(`routers/shares.py`, a folder share dropped with its folder), a
member re-roled or removed, the workspace's access changed
(`routers/workspaces.py`), the workspace deleted (`workspaces.delete`, once
its rows went, whether a request or the `workspace-delete` job deleted
it), an account deleted
(`collab.revalidate_account` from `workspaces.delete_account`: every
workspace with a room it is in, and the workspaces that went with it — a
share peer whose account is gone counts as a stranger), and a batch that
changes what a share reaches — a page root's `folders` or `parent_page`
set, a folder moved or deleted on the `folders` tree
(`collab.revalidate_shares` from `ops.after_commit`, only when a peer of
the workspace came through a share link: a folder share reaches the pages
filed in its folder or below it with the pages inside them, a page share
its page and the pages inside it, and the batch itself still reaches the
visitor it moves away). A peer that lost access leaves the room
at once and its socket is closed with 4403; the client does not reconnect.
A peer whose edit right changed is announced again with a fresh `join`. Any
handler may call it: it runs on the sockets' loop, does the database checks
in a worker thread, then applies the answers to the peers still in the room.

A peer joins the room before the hello's `seq` is read, so a batch committed
while it was joining is either counted in the hello (the client catches up
on it) or fanned out to it, never neither. A batch fanned out while the seq
is being read reaches the socket before the hello; the client's ordered
inbox takes it whenever it arrives. The same tab joining again (its client
id: a reconnect before the server noticed the old socket drop, a
display-name reconnect) replaces its peer, and the old
socket is closed with 4409. `leave` removes only that very peer, and
unregisters a room only while it is the registered one. A leave is announced
only when something was removed, so an old socket's teardown can neither
knock the tab out of its room nor take the room from the others. A peer
whose send fails leaves at once and the room announces its `leave` then
(its handler's teardown finds nothing left to remove), so no ghost peer
stays with the others.
Messages:

- server → client: `hello {client, seq, peers, build}` on join (`build`
  as `/api/session` reports it: the client's handwriting fence compares it
  with the build the tab loaded under, [handwriting.md](handwriting.md)
  "Fences"); `join {peer}`
  / `leave {client}`; `cursor {client, block, anchor, head}`; `ops {seq, at,
  actor, client, ops, cursor?, changes?}` for every applied batch (the sender's own
  included, it filters by client id; `cursor` is the writer's caret in the
  text after the batch, when the POST carried one — the server also stores
  it as the writer's presence; `changes`, the suggestions the batch made,
  updated, dropped or closed, only to a peer that sees suggestions,
  `Peer.reviews`: no token, `can_edit` and an account); `reload {seq}` (refetch the tree — a
  change ops cannot express, a restore, the page back from Recently
  deleted); `trashed` (the page went to Recently deleted: keep the unsent
  edits, show it, wait for a `reload`); `ink-live {client, …}`, a peer's
  handwriting stroke in progress, relayed as it came (below); `comments
  {block_id, thread_id}` (a comment on the page was written, resolved or
  deleted: refetch the page's threads; sent to every peer but the writer's
  tab, through `publish`'s `exclude`, [comments.md](comments.md) "The API").
  A comment is no block: it has no op, no seq and no row in the op log, so a
  client that reconnects refetches the threads on its `hello` instead of
  catching up. `inbox` (no fields): something new is in the account's Inbox;
  sent to every page socket of the recipient's account, whatever room it is
  in (`collab.publish_account`, below), and the tab refetches its Inbox
  count. `ai_changes {ws, page_id}`: a suggestion on that page was made,
  dropped, closed, accepted, undone or redone. It goes to the tabs that may
  draw the page and to its author's (`collab.publish_page`, below), and the
  tab reads the page's suggestions again if it shows the page. `reading
  {ws, page_id, on}`: the account set a page to Reading or lifted it, sent
  to the account's sockets ([ai.md](ai.md#reading-a-page)). `review_mode`
  (no fields): the account's Editing or Reviewing was written, sent the
  same way; the tab reads the mode again. `vault` (no fields): a synced vault's round touched the page, so
  the desktop app's page refetches its standing with this computer, as it
  does on every `hello` after a reconnect (`onVault`)
  (`GET /api/folder-links/page/{id}`,
  [synced_vaults.md](synced_vaults.md#the-routes)). `ocr {doc_id, stamp}`:
  a stored PDF's recognized text changed, a recognition applied or a
  forget ended ([documents.md](documents.md#recognized-text)); sent to the
  tabs that may show the file (`collab.publish_file`, below), and the tab
  reads that file's recognition again over HTTP (`onOcr`), whichever page
  carries it. Its tasks store also lists at once and looks out for the
  end of the file's OCR jobs (`tasks.expectEnd`,
  [tasks.md](tasks.md#the-web-app-frontendsrctasks)), so the server's own
  run of an upload is reported on the page even when no listing saw it
  run. A tab also asks with no message on a `hello` after its
  socket dropped, and on its poll rounds while it has no socket to hear
  one. A client ignores a message type it does not know.
- client → server: `cursor {block, anchor, head}` (`anchor`/`head` = -1
  when no editor is open on that block) and `ink-live`. **Writes never
  travel over the socket**: they are `POST /api/pages/{id}/ops`, so auth
  and scoping live in one place. A dropped socket does not stop HTTP
  saves. A tab that closes sends its unsaved edits at once with
  keepalive, the first of the page's keepalive requests. One going to the
  background sends its next batch with keepalive, and the rest in order
  ("Keepalive" below).

**`ink-live`** is the stroke under someone's pen, shown to the others
before its file lands ([handwriting.md](handwriting.md) "Live
co-drawing"). It is presence, not a write: the server relays it to the
room's other peers and never stores, logs or replays it, so a later
joiner sees nothing until the committed drawing arrives. The client
sends, at most every 50 ms while a stroke is in progress:

```json
{"t": "ink-live", "page": 3, "id": "k7Qm2x",
 "style": {"tool": "pen", "brush": "brush", "size": 2, "color": "#1f1f1f", "opacity": 1, "pen": true, "dash": "dashed"},
 "n": 24, "samples": [[120.4, 305.12, 0.62, 410, 71, 203]], "done": true}
```

- `page`: the surface, the PDF page number or a sheet's block id.
- `id`: the stroke id the committed stroke will carry.
- `style`: the preset's look as the stroke will be encoded. `brush` and
  `dash` come only when set, and a calligraphy pen's `nib` (its angle,
  0..179).
- `n`: the index of this chunk's first sample in the stroke.
- `samples`: the samples since the last chunk as `[x, y, p, t, a, z]`:
  page points to two decimals, pressure 0..1 or null, ms since the
  stroke's first sample, and altitude and azimuth in integer degrees or
  null.
- `done: true` marks the last chunk (the lift; its `samples` may be
  empty).
- `drop: true` takes the stroke away (no `samples`). It is sent for a
  stroke cancelled before it was committed, or committed and then
  undone, erased or cut before a saved file held it: no file will ever
  replace it.

A receiver ignores any other key, such as the `g` and `k` an older build
sends.

The server (`routers/collab.py`, `collab.ink_live`) relays the message to
the room's other peers with `client` set to the sender's. It relays only
when the sender `can_edit`, `id` is a string, `samples` holds at most 64
entries and the relayed message is at most 16 KB. Anything else is
dropped silently, and nothing goes into the op log
(`backend/tests/test_collab.py`). Peers draw it on a canvas of its own
through the client's own brush table and bake its width as the samples
come. The committed stroke of the same `id` replaces it when a loaded
file holds it. A wet stroke whose file never lands goes 60 s after its
last chunk, and a peer leaving the page (a `leave`, or this socket
closing) takes all of theirs.

**One account's sockets.** `collab.publish_account(user_id, message)`
sends to every page socket whose peer is that account (`peer.account`, a
guest's too, a share link's too), in any room of any workspace. It reads
the `(room, peer)` pairs at once, as `revalidate_account` does, then
schedules one coroutine on the socket loop that sends to them and drops a
peer whose send fails, as `Room.broadcast` does. It is safe from any
thread and a no-op when the account has no socket open. The Inbox uses it
for its content-free nudge, `{t: "inbox"}` ([comments.md](comments.md)
"Live delivery"); the tab then asks `/api/inbox` itself, so a socket
admitted to one page learns nothing about another. A page set to Reading
or lifted sends `{t: "reading", ws, page_id, on}` the same way
(`page_reading.set_reading`), and a write of the account's review mode
`{t: "review_mode"}` (`routers/prefs.write_pref`). The session hands them on
(`onReading(msg)`, `onReviewMode()`; a rejoin's hello calls `onReviewMode`
too), and the hook fires the window events `gamma:reading {ws, pageId, on}`
and `gamma:review-mode` ([ai.md](ai.md#reading-a-page)).

**One page's tabs.** `collab.publish_page(ws, page_ids, message,
accounts=())` sends to everyone in the rooms of `page_ids`, share visitors
included, and to the members' peers (no share token) in the workspace's
other rooms, since a member's tab may show a page in a split pane or a
dock while its one socket is its focused page's. It also sends to every
socket of `accounts` in any room, as `publish_account` reaches it. Each
peer hears it once. A share visitor of another page hears nothing. It
sends as `publish_account` does, and is a no-op without targets.

- The journal's nudge (`agent_changes.nudge`) sends `{t: "ai_changes", ws,
  page_id}` to the page and its author's account when a suggestion on it is
  made, dropped, closed or decided ([ai.md](ai.md#reviewing-changes)). The
  session hands the hook the page id alone (`onAiChanges(pageId)`), and the
  hook fires the window event `gamma:ai-changes` with `{pageId}`. A tab that
  shows that page (its header's review switch, its PDF, a view of it:
  `noteReview.watch`) then reads its suggestions again from
  `/api/ai/changes`.
- Every hello, the first one and each after a reconnect, fires the same
  event for the socket's own page, since a nudge sent while the socket was
  down is never sent again. A tab with no page open (the home library,
  Settings) has no socket and polls instead.
- `collab.publish_file(ws, page_ids, message)` is its stored files' caller:
  the rooms of the pages showing a file (the owner and its copies,
  `blocks_store.pages_showing`). The recognized text uses it for `{t:
  "ocr"}` (`ocr_run.announce`, which reads nothing when no room of the
  workspace is open).

A peer is `{client, user, name, can_edit, block, anchor, head}` —
`user` the account's username, which the handshake reads with the session;
the room keeps the account's id beside it (never sent) for `revalidate`.
The server hands out no colour: a person's colour is one of the eight
`--peer-N`, from their name (`collaboration/personColor.js`), so they look
the same in the page's presence, chips and carets as beside their comments,
mentions and Inbox items. Two people on a page may share a colour. The
notes PDF's comment cards pick the same one (`pdf_cards.person_color`,
both held to `tests/shared/personcolor.json`).
A share-link visitor without an account has `user: ""` and `name` = their
display name (`?name=`, else `Anonymous`); their op batches carry
`actor: "link:<name>"`. The server cleans the name (`auth.link_name`:
control characters out, whitespace collapsed, at most 40 code points), and
the share view shows it cleaned alike (`cleanLinkName`, both held to
`tests/shared/linkname.json`). A rename in the share view reconnects the socket
(`usePageCollab`'s `reconnect`) so presence picks up the new name.

## The client (`src/collaboration/collabSession.js`, `src/collaboration/usePageCollab.js`, `src/shared/model/blockOps.js`)

`createCollabSession` (`collaboration/collabSession.js`) is the session as a plain state
machine over injected dependencies — the JSON call, the socket factory, the
keepalive POST, timers, and callbacks for peers/me — so the node tests drive
it with fakes. `usePageCollab` (`collaboration/usePageCollab.js`, one per open page in App.jsx)
only wires it to the browser: `utils.apiJson`, `new WebSocket(...)` on the
share- or workspace-qualified URL, `hide()` on `pagehide` and
`hide(false)` on going hidden (a phone may kill a hidden tab without a
pagehide) with its claim on the page's keepalive room ("Keepalive" below),
a `beforeunload`
prompt while `hasPending()`, an
immediate retry on the browser's `online` (`retryNow({socket: true})`) and
on the window regaining focus (`retryNow()`), the tab's visibility for the
poll (`hidden`), and `peers` / `me` as React state. The session owns:

- **the base tree**: what the server is known to hold from this tab's point of
  view. The block tree's transition effect calls
  `commit(tree)`: a load (a fetched tree, marked by App's `loaded()`) makes
  the tree the new base; any other transition is diffed against the base
  (`diffTrees`) and the ops queued. The mark sits on the tree value itself
  (a `WeakMap` of tree → `"load"` / `"remote"` / `"fold"`), read once by
  the transition that commits it. `"fold"` (`foldBlocks`, a text box's
  measured size, an abandoned Comment highlight's removal, a Paste as
  choice) is diffed and
  sent like any edit but joins the undo
  entry before it. It is never a flag set beside `setBlocks`: such a
  flag outlived a load React skipped (nothing changed) or was set by an
  effect running before the autosave one, and the edit committed with it
  was taken for a load and never sent. A view change (unfolding to reveal a
  block) is not a load either: it diffs to nothing. One exception:
  an empty page opens with a client-minted placeholder block
  (`seedBlockIdRef` in App.jsx) that the server has never seen, so the load
  commit leaves it out of the base — the first edit to it diffs as an
  `insert`, never as a `set` the server would 404. Positions live in
  one `Map id → key` shared with `blockOps`, so tree objects and history
  snapshots stay untouched.
- **fetched trees keep unsaved edits**: every tree App fetches for a page
  (opening it, a `reload` message, a 410, a conflict, a refetch after an
  import) goes through `overlay(pageId, tree)` first, which lays this tab's
  unsaved edits of that page over it (the batch out, then the queue; ops
  apply idempotently). The base the load makes then already holds them while
  they are still queued, which is what the base means: what the server will
  hold once the queue has landed. Nothing is taken from the screen's tree:
  a screen copy of unsent text would become the base and never be sent. The
  open editor and the folding live beside the tree (App's `view`), so a
  refetch leaves them alone. A page left
  with edits unsaved keeps its session. Back on it, `commit` resumes that
  session (its queue and retries go on, its acks land on the new visit's
  tree) instead of starting one beside it.
- **a block joined to another**: Backspace at a block's start, the redo of
  one and the undo of a split read in a transition as a block removed while
  another took its text, less a list or heading marker, at its end.
  `blockOps.withMerges` folds that diff, the moves of the block's children
  included, into one `merge`, read off the transition like everything else
  here. A `set` and a `delete` would lose text in two ways: the `set`
  refused (the block above is gone) and the `delete` sent alone, or both
  accepted and one person's `delete` taking the block the other's join had
  just filled. Block deletes do not reach Recently deleted, so neither has
  a way back. Two merges compose: `one`, `two`, `three` end as
  `onetwothree` when the lower one lands first, and as `onetwo`, `three`
  when the upper one does, the refused merge keeping its block. A target
  that only the merge needs is not rescued: whoever took it meant it to go.
  One with this tab's text on it or under it (a `set` of its text before or
  after the merge, a new note under it, in the batch or the queue) is, and
  the merge goes on behind the rescue. The base already holds the join, so
  `rescue` sends the target as it was before the first of those ops wrote
  to it (`unjoined`: the first op's `base`, which is why a merge carries
  one), and they come to the same text without adding the block's twice.
  The same holds for a target inside a block being rescued. The block the
  other person removed comes back with its text, so where they had merged
  it elsewhere that text stands twice: a duplicate, never a loss. A merge
  counts as a text write of its target (`inflight`, the ack's landing of what the server
  stored), keeps later sets of the target behind it (`pushOp`), and
  `applyOps` lays one still unsent over a fetched tree as the server will.
  The ack of a merge that moved a block this tab doesn't hold refetches the
  page: a child someone else's merge had just given the block, or one they
  made there, is what it would otherwise never show.
  The limits: a text set landing after its block was merged away is refused
  like any set on a deleted block (rescued or told, "a refused batch" below),
  and so is typing in a target whose delete reached this tab first, since
  the base no longer has it to rescue;
  a plain `delete` of a block someone just joined text into takes that text;
  an empty block above, which a merge removes instead of joining, goes as a
  plain `delete`, and so does a block holding only a marker (`- `), whose
  join changes no text and so leaves no `set` to read the target from, and a
  join this tab holds back as too long to save;
  a mirror's round compares trees, so two offline copies do
  not get this; and undoing a merge that raced carries the other person's
  tail into the undo snapshot as well as into the restored block, a
  duplicate rather than a loss.
- **per-page save state**: each page keeps its own queue, positions, pending
  content counts and retries. Navigating while a save is in progress does not
  retarget its queued edits or let its response change the next page's state.
  `set` ops on one block coalesce (`pushOp`); typing flushes
  after 350 ms, a structural op after 80 ms, an editor closing at once
  (`saveNowRef`), `flush()` before navigation. A batch (`out`) is at most
  `MAX_OPS` ops of the queue, in order (a paste of 600 blocks is two), or
  the next batch `hide()` named, under that name. A batch keeps its id
  (`batch`) until the server answers it, on every retry and in `hide()`'s
  keepalive sends, so a retry of a batch that did land is answered,
  not applied again. The POST response is the ack: re-keyed positions are
  adopted from it, and an insert the server already had converges on the
  block as the server has it. A refused batch is handled by why:
  - a 404 naming a block the server doesn't have (`missing`) while the base
    holds it sends that block and its subtree again ahead of the batch:
    inserts (create-if-absent), and a move of the block to where this tab
    has it. Its insert may have been lost, or someone moved it under a
    block this very batch deletes — the move takes it out before the
    delete does, so the typing in it survives. A block missing again after
    its rescue is not rescued twice (the batch itself removes it): it is a
    conflict like below. `MAX_RESCUES` bounds the rescues between two saves
    that go through;
  - a `conflict` (the page changed under the batch) drops the op at `index`
    and, unless it was a cycle, every op of the batch and of the queue
    behind it on the vanished block: its own ops, inserts under it (and
    what goes under those) and moves and merges into it — at once, not one
    op per round trip. The rest goes out again at once as a new batch (text edits
    keep the base they were typed from, so the server merges them), and the
    page is refetched once, since the screen still shows the refused
    change. Dropped text or new notes are never dropped silently: a
    "rejected" notice says someone deleted or moved the note;
  - a 404 for the page itself (it went to Recently deleted — the room's
    `trashed` message usually says so first, and App's refetch answering
    404 with a trash entry calls `gone`): the page's edits are *parked*.
    Nothing is dropped or sent; the batch out keeps its id and typing still
    queues. App shows the page's notice with Restore (`onGone`); from
    another page the "save" pill says why edits wait. The next load of the
    page (the restore's `reload`, the Restore button's refetch) unparks
    them: the overlay has kept them on screen and they go out;
  - signed out (401), another account signed in in this browser (the
    X-Gamma-User 409), offline, a server error, 408 or 429: the batch waits,
    id and all, and is retried after 3 s, doubling up to a minute, never
    given up. The `online` event, the window regaining focus and a socket
    hello retry at once, as does a `flush()`; a failure there starts the
    retries over at 3 s rather than stretching them (a save lands seconds
    after the network is back, not a minute). It goes out once the person
    signs in again. Typing meanwhile queues behind it;
  - anything else (malformed, not allowed any more): that batch alone is
    dropped, what was queued after it still goes, and the page is refetched.
    A 423 `workspace_deleting` (the workspace is being deleted,
    [workspaces.md](workspaces.md) "Deleting a workspace") is dropped the
    same way, with the "rejected" notice saying why and nothing on the
    status line, which App's notice holds as it turns the tab read-only;
  - a 423 `page_reading` (the account set the page to Reading, from another
    tab say): the batch is dropped with no retry and the page refetched.
    The status line and the "rejected" notice say "This page is set to
    Reading, so that edit was not saved." The fetch wrapper
    (`shared/lib/utils.js`) fires `gamma:page-reading {pageId}` for any
    answer with the `X-Gamma-Page-Reading` header, 423 or 403, so the
    Reading store learns the lock;
  - a conflict `untrackable` (a Reviewing person's change too large to keep
    as a suggestion) drops the refused op alone, with the server's words
    (`conflictKinds.refusalWords`) in the "rejected" notice. A refused
    insert (a huge paste) drops every insert the batch and the queue make
    under the page's top-level block that holds it, with what depends on
    them, in one round (`pasteOf`). Blocks earlier batches committed stay.
  While edits wait, a notice says why in words ("Not saved yet — the server
  can't be reached. Retrying…", never the browser's "Failed to fetch"):
  `onSaveNotice(text, "pending")`, a "save" pill in App that goes when the
  edits are saved — never the in-progress status line, which nothing would
  clear. A dropped edit gets a "rejected" notice that stays 20 s, where the
  status line alone lasts a second. Text over `MAX_CONTENT` (the server's per-block limit) never
  enters the queue. The op goes without it and the base keeps the last text
  that can be saved, so the text is diffed and sent again once shortened.
  The editor stays open on it (`tooLong(id)`), the notice says why, and a
  refetch meanwhile keeps the long text on screen.
- **same-group merge**: an ink group's drawing is saved through
  `PUT /blocks/{id}` with `base_properties: {ink_url}`, the file the
  draft was edited from, and the server merges it into a drawing someone
  else saved meanwhile. The answer's `properties` names the merged file,
  and the draft takes it ([handwriting.md](handwriting.md) "Client").
  That `PUT` is logged with no client, so its echo reaches the writer's
  tab too, as a remote batch, and it can come after the answer. Until the
  tree has applied the answer's `seq`, the draft stays on screen: the
  session's `applied()` is `{pageId, seq}`, the open page and the seq of
  the newest batch its tree holds (-1 while a reload is on its way), which
  `usePageCollab` hands on as `applied` (handwriting.md "Client",
  inkStore).
- **same-box merge**: every change of a text box sends its whole
  `text_box`, since a keystroke stores the size the box measured at, and
  every change of a picture its whole `picture`. So the set carries
  `base_props: {text_box}` or `{picture}`, the value it was changed from
  (`diffTrees` reads it off the base; `pushOp` keeps the base of a key's
  first change in a run). The server merges it into the value it holds,
  and the echo names the result, so a move survives someone typing or
  cropping ([text_boxes.md](text_boxes.md) "Merge").
  - **The table.** `ops.PLACED_KEYS` on the server and `blockOps.PLACED`
    on the client map each of the two keys to its normalizer and its
    merge: `text_box.merge_text_box` / `mergeTextBox`, key by key, and
    `picture.merge_picture` / `mergePicture`. Every step below reads the
    table, so a picture merges wherever a box does, and one batch may
    merge both.
  - **A picture's frame** merges as its size and its centre, not as `x`
    and `y` key by key: a resize or a turn about the centre rewrites `x`
    and `y`. `w` and `h` merge key by key, and the other keys as a box's
    do. When the stored frame is the base's, the writer's frame is taken
    whole. Else a centre the writer did not move (a resize, a turn, a flip)
    stays the stored one, and two moves with no crop on either side give
    the writer's. In any other case the writer's shift of the centre goes
    onto the stored centre, so a crop keeps the part kept in place on a
    picture moved meanwhile. A shift of at most 0.0075 pt along each axis
    counts as none: it is the rounding of a resize about the centre.
    `tests/shared/picturemerge.json` pins both sides
    ([pictures.md](pictures.md#model) "Merge").
  - A remote set of a box or a picture with changes of ours still on
    their way lands merged with them, as the server will merge them
    (`ahead`). Theirs alone would take our change off the screen until the
    ack, and a keystroke folded into the queued set would then send the
    box without it.
  - On their way means queued, or in the batch out until its own fan-out
    comes by (`landed`). An own message marks the batch out as landed only
    when its seq is newer than `s.acked`, the seq of our newest answered
    batch. An older batch read late, after a refetch or from the log on
    return, is not the one out.
  - Our batch, in its place in the order, lands the boxes and pictures as
    the server stored them where this tab holds something else and nothing
    newer of ours is on its way (`storedPlaced`). The main case is a
    refetch, whose overlay lays our batch over the value whole.
- **same-block merge**: a content `set` carries `base`, the text the change
  was made from (`diffTrees` reads it off the base tree; `pushOp` keeps the
  first base of a run of keystrokes). When the server finds the block
  changed since, it merges the two changes in base coordinates
  (`textmerge.merge`: each side's edit `base → text` as replaced spans from
  diff-match-patch's diff, both applied to `base`): edits to different
  spans both survive, and so do insertions at the same or neighbouring
  offsets, the one stored first coming first — two people typing at one
  caret keep both people's keystrokes (text typed in front of a word the
  other replaced stays in front of the replacement). An insertion or a
  deletion beside text it repeats has more than one reading: `cool `
  typed in front of `cat` is also `ool c` typed after its `c`. Each side's
  is read at a word boundary where it can be, and one that still cuts into
  the other side's change at the nearest offset where it cuts into none of
  it, so a word typed beside a word the other deleted stays whole (read
  the other way, `the cat sat` with `cool ` typed and `cat ` deleted made
  `the ool csat`). Only a span of ours that replaces
  characters the stored change also replaced is dropped; the stored text
  stands for it. A set whose text is its base (a word typed and deleted
  again within one save) changes nothing: the text stored since stands,
  never the older text the edit started from, and the writer's caret is
  moved into it as after any merge. Typing merges by characters. A revert of the agent's edit
  merges by words and phrases (`semantic=True`, [ai_tools.md](ai_tools.md)
  "Reverting a note change"), so two rewrites of one sentence clash as
  wholes instead of interleaving. The echoed op carries the merged text and the
  batch's `cursor` is remapped into it. On the ack, a set whose stored
  text differs from what we sent lands on screen like a remote op — but
  only when no newer set of ours for that block is queued or in flight:
  that newer set's base is the text we sent, so the server patches those
  keystrokes onto its merge and the later ack brings the whole result;
  touching the base early would make the next diff repeat the change.
  The editor re-reports our caret after any external change of its text
  (a merge, a remote edit before the caret), so the others see it where it
  moved to. Writers without a `base` (imports, a bare `PUT /blocks/{id}`)
  replace the text. `PUT /blocks/{id}` takes a `base` too. An `![[embed]]`
  card editing a block of another page sends the text of its copy, so an
  edit made on the source's own page meanwhile survives; the answer's
  `content` is what the card shows next (a refused write says so and
  fetches the source again). Opening a page fetches the copies its
  cards and `[[ref]]` chips show again (`refreshRefs` in App.jsx), so a
  card never shows what its source said on an earlier visit. The AI agent's
  `edit_block` replace sends the text it read in that turn (`read_block`,
  `read_page`, the chat's context — [ai_tools.md](ai_tools.md)), so a person
  typing in that block while the model writes keeps their keystrokes.
  - The server merges before the batch takes the workspace's write lock
    (`ops._premerge`, against the text stored then). Under the lock the
    batch reuses each merge whose block still holds that text and merges
    any other again, so it stores the same either way. A batch with
    nothing to merge pays one read of its sets' rows by id. Measured in
    2026-10 (`apply_ops` in process, one page): a typing flush's merge is
    0.05–0.1 ms of a 1–8 ms hold, but a block edited in 40 places (the
    agent's edit, an offline copy's round) takes 33–39 ms to merge at 4
    or 16 KB, over 90 % of the hold. With the merge before the lock,
    those holds are 1.5–3.3 ms. The diff still holds the GIL, so the
    process's other requests slow while it runs. What it saves is the wait
    on the lock: SQLite's busy handler polls with growing sleeps, and a
    typist writing beside a stream of such merges got 10 batches through
    in 10 s with the merge under the lock, against 200 outside it.
  - The ink merge stays under the lock, since it stores the merged file
    there ([handwriting.md](handwriting.md) "Two writers, one group"). On
    the Windows test machine almost all of its 20–30 ms is file work:
    reading the three files, the quota check's walk of the uploads
    directory, and the fsync'd write. The stroke merge itself is 0.3 ms.
    A text box's merge is 0.02 ms.
- **reconciliation**: `inflight` counts queued-or-sent content sets per
  block (text folded into a queued property-only set counts too — `pushOp`
  returns the op it folded into). The content of a remote `set` for a block with one in flight is *deferred* and, on
  the ack, applied only if its seq is higher than the ack's (theirs is the
  newer server value), else dropped (ours is). Its property patch still
  applies immediately, so successive updates to different keys are preserved.
  Structure and properties the other way round: a remote batch applied here
  after an edit of ours was ordered *before* it on the server whenever our
  batch comes back with a higher seq. When our batch comes by in the
  ordered inbox (its ack, or its own fan-out while it is still out) and
  remote batches were applied since its edits were queued (`remote` against
  the batch's `mark`), `reassert` replays its structure in its order — moves,
  deletes, and inserts of blocks this tab no longer has (a rescue re-created
  a note someone deleted: it comes back with the text typed here) — and its
  property patches, skipping any block a newer queued edit of ours touches.
  So a block both people moved ends where this tab put it, and a rescued
  note reappears here. These ops land without an undo-history rebase
  (`onRemoteOps`' `own`). A remote move this tab
  can't place — its block or its target is gone here — means an unsent
  delete of ours took them along here but not (yet) on the server, where
  that move came first: a note moved out of the block we deleted survives
  there, one moved into it goes with it. The page is refetched, our unsent
  edits laid over it.
  Other operations apply at
  once — to the base, to the on-screen tree through `onRemoteOps` (a
  `"remote"` transition: no history entry; it is diffed like an edit, and
  since the base already has the ops only an edit of ours rendered in the
  same pass goes out), and to every
  undo snapshot (`blockHistory.rebase`), so undoing your own edit never
  reverts someone else's. App commits a remote transition at once
  (`flushSync`), so its diff runs before the next batch advances the base.
  Rendered later, the tree of a first batch would be diffed against a base
  that already held the second, and an idle tab would send the second
  batch's notes back as deletes and re-inserts (a paste arriving as two
  batches).
  Ops landing on a fetched tree not committed yet keep it a load. A remote
  move that shifts the row of the open editor (it, an ancestor, or a
  reorder among their siblings — `displacedRow`) remounts or detaches that
  editor; App takes its blur for what it is and puts the focus and caret
  back, so the typing goes on.
  In the undo history a remote content set is carried over onto each
  snapshot's own text as the change `before → after` (`rebaseText`, one
  replaced span each side), so undoing our typing in a block someone else
  typed in takes out only ours; where the two spans overlap the snapshot
  keeps its text and marks the block `contested`. A remote `text_box` or
  `picture` is carried over by its merge the same way
  (`PLACED[key].merge(snapshot's value, theirs, before's)`), so their
  measured size, restyle or crop never blocks undoing our move, nor comes
  undone with it. Every block a remote batch
  changes is stamped (`touched`), and a step (`undoStep` → `planRestore`)
  never deletes a block, with what it holds, that someone else edited,
  moved or made after the step was recorded, nor reverts contested text:
  those parts are left as they are and the rest applies. A snapshot lacking the target parent of a remote
  move or insert (it predates that block) keeps the block where it was:
  `applyOps` never lets a block vanish with an op it can't place. A load (a
  fetched tree) empties the undo stack, since its snapshots predate what the
  fetch brought in and restoring one would delete a note just moved in.
- **ordered catch-up**: `seq` means the last contiguous batch processed,
  initially seeded from the tree fetch. HTTP acknowledgements and socket
  batches enter the same ordered inbox. If batch 12 arrives before 11, the
  client fetches `…/ops?since=10` before advancing. A hello with a higher
  sequence triggers the same recovery. Only one catch-up request runs at a
  time; old-page responses are ignored. A 410 or a `reload` message
  refetches the subtree through `overlay` (the unsaved edits survive the
  swap; the view beside the tree is untouched). App's refetch
  (`loadBlocksForBlock`) carries a token and the page id: an answer
  overtaken by a newer refetch or arriving for a page no longer open is
  dropped. A fetched tree whose `seq` is below the batches this tab has
  applied (one came over the socket while the read was on its way) lacks
  them, and nothing would bring them back: the session asks for the page
  again, holding the batches after it as for any reload, and a read sent
  then answers at that `seq` at least. Kept, it left a collaborator's
  screen on the text before the last batch until the next change (the
  collab merge race's typed case, seen at CI's pace). A failed refetch
  keeps the tree on screen (never an empty page),
  shows "Couldn't refresh the page" and tries again (2 s, doubling up to
  30 s). It also tells the session (`reloadFailed`), which stops holding the
  socket's batches back for it.
- **suggestions with the batches**: the ordered inbox hands a batch's
  `changes` on (`onChanges(pageId, changes)`, App's `noteReview.merge`)
  once per batch, in seq order, before its ops land, so one render sees the
  tree and its rows ([ai.md](ai.md#reviewing-changes)).
  - It does so for the ack and for every `ops` message, this tab's own
    included. A pending copy replaced by a log copy keeps the first copy's
    `changes`, since log copies carry none. Batches a load skips hand theirs
    on before they are discarded, and the ack of a page left meanwhile
    hands its on directly.
  - `handed` holds the seqs of this tab's batches whose rows a copy (its
    fan-out) already handed on. An ack behind the session's seq (a log copy
    or a load read past the batch) that carries `changes` no copy handed on
    re-reads the page's suggestions (`onAiChanges`) instead of merging,
    since a later batch may have folded its rows already.
  - `textPending` (`{has(id), subscribe(fn)}` over the page's `inflight`,
    also on the hook) says whose own text is on its way, so the notes draw
    no "edited since" flash while it is.
  - The poll fires `onAiChanges(pageId)` on a run's first answer, on every
    `POLL_COMMENTS_EVERY` answer, and on any answer whose batches include
    another client's.
  - `hasPending(pageId)` counts that page's session alone (none: any
    page's). Entering Reading uses it ([ai.md](ai.md#reading-a-page)).
- **presence**: `peers` state from `hello`/`join`/`leave`/`cursor` and the
  `cursor` on an `ops` batch; every update bumps the peer's `rev`, which is
  how the editor tells a fresh caret report from one it should keep mapping.
  `sendCursor` throttled to 80 ms, fed by the editor's selection (`onCaret`),
  editor open/close and the focused row — but while a batch is queued or in
  flight the standalone message waits and the caret rides on the batch
  instead. Carets are offsets in the sender's text; sent on their own they
  reach the others up to a typing debounce before the text does, and an
  offset past the typed characters lands a few characters off in the older
  copy — and stays off once the batch maps it further along. Carried with
  the batch, the receiver syncs the text and places the caret in one render.
  After the ack a held-back caret move goes out standalone; a `hello`
  (reconnect) resends the current caret, since the server starts a joiner
  with none. A socket the server closed with 4403 (access revoked) is not
  reopened. The socket reconnects at 1 s, doubling up to 15 s, and the
  backoff starts over at a hello, not when the socket opens: a proxy that
  lets the upgrade through and passes nothing would otherwise be asked
  every second. `sendInkLive(msg)` writes an `ink-live` chunk on the open
  socket and drops it when the socket is down (never queued or retried:
  the committed stroke follows by HTTP). An incoming `ink-live` reaches
  App through the session's `onInkLive(msg)` ([handwriting.md](handwriting.md)
  "Live co-drawing"), which hands it to the wet strokes' store
  (`ink/inkLive.js`). `ink/useInkLive.js` keeps only the wet strokes of
  the clients in `peers`, so a `leave` (or the socket closing, which
  empties `peers`) takes a peer's wet strokes with their cursor.
- **without a socket** (`fallback`, which `usePageCollab` turns on): a
  proxy that drops WebSocket upgrades, or a TLS-inspecting one, leaves a
  page without its socket, and a reader would never see a change.
  - **When.** An attempt fails when it ends without a hello: the socket
    closes, or no hello comes within `SOCKET_HELLO_MS` (10 s) and the
    session closes it. After `POLL_AFTER_FAILS` (2) failures in a row the session
    polls `GET /pages/{id}/ops?since=<seq>` every `POLL_MS` (2 s). A
    server restart or an offline spell starts it too: the poll then fails
    like the socket, and the socket's own backoff usually comes back
    first.
  - **How.** A read runs in the catch-up's slot (`s.catchingUp`, never two
    at once) and its answer goes through the ordered inbox (`takeLog`, as
    a catch-up's). A tick skips a hidden tab, a page not loaded yet, a
    reload on its way and a catch-up on its way. `pollRun`, bumped
    whenever a run stops, lets a late answer be dropped.
  - **What arrives.** Other people's edits, renames, reloads, cross-page
    moves and the agent's edits, within about 2 s; a handwriting stroke
    once it is saved. Every answer's `build` goes to `onBuild` for the
    fence. `me.connected` is true while reads answer, with `me.via`
    `"poll"` (a hello sets `"socket"`). App takes an agent's edit as
    arriving by ops only over the socket. Over the poll it would land with
    the next read, after App looked for the block to scroll to, so App
    refetches the page as it does without either.
  - **What does not.** No presence either way: the tab sees no one and
    the others don't see it. No carets, no `ink-live`. Comments have no
    log: a run's first answer refetches the threads (`onComments(null)`,
    as a hello does) and so does every `POLL_COMMENTS_EVERY` (15th)
    answer after it, about every 30 s. The Inbox relies on its own 30 s
    poll ([comments.md](comments.md) "Live delivery").
  - **Answers that are not batches.** A 410, or a `reload` in the log,
    refetches the page, and nothing is read until its load commits (the
    next read asks since the load's seq) or `reloadFailed`. A 404 (the page
    went to Recently deleted, or is gone) refetches once per streak and
    backs off; App's refetch learns where it went and parks the edits
    (`gone`). A 200 while the page is parked means it is back: it is
    refetched. A 401 or 403 is a refusal: the poll and the socket stop
    (`disconnect`), and a 403 says "You no longer have access to this
    page." Anything else backs off from `RETRY_MS` (3 s), doubling up to
    `MAX_RETRY_MS` (a minute), turns `me.connected` false and puts the
    socket back on its own backoff.
  - **Back to the socket.** While reads answer, the socket is tried once a
    minute (`SOCKET_PROBE_MS`), and at once on the browser's `online`
    (`retryNow({socket: true})`). The window regaining focus reads at
    once (`retryNow()`). A hello ends the polling. Its catch-up follows a
    read still on its way (`catchUpTo`), so the switch misses nothing.
  - **Across pages.** `polling` lasts until a hello. A page opened while
    polling is read from its first tick, beside its socket's attempt.
  - **What the server sees.** One read every 2 s per visible tab. An
    empty one took 1.0 ms (median, p95 1.6 ms) in process through the
    whole middleware in 2026-11, against 0.8 ms for `/api/health`. A
    published page read by many visitors behind one blocking proxy costs
    one read per 2 s each, uncapped. The console's access log leaves out the
    answered ones (`logbuf._QuietPolls`, as for `GET /api/jobs`). A proxy
    that drops the upgrade shows as the hourly `[collab]` warning and the
    426 lines ("Rooms and the socket" above).

`diffTrees(base, next, pageId, pos)` emits inserts (unknown ids), moves (a
known id under another parent, or out of order — the longest increasing run
of existing keys stays, the rest are re-keyed), sets (content / property
patches), and deletes of the top-most removed subtrees last (a block that
escaped a deleted parent is moved out first). `withMerges` then folds a
join into a `merge`, for the session only: the undo history plans its
restores on the plain diff. `applyOps` is idempotent and
keeps siblings sorted by key. The tree is the document only: the block
whose editor is open and the viewer's own folding live beside it in App's
`view` (`{editingId, folds}`, `shared/model/blockModel.js` — `withEditing`,
`toggleFold`, `revealBlock`), so opening an editor or unfolding to reveal a
block changes no tree and produces no op, and the tree's every transition
is a document change. Folding a block writes its stored `collapsed`
property too (the default every viewer opens the page with) and the
viewer's own fold; a block the viewer never touched follows the stored
value, a remote change included.

`flattenBlocks` includes every block, even descendants hidden by a fold;
use it for lookups. `visibleBlocks(blocks, view)` skips folded descendants
for the outliner, using `isFolded` to resolve the viewer's override or stored
default. `closeEditing(view, id)` only closes that editor, so a late blur
cannot close another block's newly opened editor.

The page has one undo stack (`editor/blockHistory.js`), derived from committed
tree transitions; call sites do not opt individual edits into history.
CodeMirror has no separate `history()`. Loads, remote transitions, undo/redo
applications, and folding changes do not create entries. Rapid content edits
of one block coalesce. An editor change records the pre-change selection:
undo while editing restores it, while undo outside an editor opens none.
The stack clears on page switches and fetched loads; cross-page moves are
not undoable. Remote changes are rebased as described above.

Ops on the page root (a rename, page properties) update the title / page
state in App instead of the tree.

### Keepalive

A closing tab's last requests go with `fetch` `keepalive`, which outlives
the page. Browsers carry at most 64 KiB of keepalive request bodies in
flight per page, `sendBeacon`'s included in Chromium and WebKit (the app
sends none), and refuse a keepalive fetch past that (a network error:
nothing is sent).
So every keepalive request of the page goes through one
ledger, `shared/lib/keepalive.js`. It counts each request's body bytes
from the moment it starts until its answer's body is in or it fails, and
gives a request the room of its priority:

- `critical`, no other copy: the unsaved page edits the session's `hide()`
  sends. The cap (`KEEPALIVE_CAP`) less what is in flight.
- `normal`, small and recoverable: the profile's `PATCH` (`app/prefs.js`),
  the reading position's `PUT` (App's `flushReadPos`), the discard of an
  unfinished upload in parts (`uploadParts.js`, no body), an Inbox mark
  (`inbox/useInbox.js`). That less what the critical senders claim.
- `low`, kept by a journal: handwriting (`ink/inkSaver.js` `flushInk`,
  [handwriting.md](handwriting.md) "Fences"). That less `NORMAL_RESERVE`
  (8 KiB), kept for the normal senders.

A sender with no other copy claims what it will send at a close
(`registerKeepaliveClaim(key, fn)`, `fn() → bytes`). A claim is read only
when a `normal` or `low` request asks for room, never on an edit, and at
most once a task. The ledger keeps each claim's bytes until a microtask
(a flush asks before every request it sends), and reads them afresh at
once after a claim is registered or dropped or a `critical` request goes.
`usePageCollab` claims `page-edits`. The session's
`pendingKeepaliveBodies()` is what `hide()` sends at a close, read
without sending it: per page with unsaved edits (not one in Recently
deleted), the batch out under its own id, then the queue in batches of
`MAX_OPS` under the ids they take. The claim is the bytes of those bodies
that go with keepalive from an empty page (`keepaliveShare`: a batch over
the cap goes plain and claims nothing). Once `pagehide` has sent them the
claim is 0, until the next task or until the page shows again.

**When they send.** A tab closed while it shows fires `pagehide` first and
`visibilitychange` (hidden) after it, in one task. So did every close
measured that ran the page's listeners, in headless Chromium, WebKit and
Firefox ([research/keepalive-abort.md](../research/keepalive-abort.md)).
Firefox can stop a `pagehide` listener before it sends. It stops the first
one of a tab that is the last page of its content process, and in some
closes the second. So each sender sends from both events, and marks its
data sent only once the request has gone. Whichever event runs, the data
leaves with keepalive, but for the edits' batches behind the next one
(below). What a stopped listener left unsent goes from the other:

- The edits: `usePageCollab` calls `hide()` on `pagehide`. Going hidden
  in the same task sends nothing more after a `hide()` that ran, and all
  again after one stopped part way. The server answers a batch id it has
  without applying it twice. With no `pagehide` before it, going hidden
  sends the next batch only (`hide(false)`, below).
- The profile and the reading position: each sends its armed push on both
  and drops the timer after the request. A second `PATCH` or `PUT` sets
  the same values.
- Handwriting: `pagehide` flushes every unsaved draft, each `PUT` beside
  its upload. Going hidden flushes what waits on the save timer, each `PUT`
  after its upload. The draft journal holds each drawing from its change
  on, so one the close does not land comes back on the next visit
  ([handwriting.md](handwriting.md) "Fences").
- The draft journal (`journalAll`) and the viewer's layout
  (`app/sessionState.js` `flushSession`) write on both.

A tab going to the background sends the same way, since a phone may freeze
or end a hidden tab without a `pagehide`, but for the edits' batches behind
the next one. A tab hidden before it closes sent then, and its `pagehide`
sends what is still unsaved. The claim keeps the edits' room whichever
listener runs first: their batches go with keepalive whenever the edits
alone fit the cap.

At a close, `hide()` first names the rest of the queue: batches of
`MAX_OPS` ops under the ids `pendingKeepaliveBodies()` gave them
(`sealed`). With no batch on its way, the next one goes through the
session's own send, with keepalive, so its answer is read if the page lives
on. A batch on its way goes again as a copy under its id (`keepalivePost`),
since a closing page may cut a plain request off. The named batches behind
it go as copies. Nothing is spent: the session sends each named batch later
under its name, and one whose copy landed first is answered, not applied
again. Edits made after `hide()` queue behind the named batches and never
fold into them (`pushOp`'s floor). Copies sent at once can reach the server
out of order. A copy naming a block an earlier batch inserts is then
refused (404), and goes again in order if the page lives. A copy that
applies before the batch it follows is never undone: its in-order send is
a replay. The server would then keep a word the tab took back.

So only a close sends copies behind a batch. Going hidden, `hide(false)`
sends the next batch alone with keepalive: the one out, again or as a copy
while it is on its way, else the next of the queue. The rest follows its
answer, in order. A close whose `pagehide` listener Firefox stopped before
its first statement sends just that batch. In the app Firefox stopped only
`journalAll`, the first of six `pagehide` listeners. The edits' listener is
the fifth
([research/keepalive-abort.md](../research/keepalive-abort.md#the-app-at-a-close)).

The claim holds what the edits needed when a lower priority asked. A
tab hidden with a drawing to save sends it with keepalive. Back on the
page, the edits can grow past the room that upload leaves them while it
is still on its way, and the tab can close before it is answered. Then
the edits' POST goes both ways at once: with keepalive, and as the plain
copy it would be otherwise. `keepaliveFetch` does this for a `critical`
request whose body fits beside the critical requests on their way but
not beside everything. Its batch id makes the copy that lands second a
replay. In Chromium and WebKit, a page leaving for another (a
navigation, a reload) stops counting its earlier keepalive requests, so
the keepalive copy goes. So does a page that closes itself
(`window.close()`): both browsers stop counting them before `pagehide`,
Chromium failing their fetches with a `TypeError` and WebKit giving no
sign. A tab closed any other way refuses the keepalive copy, and only the
plain copy goes. No request is aborted to make room: both browsers keep an
aborted keepalive request going and free its share a task later
(Chromium) or once it is answered (WebKit). So a keepalive sent in the
abort's own task is refused
([research/keepalive-abort.md](../research/keepalive-abort.md)).

`keepaliveFetch(url, init, {priority})` sends with keepalive when the
body (`bodyBytes`: a string's UTF-8, a Blob's size, a buffer's bytes; a
body whose length is not known before it goes counts as too long) fits
the priority's room. Otherwise it sends a plain fetch, which a closing
page may cut off but the browser never refuses. `available(priority)` is
the room, for a planner (`ink/inkFlush.js`), never below 0: a request
with no body (a `DELETE`) always goes with keepalive, since it takes
none. Chromium and Firefox refuse one only past 256 keepalive requests in
flight, far more than the app sends. `apiJson(url, init, {keepalive:
priority})` sends through the ledger. The fetch's promise settles with
the answer's headers, a moment before the browser stops counting the
request, so the ledger reads a copy of the answer to its end
(`Response.clone()`).
`frontend/tests/keepalive.test.mjs` pins the policy and runs a closing
tab's requests over a model of the browser's rule. The scratch scenario
`tests/e2e/tabClose.mjs` closes a real tab right after a change, and
`--stop pagehide` closes it with no `pagehide` listener of the app
running ([debugging.md](debugging.md#browser-end-to-end-suite)).

## What the user sees (`src/collaboration/Presence.jsx`, CSS in `shared/styles/app.css`)

- the header avatar stack (initial, the person's colour; faded while only viewing;
  click jumps to the person's block; the tooltip marks an account-less
  share-link visitor "(via link)");
- small avatar chips before the row a person is on (in the ⋮⋮ handle
  column, fading while the row is hovered — never over the row's content or
  an embed card's controls), and a coloured left edge
  while someone has that block's editor open;
- inside an open editor, each peer's caret with a name tag and a tinted
  selection (`remoteCursorField` in `editor/BlockCmEditor.jsx`, keyed by peer: a
  peer whose `rev` changed is placed fresh from its offsets, the others keep
  mapping through every change — ours and other peers' — so a caret stays
  put while we type and shifts correctly when someone else edits before
  it). External value changes reach the editor as the minimal prefix/suffix
  replacement, tagged so they are not re-reported as local edits — the
  caret maps through instead of jumping;
- on a block whose editor we don't have open, the same caret and name tag
  over its rendered view (`RenderedCarets` in `Presence.jsx`). The offset is
  placed by text, the reverse of how a click opens the editor
  (`locateInRendered` / `renderedCaretRect` in `editor/clickToSource.js`):
  the plain run around it is looked up in the rendered text (again without
  the whitespace at its ends when that fails: the rendered view drops a
  line's trailing space, and typing is usually sent right after one), and
  an offset in markup that renders as nothing (a link's URL) goes to the
  end of the text before it, one inside math to before the formula. It is re-placed
  when the text, the caret or the view's size changes; a caret that can't be
  placed is not drawn.

## Testing

- `backend/tests/test_collab.py`: op semantics, scoping, the log and
  catch-up, the socket (TestClient `websocket_connect`; every socket of a
  test must live on one event loop, so clients come from `conftest.py` —
  `login()`, `fresh_client()` — which share the session client's portal,
  never from a bare `TestClient(app)`), AI-tool and cross-page fan-out. Every socket
  test opens its own page, and sequence numbers are asserted relative to
  the hello's (or the previous ack's) — never as absolute counts — so a
  step added to one test never renumbers the others.
- `backend/tests/test_collab.py` also covers the catch-up's `build`, and
  the socket's path asked as plain HTTP: 426, one warning an hour for a
  browser's socket and none for any other GET, and the socket still
  connecting on that path. The access log leaving out answered op-log
  reads is in `backend/tests/test_admin_logs.py`.
- `backend/tests/test_collab.py` also covers `publish_account`: every
  socket of one account, in two rooms and through a share link, and no
  other account's. The Inbox's nudge reaching the recipient's sockets only
  is in `backend/tests/test_inbox.py`. `publish_file`'s targets (a
  member's tab on another page and the file's share visitor yes, another
  page's share visitor no) are in `backend/tests/test_ocr_forget.py`, and
  `onOcr` in `frontend/tests/collabSession.test.mjs` and
  `collabPoll.test.mjs`.
- `backend/tests/test_change_tracking.py`: a person's batch as suggestions
  (capture, the fold rules and each withdraw, the `/ops` answer's
  `changes`, the nudge, the size refusal, the Editing closes, a cross-page
  move) and the 423 for a page set to Reading. `test_ai_changes.py` covers
  `changes` reaching member editors alone and the nudges' targets, and
  `test_page_reading.py` the Reading routes and refusals.
  `frontend/tests/collabSession.test.mjs` and `collabPoll.test.mjs` cover
  `onChanges`, `handed`, `textPending`, the `page_reading` and
  `untrackable` refusals and the `reading` / `review_mode` nudges.
- `backend/tests/test_collab_robustness.py`: conflict codes and the op
  index, a retried batch answered once from its log row (from a fresh
  process too, and applied again once the row is pruned), create-if-absent
  inserts, lone surrogates, a tab reconnecting on its client id, a stale
  room, the hello
  counting a batch committed while joining, revoked shares and removed or
  re-roled members closing or re-announcing open sockets.
- `backend/tests/test_text_box_merge.py`: the same-box merge through the
  op endpoint and `PUT /blocks/{id}`; its rule's cases are
  `tests/shared/textboxmerge.json`. `test_picture_merge.py` does the same
  for a picture (with a box and a picture in one batch, and the mirror's
  diff and resend); its rule's cases are `tests/shared/picturemerge.json`.
- `backend/tests/test_textmerge.py`: the same-block merge — word-level
  hunks keeping two rewrites of one phrase apart, different spans,
  insertions at one caret keeping both (through the op endpoint too), an
  insertion in front of a replaced word, an insertion inside the other
  side's deleted span, an insertion or a deletion beside text it repeats
  never turned around into the other side's change (cases the crowd soak
  found among them), a span both replaced.
- `frontend/tests/blockOps.test.mjs`: `node --test tests/blockOps.test.mjs`
  from `frontend/` (pure diff/apply round-trips, and which remote moves
  displace the open editor's row).
- `frontend/tests/blockHistory.test.mjs`: what a transition counts as, and
  collaborative undo — a remote text change carried over onto an older
  text, undo taking out only our typing in a block someone else wrote in,
  never deleting a note they wrote in or under, contested text kept while
  the rest of the step applies, a step emptied by them said so, a step that
  changes nothing passed over, a text box rebased key by key, and a
  picture rebased by its merge.
- `frontend/tests/collabSession.test.mjs`: `createCollabSession` over fake
  HTTP, socket and timers — ack/socket ordering and catch-up, content versus
  property reconciliation, the merged text on an ack (landed at once, or
  held while a newer set of ours is queued), a text box's change meeting
  someone else's (queued, out, after our fan-out, as stored, the next
  keystroke on a queued move, a refetch's overlay, an older batch read
  late), a picture's the same way, a box and a picture in one batch,
  retries and their backoff, rejection, navigation during a save,
  presence messages, the caret throttle, reconnect backoff,
  read-only sessions, and `pendingKeepaliveBodies` as exactly what
  `hide()` sends at a close (every page's batches, none of a page in
  Recently deleted, the next one through the session's send with keepalive
  and the rest as copies), the same ids twice when it runs twice, edits
  made after it queuing behind the batches it named, and going hidden
  (`hide(false)`) sending only the batch that goes next; browser behavior
  is covered separately below.
- `frontend/tests/collabPoll.test.mjs`: the session without a socket,
  over fakes on a clock of their own — nothing armed without `fallback`,
  two attempts without a hello (closed, or silent past the deadline)
  starting the poll, the backoff starting over at a hello rather than at
  the open, answers in order with `me` connected over `"poll"` and the
  build to the fence, a read-only tab, the threads on a run's first answer and every
  15th, a waiting save sent, a hidden tab reading nothing, a 410 or a
  `reload` waiting for the load, a 404 and the page coming back, 401 and
  403 stopping both, the backoff of failed reads and the socket's return
  to its own, the minute's probe (whose close leaves `me` connected) and
  `retryNow`, a probe's hello ending the poll with its catch-up after the
  read on its way (a poll's, or an ack's gap catch-up), and a page
  switch.
- `frontend/tests/keepalive.test.mjs`: the page's keepalive ledger
  ("Keepalive") — body bytes, each priority's room (never below 0, so a
  body-less request always fits), claims read lazily and once a task,
  release once the answer's body is in or the request fails, a plain
  fetch for what does not fit, the edits sent both ways when a drawing
  from an earlier flush holds their room (nothing aborted for them), and
  a closing tab's requests over a model of the browser's 64 KiB rule,
  also with one sender's `pagehide` listener stopped.
- `frontend/tests/collabRobustness.test.mjs`: the refused-batch paths
  (conflict, signed out, refused for good), a conflict dropping ops from
  a batch `hide()` named, which keeps its name, every op on a deleted block
  dropped in one round trip, a delete racing a move into it, a rescue not
  repeated and its budget restored, ours put back on top of theirs (a block
  both moved, a note a rescue re-created), a remote move this tab can't
  place refetching the page, a page in Recently deleted parking its
  edits until it is back, early retries starting over, batch splitting,
  text too long, a batch id across retries, a reload and a return to the
  page keeping unsaved edits, a failed refetch, a revoked socket, and the
  undo stack after a reload or over a move it can't place (`blockHistory`'s
  `observeTree` / `rebaseHistory` / `undoStep` without React).
- End to end: `npm run e2e -- --only collab` from `frontend/`
  (`tests/e2e/scenarios/collab.mjs`, [debugging.md](debugging.md)): two
  browser contexts on one page of a shared workspace — presence stack and row
  chips, typing in one tab appears in the other (with the typist's caret on
  the other tab's rendered row), edits to different blocks
  converge, same-block typing keeps both people's text (and edits at both
  ends of one long block both survive with the carets in place), a caret after a
  mid-block edit sits where the person typed (and the other caret shifts
  along), undo after a remote edit
  keeps the remote edit, a rename reaches the other tab, an edit made offline
  lands once the network is back (its notice in words, gone with the save),
  a remote delete, a note moved in with a
  reload surviving Ctrl+Z, a failed refresh keeping the page and retrying,
  undo never deleting the text the other wrote in our note, the other
  indenting around an open editor keeping it open, typing at one caret
  keeping both people's keystrokes, a word taken back while a save waits
  for its retry staying taken back on the server through a tab switch, a
  paste arriving as two batches leaving
  the idle tab silent, typing kept through Recently deleted and saved after
  the restore, a third tab whose page socket is blocked
  (`routeWebSocket`) reading the log every 2 s, getting alice's edit and
  sending its own, unseen by alice, and taking the socket back on
  `online` with no read after the hello, a
  highlight made by the other person; `share.mjs` covers the invited editor on a share link and
  the stranger typing through an anyone-with-the-link edit share under a
  renamed display name, `textBoxes.mjs` a text box one person moves
  while the other types in it, and `pictures.mjs` a picture one person
  moves while the other crops it and types its caption.
- A closing tab: `node tests/e2e/tabClose.mjs` from `frontend/`, a scratch
  scenario apart from the groups
  ([debugging.md](debugging.md#browser-end-to-end-suite)). It types in a
  note, closes the tab at once and asserts that the server got the typing,
  also with no `pagehide` listener of the app running (`--stop pagehide`).
- A crowd: `node tests/e2e/collabSoak.mjs` from `frontend/`, and its short
  run, the `collab-soak` group (`npm run e2e -- --group collab-soak`; the
  engine is `tests/e2e/scenarios/collabSoak.mjs`). Each tab is
  `createCollabSession` itself over Node's fetch and WebSocket, with
  App.jsx's side of the contract around it: a refetch laid under the
  unsaved edits (`overlay`) with `reloadFailed` and a retry, a remote batch
  applied and committed at once. So every batch, retry, catch-up, refetch
  and caret is the production code's. The tabs type 8-character tokens
  (half of them into each page's first block), delete words, take their
  own oldest token out again, set a color, add and delete notes of their
  own and move shared blocks, through socket drops and network outages
  with `--faults`. When they stop, every edit must be saved and every tab
  must show the server's tree. A token lost or kept after its delete is
  replayed through `textmerge.merge` from the batch that lost it: a
  `clash` (a span both changed, the stored text stands) and a `rewrite`
  (words replaced in one save where the other typed) are the merge's
  rules, anything else fails the run. So does a token there twice, a shared
  block gone, a deleted note back, an op log past `KEEP_OPS` +
  `PRUNE_EVERY`, a 5xx, or a traceback in the server's log. It also
  measures: the ack, the fan-out from a POST to each peer's socket, the
  time until a peer shows a token, the server's memory, CPU and database
  sizes, and the op log's rows ([debugging.md](debugging.md#browser-end-to-end-suite)).

## Limits and next steps

- Queued edits live in memory, not in durable offline storage. The tab asks
  before it closes with edits unsaved. Keepalive saves on tab close are best
  effort. The edits come first in the page's 64 KiB of keepalive bodies
  ("Keepalive"), but a batch past that goes as a plain fetch the closing
  page may cut off. So a closing tab may lose edits past 64 KiB, and edits
  that grew past their room while a drawing's upload from an earlier
  flush was still on its way (leaving for another page takes their
  keepalive copy). At a close the plain copy reached a loopback server
  from most Chromium closes. From WebKit it arrived in 13 of 45 closes
  at 1 KiB. Once a new connection took 50 or 200 ms to open, it arrived
  in 2 of 480 ([research/keepalive-abort.md](../research/keepalive-abort.md)).
  An outage followed by confirming the close, or a crash, still loses
  them.
- A close or a reload with a batch unanswered and edits behind it sends
  them at once, and they can land out of order. A copy that applies before
  the batch it follows is never undone ("Keepalive"). Keeping their order
  would take a server that holds a batch until the one it follows lands.
- A remote delete of a block with our text edit in flight applies at once;
  the edit then comes back as a rescue only if our base still held the
  block, else it is dropped with the block (the screen already showed the
  delete, and a "rejected" notice says the edit couldn't be saved).
- Same-block simultaneous typing merges by span (three-way merge above); a set whose content already is the block's text (the same edit sent twice, a retried batch, a clone pushing what it already pulled) merges nothing — merging it in again would double the change;
  two people replacing the *same* characters within one save window still
  resolve by server order for that span (insertions at one spot keep both).
  One save that types a word right beside a word it deletes makes one
  replaced span, and the other's delete of a word overlapping it drops the
  span whole, the typed word with it: the crowd soak sees this 17 to 19
  times in a 300 s run of 20 tabs, about once in 450 tokens, most of them
  in the one block per page that half the typing goes to. A word replaced by another in one
  save (select, type over) merges by characters: the letters the two words
  share stay put, so a word the other typed in front of it at that moment
  can land between them (the soak's `rewrite`).
  If character-exact convergence ever matters, the upgrade path is
  CodeMirror's collab rebase on just the open block; not a CRDT.
- Undo's text rebase takes each side's change as one span: two edits of
  ours far apart in one block with someone's edit between them count as
  overlapping, and that block's text is left as it is by the undo.
- The socket needs a proxy that forwards websocket upgrades. Vite's dev
  proxy has `ws: true`. nginx needs `proxy_http_version 1.1` and the
  `Upgrade` and `Connection` headers on `/api/ws/`, and Synology's reverse
  proxy its WebSocket custom header (`README.md`). Without them a tab polls
  the log ("The client" above, "without a socket"): edits arrive within about 2 s,
  without presence. The server says so once an hour. uvicorn needs the
  `websockets` package (`requirements.txt`; the desktop freeze collects
  it).
- A polling tab is invisible to the others and sees no one. Read-only
  presence could come with the read (the room's peers, read in the worker
  thread as `publish_account` does). Being seen would take a POST for its
  cursor and `ink-live`, about twice the server's work.
- If polling tabs turn out common, or 2 s too slow, the upgrade path is a
  held read: the server keeps `GET …/ops` open up to about 25 s until a
  batch lands. It needs its access checked again after the hold, with
  fresh reads (`collab.peer_access` and the session; `auth` caches the
  share grant and the role on `request.state`), `publish_all` to wake the
  held reads, no hold for bearer tokens, and proxy read timeouts above
  the hold. While someone types it answers every flush, more often than
  the 2 s poll asks.
- Suggestions cover a member's own session. A share-link editor, signed
  in or not, neither authors tracked edits nor sees suggestions. A page's
  title, filing and folds are untracked. The journal never crosses a
  mirror or a backup, so an offline copy's writes land untracked
  ([ai.md](ai.md#reviewing-changes)).
- Rooms are per process: a multi-worker deployment would need a shared bus.
- A tab with no page open has no socket, so the Inbox polls there
  ([comments.md](comments.md) "Live delivery"). An account socket of its
  own (`WS /api/ws/account`: an `_accounts` registry beside `_rooms`, its
  sockets closed from logout and from `workspaces.delete_account`) would
  let the home library hear the nudge too.
- Presence carries only the block and caret; it could also carry the PDF
  viewport (which page someone is reading).
- The op log has `actor` and `at` per batch but nothing reads them yet: an
  activity view ("who changed what") would be derivable from it, a page
  version history only for the last day it keeps.
- A mirror of a workspace (a desktop copy that syncs) is built on the
  change feed: [mirror.md](mirror.md). It works from
  trees, not from replaying this log, so a copy that was away longer than
  the log reaches back needs no fallback.

The survey behind this design (OT vs record-level LWW vs CRDT, why the old
snapshot autosave could not be patched) is in
[research/collaboration.md](../research/collaboration.md).
