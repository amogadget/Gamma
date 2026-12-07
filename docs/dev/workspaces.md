# Workspaces

An account identifies a person. A workspace holds a library: pages, uploaded
files, chats and search indexes. Each browser tab opens one workspace.

Use the account menu to switch libraries. **Settings → Workspaces** lists the
libraries you can open, in one list with chips by kind (personal, shared,
synced), and provides their export, import and management actions.
**Settings → Backups** manages saved workspace snapshots. Administrators see
every shared workspace in the same list, make one from its **New** menu,
and manage each account's personal workspaces on its row under
**Settings → Users**.

## Personal and shared libraries

Every account starts with a personal workspace, holding the Welcome page,
its sample PDF and the Sketchbook ([onboarding.md](onboarding.md)), and can create more
(those start empty). Each personal workspace has exactly one member, its
owner. Use page share links
to give others access to individual pages; personal workspaces cannot invite
additional workspace members.

A server administrator creates shared workspaces and chooses their owner.
The owner can then invite existing accounts:

| Role | Read pages | Edit pages | Manage members, rename, delete or restore |
|---|---|---|---|
| Viewer | Yes | No | No |
| Editor | Yes | Yes | No |
| Owner | Yes | Yes | Yes |

A shared workspace must retain at least one owner. To transfer ownership,
make another member an owner before removing or demoting the current owner.

`workspaces.set_member(ws, user_id, role, by)` returns whether it added the
account (a `SELECT 1` under its `BEGIN IMMEDIATE`) rather than changing a
member's role. A new member gets an `invited` item in their Inbox from
`by`, after the commit ([comments.md](comments.md) "The inbox"); so do the
members `invite_cloud`, `claim_pending_memberships` and `email_invites`
add (below). A role change tells no one. `remove_member` (removed, or
leaving) deletes the member's Inbox items from that workspace with the
membership.

### Pending invitations

When this server signs people in with Gamma Cloud
([cloud_accounts.md](cloud_accounts.md)), an owner or an administrator can
also invite a person by their **e-mail address**, whether or not they have
an account here, or someone with no account here yet by their **Gamma
Cloud username**. Either invitation grants edit or view access, never
ownership, and waits for the person's cloud sign-in. The Manage page's
invite dialog offers "On this server" or "E-mail" (below). The username
is left to the API (`POST /workspaces/{id}/invites {username, role}`),
and invitations made that way still list with their withdraw button.

**By e-mail** (`gamma/email_invites.py`; the Gamma side in
[cloud_accounts.md](cloud_accounts.md) "Invitations by e-mail"):

1. The dialog offers "E-mail" only where a mailed link can reach this
   server and new cloud accounts are let in: cloud sign-in on, the server
   connected, a sign-in client of its own rather than the desktop app's
   public one, and the `provision` or `invited` policy
   (`email_invites.available`, `server-config`'s
   `cloud.email_invites.members`). Elsewhere the API refuses with the
   reason.
2. The server asks the account server, on the inviter's own Gamma Cloud
   grant, to mail the address a link, whoever the address belongs to; the
   Gamma server never sends mail itself, and never looks the address up
   among its accounts. The answer is the same for every address
   (`invited: {pending: entry}`), so it tells the inviter nothing about
   who has it. Then the server records a row in `email_invites` (users.db,
   step 43): an `id`, a separate secret `link_id`, the address as typed and
   lowercased, kind `workspace`, the workspace, the role, the inviter, the
   server address the mail went out with, when it was made and last
   mailed, and when it expires. There is one row per workspace and
   address. Inviting the address again keeps the row's `id` and `link_id`,
   changes the role and mails it again.
3. The mail's link leads to the account server's invitation page. There
   the person creates a Gamma Cloud account or signs in, and *Continue*
   sends them to this server's `/api/auth/cloud/start` with `next`
   `/?ws=<id>` and `invite` the `link_id`.
4. **Admission and the claim.** Only that link lets anyone in. The
   `link_id` rides along in the pending sign-in, and the unexpired row it
   names admits a new account under `provision` and `invited` while the
   workspace is still shared (`email_invites.admits`); under `refuse` and
   `claim` only an admin's invitation to the server admits. A sign-in
   without the link, even under the invited address, gets nothing from
   the invitation. The sign-in then calls `email_invites.claim` from
   `cloud_auth.resolve_account`, after `claim_pending_memberships`: the row
   becomes a `workspace_members` row with its role, the new member gets an
   `invited` Inbox item from the inviter, and the row is deleted, its link
   dropped at the account server so it works once. Someone already here,
   or already a member, accepts the same way, and a membership they have
   keeps its own role.

