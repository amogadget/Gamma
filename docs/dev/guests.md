# Guest accounts, the shared AI allowance and demo mode

Three server-wide behaviours that belong together: what a guest is (a
throwaway account that keeps nothing), how the admin's shared AI keys are
metered per account, and the demo switch that turns a server into a public
try-it box (demo.gammapdf.com). The workspace model itself is
[workspaces.md](workspaces.md); the AI stack is [ai.md](ai.md).

## Guests keep nothing

Every guest login is a throwaway account of its own. `POST /api/login-guest`
(`gamma/guests.py new_guest()`) makes:

- the account: username `guest-<8 url-safe chars>`, `is_guest = 1`, an
  empty `password_hash`;
- its personal workspace, through `workspaces.ensure_personal(name,
  welcome=True)`, with the Welcome page, its sample PDF and the Sketchbook
  every new account gets (`seed.seed_welcome`, [onboarding.md](onboarding.md)); a
  guest's ends with a callout naming the lifetime ("It stays for 24 hours
  or until you log out"). When
  `GAMMA_GUEST_SEED` names a workspace zip (the one backup format,
  [workspaces.md](workspaces.md) "Export and backups"), that zip is
  restored into it (`ws_backup.restore_zip(ws, path, "replace")`), so every
  visitor starts from the admin's sample library. A seed that cannot be
  restored is logged as a warning and skipped; the visitor keeps the
  welcome page;
- a normal session row. The response is
  `{"ok": true, "username": ...}`.

The endpoint is a sync `def` because it writes files. It is refused (403)
on a share host and while the admin's switch is off, and answers 503 once
the live guest accounts reach the most at once (`server_options.guest_max`:
Settings → Users › Sign-in, default 500; the count and the insert are one
statement). `GAMMA_GUEST_MAX` overrides it where it is set — the public
demo's 300, and `0`, which turns guest logins off, on every hosted
container — and the row is then read-only. A hosted container
(`GAMMA_HOSTED=1`) reads as `0` whatever either says.

Two predicates, because a server that *cannot* take guests is not the same
as one whose admin turned them off:

- `guests.logins_possible()` — the cap is above 0 and this is no share
  host. False means no switch could bring guests back, so Settings → Users
  leaves its Guests section out (`guest_logins_available: false` in
  `GET /api/admin/settings`, [hosted.md](hosted.md));
- `guests.logins_open()` — that, and the **Guest sign-in** switch admins
  set in Settings → Users › Sign-in (`settings` KV `guest_logins`, on until
  it is saved as off; `server_settings.guest_logins_enabled`). It is what
  `GET /api/server-config`'s `guest` reports, so the login page shows no
  guest button while guests are off, and what `/api/admin/settings` returns
  as `guest_logins`.

The switch stops new logins only: the guests already here keep their
workspace until it expires. `manage.py sweep-guests --all` clears them at
once.

Each login creates a workspace directory, so it is rate limited to 10 per
IP per hour.

