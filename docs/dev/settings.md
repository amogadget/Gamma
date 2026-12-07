# Settings

Where every setting lives, and how the Settings dialog is built.

## Where settings are stored

| Layer | Storage | Examples |
|---|---|---|
| Per browser | `localStorage`, one `gamma-*` key per preference, all declared in `PREFS` ([frontend/src/app/prefDefs.js](../../frontend/src/app/prefDefs.js)) with scope `browser` — except `gamma-link-name`, the share view's display name for a visitor without an account, owned by `src/collaboration/linkName.js` because the fetch wrapper reads it outside React | what describes this device: the interface size (`gamma-ui-scale`, applied pre-paint by `index.html`), the status bar, the handwriting input rules, finger undo, the hover preview, the tool strip's eraser and lasso choices and, in the iPad app, what the Apple Pencil's gestures do and its haptics (`gamma-ink-*`: `gamma-ink-pen-only`, `gamma-ink-pen-writes-pdf`, `gamma-ink-pressure`, `gamma-ink-finger-undo`, `gamma-ink-hover-preview`, `gamma-ink-eraser`, `gamma-ink-eraser-size`, `gamma-ink-lasso`, `gamma-ink-lasso-pictures`, `gamma-ink-pencil-tap`, `gamma-ink-pencil-squeeze`, `gamma-ink-haptics`, the ruler's units `gamma-ink-ruler-units` and the zoom window's height `gamma-ink-zoom-height`; the presets themselves, `gamma-ink-tools`, and the Shapes tool's kind and fill are the account's), the style of new text boxes (`gamma-text-box-style`), whether Inbox items ring as system notifications (`gamma-inbox-notifications`, `inboxSystemNotifications`: the browser's permission is this device's; Settings → Appearance › Interface › Inbox notifications, [comments.md](comments.md) "The Inbox") and how a recording plays back (`gamma-replay-mode`, `gamma-replay-rate`, `gamma-replay-follow`; its lead-in `gamma-replay-lead-in` and the automatic transcript `gamma-recording-transcribe` are the account's), the dictation model and language (`gamma-dictation-model`, `gamma-dictation-lang`; the other tasks' models are the account's `ai-models`, below), whether a shown "Linked from" section is folded (`gamma-backlinks-collapsed`; whether it is shown at all is the account's `gamma-backlinks`) and whether a page's "N pages inside" section is (`gamma-sub-pages-collapsed`, `subPagesCollapsed`; it shows whenever the page has sub-pages, [home_library.md](home_library.md#sub-pages)); outside `PREFS`, diagnostics tracing (`gamma-debug-log`), the papers this browser left showing their translation (`gamma-translated:<user>@<workspace>`, `pdf/translateRecall.js`, [translation.md](translation.md#a-paper-opened-again)) and the directories its conversations with a computer's agent began in, so a new one starts where the last did (`gamma-agent-dirs-used`, `chat/computer/usedDirs.js`, [local_agents.md](local_agents.md) "The strip") |
| Per account, profile | the account-wide `profile` prefs key (`/api/prefs/profile`, one JSON object keyed by preference name), every `PREFS` entry with scope `account`; each also keeps its `gamma-*` localStorage key as the instant-paint cache, and `gamma-profile-seen` keeps the profile as this browser last took it from an account or sent it, whichever account that was (which local value is this browser's own, "Reading & editing" below) | appearance (theme — the pre-paint script in `index.html` reads `gamma-theme`, resolves System to light or dark the way App.jsx's theme effect does and sets `data-theme` with its `data-scheme`, so the first frame has the right tokens ([ui-design.md](ui-design.md#tokens)) — flip page colors, the colour palette (`palette`, the swatches highlights, pens and text boxes offer)), the tours (whether they are suggested, `suggestTours`, and which the account has seen, `tourProgress`, written by the guide and shown nowhere, [onboarding.md](onboarding.md#storage)), the newest version the account has run (`helpSeenVersion`, written by Help's What's new and shown nowhere, [help.md](help.md#whats-new)), the interface language (`gamma-language`, read by `main.jsx` before the first render, [i18n.md](i18n.md)), reading and editing (imported annotations, the PDFs' page direction (`pdfFlow`), smooth wheel scrolling, whether a search on a page opens with its result lists (`searchDetailsPaper`, which the search panel's own toggle sets), how a replaced PDF's highlights, and a changed text file's ranges, are matched — `relocateMinMatch` and `relocateExactChars`, which the server's highlight run also reads from the profile as it starts ([highlight_relocation.md](highlight_relocation.md#the-thresholds))), handwriting (the habits `gamma-ink-draw-hold`, `gamma-ink-scribble-erase`, `gamma-ink-eraser-return` and `gamma-ink-eraser-filter`, the tool strip's presets `gamma-ink-tools`, and the Shapes tool's kind and fill `gamma-ink-shape-kind` and `gamma-ink-shape-fill`), translation (language, selection translation, effort, speed, parallel requests, whether translations are kept, `translateKeep`; the viewer's button is the strip's translate mode), the Enter key, library display and PDF fetching, the topbar's buttons, the page header's and the viewer's side strip (`topbar`, `pageHeader`, `viewerTools`: their order, and where each item shows, [below](#bars-order-and-modes); `pageHeader` is `{}` until it is first set, and while it is the released builds' Export button switch, `pageExportButton`, decides whether Export starts hidden, [import_export.md](import_export.md#the-export-dialog)), the text highlighters (`highlightPresets`, [Text highlighters](#text-highlighters)) and the released builds' highlighter colour, which only seeds the first (`highlighterColor`), chat behaviour (tools switch, per-kind tool permissions, reasoning effort and speed — `chatEffort`, `chatSpeed`, which the composer's model chip sets, with no row; the Chat pane's Sending section's tag holds them — the login connection check, tool limits, area picture clearing), a comment field's *Send to {agent}* tick as the person left it last (`commentSendTo`, which the tick itself sets, with no row; Sending's tag holds it too, [comments.md](comments.md) "Sent to an agent"), context budgets, prompts, keyboard shortcuts (`keybindings`: command id → chord or null, [hotkeys.md](hotkeys.md)), citations (the style, its language and Quick Copy's format, `citationStyle`, `citationLocale`, `quickCopyFormat`; the styles the account added are rows of the server's users.db, not the profile, [citations.md](citations.md#settings--citations-and-the-style-store)) |
| Session only | React state, nothing stored | the Ctrl+scroll text size of the notes list and the chat transcript (`useTextScale` in [Widgets.jsx](../../frontend/src/shared/ui/Widgets.jsx)) — resets on reload |
| Per account, synced | `/api/prefs/{key}` (small JSON KV: the account-wide keys in `users.db` `user_prefs`, the others in the workspace's `pages.db` `workspace_prefs`, [user_db.md](user_db.md)) | per account AND workspace, kept in that workspace and left out of its exports and backups: open tabs (`open-tabs`, with their groups, [strip_groups.md](strip_groups.md#where-it-is-kept)), the recently-viewed queue (`recent-views`), reading positions (`read-pos`) — they name one workspace's pages (pins are no pref: a pinned page or folder carries `properties.pinned` on its block, [home_library.md](home_library.md) "Pinned"); account-wide: the preference profile (`profile`, previous row) and the AI review mode (`ai-review`, `true` for Reviewing, set from the page header's Editing / Reviewing / Reading switch, never synced to Gamma Cloud, [ai.md](ai.md#reviewing-changes); Reading is one page's, stored apart in the workspace's `page_reading`, [ai.md](ai.md#reading-a-page)). Server wins on load, localStorage (keyed `user@workspace`) is the instant-paint cache. The recents-card cover thumbnails are workspace data, through their own `/api/page-snaps` store (`page_snaps` in the workspace's `data.db` — over the prefs size cap) |
| Per account, seen notices | the account-wide `notices-seen` prefs key (`db.NOTICES_SEEN_PREF_KEY`), `{notice id: fingerprint}`, written only by `POST /api/notices/{id}/seen` (below, "Notices") | which release and which log error the account has already looked at |
| Per account, done reminders | `users.db` `reminders_done`, a row per dismissed reminder (its key, the workspace it was last found in, when), written by `POST /api/reminders/done` and kept while the reminder exists ([mentions.md](mentions.md) "Reminders"); no pref, as there may be thousands (the `reminders-done` prefs key held them before migration step 39) | which of the account's reminders it has dismissed, in every browser |
| Per account, server-only | AI provider entries (keys/OAuth tokens) under the reserved `ai-settings` prefs key (account-wide), managed via `/api/ai/providers*`; the browser only ever sees a masked hint. The server's shared entries (next row) are listed after them read-only. Machine-translation keys live the same way under the reserved `translate-engines` key (`/api/translate/engines*`, [translation.md](translation.md)), and the online search settings under the reserved `search-services` key (`/api/ai/search-services*`, [ai_tools.md](ai_tools.md) "search_web"), and the connected Zotero account with its sealed API key under the reserved `zotero-account` key (`/api/zotero/account`, [zotero_sync.md](zotero_sync.md#accounts-and-access)), and the account's own skills under the reserved `skills` key (`/api/ai/skills*`, never synced to Gamma Cloud, [skills.md](skills.md#storage)), and the model each task uses under the reserved `ai-models` key (`/api/ai/models`, written by `/api/ai/models/roles` and `/import`, never synced to Gamma Cloud, [ai.md](ai.md#models-for-each-task)) | API keys, ChatGPT OAuth, Google / Youdao translation keys, the web search engine with Brave / Tavily / SearXNG / OpenAlex settings, the account's skills, the chat, metadata, translation and handwriting models and the favorite models |
| Per workspace | `workspaces` / `workspace_members` in `users.db`, via `/api/workspaces*` ([workspaces.md](workspaces.md)) | name, kind (personal / shared), members and roles, access (private / public + the public role) and a shared workspace's own quota (admins), the account's default workspace, which workspace this tab works in (`?ws=` in the URL, `gamma-last-ws:<user>` remembers the last one) |
| Server-wide (admin) | `settings` KV in `users.db` via `GET/PUT /api/admin/settings`, plus nullable per-user override columns; the shared AI entries under the `ai_providers` key via `/api/admin/ai-providers*` (keys encrypted with the data directory's key, like the cloud client secret) | default storage quota, public URL, cloud sign-in (and whether this server is the share host), how long guest workspaces last (`guest_ttl_hours`) and demo mode (`demo_mode`, [guests.md](guests.md)), shared AI provider entries, whether guests may use them and the shared AI allowance per account / per guest, the server options (the `options` key, `gamma/server_options.py`, among them the text recognition's `ocr`, `ocr_auto` and `ocr_workers`), the off-site copies (the `offsite` key via `/api/admin/offsite`, its secret key encrypted the same way), the cloud connections (the `gdrive` and `onedrive` keys via `/api/admin/clouds/<store>`, their refresh tokens encrypted the same way), the network proxy (the `proxy` key via `/api/admin/proxy`, its password encrypted the same way, [network_proxy.md](network_proxy.md)), a hosted container's last plan answer (`hosted_limits`, written only by the sync, [cloud_accounts.md](cloud_accounts.md) "Hosted containers") and the time of its last write (`hosted_last_write`, saved by the sync) |

Adding a preference = one entry in `PREFS` (key, scope, default, and a codec
if the value needs validation) plus a control in the matching settings pane;
`useAppPrefs()` ([prefs.js](../../frontend/src/app/prefs.js)) turns every
entry into state and a setter. Don't scatter `usePersistedState` calls
through App.jsx. Pick `account` unless the value only makes sense on this
device or names something that exists only on this server.

The profile syncs through `useProfileSync` in prefs.js. On sign-in the
server copy wins; an account without one is seeded from this browser.
The first screen does not wait for it: `/api/session` carries the
profile's `theme` and `language`, which `main.jsx` puts on as the session
lands (`app/boot.js`), so a browser new to the account draws in its theme
and language from the start ([i18n.md](i18n.md)); a theme or language this
app does not know (one a newer server synced through Gamma Cloud) is not
applied, as the profile's codecs drop it. The first load then reads the
profile with the other synced keys (open tabs, recents, reading positions,
the AI key) in one request, `GET /api/prefs?keys=`, sent right behind the
library listing (`preloadPrefs`); later reads ask for one key. An account
whose profile syncs through Gamma Cloud gets its profile from a read of its
own, after that answer: reading it may wait on the sync, which would hold
the open tabs and the reading positions back with it.
Entries are validated with the same codecs as localStorage, so unknown names
and bad values are dropped and a partial profile applies what it has.
A change is pushed one second after it settles (a slider sends one request)
as a `PATCH /api/prefs/profile` carrying only the entries that changed since
the copy this tab last saw. A tab's stale value of another entry therefore
never undoes a change synced in meanwhile. A pending push is flushed when
the page is hidden or goes away (with `keepalive` when the page's keepalive
room allows, at its normal priority: [collab.md](collab.md) "Keepalive"), focus pulls
at most every 15 seconds, and nothing is pushed before the first load
succeeds. Signed-out visitors, guests and share views work from
localStorage alone.

The profile carries no secrets; the provider entries and the active key
never join it. An account linked to Gamma Cloud carries it to every Gamma
server it signs in to, VS Code style: merged preference by preference
against the copy both sides last agreed on. The merge runs on a cloud
sign-in, when a browser reads the profile (at most once a minute), a few
seconds after a change and every hour. A first sync of two different copies
opens a dialog asking Fetch from cloud / Push to cloud; Settings → Account &
sync → Settings sync has one Sync now button (`gamma/cloud_sync.py`,
[cloud_accounts.md](cloud_accounts.md)). `PUT /api/prefs/profile`
(whole-object replace, kept for scripts and tests) requires an object. Both
share the prefs cap of 64 KB, enough for four long custom prompts. The
migration that folded the old `appearance` key into the profile is below
the upgrade floor now (`MIN_UPGRADABLE` in `gamma/migrations.py`).

Each account section's tag shows where its own settings stand. A section
names the preferences it holds: `Section`'s `prefs`, taken pane by pane
from `SECTION_PREFS` in
[settings/sectionPrefs.js](../../frontend/src/settings/sectionPrefs.js).
`accountPrefs` there throws on a name that is not an account-scoped entry
of `PREFS`. `tests/sectionPrefs.test.mjs` checks the table against `PREFS`
and against every `scope="account"` in the panes' sources, and that every
account preference is held by a section. A pane whose one account list
has no section head (Keyboard) puts the tag in its bar, a bare `ScopeTag`
with the same `scope` and `prefs`, which the test reads as well. A browser preference inside an
account section carries its own tag on its row (`Row`'s `scope="browser"`).
Speech to text and its Spoken language do so in AI → Models › What each
task uses, whose other rows are the account's task models, kept on the
server rather than in the profile ([ai.md](ai.md#models-for-each-task)).

`useProfileSync` returns its overall state (signed-out / loading
/ loaded / pending / pushing / failed) and, as sets of preference names:
`pending` (the value differs from the copy the server last confirmed),
`inflight` (sent in the PATCH now on its way), `failed` (a push of exactly
this value failed; changing it again makes it pending) and `awaitingCloud`
(pushed since Gamma Cloud last reported the profile synced). The dialog
adds `GET /api/auth/cloud/sync-status`, which is account-wide and polled
while the dialog is open (every 15 seconds, 6 seconds while the server's
push to Gamma Cloud is due, and again once a local change is saved), and
passes both through `SettingsSyncContext`. Every answer also goes to the
hook's `noteCloud`, which clears `awaitingCloud` once the cloud reports
synced at a time after the last push (the PATCH's `updated_at`).
`profileSyncState(local, cloud, names)` in
[settings/syncState.js](../../frontend/src/settings/syncState.js) reads
them for one section, first rule that applies:

| state | tag | hover |
|---|---|---|
| signed out, guest, share view | monitor + browser | kept in this browser only |
| one of the section's names pending or in flight | spinning refresh + saving | saving these settings to your account |
| one of them failed to save on this server | warning + not saved, in red | the error |
| first load, or the server has not answered yet | person + account | "Saved to your account." |
| no Gamma Cloud identity (or its grant is gone) | person + account | "Saved to your account on this server." |
| a first sync waits for the person's choice | warning + not synced | "Saved on this server. Not synced with Gamma Cloud until you choose which settings to keep, in Account & sync." |
| one of them awaiting the cloud, and the cloud failed | warning + not synced, in red | the cloud's error |
| otherwise, linked | cloud + account | "Synced with Gamma Cloud at {time}" |

So changing the Enter key spins only Reading & editing › Notes, for the second the
change settles plus its PATCH (and at least 700 ms, so a quick save is seen
rather than flickered). The server's acceptance is the commit: its own
push to Gamma Cloud is coalesced (5 s) and retried by the hourly check. The
tag never waits on it; it shows only a failure of that hop, never the
cloud's pending state. A cloud error from before any change this session
shows on no section. The Account pane's Settings sync row says it instead
(`CloudSyncRow` in `settings/SettingsCloudSignIn.jsx`, under the Gamma
Cloud row; its hint is `cloudSyncHint` in `settings/syncState.js`: "Synced
with Gamma Cloud at 14:37" / "Not synced: <error>"). The row's one Sync now
button opens the Fetch from cloud / Push to cloud dialog while a first sync
waits. Browser sections always show the monitor and "browser".

Every section of preferences says where they live, at rest too, a muted
icon and a word in the small caption size: an account section shows a
person and *account* (saved here, or before the first answer) or a cloud
and *account* once synced with Gamma Cloud, as a browser section shows
the monitor and *browser*. In their place it says what is happening to
them: *saving* while it spins (held at least 700 ms, `spinningTag`),
*not saved* or *not synced* when something went wrong. Its sentence is
its hover `title` and its `aria-label` ("Account setting. Saving these
settings to your account."); `data-sync` (the state) and `data-scope`
say the same for tests.

The last open page and its viewer layout (the zoom, whether the PDF is closed
and whether Notes shows) use `app/sessionState.js`, separately from synced
preferences; the PDF page a paper was last read at is the synced `read-pos`
preference. The session's key is `gamma-session:<user>@<workspace>`, and
nothing reads a key without the account, so another account that used the
browser never sees it. Reads wait for workspace selection; changing scope
cancels pending saves. Saves are debounced (300 ms) and written early on
`pagehide` and on going hidden (Firefox can stop a `pagehide` listener), so a
reload or a close right after a change (closing the notes window, say) keeps
it.

## Automatic backups

Settings → Backups lists its backup tasks under **Automatic backups**, after
Saved snapshots (`BackupTasks.jsx`). A task names the workspaces it backs up
(all the account owns, or a chosen set), what it backs up (Everything or
Databases only), a schedule and a retention rule. Several tasks may cover
one workspace. Add task's title says when tasks run: while the server is
on, a missed run catching up once and a failed one retrying after an hour.

The editor (a `SubDialog`) picks the workspaces in the `WorkspacePicker`
checklist the integrations use ("All I own, and those made later", then
each workspace the account owns; one it no longer owns stays listed as
"Unavailable workspace" until it is unticked, since the server refuses it)
and the contents with the words Back up uses (Everything, Databases
only). A new task is on; pausing one is its row's switch. The schedule
offers Hourly, Daily, Weekly (chosen weekdays), Monthly (a day of the
month) and a five-field cron expression. The stored cron is always UTC,
the time the server runs it in. Daily and Weekly times are entered in the
browser's own time ("Time (your time, PDT)", with "= 10:00 AM UTC" under
the box), and so is Hourly's minute. Hour and weekday convert together with
the browser's current offset
([settings/backupSchedule.js](../../frontend/src/settings/backupSchedule.js),
`tests/backupSchedule.test.mjs`). In a zone with daylight saving time the
editor says the run moves an hour when the clocks change. Monthly schedules
and cron expressions stay in UTC (a day of the month cannot cross a month's
end). The next three runs are previewed in the browser's time zone.
Retention is an age (days, weeks or 30-day months) or a snapshot count per
workspace. Only that task's snapshots expire, after a successful run; the
newest is always kept. Deleting a task keeps its snapshots.

The server bounds what tasks can pile up. A schedule runs at most once an
hour (the schedule preview refuses a cron with two minute values).
Retention is at most 90 days or 90 snapshots (the editor's box stops
there). An account keeps at most five tasks (at five, Add task and Duplicate
are disabled and a line under the rows says so), and a run is refused while the
disk has less than 1 GB free. A refused run shows its reason under its row and
raises the `backup-failed` notice ([workspaces.md](workspaces.md) "Export
and backups").

Each task is one row in the section's card: its last run's state as a dot
where a row's glyph goes, in the icon slot on its name's line (its one
mark, named for a screen reader; the words on the card's text line), its
name, then what it does ("Daily at 3:00 AM PST (11:00 AM UTC) · All
workspaces I own · Everything · keeps 30 days · copies to the bucket", the
schedule in your time with its UTC form, said as every time in the pane
is: snapshotTimeline.js `fmtTimeOfDay` beside `fmtWhen`), then its runs:
the next, its day named as the timeline names its days ("Next today at
3:00 AM PST", "Next tomorrow at …", else "Next Nov 30, 3:00 AM PST":
`fmtNext`; Queued or Paused) and the last, the
state as a word in its colour (Not run yet, Queued, Running, Finished,
Failed), when it started, and for a finished run what it made, from the task's
`last_result` ("2 snapshots · 14.2 MB · 3.1s · in the bucket"). Its
snapshots are a link (accent) that selects the newest of them in Saved
snapshots, clearing that workspace's filters so it shows, whose detail leads
back to the task's row (`focusTask`). The Enabled
switch (its title: a paused task can still be run by hand) and the ⋯ menu
(Run now, Edit task, Duplicate task, Delete task) end the row; a failed
run's reason is a `FormNotice` under it, with its next attempt.

`GET/POST /api/backup-tasks`, `PUT/DELETE /api/backup-tasks/{id}`,
`POST /api/backup-tasks/{id}/run` and `POST /api/backup-tasks/preview`.
Guests and integration tokens cannot manage tasks. While a task runs, it also
shows as a read-only row in Background tasks ([tasks.md](tasks.md)).

Runtime and storage: [docs/dev/workspaces.md](workspaces.md#export-and-backups).

### Snapshots and restores as background jobs

The pane's saved snapshots are taken and restored as background jobs
([tasks.md](tasks.md)): Back up, for the workspace shown or for every
workspace the account owns, starts a `snapshot` job (one job for all of
them), and Restore → Replace… or Merge… starts a
`restore-snapshot` job. The pane never waits on the request. A job holding
the workspace shown tops its timeline on a turning dot with its progress
(`TaskBlock`), and the workspace takes no second one, nor a restore, while
its option in the selector shows a spinner; a workspace being deleted
(`workspace-delete`) counts as one. A job over several workspaces (Back up
all) and every Restore all…, however many it brings back (snapshotTimeline.js
`paneJob`), shows its progress once, under the Saved snapshots rule, and
only its name on a timeline. Its lists reload once the job ends,
wherever the job was started, and a deleted workspace leaves the pane. A
restore into the open workspace reloads the tab that started it.
Settings → Server's server backups work the same way (`server-backup`).
A snapshot's Download saves it under the name the listing gives it
(`filename`, its download's Content-Disposition,
`gamma-backup-<workspace>-<name>.zip`), so a host that saves files
([android.md](android.md) "Saving files") names it as a browser does.
Settings → Workspaces, a row's ⋯ menu under Data, exports a workspace (a `workspace-export` job
whose zip downloads by itself once ready) and merges or restores a zip into
one (a `restore` job over the uploaded file); Export all is one
`workspace-export` job.

## Notices: the red dot

Something that wants a look once — a newer Gamma release, errors in the
server log — is a *notice* (`gamma/notices.py`): `{id, fingerprint, tone,
pane, title, message, params}`, where `pane` is the Settings pane that shows
it and `fingerprint` names what changed (the release version; the server
start time plus the newest error's seq). The sentence travels as `message`,
a stable English template that is also the key of the frontend's catalog,
plus its `params`; `title` is the same sentence filled in, for API readers.
A source builds its notice with `notice(id, fingerprint, tone, pane,
message, **params)`, and every message is listed in `NOTICE_MESSAGES`
(`app/notices.js`, whose node test reads notices.py to keep the two lists
equal), so each one has its translation. "Resolved" means the account has seen
that fingerprint, kept in the `notices-seen` pref; a new release or a fresh
error changes the fingerprint and the notice is back by itself. Nothing is
dismissed for good, and nothing is per browser.

Sources are functions `fn(user_id)` (the account's id) registered with `@source` in
`gamma/notices.py`; each returns a Notice, a list of them (`for_user`
flattens it) or None, and must be a cached,
in-memory or small database read, because `GET /api/notices` runs them on
every poll. Admin-only sources are skipped for members; guests, share views
and integration tokens get an empty list. The sources:

| id | who | pane | tone | fires when | fingerprint |
|---|---|---|---|---|---|
| `update` | admins | Server | warn | a newer GitHub release than this build, or for a `-dev` Docker build a newer build of its branch (`version.check`, six-hour cache; the endpoint is sync on purpose); never in a Microsoft Store install (`GAMMA_UPDATES=store`), where the Store delivers it days later, nor in the Mac App Store build (`mas`) or the server inside the iPad and Android apps (`app`, which `backend/gamma_mobile.py` sets), which their store or app updates and whose server does not check (`GAMMA_UPDATE_CHECK=off`) | the newer version |
| `log-errors` | admins | Server | error | an error was logged since the last look (`logbuf.last_seq("error")`) | server start time + the newest error's seq |
| `db-damage` | admins | Server | error | the latest integrity check of a database file failed — a snapshot's copy, or Server › Data safety › Check databases (`integrity.failures()`, one small JSON file) | a digest of the damaged files and when each was found; a file that passes a later check drops out |
| `backup-failed` | everyone | Backups | error | a backup task of the account is in state `failed` (`backup_schedule.list_tasks`) | each failed task's id + its last run |
| `mirror-conflicts` | everyone | Workspaces | warn | a clone the account owns has open sync conflicts (`sync_engine.open_conflict_mark`) | a digest of, per clone, the count + the newest conflict id — resolving old ones never brings it back; a digest, so any number of clones fits the fingerprint's 200 characters |
| `zotero-conflicts` | everyone | Workspaces | warn | a Zotero link the account owns has open sync conflicts ([zotero_sync.md](zotero_sync.md#conflicts-and-the-log)) | per link, as `mirror-conflicts` |
| `publish-conflicts` | everyone | Account | warn | a workspace publishing pages to Gamma Cloud has open sync conflicts | per publication, as `mirror-conflicts` |
| `cloud-sync` | everyone | Account | warn | the account's Gamma Cloud sync is in its `error` state (`cloud_sync.profile_status`) | the failure's timestamp |
| `cloud-sync-choice` | everyone | Account | warn | the first settings sync with Gamma Cloud found two different copies and waits for Fetch from cloud / Push to cloud (state `choose`) | constant: seen once |
| `cloud-link` | everyone | Account | info | cloud sign-in works here (on, and not waiting for Connect) and the account has no Gamma Cloud identity (`cloud_auth.status_of`); not on the share host. The Account pane's Gamma Cloud row says what linking gives and links it | constant: seen once |
| `cloud-setup` | admins | Users | info | cloud sign-in is off, or on but the server still has to be connected (`cloud_auth.needs_connect`); its link lands on Users' Sign in with Gamma Cloud switch | `off` / `connect`, so each state is seen once |
| `join-requests` | admins | Users | info | Gamma Cloud accounts ask to join this server (`join_requests.waiting`: the waiting requests, [cloud_accounts.md](cloud_accounts.md) "Requests to join"); Users › Waiting to join lists them | when the newest waiting one was made: a new request brings it back, a decided one does not |
| `reports` | admins | Users | info | open reports someone other than this admin made here (`reports.waiting`; [api.md](api.md) "Reports"); Users › Reports lists them, its link landing on the open ones | the newest open one: a new report brings it back, a resolved one does not |
| `ai-model-chat`, `ai-model-metadata`, `ai-model-translate`, `ai-model-ink` | everyone | AI (Models) | warn | that task's model pick is no longer offered (its connection removed, the model unpicked, a shared entry that no longer admits the account): the task runs on the chat model meanwhile ([ai.md](ai.md#models-for-each-task)); action "Choose model". One source, `ai_model_missing`, returns them as a list: it reads the pref, and builds the registry only when a task has a pick, without renewing a sign-in (`ai_settings.model_roles`) | the pick, so each pick that went missing is seen once |
| `free-translate` | everyone who met the failures | Translation | warn | Microsoft's free translation service failed `FREE_ALERT_AFTER` (3) times in a row, in memory (`translate_engines.free_failing`); one success ends it, and the Microsoft row names the error | the streak's start time |
| `hosted` | admins (grace), everyone (read-only) | Server for admins, Account for members | warn / error | a hosted container's cached plan answer (`hosted.limits`, from memory) is in `grace` (admins only; names `grace_until`) or read-only (everyone) — [cloud_accounts.md](cloud_accounts.md) "Hosted containers" | the status and since when it holds (`status_since`), so each episode is seen once |
| `storage` | everyone | Account | warn / error | personal storage past 90 % of the quota / full; only computed for an account under a quota, and the upload walk is remembered ten minutes (`notices.forget_usage`) | `90` / `full` |

Warnings in the log are deliberately not a notice (too noisy for a dot).

The frontend: `app/useNotices.js` (one instance in App.jsx) polls every
five minutes and on window focus, and `app/notices.js` (pure,
`tests/notices.test.mjs`) folds the list into the strongest `tone`, the
strongest tone per `pane`, and `firstPane`. The `.noticeDot` (red; accent
for an `info` notice) sits on the account button, after the account menu's
"Settings…", and after each dotted pane's sidebar button. The account
button's hover title counts the notices ("Account & settings — 1 notice";
its accessible name stays "Account & settings"), and the account menu shows
one tinted row per notice under the identity card (itself a button into
Account & sync): `noticeText` (the
message translated with its params, or the server's title for a message
this build does not know) and a link (`noticeAction`, "Review storage →")
that opens the notice's pane (`noticeTarget`), at the section it is about
when there is one: a section entry point of `settingsNavigation.js`
(`updates`, Server at This server's Latest version; `log-errors` → `server-log`, Server at its Log
filtered to the errors; `db-damage` → `databases`, Server at Check
databases; `storage`, Account & sync at Storage; `cloud-link`, `cloud-sync`
and `cloud-sync-choice` → `cloud`, at Gamma Cloud; `publish-conflicts` →
`publishing`, at Publishing; `cloud-setup`, Users at the Sign in with Gamma
Cloud switch; `join-requests`, at Waiting to join; `reports`, at Reports on
the open ones; `backup-failed` → `backup-tasks`, Backups at Automatic
backups, where the failed run's reason is under its row; `mirror-conflicts`
and `zotero-conflicts` → `synced-workspaces`, Workspaces at its list
showing the synced rows, whose Conflicts button counts them). The notice's
`pane` stays what its dot and its ack go by.
"Settings…" opens on `firstPane`, else on
Account & sync (as Ctrl+, does; Appearance when the account pane is not
shown); every other opener keeps its pane. Showing a pane calls
`markSeen(pane)`: its notices leave the list at once and each ack is posted
to `POST /api/notices/{id}/seen`, so other tabs and browsers agree on their
next poll. The browser flow is the last step of `e2e/scenarios/settings.mjs`,
with a faked feed and real acks.

## The Settings dialog

One dialog, one sidebar
([SettingsDialog.jsx](../../frontend/src/settings/SettingsDialog.jsx), which
holds the rail, the search results and the cloud sync status; each pane is a
module of its own, `Settings<Pane>.jsx`, named in its paragraph below). On
top sits the account card (`NavAccountCard`: avatar initial, name, "Account
· 4 KB used" and the storage bar: the account's own storage, from `GET
/api/workspaces/mine`, read through the dialog's store each time it opens,
the number Account & sync › Storage breaks down).
It opens the account pane, whose name "Account & sync" is its accessible
name, and carries that pane's notice dot. Four captioned groups follow:
`PREFERENCE_NAV` (Preferences), `AI_NAV` (AI), `LIBRARY_NAV` (Library) and
`ADMIN_NAV` (Administration). Administration renders only for admins, since
it changes the server for everyone; its caption says so, without a tag.
Local agents, in the AI group, shows only where it has something to list
("AI" below).
`HELP_NAV`, Help & diagnostics, is pinned to the rail's bottom. Every pane
is one click from any other; the one page below a pane is a workspace's
Manage page, whose breadcrumb leads back. Every pane's head
(`PaneHead`) says its rail label (a line of context under it is a
fragment without a closing period, as a hint is), the same icon and the
same words
(Keyboard, Maintenance, Tools & permissions; the e2e harness's
`settingsPane(name)` opens a pane by it). The dialog draws the head of the
panes that live in it (Citations, Language & translation, Local agents,
Models, Usage); the others draw their own. Pane ids never change with a
label (`tools` is Tools & permissions): notices, tours, `?settings=` links
and `openSettings` callers name them.

The dialog is `min(1080 px × Interface size, the window less 32 px)` wide
and `min(800 px × Interface size, the window less 48 px)` tall. The pane is
a size container (`container: settings-pane / inline-size`): its rows stack
by the pane's own width (`@container settings-pane (max-width: 36rem)`, a
size that grows with the Interface size, since `rem` follows it), so a big
Interface size or a narrow window stacks them alike. A stacked row puts
its control under its text, from the text's column (from the row's start
when it has no icon), a `Segmented` too; a switch stays beside its words,
and so does a lone small button (`Row` marks it `btnRow`: Report…, Open,
Edit…), in a column of at most half the row, so a card on a phone is not
three times as tall for one short button.
The dialog's own layout stays on the window: a narrower rail at 820 px,
the phone's at 620 px. The same rows outside the dialog (the share
popover, a page's dialogs) stack by the window at 820 px, by the same
rules (`:not(.settingsPane *)`), which never reach the pane's rows. The pane's content keeps a readable column:
past `--set-pane-max` (800 px × Interface size) its side padding grows
rather than its cards.

In the panes a `Section` is a card: its label above in the shared label
style (`--fs-xs`, 600, `--text-secondary`), its tag and action at the
label line's right end, every header one height (`--ctl-btn-sm`), then its
rows in one rounded card (`.setGroup`: `--radius-lg`, a 1 px
`--border-subtle` edge, the `--bg-block` fill, which differs from the
pane's `--bg-surface` in every theme). Hairlines divide the rows, starting
at their text. A row anywhere in a card, a widget's own rows too, takes
the shared hover fill under the pointer, edge to edge in the card (its
corners the card's where it is the first or last row), and its icon has
no tile, only a muted glyph a step brighter under the pointer
(Appearance's and Toolbars' rows keep no fill). A list of rows that reads as one card's is
`setRows` (a `ScrollBox`'s content is), whose rows, a `ListMotion`'s
among them, get the card's padding and hairlines too. A note, a caption
or a table in a card keeps the rows' inset; a list's box (a `ScrollBox`,
a log) placed in a card is the card's own list, without a frame of its
own, a hairline from what is before and after it. A Danger zone is the
card with a red edge and a red label. Outside the dialog (the share
popover, the MCP consent page, the standby page, every editor dialog, a
`SubDialog` opened from a pane included) a `Section` keeps its flat look,
a label and a hairline rule over its rows ("Settings primitives").

Search results lie over the pane (`.settingsSearchLayer`), which stays
mounted under them, hidden and inert: typing never unmounts a draft, so it
never asks about one. Picking a result, or Enter on the first, navigates:
staying on the pane shown asks nothing, leaving it asks first. Escape
clears the query, then closes. Staying on the pane also keeps the name
App opened it by (`skills`, `shared-ai`…): renaming it to the pane's own
id would run what App keys on the name, such as Chat's prompt drafts
starting over, without the question.

A pane reaches the rest of the dialog through `useSettingsNav()`
([settingsNav.js](../../frontend/src/settings/settingsNav.js)):
`go(paneId, label, intent)` opens the pane (a section entry point's name
too, `topbar`, `skills`…), or stays on it, and focuses the element whose
`data-setting` is `label`, the same navigation as the rail's, draft
question included. Where a jump lands (`landOn`: a `go`, a search result,
a `PaneIndex` chip) the element takes the focus without a ring and a mark
that holds a moment and fades (`[data-landed]`, a tint and an inset edge
inside the card; a section header, which stands on the column's edges
with its title on S0, takes it round itself a little outside, a
`::before`, so the title keeps its line; gone at once under reduced
motion), so it reads as "you
are here", not as a field waiting for input; `has(paneId)` says whether this person is offered the
pane; `pane` is the one shown. `intent` goes to the target's
`useJumpIntent(label, onIntent)`, once, as the target first mounts or at
once when it is shown: Server's Log tile opens the log filtered to what
it counts, and Help & diagnostics' Server log row opens it unfiltered. A
target drawn only once something unfolds opens for its jump through
`useJumpTo(labels, onArrive)`, which runs once when a jump, a search
result's or a `go`, arrives for one of `labels`, intent or not: Tools &
permissions' Each tool for a permission's row, Chat's prompt
accordion for a prompt. It
replaced the one-off props Account (`onServer`), Workspaces (`onServer`,
`onAccount`) and Server (`onBucket`) took: Set up in Account & sync's Cloud
account row (the `cloud-setup` entry point, Users at Sign in with Gamma
Cloud), a Zotero link's
Reconnect (Workspaces at Zotero) and Server › Data safety's Off-site copies
(Backups at Backup destinations) call `go`.

On a phone (620 px or less) the dialog is full screen and the rail is the
category index. Settings opened without naming a pane (the account menu's
*Settings…* with no notice, Ctrl+,: the `home` entry point of
`settingsNavigation.js`, which resolves to Account & sync) shows the index
first; a pane named by a notice, a link or an entry
point opens straight on it. The index marks no pane current, since none
is shown, and scrolls as one list, Help & diagnostics at its end after the
groups; each row ends in a muted ›, since it drills into its pane, and
the rail's hover fill is a pointer's only (`@media (hover: hover)`), so
the row last tapped is not left looking chosen. A pane's *‹ Settings* button (named "Back to
Settings") returns to the index, the pane staying mounted under it, so its
edits wait; a search typed on the index shows its results in its place.

A pane holds one subject, so a person looking for a setting guesses its
pane from its name: how things look (Appearance) apart from what the bars
offer (Toolbars); papers and notes (Reading & editing) apart from the pen
(Handwriting); the agents on the account's computers (Local agents) apart
from the models and the AI services that supply them (Models), and both
apart from what the calls used (Usage); the server's people and who may come in (Users)
apart from the machine itself (Server); help apart from what it is about
(tours sit in Help & diagnostics). A new setting goes into the pane whose
subject it is, not the one with room. The rail is 224 px at 100 % (180 px
at 820 px, its padding narrower) and never narrower than its longest
label, which never wraps (`min-width: min-content`: "Language &
translation" is one line with a scrollbar beside it, and in any
language); the account card's name gives way instead (`contain:
inline-size`). Its rows are 25.5 px. The groups' rows touch
and their captions sit 4 px apart, so an admin's twenty panes fit the
dialog's full height. On a shorter window
anyone's may not fit: then the groups scroll between the
account card and Help, which stay where they are (`.settingsNavList`, a
thin scrollbar).
Panes carry no explanatory subtitle, but for two whose name says little
of what they hold: Integrations and Backups
([research/settings-layout.md](../research/settings-layout.md) "Weighed and
left"). Elsewhere a section's tag at its label line's right end
(`Section`'s `scope` prop, matching the settings' scope in `PREFS`: the
monitor and "browser" for this device's, a person or a cloud and
"account" for the account's, above) says where a setting lives, a row's short hint what it does, and the
hover `title` the rest.

The account card:

- **Account & sync** (pane id `account`,
  [SettingsAccount.jsx](../../frontend/src/settings/SettingsAccount.jsx),
  `account.css`), where Settings opens: a profile page. Its head is the
  person, a card of one media row on the grid's lines: the rail card's
  initial avatar on S1, the name with an `admin` or `guest` tag and one
  line on how the account signs in on S2m. The name takes the tile
  value's size (17/24/600), not a row label's, since it is the pane's
  subject, which the rail card and a person's list rows show at 14
  ("Signs in to
  {host} with a password", or, linked, "Signs in here, or through Gamma
  Cloud as {name}"; a guest's says when it is deleted, `guestExpiryLabel`,
  the exact time on hover). An admin's head ends in *Manage in Users* (in
  a narrow pane under the text, a link of the name's), which opens Users
  at Accounts searched for this account (`go("users",
  "Accounts", {query})`): the admin's own rename, password and quota are
  edited there, among the others, so this pane reads nothing of Users'
  (no `/admin/users`, which measures every account's disk). Then:
  - **Storage**, the dialog's one storage view (the storage notice lands
    here): the account's own storage, its personal workspaces together
    (`GET /api/workspaces/mine` `account`, the number its quota bounds;
    not `/api/quota`, which answers for the open workspace's billing, a
    shared workspace having a quota of its own). `StorageBreakdown` draws
    "{used} of {quota}" and the percentage (amber past 80 %, red past 95 %,
    QuotaMeter's thresholds), or "{used} used" and *Unlimited*, then one
    bar of a slice per personal workspace the account owns over the
    quota's whole, largest first in the usage chart's series colours, five
    by name and the rest as "N more". With no quota the bar shows only
    where it splits two workspaces or more over what is used (one
    workspace over its own size would read as a full meter). Then the
    legend: each workspace a data line (`--layout-row-data`) with its size
    (*Empty* for one that holds nothing) and, beside the bar only, the
    swatch of its slice in the line's icon slot on S1, the name on S2
    (none for an empty one, its slot blank; with no bar no swatch and no
    slot, the names on S1, since squares keyed to nothing read as
    checkboxes), a button that fills from the card's edge to its edge on
    hover and leads to it in Workspaces
    (`go("workspaces", "Your workspaces", {manage: id})`: the list with
    the Manage page of the workspace the intent names open over it). A note counts
    the shared workspaces, which count against quotas of their own. The
    guest sees its one workspace here too.
  - **Gamma Cloud** (not for the guest, once `/auth/cloud/status` is in):
    the **Cloud account** row (`CloudIdentityRow` in SettingsCloudSignIn.jsx,
    below) and, linked, **Settings sync**.
  - **Publishing** (`PublishingSection` in SettingsMirrors.jsx), shown once
    the account is linked or a publication still has pages, since
    publishing needs the link: the workspaces that publish pages to Gamma
    Cloud, the count of pages, the state, Conflicts when any wait, a "more"
    menu with Sync now and Stop publishing all. Its search entry lands on
    Gamma Cloud, just above, which an account that cannot publish yet
    needs first.
  Clones, Zotero links and the Zotero connection are Workspaces', and the
  sync pill's place in the topbar is under Toolbars › Top bar.

Preferences:

- **Appearance** ([SettingsAppearance.jsx](../../frontend/src/settings/SettingsAppearance.jsx),
  its layout in `appearance.css`): how things look, in four sections.
  **Theme** (account scope, `theme`, `pdfDarkPage` and `pdfFollowTheme`): the eight themes
  as a gallery, four to a row (on a narrow pane still four, smaller, each
  preview over its name alone, the hint left to the tile's title, so the
  gallery takes two short rows and the next row shows on a phone's first
  screen), each a small window
  of the app in that theme (`ThemePreview` in `shared/illustrations/`: the
  chrome with its tab, a sidebar whose open item is lit, a page with a
  title, text, a highlight, a figure and a button), drawn under its
  theme's `data-theme` / `data-scheme` so it paints from that theme's own
  tokens, with its name and a one-line hint under it (`PictureChoices`
  with `columns={4}`, restyled inside `.themeGallery`, a media block of
  the card, 8 between its tiles). Under the gallery
  the **Dark PDF pages** row, a `Segmented` choice of Off, With theme and
  Always, whose icon is a page drawn light or dark as the viewer draws it
  now (`PdfPreview`: light, white or the paper of a theme that tints its
  pages; dark). With theme draws the pages dark while the theme on screen
  is dark: a pinned Dark or Gamma Dark, or System while this device is
  dark, followed live (App.jsx resolves the theme with
  `useSyncExternalStore` over `onSystemScheme` in `app/theme.js`, so the
  pages and the interface change in one frame). The choice is two flags:
  `pdfFollowTheme` for With theme, and `pdfDarkPage` for Off or Always,
  kept while With theme is on, so a Gamma from before With theme reads a
  choice it knows. Gamma Dark draws its pages dark whatever the choice, so
  under it the row shows Always and is fixed, hinted "Always dark in Gamma
  Dark"; the stored choice is left as it was for the next theme. **Colors** (account scope, `palette`,
  [shared/model/palette.js](../../frontend/src/shared/model/palette.js)
  `{groups, pickers}`) opens with what the colours are for: four rows,
  Text highlights (the selection bar and a highlight's recolour menu), Ink
  highlights and Ink pens (a tool strip preset's options row) and Text
  boxes, each choosing one group (`pickers`, a group id per picker; one
  naming a deleted group falls back to the picker's default group, else
  the first group with a colour, and `pickerColors` never comes back
  empty) in a `MenuSelect` whose button shows the group's first six
  swatches before its name and whose rows end in their own (`GroupDots`
  from `pdf/MarkTools.jsx`, the selection popup's group rows'); the
  button never outgrows its row, its name cut short first (a small phone
  at the largest interface size). The groups follow in the same card,
  under its sub-group caption (`setSubCaption`, *Color groups*, so a
  group's name is not taken for a picker's), as its rows (`Row wide`,
  `.appearanceGroup`): a palette glyph on S1, the
  name over its count on S2, Duplicate and Delete ending on E1 on the
  name's line (a narrow pane keeps them there), the swatches and the
  editor on a second line from S2 to E1; and the section's rule holds what acts on them: *Reset
  colors*, which puts the defaults back and says so in the pill with Undo
  (the palette back as it was), and *Add group*, one under the other
  where the line has no room for both. A group is `{id, name, colors: [{hex,
  alpha}]}`: its name (an inline text box at a row label's size, its edge
  shown while the pointer or the focus is in the group) with Duplicate and Delete (the
  pill's Undo brings a deleted group back), a line saying how many colours
  it holds, and "Not used" when no picker shows it (the rows above say
  which group each picker shows), its swatches
  drawn at their alpha and titled by their nearest colour name, and a "+"
  swatch. A selected swatch opens the editor under the group, one editor
  in the whole pane: the `ColorPicker` ([ui-design.md](ui-design.md), a
  saturation square, hue and alpha bars, a hex field that takes
  `#rrggbbaa`, an opacity field, 10–100%, and the eyedropper where the
  browser has one) with the colour's name, two notes (what the opacity
  does; highlights and strokes made already keep their colours) and
  Remove. Up to 12 groups of 24 colours, names up to 40 characters. The
  defaults are three groups: Highlight (the four light wash colours Gamma
  always had, at 0.65), Ink highlight (those four and the four more the
  tool strip's highlighters always offered, at 0.6) and Pen (the 14 dark
  ink colours, opaque). The pickers read the palette through
  `PaletteContext` (`shared/ui/paletteContext.js`): the selection popup
  and a highlight's recolour menu store the swatch at its alpha (a
  highlight's `properties.color` is `#rrggbbaa`, [api.md](api.md) "The
  highlight shape"; the alpha byte rounds half up on both sides,
  `palette.js` and the server's `gamma/colors.py` held to
  `tests/shared/colors.json`), a pen or highlighter preset takes the
  swatch's alpha as its own `opacity` ([handwriting.md](handwriting.md)),
  a text box takes the hex alone. A changed swatch is what the pickers
  offer from then on; stored highlights and strokes keep the colour they
  have. The first shape of the preference, `{wash, ink}`, still reads: it
  becomes the two default groups. A group's name, like a text
  highlighter's, is a `NameInput` (`SettingsPaneKit.jsx`): what is typed stays
  as typed, spaces and all, and is handed on trimmed when the field loses
  the focus or on Enter (an empty one keeps the old name, or with
  `allowEmpty` hands on ""; Escape puts it back), since the palette trims
  a name as it is set. **Library**: a live card as the home page's
  Recently viewed draws it (a figure named "Library card preview", no
  caption), centred on a stage in the home page's ground, a media block
  of the card from S1 to E1 (as the theme gallery is), and under it the
  Thumbnails, Folders and Labels switches, the card's
  rows, each its own search entry
  ([SettingsLibraryDisplay.jsx](../../frontend/src/settings/SettingsLibraryDisplay.jsx)),
  and last **Interface** (this browser's): the interface size (a
  `Stepper` named by its row), the status bar and Inbox notifications
  (`inboxSystemNotifications`). Where the browser has no notifications
  or blocks them for the site, that switch shows off and fixed, its line
  saying why; the permission is read again when the window comes back, so
  allowing them in the browser frees it.
- **Toolbars** (pane id `toolbars`,
  [SettingsToolbars.jsx](../../frontend/src/settings/SettingsToolbars.jsx)):
  what the bars offer, in which order and where, under the `PaneIndex`
  its head draws for its four sections. **Top bar**, **Page header** and
  **Viewer tools** are each a card of tiles dragged between where the
  bar shows them and where it hides them, under a read-only miniature of
  the bar, with Reset ([below](#bars-order-and-modes)). **Text
  highlighters** is drawn on the same editor: its tiles on the strip, the
  hidden ones as the tray, and the selected tile's editor
  ([below](#text-highlighters)). The `topbar`, `page-header`,
  `viewer-tools` and `highlighters` entry points open this pane at their
  sections, and `topbar:<id>`, `page-header:<id>` or `viewer-tools:<id>`
  (`settingsItem`) at an item's tile.
- **Reading & editing** ([SettingsReading.jsx](../../frontend/src/settings/SettingsReading.jsx)): how papers and notes behave, one section per
  subject, every one the account's. **Viewing PDFs**: **Page direction**
  (`pdfFlow`, a `Segmented` Down / Across, each choice drawn with its
  arrows, `MoveVerticalIcon` and `MoveHorizontalIcon`, beside the row's
  fixed `PagesIcon`; [pdf_loading.md](pdf_loading.md) "Pages that run
  across") and smooth wheel scrolling. The section also holds
  `searchDetailsPaper`, which has no row: whether a search on a page opens
  with its result lists is the search panel's own expand toggle, which
  stores the choice as it is pressed (`SearchPanel.jsx` `onDetailsChange`),
  so the next search opens the way the last was left; the home page always
  opens the full panel, since the compact find bar steps an open PDF's
  matches. **Opening & replacing PDFs** (one card, how a PDF comes in and
  how a replaced one's highlights find their text again):
  **Annotations inside a PDF** (`embAnnots`, a
  `Segmented` Keep in file / Remove from file: either way they become
  Gamma highlights, and the stored file keeps its own or is rewritten
  without them), open-access fallback, metadata auto-fetch and saving
  external PDFs, and in the desktop app alone *Add opened PDFs to the
  library* (`openAddsToLibrary`, off by default): off, a PDF the app opens
  from this computer is read where it lies, under *Opened files*, until
  Add to library… stores it; on, every PDF opened that way is stored in
  the library at once. The shell reads it from the account's profile on
  the server it opens the file on (`desktop/lib/systemFiles.js` `addsToLibrary`;
  [synced_vaults.md](synced_vaults.md#the-desktop-app)), so the row shows
  only where `IS_DESKTOP`. Its last row, **Highlight matching**
  (`relocateMinMatch` and `relocateExactChars`, in the same
  `SECTION_PREFS.reading["Opening & replacing PDFs"]`), is how the
  highlight run of a replaced PDF finds each highlight's text
  ([highlight_relocation.md](highlight_relocation.md#the-thresholds)),
  and, by the same two numbers, how a changed text file's run finds each
  range's ([Text files](highlight_relocation.md#text-files)): one
  slider (the shared `StopSlider`, its stops 50 to 100% by 5, a dot at
  the default 80%), how alike changed text must read to move, "Loosely"
  and "Exactly" at its ends and the percentage after it in one width
  (`reading.css`). A move writes `relocateMinMatch`
  (`stepClamped(50, 100, 5)`) and `relocateExactChars` with it, the
  shortest rough match on the line through the old presets
  (`settings/highlightMatching.js` `exactFor`: 2 characters for every 5%
  over 50, so 12 at the default); the row's line says what the stored pair
  does ("Text 80% alike moves; under 12 characters, only unchanged text",
  "Only text found unchanged moves" at 100%), a pair set otherwise
  (`intClamped(0, 60)` still reads one) included, until the slider moves
  it back on the line. The arrows step 5%, Home and End go to the ends.
  The server reads both numbers from
  the run owner's profile when a run starts, so a change applies from the
  next replacement or Find highlights in this PDF, as the row's title
  says; a text file's next change, or its Find highlights, likewise.
  **Notes**: **Enter makes** (`enterNewBlock`, New note / New line, its
  hint naming what Shift+Enter makes; Settings → Keyboard lists Enter and
  Shift+Enter among the built-in keys in the order it sets,
  [hotkeys.md](hotkeys.md)) and **Linked from** (`backlinksVisible`, off
  by default), which shows or hides a page's "Linked from" section
  ([ui-design.md](ui-design.md); off, App fetches no backlinks at all).
  **Recordings**: the **Replay lead-in** (a `Stepper` of seconds with
  Reset; a search for "lead-in" finds it) and **Transcribe recordings**
  ([recording.md](recording.md)), whose line leads to the connection it
  writes through: "Speech to text ›", a link that opens Models at its
  Speech to text row (`useSettingsNav().go`), or, while no connection
  transcribes (`aiInfo.transcribe`), "Needs a Speech to text connection ·
  Set up ›". Auto-fetch metadata wears the Models pane's metadata glyph,
  not the AI sparkle, since its lookups are arXiv and DOI first.
- **Handwriting** ([SettingsHandwriting.jsx](../../frontend/src/settings/SettingsHandwriting.jsx), pane id `handwriting`, also what the strip's More →
  *Handwriting settings…* opens; its layout in `handwriting.css`): the
  pen, in four sections. **Your pens** (account scope,
  `SECTION_PREFS.handwriting["Your pens"]`): no row under its title, but
  the pen editor (`PenEditor.jsx` in `.penPreview`, the search's *Pens
  and highlighters* target, a media block of the card, the inset all
  round), which changes the presets as the strip does, with the strip's
  own pieces: one bar in the strip's fill and edge (`.penEditor`, which
  app.css styles with `.pdfInkBar`'s controls; not that class, which the
  ink layer looks up) holding the presets as the strip's buttons
  (`ink/PresetOptions.jsx` `PresetMark`: the kind's glyph over a line of
  the preset's colour, as thick as its width, a near-black or near-white
  ink's line with an edge, so a black pen still shows on a dark strip; the
  shown ones in their order, each named "Blue pen · 2 pt · key 1" as its
  button is, then, after a rule, the hidden ones faded). A press picks
  one (pressed, as the armed one is on the strip; the first shown to
  start); a drag, or ← / → on a shown one, moves it along the strip
  (`useDragOrder`, with the pill "Blue pen is now key 3."). Under them the
  picked one's options are the strip's options rows (`PresetOptionRows`:
  Style, Color, Width), then a *Tool* row of pills: Duplicate (off at
  `MAX_TOOLS`), Hide or, for a hidden one, Show, Remove (with Undo in the
  pill) and Reset, Hide and Remove off at the last preset shown. Every
  edit is `ink/presetList.js`'s, the strip's own, and goes through
  `setInkTools`. Under the editor a caption: pick one to change it, drag
  one to reorder, or on the strip click the armed pen again. *Reset pens* sits on the section's rule, as every
  reset in Settings does (`uiBtn sm`, off while `inkTools` is
  `DEFAULT_TOOLS`; it puts the strip's `setInkTools`, `ink/useInkStrip.js`,
  back to `DEFAULT_TOOLS` and says so in the pill with Undo, which sets
  the list back as it was, as the text highlighters' Reset does). The
  section also holds the strip's other account choices, which have no row:
  the eraser's *Erases* (`inkEraserFilter`, All / Pens / Highlighters,
  default `all`) and *Back to last tool* (`inkEraserReturn`, default off),
  set on the eraser's options row ([handwriting.md](handwriting.md) "What
  the user sees"), and the Shapes tool's `inkShapeKind` and
  `inkShapeFill`; the search's entries for the two eraser choices land on
  the section and say where they are. **Gestures** (account scope):
  **Draw and hold** (`Toggle`, `inkDrawHold`, flag, default on; hint "Hold
  the pen still to straighten a line or clean up a shape") and **Scribble
  to erase** (`Toggle`, `inkScribbleErase`, flag, default off; hint "A
  dense back-and-forth with the pen erases the ink under it"; the first
  switch on shows a status pill explaining the gesture). The presets
  themselves, **`inkTools`**:

  - Scope `account`, codec `json(normalizeTools)` (`profileValue` accepts
    an array), up to 12 presets.
  - Each is `{id, kind, color, size}` with its optional `opacity`,
    `brush`, `dash`, `stabilize` and `straight`. A calligraphy pen adds
    `nib` (an integer from −60 to 60, omitted at 45) and `nibLock`
    (`true`, omitted when false).
  - `hidden: true` is a preset taken off the strip through its ⋯ menu's
    *Hide*, omitted when false.
  - Any other key a preset carries is kept verbatim as long as the preset
    serialises under 512 bytes of UTF-8. So an older build editing one
    preset never strips what a newer one wrote.
  - Sign-in follows the profile rules above: the server's list wins, and
    an account without one is seeded from the browser.
  - When the server's list replaces a list this browser changed itself,
    `useProfileSync`'s `onReplaced({name, local})` lets App ask once, on
    a load's first pull: "Use this browser's pens instead?" with *Use
    this browser's* ([handwriting.md](handwriting.md) "Presets follow the
    account").
  - A list this browser changed itself is neither the defaults nor the
    list as this browser last took it from an account or sent it.
    `useProfileSync` keeps that in `gamma-profile-seen`, whichever account
    it was.
  - App writes the list through `normalizeTools` every time, so the
    pushed value is the canonical one a pull reads back.
  - The pen a stylus writes with is session state. The eraser's mode and
    size, the lasso mode and whether the lasso takes pictures are browser
    preferences (`gamma-ink-eraser`, `gamma-ink-eraser-size`,
    `gamma-ink-lasso`, `gamma-ink-lasso-pictures`).
  - The Shapes tool's, the ruler's and the zoom window's choices are set
    where they act and have no Settings row.

  **`inkShapeKind`** (scope `account`, `oneOf(["line", "arrow", "rect",
  "ellipse"])`, default `line`: what the Shapes tool draws) and
  **`inkShapeFill`** (account, flag, default off: whether it fills its
  rectangles and ellipses) are listed in `sectionPrefs.js` under Your
  pens, as `inkTools` is. **`inkRulerUnits`**
  (`oneOf(["pt", "cm"])`, default `pt`: the ruler's ticks) and
  **`inkZoomHeight`** (`intClamped(160, 320)` with `serialize: String`,
  default 200: the zoom window's height in CSS px, written when a drag of
  its top edge is let go and at each ↑ / ↓ on it) are browser
  preferences, like the eraser's. The ruler's place
  and angle and the zoom window's place, magnification and line height are session
  state (`inkRuler` in `ink/useInkRuler.js`, `inkZoom` in `ink/useInkZoom.js`;
  [handwriting.md](handwriting.md) "What the user sees"). **This device** (browser
  scope): **Draws with**, a wide row whose two `IconChoices` tiles (Pen
  only / Pen and finger — the stored preference is `inkPenOnly`) sit under
  its words (the row wears a brush, a glyph neither tile has), the *Stylus draws on PDFs right away* switch
  (`inkPenWritesPdf`, off by default; [handwriting.md](handwriting.md)
  "What the user sees") and the pressure switch, **Undo with fingers**
  (`Segmented` Off / Tap / Double tap, `inkFingerUndo`, `oneOf(["off",
  "tap", "double"])`, default `double` where the primary pointer is coarse
  (`COARSE`, as `inkPenOnly`) and `off` elsewhere; hint "Two fingers undo,
  three redo"), and **Hover preview** (`Toggle`, `inkHoverPreview`, flag,
  default on; hint "The footprint over the page shows the pen's style";
  off, a mouse or a hovering pen shows a plain round ring,
  [handwriting.md](handwriting.md) "What the user sees"). Draws with and
  Undo with fingers are a finger's, so they show only on a touch screen
  (`shared/lib/pointer.js` `touchScreen()`), and their search entries are
  `touchOnly` (`searchSettings`' `touch`); the stylus rows stay, since a
  pen tablet has no touch. The pen section
  (`PencilSettings`, browser scope) shows only under a native host that
  forwards the pen's gestures (`nativeHost()?.pencil`, [ipad.md](ipad.md)
  "The host contract"), in that host's words (`PEN_WORDS`): **Apple
  Pencil** in the iPad app (`platform` `ipad`, [ipad.md](ipad.md) "The
  pen"), **Stylus** under any other host, which is the Android app
  ([handwriting.md](handwriting.md) "What the user sees"). Its rows:
  - **Double tap**, in the Stylus section **Pen button** (`MenuSelect`,
    `inkPencilTap`, `oneOf(["system", "eraser", "previous", "options",
    "undo", "none"])`, default `system`: System setting, in the Stylus
    section Default · Switch to eraser · Switch to last tool · Show tool
    options · Undo · Nothing; hint "What a double tap on the Pencil
    does", or "What a click of the pen's button does").
  - **Squeeze**, in the Stylus section **Second pen button**
    (`MenuSelect`, `inkPencilSqueeze`, the same values and `holdEraser`,
    `holdPrevious`: Eraser while held · Last tool while held, offered
    only under `nativeHost()?.pencilPhases` or while one is the stored
    choice; default `system`; hint "What squeezing Apple Pencil Pro
    does", or "What a click of the pen's second button does").
  - Each of the two shows only where the host forwards its gesture: the
    host's `pencilGestures` lists `tap` or `squeeze`, and a host without
    the list forwards both (the iPad app).
  - Under `nativeHost()?.haptics`, **Haptics** (`Toggle`, `inkHaptics`,
    flag, default on; hint "A tick in Apple Pencil Pro when a shape
    snaps, the lasso selects or the tool changes", or "A tick when a shape
    snaps, the lasso selects or the tool changes").

  Its choices are `MenuSelect`s: the settings pane is no
  `InkTooltips` host, and six or eight choices are too many for a
  `Segmented`. Every row of these sections has a `settingsSearch.js`
  entry under its section's title, the pen section's in both wordings. A
  pen row is listed only under a host with the flags its row shows under
  (`hostOnly(flags, entry)`, beside `admin()`), read through
  `hostCaps(host)`, which adds `apple` (the iPad app) or `stylus` (any
  other host) and `pencilTap` and `pencilSqueeze` from `pencilGestures`:
  *Double tap* needs `pencil`, `apple` and `pencilTap`, *Pen button*
  `pencil`, `stylus` and `pencilTap`, each *Haptics* `pencil`, its
  wording's flag and `haptics`.
- **Citations** (pane id `citations`, after Handwriting,
  [SettingsCitations.jsx](../../frontend/src/settings/SettingsCitations.jsx);
  Zotero's Cite pane, [citations.md](citations.md)), in two sections.
  **Citation style** (account scope, `SECTION_PREFS.citations["Citation style"]`),
  in the order the choices make the preview: **Style** (`citationStyle`,
  `gamma-citation-style`, default APA), a `MenuSelect` over the bundled
  styles and the account's added ones in sections by class; a style the
  profile names that this server lacks shows a warning that citations use
  APA, with **Add it again** where the server may download styles
  (`citeRules.styleInUse`, the rule every citation follows). **Citation
  language** (`citations/CitationChoices.jsx` `CitationLanguageRow`, the
  Export dialog's row too) (`citationLocale`, default `en-US`), every CSL
  locale by its own name, disabled with "Set by the style" when the style
  has a default locale. Under the two, a block of the card of its own
  (`.citeStylePreview`, not the viewer's floating `.citePreview` tip), from
  S1 to E1 with the inset above and below, between hairlines that start
  at the rows' text: the preview of a fixed sample (its citation, or a
  note style's note, and its bibliography), set off by a rule on the
  rows' icon line rather than a box of its own inside the card, its words
  on the rows' text line; the last render stays while the next is made,
  and on a narrow pane the bibliography shows its first entry. Then
  **Quick Copy** (`quickCopyFormat`, `gamma-quick-copy`, default the
  style): the format Copy bibliography puts on the clipboard, its line
  naming the command's chord when one is bound (`commandChord`, from the
  dialog's `keybindings`). The menu's first choice is "Same as Style (APA
  7th)", which follows the Style row (the trigger says "Same as Style"),
  then BibTeX, BibLaTeX, RIS, CSL JSON or a key command. **Your styles**
  (the server's rows, so no scope tag; a plain section around a
  `ScrollBox`): the styles the account added, each with its class and
  source, Use or the In use tag, and a remove; past eight a filter over
  their titles, short titles and ids, which stays while it holds words (a
  removal that brings the list to eight leaves the way to clear them), and
  the box's foot counts them against the account's limit ("12 of 50
  styles"; "3 of 12" while filtered). **Add style…** stands on the
  section's header line, ending on E1 as Colors' Add group does, so the
  box's head shows only once a filter needs it, and an empty box says so
  in one line ("No styles of your own yet. Add any of 10,000, or a .csl
  file."); Add style… is the one way in (the
  Style menu lists what is added and offers no Add of its own): the Add
  style dialog, the repository's search and Add from file…,
  `CitationStyles.jsx`, whose results are a card of rows (`setRows`) on
  the same lines. Under the box, lines of the pane's flow on S0: a
  failure to read or remove a style (with Try again where it helps), then
  the CSL credit with its link to citationstyles.org, which the styles'
  licence asks for and which closes the section. The entry point
  `citation-styles` opens the pane at Your styles: More styles…, a style
  menu's action offered to an account, uses it. The pane reads the list
  `citations/citationApi.js` holds for the tab (`useAddedStyles({fresh:
  true})`, which the app's copies and the Export dialog read too), not
  through `PANE_READS`: again on each visit, with the held list on show, so
  only a first visit says Loading…; a guest or a viewer with no account has
  no styles of its own here, and the box says so.
- **Language & translation** (pane id `translation`,
  [SettingsTranslation.jsx](../../frontend/src/settings/SettingsTranslation.jsx)),
  in five sections, in the order a reader decides, none of a single row.
  **Languages** (account scope): the two languages side by side, each
  saying what it is the language of: Interface language (a `MenuSelect`:
  System / English / 中文, [i18n.md](i18n.md)) and Translate into
  (`translateLang`, also a flyout of the translate button's menu; with
  none stored, the first of the browser's languages on offer —
  `defaultTranslateLang` in `app/prefDefs.js`, en-* → English — else
  Simplified Chinese). **Translating PDFs** (account scope): "Translate
  with" (a model or a set-up translation service: the account's translation
  task, the same `TaskModelMenu` as Settings → AI → Models with the
  services as a group, [ai.md](ai.md#the-model-menu); its hint says a chat
  model keeps the paper's terms while a service is faster, or, in red,
  that its pick is no longer offered: the same `taskRow` as the Models
  pane's task rows). Under it, for a chat model only, the two knobs the
  chat's model chip has, as that model takes them (`ModelKnobs`), each a
  `Segmented`: **Reasoning effort** (`translateEffort`), Automatic (`""`:
  the server asks for the model's lowest level) then the model's own
  levels by name (`effortLabel`), a `MenuSelect` instead for a model with
  more than three levels, which a phone's line would not hold; and **Speed** (`translateSpeed`, apart
  from the chat's), Default then the tiers the model offers (Flex, Fast;
  `SPEED_LABELS` in `chat/modelPrefs.js`). Both come from
  `GET /api/ai/model-info` for the task's model (`modelInfoOf` in
  `settingsReads.js`, read once the model is known; the levels
  `/api/ai/models` names where no source knows the model's own,
  `chat/modelPrefs.js` `effortLevels`), show nothing for a service or before
  the answer, and show a level picked for another model as the nearest
  this one takes (`effortFor`) and a tier it lacks as Default (the server
  sends none). The requests send that nearest level too (App's
  `sentEffort`, [translation.md](translation.md) "The server").
  Then Parallel requests, a `Stepper` from 1 to `TRANSLATE_PARALLEL_MAX`,
  and last the selection translator, which uses the same language and
  model: one choice, "Translate a selection" Off / With a button / As soon
  as selected, over the two switches it stands for (`selTranslate`,
  `selTranslateAuto`). **Translation services** (the services' keys are
  the account's, kept on the server, so no scope tag): a row per service,
  each the same service glyph, its line saying what it needs: the
  Microsoft (free) row with only Test (no key), the Google / Youdao
  credential rows with Set up, or Test / Edit / remove, the key's form a
  `SubDialog`; a guest is told it cannot store keys. **Kept
  translations** (account scope): **Keep translations** (`translateKeep`,
  default on, sent as `keep` with every translation and brief request: the
  server keeps a stored PDF's translations and its brief in the workspace,
  [translation.md](translation.md) "Kept translations"; a paper this
  browser left showing its translation opens translated from them, "A paper
  opened again". Off, or for a viewer of the workspace, nothing is kept, so
  a paper translated then opens in the original) and **Kept in this
  workspace**, a line from `GET /api/translations/stats` ("N paragraphs in
  M documents (size)", or "Nothing kept yet") with Clear
  (`DELETE /api/translations`, asked first in a confirm dialog, then the
  viewer drops what it shows of them; hidden for a viewer of the
  workspace, disabled while nothing is kept). **Glossary** (no scope tag:
  the terms are the workspace's, kept on the server in its pages.db,
  [translation.md](translation.md) "The glossary"; a plain section around
  a `ScrollBox`): a line on what the terms do (under the label as a card
  is) and a warning while a translation service translates (a service
  takes no glossary) with Change, which jumps to Translate with, both
  lines of the pane's flow on S0, then 12 under them the box: its head a language menu
  that names whose terms it shows ("Into English": the language Translate
  into names at first; another one's terms are a pick away, read on
  demand) and, past eight terms and while it holds words, a filter over
  the term, its translation and who added it at its end. For a writer of
  the workspace **Add term** (disabled at 500 terms), on the section's
  header line as every list's Add is, adds in the language the box's menu
  names; a row per term (the term over its
  translation and who added it), from `GET /api/translate/terms?lang=`; the
  foot counts them. Add term and each row's Edit and delete open
  one `SubDialog` with Term and Translation fields (100 characters each;
  the Term's hint says case does not matter but in an acronym such as LED,
  which matches in capitals only), which says a paragraph already
  translated keeps its words. A refusal shows in the dialog in the
  interface's language (`translateClient.termRefusal`: the term there
  already, the language full). A reader sees the rows alone. The selection
  translator's Add to glossary writes the same table. The pane reads
  `/translate/engines`, `/translations/stats` and the glossary of the
  target language (`termsOf(lang)` in `settingsReads.js`; the dialog's
  `who` carries the language) ([below](#what-a-pane-reads)). The translate
  button itself has no row here: Toolbars › Viewer tools' Translate shows
  it on the strip or puts it in the strip's ⋯ menu
  ([below](#bars-order-and-modes)).
- **Keyboard** ([SettingsKeyboard.jsx](../../frontend/src/settings/SettingsKeyboard.jsx),
  [ShortcutBrowser.jsx](../../frontend/src/settings/ShortcutBrowser.jsx),
  [hotkeys.md](hotkeys.md)): the head ("Keyboard", the filter as its
  action, the box Ctrl+F goes to) and a bar under it stay at the top while
  the list scrolls (`.keyBar`, on the shared `setStickyTop` rule the
  `PaneIndex` bar uses: it reaches up into the pane's top padding at rest
  too, its content where it was, so no row shows above it once stuck),
  holding every list control. The pane has no section index (its
  `PaneHead` passes `index={false}`): the bar already sticks with the
  head and the groups fold, and a second sticky bar would stack on it. The bar holds the views
  All · Changed · Clashes, each with its count, **Find by keys**, which
  records a chord and narrows the list to what answers to it (a modifier
  pressed alone finds a held key), and at its end **Reset all** with the
  account's tag (`ScopeTag`, `SECTION_PREFS.keyboard["Shortcuts"]`: the
  one account list has no section head of its own). On a narrow pane the
  filter goes under the title, Find by keys says the short "Keys" beside
  its glyph, so the views and it keep one line, and Reset all goes under
  them. The bar reads as a pane head: the tools the head gap under the
  title, its rule the inset under them, the head gap to the first group.
  With a clash, a warning under the bar (a line of the pane's flow on S0)
  says how many shortcuts share keys, with Show them (the Clashes view).
  Then every command of the catalog by group, the groups the list's only
  headings, each a `Section` that folds (`plain`, its `fold`, the count
  and the note its `tag`): its title on S0 in the 14 px pane section
  title style is the button that folds its card, with its count ("3 of 12" while the list is
  narrowed, when every group with a match shows open), the folds kept in
  this browser (`gamma-keyboard-groups`). A group's card is a compact list
  (`setRows compact`: rows `--layout-row-compact` high at least, their
  labels regular). Each row is a `KeyBinding`: the chord as key
  caps, click-then-press to rebind, Backspace unbinds, a reset button when
  it differs from the default, red caps and "Also used by …" when two
  commands share a chord. At rest the chip is its caps alone, or "Not
  bound", ending on E1 where every row's control ends (a short chord and
  a long one end on one line); its button frame shows on
  the row under a mouse, on the chip's hover and focus and while it
  records, never left behind by a tap; the chord stays on its row's line
  on a narrow pane too (rows stack only under 20rem). Each row wears its
  command's glyph (`app/commandIcons.jsx`).
  The list closes with **Built-in keys** ("Read-only"), the outliner's fixed keys,
  read-only and folded at first, its Enter rows in the order Reading &
  editing › Notes › Enter makes sets. What each view, the filter and the
  pressed chord leave is `settings/shortcutViews.js` (node-tested).

AI:

- **Local agents** (pane id `agents`, the AI group's first,
  [SettingsAgents.jsx](../../frontend/src/settings/SettingsAgents.jsx)):
  the agents on the account's computers, the ones the chat's picker and the
  comment fields list beside Gamma AI ([local_agents.md](local_agents.md)
  "The client"); Gamma AI's model is Models', and how Codex or Claude Code
  reads the library from its terminal is Integrations'. The rail offers the
  pane only where a section of it would show (`chat/agents.js`
  `showsLocalAgents`, over the two reads the sections draw): this
  computer's agents, on the desktop app's own server (`GET
  /api/local-agents` says `here`: the listing App reads once for the
  window, `chat/useLocalAgents.js`), or a computer of the account's shown
  to this server, another account's that serves it too (`GET
  /api/computers`, which the dialog reads as it opens through its own
  store, `useSettingsRead(path, {store})`, and the pane then takes). The
  rule is true as soon as either read finds one, false once both answered
  (a failed read finding nothing), unknown until then. While it is
  unknown the rail keeps what it offered at the dialog's last opening,
  nothing at the first, so a browser with no computer of the account's
  never sees the row come and go, and one with a computer gains it once,
  as the read lands; the pane says *Loading…* meanwhile. Settings opened on
  the pane offers it while unknown. Hidden, its search entries are not
  offered (a search for Codex finds Integrations), and a request for it
  (`openSettings("agents")`, `/?settings=agents`) shows Models instead:
  App counts `agents` among the AI panes (`AI_SETTINGS_PANES`), so the key
  list Models needs is read. What sends people to it (the chat's tiles for
  an agent found here, a refusal's sentence) opens
  `openSettings("agents")` and says "Settings → AI → Local agents"; such
  an agent is this computer's, so the pane is there. On the desktop
  app's own server (`GET /api/local-agents` says `here`, read afresh as
  the pane opens), a section **This computer: TIM-PC** (its chip in the
  pane's index says the short "This computer", `chip.short`): each agent found,
  its version and whether it is signed in (its problem, by its code, else
  this computer's own sentence), its switch (SettingsKit's `Toggle`), and once it is on and the
  account's, its own rows nested under the switch (`.setSubRows`, a
  layout-only indent by the icon's column): **What Codex may run**
  (*Sandbox only* or *Ask first*, a `Segmented`) and the people it lets use it (co-authors,
  [local_agents.md](local_agents.md) "A co-author's turn"): one row per
  person (an account of one server), *May use Codex in 2 workspaces*, with
  a chip per workspace ("Lab", "Group on https://nas.example") whose ×
  takes them off there with the session (`DELETE
  /api/local-agents/codex/people`, in any window), and in the desktop app
  **Who else may use Codex** with *Add a person…*, an `ActionMenu` with
  `UserPlusIcon` of the editors of the workspaces it shares under a
  heading per workspace (`GET /api/local-agents/people`, read in the
  desktop app while it owns an agent; `chat/agents.js` `agentPeople`; the
  row's hint says in a line that co-authors ask it from synced files in a
  chat the owner can read, the rest on hover, and while it offers no one,
  why: the workspaces still read, or no one left to add), which asks the
  shell (`agent-person`) for its question, the consent of the account's
  terms in its last sentence. Then a section **Directories**: each
  directory this computer offers named by its name (its folder's, where it
  has none) with its path under it, *Offer a directory…*
  (`FolderPlusIcon`) on its rule in the desktop app and an `Empty` while
  there are none; elsewhere it shows only with some, read-only. In the
  desktop app a directory's ⋯ menu holds *Rename* (the name typed in
  place, `NameInput` with `onDone`: Enter or leaving the field keeps it,
  Escape does not; `PUT /api/local-agents/dirs`, no shell's word needed
  by an account with an agent on here), *Move…* (the shell asks for
  another path) and *Stop offering this directory*. An agent another
  account lends the account reads *alice lets you use it in this
  workspace*, no switch of its. In the desktop app the controls ask the
  shell (`askShell`: `set-agent`, `set-agent-runs`, `agent-dirs` "new" or
  an id, `agent-person`), which asks its own question and acts with its
  word; the pane then reads the listing again each second for a minute
  until it changed (`askShellWatching`, which the chat's folder chip's
  *Add folder…* uses too). An agent another account turned on says so,
  and in the desktop app its switch still turns it off (the shell's
  word). In any other window one notice says what can change there ("Here
  you can turn off an agent you turned on, or take a person off it. Change
  the rest in Gamma on TIM-PC."), and what cannot is said as it stands, a
  tag in place of the control (*On* or *Off*, *Sandbox only* or *Ask
  first*): only the owner's switch is drawn, which turns the agent off
  with the session (`PATCH` `{enabled: false}`). The rows' words are
  `settings/localAgentRows.js`'s, pure (`tests/localAgentRows.test.mjs`).
  In the desktop app alone, below it, **Other servers using these
  agents** (`AnsweredServers`, `GET /api/computer-links`, a read of the
  pane only where `who.desktop`: no other server keeps links,
  [computers.md](computers.md) "The servers this computer answers"), with
  *Add a server…* on its rule and an `Empty` before any link: one row per
  link, its host and the workspace there, its address, the account there
  and how its channel stands (*Connected*, *Not reachable since 2:02 PM*),
  *Reconnect…* for one that server refused, and its trash button (*Stop
  answering nas.lan*); nested under it (`.setSubRows`) the switch *May
  answer what the agents ask*, off to begin with, named *nas.lan may
  answer what the agents ask* for a screen reader (`Toggle`'s
  `aria-label`), its hint "Its windows may then allow what an agent here
  asks to run" and both states on hover. Each asks the shell
  (`add-server` with `link` "new" or the refused link's id,
  `remove-server`, `link-asks`; the rows' words and asks are
  `settings/answeredServers.js` `linkRow`, pure,
  `tests/answeredServers.test.mjs`), which asks its own question (which
  server and workspace, or before letting one answer) and acts with its
  word, and the section reads the links again each second for a minute
  until they changed. Last, **Your other computers** (**Your computers**
  on a server with no section for this one): the account's computers
  shown to this server (`GET /api/computers`, one of the pane's reads),
  one row each under one notice ("Change an agent in Gamma on its
  computer."), its state in its hint with a dot (*Connected*, *Offline
  since …*: `.metaCell` with `.setDot`) and its agents as it last
  announced them as tags (*Codex · On*, *Codex · On, asks first*, *Claude
  Code · Off*, amber with its problem on hover); and **Lent to you**, a
  row per computer of another account's whose agent serves this one, its
  hint *Lent by alice · Connected*, what alice lends on hover, its agent
  tagged by its name.
- **Models** (pane id `ai`, the head and the nav row once named
  Connections; [SettingsAi.jsx](../../frontend/src/settings/SettingsAi.jsx)
  `AiSettings`), connections first, then what each task uses
  ([ai.md](ai.md#models-for-each-task)), and for admins the connections
  shared with everyone:
  - **Connections**: before the first one, a lead line ("Connect an AI
    service to turn on chat, metadata, translation and handwriting.") over
    every way to connect as tiles: `ServiceTiles` in `ProviderForm.jsx`, the
    connect dialog's own first step, a tile opening the dialog on its
    service (`startAdd` takes a protocol, a named service's id or
    `custom`). A guest, who cannot store keys, reads one sentence instead.
    Then a card per connection
    ([ConnectionCard.jsx](../../frontend/src/settings/ConnectionCard.jsx),
    its own `.aiConnCard` rows inside the section's card, styles in
    `modelsPane.css`), each a media row of the card: the provider's logo
    (`ProviderLogo`, by the entry's `service`;
    [ai.md](ai.md#other-services)) in the kit's 32 px mark on S1 (the
    `.aiProvAvatar` tile a `PersonRow` wears), the card's words on S2m and
    its buttons ending on E1, a hairline between two cards from S2m; its name, its
    billing tag (Pay per token, Subscription, Shared by this server, Free
    (local)) and one status, a `StateTag` with its glyph: *Working · 0.4 s*
    (the model it answered with on hover), *test-model-a can't use tools*,
    the failure in the chat error card's words (*OpenAI rejected the API
    key*, the provider's own on hover) with its fix beside it, *Testing…*,
    or, as muted words with a question glyph rather than a second grey
    tag, *Not checked*. A fix opens the entry's form where it is
    (`connectionState`'s `open`): Update key, Sign in again and an address
    the failure names (unreachable, an endpoint that answers in no AI
    API's format) on the credential step, Edit connection for no model
    picked on its models. `connectionState` in
    `settings/connectionStatus.js` reads the status off the newer of the
    last Test and the check when Gamma opened, which speaks only of a
    failure. Under it the credential line
    (`credentialLine`: "Key …abcd · OpenAI · https://…", "Signed in as x ·
    ChatGPT subscription"), the models as chips folded past six ("+14
    more"), each saying whether the model calls tools on that connection
    (a check, a ban with the reason and date on hover, nothing before its
    first chat with tools) and checking it again on a click
    ([ai.md](ai.md#models-that-cant-call-tools)), and for a connection
    with a quota (`provider.quota` from `GET /api/ai/settings`: a sign-in,
    OpenCode Go) its plan in one line, the window with the least left
    ("5h: 38% left · resets 3:00 PM", `planSummary` in
    `settings/planWindows.js`), which leads to Usage › Plans. Its buttons
    are Test, Edit… and ⋯ (Remove connection…, which asks first and names
    what each task that loses its model will use instead,
    `removalNotice`). A member's shared entries are read-only cards among
    theirs, tagged "Shared by this server", without buttons; an admin's
    list holds their own alone ("None of your own yet" when it is empty),
    the shared ones being under Shared with everyone, said once there and
    without the tag. While there is a connection, the section's last row is
    **Check connections when Gamma opens** (the account's `aiLoginCheck`,
    so the section's tag): Credential check (free), Test request (uses
    tokens) or Off, its hint naming the connections the tasks use ("Checks
    ChatGPT, Work key", `connectionsInUse`), one `/api/ai/health` each.
    "+ Add connection" sits on the section's rule.
  - **What each task uses**, once a connection exists: Chat, Metadata &
    citations and Handwriting. **Chat** is the chat models
    (`ChatModels.jsx`, [ai.md](ai.md#models-for-each-task)): the row, its
    hint "The models the chat offers; new chats start with the default"
    (or `roleStatus`'s red line while the chat's pick is missing), its
    control **Choose models…** (a `MenuSelect` opening the model menu as a
    checklist of every connection's models: a tick adds one, another takes
    it off, the menu stays open, the default ticked and inert), then under
    it (`.setSubRows`, a list named *Chat models*) a row per chat model in
    `chatModelList`'s order: its connection's logo, the model, its
    connection, its facts (`ModelFacts`), a *default* tag on the one new
    chats start with (the account's chat model, which the chip switches
    too), **Make default** on the others and Remove (×) on each but the
    default; one no longer offered stays, tagged *unavailable*, with only
    Remove. Metadata & citations and Handwriting are each a row with its
    `TaskModelMenu` ([ai.md](ai.md#the-model-menu)) and under its name what `roleStatus`
    says: the model's connection and billing, "Follows Chat" (the same
    words on every task that follows Chat's pick), or, red
    (`aiTaskMissing`), "claude-sonnet-4-6 (Work key) is no longer available.
    Using gpt-6-astra (ChatGPT) instead." with the button reading Choose…
    and turned amber. The hint and the class come from `taskRow`
    (`ai/aiModels.js`), which Translate with (Language & translation)
    shares. Translation is the same row, its pick said under its name
    ("gpt-test-a · Work key · Pay per token", "Follows Chat · gpt-test-a")
    and its control a ghost button, "Language & translation ›", that leads
    to Translate with, where it is set beside the services
    (`go("translation", "Translate with")`): a link, not a menu's outline,
    which a narrow pane puts under the row's words from S2, as the other
    tasks' menus go, rather than squeeze them beside it.
    While no connection has a model
    picked the task rows give way to one red row, "No model picked yet".
    **Speech to text** (the transcription model, a browser pref that
    dictation and recording transcripts use, its hint naming the
    connection it goes through, red with an amber trigger when none can)
    holds **Spoken language** as its sub-row; both show with no model
    picked too, since transcribing needs an OpenAI credential, not a model
    (`transcriber_of`).
  - **Shared with everyone** (admins, its `admin` tag;
    `SharedAiProviderSettings` in SettingsAi.jsx, moved here from Server):
    the server's shared connections, the same cards and the same form as
    the account's own (both forms' state is `useProviderEditor`, here over
    `/api/admin/ai-providers`, which `PANE_READS.ai` reads for an admin; the
    account's list is over `/api/ai/providers` in App). An entry is an
    API-key service or a sign-in (ChatGPT, Gemini) made with the account
    form's steps (`/api/admin/ai-providers/<protocol>/*`; [ai.md](ai.md)
    "How a sign-in reaches the server", "The Gemini sign-in"); the dialog
    is titled "Connect a shared AI service" ("Edit shared connection" for
    an entry) and tests a new entry once it is saved. Its last step, **Who
    may use it**, is the shared form's own: three `IconChoices` tiles —
    Every account / Accounts and guests / Selected accounts — and, under
    the last, a `categoryTag` chip per named account with a compact
    `AccountPicker` to add one ([ai.md](ai.md) "Shared provider entries",
    *Access*; administrators always have access, the step's hint says so).
    Each card says who may use it ("For every account") in place of the
    "Shared by this server" tag, shows App's login check for it (`health`,
    the same `server:<id>`, so a broken shared sign-in the admin's tasks
    use reads as failed here, and the chat strip's Fix… lands an admin on
    this section through the `shared-ai` entry point; a passing Test clears
    it), and a sign-in's plan windows are read once the list is in and
    again after a save. A save also reads the account's list again
    (`reloadAiKeys`), which holds the shared entries, so a first shared
    connection ends the pane's first run. With nothing shared the card is
    the kit's `Empty`, "Nothing shared yet" (as "None of your own yet" is
    above); "+ Add shared connection" is the
    section's action. While at least one shared entry exists, two
    `UnitInput` rows set the shared allowance, **Allowance per account**
    and **Allowance per guest**: tokens per rolling 24 hours on the shared
    entries, 0 = unlimited, each saved on Enter or blur as
    `PUT /api/admin/ai-providers {allowance: {accounts | guests}}`
    ([guests.md](guests.md) "The shared AI allowance"). The boxes count in
    millions ("M tokens", decimals allowed: `0.1` is 100k, the 10^9
    ceiling is `1000`) because a real daily budget runs to eight or nine
    digits; the API stays in whole tokens, so the row converts both ways
    and a figure out of range snaps back to the stored one. A change reads
    the account's model menus again.

  The connect dialog, "Connect an AI service" (`ProviderForm.jsx`, its
  state `useProviderEditor` in `settings/providerEditor.js`): 1 the
  service, `ServiceTiles`: `GlyphChoices` tiles in three groups ("Sign in
  or subscription", "API key", "On your computer or network", each caption
  with its icon, quieter than the section's label; `serviceSections` in
  `settings/aiServices.js`), a filter past eight, each tile the service's
  logo beside its name and one line (`cardHint`: only what tells it apart,
  "GPT models", "International · China", "Pay as you go", never the
  billing word its caption already says, nothing when that is all its plan
  says; the plans in full are the tile's title, `cardTitle`), a vendor's
  plans as a `Segmented` in the same words (`planWords`: International /
  China, each plan's full name its tooltip) under its
  tile, a custom endpoint with its address and API format
  ([ai.md](ai.md#other-services)); 2 the key with the provider's
  placeholder, a "Get a key at …" link and the live check, optional for a
  local preset or a custom endpoint (`keyOptional` in `aiServices.js`, the
  server's rule), or the ChatGPT sign-in; 3 the models, a searchable
  checklist of the live listing ("Search 100 models") with each model's
  context window, pictures and, on a pay-per-token connection, price (the
  menu's `ModelFacts`, each fact in a column of its own down the list,
  under the name on a phone), an icon button that lists them again, "Add
  by name" always there, and a saved name the listing lacks kept and
  tagged "not listed"; under More options the name, the test model and,
  for a key, Billing (Auto (what it resolves to), Pay per token,
  Subscription, Free (local)). Its button is Connect, and the new
  connection is tested once saved. Edit… opens it as "Edit connection" on
  the models: the service and the credential are a line each, with Change,
  Replace key or Sign in again to open them; a sign-in this dialog just
  made keeps the title "Connect an AI service" while its models are
  picked.

  The chat's setup card (no AI connected, `ChatSetupCard` in
  `chat/ChatDock.jsx`) reads the masked key list alongside `/api/ai/models`
  and shows once both are in, tiles and all. Until the chat knows whether
  an AI is connected it is a plain frame, with no header tools and no
  empty-state text; when the `/api/ai/models` read fails it shows them as if
  one were (App's `aiInfoFailed`), and a send says what is wrong. The card
  opens this pane through `openAiKeysEditor({service})`: Settings is fetched as the pointer or the
  focus reaches a tile, and the add dialog, set to the tile's service, opens
  with Settings on the list the card read while the pane reads its own (a
  chat error card's fix opens an entry's form on its credential once the
  list has loaded, `openAiKeysEditor({entry})`); the card's tiles are
  `aiServiceTiles(info)` in `settings/aiServices.js` (the protocols, then
  Other; no options), and an admin's card links to Shared with everyone
  (the `shared-ai` entry point). Once a connection made from the
  card is saved with a model, Settings closes, the status says "Connected —
  <model> ready" and the chat's message box takes the focus.
- **Usage** (pane id `usage`, after Models,
  [SettingsAiUsage.jsx](../../frontend/src/settings/SettingsAiUsage.jsx),
  styles in `usagePane.css`): the account's AI calls for one period that
  drives everything, read through `useSettingsRead` (`usageOf(period,
  kind)`; `PANE_READS.usage` reads the month, "What a pane reads"), its
  head drawn by the dialog. **AI calls** leads, a `plain` section: a
  `Segmented` period (7 days, 30 days, 12 months, All) and Refresh (the
  counts and the plans) on its rule, then the tiles (`StatText`s in a
  `.setStats` row) and the chart under them. Est. API spend,
  Tokens and Calls are the chart's tabs, pressed tiles (`pressed`) of which
  the one on is what the chart draws; Subscriptions (the tokens through a
  plan) leads to Plans; Shared carries the shared allowance while a shared
  entry applies ("12k of 50k tokens in the last 24 h" and its meter, red
  once used up; "12k tokens in the last 24 h · no limit" without one,
  [guests.md](guests.md)), its `data-setting` the Shared allowance search
  lands on. The chart (`UsageChart.jsx`), a media block in a card's frame
  of its own a gutter under the tiles, its axis, legend, detail and footer
  on S1, draws the period: a bar a day for
  7 and 30 days, a month for 12 months, and for All a month since the
  first call, or the last 30 days by day while the history is a month or
  less (`chartSpan` in `usageChartData.js`); its footer says what a bar
  is, since when, and how long counts are kept. **Plans**: each
  subscription that can say what is left (`aiKeyUsage`, App's), its
  windows as meters with "38% left · resets Fri 3:00 PM" (`planWindows`),
  in columns wide enough for that whole line, so two windows halve a wide
  card and stack on a narrow one.
  **By task** (a sortable table; a task's name is the button that narrows
  **By model** to it, with a Total row and a chip on By model's rule that
  shows every task again) and By model, each its section's card, a table
  running to the card's edges (its rows data lines, its first column on S1,
  its last ending on E1), the first eight rows, with Show all on the rule.
  A narrow pane keeps the name, In, Out and the cost, leaving the calls and
  the cached share to the tiles, so a model's name has room.
  **Danger zone**: Reset token usage, off while nothing is
  recorded ([ai.md](ai.md#token-usage)). Before the first call the pane
  says so in a card of its own, **AI calls** ("Nothing recorded yet" and
  that tokens, calls and estimated spend appear after the first request,
  with an "Add a connection" button, `Empty`'s action at the line's end,
  to Models › Connections for an account that has none, its own or
  shared), the Shared tile and Plans
  when they apply, and no zeros, empty bars or Reset. Plans' rows are media
  rows, the logo in the 32 px mark on S1, as the connection cards are. The account
  menu's card shows the
  allowance's numbers under the storage meter. A guest sees the pane too,
  without Reset. Settings search finds Connections, Check connections when
  Gamma opens, What each task uses and its rows (Chat, Metadata &
  citations, Translation, Handwriting, Speech to text, Spoken language),
  and for admins Shared with everyone and its allowance rows under Models;
  Usage, Shared allowance, Plans, By task, By model and Reset token usage
  here.
- **Chat** ([SettingsChat.jsx](../../frontend/src/settings/SettingsChat.jsx), pane id `assistant`):
  five sections, each named for what it holds. The model, its reasoning
  effort and Fast have no row: the composer's model chip is their one
  control, offering only what the picked model takes, and keeps them in
  `chatEffort` / `chatSpeed` ([ai.md](ai.md#the-model-chip)).
  **Sending**: the follow-up while a reply runs (`chatFollowUpMode`, a
  Steer / Queue `Segmented` whose hint says what Enter and Ctrl+Enter do
  with the choice made, [ai.md](ai.md#queue-and-steer)) and **Clear area
  pictures on click** (`chatImgAutoClear`: a plain click in the PDF also
  removes the area pictures waiting in the message). **What a message reads** opens on
  **Text budgets**, a Standard / Larger `Segmented` that sets Single
  paper, Metadata extraction and Multi-paper total together (Standard is
  their defaults, 60,000 / 6,000 / 120,000 characters, Larger doubles
  them; while they match neither, a Custom tag stands beside it and
  neither is pressed). Those three hang under it as its sub-rows, so what
  the presets reach is what sits under them, each a `BudgetSlider`
  ("Settings primitives") read in pages. Then the Read window of a tool's
  read call (`agentReadChars`, a `BudgetSlider` too) and Pictures per
  message (the chat's picture budget, a number with a Reset shown only
  away from the default,
  [ai.md](ai.md#pictures)), which no preset touches. **Prompts** is the
  accordion: Chat system prompt, With tools (added to the chat system
  prompt while tools are on, the prompt `agentSystem`), Metadata
  extraction and Slide citation, each head saying when it applies, a dot
  while its draft differs from what is saved and *custom* while a text of
  the account's own is saved. One Cancel / Save pair stands on the rule
  only while a draft differs. Search finds the prompts by name and opens
  the one found (`useJumpTo`); Metadata extraction's name is the budget's,
  which search leads to.
  **Your skills** and **Built-in skills**
  ([SettingsSkills.jsx](../../frontend/src/settings/SettingsSkills.jsx))
  are the instructions a chat message runs with `/name`. A row's glyph is
  the bare "/" it is typed with (`SlashMarkIcon`, on the rows' icon
  column), and it ends in one menu, *How /name is offered*, its glyphs naming who starts
  the skill: *Assistant may use it* (sparkles) or *Only when typed* (a
  keyboard), and for a built-in *Off* too; each choice's tooltip says it
  in a sentence. Your skills is a `plain` section around a
  `ScrollBox`, its notices and, past 8 skills, a filter and its count in
  the box's head; each row has the menu, Edit… and Delete, with *Add
  skill* and *Import…* (a SKILL.md file) on the rule. An account skill's menu saves
  its `model` over the copy read as it is changed, as the editor saves
  it. The editor is a `SubDialog` (name, description, argument hint,
  instructions, and How it is offered, in the menu's words) whose save
  names the version it read, so a change made elsewhere meanwhile is a
  notice with *Load the newer version*, never overwritten. Built-in skills
  lists the server's with View (and *Copy to your skills*). A guest's
  sections are read-only. They
  read the chat's own skill store, not the pane's reads, and every write
  refreshes it once ([skills.md](skills.md#settings--ai--chat-the-skills-sections)).
  `openSettings("skills")` (the "/" menu's *Manage skills…*, the card of a
  skill gone before the send) opens this pane at Your skills.
- **Tools & permissions** ([SettingsTools.jsx](../../frontend/src/settings/SettingsTools.jsx), pane id `tools`, once named Tool usage): three sections.
  **Tools**: the master switch, **Assistant tools** (`agentEnabled`), in
  the words the chat popover uses for it too (while the account has no
  connection, its own or shared, a note under it says tools work once one
  is added, with *Add a connection* leading to Models › Connections for
  an account that may add one); under it, as rows of the
  same card ([ToolAccess.jsx](../../frontend/src/settings/ToolAccess.jsx)),
  a row per chat kind (Folder, PDF, Notes chat; what each covers in the
  row's tooltip) with its preset in a `MenuSelect` (Read library / Read &
  search / Ask before changes / Allow all, each choice saying what it
  allows after its name, and *Custom*, offered only while the kind is set
  tool by tool, which leads to its column). The row's hint is the line
  counting its tools by state ("17 allowed · 4 ask first",
  `chat/toolCatalog.js` `countsLine`, the popover's words too), a quiet
  link that unfolds the table and puts the focus on that kind's first
  tool. **Each tool**, the last row, says how many tools there are; its
  *Customize* button (named "Customize each tool") unfolds the comparison
  table under it (`AgentToolMatrix` in `AssistantTools.jsx`): a state menu
  per tool and kind, the rows grouped as library reading, web research and
  changes, its head a line saying what Allow, Ask and Off do beside the
  kinds' names. In the card it sits on the card's lines
  (`settingsTools.css`): a hairline above it from S2 as between rows, the
  legend on S1 as a card's note is, each tool's glyph on S1 and its words
  on S2, each group's head an in-card sub-group caption on S2 with its
  rule from there, the last column ending on E1. On a narrow pane each
  tool's three menus go under its words, from S2 to E1, a third each with
  its column's name over it (the head's names go). It is open from the start while a kind is set tool by tool, and
  a search result for a permission unfolds it at that row (`useJumpTo`).
  Web search, fetching and using connected journal sign-ins have separate
  rows, and so has **Use skills on its own** (`skills`, whether the agent
  loads a skill by itself,
  [skills.md](skills.md#load_skill-the-agent-loads-a-skill-itself)); the
  last of the changes, **Comments and highlights** (`comment`, Ask by
  default), is what the agent writes under its own name: comments,
  replies, resolves and highlights ([ai_tools.md](ai_tools.md) "comment /
  resolve / highlight"). Off, the master switch leaves one line in place
  of the kind rows and the table, and the choices are kept; a search
  result for a chat kind, Each tool or a permission then lands on the
  switch. **Web** (`OnlineSearch.jsx`): which service general web search
  goes through (Automatic, your AI connection, Brave Search, Tavily,
  SearXNG or Off; a service not set up says so in the menu, and chosen
  turns the choice amber with a line saying the chats have no web
  search). Its hint says what Automatic uses now ("Now: Brave Search",
  "Now: your AI connection's own search", the server's `now`, which
  `GET /api/ai/search-services` works out for the chat model), or, amber,
  that a chat has no web search when nothing is there to take (the same
  when Your AI connection is picked and the chat model's connection has
  no search of its own). The Brave, Tavily and SearXNG settings are
  nested under it, those not set up (and not the server's) folded into
  one row once there are two, *Search services* (*More search services*
  beside one that is), whose *Set up…* menu names them; then
  the optional OpenAlex key as a row of its own (no engine of that menu:
  it raises scholarly search's daily budget), stored on the server like
  the translation keys ([ai_tools.md](ai_tools.md) "Online search
  services"), each with Set up… or Test, Edit… and Remove, and **Fetch
  blocked papers in the background** (`fetchInBackground`, the handoff
  card hands a stopped fetch to Gamma Connector by itself). A guest sees
  the services without their buttons. A row a service of the server's
  serves says "Provided by this server", and for an admin offers *Server
  setting…*, which opens Server › Online services there, where the
  SearXNG instance and the OpenAlex key every account shares are set.
  **Replies**, how one reply works whatever the chat: **Read long papers
  with a helper** (`delegateReads`, the `read_paper` tool,
  [ai_tools.md](ai_tools.md)) and **Tool rounds**, how many times one
  reply may call tools, the number then the word *Unlimited* and its
  switch (`toolRoundsUnlimited`, named "Unlimited rounds", which also
  lifts the 200-change limit; the number waits, greyed, with its value,
  for when it is off). Whether an agent's note and drawing changes ask
  first or land as suggestions, the person's own edits with them, is not
  here: it is the page header's Editing / Reviewing switch, the account
  pref `ai-review` ([ai.md](ai.md#reviewing-changes)).
  Settings search has a row for every permission
  (`chat/toolCatalog.js`, listed last in the catalog so a common word
  finds a pane's own setting first), for each chat kind and for Each tool.
- **Integrations** ([SettingsIntegrations.jsx](../../frontend/src/settings/SettingsIntegrations.jsx)):
  the account's assistant connections, whichever workspace is open
  ([mcp.md](mcp.md)), its head's line saying in one sentence what they
  may do. Two sections, always in this order: **Connect an assistant**,
  open, then **Connected apps**, folded (the kit's `fold` with a
  `summary`) to a digest of who is connected, so a visit sees the setup
  and what is connected at a glance without the list's height. The digest
  is one row, how many of each group ("2 assistants · 1 access token · 2
  computers", an amber "1 expired" tag after it) with **Show all** at its
  end, over every app once as a chip, its logo (or its group's glyph)
  before its name and "×2" where two share it (`connectionsDigest` in
  `connections.js`); Show all, the section's title, a search result or a
  jump to it (`useJumpTo`), the assistants guide pointing at it
  (`data-guide-active` on its anchor) and a connection made while the
  pane is open (a token from New token…, an assistant whose setup was
  just followed, seen as the list is read again) unfold it, in place, for
  the visit. With nothing connected it does not
  fold. **Connect an
  assistant**'s card holds the setup as a media block (`setMedia`: the
  inset all round, the tiles and the steps' numbers on S1, the steps'
  words on S2). It opens with a tile per assistant
  (`GlyphChoices`, the maker's logo on each: `ProviderLogo` with the
  anthropic, openai and deepseek marks, the globe for Other; each tile's
  line says how it connects), then that assistant's numbered `Step`s:
  Claude Code's connection command (with the optional plugin and the
  address-change commands folded under it), Codex's and DeepSeek
  Harness's setup commands (DeepSeek Harness's signs in for it, opening
  the consent page with a code to check, [mcp.md](mcp.md) "A setup
  command's sign-in"), and the MCP URL for any other client. The last step
  of the first three folds **Remove Gamma from …**: the commands that
  undo the setup, then a reminder to disconnect. Each fold is the kit's
  kind of disclosure (`Fold`: a quiet `uiBtn sm ghost` whose Chevron turns
  as it opens, its body in a `Collapse`), not a native `<details>`. The
  three that sign in through the browser show the public-URL notice
  instead while browser sign-in is unavailable, with, for an admin,
  **Confirm the public server URL ›**, which opens Server at Public server
  URL (`useSettingsNav`), and the server's reason folded under it.
  **Connected apps** (not "Connections", which is Models' word for the
  services Gamma uses; here apps reach Gamma) unfolded lists every connection,
  under a caption per group once there is more than one (the kit's
  in-card sub-group caption, `setSubCaption`, a hairline over each but
  the first): *Assistants*
  (signed in through the browser, the `(OAuth)` suffix the provider
  mints), *Access tokens* (made with New token…, or handed to DeepSeek
  Harness by its setup command's sign-in) and *Computers* (the desktop app's channels,
  [computers.md](computers.md)); the grouping and every word of a row are
  `settings/connections.js`'s, pure (`tests/connections.test.mjs`). Each
  connection is a row: the logo of the assistant its name says (Claude,
  Codex or ChatGPT, DeepSeek), else its group's icon; its name; one
  status line (how it connected, *Connected Nov 24*, *Expires Feb 1 (66
  days left)*, the year said only when it is not this one, an amber
  *Expired Nov 26* tag once lapsed); and under it (`.setSubRows`, on the
  row's words from S2 to E1) what it
  may do as chips, one per workspace with its level's glyph (the eye, the
  speech bubble, the pen; *All workspaces* as one chip), then *asks
  first*, or *changes without asking*, and *may delete notes* as tags, the
  chips' group named by the same in one sentence ("Reads Lab, Notes ·
  edits notes in Lab · may delete notes", what a screen reader hears).
  Its actions are icon buttons: **Choose workspaces** (read connections)
  opens a dialog, *What Codex may read*, with the checklist, View, Comment
  or Edit on each workspace ticked, **Ask me before each change it
  makes** and **May delete notes** (off unless turned on; saved off once
  no workspace is Edit) once one is Edit, and Cancel and Save, its
  footnote saying a workspace is needed; **Changes** (a connection that
  edits) unfolds what it changed under its chips as a `Timeline`
  ("Settings primitives" below): day heads, a dot per change by
  its journal state (accent *Suggestion*, green *Applied*, a dashed ring
  *Undone*, the legend in its foot), the newest selected, its detail
  beside the list (under its line on a narrow pane) with the page, the
  workspace, the state, Open for a change in the open workspace, Accept
  while it is a suggestion and Undo until it is undone, Accept and Undo
  off on a page set to Reading (`ConnectionChanges`, [mcp.md](mcp.md)
  "Undoing a change");
  and **Disconnect**. Nothing connected, the card says *No connected apps
  yet: connect an assistant or make a token.*, and the rule has no Refresh
  (the pane reads the list again as the window comes back into focus or
  view, where a new connection shows up). Tokens have no section of their
  own: **New token…** sits on Connected apps' rule, after Refresh once
  something is listed (its tooltip says who a token
  is for: a script, an assistant without browser sign-in, a clone on
  another Gamma), a dialog that asks, in
  order, the token's name, its scope as a `Segmented` (read for assistants
  and scripts, at the levels its checklist gives each workspace; read and
  write for an offline copy of the open workspace on another Gamma,
  [mirror.md](mirror.md)) and, for a read token, its workspaces with
  their levels, then **Create token** last, its footnote saying what is
  missing; the token is then shown once in the same dialog, with Done.
  (The group is "Access tokens", not "Tokens": that word is the AI
  usage's, translated so.) The checklist (`WorkspacePicker.jsx`, the page picker's
  `.docPickerItem` rows) leads with **All workspaces, and those added
  later**. With `roles` (New token…, Choose workspaces and the consent
  screen) each ticked row, or "All workspaces", ends in the share
  popover's kind of `Segmented`, View / Comment / Edit (the eye, the
  speech bubble, the pen, each with its tooltip): Comment lets the
  connection comment, reply, resolve and highlight there under its own
  name ([mcp.md](mcp.md) "The Comment level"), Edit also lets it change
  notes ([mcp.md](mcp.md) "Editing notes"); a workspace the account only
  views offers View and Comment. Each command box (`CopyField`) carries
  its copy button in its corner (a check for two seconds after a copy) and
  is as tall as the command wraps to, so a phone shows the whole URL. The
  search catalog lands **New token…** on Connected apps. The pane reads its
  connections through the dialog's reads (`PANE_READS.integrations`,
  "What a pane reads" below), again in place when the window comes back
  into focus; a disconnect shows the list without the row at once.

Library:

- **Workspaces** ([SettingsWorkspace.jsx](../../frontend/src/settings/SettingsWorkspace.jsx)):
  two sections. **Your workspaces** is one list of every workspace the
  account can open (`WorkspaceList`, its order and filter in
  `workspaceList.js`): personal, shared and synced ones (a clone or a
  Zotero link), and for an admin every shared workspace on the server
  (`GET /api/admin/workspaces`, `useAdminWorkspaces` in
  [SettingsWorkspacesAdmin.jsx](../../frontend/src/settings/SettingsWorkspacesAdmin.jsx)).
  A shared workspace the admin is not in is tagged *not a member* (the
  admin tag's look) and offers Join, which adds them as an owner, and
  Manage. The list sits in a `ScrollBox`. Chips by kind with their counts
  head it (All · Personal · Shared · Synced; a kind with none is left out,
  and the chips too while there is one kind). Past eight workspaces a
  search and a sort (Name, Size) join them, the box is bounded and its
  foot counts what the chips do not say ("3 of 5" while a search narrows
  the kind shown; with no chips, how many); eight or fewer grow
  with their rows, with no head beyond the chips. The workspace open in the
  tab comes first, marked once by its *open* tag. What the list shows (its
  chip, search and sort) is the pane's, so a Manage page and back keeps
  it. The rule has Export all (each personal workspace, everything or
  databases only) and **New**: *New personal workspace…* (it opens once
  made), *New shared workspace…* for admins (name, owner, access, public
  role, quota) and *Clone a remote workspace…*. Every row of the list,
  synced ones too, is the kit's `Row` (one anatomy with the Zotero
  section's rows and Account & sync's), with no `data-setting`: a
  workspace is named by its data, so a jump to a section of the same name
  (a workspace called "Zotero") never lands on it. Its glyph is the
  kind's, left out with the kind's word while the list holds one kind; the
  name carries its tags (*default*, *open*, an admin's *not a member*);
  under it your role, its members and its size (*Empty* for one that
  holds nothing). In a narrow pane its two buttons stay beside the name.
  While the list is read, the section's card holds the loading line, as
  a row, where the list will stand.
  Its buttons are Open and a "more" menu
  (⋯): *Manage…*, or *Details…* for a member who manages nothing, then
  under Data export (everything, databases only) and import (merge, and
  restore for an owner). An admin's list ends with the directories under
  `workspaces/` that no workspace names (`OrphanDirs`, a `FormNotice`). A
  jump to the list (`go("workspaces", "Your workspaces", intent)`) hands
  `WorkspaceList` its intent once the rows are read: `{kind}` shows that
  kind, `{manage: id}` opens that workspace's Manage page (Account &
  sync's storage legend). Manage opens an inline page under one
  breadcrumb head, "Workspaces › <name>", with Open workspace at its right
  end: General (with, for an admin, the workspace's on-disk folder,
  `workspaces/<id>`), Access, Members and the Danger zone, every row saving
  at once, no footer. General's Duplicate… opens a dialog that names the
  copy and says what it leaves behind ([workspaces.md](workspaces.md)
  "Copies between workspaces"). Rename and invite are small editor dialogs. The invite
  dialog's *Find by* switch, On this server / E-mail, shows while
  `server-config`'s `cloud.email_invites.members` is true; E-mail takes an
  address and an editor or viewer role. Members lists the invitations by
  e-mail still waiting (owners and admins only) as `PersonRow`s: the
  address, an *invited* tag, the role, inviter and expiry, a role menu,
  *Send the invitation again* and a withdraw button
  ([workspaces.md](workspaces.md) "Pending invitations"). The account
  popover's "Workspaces…" opens this pane.

  A synced workspace's row is a `SyncLinkRow`
  ([SettingsMirrors.jsx](../../frontend/src/settings/SettingsMirrors.jsx),
  its state and actions held by `useSyncLinks`), the same row a
  publication has under Account & sync › Publishing. Its glyph is the
  state (`data-tone`, `syncRow.css`: green, amber, red, turning while a
  round runs), the state's words on the row's hover; one word beside the
  name (`syncTag`) says what needs you or waits:
  *detached*, *update needed*, *reconnect Zotero*, *problem*, *waiting* or
  *unsent edits*, the one word for local edits not yet sent by any kind.
  A Zotero link's key limits follow as tags. Under the name: what it
  follows (*clone of … · origin host*, in git's words, or *Zotero · library
  · Zotero user*, with *receive only* where it only receives), then the
  status line (`mirrorStatusLine`). Its buttons are Open, Sync (Reattach
  when detached, *Reconnect* when only a new Zotero connection mends it,
  which goes to the Zotero section), *Conflicts (n)* only while some wait,
  and the "more" `ActionMenu`, led by the workspace's own *Manage…* and
  Data rows (attached or detached: a detached clone is still renamed,
  exported or deleted there), then under Sync *Link settings…* (a Zotero
  link's), Force pull / Force push, Detach, *Resolved conflicts…* (a Zotero
  link's while none is open) and Remove origin / *Remove link*. Conflicts
  open a page in the list's place under the "Workspaces ›" crumb, as Manage
  does: the conflict cards, each resolved there or opened on its block,
  and for a Zotero link Open and Resolved, the resolved rows read-only
  ([zotero_sync.md](zotero_sync.md#frontend)). *Clone a remote workspace…*
  is a `SubDialog`: origin server, write token, into a new or an existing
  workspace, name, direction ([mirror.md](mirror.md)). The same state sits
  in the header as the sync pill (`collaboration/MirrorPopover.jsx`) while
  a clone is open, and the pill's "All clones in Settings" opens this pane.
  The clone's own settings (cadence, direction, force pull / push, detach /
  reattach, remove origin) live in that pill's gear view, stored on the
  server per mirror (`mirrors.poll_s`, `on_change`, `mode`).

  **Zotero** (`ZoteroSection`) is headed by the account's **Zotero
  account** row (`ZoteroAccountRow` in
  [SettingsZotero.jsx](../../frontend/src/settings/SettingsZotero.jsx)),
  which connects a zotero.org account that every Zotero link of the
  account syncs with ([zotero_sync.md](zotero_sync.md#accounts-and-access)):
  not connected, the row says so and offers one *Connect*: where the
  server can sign in at zotero.org (its own Zotero app or Gamma Cloud's
  broker) a menu of *Sign in at zotero.org* (zotero.org opens in a new tab
  and the row asks the server every few seconds until the key has
  arrived) and *Use an API key…*, elsewhere *Connect…*, the key's dialog.
  Connected, the row names the Zotero user, says how the key came and what
  it may do, asks Zotero whether the key still works (*key no longer
  works* when it does not, the one time the row's button is primary), and
  offers *Connect again*, the same choice, which replaces the key, and
  *Disconnect*, confirmed: the links pause until a connection comes back,
  nothing is deleted. Under it, once a library is linked, **Linked
  libraries** names each library and its workspace, and its *Show in the
  list* shows the list's Synced rows (a `go()` to Your workspaces with
  `{kind: "synced"}`). The rule's *Link a Zotero library…* (the setup
  guide's first anchor, waiting until the clones and links are read; before
  the account is connected it reads *Connect and link…*, apart from the
  account row's *Connect*, which only connects) opens
  [ZoteroLinkDialog.jsx](../../frontend/src/settings/ZoteroLinkDialog.jsx):
  it connects first, in place, when the account has no Zotero key yet,
  lists the libraries the key reaches, shows what a link would move (the
  counts of `GET /api/zotero/links/preview`, read by `zoteroPreview.js`),
  then asks into a new workspace or an existing one (and which side wins
  where a page differs), the name, the direction, which PDFs come (*All*
  or *When opened*, the default above 1,000 PDFs, for a library too large
  to count whole and on the server inside a native app, This iPad or the
  Android app's This device), *Send PDFs to Zotero*
  (off by default into an existing workspace), *Automatic tags as labels*
  and *PDFs without a record*. *Link* closes Settings and opens the linked
  workspace, as a row's Open does; a link into the workspace already open
  leaves it open and reads the session again (its pill, its pages' PDF
  cards). A link's pill gear has the clone's cadence tiles (Live is
  Zotero's streaming API), *Sync after an edit*, the direction and those
  PDF and tag settings, then the forces, Detach /
  Reattach and *Remove link*, stored per link in users.db `zotero_links`
  ([zotero_sync.md](zotero_sync.md#frontend)). The open conflicts of clones
  and links raise the `mirror-conflicts` and `zotero-conflicts` notices on
  this pane.
- **Backups** ([SettingsBackups.jsx](../../frontend/src/settings/SettingsBackups.jsx)):
  what people come for first, then the schedule that fills it, then the
  setup an admin does once. **Saved snapshots** (a `plain` section, its
  widget its own surface) is the snapshot browser
  ([SnapshotBrowser.jsx](../../frontend/src/settings/SnapshotBrowser.jsx),
  its pure part [snapshotTimeline.js](../../frontend/src/settings/snapshotTimeline.js),
  `tests/snapshotTimeline.test.mjs`): one workspace's history at a time.
  Its toolbar is a `SearchSelect` of the workspaces (its own search past
  eight) grouped Your workspaces, Shared with you and, for admins, Other
  accounts' copies and Only in the cloud (what the stores' copies know and
  this account is not a member of, or this server lacks); each option
  trails its count and its newest day ("31 · Nov 26"), a spinner while a
  job holds it, an amber dot at the manual cap, and a red one beside the
  words for what is wrong: "31 · 1 damaged" (the timeline's Damaged filter
  finds it), "can't be read". It opens on the open workspace. One **Back
  up** menu sits beside it: the workspace shown (its owners) and, while the
  account owns several, every workspace it owns (one job), each under its
  heading with Everything and Databases only; a row is disabled with the
  reason as its title while a job holds what it would back up or the cap
  is reached (whose sentence is a `FormNotice` above the timeline too),
  and the menu itself once every row is. Then a `Timeline` under month heads: one line
  per snapshot, the day where it changes, a dot by kind (taken by hand
  filled, a task's hollow, the state a replace kept before restoring an
  amber diamond, a copy kept only off this server dashed, a damaged one
  red; the kind filter's chips carry these dots beside their words, so
  they are the legend (only a box too narrow for the words, under 26rem,
  keeps each chip's dot and count, its word its name and title);
  another account's workspace, whose own listing is its members', has its copies drawn as
  their kind, never as kept only off this server: `knowsLocal`), the
  time, the title (the
  task's name for its snapshots, by `task_id` or the 12 characters of it a
  copy's name holds, "Automatic" once the task is deleted; "Before
  restore"; "Manual" for the labels the pane gives; another label as it
  is), a hint (where a copy only off this server is, where that is known;
  who took a shared workspace's), marks (a `DatabaseIcon` for databases only, a warning for
  a damaged database or missing files, a glyph per store holding a copy,
  each named in its title and to a screen reader: "in the bucket") and
  the size; the foot says "1.4 GB" at its start and "14 of 20 manual
  slots used" at its end (the total is the All chip's; "31 snapshots"
  leads it where no kind is offered). The toolbar, the notes under it
  (their words on S0, as free text in the pane's flow) and the timeline
  with its detail stand a gutter apart; while the detail is beside the
  list, the toolbar takes the same two columns, so the selector ends where
  the timeline does and Back up starts where the detail does. The box is bounded a little under the kit's (45dvh), so
  Automatic backups' head shows under it on a laptop's screen. The
  server's snapshots and the stores' copies are one line per name (a copy
  keeps its snapshot's name), at the snapshot's own time. Filters show
  only where they filter (`kindChoices`, `damagedChoice`, `keptChoices`),
  in the timeline's head, the kinds from its start and the two that narrow
  them (Damaged, Kept in) ending on its end, as a log's levels and its
  filter field stand (once they wrap, on a line of their own, from its
  start on a phone): All / Automatic / Manual / Before
  restore with counts when two kinds are there (a `Segmented`, each kind's
  chip with its lines' dot; Manual counts what the cap counts; in a box
  too narrow for their words, a container query leaves each chip its dot
  and count, its word still its name and title), then "1 damaged" when
  some are (not all), a danger toggle (`aria-pressed`) with the red ring:
  damage is a state, not a kind, so it narrows whichever kind is picked
  (`matchesFilter`'s `damaged`), and for an admin Kept in (Anywhere, This
  server, each store holding some, Only off this server; another
  account's workspace offers only Anywhere and the stores). The filters and the selection are the pane's, so a task's
  snapshots link clears the filters to show its snapshot. The selected
  line's detail (`TimelinePanel`, beside the list on a wide pane, under
  its line on a narrow one) gives the whole date with weekday and year,
  the time with its zone on a muted line under it, the kind (an automatic
  one's task an accent link to its row), the contents ("Everything ·
  312 uploaded files", "Databases only · no PDFs or images"), the size,
  who took it, where it is kept (this server, each store with where), a
  damaged database or missing files as a `FormNotice`, and the actions:
  Download (the listing's `filename`; a copy only a store holds downloads
  as a `bucket-download` job, saved when it ends), Restore (Replace… for
  owners, a `danger` row, and Merge… for every editor; for an admin from a
  store's copy too, As a new workspace… beside them, and Replace… and
  Merge… when the server has no snapshot of that name; disabled with the
  reason on a damaged snapshot or while a job holds the workspace; a
  workspace only the cloud has gets Restore as a new workspace… alone),
  and Delete last, at the end of its line (wrapped on a narrow pane, at
  the next line's end, after the safe ones): one place, a `uiBtn sm iconSq danger` named for what it deletes
  ("Delete the snapshot from Sep 23, 3:00 AM PDT", "Delete the copy in the
  bucket from …"); several (an owner's admin with copies), a menu of Delete
  from this server… and Delete from each store…. Each asks first, with
  the date and size. On a line, Delete asks to delete a snapshot kept in
  one place, and Enter on the selected one goes on to its actions. The
  selection stays on its snapshot across reloads, moves to its neighbour
  when it is deleted (then held by the neighbour's name, so a later
  snapshot does not move it), and is the newest until one is picked. An admin with
  workspaces only in the cloud sees "2 workspaces are only in the cloud ·
  This server doesn't have them: a lost disk, or deleted here" (an `info`
  `FormNotice`) with Show and Restore all…, which opens "Restore workspaces
  from the cloud", every one checked; Restore 2 workspaces starts one
  `copies-restore` job, whose end says what came back. A list that cannot
  be read says so with Try again; a member's workspace with none says only
  an owner takes them.
  Then **Automatic backups** ([BackupTasks.jsx](../../frontend/src/settings/BackupTasks.jsx),
  [above](#automatic-backups): Add task, a `uiBtn sm` on the section's
  rule whose title says when tasks run, opens the editor `SubDialog`; a row per task with an Enabled switch
  and a Run now / Edit task / Duplicate task / Delete task `ActionMenu`
  (`PlayIcon`, `PencilIcon`, `DuplicateIcon`, and Delete task a `danger`
  row); a failed read a `FormNotice` with Try again), then for admins
  **Backup destinations**
  ([BackupDestinations.jsx](../../frontend/src/settings/BackupDestinations.jsx),
  tagged `admin` in its title as the rail's Administration caption is).
  Backup destinations are the places off this server that backup tasks
  copy their snapshots to, backup targets only: Gamma keeps running on its
  local files. A store set up has a row of its own, in one order
  ([backupStores.js](../../frontend/src/settings/backupStores.js) `STORES`,
  which also holds every sentence the pane says of a store, written once
  with its name in it, and `holdingsText`): **Google Drive** and
  **OneDrive** ([BackupCloud.jsx](../../frontend/src/settings/BackupCloud.jsx))
  and the **Bucket** ([BackupBucket.jsx](../../frontend/src/settings/BackupBucket.jsx)).
  Its hint says where the copies go and what it holds
  ("someone@gmail.com › Gamma backups · 12 copies · 4 workspaces · 1.2
  GB", "s3://gamma-backups/prefix · no copies yet"); its buttons are Test
  (answered beside it, `TestResult`) and Edit…, `uiBtn sm`; a listing that
  cannot be read is a `FormNotice` under its row with Try again. The
  stores not set up are buttons on one row, **Keep copies off this
  server** ("A cloud account or an S3-compatible bucket", what a
  destination is on its hover; **Add a destination** once one is set up),
  each named for its store with its
  glyph, what the store is its title, opening its Connect or Set up
  dialog; a store this build cannot set up (no app to sign in to a cloud
  with) is said in that row's hint ("Google Drive and OneDrive need this
  build's sign-in app") rather than given a row, its name there carrying
  the store's `data-setting`, so the search's Google Drive lands on it. Each store's own
  component stays mounted while it has no row, so its dialog goes on as
  the store becomes set up. None has a schedule, a switch or a count of
  copies of its own: a task's editor has **Copy off this server**, a row
  of chips (`ToggleGroup`), one per destination set up (and one the task
  still copies to that is no longer set up, whose hint then says so), each
  on for a new task and naming where on hover; its hint says the task's
  retention applies there too, or, with none chosen, that snapshots stay
  on the server. The task's row says "copies to Google Drive · copies to
  OneDrive" and its last run "in Google Drive · in OneDrive".
  Nothing shows while no destination is set up.
  The clouds (Google Drive and OneDrive alike; what differs between them
  is `CLOUDS` there: the company, the folder browser's top, the dialog's
  lead, the folder's hint and what the cloud is, its button's title):
  nothing is set up first, since connecting is signing in with Gamma's own
  app. While a code waits the row reads "Waiting for the code" with Enter
  the code…; once connected the account and the folder (`CloudCheckIcon`)
  with Test (the folder's item count and the account's storage) and
  Edit…. A connection that cannot be used shows why under the row, with
  Connect again…. Where Gamma is opened on its own computer (the desktop
  app; the read's `browser`), the cloud's button opens "Connect Google
  Drive" ("Connect OneDrive") with Continue with Google (Microsoft), a link
  drawn as the dialog's button to the service's page; once the person
  allows there, the dialog sees the connection and closes, and the tab the
  service sent back says "Google Drive is connected". Anywhere else it
  opens the same dialog and asks the service for a code at once: the code
  in a copy box, "Copy the code and open Google" (a link drawn as the
  dialog's button: it copies the code and opens the page), two steps
  (enter the code; choose the account and allow), and "Waiting for
  Google…" while it polls; a yes closes it ("Google Drive connected."), and
  a no or an expired code shows why with Get a new code. Edit… ("Edit
  Google Drive") chooses the folder new copies go to in the folder browser
  over the cloud ("Folders in My Drive", "Folders in OneDrive": the folder
  in use chosen and open, `GET /api/admin/clouds/<store>/browse`; New
  folder makes one at once in the folder chosen, `POST …/folders`, Save
  waiting while it is made); Google Drive's lists only what Gamma made
  there, OneDrive's every folder. The folder is a path from the top, shown
  "Backups › Gamma" in the row, the chip's title and Test's answer; the top
  itself cannot be it, so Save waits while it is chosen, its footnote
  saying why. The dialog holds Disconnect…, which asks first; its question
  says Gamma's access is revoked at Google, or, for Microsoft, which has no
  way to, that Gamma forgets it and the person removes it from the
  account's apps.
  The bucket's button and its row's Edit… open the editor `SubDialog`
  ("Set up a bucket" / "Edit the bucket"), laid out like the shared AI key
  editor: the bucket, the endpoint (empty for AWS S3), the region, the
  access key ID, the write-only secret key (the box reads "secret set —
  type to replace" while one is stored, and a secret is sent only when
  typed) and the prefix, with Browse… beside it (once a bucket is typed),
  which opens "Choose the prefix": the folder browser over the bucket's
  folders from its top, listed with the dialog's values, saved or not
  (`POST /api/admin/offsite/browse`), its New folder drawn until a copy is
  saved under it, and Choose filling the field. Then Test connection,
  which tries the dialog's values, saved or not, and answers beside its
  button; the row's Test tries the settings in force. Save (or Enter)
  closes the dialog once the server takes the values and shows its refusal
  in the dialog otherwise. Closing the dialog with unsaved edits asks
  first.
  With `GAMMA_S3_BUCKET` set, the environment supplies every field: the
  row's hint says where the bucket is and what sets it
  ("127.0.0.1:1/gamma-env · set by GAMMA_S3_BUCKET", the sentence "Set by
  GAMMA_S3_BUCKET in the server's environment" its hover title), and its one
  button is Test, which tries the environment's bucket. The environment's
  off-site rounds then show under it (`setSubRows`) while on or once one
  ran: Off-site rounds reads "every 1 h · 7 kept · last round … · 12
  databases · 340 uploads · 0 failed · next round …" (or "no round yet",
  with the round's error under it) beside Copy now, which is disabled while
  a round runs. A running round leads it with how far it is ("copying now…
  · databases 3 / 12", then "files 120 / 3,400 · 1.2 GB / 8.0 GB",
  [offsiteRound.js](../../frontend/src/settings/offsiteRound.js)), read
  every 3 s while it runs. `GET/PUT /api/admin/offsite`, `POST
  /api/admin/offsite/test` and `…/run`; the copies and the rounds
  themselves: [backups.md](backups.md#snapshots-and-copies-in-a-bucket),
  [debugging.md](debugging.md#the-off-site-rounds).
  What the stores hold is read for the pane (`GET
  /api/admin/offsite/snapshots`, `?store=<store>` for all but the bucket,
  read again after a task's run, a restore and a delete; `useStores` in
  BackupDestinations.jsx reads every store's state and listing), and
  restores from it run as `bucket-restore` jobs (into the workspace, or
  `into: "new"`) and `bucket-restore-many`. `GET/PUT/DELETE
  /api/admin/clouds/<store>`, `POST …/authorize`, `…/connect`, `…/poll`,
  `…/test`, `…/folders`, `DELETE …/connect`, `GET …/browse`,
  `…/callback`; how they work: [backups.md](backups.md#cloud-destinations).
- **Maintenance** ([SettingsMaintenance.jsx](../../frontend/src/settings/SettingsMaintenance.jsx)):
  the health of the papers in the workspace open in the tab, which the
  head names (`GET /api/metadata/status` of that workspace; storage is
  Account & sync's). One **Papers** section, its body plain once there
  are papers (until then its card holds the loading, failed or empty
  line, as a row): four tiles
  that are filters (pressed `StatText`s, a second press shows every paper
  again), each "n / total" and named by what it counts, which is what it
  shows pressed (`paperHealth.js`, node tested), its label leading the
  tile over the count: *Need attention* (any of
  the three), *To fetch* (no record or an unverified one), *Without text*
  (a PDF that yielded none, a scan) and *To index* (what the index is
  missing, holds stale or has not read). A tile with none is only a
  reading, and a pressed one whose papers are all done lets go; *Need
  attention* tints its count amber, never its frame, whose accent edge
  means pressed alone. Then, a gutter under the tiles, the
  table in a `ScrollBox` bounded past eight papers (a `role="table"` grid:
  a checkbox, Paper, Metadata, Fetched, Text, Index and a per-row Index
  button, each state a coloured dot and a word an ellipsis cuts, its title
  saying it whole). A row is a data line (`--layout-row-data`, which the
  grid probe checks) on a card row's lines: the checkbox in the icon slot
  on S1, the title on S2, the columns a gutter apart, the Index button
  ending on E1, a hairline between two rows from the titles.
  The cells name what the tiles count: Index reads *not indexed* or
  *stale* in amber (`.metaCell.warn`); a cell with nothing to say (no
  lookup yet, a text the index has not read, no file to index) is a bare
  dash with no dot, alike in every column, its title saying why. The table:
  past eight papers a search over the titles, the found words marked, and
  the foot's count; column heads that sort (`aria-sort`, worst first, the
  newest lookup first for Fetched; pressed again, the other way); the
  title a button that opens the paper and closes Settings. In a narrow
  pane (the 36rem container rule, where a card's rows stack) a row takes two lines, the checkbox,
  title and Index button over the four states, the head's column names
  over them, the words' columns wider than the dates' and the counts'.
  The batch row is the box's foot, after its count: *Fetch {n} records*
  / *Fetch {n} selected* (a `metadata` background job, its progress and
  Stop in the row's place while it runs) and *Index {n} papers* / *Index
  {n} selected*, each shown only with papers to act on, the first of them
  primary; with nothing to do the row says so. In a narrow pane the
  selection or the progress takes a line of its own over the buttons
  (none while it says nothing), which share the next from S1 to E1, so
  they never cut it to an ellipsis. The rule's ⋯ menu
  is the one index control: *Rebuild the whole index* (`POST
  /api/search-reindex`), *Reload the table* and *Look up every paper
  again…* (the shown ones while a tile or a search narrows them),
  confirmed with how many it asks for. For an admin, **OCR** follows
  (below): how this server reads the words of the scans *Without text*
  counts, server-wide, its label tagged *admin* as Backups › Backup
  destinations' is, since the pane is everyone's
  (`MaintenancePane`'s `admin`; the pane's reads add `/admin/settings`
  for an admin, `settingsReads.js`).

Administration (admins only):

- **Users** ([SettingsUsers.jsx](../../frontend/src/settings/SettingsUsers.jsx),
  `users.css`): the server's people and who may come in. Under the head
  the tiles (a `.setStats` row; three keep one row, and in a pane under
  32rem, a phone's, two to a row and the third the row's width, so no
  label wraps and pushes its count below its neighbours'), each
  a button to its section: **Accounts** (the
  people, with how many are admins and their storage together; to Accounts
  on People), **Waiting to join** (the invitations and the requests that
  wait; drawn only while that section shows, so no tile leads nowhere),
  **Guest accounts** (how many, and the most at once or that guest sign-in is
  off; to Accounts on Guests, the word apart from Sign-in's guest switch)
  and **Open reports** (amber while any; to
  Reports on the open ones). The tiles hand their filter to the list as
  the jump's intent (`useJumpIntent`). The tiles are the pane's
  **Overview** (`PaneOverview`, a plain section under its own heading),
  so the `PaneIndex` its head draws, as every pane with three sections
  or more has, starts at Overview, then Accounts, Waiting to join while
  it shows, Sign-in and Reports.
  **Accounts** has *Add user* and *Invite by e-mail…* on its rule. The
  invite always opens: while `GET /api/admin/invitations` says none can go
  out, its dialog says the server's reason (sign-in off, the server not
  connected, the desktop client, each set under Sign-in) and *Set up
  sign-in* leads to the Gamma Cloud switch, whose hint, while off, says
  invitations by e-mail need it. Its first row is **Default quota** (the
  server-wide quota of every account without its own, "For accounts
  without a limit of their own"; none is an empty box reading
  *Unlimited*, which an empty box or 0 saves; it saves on Enter or blur;
  on a hosted container the hint names the plan's cap). Then the accounts, in a
  `ScrollBox` that continues the card, whose head holds a `Segmented`
  People · Admins · Guests with counts (People, every account but the
  guests, is the default view, so a demo server's guests do not bury the
  real accounts), then at its end a search (*Find an account*, the found
  words marked) and a sort, its trigger led by the sort glyph (Name,
  Storage used, Newest; the search and the sort together, as Workspaces'
  list has them, `listTools` in `workspaceList.css`, under the facets on a
  narrow pane), and whose foot counts only what a search leaves ("1 of 4": the facet
  says how many there are); your own account comes first, the list is bounded only
  past eight rows, and past 100 *Show 100 more*. A row (`PersonRow`, its
  initial in the glyph's place, the admin's filled) has the you / admin /
  guest tags, a guest's line, its storage ("404 KB used", or "404 KB of
  2 GB" over a meter) and one *Edit…*; its
  personal workspaces fold under it behind "N workspaces" on its last line
  (open by themselves while one is being deleted), nested rows whose
  icon slot is on the account row's text line (S2m), each with Open and
  *Manage…* (the workspace dialog in admin mode), with the job of a delete
  under way. *Edit…* opens the one editor, "Edit {username}": Username,
  New password and the Admin privilege (not a guest's, which has none;
  the last admin cannot be demoted), the Storage quota (blank inherits
  the default, 0 = unlimited) over its meter, and the Danger zone's
  Delete account (not your own; a guest's too). Save renames first, since
  a new password ends the account's sessions, then sends the rest in one
  `PUT /api/admin/users/{name}`. What fails with no dialog open is a
  `FormNotice` under the rule, with Try again for a failed read. The
  invite's `SubDialog` takes an e-mail address ("They get a link to make
  a Gamma Cloud account, or to sign in with theirs, and then join this
  server.") and sends it.
  **Waiting to join**, shown while anyone is listed or the invited policy
  is on, holds who is not in yet: the requests to join that wait first
  (below), then the invitations to this server by e-mail (the address,
  who invited, when it was sent and expires, *Send the invitation again*
  and a withdraw button behind a confirm; a call that finds one gone, 404:
  accepted, withdrawn elsewhere, expired, reads the list again under its
  error, [cloud_accounts.md](cloud_accounts.md) "Invitations by e-mail"),
  then the decided requests. Its label carries "{n} waiting"; past eight
  rows the list scrolls in a box. Then **Sign-in**, the two ways in
  besides an account made here, each a switch with its rows under it:
  Gamma Cloud's and the guests' (both below), one card, its heading
  the unsaved question's "Users › Sign-in"; and **Reports**, below.
- **Server** ([SettingsServer.jsx](../../frontend/src/settings/SettingsServer.jsx)):
  the machine itself, in sections the `PaneIndex` its head draws leads
  to, a chip each (Overview, This server, Online services, Plan on a
  hosted container, Network proxy, Work folders where the server keeps
  them, Data safety, Server snapshots, Log; the Data safety chip counts damaged
  database files in red, and the Log chip the errors since the start in
  red or, while there are none, the warnings in amber, as the Log tile
  does, through their sections' `chip`, which `LogBox` hands on).
  The **Overview** is six tiles in a `PaneOverview`, a plain section
  under its own heading, which is the index's first chip, kept while the
  tiles load and when the read fails (a loading line or the error with
  Try again in their place): three to a row of one height (two on a narrow
  pane, each row as tall as its own tiles), a value and its line wrapping
  rather than cut, each but Uptime a button to what it sums up:
  **Version** (amber with "v1.3 is out" while an update is, else where it
  runs: a build, the desktop app, inside the Gamma app, a checkout) to
  Latest version; where there is no such row (no check runs and no update
  is known) the tile is a reading that says why, "Update checks off",
  "Updated with the app" or "Updated by the Mac App Store", the row's
  sentence on its hover; **Uptime** ("3 h 5 min", since when, the day and
  time); **Log**, "2 warnings · 1 error" since the server started with
  the errors in red, each count one unit broken only at the " · ", to the
  Log filtered to the errors it holds if any, else to its warnings and
  errors, else to all of it (`go("server", "Log", {level})`, the level
  from the lines held, `serverLog.js` `jumpLevel`, or before they are
  read from the counts); **Network** (Direct, System proxy or Manual proxy
  and through what, or the system proxy that can't be used, from `GET
  /api/admin/proxy`) to the Network proxy section; **Databases** (the last
  check: All passed, N damaged, Not checked, Checking…) to Check
  databases; **Backups** (the newest server snapshot and how many, or
  "None yet" and that one is taken before every data upgrade) to Server
  backups. **This server**: first the *Latest version* row (up to date, a
  newer release, or why it could not check), What's new or Release notes,
  Open Store in a Microsoft Store install, Check now, and how this install
  updates as a note under it; it is there where the server checks for
  releases or knows of an update, not where the app or its store brings
  the updates (`updates` `app`, `mas`) or `GAMMA_UPDATE_CHECK` is off
  (`update_check` false), which leave nothing to act on. Then the public
  server URL (below); its state, confirmed or not
  confirmed, is a tag after the row's label (`Row`'s `tag`), so the field
  keeps the control slot, and on a narrow pane the field takes the line
  under the text with Confirm beside it (`.setUrlRow`, serverPane.css).
  **Online services** (`SettingsServerOptions.jsx` `OnlineServices`): the
  switches **Paper lookups**, `metadata_lookup`, **AI model catalog**,
  `model_catalog`, and **Citation style repository**, `citation_styles`,
  whether Settings → Citations searches and fetches styles in the CSL
  repository at zotero.org, a dependent style's parent included; off, a
  style's own `.csl` file can still be added,
  [citations.md](citations.md#settings--citations-and-the-style-store);
  then the **Zotero app**
  ([SettingsZoteroApp.jsx](../../frontend/src/settings/SettingsZoteroApp.jsx)
  `useZoteroApp`: this server's own Zotero app, its key in the hint once
  set, with Set up… or Edit…; the dialog links zotero.org/oauth/apps,
  shows the callback URL to register it with (or asks for the public URL
  first), and takes the client key and the write-only secret, with
  Remove…; [zotero_sync.md](zotero_sync.md)); then the search every
  account without its own uses, **SearXNG for every account** and
  **OpenAlex key for every account** (the options `searxng_url` and the
  write-only `openalex_key`, each set up in a `SubDialog`, with Remove).
  The section's dialogs render after its card; a search service's dialog
  saves through a `useServerOptions` of its own, so it shows only its own
  Save's failure, never a switch's from the card behind it.
  On a hosted container the **Plan** (`HostedPlan`,
  [cloud_accounts.md](cloud_accounts.md) "Hosted containers").
  **Network proxy** (below), after Online services: what the server asks
  on the internet, then how it reaches it.
  **Work folders**: the largest file a work folder keeps
  (`vault_keep_mb`); left out where this server keeps no work folders.
  (The OCR of scanned PDFs, which this section held as Files & scans,
  is Maintenance's, beside the papers it serves: **OCR** below.)
  **Data safety**: Check databases (a quick check of every database file
  as a `db-check` job, [tasks.md](tasks.md), its result with the date
  and time, the damaged ones listed under the row; the Overview's tile
  and the index read the same `useDatabaseCheck`), then in the same card
  **Server backups** (`SettingsBackups.jsx` `useServerBackups`, which
  hands the card its rows and the pane the timeline after the card) with
  Back up now, Everything / Databases only (its hint says when there is
  no snapshot yet), and **Off-site copies**: server snapshots stay on this
  disk, and *Backup destinations ›* jumps to Backups › Backup
  destinations, where a cloud or a bucket keeps copies elsewhere. After
  the card, once there is a snapshot (or the first is under way),
  **Server snapshots** (a `plain` section, so the timeline stands in the
  pane's rhythm rather than against the card): the
  whole data directory's snapshots on the same `Timeline` as a
  workspace's, newest first under month heads, a dot by kind (by hand
  filled, taken before a data upgrade an amber diamond, damaged red), the
  schema version as the line's hint and the databases-only mark; the
  selected one's detail gives its date, kind, contents, database files,
  schema and size, Download, its delete a `danger` button named for the
  snapshot's date, and the command that rolls the server back to it in a
  `CopyField` (`manage.py backups --restore <name>`, run with the server
  stopped). **Log**: the server log, a `LogBox` section (Copy on its
  rule; the box is its card), filtered by level and text in its head
  ([user_db.md](user_db.md)). The server keeps its latest warnings and
  errors past its ring of lines (`gamma/logbuf.py`), and the pane keeps
  the last 500 lines and, before them, the latest 200 warnings and 200
  errors (`serverLog.js` `keepServerLog`), so a level the Overview counts
  has lines to show.
  The shared AI provider is Models' (Shared with everyone) and the shared
  workspaces are Workspaces'.
  **Network proxy**, Server's section after Online services
  ([SettingsProxy.jsx](../../frontend/src/settings/SettingsProxy.jsx)
  `NetworkProxySection`; a pane of its own once, whose id `proxy` is now
  the section's entry point, `SECTIONS.proxy`, which the chat's network
  failures' Fix… and old links name): how this server reaches the
  internet ([network_proxy.md](network_proxy.md)). One card under its
  heading: the settings, then the Test that tries them; what the section
  is and is not (not a library proxy, EZproxy; on the desktop, that the
  app's windows and updates follow the system's proxy settings) is on
  the Proxy row's hover. Its Proxy row
  is a `Segmented` of System, None and Manual (their tooltips the Network
  tile's words: System proxy, Direct, Manual proxy), its hint
  saying what the mode does: under the system's settings, the proxy found
  and where ("Uses http://127.0.0.1:7897, from the server's environment",
  "… from this computer's network settings"; for `system.proxy`, the
  proxy https takes), "Uses … for http:// addresses only; https connects
  directly" when the system sets a proxy for http alone (`system.http`),
  or "No system proxy found: connects directly", or that the proxy found
  can't be used. Manual adds the Proxy server address, the Proxy sign-in (a
  user name and a write-only `PasswordInput` that reads "password set —
  type to replace" only while the server would keep the stored one: a
  user name is typed and it and the proxy's host, read as the server
  reads it, are the saved ones; else "Password", the server then asking
  for it again) and "Don't use the proxy for" (hint "Hosts, domains, IPs
  and ranges reached directly", the syntax on hover), a textarea with Reset to
  defaults while it differs from `default_bypass`. "Let the proxy look up
  names" (hint "For fake-IP VPNs, or when only the proxy resolves names",
  the rest on hover) shows wherever a proxy is in use (Manual, or the system's
  settings with a proxy found, an http-only one too). Save sits on the
  section's rule (`Section`'s `action`) while the draft differs, one place
  for a changed mode and a changed field alike, and the unsaved bar offers
  it on leaving. What Save and Test send is worked out once
  (`payload`): the mode, the name lookups while their switch shows, and
  the address, sign-in and list only under Manual, the password only when
  typed. So a half-typed address left under Manual is neither refused nor
  saved by another mode, and the stored manual proxy stays for next time
  (a PUT keeps the fields it leaves out). A refusal shows the server's
  reason under the rows until the next edit. The last row, *Test the
  connection* (hint "Tries OpenAI, Anthropic, Zotero, arXiv… with these
  settings, saved or not"), takes an optional address ("Another address
  (optional)") beside its Test button and tries the draft, saved or
  not: one `TestResult` line per site, ✓ or ✗, the name (the host, for
  the typed address), a Proxy or Direct tag (its hover the proxy, or why
  direct), then the status and time or the error, under one summary line
  with no tag ("Reached 5 of 6 · 5 through the proxy, 1 direct"; "Reached
  none: …" with the reason when every site failed for the same one). The lines sit in one
  `role="status"` region mounted before any Test (`aria-busy` while one
  runs, the lines `live={false}`), so the outcome is read out as it
  replaces Testing…; they are the Test row's answer, nested under its
  words (S2, as a connection's chips are under its row in Integrations);
  empty, the region takes no room in the card. An edit, or
  discarding the draft, drops the lines. Server's Overview names the
  mode in force in its Network tile, which lands on this section. On a hosted container (`managed`) every
  setting is disabled, the Proxy row's hint is "Gamma Cloud manages this
  server's network" (the mode's hint moves to its hover), and Test tries
  the setting in force. The search rows shown only under Manual, and the
  name-lookup switch, land on the Proxy row, which is always on screen.
  `GET/PUT /api/admin/proxy`, `POST /api/admin/proxy/test`.

At the bottom of the rail:

- **Help & diagnostics** ([SettingsHelp.jsx](../../frontend/src/settings/SettingsHelp.jsx), pane id `diagnostics`): help first, then what a
  report draws on. **Support**: a **Help** row (*Open* opens the Help panel
  in Settings' own column, `helpBus`, [help.md](help.md)), the Report a problem button (the same dialog
  as the account menu's entry; [debugging.md](debugging.md) "Report a
  problem"), for an admin a **Server log** row whose *Open in Server ›*
  goes to Server's Log (an admin's report carries the server's status and
  log too), the privacy policy (gammapdf.com/privacy, a link every
  store asks the app itself to carry, drawn as a button), then **Show
  tips** (`suggestTours`: off, no tip or tour is offered by itself; Help
  keeps every topic, [onboarding.md](onboarding.md#tips)) and **Show tips
  again** [Reset] (the guide forgets which tips were seen; drawn while App
  hands Settings `resetTips`), the account preference that gives the
  section its account tag (`SECTION_PREFS.diagnostics.Support`, which
  also holds `helpSeenVersion`, What's new's record, with no row). Settings
  search lists Help, Show tips and Show tips again under Support. Then
  **This browser's log**, a `LogBox` section named once (Copy on its
  rule, what it holds in the box's foot), with the browser tag (`LogBox`
  hands its `scope` and `prefs` to its `Section`), since what it holds
  is this browser's: the switch *Trace reading
  position and sync* (the browser's `gamma-debug-log` flag, which adds
  reading-position, restore and sync events to the log), then the session
  log, filtered by level and text in its head, as Server's log is; with
  nothing logged yet, one quiet line under the switch, "Nothing logged
  since this tab opened; a problem report attaches this log".

The Gamma Cloud row's *Visit console* opens the account server's own
pages in a browser, once the account is linked. Inside the iPad and Android
apps (a native host) it shows linked account or not, as the in-app way to
delete a Gamma Cloud account, and opens `/?gamma_app=1`, which the account
server shows without *Plan & billing* or any other link to a plan's
checkout, which a store's app may not lead to ([android.md](android.md)
"Publishing on Google Play", [cloud_accounts.md](cloud_accounts.md) "From a
native app").

**OCR** (Maintenance, an admin's section,
[SettingsOcr.jsx](../../frontend/src/settings/SettingsOcr.jsx)) has three
rows over the server options (`serverOptions.js`,
[documents.md](documents.md#recognized-text)). The app calls the feature
OCR wherever people read it: the Document menu's *Run OCR on this PDF*,
the metadata popover's *Run OCR*, *OCR text* in its Status row, the tasks'
*Running OCR on …*.
- **OCR for scanned PDFs** (`ocr`, on unless an admin turns it
  off): off, nobody can start OCR and the words already read stay.
  Under `GAMMA_OCR` the switch is disabled and the hint names the
  variable. The row is there where the server has the models and is no
  hosted container or demo server (where recognition is off unless that
  variable says on).
- **Automatic OCR** (`ocr_auto`, on unless an admin turns
  it off): a PDF uploaded whose pages are all pictures is OCR'd on the
  server by itself, one file at a time, and a file someone asks for goes
  first. Its hint says what each state does ("A PDF uploaded with no text
  is OCR'd from its page pictures", "Only when someone asks"), and its
  hover adds that off starts nothing new while a run under way finishes.
- **OCR jobs at once** (`ocr_workers`, a `Stepper`, 1 to 64, 1
  by default, each step saved): the jobs' `ocr` lane and the engines kept
  loaded.

The last two depend on the first: they hang under its switch
(`.setSubRows`), idle while it is off. They are there only where the
server runs OCR itself, not
where the window reads the pages (the apps, macOS before 15); which rows
apply is the options' `text_recognition` (`ocrShown`), and with none the
section is left out (a failed read says so in its card). Settings search
finds each under OCR, for admins alone (`admin()` entries of the
Maintenance pane, with OCR, scan, Tesseract and text recognition among
their words).

The guests' rows (Users › Sign-in, under Gamma Cloud's,
[SettingsGuests.jsx](../../frontend/src/settings/SettingsGuests.jsx))
are the **Guest sign-in** switch over `/api/admin/settings`
(`guest_logins`, on unless an admin turns it off — off, the login page
shows no guest button and `POST /api/login-guest` is a 403) and, nested
under it (`.setSubRows`) since they describe guests only, **Guest
workspaces last** (a `UnitInput` in hours, `guest_ttl_hours`, saved on Enter
or blur), **Most guests at once** (the server option `guest_max`, 1 or
more, saved through `serverOptions.js`; past it new guests are turned away
until one expires) and the **Demo mode** switch
(`demo_mode`: the login page leads with Try the demo and folds the password
form behind Admin sign-in; the guide offers the first-paper tour on
arrival). The three are disabled while guest sign-in is off. Where the public demo's environment sets one
(`GAMMA_GUEST_TTL_HOURS`, `GAMMA_GUEST_MAX`, `GAMMA_DEMO`) the control is
disabled and the hint names the variable ([guests.md](guests.md)). The rows are left out where
no switch could bring guests back (`guest_logins_available: false` in
`GET /api/admin/settings`: a hosted container, a share host,
`GAMMA_GUEST_MAX=0`).

Administrators confirm the **Public server URL** under Server › This server
(hint "The address people, apps and assistants reach this server at"; who
needs it, assistant sign-in, Gamma Cloud's Connect, publishing and the
Zotero app, on hover): the row shows
a "confirmed" / "not confirmed" tag and, while the address is unconfirmed or
edited, one Confirm button. It is prefilled from the browser origin but saved
only on confirmation; the saved address immediately configures assistant
sign-in and the MCP host allowlist and persists in the server `settings`
table. It is an https address, or a plain http one on this computer or this
network ([https.md](https.md#plain-http)), which Gamma Cloud does not use. An existing `GAMMA_PUBLIC_URL` environment override is shown
read-only.

**Reports** (Users, `SettingsReports.jsx` `ContentReports`, `GET
/api/admin/reports`), last, under Sign-in: a queue. The section's rule holds
an Open / Resolved `Segmented` with the counts (the open count is the
server's, over the whole table; the box's foot repeats no count), its label a "sent to Gamma Cloud" tag on a
server that forwards them; the tiles, the notice and the `reports` entry
point land on the open ones (`useJumpIntent`). The reports scroll in a
`ScrollBox` (a plain section once read; until then the section's card
holds the loading or failed line, as a row), one row each (`PersonRow`): a glyph for what
it is (a comment, a page, an AI reply) and the reason with a tag naming
it, the text reported, quoted, the reporter's own words, a line with who
wrote it and on which page, who reported it (a visitor without an account
named so) and when, and, on a server that forwards them, whether Gamma
Cloud has it yet; a resolved one says when. Its buttons: *Open* (the page,
in a new tab, where this admin can open its workspace, or the address a
reported published page was read at; an AI reply has none), *Resolve* (or
*Reopen*) and Delete, which asks first, a `danger` icon button named for
the report ("Delete the report from 2 hours ago"). A row that leaves
(resolved, reopened, deleted) goes as a row (ListMotion). A refused one,
or a failed read with Try again, is a `FormNotice` over the list
([api.md](api.md) "Reports").

Gamma Cloud's rows (Users › Sign-in, first, `SettingsCloudSignIn.jsx`
`CloudSignInSettings`) lead with one switch, **Sign in with Gamma Cloud**
(the jump target of Account & sync's Set up and of the `cloud-setup`
notice). Turning it on fills in Gamma Cloud's own address
(`https://account.gammapdf.com`) when none is typed; off saves no address,
which is how the server stores off, but keeps the one typed for the
draft. Off, its hint is "Needed to invite people by e-mail" (Accounts'
*Invite by e-mail…* leads here). Under the switch, while it is on
(`.setSubRows`):
- **Who may join**, a `MenuSelect` of the four policies in plain words
  (`CLOUD_POLICIES`, which the Server pane's plan limits name too through
  `policyName`): Linked accounts only (`refuse`), Matching usernames
  (`claim`), Any Gamma Cloud account (`provision`), Invited people only
  (`invited`). The row's hint says what the chosen one admits, each
  option's hover its own; the row's hover the whole: Refuse only linked
  accounts and people an admin invites by e-mail; Claim the same, and a
  cloud username equal to an unlinked username here takes that account
  over; Provision every verified cloud account; Invited only a cloud
  account someone here invited (to this server, a shared workspace, or a
  shared page or folder) or one an admin approved, anyone else's sign-in
  asking to join (Waiting to join, above). On a hosted container the plan
  sets it (`policy_source: "plan"`) and the hint says so.
- Under Any Gamma Cloud account, the Toggle *Accept published pages*
  (`cloud_share_host`) makes this server the share host people publish
  pages to; it also turns the guest account off and limits the account
  list to exact names ([cloud_accounts.md](cloud_accounts.md) "The share
  host"). A share host's page cap per plan (`GAMMA_FREE_PAGE_LIMIT`) and
  its per-account page hosts (`GAMMA_PAGE_HOST`) are environment only,
  with no row here.
- **Connection details**, a disclosure that is a nested row of its own
  (its chevron in the icon slot), says what is set beside it
  ("account.gammapdf.com · desktop client") and folds two nested rows: the
  **Account server**'s address, and the **Server client**, how this Gamma
  identifies itself to the account server — empty on a local machine (the
  built-in public desktop client); a hosted server enters the client id
  and write-only secret it was given, the secret field showing once an id
  is typed; the inputs refuse browser autofill. The details open by
  themselves where they matter: a server at a public address still on the
  desktop client (`needs_connect`, whose row then offers *Connect*, the
  round trip that brings back a client of its own and reopens Users at
  the switch), settings the environment manages, another account server
  or a client of its own.
Editing shows one *Save sign-in* button as the section's action (a draft,
"Users › Sign-in" in the unsaved question). Values are stored in
the server `settings` table (`cloud_*`), read-only when `GAMMA_CLOUD_ISSUER`
manages them. The login page reads `GET /api/server-config` and shows "Sign
in with Gamma Cloud" while it is on (a share link's sign-in gate too), and
under the Invited policy a foot saying that a newcomer's sign-in asks to
join. The requests that sign-in makes are Users › Waiting to join's
(`GET /api/admin/join-requests`): one person row each, the cloud username,
an `approved` / `declined` tag once decided, and a line with the e-mail
address, where it came from (the login page, or a page someone shared —
the sharer named, never the page), who decided and when. A waiting
request has Approve and a Decline icon button, a decided one a Remove icon
button ([cloud_accounts.md](cloud_accounts.md) "Requests to join").
Account & sync's Gamma Cloud section has the **Cloud account** row
(`CloudIdentityRow`): the linked username and plan with a `linked` tag and
Unlink, or a "Link Gamma Cloud account" button that round-trips through the
account server ([cloud_accounts.md](cloud_accounts.md)). Unlinked, its hint
says what linking gives: free publishing and settings carried to the
person's other servers, on but waiting for Connect too. While sign-in is
off the hint says that instead, and what to do: an admin's "Off on this
server; set up sign-in in Users first" beside a *Set up* button that opens
Users at the sign-in switch; anyone else's "Off on this server; an admin
can turn it on", with nothing to press (no bare `off` tag); the hover
keeps what linking gives.

Search is backed by [settingsSearch.js](../../frontend/src/settings/settingsSearch.js).
Each entry names its pane, the setting's label, its section, its one-line
hint (the row's own words) and English synonyms. A setting one level down
(in a workspace's Manage page, a row's menu) also names the `target` on the
pane itself that the jump focuses. Every query word must appear in the
label, synonyms, hint or section. Entries whose label holds them all come
first; inaccessible management pages are filtered out, and so is an
admin-only section of a pane everyone has (Backups › Backup destinations,
marked `admin()` in the catalog) unless the Server pane is offered. So is
a setting only a native host shows (Handwriting › the pen section,
Apple Pencil or Stylus, marked `hostOnly(flags, entry)`, a flag or a
list), unless the host has every one of its flags as `hostCaps` reads
them (the dialog passes `hostCaps(nativeHost())` as
`searchSettings(query, panes, {host, desktop, touch})`). A setting only the
desktop app reads or offers (Reading & editing › Opening & replacing PDFs › *Add opened PDFs to the
library*, Local agents › Directories and Other servers using these agents, marked
`desktopOnly(entry)`) is listed only with `desktop`
(`IS_DESKTOP`). The results are a card of rows (a `Section`'s, as a
pane's): each a button on a card row's lines, the pane's icon, the label
with the query marked and the hint in the rows' type roles, and "Pane ›
Section" ending on E1. Past six results they group into one section per
pane, its name the header. Picking one opens the pane and focuses the matching
`data-setting` element. Add an entry when adding a new setting:
`tests/settingsSearch.test.mjs` fails when an entry's target is no
`data-setting` its pane renders. The search box and the Keyboard filter
carry their own × (the browser's is hidden).
Some names open a pane at one of its sections: the targets of the bars'
and the highlighters' settings rows, `topbar`, `page-header`,
`viewer-tools` and `highlighters` (Toolbars at the Top bar, Page header,
Viewer tools or Text highlighters section; `topbar:<id>`,
`page-header:<id>` and `viewer-tools:<id>`, `settingsItem`, at one item's
tile, focused), the chat's *Manage skills…*, `skills` (Chat at Your
skills), a citation style menu's *More styles…*, `citation-styles`
(Citations at Your styles), and the admins' notices about the server,
`updates`, `server-log` and `databases` (Server at Latest version, at its Log
filtered to the errors, at Check databases), the failed backup task's,
`backup-tasks` (Backups at Automatic backups), a Zotero link's
*Reconnect*, `zotero` (Workspaces at its Zotero section), and the
conflict notices', `synced-workspaces` (Workspaces at its list, the Synced
chip on). `useSettingsNav().go` takes them too. The strip's *Handwriting settings…* names the Handwriting pane
itself (`handwriting`). One table in `settingsNavigation.js` holds them:
`resolveSettingsPane` gives the pane, `settingsSection` the row the
dialog jumps to and `settingsIntent` what the jump hands that row's
`useJumpIntent` (`server-log`'s `{level: "error"}`). Any other name is a pane's own. A link names one as
`/?settings=<pane>` (Gamma Cloud's Export for a read-only Pro server is
`/?settings=backups`, [billing.md](billing.md)): App opens Settings there
once the library has loaded, after a sign-in if one is needed, and takes the
parameter out of the address. A share view ignores it.

The desktop surface has a persistent search header and labeled sidebar. On
phones the rail is the category index, a pane's *‹ Settings* leading back
to it (above). All controls remain reachable by keyboard and touch.

Most preferences apply immediately, the server storage defaults included
(each box saves when it commits). Prompts and the public server URL use a
draft with Cancel / Save (Confirm). Credential, account and workspace editor
dialogs protect unsaved drafts on Cancel, Escape and backdrop dismissal.
`useSettingsDraft(key, dirty, discard, {label, save})` registers a dirty
editor with the dialog's navigation guard. Leaving its pane, or closing the
dialog, raises the question bar: it names what is unsaved when every
draft has a `label` ("Chat › Prompts has unsaved edits.", several joined
as a list; else "You have unsaved edits."), and offers Save beside Keep
editing and Discard changes when every draft has a `save`. Save runs the
saves and carries on once every draft is clean; one a save leaves edited
(the server refused it) keeps the question up, its pane saying why. Chat ›
Prompts, Server › Public server URL, Users › Sign-in and Server › Network proxy pass
both; a `SubDialog` with a `draft` passes its title.

### What a pane reads

The sections of a pane read the server through one store, made each time
the dialog opens and kept until it closes
([settingsReads.js](../../frontend/src/settings/settingsReads.js)): one
entry per path, shared by every section over it. The sections over
`/api/admin/settings` (the Server pane's index, public URL, online
services, plan and files and scans, the Users pane's default quota,
sign-in and guests) make one request, and what one
of them saves the others show, on either pane. `useSettingsRead(path, {poll})` gives a section the entry
(`data`, `error`, `set` for what a write answered, `reload`); a read whose
answer is less than three seconds old, or one already on its way, is taken
rather than sent again, and only the newest read sent lands: one asked for
again after a change goes out at once, and an answer that lands after a
write to the same path is older than what the write brought, so it is
dropped. A write that changes another path's answer reads that path again
at once: saving the Users pane's sign-in reads `/auth/cloud/status`,
which the dialog, opening on Account & sync, read a moment before and would
otherwise still take as fresh. A form over
read values (`useDraftOf`, SettingsPaneKit.jsx) follows them as they are read
again, unless it was edited since.

`PANE_READS` names each pane's reads, in the order they go out: what the
top of the pane shows first, since the browser keeps six requests in
flight to the server. A pane's reads are worked out from `who` (an
administrator, signed in, the desktop app's window, the translation's
target language for the glossary's path). A read may lead to others once it
lands (Backups: each workspace's snapshots), and one marked `later` (the
server log, the account pickers' directory, the Users pane's invitations,
the Workspaces pane's Zotero connection, and in the desktop app the people an
agent may serve, which asks each server this computer has a channel to)
goes out with the rest without being waited for. They
start together from the pointer or the focus reaching a pane's sidebar
button, so a click mostly finds them in, and from the click itself. A
pane asked for from the sidebar or a search result keeps the one before on
screen, its own button already marked, until its reads are in or 250 ms
have passed (`HOLD_MS`); it then shows with what it has, its placeholders
fading in only after a moment (`.loadingHint`; `Empty`'s and `LogBox`'s
`loading`). A pane whose reads are in shows at once, and its reads go out
again to refresh it in place: a second visit is instant. Settings opened
straight onto a pane (a notice, the chat's AI tiles) shows it at once, its
reads starting together as it mounts. The rail reads one path itself, the
account's computers (`/computers`, one of Local agents' reads), to know
whether to offer that pane: the dialog provides the store rather than
sits under it, so it passes it (`useSettingsRead(path, {store})`), and
the pane, opened, takes that answer. A test checks that every path a
section reads through `useSettingsRead` is named in `PANE_READS`
(`tests/settingsReads.test.mjs`). The Chat pane's skills sections are the
exception: they read the chat's own skill store (`chat/useSkills.js`),
which the "/" menu shares, so naming its path here would read it twice.
Citations' Your styles is another: it reads `citations/citationApi.js`'s
list of the account's styles, held for the tab because the app's copies
and the Export dialog read it too: a store that lives only while the
dialog is open could serve neither.
The AI → Usage pane's `PANE_READS.usage` reads the month over every task
(`usageOf("month")`), what the pane opens on; another period or task the
user picks there is read through `useSettingsRead` the same way, the last
answer kept on screen until its own is in. Models reads the account's
connections through App (`GET /api/ai/settings`, as any AI pane opens);
`PANE_READS.ai` holds an admin's `/admin/ai-providers` alone, for Shared
with everyone. Language & translation reads two
paths so: another language's glossary, once the glossary's menu picks it,
and what the translation's model takes (`modelInfoOf`, for the effort and
the speed under Translate with), which is not one of the pane's reads
because it asks the model's provider and only those rows wait for it.
At 150 ms of latency the Server pane, measured while it still held the
sign-in, guests, storage-defaults and reports sections that are now in
Users, made 8 requests in two waves and switched once, at 208 ms, with
every section in place (at once after a hover); read section by section it
made 12 in five waves, the sections jumping down four times as the ones
above them filled. Its reads now are the status, the settings, the Zotero
app, the proxy (the Overview's Network tile) and the snapshots, the log
`later`; the shared AI entries are read by Models and the shared
workspaces by Workspaces.

## Bars: order and modes

Three bars take an order and a mode per item from the user: the topbar,
the page header (the buttons beside a page's title) and the viewer's side
strip (the column of buttons at the left edge of the PDF and the notebook
view, `.pdfZoomOverlay`). Settings → Toolbars › Top bar, › Page header and
› Viewer tools edit them. All three run on one pure model,
[shared/model/barLayout.js](../../frontend/src/shared/model/barLayout.js)
(`tests/barLayout.test.mjs`).

**The registries.** A bar is a list of items in their default order, given
to `defineBar`:

- [app/topbarItems.js](../../frontend/src/app/topbarItems.js), `TOPBAR`:
  Add, Background tasks, Search, Share, the sync pill, the Inbox and the
  View menu.
- [app/pageHeaderItems.js](../../frontend/src/app/pageHeaderItems.js),
  `PAGE_HEADER`: Comments (the page's own thread), Document (the attach
  popover, or the attached document's menu), Paper metadata, Export and
  Delete, each shown or hidden.
- [app/viewerToolItems.js](../../frontend/src/app/viewerToolItems.js),
  `VIEWER_TOOLS`: Zoom (zoom out, zoom in and fit to width as one item, the
  three buttons the tour's `viewer.zoom` points at), Handwriting tools
  (the pen), Record audio, Text highlighter, Translate, Notebook paper,
  Notes view and Selection mode. The default order is the strip's former
  fixed one, with the text highlighter after Record, so the PDF and
  notebook tours meet the tools they share in the same places.

Each entry gives its id (its key in the preference), its Settings card's
label and hint, its search synonyms and the modes it offers, listed in the
bar's order (`BAR_MODES`: always, auto, hidden), with `mode` its default
where that is not the first (the sync pill's `"auto"`). A tile's menu
offers an item's choices in that one order (`bar.modesOf`,
`bar.placesOf`), never the order an entry lists them in, so a choice
stands in the same spot from one tile to the next whatever each one's
default. Where a strip tool applies is not written by hand:
`toolWhere(item)` words it from the viewers whose `tools` hold it
([documents/viewers.js](../../frontend/src/documents/viewers.js)), "In the
PDF and Picture viewers", with ", on touch screens" for the one marked
`touch` (Selection mode), and Settings' strip preview fades a tool the
viewer shown lacks. A topbar
entry also names the popover it opens and, with `phone: false`, that the
phone's bottom bar has no room for it. An entry may offer `places`, where
it stands while pages are side by side ([tab_groups.md](tab_groups.md)),
with `place` its default where that is not the top: `"top"` on the bar, or
`"pane"` at the end of each pane's tab strip, acting on that pane's page.
A menu reads them *Show on the top bar*, then *Show in each pane*, for
every item. Search,
Share and the View menu default to the panes, Add, Background tasks and
the Inbox to the top;
the sync pill offers none, so it stays on the bar. The viewer's strip has
no places.

**What is stored.** `topbar` (`gamma-topbar`), `pageHeader`
(`gamma-page-header`) and `viewerTools` (`gamma-viewer-tools`) are
account preferences, each
`{ order: [ids], modes: { id: mode }, places: { id: place } }` (`places`
holds only the items that offer them, so the strip's is empty).
`bar.normalize` is their codec:

- an unknown id is dropped, and a repeated one kept where it first stands;
- an id the order lacks (an item a later release adds) goes right after
  the item before it in the registry, at the start when it is the first,
  so it lands beside its neighbours wherever the user put them;
- a mode or a place its item does not offer becomes the item's default,
  and a value stored before places existed reads with every place at its
  default;
- anything but an object reads as the default, and so does a value in an
  earlier shape (the topbar's flat `{ id: mode }` map): there is no
  migration.

`pageHeader` alone starts as `{}`, which its codec keeps (the profile
drops a `null`), meaning none is stored: `pageHeaderLayout(stored,
pageExportButton)` reads the default then, with Export hidden for an
account that had turned the released builds' Export button switch off
(`pageExportButton`, still read, with no row; its section's tag holds
it). The first edit stores a whole layout, which wins from then on, and
Reset stores the default rather than `{}`.

Consumers call `bar.read(value)`. The edits Settings makes are
`bar.setMode(value, id, mode)`, `bar.setPlace(value, id, place)` and
`bar.move(value, id, to, isVisible)`: `to` is a slot among the items
`isVisible` keeps (`moveVisible`, the same step the handwriting strip's
presets take), and the others keep their places. `bar.isDefault` compares
order, modes and places.

**The modes:**

- **always**: on the bar.
- **auto** (topbar only): on the bar while it has something to say.
  Background tasks shows while a task runs, failed or has a file to
  download, and the Inbox while something is unread. The sync pill's auto
  is "on the pages that sync", which `MirrorPopover` judges itself, and
  its always is "on every page of a workspace that syncs some".
- **hidden**: a row of the bar's menu instead: the account menu for the
  topbar (More on a phone), the ⋯ menu at the strip's end for the strip.

**Where each item goes.** `bar.place(value, { phone, split, guide, open,
active, pinned })` returns `[{ id, item, at: "bar" | "pane" | "menu" }]`
in the layout's order, and App renders each bar from it through a
renderer per id, so the Tab order is the order seen. On a phone an item
marked `phone: false` is a menu row in every mode. Otherwise an item is
shown while a tour runs or a hint is offered (`guide`: steps point at
every item), while it is `pinned`, or as its mode says (an auto item with
something to say in `active`, or whose popover is `open`). An item shown
is at `"pane"` when `split` (pages side by side) and its place is the
panes, else at `"bar"`; a hidden one is a menu row wherever its place.
Whether an item applies here at all is App's to say; `place` only says
where it would go.

**The topbar.** A button off the bar is never gone. Its row in the account
menu opens the same popover, and its shortcut still works, Ctrl+F for
Search. The popover's anchor stays where the button would be, zero wide
(`.offBar` in app.css), so the popover opens in its usual place. An open
popover keeps an auto button on the bar, so the bell does not vanish while
its items are read. The account menu lists the hidden buttons in the
layout's order. On a phone the bottom bar follows the same layout for Add,
Search, a page's Share and the sync pill. Background tasks, the Inbox and
the View menu never fit there, so they are rows of the More sheet in every
mode; the More sheet is the same account menu. Home, Back and the tabs
keep their places before the items, and Account & settings comes last:
the account menu is where hidden buttons go, and the way back to this
setting. A `syncPillScope` (`gamma-sync-pill`) left in a profile from
before this preference is not read.

**The strip.** App leaves out what does not apply to the open viewer: the
pen and Record on a read-only page, the text highlighter there and outside
a PDF, Translate outside a PDF or in a share,
Selection mode there too and off a touch screen, Notebook paper and Notes
view outside a notebook (Paper on a read-only one as well). A tool in use is pinned to
the strip whatever its mode, so what was switched on from ⋯ stays in reach
to switch off: the pen while its tools are open, Record while it records,
the armed text highlighter while one is on (its button alone, when the
item is hidden), Translate while it translates or shows a translation, Paper while its panel
is open, Selection mode in rectangle mode. While some applicable tool is
hidden the strip ends with a ⋯ button ("More tools"). Its menu opens beside
the strip, where the translate button's menu opens (`stripMenuAt` in App),
and lists the hidden tools in the layout's order: Zoom out, Zoom in and Fit
to width; Handwriting tools; Record audio, or Stop recording; Text
highlighters ▸, a row per highlighter with its key, which arms it, and Turn
off the highlighter while one is on; Translate's
current action; Paper of this page; Notes view; Toggle selection mode;
then Customize…. A row closes the menu. Translate hidden is how the
translate button is turned off, so there is no separate translate switch:
Toolbars › Viewer tools' Translate is the button's one control (Language
& translation has no row for it), and `SECTION_PREFS` lists `viewerTools`
under that section alone.

**The text highlighters** are the item's buttons, one per highlighter on
the strip ([Text highlighters](#text-highlighters)), in a `.stripMarks`
group (`data-guide="viewer.highlighter"`, set off by hairlines once it
holds two). The Viewer tools item (*Text highlighter buttons*) shows or
hides the group as one, as Zoom's three buttons go together. The
miniature draws it as the shown highlighters and its tile's menu leads to
Text highlighters (*Edit highlighters…*); while it is hidden, that section says the
highlighters are in the strip's ⋯ menu and offers *Show on the strip*, so
the two read as one switch.

**The page header.** App draws a page's configurable buttons from
`pageHeaderPlaces(layout, applies)`, in the layout's order, each where it
applies as before: Comments where comments are on (a share's visitors
too), Document where a document can be attached or is, Paper metadata on
a PDF or a page with a record, Export always, Delete outside a share
where the page may be trashed. The state chips beside them (the editing
mode, Notebook, the Zotero badges, the synced folder) are not items: they
say what the page is and stand before the buttons whenever they apply. A
hidden button that applies is a row of the ⋯ at the buttons' end ("More
page actions": *Comment on this page*, *Document* or *Attach document*,
*Paper metadata*, *Export…*, *Delete this page*, then *Customize…*), the
same `BarMore` the strip ends with; comment on the page, the Document
menu and Delete have no other way in, so the ⋯ is what keeps a hidden
one in reach. The Document and metadata popovers keep their anchor where
the button would be, zero wide (`.popoverAnchor.offBar`), so a row opens
them in their place (the metadata popover measures it as it opens); a thread from the comment row hangs from the ⋯.
While pages are side by side the other pane's stand-ins
(`workspace/PagePane.jsx`) follow the same placement, ⋯ included
(`shared.pageHeader`, the layout in effect). In the Notes window the
buttons, chips and ⋯ stand in the window's title bar after its title, as
the chat's controls do in the Chat window, and the title row keeps the
title, the labels and who else is here (a narrow window takes the
buttons onto a second row of its bar); where the notes are no window
(the center, a page in a group) they stand beside the title
(`InWindowHeader`, [ui-design.md](ui-design.md#dock-windows)).

**Ways to the setting.** A right-click or a held finger (`menuPress`) on
the topbar's own background or one of its items' buttons, not on a link,
a tab, another button or a popover, offers "Customize top bar…"; on an
item it first offers its own choices (`barItemRows` in
`app/barItemMenu.jsx`, the rows its Settings tile's menu has too): under
*Show* its shown modes where it has more than one (the sync pill's
*Synced pages* and *Every page*, Background tasks' and the Inbox's
*Always* and their auto), under *While side by side* *Show on the top
bar* and *Show in each pane*, the ones in force checked, which store at
once. On a button of the page header (not one that opens a menu on the
press) it offers "Customize page header…". A
pane's strip, while pages are side by side, has the same menu. With one
group the bar's menu also offers *Split right*, and while split *Join tab
groups* ([tab_groups.md](tab_groups.md)). On the strip, except the
translate button, the text highlighter and the ⋯, which have their own
menus, it offers "Customize viewer tools…". The strip's and the page
header's ⋯ menus end with Customize….
They call `openSettingsPane("topbar")`, `("page-header")` and
`("viewer-tools")`: section entry points of Toolbars in
`settingsNavigation.js`, which the dialog opens at the section's header.
Pressed on an item (App's `barItemAt`, and `stripItemAt` for a strip
tool by its anchor), the menu's Customize… names it,
`settingsItem("topbar", "search")` → `"topbar:search"`: the dialog opens
at that item's tile, whose `data-setting` is the item's label, and
focuses it.

**The editor.** Each bar is a card of tiles, as a phone's quick settings
are edited: [settings/BarConfigurator.jsx](../../frontend/src/settings/BarConfigurator.jsx)
says what the zones mean for its bar and draws the miniature, on the
shared [TileEditor](#settings-primitives), in a plain `Section` (the card
is the editor's own) whose action is Reset: the bar's default order,
modes and places, disabled while they are, its pill ("Top bar reset.")
offering *Undo*, which stores the layout from before. In the card:

- **Preview**, a `Segmented` at its head, which decides what the zones
  are. The top bar's *One pane*: **On the top bar** and **In the account
  menu**; *Side by side* adds **Beside each pane's tabs** between them;
  *Phone* (a phone-wide dialog opens on it): **On the bottom bar** and
  **In More**, where the items marked `phone: false` stand muted and out
  of the drag whatever their mode, titled that a phone's bar has no room
  for them (they are moved in the other previews). The strip's preview
  is per viewer whose strip has tools (PDF, Notebook, Text, Picture):
  **On the strip** and **In the ⋯ menu**, a tool the previewed viewer
  lacks faded. The page header has no preview: **Beside the title** and
  **In the page's ⋯ menu**, its zone of buttons led by one muted tile,
  *Page status*, for the state chips.
- **The miniature**, a read-only picture of the bar as the layout makes
  it, sketched in the app's surfaces: the fixed chrome muted (Home, Back,
  the tabs and Account on the top bar; the view tabs and More on the
  phone's bottom bar; the page beside the strip; the page's title, and
  the ⋯ while something hidden applies), the items as small chips (the
  strip's own glyphs: Zoom's three, a mark per shown text highlighter), an
  auto one dashed. The tile being dragged, or whose menu is open, is
  ringed on it. Side by side it draws both panes with the items placed
  there. The strip's stands beside the zones above a 40rem pane.
- **The zones**, each a box of tiles; the hidden one is the dashed tray.
  A tile is the item's icon in a round over its label (the round tinted
  in the bar's zones, plain in the tray), its tooltip the item's hint, the
  auto mode's tip and the caller's note (where a strip tool applies,
  `toolWhere`; the phone's More); an auto tile is dashed with a dot.
- **One muted line** under the zones: how a tile moves, and while one is
  drawn, a dashed sample with "Shows only when it has something to show"
  and a faded one with the viewer's "Not in the … viewer".

A drop is one pure edit, `bar.drop(value, id, zone, to, {split, phone,
isVisible})`: a mode, a place and a move together, `to` counted among
the zone's tiles as drawn. Into the tray an item is hidden; out of it,
it takes its default mode, or its first that shows where the default
hides it (the sync pill as *Synced pages*); on the bar or the panes of
the side-by-side preview an item offering places takes that place.
`bar.zoneOf` says where an item is drawn and `bar.accepts` which zones
take it; one that does not (the panes for the sync pill) dims, says "It
stays on the top bar" and draws no bar, and a release there changes
nothing. A press on a tile opens its menu: its own choices
(`barItemRows`, as App's right-click: *Show*, and *While side by side*
outside that preview, whose zones are the places), the caller's rows
(the strip's text highlighter buttons: *Edit highlighters…*), the move
to each other zone (*Hide in the account menu*, *Show on the top bar*,
*Show beside each pane's tabs*, *Hide in the ⋯ menu*, *Show beside the
title*, …) and *Move earlier* / *later*. `filter` leaves out what does
not apply (the Inbox for an account without one): it keeps its place in
the order, since `bar.drop` gets the same filter.

The root is `.tileCard[data-frame]` ("topbar", "strip", "header"),
never one of the app's own class names (`.topbar`), whose global rules
would reach in. It is on the layout grid
([ui-design.md](ui-design.md#grid-and-alignment)): see TileEditor below.
Inside a miniature the bar keeps its own density: it is a drawing, which
the grid probe does not measure.

**Adding a bar.** A registry file calling `defineBar`, a `PREFS` entry
with `json(BAR.normalize)`, a `SECTION_PREFS` line, a `<BarConfigurator>`
in its pane (`title` first, then `scope="account" prefs={…}`, since
`tests/sectionPrefs.test.mjs` and `tests/settingsSearch.test.mjs` read the
call site; a new kind of bar is a new `frame`: its zones' words and its
miniature), settings-search entries from the registry, an entry point in
`settingsNavigation.js` (`SECTIONS` and `BARS`), and App rendering
`BAR.place(...)` through a renderer per id, a hidden item a row of its
menu (`BarMore` for a bar that ends with a ⋯). A new item on an existing
bar is a registry entry, its icon in the pane's map and its renderer in
App. `tests/topbarItems.test.mjs`, `tests/viewerToolItems.test.mjs` and
`tests/pageHeaderItems.test.mjs` hold the registries to the model.

## Text highlighters

How a text highlight marks its passage is its style
([api.md](api.md) "The highlight shape", `shared/model/markStyle.js`):
the wash, an underline, a wavy underline or a strikethrough. A line draws
in the colour's line tone (`palette.js lineColor`, `gamma/colors.py
line_color`, held to the same answers by `tests/shared/colors.json`): the
colour itself, opaque, when it is dark enough to read as a thin line, else
a deeper tone of its hue (lightness 0.42); a flipped page draws
`darkPageLine`. The PDF draws each of the passage's line boxes with a
`data-hl-style` (app.css): a gradient line at its foot or across its
middle, or a masked wave, about a tenth of the line's height and 1.5 px at
the least, and a faint wash under the pointer or while it is the active
card's. The notes draw a line highlight's marker as its glyph
(`shared/ui/MarkGlyph.jsx`) in place of the dot.

**A highlighter** is a style and a colour, named if the person likes: the
account's `highlightPresets` (`normalizePresets`, the only shape a write
stores), an ordered list of up to 12 `{id, name, style, color: {hex,
alpha}, hidden?}`. `name` is `""` for one called by its look ("Underline in
Blue", `presetName`), which follows its edits; `color` is a swatch, concrete
as a swatch is (a palette edit never moves it); `hidden` takes it off the
strip. The list is the shown ones first, at most four
(`MAX_SHOWN_PRESETS`; a fifth is written hidden), then the hidden ones,
and its order is the strip's, the popup's, Settings' and the keys' (1–9,
`presetKeys`). The normalizer keeps a name as typed, keys it does not
know while an item serialises under 512 bytes (as the pen presets do,
[handwriting.md](handwriting.md)), and shows the first when all are hidden;
it is idempotent, so two devices converge.

An account starts with none stored (`[]`), and the list in effect is the
seed (`seedPresets`): one wash highlighter, `h0`, in the colour the
released builds' single highlighter had (`highlighterColor`, which this
build only reads), else the Text highlights group's first swatch: an
upgraded account sees the button it had. The first edit of any kind stores
the whole list in effect (each of useTextHighlighter's commands edits that
list). Released builds go on writing `highlighterColor`
after that, and this build ignores it: until they update, the same account
can show another colour for its first highlighter there.

**Which one is armed** is session state, like the pen strip's armed pen
(`pdf/highlighterState.js`, held by `pdf/useTextHighlighter.js`, which App
calls once): its id, resolved against the list on render, so one removed
elsewhere turns the highlighter off. Armed only where a highlight can be
made: a pane whose `tools` hold `highlighter` (`documents/viewers.js`: the
PDF once it has its address, and a text file's code view) on a page the
reader may write on. The strip's buttons, the keys 1–9 and the command
palette's toggle and next follow that one gate. While one is, PdfViewer's
`highlighter` prop is its selection tint (`selectionTint`: the wash it
lays, or its line's tone at a quarter): a text selection ended by a
mouse's `mouseup` or a pen's lift (`pdf/textDrag.js`), not a finger's,
goes to `onSelectionFinished` with `{highlighter: true}` instead of
opening the popup, and App adds it in the armed highlighter's look with
its note open for typing (for a mouse: a pen's waits for a tap on its row,
as the focus would raise the on-screen keyboard, `touchTyping()`). App
returns the new highlight's id, and at once
for a pen, once the mouse moves on for a mouse
([ui-design.md](ui-design.md#the-pdf-viewer)), the bar over that highlight
opens (`kind: "made"`). A finger's selection still gets the popup, with the
armed highlighter in it ringed (`.armed`, `aria-current`; one armed from the
hidden ones joins the row, as on the strip), so one tap marks with it. An
area drag gets the popup with its swatches alone, and a selection that
places a highlight waiting to be moved only the Move button. Opening the pen's strip turns the highlighter off and arming one closes
the strip: both take a drag on the page.

**In the code view** the same holds for a range of lines
([documents.md](documents.md) "Viewers"): a selection a mouse or a pen
lets go of reaches the surface's `onAnchor` with `{highlighter: true}`,
and App's one `finishSelection` (the PDF's `onSelectionFinished` too)
stores it under `text_position` in the armed look; the bar over it is
the surface's `onHighlightAction`, App's `madeHighlightAction`, the PDF's
own. A line style draws as on the PDF (`markStyle.isBox` is a PDF area's
or a region's alone).

**Nothing but a highlighter's own edits changes it.** A swatch or a style
picked in the popup, the bar over a highlight and a highlight's menu each
change one highlight and write no preference.

The tools (`pdf/MarkTools.jsx` on App's `MarkToolsContext`, the hook's
`markTools`; `pdf/HighlighterStrip.jsx`):

- **The strip** (`HighlighterStrip`): a button per shown highlighter, its
  look (`HighlighterGlyph`: the marker icon over a bar of its colour for
  the wash, as the single button always drew; its line in its colour
  otherwise), and one armed from the hidden ones pinned after them
  (`.pinned`, a dashed top line) so it can be turned off. A tap arms it, a
  tap on the armed one turns it off, a right-click or a held finger opens
  its menu. Named "Text highlighter: {name}", titled with its look, its key
  and both gestures (and, while it is the only one, that Duplicate makes
  more). A short viewer scrolls the strip's column
  (`.pdfZoomOverlay` max-height) rather than run it into the boxes above
  and below.
- **Its menu** (`HighlighterMenu`), an editor: its glyph and its name
  (typed straight into the list, whose saves wait a moment, `prefs.js`;
  its look as the placeholder), its style row and its swatches (each edit
  keeps the menu open), *Color group ▸* (the Text highlights picker's
  group, with two groups or more: `GroupRows`, a `menuitemradio` each, its
  first six swatches as its icon, how many more beside its check), then
  *Highlight with {name}* or *Turn
  off the highlighter*, *Move up* / *Move down* within its group (the pill
  names its new key), *Duplicate* (an unnamed copy right after it, armed,
  the menu going on to the copy; past a full strip it is hidden, and the
  pill offers *Put it on the strip*, `swapIntoStrip`), *Hide from the
  strip* or *Show on the strip* (the pill's *Show*), *Hidden highlighters
  ▸* (a row arms one, pinned while armed), *Remove* (the pill's *Undo*
  puts that one item back at its place, `restorePreset`) and *Edit
  highlighters…*. Hide and Remove are greyed at the last shown one: the
  strip never empties.
- **The selection popup** (`TipMarks` in `PlainTip`): one row of the Text
  highlights swatches, drawn in the popup's one-shot style (the wash until
  the fold says otherwise; a line style draws each swatch as its line,
  `.markLine`), the shown highlighters as glyph buttons (`.markBtn`, a
  square, "Highlight as {name}"), but a wash highlighter in exactly a
  swatch's colour is that swatch (its name, key and ring on it:
  `popupMarks`), the fold's button (a chevron, or the one-shot style while
  that is a line), then the popup's tools. The fold holds the one-shot
  style row (*Mark as*, local to this popup), *More highlighters* (the
  hidden ones), the colour group (two groups or more; the same rows, a
  radio group there, which the arrow keys walk like the style row) and *Edit
  highlighters…*, which puts the popup away and opens Settings at the
  section (the `highlighters` entry, `settings/settingsNavigation.js`).
  Keys 1–9 press the highlighter at that key while it is open, and Enter
  the armed one unless a control has the focus (`popupKey`; not in a field,
  a dialog or a menu, nor over an area).
- **The bar over a highlight just made** (`made`, its look `own`): the
  swatches in its own style, "Change to {color}", change its colour alone;
  the highlighters ("Change to {name}") its look; the fold's style row
  restyles it in place and the bar stays; *Save look as highlighter*
  (while no highlighter has its look); and *Remove highlight*, which
  deletes it (PdfViewer's `onHighlightAction`: "mark", "style", "save",
  "remove", "comment", "link").
- **A highlight's menu** (`MarkMenuRows`, its right-click or held finger;
  a translated paragraph's Highlight row, `nested`): the swatches in its
  style and the highlighters, a press giving it that colour or look and
  closing the menu; for a passage (not an area or a link region) the style
  row, which restyles it in place and keeps the menu open for a colour;
  *More highlighters ▸* (not when `nested`: a flyout of its own would close
  the one it is in); *Save look as highlighter* while no highlighter has
  its look (the pill says where it went: the strip, or Hidden highlighters
  with *Put it on the strip*). Restyling keeps the block, its notes,
  comments and place (App's `changeHighlightMark`).
- **Keys** while one is armed (`highlighterKey`, the hook's window
  keydown): 1–9 arm the highlighter at that key, its own key or Escape
  turns it off; never in a field, a dialog, a menu, a popover or a review
  card (whose Escape closes it), or while the pen's strip is open (whose 1–9 are its presets'). After a release the new
  highlight's note has the focus, so they act once it leaves the note. The
  palette commands *Text highlighter on or off* (`pdf.textHighlighter`:
  the last one armed, else the first) and *Next text highlighter*
  (`pdf.nextHighlighter`) are unbound, for a chord with a modifier, which a
  note lets through ([hotkeys.md](hotkeys.md)).

**Settings → Toolbars › Text highlighters** (`settings/TextHighlighters.jsx`,
after Viewer tools; `SECTION_PREFS` "Text highlighters": `highlightPresets`,
and `highlighterColor`, which only seeds the first): a plain section whose
rule holds *Add highlighter* (the next look none has: a wash in the first
swatch no wash highlighter has, then an underline, and so on; it opens the
new one's editor) and Reset. It is drawn on the editor the bars use
(`TileEditor`, one grammar for the pane): the zone **On the strip** ("2 of
4"), then **Hidden highlighters** as the tray ("In a highlighter's menu",
the strip menu's *Hidden highlighters*), a one-line hint under them ("Up
to 4 show on the strip; keys 1–9 choose them in this order", its title
adding that the hidden ones count toward the keys too), and the editor of
the selected tile under a hairline. A tile is a highlighter's look
(`HighlighterGlyph`) in its round, its name, and its key as a badge. A
press selects it for the editor (`aria-current`; the editor always shows
one, the first on the strip until another is picked), so its menu is the
right-click's or Shift+F10's: *Duplicate*, *Show on the strip* or *Hide
from the strip* (the move to the other zone), *Move earlier* and *Move
later* (which keep the menu open) and *Remove*, greyed as on the strip (at
four on the strip, at the last shown one, at twelve). The editor is
TileEditor's form (`.tileForm`): the look in its tile, its name
(`NameInput allowEmpty`, its look as the placeholder) where a media row's
words stand and its key at its head, then the rows *Style* and *Color*
(the Text highlights swatches and *Another color*, the `ColorPicker`), and
on its last line the menu's actions as buttons, greyed the same way:
*Show on the strip* or *Hide from the strip* (one button, so the focus
stays on it), *Duplicate* (the copy's editor opens at its name) and
*Remove* (the focus and the editor go to a neighbour's tile), so a finger
reaches every action. A tile drags within its zone or across, and Alt
with the arrow keys moves it: `hl.moveTo(id, {hidden, to})`
(`movePresetTo`, markStyle.js) under the strip's caps, which are the
zones' `accepts`. Over a zone that refuses it (a fifth on the strip, the
last one off it) the zone dims and its head and the live region say why,
and a release there runs `moveTo`, whose refusal the pill says
(`onRefuse`). While Viewer tools hides the strip's highlighter buttons, a
notice at the card's head says these are in its ⋯ menu, with *Show on the
strip*. No set of highlighters comes ready-made beyond the seed: what each
one means is the reader's, made with Add highlighter, Duplicate or Save
look as highlighter. Reset stores `[]` again, which brings the seed back;
it leaves `highlighterColor` alone, which released builds still read.
Every tile and row runs the hook's own command (App hands its
`textHighlighter` to the section as `hl`), so each says in the pill what
the strip's menu says: Remove with *Undo*, Hide with *Show*, a Duplicate
or an Add past a full strip with *Put it on the strip*, a move its new
key, a move across (onto the strip its key; off it, with an *Undo*;
refused, why), and Reset "Text highlighters reset." with an *Undo* that
stores the list from before it. A Duplicate here arms nothing
(`duplicate(id, {arm: false})`).

## Chat settings are global

The chat's shortcuts edit the **same shared preferences** as Settings: the
composer's model chip (model, reasoning effort and Fast: a panel that
offers only what the picked model takes, [ai.md](ai.md#the-model-chip)) and the header's ⚙ popover. The chip is
the one control of the effort and Fast: Settings has no row for them. The popover
is a title with **All settings…** (Settings → AI → Chat), then a band each,
split by hairlines: the single-paper context budget (Single paper, as
Settings › Chat › What a message reads names it), the **Assistant tools**
switch and the tool permissions, the token counts.
The popover's Assistant tools switch edits the global `agentEnabled`
preference, worded as Tools & permissions › Tools words it; there is no
conversation-local tools override or reset on New chat.
Permissions remain scoped by chat kind (folder, PDF, notes), applying to all
chats of that kind. Each is a state menu: Allow, Ask (an approval card before
each call) or Off. Settings shows a row per kind, its preset in a menu
and its tools counted by state, over a table that compares all three
kinds tool by tool, folded under Each tool. The chat popover shows its kind's, while the tools
are on: the four presets as `IconChoices` tiles, two to a row, each saying
what it allows (none pressed for a custom set), then **Each tool**, a
disclosure that counts the tools in each state (the words of Settings'
count line) and opens onto the grouped
rows, open from the start on a custom set. They share one catalog: the keys,
groups, states, defaults and presets in `chat/chatSettings.js`, the labels,
hints and synonyms in `chat/toolCatalog.js` (which Settings search makes a
row of each from), the icons in `AssistantTools.jsx`. The journal-sign-in choice is disabled while
fetching is off, with its value preserved. An approval card's **Always
allow** writes the same preference. **Allow in this chat** is not a setting:
it lasts for one conversation and stays in the browser
([ai.md](ai.md#asking-before-a-call-approvals)).

Reasoning effort, speed, the context budgets, the tools switch and the
permissions are account preferences: they live in the profile and follow the account to
every browser. The chat model is the account's chat task, kept on this
server with the other tasks' models (`ai-models`, [ai.md](ai.md#models-for-each-task)),
so the chip's pick reaches every device; credentials keep their own
account key. Context presets change the three text budgets together:
Standard is 60,000 / 6,000 / 120,000 characters, Larger doubles them, and
values that match neither show a Custom tag beside the presets, which
leaves them as they are until one is picked.

## Settings primitives

The kit lays out on the design system's layout grid and is its reference
composition: the lines a section keeps (S0 and E0 for its header's label
and actions and for free text in the pane, S1 for a row's icon, S2 for a
row's text and the hairlines, E1 for a row's control),
the vertical rhythm, the row densities and the type roles are defined in
[ui-design.md](ui-design.md#grid-and-alignment), with the `--layout-*`
tokens they are written in. Every stylesheet under `settings/` holds no
raw space (the `space` ratchet, [ui-design.md](ui-design.md#ratchets)), and
a new widget takes the kit's lines rather than numbers of its own. The
kit's stylesheet, `settings.css`, is startup CSS, since dialogs and
popovers outside Settings draw its rows; what only the dialog draws (its
shell, `PaneHead`, the tiles, the prompt accordion, the colour groups and
their picker, the search results, where a jump landed) is
`settingsDialog.css`, which `SettingsDialog.jsx` imports first, so it
comes with the dialog's lazy chunk ahead of every pane's stylesheet.
Those stylesheets are global once the chunk loads, and it is preloaded
while the app is idle, so their classes are names no other surface uses:
the toolbar tiles' round chip (`.tileIcon`) was once `.tileGlyph`, the
library cards' glyph class, and put a circle behind every card's glyph a
while after the library opened.

The kit is three modules, by where what they hold is drawn.
[SettingsKit.jsx](../../frontend/src/settings/SettingsKit.jsx) holds the
rows and the small controls a row holds (`Section`, `Row`, `Toggle`,
`Segmented`, `PasswordInput`, `PersonRow`, `Empty`, `FormNotice`,
`RingMeter`/`StorageRing`, the scope tag), which popovers, pages and the
first screen draw too (the account popover's storage ring, the sync pill's
rows, the login page's password box), so it is in the startup chunk and
takes nothing else.
[DialogKit.jsx](../../frontend/src/settings/DialogKit.jsx) holds the editor
dialogs and the forms in them (`SubDialog` › `Step`/`Field`, `CopyField`,
`DialogButtons`, the unsaved-edits guard `SettingsDraftContext` /
`useSettingsDraft`) and the controls that fill a form's width rather than
a row's control slot (`PictureChoices`, `IconChoices`, `CharSlider`): only
surfaces that load on first use draw them (Settings, the share popover,
the chat, the import, export and folder dialogs), so it ships in their
chunks.
[SettingsPaneKit.jsx](../../frontend/src/settings/SettingsPaneKit.jsx) holds
what only the panes use (`PaneHead`, `PaneOverview`, `NavAccountCard`,
`Stat`/`StatText`, `Stepper`, `UnitInput`, `NameInput`, …), which ships with the dialog's
lazy chunk, so a widget no other surface needs goes there. A page one
level down names its way back in `PaneHead`'s `crumbs`, and `action` puts a
control at the head's right end (the workspace Manage page's Open
workspace, Keyboard's filter), which wraps under the title on a line too
narrow for both rather than run into it. Ordinary rows show a small icon, a label, a short hint and a
control; in a card the icon is a muted glyph and the row's hover fill
runs edge to edge, elsewhere (a popover, a dialog) the icon sits in its
tile and the row's hover background is rounded. A `Row`'s label is its
`data-setting`, what a jump or a search focuses; anything else it is given
(a `data-*` a test or a list finds it by) goes on the row, as
`PersonRow`'s does, and a row named by data rather than a setting (a
workspace's, Workspaces' list) passes `data-setting={null}`, so a jump to
a section of the same name never lands on it. A `Toggle`'s row is a `switchRow`,
so a narrow row keeps its switch beside the text without a `:has()`; its
`aria-label` names the switch where the label leans on the row it is
nested under (Local agents: *May answer what the agents ask* under a
server's row is *nas.lan may answer what the agents ask*). A `NameInput`
with `onDone` is a field shown only while a name changes (a directory's
Rename): it is called once the field is left, Escape handing nothing on. A
`Section` reads how to look from `SectionLookContext`: "flat" by default
(its label, a hairline rule and its tag and action, the rows as the
header's siblings), "card" inside the dialog's panes, which provide it
(the header, `.setSection.card` with the `data-setting` a jump focuses,
its label an `h3`, then the rows in `.setGroup`, its own sibling, a
`role="group"` its label names; a `SubDialog` sets it back to "flat" for
what it holds). In a card, rows (`Row`, `Toggle`, `PersonRow`'s
`.aiProvRow`, a `ListMotion`'s rows in it too) sit on the grid's lines:
the icon on S1 (`--set-pad-x`, the inset less the card's 1 px edge), the
words on S2, the control ending on E1, at least `--layout-row` high, and
divided by hairlines from their words (`--set-rule-at`); a row with a hint
(`hasHint`, which `Row` sets) keeps its icon on its label's line. A
frameless control at a row's end (a ghost link) is moved out by its
padding, so what it draws ends on E1 with the framed controls. A
`.setSubRows` hangs under its row inside the same card, its rows nested
(their S1 the parent's S2, `--layout-row-nested` high), through a
`Collapse` that unfolds them too (Reading's Custom); a
`PersonRow` is a media row (its 32 px avatar on S1 at the top of its
words, its words on S2m). A card that holds media rows and setting rows
(Models' Connections and Shared with everyone, Users' Accounts) is
`Section density="media"`: its setting rows take the media lead, their
glyph centred in the mark's 32 px slot and their words and hairline on
S2m, so the card keeps one text line.
Anything else straight in a card (a `FormNotice`, a `Caption`, a table)
starts on S1, 12 above and below; a media block (`setMedia`: a gallery, a
chart) takes the inset all round, and an in-card sub-group caption is a
`setSubCaption` (its words on S2, its box ending on E1; after a row, a
hairline over it from S2 as between rows: Appearance's *Color groups*,
Integrations' groups). Any row deeper in a card (a widget's own) looks the
same: the hover fill, a bare muted icon; a widget's own list of rows takes the
card's lines and hairlines with the class `setRows` (a `ScrollBox`'s
content has it, Keyboard's group cards too), a compact list's rows
(`--layout-row-compact`, half a setting row's block padding, so a row
around a small button lands on it too) with `compact` as well (`Section` and `ScrollBox`
take `density="compact"`), and a widget that wants its rows otherwise says
so in its own stylesheet. A `ScrollBox` or a log straight in a card is
the card's own list: no frame of its own, a hairline from what is before
and after it; its head and foot start on S1 and end on E1 either way. A
section without children draws no card, and one without a title (nor tag,
scope or action) no header: a pane that is one card, which a heading
would only name again, the card then standing the pane head's gap below
it like a first header.
`plain` keeps the card's header and drops the card, for a widget that is
its own surface: stat tiles, a timeline, a bar's miniature, a wide table,
a theme gallery. `tone="danger"` is the card with a red edge. A text field in a row's control
slot, alone or beside its tag and button, is one width (`--layout-field`,
260 px at 100 %) and narrows before its button wraps. A list to type (a
textarea) or a pair of fields is a `Row wide`: its control on a second line
under the text, spanning to the row's end, a pair as two equal columns
(`.setFieldPair`: Network proxy's Proxy sign-in, Users › Sign-in's Server client). A section holds one subject;
its settings stay in it even when a few are stored differently (a row's own
`scope` tag says so) rather than splitting into a second section of the
same subject. Put consequences in the visible hint; supplementary `title`
text appears on hover, without a Details toggle. A hint is a line, not a
paragraph: past a dozen words the rest goes to the `title`.
`Section`'s `tag` puts a `uiTag` after its title, which stays the section's
name for search and jumps (Backups › Backup destinations' `admin` tag, a far
computer's *Connected* or *Offline since …*); `Row`'s `tag` does the same
after a row's label, a state in a word that leaves the control slot to the
control (Server › Public server URL's *confirmed*). `Section`'s `chip`
(`{count, tone, title, short}`) is what the section's chip in the pane's
`PaneIndex` says: a count after its title (Server's Data safety in red,
its Log's errors in red or its warnings in amber), or `short` words in
place of a long title (Local agents' "This computer: TIM-PC" reads "This
computer"). `Section`'s `fold` (`{open, onToggle, disabled, still,
summary, id}`) makes a section that folds (Keyboard's groups,
Integrations' Connected apps): its title, with its
`tag`, is the button (`.setFoldBtn`, `aria-expanded`, `aria-controls`
the card's `Collapse`), the line's width with the chevron at its end,
its hover fill a `::before` a little outside the line so the title keeps
S0; the card unfolds under it (`still` at once), header and card in one
column (`.setFold`, `role="group"` named by the title) whose label gap
folds with the card; `disabled` shows it open with the button inert (a
narrowed list). `summary` is what a folded section still says, in a card
of its own that gives way to the rows as they unfold (Connected apps'
digest of who is connected), so a fold is never a bare title; `id` is
the unfolding card's, for a control in the summary that opens it too (its
`aria-controls`). A warning or a note
that appears on its own takes `FormNotice`'s `role="status"` (a plan a
sync turned to its grace period), as an error is an `alert`. A summary that leads somewhere
(a tile, a count, a link to another pane's row) calls `useSettingsNav().go`
("The Settings dialog"), never a prop of its own. A list's Add is its section's
action, a `uiBtn sm` with its 14 px glyph on its header line (Add a
server…, Offer a directory…, Add task, Add style…, Add term), never a row
of its own; a reset is a `uiBtn sm` on the header line too, off at the
defaults, with Undo in the pill
where the old value can come back (the text highlighters, the pens). A
list before its first item is an `Empty` with the list's icon, one still
being read `Empty loading`: in a card or a list's box it reads as a row
(the glyph in the icon column at a row glyph's strength, the sentence in a
list item's size, 14/20/400, in the secondary voice, a state quieter than
the rows' labels, a `.settingDesc` child as its hint line, its `action`
button at the end, a hairline from its words after a row; a button among
the words keeps its own width, and a loading line stays in the hint
voice), centred only where it stands alone
(a popover, the search results); a widget with nothing to show draws that
one line, not its filters, its count or its detail panel. An instruction
a widget gives (what to do here, why a tray is empty) is a `Caption`,
the rows' hint voice on one line, never a box. What failed is a `FormNotice` in the section it
happened in, with a Try again `uiBtn sm` after a failed read. A delete
nothing brings back is `uiBtn sm iconSq danger`, its `aria-label` naming
what goes ("Delete the snapshot from Sep 23, 3:00 AM PDT"); a removal that
can be undone or done again (a person, a directory, a server) is red too.
Use the existing shared controls: `PictureChoices` for illustrated choices,
`IconChoices` for a small exclusive set pictured as icon tiles (the share
popover's audience, handwriting's "Draws with"), `GlyphChoices` for a longer
set of named choices as compact tiles, a glyph beside a one-line name over
a hint of up to two lines, never cut on one, the names of a row on one
line (top-aligned) and two tiles to a row on a narrow pane (the connect
dialog's services, Integrations' assistants), `CopyField` for a command
or a code to copy, a read-only box as tall as its text wraps at the width
it has, and never less than its copy button with the inset around it
(no row count to pass, no grip, nothing to scroll inside it) with its
copy button in the corner, `Segmented` for two or three
short words (it never wraps: on a line too short for it, it scrolls
sideways, its scrollbar hidden, the side with more fading and the chosen
option kept in view; more options than a narrow line holds are a
`MenuSelect`), `UnitInput` for a number with its unit (no spin buttons:
↑ and ↓ step it), `ToggleGroup` for independent chips, `TestResult` for a
Test button's answer (testing, ✓ what was found or ✗ why it failed; the
message may be an element, as Network proxy's lines with their route tag
are; `live={false}` drops its own `role` for lines inside a status region
of the pane's).
An irreversible action sits in the pane's or dialog's Danger zone
(`Section tone="danger"`; the rules are in [ui-design.md](ui-design.md)
"Dialogs"). Editor dialogs share one layout. A `SubDialog`'s title row
carries the × unless `closeButton={false}`. Each `Field` puts the label on
its own line, one hint line under it (a sentence, capital first) and the
control below. A
`DialogButtons` footer's `footnote` says what a disabled primary button
waits for ("Fill in the server and its token to continue."). Editor dialogs
accept a `draft` value for dismissal protection, registered with the
dialog's guard under the dialog's title. See
[ui-design.md](ui-design.md) for shared control styling.

Things a person arranges, in an order and between where they show and
where they are kept, are a `TileEditor`
([TileEditor.jsx](../../frontend/src/settings/TileEditor.jsx), with
`tileEditor.css`), dragged as a phone's quick settings are, never a form
of Position rows: Toolbars' three bars (through `BarConfigurator`) and
its text highlighters. The caller gives the zones (`{id, label, icon,
detail, empty, tray, moveTo, accepts, why, fixed}`), which zone holds each
item, a tile's face (`{label, glyph, title, state, badge, auto, faded}`)
and the one edit a move is (`onDrop(id, zone, to)`, `to` a slot among the
zone's tiles as drawn, true when something changed); the editor knows
nothing else of what its tiles stand for. It draws one card
(`.tileCard`, a `role="group"` named by the section): an optional `head`
(a preview choice, a notice), an optional read-only `stage` beside or
over the zones (given the id being dragged or whose menu is open, to mark
it), the zones, a `caption`, and `below`, the selected tile's editor
(`.tileForm`). A zone is a box with its head (a glyph, its name, a detail,
or why it refuses the tile being dragged, in the warning colour) over a
grid of tiles, as many to a line as fit, each at least 84 px wide at
100 %; a tray (`tray`, where hidden things go) is dashed. A tile is a
button: a glyph in a round over its label (two lines at most), dashed
with a dot for something that shows only while it has something to show,
faded for what does not apply to what is previewed, a badge at its corner
(a key); a zone's `fixed` tiles are drawn muted and dashed, out of the
drag and the menu. A press dragged moves a tile (`useDragOrder` with a
zone per box, "hold": a mouse past 6 px, a finger or pen held, the tiles
`touch-action: pan-y` so a finger's swipe still scrolls the pane); the
zone it would land in is ringed and tinted, a bar stands in the gap where
it would go, the tile dims (`.lifted`) and a ghost of it follows the
pointer; a zone that refuses it (`accepts`) dims and says why (`why`, in
its head and the live region), and a release there calls `onRefuse`. A
press that does not drag is the tap: it opens the tile's menu
(`menuTop`, a row per other zone with its `moveTo` words, off with `why`
where that zone refuses it, *Move earlier* and *Move later* with Alt+← and
Alt+→ as their keys, `menuEnd`), or with `onSelect` selects the tile for
`below`, the menu then the right-click's (a finger's long press is the
drag). Each zone is a listbox with one tab stop: the arrow keys walk it
(↑ and ↓ to the nearest tile a line up or down), Home and End to its
ends; Alt with ← or → moves the tile a place, with Home or End to an end,
with ↑ or ↓ to the end of the zone before or after (refused, said);
Enter or Space is the tap; Shift+F10 or the context menu key opens the
menu, and Escape from it gives the tile the focus back. Each move is said
in a polite live region ("Search: Beside each pane's tabs, 1 of 3") and
the moved tile keeps the focus. On the grid
([ui-design.md](ui-design.md#grid-and-alignment)) the card spans the
pane's column with its content inset all round (S1 to E1, its 1 px edge
inside the inset), its blocks `--layout-block-pad` apart, the caption 8
under the zones; each zone's head stands on the zone's own S1 (12 block
and 16 inline from its edge, the grid probe's TRAYS); the form is an
inspector's (its head a media row's: the 32 px tile on S1, the words on
S2m; its rows a 160 px label column on S1 and the control a gutter after,
one column under a 32rem pane; the probe's FORMS).

A person, or any item of a managed list, is a `PersonRow` (the glyph in a
round avatar, as the rail's account card has it, the name with its tags, the lines under it, the buttons at its end), never a
hand-built `.aiProvRow`: `tags` [{label, tone}] for several (you, admin),
`initial` a letter in the glyph's place (an account in Users), `sub` one
line or a list of them (a report's quote, words and line), `below` what
hangs under it at its full width (an account's personal workspaces, a
job), and any other attribute on the row (`data-report`,
`data-join-request`, a ListMotion `data-motion-key`).
A `Segmented` option's fifth element is a count after its label, in the
hint voice and tabular (a filter's *Errors 3*). A `Stepper` has one way back to its
default, the Reset button after it (off at the default); its readout is
plain text that says each new value to a screen reader, and its `label`
(the row's) names it as a group, so Smaller, Larger and Reset are heard
with the number they change; `disabled` turns its buttons off (a stepper
under a switch that is off). A summary leads
to its detail: a `Stat` or `StatText` given `onClick` is a button with a
quiet › in its corner (the Server's log tile opens the Log at its errors,
through `useSettingsNav`), named "{label}: {value}. {action}" through
`t()`, so a translation sets the punctuation and the order, and with
`pressed` a filter tile, on or off: a quiet ring in its corner while off
(a tile that filters differs at rest from one that only reads), the ring
filled with a check and an `--accent` edge while on; its `tone` colours
its value, not its edge, so a warning never reads as chosen. A tile reads
its label, then its value, then its detail, each on a track the row's
tiles share (a subgrid), so a label that wraps moves its row's values down
together; tiles fit as many to a row as take 160 px, a gutter apart,
spanning the pane's column, and a row of four is four, two or one, never
three over one. A `StatText`'s value wraps rather
than lose its end, and may be parts with a toned one (`[{text: "1 error", tone:
"danger"}]`); a tile's label and hint, like a `Segmented`'s counts, are
`--text-secondary` / `--text-hint`, never the decorative `--text-dim`: a
hint, a count, a list's foot or an empty line reads the hint tone (4.5:1
on every fill it sits on in every theme, [ui-design.md](ui-design.md#type)), and
`--text-muted` is for glyphs. A tile takes a `data-setting` too, which a search entry or
a jump lands on (Usage's Shared tile is the Shared allowance), and the
Usage pane's metric tiles show pressed tiles as a chart's tabs: one on at
a time, the chart drawing it.

The bigger widgets are modules of their own, each with its stylesheet,
so they ship with the lazy Settings chunk and not the startup one
`SettingsKit.jsx` is in (App imports `Empty` and `StorageRing` from it), as
`DialogKit.jsx` and `SettingsPaneKit.jsx` do:

- `ScrollBox` ([ScrollBox.jsx](../../frontend/src/settings/ScrollBox.jsx))
  bounds a list that can grow: past `boundAt` (8) lines (`rows`, by
  default `count.shown`, else its children) a card that scrolls on its
  own below min(420 px, 55 % of the window) or a given `maxHeight` (a
  fixed `height` for a log); a shorter list is as tall as it is, so rows
  that wrap on a phone never make a scroller inside the pane's. Its top
  edge fades where there is more above and its bottom edge casts a shade
  (`--scroll-shade`, deeper in a dark theme) with a firmer hairline at
  the cut where more waits below; a `head` (filters) and a `foot` (`count`
  {shown, total, label}: "12 of 50", none while the list is empty) stay
  put. A list past about 8 items
  puts a `FilterField` in its head and narrows by `listFilter.js`
  (`queryWords`, `matchesWords`; `Marked` marks what was found). Its fill
  is a section card's, and its content is `setRows`: `Row`s and
  `PersonRow`s in it look as a card's. A managed list of rows (Citations ›
  Your styles, the glossary) sits in a `plain` section with the box as its
  card; straight in a section's card the box gives up its frame and is the
  card's list.
- `Timeline` ([Timeline.jsx](../../frontend/src/settings/Timeline.jsx))
  draws history-shaped data (snapshots, runs, changes) as a git log: one
  rail, a dot per item by `dot(item)` → {tone, title}, sticky month or day
  heads (`groupOf`, `timelineGroups.js` `byMonth` / `byDay`), a day column
  said where the day changes (`dayOf`, `dayColumn`: Today, Yesterday, else
  the weekday then the day, "Thu 26"), one line per item (`renderLine`,
  `TimelineLine`, its time `lineTime`'s "9:17 PM" in a right-aligned
  column), a `pending` dot on top for work under
  way, a legend in the foot (`TimelineLegend`). It is a listbox with the
  arrow, Home, End and page keys; `TimelineDetail` shows the selected
  item's `TimelinePanel` beside it on a wide pane and under its line on
  a narrow one, a tinted well with no frame of its own; the box's bound
  grows by the unfolded detail's height (the ScrollBox's `--scroll-extra`),
  so as many lines stay in view beside it. With no item it
  is its `empty` line alone, under its head: no count, no legend, no
  detail panel. The days' words are `shared/lib/dayGroups.js`'s, the
  Inbox's too.
- `SearchSelect` ([SearchSelect.jsx](../../frontend/src/settings/SearchSelect.jsx))
  picks one of many (a workspace, an account): options with a glyph, a
  trailing detail and a status, under group headings, and a search box
  past 8 of them; built on `MenuSelect`'s `listbox(at)`.
- `LogBox` ([LogBox.jsx](../../frontend/src/settings/LogBox.jsx)) is a
  log's section, named once by its `title` (the jump's target): Copy (the
  lines shown) on its rule, its `children` (a switch that traces more into
  it) in the card before the lines, and without children the box is the
  card (`plain`). It filters its lines by level (All · Warnings and errors
  · Errors, with their counts; `level` / `onLevelChange` hold it from
  outside, as a jump that opens a log at its errors does) and by text, the
  words marked; the foot counts the lines and says what the log holds
  (`description`). Every line keeps the level badge's slot, one width
  with a badge or without, so the messages start in one column. A filter
  that leaves no line says why in the middle of the box ("No errors in
  this log.", "No line matches “q”."), with *Show all*, which clears the
  text and the level. An empty log is no box: one `Empty` line in the
  section's card at the rows' text column, the caller's `emptyText` (or
  "Loading…" while `loading`, fading in after a moment), with no filters,
  no Copy, no foot and no tab stop.
- `PaneOverview` ([SettingsPaneKit.jsx](../../frontend/src/settings/SettingsPaneKit.jsx))
  is a pane's summary tiles (Server's, Users') as a plain `Section`
  titled "Overview", so the pane's index starts at it as at any section:
  the tiles one `.setStats` row, and `status` (a loading line, a notice)
  in their place while they are read or could not be, the heading kept
  so the index does not shift.
- `PaneIndex` ([PaneIndex.jsx](../../frontend/src/settings/PaneIndex.jsx))
  is a long pane's sticky bar of section chips under its head, the
  section in view lit, a click bringing its header up under the bar and
  focusing it. No pane wires it: `PaneHead` draws it under itself for
  every pane with at least `INDEX_MIN` (3) card sections, and
  `PaneHead index={false}` leaves it out (the search results' head, and
  Keyboard, whose own bar already sticks under its head). The bar's
  toolbar is named "Sections".
  `usePaneSections` reads the chips from the pane: every shown, named
  `.setSection.card[data-setting]` header not inside a card (`.setGroup`),
  in the pane's order, read again as sections are drawn late or change.
  It reads in a layout effect, so the bar is there on the pane's first
  paint and nothing shifts; while the pane is hidden (a phone's pane
  behind the category index) it keeps its last list, and a
  `ResizeObserver` reads again when the pane is shown. A pane too short
  to scroll lights its first chip; the last chip lights at the pane's end
  only once it has scrolled. A jump from another pane that landed a
  header before the bar was drawn is brought out from under it as the
  bar mounts (`recentLanding()` in settingsNav.js remembers the last
  `landOn` target for 1.5 s). The bar is sticky by the shared
  `setStickyTop` rule (settingsDialog.css: stuck 1 px past the pane's top
  padding, z-index 3, on the pane's surface), which Keyboard's bar uses
  too, and it publishes `--set-stuck` on the scroller, where its stuck
  bar ends, so the pane's other sticky things stand under it: the tool
  table's head (settingsTools.css) and a timeline's detail panel
  (`.tlPanel`, timeline.css).
  A chip's count, tone, tooltip and short words come from its `Section`'s
  `chip` prop (`{count, tone, title, short}`), which the header carries as
  `data-index-count`, `data-index-tone`, `data-index-title` and
  `data-index-short`. Its first chip's box starts on S0, the section
  titles' edge, the chips 8 apart.
- `BudgetSlider` ([BudgetSlider.jsx](../../frontend/src/settings/BudgetSlider.jsx))
  sets a text budget read in pages: a log-scaled slider over 100 …
  1,000,000 characters that snaps to round numbers, "≈ 33 pages" beside
  it in a readout of one width (room for "≈ 556 pages", the most), so
  every track in a card lines up, and the exact characters in the kit's
  `UnitInput`, which commits on blur or Enter, its box sized for seven
  digits beside the unit (1,000,000, the most). On a narrow pane, under
  its row's words, it spans S2 to E1: the track on a line of its own, then
  the pages from S2 and the characters' box ending on E1. The track has no marks:
  which preset the budgets match is the row above them that sets it
  (Chat's Text budgets). The slider says the pages and the characters, and both
  controls are named by `label`. The scale is `charBudget.js`'s (pure,
  `tests/charBudget.test.mjs`), which DialogKit's compact `CharSlider` (the
  chat popover's, `label` naming it too) shares.
- `WorkspaceList` ([WorkspaceList.jsx](../../frontend/src/settings/WorkspaceList.jsx))
  is Workspaces' one list in a `ScrollBox`: chips by kind with their
  counts (a `Segmented` with counts, only the kinds there are); past 8
  rows a search, a sort (Name, Size), a bounded box and the foot's count;
  the open workspace first. The caller draws each row (`renderRow`) and
  holds what shows (`view` {kind, query, sort}, `onView`); the order and
  filter are `workspaceList.js`'s (`listedWorkspaces`, `kindCounts`, pure,
  `tests/workspaceList.test.mjs`). A jump to its section hands its intent
  to `onIntent` (`useJumpIntent`), once the rows are there.
- `SyncLinkRow` (in [SettingsMirrors.jsx](../../frontend/src/settings/SettingsMirrors.jsx))
  is the one row of a synced workspace, a clone, a Zotero link or a
  publication, a kit `Row` (`.wsRow.syncRow`) as every workspace row is:
  the state as its glyph (`data-tone`, `syncRow.css`), the name with
  *open* and one state word (`syncTag`), what it follows and the status
  line (`.syncWhere`, `.syncStatus`), the caller's buttons.

## Verification

`npm test` covers permission presets, their words and the counts a kind's
line says (`tests/toolCatalog.test.mjs`), a text budget's scale
(`tests/charBudget.test.mjs`), search visibility, the section entry
points and the panes' shared reads (`tests/settingsReads.test.mjs`).
After building, `npm run e2e -- --only settings` exercises the actual UI:
preferences and reload, management navigation, a `/?settings=backups` link,
prompt/connection draft guards (a search typed over a draft asking nothing,
the question naming Chat › Prompts, its Save saving and closing, the
rail's Chat over a draft typed after `/?settings=skills` asking nothing
and keeping it),
the section tags (none at rest, *saving* while a change spins),
the bars' layouts (a top bar row dragged by its grip, the header following
it through a reload, an arrow key's move and what the live region says,
Reset; a viewer tool hidden into the strip's ⋯ menu and its Customize…,
the strip's order in the PDF and the notebook viewer; Customize top bar…
from a right-click on the bar's empty space),
shared chat settings, mobile layout (Settings… opening on the category
index, nothing marked current there and Help after the groups in one
scrolling list, a pane's *‹ Settings* back to it, a `?settings=` link straight on its
pane, Appearance (its gallery in two rows, Dark PDF pages on the first
screen; at 320 px and the largest interface size too), Toolbars, Keyboard
(Find by keys saying "Keys" on the views' line) and Reading & editing (Highlight
matching's Custom open, its steppers named by their rows) fitting a phone without horizontal scrolling),
the theme gallery four to a row with Gamma Dark fixing Dark PDF pages on,
Reset colors and Add group on the one Colors card's rule, Reset's Undo, administrator account separation, an
the rail without Local agents where nothing is there to list (a
`/?settings=agents` link opening Models, a search for Codex finding
Integrations), an admin's rail with a computer of the account's shown to
the server (`/api/computers` faked: Local agents first in the AI group,
listing it as one row, *Connected* and *Codex · On*, twenty-one panes fitting a 900 px window, a 640 px one scrolling
the groups alone), and
Backups: a task's row, its run's snapshots selecting the newest in Saved
snapshots and that line's detail leading back to the row; another
workspace picked in the timeline's selector and a replace restore leaving
its "Before restore" line; Backup destinations an admin's alone, tagged
so, last in the pane, one row of buttons while nothing is set up, found
by the search, reached from Server › Data safety's Off-site copies; the bucket
set up from its button in its dialog (an endpoint
pasted with the bucket's name on it taken off) and read back there with
its write-only secret, the unsaved-edit question on Cancel, Test against a
stand-in bucket on loopback (the dialog's and the row's), a backup task that copies its snapshots
there, the lines marked "in the bucket", a copy only the bucket holds
restored in place, the workspaces only the bucket has in the selector's
Only in the cloud and brought back by Restore all…, a copy
deleted from the bucket by its red, named delete, and the read-only summary of a second server
started with `GAMMA_S3_BUCKET`; Google Drive connected with a code and on
Google's page, OneDrive on Microsoft's page (back at `localhost`) and a
task copying to it, its row saying what it holds and the timeline kept
to it by Kept in; and
Server › Network proxy: no pane or search
match for a member, an admin's search landing on it in the Server pane, an `https://` proxy
refused with nothing saved and the refusal gone once the address is
corrected, a Test of the unreachable proxy
`http://127.0.0.1:1` failing every site through it while a typed loopback
address goes direct, an edit clearing the lines, Manual saved and read
back after a reload with the password never shown (an emptied user name
turning its placeholder to "Password"), Reset to defaults, and
the system's settings saved again with the manual proxy kept.
Use `--keep` to retain desktop/mobile screenshots. For concurrent development,
build into a private directory and set `GAMMA_E2E_DIST` to that directory so
another build cannot replace the assets while the suite runs.

## Storage limits

One limit per account: the total uploads quota (`quota_mb`, 0 =
unlimited). One file has no size cap of its own: the quota already bounds
what an account stores, and an upload is spooled to disk as it arrives
(a stored `max_upload_mb` is not read). The server-wide
default is admin-editable in Settings → Users › Accounts (Default quota,
its first row); per-account overrides (NULL = inherit) in each account's
editor (Edit… on its row). It applies to the account's personal
workspaces together; a shared workspace has its own optional quota
(admins, Settings → Workspaces, a shared workspace's Manage › Access —
[workspaces.md](workspaces.md)). On a hosted container the plan caps all of
them, and the storage row names the cap ([cloud_accounts.md](cloud_accounts.md)
"Hosted containers"). The account's own storage, its quota and every
workspace's usage, is `GET /api/workspaces/mine` (`account`,
`workspaces[].used_bytes`): Account & sync › Storage breaks it down and the
Settings rail's account card shows it. `GET /api/quota` reports the quota
that applies to the current workspace and its usage (a shared workspace's
own, where it has one) — the upload check's, and the account popover's
`StorageRing` (a `RingMeter`: the chat's context ring,
`shared/ui/UsageRing.jsx`, small in the user row, the numbers on hover).
The shared `QuotaMeter` bar draws the accounts' rows in Users and the
workspace manager.
Uploads are hard-gated (507 over quota); best-effort caches (proxy save,
AI re-download) just skip saving when full. Dedup'd files (same hash) are
always allowed.