Only owners and administrators see these invitations, since the addresses
are personal data. For them the workspace's `members` lists the e-mail ones
after the username ones as `{email, id, role, added_by, added_at,
expires_at, pending: true}`, with no username, and `GET
/workspaces/{id}/invites` adds them as `email_invites`. Nothing a list
returns carries the `link_id`, which admits whoever holds it. The Manage
page shows each one with the address, an *invited* tag, its role, inviter
and expiry, a role menu, *Send the invitation again* (a new mail under the
same `link_id`, whose link replaces the one mailed before, and 14 days
from now) and a withdraw button behind a confirm (the row goes, and the
account server is asked in the background to drop the link, on the first
Gamma Cloud grant this server holds among the withdrawer, the inviter and
an admin: `email_invites.cancel_links`). A workspace
holds at most 100 waiting (`email_invites.MAX_PER_TARGET`), and each
account sends or resends at most 20 an hour, shares and Settings → Users
included (`SENDS_PER_HOUR`). An invitation expires after 14 days, and an
hourly sweep deletes it. Deleting the workspace or converting it to
personal deletes its rows too and drops their links at the account server,
each at the address its mail went out with, which the row records. Tests:
`backend/tests/test_email_invites.py`.

**By Gamma Cloud username:**

1. The server asks the account server for the account with exactly that
   username (`GET <issuer>/api/lookup/username?u=`, bearer access token).
   The answer is the account's stable id, its **subject**. If no account
   has that username, the invitation is refused.
2. If a local account is already linked to that subject (`identities`),
   that account becomes a member immediately.
3. Otherwise a row in `pending_memberships` (users.db: workspace, subject,
   the username as typed in lowercase, role, inviter, time; one per
   workspace and subject) records the invitation. Inviting the same
   username again changes its role.
4. **The claim.** Each cloud sign-in calls
   `workspaces.claim_pending_memberships(user_id, subject)` from
   `cloud_auth.resolve_account`, after the local account is known. The local
   account can be newly provisioned, claimed by username, linked from
   Settings → Account & sync, or already linked. Every pending row for that subject
   becomes a `workspace_members` row with its role, and the pending rows are
   deleted. If the person is already a member, the existing role stays.
   Rows for a workspace that is gone or no longer shared are dropped.