Everything keyed on `is_guest` applies: no export of every workspace at
once (its workspace and its pages export as anyone's do), no workspace creation,
no cloud link, no integrations, no notices, no provider editing, the
bounded default quota (`server_settings.user_limits` decides by `is_guest`,
never by name), and the shared AI keys only while the admin's switch is on.
`workspaces.is_guest_workspace` means "a personal workspace whose owner is
a guest": backup import and the reviewed Gamma import refuse it, and
scheduled backups skip it. It keeps no snapshots: neither the final copy a
deleted workspace leaves nor the "pre-restore" one a restore of
`GAMMA_GUEST_SEED` would take. Admins may set a guest's storage limits and
delete it, but never give it a password, the admin flag or a new name.

**Expiry.** A guest account lives `guest_ttl_hours` after
`users.created_at` (a server setting, default 24; `GAMMA_GUEST_TTL_HOURS`
overrides it and the Settings row says so). Expiry is computed from
`created_at` on every check, never stored, so a shorter lifetime applies to
existing guests at once. Two places enforce it:

- the session middleware treats an expired guest session as signed out,
  deletes the account on the spot (off the event loop) and clears the
  cookie. A tab that still sends `X-Gamma-User: guest-…` gets the usual 409
  "reload the tab". `auth.session_lookup` (the websocket handshake) answers
  None for an expired guest;
- the sweeper `guests.delete_expired`, which the app lifespan runs at
  startup and every 10 minutes (`app.every`, like the trash's and the
  grant check's rounds), deletes the expired guest accounts nobody came
  back for.

Both call `workspaces.delete_account(user_id)`, the one account deletion:
sessions, identities and the cloud grant, integration tokens, publisher
sessions, the account's workspaces, its usage rows and prefs, the users
row. `DELETE /api/admin/users/{name}` and `manage.py delete-user` use it
too, so an admin may delete a guest account like any other.

A guest's `POST /api/logout` deletes the account right away, since nothing
can sign into it again. For a guest, the account menu's Log out asks first
("Log out and delete").

Migration step `guest_accounts` (v20) deletes the
legacy shared `guest` account and its workspace. It also turns every other
`is_guest` row (older builds made one for `manage.py create-user` without a
password) into a normal password-less account, which is what `create-user`
without a password makes, so the expiry never deletes it. `manage.py setup`
creates no guest; `manage.py sweep-guests` deletes the expired ones now
(`--all`: every guest).

`GET /api/session` adds `guest_expires_at` (UTC ISO) for a guest session,
and `GET /api/server-config` adds `guest_ttl_hours`, `guest_seeded` and `demo`.
`GET/PUT /api/admin/settings` carry `guest_logins` (with
`guest_logins_source` and `guest_logins_available`), `guest_ttl_hours`
(1–720, with `guest_ttl_source` `environment` / `saved` / `default` and
`guest_ttl_hours_range`) and `demo_mode` (with `demo_mode_source`). A PUT
of the lifetime or demo mode is 400 while its environment variable decides,
and a PUT of `guest_logins` is 400 where the server takes no guests either
way (`gamma/server_settings.py guest_settings`).

## The shared AI allowance

The admin's shared provider entries (`gamma/ai_settings.py`, Settings →
AI → Models › Shared with everyone; an API key or a ChatGPT subscription the admin signs in
to, or one of the admin's own connections shared) are what "per-server AI
access" means. Each entry says who may use it — every account, every
account and the guests too, or the accounts named ([ai.md](ai.md) "Shared
provider entries", *Access*); an account gets the entries that admit it
after its own, and every account that is not a guest may add its own keys
on top. The allowance meters the shared entries only, per account, over a
rolling 24 hours:

- the shared config (`settings` KV `ai_providers`) holds
  `"allowance": {"accounts": N, "guests": N}`: tokens (input + output as
  the providers report them, `gamma/ai_usage.py`) per account per 24 h,
  `0` = unlimited (the default for both), at most 10^9. A guest account
  takes the `guests` limit, every other account (admins included) the
  `accounts` one. Models › Shared with everyone sets these in millions of
  tokens ([settings.md](settings.md) "Models"); the API is in whole
  tokens;
- `GET/PUT /api/admin/ai-providers` read and write it
  (`PUT {"allowance": {"accounts": N}}`, either key alone; anything but a
  whole number in range is a 400);
- `ai_runtime(user)` reports `"allowance": {"limit", "used", "exhausted"}`
  whenever a shared entry applies (`null` otherwise; `limit` 0 = unlimited,
  never exhausted). `used` is `ai_usage.shared_used(user)`, the account's
  rows on `server:` provider ids in the last 24 h. It also puts
  `{"user", "limit"}` on every shared provider conf; the shared models stay
  listed once the allowance is used up;
- the choke point is `ai_client.open_ai`, which every token-spending call
  goes through. `check_allowance` re-reads the count on each call and
  raises `AllowanceExhausted`, a 429 whose `detail` reads "This server's
  shared AI allowance for your account is used up (U of L tokens in the
  last 24 hours). Add your own key in Settings → AI, or try again later."
  A chat stream refused after its first round ends with that text as its
  `error` line; the Test probe and the login test report it in-body.
  Dictation reports no tokens, so it is never metered, only refused while
  the allowance is used up. Model listings spend nothing and are never
  refused. An account's own entries are never marked, so never metered;
- the Usage pane's Reset (`DELETE /api/ai/usage`) keeps the rows the
  allowance still counts, so it cannot refill it;
- `GET /api/ai/models` and `GET /api/ai/usage` carry the same `allowance`
  object for the pickers and the Usage pane.

## Demo mode

`demo_mode` is a server setting (`settings` KV, Settings → Users › Sign-in)
that `GAMMA_DEMO=1` overrides, reported with its source like the public
URL. It changes presentation, not rules: guests, their expiry and the
allowance work the same on every server. One default differs: a demo
server recognizes no text of scanned PDFs, whatever Settings says, unless `GAMMA_OCR=on`
([debugging.md](debugging.md#text-recognition)), since a book's run takes
hours of the CPU every visitor shares. A guest may never start one, and
the Document menu does not offer it to a guest.

- The login page (`auth/LoginPage.jsx`, while `GET /api/server-config`
  says `demo` and guests are allowed) is a small landing page. On the left
  is the README hero's paper and notes (`/media/gamma-scene-light.svg`, a
  crop of `design/brand/compositions/hero-light.svg` generated by
  `tools/branding/build.mjs`). On the right: the mark, "Read papers. Keep
  what you learn.", one sentence, three check bullets, then **Try the demo**
  (a guest login) and a line saying the workspace lasts `guest_ttl_hours`
  hours and nothing is kept. The "A sample library is ready for you" bullet
  shows only while `server-config`'s `guest_seeded` says `GAMMA_GUEST_SEED`
  is set. Below 700 px the picture stacks above the text.
- The password form and the Gamma Cloud button fold behind an **Admin
  sign-in** link, collapsed by default. The admin still signs in there to
  add the shared key and set the allowance.
- The guide keeps its progress in `sessionStorage` instead of
  `localStorage` (`guideStorage(demo)` in `guide/triggers.js`), so every
  visit starts fresh. **Your first paper** is offered on the library right
  after the guest lands, as its welcome deck ("Welcome to the Gamma demo").
  It is a state trigger whose own `requires` / `anyOf` (`demo: true`, or an
  empty library, which is how any new account is invited) gate only the
  offer, so the tour stays manually startable everywhere. Like every offer
  it waits for Show tips ([onboarding.md](onboarding.md)).
- The account card names when the workspace goes ("Temporary workspace ·
  deleted in 5 hours", from `guest_expires_at`, `auth/guestExpiry.js`),
  with the hint that it stays until then or until log-out. Every guest
  sees that line, demo server or not.
- What an account spent through the shared entries in the last 24 hours
  shows in Settings → AI → Usage ("Shared allowance"), not in the
  account popover, which rings storage only.

demo.gammapdf.com is its own compose project on the VPS, in a folder next
to the account server's (`GAMMA_DEMO=1` in its `demo.env`), reached through
the account project's Caddy over the shared Docker network `gamma-edge`,
whose subnet (`EDGE_SUBNET` in the folder's `.env`) is the one range whose
`X-Forwarded-For` it believes — the image trusts loopback only, and without
it every visitor would share Caddy's ten guest logins an hour. It
runs `main`'s `:latest`, which the project's Watchtower pulls within an hour of a merge: setup in [cloud/deploy/demo/README.md](../../cloud/deploy/demo/README.md),
updates through the `update-demo-server` skill
(`.claude/skills/update-demo-server/SKILL.md`).