Under the `invited` sign-in policy a pending row is also what admits a
newcomer: a cloud account with no account here is provisioned only when an
invitation waits for its subject (this one, or a share's), its sign-in
came through the mailed link of an invitation by e-mail (above), or an
admin approved its request to join, and the claim then makes it a member ([cloud_accounts.md](cloud_accounts.md)
"Which local account"). A page or folder share invites by e-mail and by
Gamma Cloud username the same way, for that page or folder alone
([cloud_accounts.md](cloud_accounts.md) "A share's invitations by cloud
username", "Invitations by e-mail").

Pending rows are keyed by subject, not by username, so a later rename on
either side does not redirect an invitation. `GET /workspaces/{id}` lists
pending rows after the members, tagged `pending: true` with their `subject`.
The Manage page shows them with a *pending* tag and a remove button that
withdraws the invitation. Deleting a workspace removes its pending rows, and
so does converting it to personal. Counts of `members` include explicit
members only. Invitations by username require cloud sign-in on this
server, and the lookup is rate limited per inviting account, a share's
invitations counting too. Code: `backend/gamma/workspaces.py`
(`invite_cloud`, `claim_pending_memberships`; the lookup is
`cloud_auth.lookup_username`); tests:
`backend/tests/test_pending_memberships.py`.

The lookup (`cloud_auth.lookup_username`) runs on the inviter's own Gamma
Cloud grant: an access token from the refresh token stored with their
linked identity (`cloud_auth.access_token_for`,
[cloud_accounts.md](cloud_accounts.md)). An
inviter whose account here is not linked to Gamma Cloud is refused with
"Link your own Gamma Cloud account" (503), and so is one whose grant the
account server does not honour.

Administrators also choose shared workspace access:

- **Private:** only explicit members can open it.
- **Public:** every signed-in, non-guest account can open it with the
  configured viewer or editor role. Explicit membership takes precedence:
  an invited viewer stays a viewer even if public access permits editing.
  Public access creates no membership to leave and consumes no workspace
  creation slot.

Public does not mean anonymous. Page share links provide access for people
without accounts — including editing, when the sharer sets "Anyone with the
link" to "Can edit" ([api.md](api.md) "Link visitors"). Each guest login is
a throwaway account with one personal workspace, deleted with it
`guest_ttl_hours` (default 24) after the login ([guests.md](guests.md)). A
guest cannot create workspaces, join shared ones or use public access, and
its workspace takes no backup import and keeps no snapshots
(`workspaces.is_guest_workspace`).

Administrators may manage a workspace without joining it. This does not grant
access to its private pages: an administrator must join a private shared
workspace to read it. Personal workspaces cannot be joined.

## Defaults, conversion and storage

Each account chooses one personal workspace as its **default**. Requests that
name no workspace use this library — the browser extension's saves unless a
workspace is picked in it ([extension.md](extension.md)), an older client, a
link without `ws`. Deleting the
default selects the oldest remaining personal workspace. The last personal
workspace cannot be deleted independently of the account.

Administrators can convert between kinds:

- **Personal → shared:** keep the owner; move the account's default if
  necessary. Refuse conversion of its last personal workspace.
- **Shared → personal:** require exactly one member, make that person the
  owner, reset access to private and the public role to viewer, and remove
  the workspace quota.

Neither is allowed while a Zotero link, a clone or a publication with
pages keeps the workspace, detached ones included: a link works with its
owner's Zotero key and a clone with its owner's token, for a personal
workspace of theirs alone. A publication whose last page was unpublished
keeps its row, unseen in Settings, and refuses nothing; a Zotero link
made into the workspace forgets it ([zotero_sync.md](zotero_sync.md#refusals)).

Workspace updates are atomic. A request combining a rename, conversion,
access change or default change either applies all fields or changes
nothing. Authorization happens before mutation; validation uses the resulting
kind. The model and CLI helpers share this transaction in
`backend/gamma/workspaces.py`.

An account's upload quota covers all its personal workspaces together. Shared
workspace uploads count against nobody's personal allowance; administrators
can give each shared workspace its own quota. `0` or `null` means unlimited.
`GET /api/quota` reports the selected workspace's quota. See
[storage limits](user_db.md) for quota accounting.

## Data ownership

```text
GAMMA_DATA_DIR/
  users.db                 accounts, sessions, workspaces, memberships,
                           page shares and account preferences
  workspaces/<id>/
    pages.db               blocks, the op and change logs, AI chats, notes index,
                           the translation glossary,
                           each account's tabs, recents and reading positions
    data.db                derived only: document text index, PDF manifests, covers,
                           kept translations (a model makes those again, for tokens)
    uploads/               PDFs, images and other attachments
```

Workspace IDs are random and stable. Renaming an account or workspace changes
database rows without moving files. Schema upgrades run through the
[versioned migration system](migrations.md).

Workspace members share chats, cover snapshots, kept translations and the
translation glossary as well as pages. Like pages, only editors and owners
change them (a viewer's chat and covers stay
in its browser tab). AI keys, provider choice and the preference profile
(appearance, reading, library and chat settings, [settings.md](settings.md))
belong to the account. Open tabs, recents, reading positions and saved
layouts belong to an **account and workspace**; the server keeps the
first three in the workspace's pages.db (`workspace_prefs`), and an
account's go when it leaves the workspace or is deleted. So do the pages
it set to Reading (`page_reading`, [ai.md](ai.md#reading-a-page)), a lock
for that account alone. A page's suggestions are its editors': every owner
and editor sees and decides them, whoever made them, and a viewer sees none
([ai.md](ai.md#reviewing-changes)). Inbox items are
the account's too, in users.db: an account's go when it leaves the
workspace or is deleted, and a workspace's go with it
(`workspaces._delete_rows`). So does a workspace's Zotero link
(users.db `zotero_links`; what the link holds of each object is in the
workspace's pages.db, [zotero_sync.md](zotero_sync.md#data)), and an
account's links go with the account. Deleting an account also revokes,
at Zotero, a Zotero key Gamma had Zotero make for it, as a disconnect does
(a failure there is logged and never stops the deletion).
Their browser caches use `user@workspace`; another account opening the same
shared library gets its own reading state.

## Request contract

Keep identity and data location separate in endpoint code:

| Helper in `backend/gamma/auth.py` | Purpose |
|---|---|
| `require_user_id(request)` | The session account's id (`users.id`), what storage takes: account-only data such as AI settings (an integration token gets 403) |
| `require_user(request)` | The same check, answering the session's username: what an endpoint shows or compares with a name it was given |
| `require_ws(request, write=False)` | Workspace ID with effective viewer access |
| `require_ws(request, write=True)` | Workspace ID with editor or owner access (and, through an integration token, a write-scope one) |
| `can_write(request)` | The same write rule as a yes/no, for an endpoint that offers less instead of refusing (the AI chat arms no changing tools) |
| `resolve_ws(request)` | Read through a share token, otherwise normal workspace access |
| `require_ws_writer(request)` | Write through an edit share, otherwise workspace editor access |
| `require_commenter(request, page_id)` | Write a comment on the page: any member (viewers too), or a signed-in account a share admits, view or edit, within the share's pages; never a link visitor or a read-scope token but one at the Comment level ([comments.md](comments.md) "Who may comment") |
| `share_scope(request)` | The `ShareScope` (one page and the pages inside it, or the pages filed in one folder and the pages inside those) a share-enabled endpoint must enforce |
| `share_job_owner(request)` | The owner of a share view's jobs, `share:<token>`, for any visitor the share admits (the share view's export, [tasks.md](tasks.md#a-share-views-exports)); "" without a share token |

Without a share token, selection is `?ws=` first, then `X-Gamma-Workspace`,
then the account's default. An inaccessible explicit workspace is refused;
the server does not fall back to another library. A share token chooses its
own workspace and confines access to one page, or to the pages filed in one
folder, each with the pages inside it, its sub-pages
([home_library.md](home_library.md) "Sub-pages"; [api.md](api.md)
"Shares"). Workspace roles and the share's invites
determine whether that person can view or edit them; an edit share also
makes pages inside the pages it reaches (`POST /api/pages` with its token,
through `require_ws_writer` and `share_scope`). The Share popover
shows a shared workspace's members as one row under *Who has access* (the
member count; for a public workspace, that anyone signed in can read too),
since they open every page with their workspace role whatever the share
says. It counts the pages inside a shared page in its summary, and on a
page another link opens from around it (a page it is inside, a folder its
top is filed in: the settings' `via`) names that link.

Pass the workspace ID to data helpers such as `connect_pages_db` and
`commit_ops`. The actor in the operation log is `auth.actor_of(request)`:
the account's id (`request.state.user_id`), or a link visitor's label. The
membership helpers in `gamma/workspaces.py` take account ids too; the
endpoints take and answer usernames and translate (`db.account_id`), and
lists of people (`workspaces.members`, `pending_invites`) carry usernames.
Account-wide preference keys do not require access to the selected workspace;
workspace-specific preferences do.

The browser fetch wrapper adds the workspace header. Browser-issued image and
download requests need `assetUrl`, which adds `ws` or the share token to the
URL. Store bare `/api/uploads/<hash>.<ext>` URLs in block content. Page sockets
carry `ws` or `share` in their URL because browser WebSocket handshakes cannot
set these custom headers.

## API entry points

All paths below begin with `/api`. Full payloads and authorization rules are
in the [API reference](api.md).

| Method and path | Result or action |
|---|---|
| `GET /session` | Account, default workspace and accessible workspace list |
| `GET /workspaces/mine` | Accessible workspaces with upload sizes, plus account storage totals |
| `POST /workspaces` | Create a personal workspace; administrators may create shared ones or choose another owner |
| `GET /workspaces/{id}` | Details, effective role, explicit members and quota |
| `PUT /workspaces/{id}` | Atomic settings update; omitted fields stay unchanged |
| `DELETE /workspaces/{id}` | Delete the workspace, its content and its saved workspace backups, after one final copy went to `backups/deleted/` |
| `PUT /workspaces/{id}/members/{user}` | Invite or change a membership role |
| `DELETE /workspaces/{id}/members/{user}` | Remove a member, or leave your own explicit membership |
| `POST /workspaces/{id}/invites` | Invite someone who may have no account here: `{email, role}` mails an invitation whoever the address belongs to, `{username, role}` invites by Gamma Cloud username, `{invitation, role}` changes a waiting e-mail invitation's role |
| `GET /workspaces/{id}/invites` | Pending invitations: by username (`invites`) and, for owners and administrators, by e-mail (`email_invites`) |
| `DELETE /workspaces/{id}/invites/{subject}` | Withdraw a pending invitation by username |
| `DELETE /workspaces/{id}/email-invites/{invite_id}` | Withdraw an invitation by e-mail; its link stops working |
| `POST /workspaces/{id}/email-invites/{invite_id}/resend` | Mail an invitation by e-mail again |
| `GET /workspaces/find-page/{id}` | Locate a page or block among accessible workspaces |
| `GET /accounts` | `{accounts: [{username, is_admin}]}` for invite and owner pickers; non-guest accounts only |
| `GET /admin/workspaces` | Administrator's inventory, including orphaned directories |

`GET /session` and `/workspaces/mine` use `members` as a count. Workspace
details use `members` as an array, with pending invitations last
(`pending: true`; an invitation by e-mail carries `email` and `id` instead
of a username, for owners and administrators only), and a member's Gamma
Cloud username as `cloud` where it differs from the name here. Details
report `personal_of` as the owner's username; the session list instead has
a boolean `personal`.

## Browser startup and switching

`app/App.jsx` waits for the session and selects the workspace before loading
library data:

1. Use an explicit `?ws=` if accessible. Otherwise show an unavailable
   workspace screen and keep the requested URL intact.
2. For a page or block link without `ws`, try `find-page`.
3. Try `gamma-last-ws:<user>` from this browser.
4. Use the account's default, or its first accessible workspace.

`applyWorkspace` sets the fetch header, account/workspace session scope and
viewer role, then releases the `wsReady` startup gate. It never invents an
owner role for an unknown workspace. Viewer layout restoration also waits
for this scope.

A page or block link that finds nothing (the page was deleted, or lives in a
workspace this account can't reach) lands on the library with a notice under
the topbar, "That page isn't here", offering Search the library (quick open)
and Dismiss. The dead id is dropped from the address bar. A link clicked
inside the app that answers 404 shows the same notice and leaves the open page
as it was. Other failures (a 500, the network) stay in the status pill.

Switching navigates to `/?ws=<id>` and reloads the app. Tabs, the current page
and the live editing session belong to the library being left. Within a
library, each page retains its queued saves when navigation starts before a
save finishes. See [collaboration](collab.md) for delivery and retry behavior.

## Export and backups

Workspace exports, saved workspace snapshots and Gamma page exports use
`gamma-backup-1` ZIP files (`backend/gamma/ws_backup.py`). They contain a
manifest, database snapshots and uploads unless databases-only was selected.

- **Export / Import:** Settings → Workspaces, a row's ⋯ menu under Data. Any member exports; editors
  may merge an import; owners may replace the workspace. Export all bundles
  the account's personal workspaces. API: `/export`, `/export-all`,
  `/import-data` (`routers/ws_backups.py`); the web app runs each as a
  background job — `workspace-export`, `restore` — that shows in Background
  tasks ([tasks.md](tasks.md)).
- **Saved workspace snapshots:** Settings → Backups, one workspace's
  history at a time on a timeline, a task's snapshots named for it
  ([settings.md](settings.md)). Owners create or delete
  them, members list and download them, editors merge them, and owners restore
  them in place. Each ZIP is independent. Up to 20 manual ones are kept per
  workspace (`MAX_PER_WORKSPACE`); they do not count against upload quotas.
  No snapshot is taken while the server's disk has less than 1 GB free
  (`MIN_FREE_BYTES`). Guests cannot keep snapshots. The web app takes and
  restores them as `snapshot` and `restore` jobs.
- **Server snapshots:** Settings → Server. These cover the whole data
  directory and are restored with the server stopped. They are separate from
  workspace snapshots; see [migrations and server backups](migrations.md).
  The web app takes one as a `server-backup` job.

A job reports its progress as it goes: bytes of a zip written, files
unpacked or copied, then the phase. A restore can be stopped until it swaps
or merges the databases, and not after (`restore_zip`'s `progress`,
[tasks.md](tasks.md)).

Exports transfer library content. Passwords, sessions and private AI
credentials stay with the account, and so do each account's open tabs,
recents and reading positions: a zip's pages.db has `workspace_prefs`
empty, none of its bytes left (`ws_backup.PRIVATE_TABLES`), and a restore
keeps the live rows. The same holds for the other private tables: the
comment follows (`page_follows`), the computer chats, the journal of
changes (`agent_changes`) and the Reading locks (`page_reading`). A replace
restore closes the journal's open suggestions as kept, since the notes no
longer read as they recorded (`agent_changes.keep_open`).

A snapshot copies the databases first (the SQLite backup API) and lists the
uploads only after that, so every file the copied pages name is on disk when
the list is taken. A file an orphan sweep removes in between is left out and
named in the manifest's `missing_uploads`; it never fails the snapshot. A
workspace takes one snapshot at a time (a lock per workspace). Each is
written under a unique temporary name (`.<name>.<random>.part`, its
database copies beside it) and renamed when complete; a second one in the
same second is named `<time>-<label>.2`. What a killed process leaves of an
unfinished one (the work files of workspace snapshots, final copies and
server backups older than an hour) is removed at startup, hourly after that
and before the workspace's next snapshot (`ws_backup.sweep_stale_temp`). Every database copy is
quick-checked (`gamma/integrity.py`) and the result goes into the
manifest's `integrity`. The listing shows a damaged copy and missing files.

**Restoring** (`restore_zip`) checks the backup before it touches anything:
the zip's shape and `PRAGMA quick_check` of its databases. A damaged backup
is refused whole. Then the unpacked copies are normalized to the current
shapes (`_normalize_copies`, [user_db.md](user_db.md) "pages.db"): a
backup from before schema version 28 has its chats moved from its data.db
into its pages.db, and every backup has its notes index built again from
its rows (it may have been built under other normalization rules) and its
data.db given the tables it lacks (`db.DATA_SCHEMA`: a replace copies it
over the live file, under connections that applied them already).

- **Replace** keeps what the workspace holds
  now as an automatic `pre-restore` snapshot with its uploads, and swaps the
  databases in: pages.db is copied into the live file in one write
  transaction — its chats with it, the notes index following the copied
  rows through its triggers — and data.db with the backup API. The pre-restore snapshot shows as "Before restore"; the
  newest three stay (`PRE_RESTORE_KEEP`) and do not count against the cap.
  The restore is refused when that snapshot cannot be taken.
- **A Zotero link's state** comes back with the pages it describes. In a
  workspace a link keeps (a `zotero_links` row, detached included), the
  same transaction stamps `zotero_state.restored_at`, and the link's next
  round lets the restored pages win their differences
  ([zotero_sync.md](zotero_sync.md#backup-restore)). Into a workspace no
  link keeps, the backup of a linked workspace brings none of the link's
  rows (its objects, queue, state and Zotero conflicts), which a later link
  of it would otherwise read as its own.
- **Files.** The backup's files the workspace lacks are copied in. Files
  only the old pages used are left to the orphan cleanup, and the
  pre-restore snapshot still has them.
- **Merge** adds the pages the workspace lacks, whole. A block of such a
  page whose id the workspace uses elsewhere (it moved to another page
  since) comes in under a fresh id with its children, so nothing is grafted
  into a page nobody restored. In the same transaction it adds every
  conversation the workspace lacks (a bucket's active one, an archived one
  by its id; `chats_added` counts them). The backup's data.db is not read.
  The backup's folders and labels join the workspace's trees first
  (`_merge_trees`), and an added page is filed under the workspace's ids
  for them ([import_export.md](import_export.md) "Gamma-to-Gamma export").
  A folder's export comes back with `folder`, the workspace's id for that
  folder, which a folder imported by its share link reloads into. The
  translation glossary (`translation_terms`) is not merged: it belongs to
  no page, and the backup's terms would change how the workspace's own
  papers translate (a replace brings the backup's, as it brings every
  table).
- **Pages in Recently deleted** count as lacking. A merge (and the reviewed
  Gamma import, which plans such a page as "create") removes the trashed
  copy's rows and brings the backup's version back live under the same ids.
  Its chats, op log and reading state, all keyed by the page id, stay with
  it; the answer counts it in `pages_added` and `from_trash`. Blocks the
  trashed copy gained after the backup are gone with it; the trash's own
  Restore keeps them ([home_library.md](home_library.md) "Recently
  deleted"). A backup zip holds the trash as it was, and a replace brings
  back that trash.

Either way a restore writes pages behind the op log, so it keeps the log and
the change feed honest ([collab.md](collab.md)):

- every page it wrote gets a `reload` entry above the highest seq either
  side had (a tab's seq never goes back), which touches it `live` in the
  change log; a replace copies pages.db in and writes these in the same
  write transaction that read the live seqs, so a batch committed meanwhile
  waits and lands above them;
- the change log is never replaced, so the cursors that copies hold into
  it stay good. A replace copies every table but `page_changes`, then
  turns `deleted` every page that is no page of the library afterwards
  (removed, in the restored Recently deleted, or deleted in the backup's
  own log) unless it already is. Pages a merge brought back turn `live`;
- every open room of the workspace (a replace) or of the added pages (a
  merge) is told to reload, and the commit listeners hear of it.

`restore_zip(mode="merge", selected=)` filters pages, chats and uploads by the
`page:<id>` / `chat:<id>` ids `_review_import` hands it.
Replace mode never takes a selection.

**Deleting a workspace** (the Manage page, or an account's deletion taking
its workspaces with it) first writes one final copy of it, uploads
included, to `backups/deleted/<id>-<name>-<time>.zip` (`ws_backup.keep_final_copy`).
That folder is outside the ones that go with the workspace. It is the same
zip format, so an administrator restores it into any workspace through
Import (`/import-data`). Copies older than 90 days are removed when the next
one is written and by the hourly sweep of snapshot work files
(`DELETED_KEEP_DAYS`, `ws_backup.sweep_stale_temp`); an admin may delete
them by hand before that. When a copy cannot be written, nothing is deleted (507). The
copy is written before the delete's checks run again under the users.db
write lock; when they refuse after all (the account's other personal
workspace was made shared meanwhile, so this one is its last; two deletes
at once are held apart, below), the copy goes again —
no copy is kept of a delete that did not happen. A guest's workspace keeps
no copy.

The final copy of a big workspace takes minutes, so the web app deletes
through a background job (`workspace-delete`, an account's
`account-delete`; [tasks.md](tasks.md) "The kinds"): the copy reports its
bytes and can be stopped, which deletes nothing and keeps no copy; from the
first deleted row on the delete can no longer be stopped. While a delete
runs it holds its workspaces (`workspaces._claimed`, in this process). A
second delete of one of them, by another owner, an admin or an account's
deletion, is refused instead of zipping it again, and a held workspace
does not count as its owner's other personal one, so of the last two
deleted at once the second is refused before its copy. A start refuses a
held workspace at once (400); its starter's second start while the job
runs is answered with that job, which the web app then follows. The hold
begins as the job runs, so a second start while the first still waits
queued is refused once the job runs. A queued delete checks again, as it
runs, that whoever started it may still delete (an owner, or an admin),
and once more at its point of no return: under the users.db write lock,
in the transaction that deletes the rows, so an owner made an editor or an
admin demoted while the copy was written is refused there and the copy
goes again. A guest's workspaces, which get no copy, are not held, so a guest's
logout racing its expiry stays harmless. A snapshot of the workspace being
written finishes, and answers, before the snapshot folder goes (both hold
the workspace's snapshot lock), and one that waited for it finds the
workspace gone (`ws_backup.remove_all`, `create`).

A workspace a delete holds takes no more changes, since one made while
its copy is written would be in neither the copy nor anywhere else once
the rows go (`workspaces.refuse_writes`). The write gates refuse them:
`auth.require_ws(write=True)`, `require_ws_writer` (an edit share too)
and `require_commenter`, and a restore or a merge into it
(`ws_backup.restore_zip`), each with 423 `{detail, error:
"workspace_deleting", workspace}` and the header
`X-Gamma-Workspace-Deleting` (the app's `WorkspaceDeleting` handler);
`auth.can_write` answers false, so the AI chat arms no mutating tools,
and a chat turn that armed them before the delete has each changing tool
call refused (`ai_tools.run_agent_tool`). Work that passed its gate
before is stopped too: the delete's job, before its final copy, stops the
background jobs that change the workspace (started with `writes=True`:
imports, restores, metadata lookups, transcriptions, highlight runs;
`jobs.refuse_writers`), a queued one at once and a running one at its
next progress report, each failed saying the workspace is being deleted,
and waits for one past its last stop, so what it wrote is in the copy.
Reads, exports, the delete's own Stop and a person's preferences go on.
The session's listing marks the workspace `deleting`. The web app's fetch
wrapper and `xhrUpload` turn the header into a `gamma-workspace-deleting`
event, on which the tab that has the workspace open acts as a viewer of it
(`workspaceRoles.actingRole`, App's `viewOnly`: the notes, the library and
the chats read only) and says on a pill that stays that changes are no longer saved, with
a Reload (`app/useWorkspaceDeleting.js`). A tab that opens it meanwhile
starts that way, from the listing. A share view does the same: the
refusal marks its share as read-only (`workspaceRoles.shareDeleting`), so
every page it opens next stays read-only and the pill stays, and one
opened meanwhile is told by `GET /share/{token}` (`deleting: true`,
`can_edit: false`). A stopped delete lets the workspace go
and it takes changes again; a reload brings the editing back. The edit
the server refused is dropped and the page refetched
([collab.md](collab.md)). Not held: a request already past its gate as
the delete starts, until it answers, and an AI tool call already running,
either of which can land after the copy read the database, and the
background rounds (a clone's fill, a Zotero link's, the indexer), whose
changes come from elsewhere.

The directory is then renamed to `.deleting-<id>-…` (atomic, so a
background pass about to open one of its databases finds none instead of
creating a fresh file in a half-removed directory) and removed, each step
closing the server's own cached connections to the workspace first and
retried for a second while a file is held open (Windows). What still stays
is removed at the next startup or hourly (`workspaces.remove_leftovers`); a
dot-named directory is never taken for a workspace. Its open page sockets
close (`collab.revalidate`, from `workspaces.delete` once the rows went).

**Scheduled tasks** (`gamma/backup_schedule.py`, API in [api.md](api.md)):
a task belongs to an account, names the owned workspaces it snapshots
(a fixed selection or "all owned"), a five-field UTC cron and a retention
rule (keep N snapshots or N days). Tasks are files, `backups/tasks/<id>.json`.
The app lifespan runs `run_due` every 30 s; each task is processed under an
OS file lock (`<id>.lock`, removed with the task; `msvcrt`/`fcntl`), so several workers never run
one task twice. A task whose `next_run` passed while the server was down
runs once on the next round, then reschedules from the cron.
A run records when it started (`last_run`), its outcome (`state`
`finished` or `failed`, with `last_success` / `last_error`) and, when it
succeeds, what it made: `last_result` `{snapshots, bytes, seconds}`.
A failed run is retried after an hour. "Run now" sets `requested`, keeps
the scheduled `next_run` and wakes the loop for a round at once (`_wake`).
Snapshots are pruned per task and workspace after every run.

Every run is a full copy, so tasks have limits (constants in
`backup_schedule.py` and `ws_backup.py`):

- a schedule fires at most once an hour (its cron has a single minute
  value);
- a task keeps at most 90 days or 90 snapshots (`MAX_RETENTION`);
- an account has at most five tasks (`MAX_TASKS`);
- a workspace keeps at most 100 scheduled snapshots of all its tasks
  together (`MAX_SCHEDULED_PER_WORKSPACE`);
- no run starts while the disk has less than 1 GB free (`MIN_FREE_BYTES`).

A task saved before a limit existed fails its next run with the reason in
`last_error` (the `backup-failed` notice) until it is edited; pausing it is
always allowed.

## Copies between workspaces

Pages travel from one workspace of this server to another as a copy, and
stay where they were (`gamma/workspace_copy.py`):

- **Copy to workspace ▸**, in the library's page menu, copies the pages
  picked, each with the pages inside it, into a workspace the account may
  edit. Anyone who may read the pages may copy them out, as anyone may
  export them.
- **Duplicate…**, in a workspace's Manage page in Settings → Workspaces
  (a clone's or a Zotero link's too, from its row's "more" menu), copies every page into a new
  personal workspace of the account. Recently deleted and *Opened files*
  stay behind.

Both are one job (`workspace-copy`, `POST /api/jobs/workspace-copy`,
[tasks.md](tasks.md)) that takes the way a page already crosses between
two workspaces here (`linked_files._carry`): the pages are written as a
Gamma export (`routers/export.py` `pages_gamma_zip`) and merged in as an
import is (`ws_backup.restore_zip` merge, "Export and backups" above). So
they come whole, with their notes, highlights, handwriting, comments and
chats, under the same ids, filed in the target's folders and labels of
the same names. A page the target already holds, by id or by the PDF it
owns, stays as it is there, so copying again adds nothing. A page whose
parent page stays behind comes filed where its top is.

Nothing that ties a page to the workspace it leaves travels with it: a
Zotero link's rows and the marks it writes on pages and blocks
(`zotero_local.LINK_MARKS`, which the app's Duplicate also drops,
[zotero_sync.md](zotero_sync.md#data)), a clone's sync state, a work
folder (its files come as library pages), a file read where it lies (its
bytes come). A copy of a linked workspace is an ordinary workspace: a page
copied into a workspace with a Zotero link of its own becomes a new item
there once its record is found. A PDF the source's link has not brought
yet is not there to copy: `POST /api/workspace-copy/preview` (`{pages,
zotero_pdfs}`) counts the pages that would come without one. The page
menu confirms first when there are some, and the Duplicate dialog says
so.

The files the target lacks count against its storage quota as an
upload's would (507 before anything is merged). A Duplicate makes its
workspace once the export is written and removes it again, without a
final copy, when the merge fails or is stopped (`workspaces.delete(...,
keep=False)`, as a restore from the bucket as a new workspace does). A
copy needs an editor in the target (403 for a viewer and a guest's
workspace); a Duplicate is refused for a guest and past
`MAX_WORKSPACES_PER_USER`.

## Clones (mirrors)

A personal workspace can be a **mirror** of a workspace on another Gamma
server — a *clone* of its *origin* in the UI's git vocabulary: it holds a
copy, edits made in it are pushed to the origin when it is reachable, and
edits made there are pulled. The desktop app makes one from the switcher
(the *clone* chip on a remote workspace's row); any Gamma makes one from
Settings → Workspaces (the list's New → *Clone a remote workspace…*) with
the server's address and a write-scope integration token made there. `GET /workspaces/mine` marks such a workspace
with `mirror_of`; a workspace that publishes pages to Gamma Cloud (a
filtered mirror of the share host) is not a clone and is marked
`publishing` instead, and a detached clone is marked `mirror_detached`
(`mirror_of` is empty while it is detached). The whole design — the change feed, the three-way merge,
edit-beats-delete, the conflict list — is [mirror.md](mirror.md).

## Zotero links

A personal workspace can instead be kept in step with a Zotero library
(My Library or a group) through Zotero's Web API: its papers, notes,
annotations, folders and labels become Zotero's items, notes, annotations,
collections and tags, and back. Settings → Workspaces → Zotero → *Link a
Zotero library…* makes one, into a new workspace or an existing personal
one of the account's, with the account's Zotero connection (the Zotero
account row that heads the same section). `GET /workspaces/mine` (and `/session`) marks
such a workspace with `zotero_of`, the library's name, empty while the link
is detached, and a detached one with `zotero_detached`; Settings lists it
with the clones under the list's Synced chip, not under Personal. A workspace is a
clone, a publication or a Zotero link, never two of these, and its kind
does not change while a link keeps it (above). The link's row goes with
its workspace and its owner's account (above), and a backup restore brings
its state back with the pages ("Export and backups"). The design — what
syncs, the round, merging, PDFs, notes, annotations, conflicts — is
[zotero_sync.md](zotero_sync.md).

## Synced vaults

The desktop app keeps a folder of a workspace and a directory on the
computer it runs on in step, a synced vault: each page a Markdown note
beside its PDF, Gamma's changes pulled to the files and, as the vault's
switches say, the PDFs or everything changed there pushed back, notes
included. A vault of one file pushes a PDF on that computer to a page each
time it changes, and a PDF opened from that computer is read where it lies,
a page inside *Opened files*. A folder's *Sync with this computer…*, a
page's *Push from a file on this computer…* or the desktop app's sync panel
(*Add a synced folder…*) starts them. A vault's writes are its maker's, as
op-log client `disk`, and its own conflicts (`file_won`) stay out of a
clone's and a Zotero link's. A workspace that is a clone or has a Zotero
link takes vaults that pull or push PDFs, never one that pushes everything,
and a page a vault keeps is never published. The layout, the lens, the
rounds, the rules, the routes and the client that does the same without the
app are [synced_vaults.md](synced_vaults.md).

## Current limits

- Some viewer screens still expose write controls; the server refuses those
  operations. Effective permissions remain a server decision.
- Shared workspace chats are visible to other workspace members. There is
  one conversation per page or folder: two members asking at once end up in
  one merged conversation ([chat_history.md](chat_history.md)).
- The account directory is visible to every signed-in non-guest account.
- Pages cross between workspaces as copies ("Copies between workspaces"):
  there is no move, and a selection's copy stops at 10,000 pages
  (`COPY_PAGES_MAX`; Duplicate copies every page). Translations kept with
  a PDF (data.db) do not travel with a copy.
- The desktop shell refreshes its workspace list on navigation or menu open.

The historical reasoning is in [research/workspaces.md](../research/workspaces.md).
Executable coverage is in `backend/tests/test_workspaces.py`,
`backend/tests/test_pending_memberships.py`,
`backend/tests/test_email_invites.py`,
`frontend/tests/sessionState.test.mjs` and `frontend/tests/e2e/`.
