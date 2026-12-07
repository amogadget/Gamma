# The Gamma Cloud account server

The one new service in the Gamma Cloud plan ([research/cloud-plans.md](../research/cloud-plans.md)):
a small web service at `account.gammapdf.com` that owns who a person is,
signs them in to any Gamma server through OpenID Connect, and holds
their plan, billing ([billing.md](billing.md)) and hosted container
([hosted.md](hosted.md)). It holds no pages, files or
notes, and a Gamma server never calls it on a data request: an ID token is
verified locally with the published keys. Code: `cloud/` (package
`gammacloud`, entry `cloud/app.py`, CLI `cloud/manage.py`), tests
`cloud/tests/`. It imports nothing from `backend/`. The three small pieces
it shares with Gamma are copies, so the account server can move to its own
repository without a change: the fixed-window rate limiter, the PKCE rules
and the public-URL rules (`servers.norm_url`, from
`server_settings.validate_public_url`). The rate limiter differs from
`backend/`'s on purpose: it has no `on_first_exceed` and adds `full` (a
limit counted only once what it guards has happened); it reads
`CF-Connecting-IP` and counts an IPv6 address by its /64 ("Running"); and
a full table drops only the windows that are over, each by its own length,
so a day's count lasts its day, where `backend/`'s also drops the oldest
windows.

Status: **v0**, plus the preference profile, the linked-server list, the
username lookup (the account server's half of steps 7 and 8 of the plan)
and the e-mail invitations Gamma servers send. Paid plans are sold through
Stripe ([billing.md](billing.md)). The effective plan is the higher of a
grant (an admin's or an invite's) and a live subscription. A Lite or Plus
account's library is an account on the shared server ("Plans on the share
host"); a Pro account gets a hosted container ([hosted.md](hosted.md)).
The consumer side, "Sign in with Gamma Cloud" on every Gamma server, is
under "The Gamma side" below.

## What it owns

| | |
|---|---|
| accounts | e-mail, username, password (bcrypt; none for an account made through Google/GitHub), display name, plan, admin flag, soft deletion; the random account id is the identity, e-mail and username both change |
| outside sign-in | Google (OIDC + the one-tap prompt) and GitHub (OAuth), linked to accounts |
| portal | sign in / register / verify / reset, then Overview, Plan & billing ([billing.md](billing.md)), Devices, Settings and (admins) Admin — server-rendered HTML over the JSON API |
| identity for Gamma servers | an OIDC provider: authorize (PKCE), token, userinfo, JWKS, revoke, discovery; a self-hosted server connects itself for a client of its own |
| Zotero broker | Gamma Cloud's Zotero app, through which a Gamma server or desktop sidecar without one of its own gets the Zotero API key its Zotero links use; it keeps nothing past the hand-over |
| preference profile | a person's settings as a few JSON values the Gamma servers they sign in to pull and push |
| server list | the Gamma servers a person linked their identity on |
| e-mail invitations | the mail a Gamma server has sent to someone who is not on it yet, the invitation's page, and a one-use invite code where the operator allows one |
| hosted servers | one Gamma container per account on a hosted plan, the hosts the fleet agents run on, and their job queue ([hosted.md](hosted.md)) |
| admin | accounts, invites, OIDC clients, the audit log — API and `manage.py` |

## Running

```bash
cd cloud
pip install -r requirements.txt -r requirements-dev.txt   # the backend venv already has them all
python manage.py setup                                     # cloud.db + the signing key
python manage.py create-account you@example.org you --admin --verified
uvicorn app:app --port 9002 --reload                       # http://127.0.0.1:9002
python -m pytest tests -q
```

Configuration comes from two places, and no value is in both.

**The environment**, `GAMMA_CLOUD_*` (`cloud/gammacloud/config.py` lists
every variable), fixed for the life of the container:

- the data directory;
- the public URL — the OIDC issuer; the request's Host is never trusted;
- the mail backend: `console` logs the links, `smtp` sends them;
- the Google and GitHub OAuth clients — a provider is off until both its
  id and secret are set; setup in the deploy README;
- the Zotero app (`GAMMA_CLOUD_ZOTERO_CLIENT_KEY` / `_SECRET`) the Zotero
  broker works through — off until both are set ("Connecting Zotero");
  setup in the deploy README;
- the free share host's address (`GAMMA_CLOUD_SHARE_HOST_URL`, empty = none),
  which Gamma servers read to know where pages are published (below), and
  the same server's address for people (`GAMMA_CLOUD_APP_URL`, default the
  share host's), the entrance ("The entrance").

The Admin page's Settings tab shows these read-only in its Configuration
section (`config.admin_view`, `GET /api/admin/config`). Each variable is
`set` or `missing` (a switch `on` or `off`) with its value, and a note
says where a missing value stops something (no shared server address: no
Lite or Plus). The section also shows Stripe's test or live mode, from the
key's prefix, and the schema version. A secret (the Stripe keys, the SMTP
user and password, the OAuth client secrets, the Zotero app) shows only
whether it is set.
*Send test mail* (`POST /api/admin/test-mail`, five in ten minutes per
admin) sends a short message to the admin's own address through
`mail.send_test` and says what became of it: logged by the `console`
backend, kept by `memory`, or handed to the SMTP host; a failure is a 502
carrying the mail server's error.

**`cloud.db`** (`cloud/gammacloud/settings.py`), what an admin edits on the
Admin page's Settings tab, with effect at once:

- the registration mode: `open` / `invite` / `closed`, default `invite`;
- the Turnstile site key and secret. The check runs only when both are
  stored, since a secret without the widget would refuse every sign-up.
  The tab warns while registration is open and the check is off
  (`settings.unguarded_registration`);
- extra blocked mail domains, added to `accounts.DISPOSABLE_DOMAINS`;
- allowed mail domains: while the list is not empty, only an address at
  one of them (or a subdomain) registers without an invite code, in
  `open` and `invite` mode alike ("Registration and the portal");
- whose e-mail invitations carry an invite code (`invitation_signup`):
  `operator` (default), the servers the operator runs, or `any` connected
  server ("E-mail invitations from Gamma servers"). A bad row reads as
  `operator`;
- the paid plans on sale (`plans_on_sale`, default all three), the
  operator's switch for each plan ([billing.md](billing.md) "Plans on
  sale");
- the operator's alerts: `alerts` (`on` by default) and `alert_email`
  (empty: every admin's confirmed address) ([hosted.md](hosted.md)
  "Alerts").

Reads go through accessors (`settings.registration()` and the rest) over a
process-wide cache, which is safe because the image runs one uvicorn
worker. A write goes through `settings.update`, and the admin router drops
the cache after the commit, so no reader caches a value that rolls back. A
`registration` row with a bad value reads as `invite`.

The environment variables these replaced (`config.RETIRED_ENV`) are not
read; `app.py` warns at startup about any still set. A fresh database takes
the defaults. `manage.py settings` shows and sets the same values from the
shell. `app.py` warns as well when `GAMMA_CLOUD_DESKTOP_CLIENT_ID` is set,
which nothing reads: the desktop client's id is fixed ("The OIDC
provider").

The Docker image (`cloud/Dockerfile`) runs uvicorn on 9002. The client
address (rate limits, the address on a device or browser row) is
Cloudflare's `CF-Connecting-IP`, else the connection's peer
(`ratelimit.client_ip`); `X-Forwarded-For` is never read, since its first
hop is whatever the client wrote and behind Caddy it only names
Cloudflare. The header is only as good as the rule that the origin answers
Cloudflare alone (the deploy README's origin lock-down). Per-IP rate-limit
keys use `ratelimit.limit_ip`, which cuts an IPv6 address to its /64
(`ip_bucket`). A /64 is the smallest block a provider hands a customer, so
rotating addresses inside it shares one allowance. IPv4 is used whole.

## Data

One SQLite file, `cloud.db`, WAL, opened through `db.connect()`. Its
`PRAGMA user_version` is `db.SCHEMA_VERSION`; `db.SCHEMA` is always the
current shape, applied on connect to a fresh file, and an existing file is
upgraded by the numbered steps in `db.STEPS` (`ensure_current()` at
startup and `manage.py migrate`) with a copy taken first and a newer file
refused — the same rules as Gamma's data directory
([migrations.md](migrations.md)). The data directory is the secret: it holds
the signing keys and every token hash.

| table | what |
|---|---|
| `accounts` | `id` (random, the OIDC `sub`; never changes), `username` (unique; the username on every Gamma server, a paid container's hostname label — `accounts.RESERVED_USERNAMES` keeps the names Gamma and the web use), `email` (unique, as it was typed), `email_canon` (the inbox it reaches — `accounts.email_canon` drops a `+tag` at the providers that ignore one and Gmail's dots, so aliases of one mailbox are one account; indexed, not unique, since rows predating the rule may share a form), `email_verified_at`, `password_hash`, `display_name`, `plan`, `is_admin`, `deleted_at`, `app_signed_in_at` (the first sign-in to a Gamma app or server; step 3), `invite_code` (the invite it registered with, '' for none) and `granted_until` (when `granted_plan` ends, NULL: it does not; both step 11) |
| `identities` | an account's Google/GitHub link: (`provider`, `subject`) → account, the provider's address at the last sign-in |
| `external_logins` | one Google/GitHub sign-in in flight (15 min): `redirect` while at the provider, `signup` while the username form waits; keyed by the hash of the `gc_ext` cookie (step 2) |
| `portal_sessions` | the portal cookie's hash; sliding 30 days, newest 20 per account |
| `email_tokens` | verify / reset / change-email links: hash, kind, expiry, `used_at`; one live link per (account, kind) |
| `invites` | codes with the uses they were made with (`uses_total`) and the uses left, the plan they grant, `expires_at` (NULL: no end), `disabled` (an admin's off switch) and `grant_days` (the granted plan ends that many days after the registration; NULL: it does not) (step 11); `invitation` (1: minted for an e-mail invitation, not by an admin, and kept out of the operator's list; step 13) |
| `settings` | what an admin edits on the Settings and Servers tabs (`settings.DEFAULTS`): the sign-up gate, the plans on sale, the alerts, the fleet's default tag and automatic upgrades; and two rows read on their own, the fleet's extra environment (`settings.FLEET_ENV_KEY`) and billing's last reconcile time (`billing.RECONCILED_KEY`). A row for any other key is ignored, so a rollback leaves nothing behind |
| `oauth_clients` | confidential OIDC clients with exact redirect URIs: share-host and container ones an admin made, and `server` ones a person connected (`owner_account_id`, step 5); the desktop client is built in, not a row |
| `server_connects` | a server connection a person approved, waiting for the server to fetch its client: the code's hash, the account, the server's address, the PKCE challenge (2 min, single use; step 5) |
| `zotero_requests` | a Zotero connection while the browser is at zotero.org: the request token's hash, its secret sealed with a key derived from the token, the Gamma server's address, its state and PKCE challenge (9 min, single use; step 14) |
| `zotero_codes` | a person's approval at zotero.org waiting for its Gamma server: the one-time code's hash, the request token, its secret and Zotero's verifier sealed with a key derived from the code, the server's address, the PKCE challenge (5 min, single use; step 14). No key exists yet: Zotero makes it when the server redeems the code |
| `server_invitations` | an e-mail invitation a Gamma server asked this server to send: the hash of the mailed link's token, the server's address (`server_url`) and name, its own id for the invitation (`invite_id`; one row per server and id), the sign-in client it came through (`client_id`), the kind (`server` / `workspace` / `page` / `folder`), what it is to (`what`), the path there to land on (`next`), the address as typed and its inbox (`email_canon`), the inviter, the invite code minted for it ('' for none), `created_at`, `expires_at` (14 days on) and `accepted_at` (step 13) |
| `reports` | a report of a comment, a page or an AI reply a Gamma server forwarded ([cloud.md](cloud.md) "Reports"): the server's own id for it (`report_id`; one row per server and id, so a retry stores nothing twice), the server's address and name, `kind` (`comment` / `page` / `ai`), `reason`, the reporter's words (`details`), the text reported and who wrote it (`content`, `author`), the page's `title`, `page_id`, `comment_id`, a published page's `link`, the reporter as the server names them (`reporter`), the reporter's account when the server sent their token (`account_id`) and the sign-in client the call proved (`client_id`), the caller's address, `state` (`open` / `resolved`), `resolved_at` and `resolved_by` (step 15) |
| `oauth_requests` | a sign-in in progress on the authorize page (10 min) |
| `oauth_codes` | authorization codes (2 min, single use) and what the exchange issued (`grant_id`, `access_hash`), so a replay revokes exactly that |
| `grants` | one per device: the rotating refresh token's hash, 90 days from the last rotation, `revoked_at`, the client's `device_id` and `device_name` (a new sign-in with the same `device_id` replaces the grant) |
| `refresh_history` | every refresh token a live grant rotated away from, with when: the retry window and reuse detection |
| `access_tokens` | opaque bearer tokens (1 h), tied to their grant |
| `signing_keys` | Ed25519 private keys; the newest unretired one signs, a retired one stays published a week |
| `audit` | every account-changing event |
| `prefs` | the preference profile: (`account_id`, `key`) → `value` (JSON text) and `updated_at`, the version (step 4) |
| `servers_linked` | a Gamma server an account linked its identity on: (`account_id`, `url`) → `name`, `linked_at`, `last_seen_at` (step 4), `grant_id` — the grant of the token it last registered with (step 5), `version` (the build label it last reported, `''` until it does) and `schema` (its data directory's schema version, NULL until it reports; step 8) |
| `hosts`, `hosted_servers`, `fleet_jobs` | the fleet's hosts, the hosted servers and the agents' job queue (step 9; `hosts.orphans`, step 10; [hosted.md](hosted.md) "Tables") |
| `subscriptions`, `billing_events` | the account server's copy of each Stripe subscription, and the webhook events it has seen (step 9; [billing.md](billing.md)). `accounts.granted_plan` is the plan an admin or an invite gave; `accounts.plan` is the effective one |

Every secret at rest is a SHA-256 of a long random token
(`db.token_hash`); nothing in the file can be replayed. The Zotero broker's
rows hold what Zotero issued, so they carry it sealed (Fernet) under a key
derived from a token the file does not hold: the request token, or the
one-time code. Timestamps are fixed-width UTC strings with a `Z`, so they
compare as strings.

## Deploying

[cloud/deploy/README.md](../../cloud/deploy/README.md): the `gamma-cloud`
image on a VPS, `compose.yml` running it with Caddy for TLS behind
Cloudflare DNS. The state is the `data/` folder. The
README covers `.env.example` (public URL, SMTP, hostname), the first admin
and invites, the sign-up settings, the Cloudflare rate rules, updating and
rollback.
The website links here: the
header's **Sign in** and the `/login`, `/account`, `/signup` short links
([sites/README.md](../../sites/README.md)).

## Registration and the portal

Every sign-in and sign-up page ends with one line under its form
(`pages._terms`): "By continuing you agree to the terms and the privacy
policy", linking gammapdf.com/terms/ ([TERMS.md](../../TERMS.md), which
says what may not be stored or shared and that it can be reported) and
gammapdf.com/privacy/. Creating an account, by password or through
Google or GitHub, is continuing, so the terms are accepted before anyone
can share anything; no separate record of it is kept.

`routers/accounts.py` is the JSON API under `/api`; `routers/portal.py`
serves the pages from `pages.py`: small server-rendered shells whose
inline script posts JSON to the API — no framework, no build. A value
from a request, a person, Stripe or another server reaches a page escaped
for where it lands: `esc` in HTML, `_js` in an inline script
(`json.dumps` with `<`, `>` and `&` as `\u` escapes; plain `json.dumps`
lets a `</script>` in a query value close the block and run the rest),
and the script's own `esc` before it goes into `innerHTML`. Constants and numbers go in as they
are. Values people chose count as much as the address: a browser whose
user agent names no system or browser `_platform` knows shows on Devices
as the agent's first 40 characters. `test_accounts` puts markup in the
query values the pages show (the mailed links' tokens, the register
fields, a local `next`, a connect request's state) and in a user agent.
The portal sends no Content-Security-Policy, so the escaping is the whole
defence. The CSRF
protection is `app.same_origin`: a request that changes anything (every
method but GET/HEAD/OPTIONS, except the OAuth `/token` and `/revoke`) must
carry `Sec-Fetch-Site: same-origin`, or, from an older browser, an
`Origin` equal to the public URL; a request with neither is not from a
browser. `SameSite=Lax` alone would not do: it does not tell
account.gammapdf.com from a sibling `*.gammapdf.com` page such as a hosted
container, and a POST without a JSON body needs no CORS preflight. There is
no separate token. The pages' buttons go through one script helper, `act`:
a failure is shown next to the button (in a toast where the button has no
message line) and the button comes back; a lost session goes to
`/login?next=` and returns to the page. The pages never use the browser's
`alert`, `confirm` or `prompt`: `ask(text, {ok, danger, input})` opens a
`<dialog>` and answers true or false, or the text typed, and `toast(text)`
shows a line at the foot that leaves by itself. A `next` the pages carry
is always a local path (`identities.safe_next`): it starts with one `/`,
not two, is at most 512 characters, and holds no whitespace, control
character or backslash, since a browser drops a tab or a line break from
a URL and reads a backslash as a slash. Anything else lands on `/`.

Two shells in the gammapdf.com palette (`sites/site/styles.css`), light
and dark, in the quiet bordered look of a workspace tool: the **auth**
shell (a centred card: sign in, register, verify, reset, the authorize
page, an e-mail invitation's page) and the **app** shell (a sidebar and a
content column):

- **Overview** (`/`): a greeting with username, plan and admin tags, and
  *Open Gamma* (`/open`, "The entrance") while the account has a Gamma to
  open.
  A *Get started* checklist (account created, e-mail confirmed, signed in
  from a Gamma app — `app_signed_in_at`, so signing everything out does not
  undo it) with a progress bar, hidden once all three are done. Then
  *Gamma servers*, the first five of the Devices page's list (below)
  without its buttons. Beside them sit a plan
  card (the plan, how it renews or ends, the hosted server's address and
  storage, *Plan and billing*, and for a free account *Self-host
  instead*; [billing.md](billing.md) "The Overview")
  and an account summary: username, e-mail state, member since, and the
  account id with a copy button. The id is what Gamma servers key on; it
  never changes. `?mail=failed` (registration could not send the mail)
  changes the verify notice.
- **Devices** (`/devices`): up to three lists.
  - *Gamma servers*: one row per server, the server list and the sign-ins
    merged (`servers.merge`). A listed server carries the live grant it
    registered with (`servers_linked.grant_id`). A live grant no listed
    server names (a server without a public address) is a row of its own,
    titled by the machine's name when it sent one (`device_name`), else the
    client's name. A public address's name links to it; the desktop app's
    loopback address is not a link, and its row is named after the machine
    ("Gamma desktop app" under it). Then come the system and version from
    the agent (a Gamma server sends `Gamma/<version> (<system>; <its
    address>)`), the build and data schema version the server last reported
    (`version`, `schema N`), the linked or sign-in date and the last
    address. The row
    ends with the last activity and *Sign out*, which revokes the grant and
    takes the server off the list. The last activity is the later of the
    server's last check-in and the grant's last refresh or access-token
    use; the latter is written at most every 10 minutes
    (`config.LAST_ACTIVE_TOUCH`). A listed server without a live grant
    shows *Signed out* and *Remove* (`POST /api/servers/remove`). The
    account's hosted server shows its state instead and has no *Remove*
    ([hosted.md](hosted.md) "In the account's server list").
  - *Servers you connected* (only when there are any): the `server`
    clients this account owns ("Connecting a server" below), each with
    *Disconnect* (`POST /api/connected/{client_id}/disconnect`, behind a
    confirm), which deletes the client and with it every grant it holds.
  - *Browsers*: the portal sessions (`sessions.of_account`), this one
    marked, the others with *Sign out* (`POST /api/sessions/{id}/revoke`,
    the id being the head of the token's hash).

  A row signed out leaves in place. *Sign out everywhere else* is
  `accounts.revoke_everything` behind a confirm; it also drops every
  listed server that registered with a grant. The page says what signing
  a server out does: its key stops working, and the server ends the
  sessions it opened with that key at its next hourly grant check ("The
  Gamma side" below). Dates are UTC on the server and shown in the
  viewer's time zone by the page's script (`<time datetime>`, `data-at`).
  On a phone the rows stack: the details take the width, the time and the
  button go under them.
- **Settings** (`/settings`): labelled rows.
  - Display name.
  - **Username**: the password field and the button appear once the name
    is edited. The rules are those of registration; a taken or reserved
    name is refused. Gamma servers keep their own account rows and pick
    the new name up as a claim on the next sign-in.
  - E-mail change, confirmed at the new address; the password field is
    revealed the same way.
  - Password.
  - Deletion in a danger zone, its form revealed by a first click.
- **Admin** (`/admin`, `is_admin` only, 404 otherwise), in tabs. The
  address's hash names the open one: `/admin#servers` opens Servers, a
  click on a tab sets the hash (through the history, so the back button
  returns to the tab before), and a link to `#billing` switches to it;
  `#machines/<host id>` opens the Machines tab on that machine. No hash, or
  an unknown one, opens the Overview.
  - **Overview**, open on load: *Needs attention*, the open alerts with
    how long each has been open, a link to its tab and *Dismiss*; then
    tiles for accounts, what is paid and brings in a month, servers by
    state, hosts and failed jobs, and one line of the registration mode
    and the plans on sale. It reloads every minute while it is in view
    ([hosted.md](hosted.md) "Alerts" and "Admin").
  - Accounts: search by username, e-mail or id, paged; plan select (the
    granted plan, with the day it ends beside it), *Grant ends…* (a date,
    empty for no end), verify, resend, admin on/off, rename, delete. A
    deleted account (the `deleted` pill) offers only Restore and Purge now.
  - Invites: create with uses, plan, note, *Expires in (days)* and *Plan
    lasts (days)*, both blank for no end. The table shows the code with
    *Copy link* (`<public url>/register?invite=<code>`), how many of its
    uses are taken ("3 of 20"), the plan and how long it lasts, the expiry,
    a state pill (`active`, `off`, `expired`, `spent`), the note and the
    day it was made, with *Turn off* / *Turn on*, *Who used it* (the
    accounts that registered with it, in a row under the code) and
    *Delete*. Spent and expired codes wait behind a "show N spent or
    expired" toggle. The codes e-mail invitations carry are not listed,
    spent or not (`accounts.list_invites`, "E-mail invitations from Gamma
    servers").
  - Clients: the OIDC clients of hosted servers — create (the secret is
    shown once as the two env lines a container needs) and delete. A
    `server` client shows the account id that owns it.
  - Machines: the fleet's hosts as cards, and for the one selected every
    container on it (the account server, the share host, Caddy, the demo,
    the agent, the hosted servers) with its image, state and use, and
    restart, stop, start, logs, update and rollback; the host's placement,
    public IP, name, token, removal and recent jobs
    ([hosted.md](hosted.md) "Admin").
  - Servers: the hosted servers with their 48-hour sparklines and
    history, upgrades in waves and the job queue ([hosted.md](hosted.md)
    "Admin").
  - Billing: what the subscriptions bring in, the subscription copies by
    status, each with a Refresh from Stripe and a link into Stripe's
    dashboard, and the newest webhook events ([billing.md](billing.md)).
  - **Settings**, in sections: *Sign-up* (the mode, Turnstile, the blocked
    and the allowed mail domains, and *Invitations from Gamma servers*:
    Servers you run or Any connected server, `invitation_signup`), *Plans*
    (an *On sale* checkbox per paid plan with a pill: `on sale`,
    `held back`, or `cannot be sold` and the reason, [billing.md](billing.md)
    "Plans on sale"), *Alerts* (on or off,
    the address they go to with "blank = every admin", and *Send test
    alert*, which mails that address now whatever the switch;
    [hosted.md](hosted.md) "Alerts") and *Configuration*
    (the environment, read-only, and *Send test mail*; "Running"). Each row
    saves its own keys and the tab redraws from the answer
    (`settings.admin_view` plus the plans' rows). The Turnstile
    secret never leaves the server: the tab learns only whether one is
    stored, a blank field on save keeps it, and `null` clears it.
    `settings.update` audits each changed key, with `set`/`cleared` in
    place of a secret.
  - The audit log.

  All of it is the `/api/admin/*` API below; `manage.py` does the same
  from the shell.

- **Register** (`POST /api/register`): e-mail, username, password, an invite
  code where one is needed, a Turnstile token when configured. Rejected
  attempts count toward the limit of five an hour per IP (per /64 for
  IPv6). A throwaway-mail domain or a subdomain of one is refused
  (`accounts.check_email_domain`). Only register checks this, so an address
  already in use keeps working if its domain is listed later.
  `accounts.take_invite` decides on the code. A code that is off, expired
  or spent is refused like an unknown one ("That invite code is not
  valid."); a valid one passes in either mode and grants its plan. Without
  a code, while allowed mail domains are set, only an address at one of
  them (or a subdomain) registers, in `open` and `invite` mode alike;
  with none set, only `open` mode lets it. The account keeps the code it
  used (`accounts.invite_code`), and an invite with *Plan lasts* dates the
  grant (`granted_until`, [billing.md](billing.md) "The effective plan").
  `/register?invite=CODE` fills the field; the field is required where a
  code is needed, optional where it only grants a plan, and absent in
  `open` mode with no allowed domains unless a link brought a code. The account starts unverified,
  the verify mail goes out, and the browser is signed in so the account page
  can resend the mail. An account registered from an e-mail invitation's
  page starts the same way, whatever its address ("E-mail invitations
  from Gamma servers"). Taken e-mail or username answers 409 with a message — a
  deleted account keeps both through the grace period. Every mail goes out
  after the commit, so a slow mail server never holds cloud.db's write
  lock; a registration whose mail fails still succeeds, answering
  `mailed: false`. The answer's `redirect` is where the page goes: the
  body's `next` (a local path; the Overview without one) once the verify
  mail went, else `/?mail=failed`. The other mails (resend, reset, e-mail
  change) answer 503 when they fail. A verify link
  can carry a page to go on to: `verify_message(conn, account, next)`
  keeps it as the token's payload, `POST /api/verify` answers `{account,
  next}`, and the verify page goes there (the Overview without one).
  `POST /api/verify/resend` takes an optional `{next}`.
- **Verified e-mail is the gate.** An unverified account can use the
  portal but the authorize page refuses to sign it in to any Gamma server
  and shows the verify notice instead. That is the one abuse control a
  hosted Gamma relies on: an account a script registered does nothing
  until someone reads the mail. `open` registration is further bounded by
  Turnstile, the per-IP limits, one account per inbox (`email_canon`), the
  throwaway-domain list, and Cloudflare's rate rules (deploy README).
- **Sign in** (`POST /api/login`): e-mail or username plus password; limits
  per IP and per name (ten in five minutes each), reset on success. Any
  alias of the account's inbox names it (`accounts.by_email`), so the
  per-name key is the inbox (`accounts.login_bucket`: `email_canon` of an
  address, the username otherwise) and `f.oo+1@gmail.com` cannot buy
  `foo@gmail.com` a fresh window; `/authorize/login` counts in the same
  one. A reset mail goes only to the stored address. An account without a
  password is refused like a wrong password.
- **Reset** (`/api/reset/request` → mail → `/api/reset/confirm`): the
  request answers the same whether the address exists; five an hour per IP
  and three per inbox (`login_bucket` again, so aliases share the three). Confirming sets the
  password, marks the e-mail verified (the mail reached them), signs every
  session and device out, and signs this browser in. If the account was
  unverified, any provider identities attached before proof of inbox
  ownership are removed as well.
- **Change e-mail**: the link goes to the new address; the old one is told
  afterwards. Confirmation invalidates all outstanding e-mail links,
  including password resets delivered to the old inbox. **Change username** (`POST /api/me/username`, password
  required, a few times a day): the account id stays, so nothing linked to
  it moves.
- **Change password** and **sign out everywhere** revoke every portal
  session, every grant and every code not yet exchanged, pending server
  connections and provider-link flows, and all outstanding verification,
  password-reset and e-mail-change links (`accounts.revoke_everything`),
  keeping only the browser that asked. Recovery cannot leave a previously
  approved address-change link usable. E-mail-token consumption and the
  relevant credential checks and changes use the database write lock, so
  a recovery or address change cannot race token issuance or consumption.
- **Delete** (`/api/me/delete`, password required) is soft: it sets
  `deleted_at`, clears the password, revokes everything and drops the
  preference profile and the server list. After `config.PURGE_DELETED_DAYS`
  (30) the hourly pass (`app.purge`) removes the rows with
  `accounts.purge_deleted`, the function `manage.py purge-deleted` runs by
  hand. Within those 30 days an admin can **restore** it (`POST /api/admin/accounts/{id}/restore`,
  `manage.py restore-account`). The row comes back with its id, name and
  e-mail, but not what the delete dropped: the person signs back in
  through a password reset or Google/GitHub on the same e-mail. **Purge
  now** (`POST /api/admin/accounts/{id}/purge`, `manage.py purge-account`)
  takes only a deleted account and frees its name and e-mail at once.
  A purge deletes the account's hosted server first
  (`hosted.purge_account`, [hosted.md](hosted.md)) and the e-mail
  invitations it sent (`invitations.purge_account`).
  The shared server deletes the account's library there within the hour of
  the delete, not of the purge, and a restore does not bring it back ("A
  deleted account on the share host" below); the portal's Settings →
  Delete account row and its confirm name that server (`APP_URL`'s host).
- `PATCH /api/admin/accounts/{id}` takes `plan`, `granted_until`,
  `is_admin`, `verified` and `username`. `plan` is a new grant, with no end
  unless `granted_until` comes with it; `granted_until` alone dates the
  grant the account has (an ISO date, its start in UTC, or a date and
  time; null clears it; a time that has passed is a 400). The rest of the
  admin API is listed under "Admin".
- `GET /api/me`: the account, the signed-in devices (portal session only),
  `share_host` (the share host's address, "" when none is configured) and
  `servers`: the hosted one first while it is not deleted, then the linked
  ones, latest seen first, each `{url, name, kind, hosted, local,
  linked_at, last_seen_at, version, schema}`. `kind` is `linked`, or
  `hosted` with a `state` ([hosted.md](hosted.md) "In the account's
  server list"). It also accepts any bearer access token, which is how a
  Gamma sidecar discovers the person's servers.
- The account itself (profile, password, e-mail, username, deletion,
  devices) and all of `/api/admin` are portal session only: a token minted
  for a Gamma server can never change the account. What a token may do is
  the next section.

### What Gamma servers call with a token

`routers/profile.py`, over `prefs.py`, `servers.py` and `invitations.py`.
A state change here from a browser still has to pass `app.same_origin`; a
Gamma server's own call carries neither `Sec-Fetch-Site` nor `Origin` and
passes.

| method | path | auth | answer |
|---|---|---|---|
| GET | `/api/me/prefs` | token with `prefs`, or portal session | `{prefs: [{key, updated_at}]}`, by key |
| GET | `/api/me/prefs/{key}` | same | `{value, updated_at}`; 404 when unset |
| PUT | `/api/me/prefs/{key}` | same | body `{value, updated_at?}` → `{updated_at}`; 409 `{detail, value, updated_at}` when the stored one is newer |
| DELETE | `/api/me/prefs/{key}` | same | `{ok, removed}` |
| POST | `/api/me/servers` | any access token | body `{url, name, version?, schema?}` → `{server}` |
| DELETE | `/api/me/servers` | any access token | body `{url}` (or `?url=`) → `{ok, removed}` |
| GET | `/api/lookup/username?u=` | any access token | `{sub, username}`; 404 otherwise |
| POST | `/api/invitations` | any access token | body `{email, server_url, server_name, kind, what, invite_id, next}` → `{ok, expires_at}` |
| POST | `/api/invitations/cancel` | any access token | body `{server_url, invite_id}` → `{ok, removed}` |
| POST | `/api/reports` | the reporter's access token, the server's client id and secret (Basic), or none | body `{report_id, server_url, server_name, kind, reason, details, content, author, title, page_id, comment_id, link, reporter}` → 201 `{ok, id}` ([cloud.md](cloud.md) "Reports") |

**The preference profile** is one JSON value per key: at most 64 KB
serialized (413 past it), 20 keys per account (a 21st is a 400), keys of
1–40 `[a-z0-9-]` (a 400 otherwise). `updated_at` is the version,
per-key last-writer-wins. A write may carry the time the change was made,
any ISO 8601 time; no time means now. It is stored in the database's
fixed-width UTC form, and a time in the future is clamped to now so a fast
clock cannot pin a value. A write older than the stored time is refused
with a 409 carrying the stored value, and the writer takes that side. The
same time wins, so a retry is harmless. The answer's `updated_at` is what
was stored, the one the writer keeps. Deletion is not versioned: the key
is gone, and a server still holding an older copy can write it back.
Writes (PUT and DELETE) are limited to 120 per 10 minutes per account (429
with `Retry-After`) and are not audited, since a preference is not an
account change. A token without the scope answers 403 with
`WWW-Authenticate: Bearer error="insufficient_scope", scope="prefs"`.
Deleting an account drops its profile at once.

**The server list.** A Gamma server registers itself when a person links
their identity there and removes itself on unlink. It sends its confirmed
public URL and its display name (at most 80 printable characters; empty
means the host). Posting again refreshes the name and `last_seen_at`, so a
server may check in periodically. Each registration records the grant of
the token it came with (`grant_id`), which is how the Devices page shows a
server and its sign-in as one row. Signing that grant out on the portal
deletes the row, and *Sign out everywhere else* deletes every row that
has a grant. The URL follows Gamma's own public-URL rules
(`servers.norm_url`): `https://host[:port]` with no path, query or
fragment, or plain HTTP for a loopback host. A trailing slash is dropped,
the host lowercased and a default port removed; anything else is a 400.
Both calls take any access token (every token carries `openid`) and never
the portal session: registering is what a server does, not a person. A
confidential client may only name an address on the origin of one of its
redirect URIs (a 403 otherwise, on POST and DELETE alike), so a container
cannot put another site on someone's list. The public desktop client may
name any address, since every sidecar is that client. A loopback address
is one row per account whatever the machine: two laptops on the same port
share it. At most 50 servers per account, 60 writes an hour. Deleting an
account drops its list at once.

A registration may also carry `version` (the server's build label, such as
`v1.4.0 (abc123def456)`, cut to 80 printable characters) and `schema` (the
schema version of its data directory, a non-negative integer, a 422
otherwise). They are stored on the row and returned by `servers.link`, so
the Devices page shows which servers are behind before the migration floor
is raised. A call that sends neither, as an older server does, leaves the
numbers the row had. The account server only displays them: it does not ask
GitHub for the newest release.

**The username lookup** answers the account id for an exact username,
which is how a container admin invites `alice` before she ever signed in
there. Only a verified, live account is found; a deleted, unconfirmed or
unknown name, a prefix and an e-mail address are all the same 404. It is
an enumeration surface: anyone holding an access token can test whether a
username exists. Usernames are semi-public already, since they label a
paid container's hostname. So the limits are tight: 30 per 10 minutes per
IP (counted before the token is checked), 20 per 10 minutes per token and
60 an hour per account. The answer carries only the id and the name, never
the e-mail, display name or plan.

**E-mail invitations** (`POST /api/invitations` and `/cancel`, over
`invitations.py`) are how a Gamma server has someone who is not on it yet
mailed a link; what the person sees is the next section. A send is
checked in this order:

- **The token.** A request whose token fails counts against a per-IP
  limit, 60 an hour. A valid one does not: the caller is a server that may
  hold many people's tokens, and the share host and the hosted servers
  reach this server through one address.
- **The account.** 30 an hour and 100 a day per account. A cancel has its
  own, 120 an hour per account.
- **The client and the address.** A token of the desktop client is a 403:
  the link has to reach the server from anywhere. The address is
  normalized like the server list's (a 400 for a bad one), and it must be
  the origin of one of the client's redirect URIs (`servers.allowed_for`)
  and not a loopback one, else a 403.
- **The fields**, a 400 for the first that is wrong: the address
  (`accounts.norm_email`); `kind`, one of `server`, `workspace`, `page`,
  `folder`; `invite_id`, 16 to 64 letters, digits, `-` and `_`; `next`, a
  path on that server (one leading `/`, no whitespace, control character
  or backslash, at most 2048 characters). `what` is cut to 200 printable
  characters ('' for the server itself), and `server_name` like a
  server-list name. A Gamma server with no name of its own sends its
  hostname, without the port (`cloud_auth.server_name` there), and that
  counts as no name: either is stored as the host with its port
  (`invitations.send`).
- **The limits of a send that will go out**, counted only now, so a call
  refused above uses none of them up:
  - per recipient and inviter (`invitations:to:<inbox>:<account>`), 5 an
    hour and 20 a day. There is no limit across inviters, which would let
    anyone keep a person from being invited at all; it depends only on
    earlier sends, so it says nothing about accounts;
  - per sign-in client, 600 an hour;
  - for a server someone connected themselves (a `server` client with an
    owner, `invitations.self_connected`), 3000 a day shared by all such
    servers (`invitations:connected`), a circuit breaker. The servers the
    operator runs (the share host, hosted servers, clients made on the
    Admin page) are bounded by their per-client limit alone, so a few
    self-connected accounts cannot switch the operator's invitations off.

An invitation belongs to the client that sent it. The same `invite_id`
from another client of the same server is a 409 ("This invitation was
sent through another sign-in client of this server."), on a send and on a
cancel alike. A send answers `{ok, expires_at}` whether or not the address
has an account here, so the Gamma server never learns which. A mail that
cannot go out is a 503 that leaves things as they were (next section). A
cancel deletes the row and an unused code with it; `removed` is false
when there was none.

### E-mail invitations from Gamma servers

`invitations.py` owns `server_invitations` (step 13); the pages are in
`pages.py` and `routers/portal.py`. One row per server and `invite_id`,
which is the Gamma server's secret for the invitation (its link id,
[workspaces.md](workspaces.md) "Pending invitations"). An invitation lasts
14 days (`config.INVITATION_TTL`).

- **Sending again** through the same client replaces the row with a new
  link token, so the link mailed before stops working. The invite code
  goes on only to the same inbox (`email_canon`), while it can still
  register an account and the invitation may still carry one (below), and
  its expiry moves with the new row. Otherwise the old code is released
  (deleted unless someone registered with it) and the new row decides
  afresh. A code carried to another address would tell whoever sent both
  whether the first one has an account here.
- **The code.** An invitation carries a one-use free invite code only
  where the code is the operator's to give (`invitations._carries_code`).
  The address has no account here, registration is `invite` (`open` needs
  no code, `closed` makes no account), and no allowed mail domains are set
  (an address at one of them registers without a code; any other is one
  the operator kept out). Then a server the operator runs mints one: a
  client with no owner, such as the share host, a hosted server or a
  client made on the Admin page. A server someone connected themselves (a
  `server` client with an owner) mints one only while `invitation_signup`
  is `any`. The code is made with `invitation = 1`, the note "invitation to
  <host>" and the invitation's expiry. One nobody registered with goes
  with its invitation (withdrawn or taken up on the Gamma server, expired,
  its mail failed, its inviter purged); a spent one stays, naming the account that came in through it.
  These codes stay out of the operator's list (`accounts.list_invites`:
  the Admin page, `GET /api/admin/invites`, `manage.py invites`), spent or
  not, before and after their invitation is purged.
- **The mail** (`invitation_mail`, through `mail.compose`). The subject is
  "<inviter> invited you to join <place>" for the server, and "… to join
  the workspace “<what>”" for a workspace, likewise a page or a folder. The
  inviter reads "Display Name (@username)", or "@username" without a
  display name; the place is the server's name with its host, or the host
  alone. The body says who invited whom to what on which Gamma server,
  then how to accept (`way_in`): sign in, for an address with an account
  here; create an account with this address or another, when the code
  still works or the address registers without one; while registration is
  closed, that Gamma Cloud takes no new accounts; otherwise, that new
  accounts need an invite code right now. Then the button *Accept the
  invitation* (`/invite?token=`) and a foot: the invitation works for 14
  days, and whoever does not know the inviter can ignore the mail.
  The words the inviter or their server chose (the display name, `what`
  and the name the server gives itself) lose every link-like word to
  "[link]" (`invitations.unlinked`): a URL with a scheme, a `www.` name, a
  dotted name with a path, and any dotted name whose last part is two or
  more letters, as every top-level domain's is, in any script whose
  letters take no combining marks (`аккаунт.рф`, `公司`; not yet
  Devanagari or Tamil). So `1.Introduction` and `1.引言` read as "[link]"
  too. Invisible format characters go first (`evil​.com` reads and
  resolves as `evil.com`), except the joiners that emoji and some scripts
  need. New top-level domains keep coming, so there is no list of them;
  instead a name ending in a file extension common in page titles stays
  (`attention.pdf`, `Node.js`, `Node.jsの使い方`: the extension is the
  last part's ASCII letters; `invitations.FILE_EXTENSIONS`), unless the
  extension is a top-level domain too: `notes.md`, `run.py` and
  `login.zip` can be hosts, and mail clients link them. The mail comes from
  this domain, and a link in it would borrow that trust. The server's
  host stays, since it names where the invitation leads. A name stored as
  the host (no name, or the hostname alone: the fields above) is the
  host, named once and never "[link]"; on another port the hostname alone
  would otherwise read "[link] (lab.example.org:8443)".
  The audit log gets `invitation.send` and `invitation.cancel` with the
  kind and the host, never the address.
- **A mail that fails** answers 503 ("We could not send the e-mail right
  now. Try again in a few minutes.") and takes the send back
  (`invitations.take_back`). The new row goes, the row it replaced comes
  back unchanged (the link already in the person's inbox works again,
  with the code the send kept and that code's expiry), and only a code
  this send minted is released. A code the send released, for another
  inbox or no longer usable, does not come back.
- **The page** (`GET /invite?token=`, a card in the authorize page's
  style). A link that is unknown, replaced, withdrawn or expired is a 404
  page, "This invitation is not valid any more". Otherwise the card reads
  "<inviter> invited you to join <what>" and "on <place>", with "The
  invitation works until <date>." under it, and then depends on who looks:
  - signed in and confirmed: the account's avatar row, *Continue as
    @name* and *Use another account*;
  - signed in but unconfirmed, as everyone is right after registering
    from here: "Confirm <address> first", and *Send the link again*,
    whose new verify link comes back to this page;
  - signed out, by `way_in`: *Create an account* and *Sign in* where the
    person can register; the mail's line and *Sign in* for an address
    with an account; the line, *Sign in* and *Create an account* (the
    register page judges) where a new account needs a code the invitation
    does not carry; the line and *Sign in* alone while registration is
    closed. *Create an account* opens
    `/register?invite=<code>&email=<address>&next=/invite?token=<token>`
    (without `invite` when no live code goes with it); *Sign in* opens
    `/login?next=/invite?token=<token>`.
- **Continue** (`POST /invite/continue {token}`, from the page's button,
  so `app.same_origin` refuses it from anywhere else). Its `redirect` is
  where the browser goes. Signed out, that is the login page, which comes
  back to the invitation; for an unconfirmed account, or a link no longer
  valid, it is the invitation, which says what to do. Otherwise
  `accepted_at` is set the first time, and the browser goes to
  `<server>/api/auth/cloud/start?next=<next>&invite=<invite_id>`, whose
  sign-in the invitation admits ("Invitations by e-mail" under "The Gamma
  side" below). `GET /invite/continue?token=` lands on the invitation
  and nowhere else: anyone can invite themselves to a server of their own
  and pass a link on, and a link must not send the browser there before
  the page has named the server.
- **Registering from it.** The register page fills the E-mail field with
  the invited address (still editable, marked "we mail it a link to
  confirm it"), keeps `next` in a hidden field, hands it to the Google
  and GitHub tiles, and links *Sign in* to `/login?next=`.
  `POST /api/register` takes `next`. The account starts unconfirmed
  whatever its address and gets the verify mail, whose link goes on to
  `next`; its `redirect` is `next`, the invitation's page, which asks to
  confirm first. The invitation does not confirm the address: its link
  gets forwarded and shared, so opening it proves nothing about who reads
  the inbox ([research/email-invitations.md](../research/email-invitations.md)).
  A verify mail that fails lands on the Overview (`/?mail=failed`), whose
  resend does not carry `next`; the invitation mail's link leads back. A
  Google or GitHub sign-up from that page comes back to `next` as well.
- **The purge.** The hourly pass (`app.purge`) drops the rows past their
  expiry with their unused codes; a link past its expiry is refused
  before that. A purged account's invitations go with it
  (`invitations.purge_account`).

### Sign in with Google and GitHub

`providers.py` is the wire (authorize URLs, the code exchange, verifying
Google's ID token against Google's keys, reading GitHub's `/user` and
`/user/emails`), `identities.py` the rules, `routers/external.py` the
endpoints. The sign-in, register and authorize pages show the providers as
tiles under the password form ("or continue with"); with Google on, its
one-tap prompt opens as well (FedCM in Chrome: "Sign in to … with
google.com"). The pages that load Google's script send
`Referrer-Policy: strict-origin-when-cross-origin`, which it needs; every
other page keeps `no-referrer`.

- **The round trip.** A tile posts `POST /api/oauth/{provider}/start`
  (JSON, so no other site can start a sign-in for the browser) with
  `next`, a pending authorize `request_id`, or `link`; the answer is the
  provider URL plus the `gc_ext` cookie. The provider returns the browser to
  `GET /oauth/{provider}/callback`. The OAuth `state`, the PKCE verifier and
  the OIDC nonce are all derived from the cookie's token
  (`identities.derive`), so the row stores only the token's hash, the state
  the provider sees reveals nothing, and a callback in another browser
  fails. Cancelling at the provider returns to where it started.
- **One tap** (`POST /api/oauth/google/one-tap`): the credential is a
  Google ID token; its nonce must be the one derived from the page's
  `gc_tap` cookie, so a token lifted from elsewhere cannot be replayed.
- **Which account** (`identities.resolve`): a linked identity signs in to
  its account. Otherwise an address the provider is authoritative for
  (Google: Gmail or a Workspace account, the `hd` claim — Google's own
  rule; GitHub: the verified primary address) links to the account that
  has it. If that account never confirmed its address, its password was
  chosen by someone who never proved they own it: the password is cleared,
  existing provider identities removed, everything signed out, pending
  e-mail links invalidated, and the address marked confirmed. An address the
  provider is not authoritative for never attaches to an existing account
  (the page says to sign in and connect from Settings). A provider without
  a verified address is refused.
- **A new person** lands on `/signup/finish`: the provider's address, a
  suggested username (the GitHub login or the address's local part, made
  valid and free), and the invite code field by the password form's rules,
  judged on the provider's address (`take_invite`: required only where
  that address needs a code). A code typed on the register page, or
  brought by its `?invite=` link, follows the round trip in the tab's
  `sessionStorage` and fills the field (or rides along when the form has
  none). `POST /api/oauth/signup` creates the account with that address
  confirmed, no password, and the identity linked. `closed` registration
  refuses instead.
  Its limit is twenty an hour per IP, counted apart from the password form's
  five, since each sign-up here costs a real Google or GitHub account.
- **A Gamma server's sign-in** that started on the authorize page finishes
  right after: the code goes to the server without another click (the flow
  was started by this browser's own JSON call). When it cannot — the request
  expired, the address is unconfirmed, the person cancelled — the browser
  goes to `/authorize/resume?request_id=`, the authorize page again.
- **Settings → Connected accounts**: connect (the same round trip with
  `link`, back to `/settings?connected=`) or disconnect (`POST
  /api/me/identities/{provider}/unlink`, refused when it would leave no way
  in). One identity per provider per account, one account per identity.
  Connecting a provider requires a confirmed account e-mail, checked both
  before leaving for the provider and when attaching its returned identity.
  An account without a password sees *Set a password* instead of *Change*,
  and confirms the username, e-mail and delete forms with its session alone
  (`accounts.confirm_ok`). Deleting an account drops its links at once.

Rate limits are the in-process fixed windows of `ratelimit.py` (per IP —
`client_ip`, see "Running" — per name, where an address counts as its inbox
(`accounts.login_bucket`), per account; the `oauth-callback:ip`
window is shared by `one_tap`); Cloudflare's rate rules in front are the
first line. Mail (`mail.py`) has three backends; every message is plain text plus
an HTML alternative from `mail.compose` (portal palette, a button for the
link with the raw URL under it, inline styles only). The account's mails
(verify, reset, new address, the notice to the old one) greet by the
display name, on one line, only when they go to the account's confirmed
address, and by the username otherwise (`accounts._hi`). Whoever
registers with an address, or moves an account to one, mails it before
anyone there confirms it, and a name they chose would put their words, a
link or a lure, in mail from this domain.

## The OIDC provider

`oidc.py` is the logic, `routers/oidc.py` the wire: discovery at
`/.well-known/openid-configuration`, `/jwks`, `/authorize`, `/token`,
`/userinfo`, `/revoke`. Authorization code with PKCE S256, required for
every client; `response_type=code` only. The discovery document carries
keys outside OIDC: `gamma_share_host`, the share host's address (""
without one), which is how a Gamma server learns where to publish without a
token; the two endpoints of a server connection ("Connecting a server");
and, while the Zotero broker is on, its two ("Connecting Zotero").

**Clients.** The *desktop* client (the fixed id `gamma-desktop`,
`config.DESKTOP_CLIENT_ID`, the one Gamma's backend sends) is public and
built in: every local Gamma sidecar is this client, nothing is registered
per install, and its redirect URI must be
`http://127.0.0.1:<any port>/api/auth/cloud/callback` (or
`localhost`, `[::1]`), a loopback the sidecar itself serves; it may always
ask for `offline_access`. A Gamma server at a public address cannot be
this client: it needs a confidential one. *share-host* and *container*
clients are confidential rows an admin makes (`manage.py create-client` or
`POST /api/admin/clients`, the secret shown once); a *server* client is
one a person made by connecting their own server (below). All three have
exact `https` redirect URIs and authenticate with `client_secret_post` or
`client_secret_basic`. They may ask for
`offline_access` only together with `prefs`, since a server syncing
someone's preference profile between sign-ins needs a refresh token;
without it the request is an `invalid_scope` error.

**Scopes.** `openid` (required), `email`, `profile` (OIDC's: the display
name), `offline_access` (a refresh token) and `prefs` (the preference
profile under `/api/me/prefs`). An access token keeps the scope it was
issued with (`access_tokens.scope`; a refreshed one gets the grant's),
which is what the profile endpoints check.

**The authorize page.** `GET /authorize` validates the client and redirect
URI first (a bad one is shown, never followed), the rest is redirected
back as an OAuth error, and a valid request is stored as pending. A
self-connected server's client (kind `server`) has its errors shown as
well: any confirmed account connects one for an origin it picks, so a
redirect would send whoever follows a crafted link from this domain to
that origin without a click (RFC 9700 §4.11.2). The desktop app's
loopback and the hosted and shared servers' clients, which Gamma Cloud
makes, still hear of an error at their redirect URI. A
signed-in, verified person sees a confirm card (`pages._consent_page`)
under a Gamma Cloud brand strip. It reads "Sign in to *client name*", with
the asker's address under it: a hosted server's redirect-URI origin, or
"on this computer" for the desktop app. Below come the account as an
avatar row, what the requested scopes give in plain words
(`pages.SCOPE_WORDS`, never scope ids), a primary *Continue* with *use
another account* and *cancel* as text links, and a footnote pointing at
Devices. A signed-out person signs in on the page
(`POST /authorize/login`, which also sets the portal cookie so the next
server is one click); an unverified person sees the verify notice. Nothing
is granted per scope: every client is first party, and the card only says
who asks and what it gets. Gamma Cloud's own servers do not show it
("The entrance" below).

**From a native app.** A sign-in the desktop, Android or iPad app started
(`app-start`, below) opens these pages in a browser the app opened, and
Google Play's Payments policy, like the App Store's, bars an app from
leading to a payment outside its own billing, even through a page that
"could lead to" one. So that browser's pages drop their links to where
a plan is bought (`pages.in_app`), all but one, below. The Gamma server's authorize URL for such a
sign-in carries `gamma_app=1` (`cloud_auth.begin`, which an account
server that does not know it ignores). `/authorize` keeps the mark in the
`gc_app` cookie for an hour (`APP_BROWSER_TTL`; `app.py`'s `native_app`),
so the register, reset and Google/GitHub pages after it have it too, and
an authorize request without the mark clears it. Those auth pages show
the top bar's brand without its links to gammapdf.com (its pricing) and
the Overview (Plan & billing). The sign-in's *Create an account* carries
`next` back to the request (`/authorize/resume`), so a new account comes
back to the verify notice there rather than to the Overview, also when
the verify mail could not be sent (`/api/register` sends it to that
`next` rather than to the Overview's failure notice). The verify notice
leaves out *Your account*, and its *Resend the mail* sends the request's
`/authorize/resume` as the new link's `next` (`RESEND_JS` reads the
button's `data-next`); the verify link's page has no *Overview* link.
The confirm card and the chooser name Devices without linking it, the
no-library page leaves out *See plans* and *Get the desktop app*, and an
error page has no *Back* to the Overview. The app's *Visit console*
(Settings → Account & sync) opens `/?gamma_app=1`, which any page takes
as the same mark. In a marked browser the account's own pages (the app
shell) leave out *Plan & billing*, the Overview's plan buttons and the
buttons of its payment and read-only strips, and their links to
gammapdf.com (*Download the app*, *Docs*, *Self-host instead*), and
`/plan` sends the browser to the Overview, so a link to it from
anywhere else (a Gamma server's *Manage plan*, the account page a
library's Settings opens) ends there too. *Delete account* stays on
Settings, as the app's in-app way to delete the account. The mark lasts
the cookie's hour, also for the console opened by hand in that browser.
One way still reaches a plan: the sign-in, register and sign-up pages'
terms line links to gammapdf.com/terms/ and gammapdf.com/privacy/, whose
site header links *Pricing*, as the privacy policy the app itself opens
does. Closing that needs a gammapdf.com page without the header, for the
app's links and this one alike.

### The entrance

`entrance.py`, with the authorize step in `routers/oidc.py` and `/open` in
`routers/portal.py`. People start at one address, the shared server's
(`GAMMA_CLOUD_APP_URL`, `app.gammapdf.com`). A Lite or Plus library lives
there. A Pro account has a server of its own, anyone may be a member of
somebody else's, and a free account has no library online. No server sits
behind another's address. A Gamma server is one hostname: its API is
rooted at `/`, its session cookie has one name, and its tokens and share
links carry no server. Separate hostnames are also what keeps one
customer's server from reading another's session in the browser. So the
entrance routes instead, and the account server does it, at the moment
the shared server asks it to sign someone in.

`entrance.destinations(conn, account_id)` lists the Gamma Cloud servers an
account has a library on, the one to open first at the head:

| kind | which | when |
|---|---|---|
| `own` | the account's hosted server | while it answers (`running`, `grace`, `read_only`, `suspended`) |
| `shared` | the shared server | the plan gives a library there (`config.shared_limits`: Lite, Plus, and Pro for the library it had before), and the account has no server of its own that answers, or has signed in on the shared server as well |
| `team` | another person's hosted server | the account has signed in there (it is on its server list) |

A free account has neither of the first two. Servers people run
themselves are never listed. `entrance.decide` is what a signed-in,
verified account gets at the authorize step:

| the client asking | answer |
|---|---|
| the shared server, and the account has no library (`own` or `shared`): a free plan | the no-library page (`pages.no_library_page`) in place of a sign-in: the plan has no library online, *See plans* (`/plan`), *Get the desktop app*, and the servers it is a member of, if any. No code is issued, and nothing on the page leads into the shared server |
| the shared server, one destination and it is the shared server | the code, with no page in between |
| the shared server, one destination and it is the account's own server | a redirect to that server's cloud sign-in (`<server>/api/auth/cloud/start?next=/`); the pending request is dropped |
| the shared server, several destinations | the chooser (`pages.where_page`, "Where to?"): a row per server; the shared server's row finishes the pending request (`POST /authorize/continue`), the others start a sign-in there |
| a hosted server, and the account owns it or holds a live grant for it | the code, with no page in between |
| anything else: the desktop app, a server a person connected, a first visit to another person's hosted server | the confirm card |

The card is kept wherever the address asking is not Gamma Cloud's to vouch
for: a sign-in hands that server the person's username and e-mail. A
person who signs in on the authorize page (the password form, Google or
GitHub) has confirmed by doing so, and `entrance.after_sign_in` applies the
forward and the chooser to them and finishes otherwise.

`GET /open` is the portal's *Open Gamma* (a button on the Overview while
the account has a destination): one destination redirects to that server's
cloud sign-in, several show the chooser, none goes to the Plan page (the
Overview for an unconfirmed address). Signed out goes to
`/login?next=/open`.

**Who the shared server takes.** `accounts.on_shared` is the rule: an
account whose plan gives a library there (`config.shared_limits`: Lite,
Plus, and Pro for the library it had before), and a Gamma Cloud admin, who
runs that server. A free account is not one. `oidc.admits(client, account)`
applies the rule to the shared server's client and lets every other client
through. It is asked in the three places the account server could sign
someone in there:

- `entrance.decide`: the no-library page instead of a code;
- `POST /authorize/continue`: 403, for a request no page makes;
- the `refresh_token` grant: `invalid_grant`, and the grant is revoked.

The last closes a session that already exists. The shared server refreshes
every grant hourly and ends the sessions of one that is refused ("The
grant check"), so a plan that ended is signed out within the hour, as is
a free account that signed in before the rule. Nothing is deleted, and a
new plan opens the library as it was.

A free account still publishes: the exchange runs on the grant of the
person's own Gamma, never the shared server's ("The exchange"), and its
pages are stored under the shared server's default quota ("The plan's
cap"). Keep that default small: it is the whole of a free account's
storage there. A person on a free plan cannot open a page shared with
them by username on the shared server; a share link needs no account.

The refusal also ends the integration tokens the account made on the
shared server while it had a plan (an offline copy, the extension, an
assistant over MCP): on a share host `cloud_auth._grant_refused` deletes
them with the sessions.

There is one shared server, `config.APP_URL`. A second one would need a
column saying which server an account lives on, read where
`entrance.destinations` lists the shared server.

**Tokens.** `POST /token` with `authorization_code` checks the code's
client, redirect URI, expiry and PKCE verifier; a replayed code revokes
what its first exchange issued — that grant or that access token, nothing
else of the account. The answer is an opaque access token, an ID token and,
with `offline_access`, a refresh token. A client may send `device_id`
(8–64 of `[A-Za-z0-9_-]`, else dropped) and `device_name` with the code; a
new grant revokes the live grant of the
same account, client and `device_id`, so a machine that signs in again is
one row on the Devices page, not two.

`refresh_token` rotates: the refresh token moves to `refresh_history`, the
grant's access tokens die, a new pair is issued. For
`config.REFRESH_REUSE_GRACE` (60 s) the replaced token still rotates once
more, for a client whose answer was lost; used later, it means two parties
hold the device's key, and the grant is revoked (`grant.reuse` in the
audit). A client must therefore refresh one request at a time and keep the
newest token. A refresh for the shared server is refused, and its grant
revoked, once the account is not one that server takes (`oidc.admits`,
"The entrance"). Revoking a device on the account page, changing the password
or deleting the account revokes the grant; `/revoke` accepts the current
refresh token or any one the grant rotated away from.

A code exchange and a refresh take cloud.db's write lock before they read
(`db.begin_write`), so a revoke cannot land between the check and the new
tokens. `/token` and `/revoke` parse the form on the event loop and do the
rest in the threadpool: a request waiting for the lock never holds up the
server. A lock held past `db.BUSY_TIMEOUT` (10 s) answers 503 — on `/token`
as `temporarily_unavailable`, elsewhere with `Retry-After` — never a stack
trace.

**The ID token** is signed EdDSA with the active key (`kid` in the header)
and carries `iss`, `sub` (the account id), `aud` (the client id), `exp`
(10 min), `iat`, `auth_time`, `nonce`, and the identity claims:
`preferred_username` and `plan` always (a Gamma server needs the
username), `limits` on a paid plan (`{quota_mb}`, the storage it gives
the account on the shared server, `config.shared_limits`; a Gamma server
ignores the `max_upload_mb` an older account server sent beside it),
`email` + `email_verified` for the `email` scope, `name` for `profile`.
`/userinfo` answers the same claims for an access token. Keys are Ed25519
in `signing_keys`; `manage.py rotate-key` retires the active one, which
stays in the JWKS for a week so tokens it signed still verify.

**What a Gamma server does with it** is the client side below.

### Connecting a server

`connect.py` + `routers/connect.py`. A self-hosted Gamma server at a
public address gets its confidential client without anyone copying an id
and secret by hand:

1. The server's admin presses *Connect* in Gamma's Settings → Users ›
   Gamma Cloud sign-in (under its connection details, which open by
   themselves on a server that waits for it). The browser comes to
   `/connect-server?server=<origin>&state=…&code_challenge=…` (both
   addresses are in the discovery document as
   `gamma_server_connect_endpoint` and
   `gamma_server_connect_token_endpoint`).
2. Signed out goes to `/login?next=` and comes back; an unconfirmed e-mail
   sees the verify notice. A signed-in, verified person sees a card in the
   authorize page's style: "Connect *host*", the address, the account the
   connection will belong to, what connecting does, then *Connect*
   (`POST /connect-server/continue`, 20 an hour per account) or *Cancel*
   (back to the server with `error=access_denied`).
3. *Connect* stores a one-time code (`server_connects`, 2 min) and sends
   the browser to `<origin>/api/auth/cloud/connect/callback?code=&state=`.
4. The server posts the code, its PKCE verifier and its own address to
   `POST /api/servers/connect/token` (a form, from anywhere, no cookie; 30
   per 10 minutes per IP) and gets `{client_id, client_secret}`. The code
   is spent by its first try, right or wrong; an expired code, another
   address or a verifier that does not match is a 400.

The code goes to the approving browser in the answer to *Connect*, which
carries it on to the address being connected. Whoever approves can also
open the page with a challenge of their own and redeem the code
themselves, so finishing the flow does not prove control of that
address, which is what an admin checked when making a client by hand
(open, [research/email-invitations.md](../research/email-invitations.md)).
Any verified account may connect a server.
The client is kind `server`, named after the host, registered for
`<origin>/api/auth/cloud/callback` and owned by the approving account
(`owner_account_id`), whose Devices page lists it with *Disconnect*.
Connecting the same address again from the same account keeps the client
id and rotates the secret (`oidc.rotate_secret`), so people signed in there
stay signed in; the old secret stops working at once. An account owns at
most `connect.MAX_CLIENTS` (10) server clients. The origin must be `https`
and not a loopback one: a server on this computer is the desktop client.
A client outlives its owner's deletion; admins see the owner in the
Clients tab and can delete it there.

### Connecting Zotero

`zotero.py` + `routers/zotero.py`. A Zotero link
([zotero_sync.md](zotero_sync.md)) works with the person's Zotero API key,
which Zotero hands out through OAuth 1.0a to an app registered on
zotero.org. A desktop sidecar answers on a loopback port that changes from
run to run, and a self-hosted server would need its admin to register an
app, so Gamma Cloud registers one and relays the sign-in for any Gamma
server without one of its own (a server whose admin set its own app runs
the steps itself). The broker is on only while
`GAMMA_CLOUD_ZOTERO_CLIENT_KEY` and `_SECRET` are both set; until then
every route below answers 404 and the discovery document does not name it.

1. Gamma sends the browser to
   `/zotero/connect?server=<origin>&state=…&code_challenge=…`
   (`gamma_zotero_connect_endpoint` in the discovery document). The broker
   checks the request (an address by `servers.norm_url`, an S256
   challenge, a state of at most 512 characters) and that it knows the
   server, fetches a request token from zotero.org with its callback
   `<public url>/zotero/callback`, keeps it (`zotero_requests`,
   `ZOTERO_REQUEST_TTL`: 9 min, inside the 10 the Gamma server waits, so
   the broker never sends back a browser the server gave up on) and sends
   the browser to Zotero's authorize page. That page asks for what a link
   needs, read and write access to My Library and every group, notes
   included (`zotero.ACCESS`: `library_access=1`, `notes_access=1`,
   `write_access=1`, `all_groups=write`), and names the new key *Gamma at
   host*, or *Gamma desktop app* for a loopback server. A refused request
   is an error page. The answer sets the `gc_zotero` cookie, derived from
   the request token, for as long as the request lives.
2. Zotero sends the browser back to
   `/zotero/callback?oauth_token=…&oauth_verifier=…`. Without the cookie
   of that request it is an error page, and the request stays for the
   browser that started it: anyone can start a connection for a server
   they connected themselves, and the callback passed on would otherwise
   send whoever opens it to that server, with no page naming it. A second
   connection started in the same browser replaces the cookie, so the
   first one's callback then fails the same way. The request is taken
   (it works once) and the approval (the request token, its secret and
   Zotero's verifier) kept under a one-time code (`zotero_codes`,
   `ZOTERO_CODE_TTL`: 5 min, longer than the 4 the Gamma server's
   confirmation page waits). The browser goes on to
   `<origin>/api/zotero/oauth/callback?code=…&state=…`, or with
   `error=access_denied&state=…` when the person did not allow access. An
   unknown, used or expired request is an error page.
3. The server posts the code, its PKCE verifier and its own address to
   `POST /api/zotero/connect/token` (`gamma_zotero_token_endpoint`; a form,
   from anywhere, no cookie). As with a server connection, the code is
   spent by its first try, and an expired code, another address or a
   verifier that does not match is a 400. Only then does the broker trade
   the approval for the key at zotero.org, which is when Zotero makes it,
   and answer `{api_key, user_id, username}`; a failure there is a 502
   whose `detail` the server shows. A completed connection is audited as
   `zotero.connect` (the Zotero user id and the server's address).

So an approval its server never redeems (the server gave up waiting, the
account that started is gone, the person did not confirm) never becomes a
key left unused in the person's list on zotero.org.

**Who may ask.** A server the broker knows (`zotero.known`): one on the
browser's own computer (a loopback origin: every sidecar), one with a
client of its own here (a connected server, a hosted container, the share
host: an `oauth_clients` row with a redirect URI on that origin) or a live
hosted server (`hosted.is_server_url`). The code travels only to that
origin, and only the verifier of the server that started redeems it. No
Gamma Cloud account is involved: the person signs in at zotero.org, and the
key belongs to their Zotero account.

That list says where a key may go, not whom to trust: anyone with a
confirmed account can connect an https server of their own (`connect.py`).
Two things stand between such a server and a person's key. Zotero's
consent page names the key after the server. And the Gamma server connects
the key only for the browser that started the round trip, asking on a page
of its own naming the Gamma account and server when it cannot tell
(`backend/gamma/routers/zotero.py`: by a cookie set when the round trip
starts; only the desktop app's own server skips it, for a round trip
started from the computer itself on a loopback address, since on any other
server behind an SSH tunnel or a port forward every person's requests come
from loopback), so an approval link passed on to
someone else does not hand their key to whoever started it. The broker
shows no page of its own before Zotero's: it would only repeat the key's
name.

**Limits.** Each route takes 30 requests per 10 minutes per IP; on the two
browser pages the refusal is the broker's own page with a `Retry-After`,
never JSON. What the broker lends is its app's standing with Zotero, so one
server receives at most `PER_SERVER_HOURLY` (30) keys an hour through it (a
server with more people registers a Zotero app of its own). Past that the
token endpoint answers 429 with a `Retry-After` and a `detail` the server
shows, before Zotero makes another key. Only a key Zotero made counts
(`ratelimit.full` before the trade, `ratelimit.check` after it): the
request token is in the connect page's redirect and Zotero checks the
verifier only when the broker trades it, so counting a visit or a callback
with a made-up verifier would let anyone lock a server's people out for the
hour. A loopback server and one that runs Gamma Cloud's own code
(`zotero.ours`: a live hosted server, a `container` or `share-host`
client), whose check of the returning browser nobody can change, are not
capped. A request token an anonymous client had fetched grants nothing, and
its row is purged within the hour.

The broker signs its two calls to zotero.org itself (HMAC-SHA1,
`zotero.signature`) with urllib, so it needs no OAuth library. Zotero keys
do not expire; a person revokes one on zotero.org, and Gamma revokes a key
it had made when the person disconnects or their Gamma account is deleted.
What must stay in step with the Gamma side (`backend/gamma/routers/zotero.py`,
`zotero_oauth.py`): `RETURN_PATH` is its `CALLBACK_PATH`;
`ZOTERO_REQUEST_TTL` (540 s) is shorter than its `PENDING_TTL` (600 s) and
`ZOTERO_CODE_TTL` (300 s) longer than its `CONFIRM_TTL` (240 s); `ACCESS`
is what its `authorize_url` asks for.

## Admin

`manage.py`: `setup`, `migrate`, `backup`, `list-accounts`,
`create-account`, `set-password`, `set-admin`, `set-plan`, `verify`,
`delete-account`, `restore-account`, `purge-account`, `purge-deleted`, `invite`, `invites`, `create-client`,
`client-redirect` (one more redirect URI for a client, for a server with a
second address), `clients`, `delete-client`, `rotate-key`, `settings`,
`reports` (`--state open|resolved|all`) and `resolve-report <id>
[--reopen]`, billing's
`subscriptions` and `billing-sync` ([billing.md](billing.md)), and the
fleet's `hosts`, `add-host`, `servers`, `provision`, `jobs`
([hosted.md](hosted.md) "Admin"). Every command but `setup` and
`migrate` refuses an outdated `cloud.db`. `set-plan` takes `--until
YYYY-MM-DD` for a grant that ends; `invite` takes `--expires-days N` and
`--grant-days N`, and `invites` lists each code's uses taken of its total,
plan and grant length, state and expiry (an e-mail invitation's code left
out, as on the Admin page). `/api/admin/*`
(`routers/admin.py`, admins through a portal session only): search and
patch accounts (plan, the day the grant ends, admin, verified), resend a
verify mail, delete, restore, purge; invites (`GET`, `POST` with
`expires_days` and `grant_days`, `GET /invites/{code}` with the accounts
that registered with it, `PATCH /invites/{code}` `{disabled}`, audited as
`invite.disable` / `invite.enable`, `DELETE`); the reports Gamma servers
forwarded (`GET /reports?state=open|resolved|all` → `{reports, open}`,
`PATCH /reports/{id}` `{state}`, audited as `report.resolve` /
`report.reopen`, `DELETE`, audited as `report.delete`); `GET`/`PATCH /settings`
(`settings.admin_view` / `settings.update`, plus `plans`, a row per paid
plan `{plan, on_sale, sellable, reason}`); `GET /config` and `POST
/test-mail` ("Running"); OIDC clients; the audit log;
the subscriptions; hosts, hosted servers, jobs and their history; the
Overview, the alerts with their dismissal and the test alert
([hosted.md](hosted.md) "Admin"). The portal's Admin page, the API and `manage.py` are one surface: the page
and the CLI call the same functions.

## Tests

`cloud/tests/`:

- `test_accounts.py`: the registration, verify, reset, e-mail change,
  deletion and rate-limit flows, an expired invite, the `?invite=` link
  filling the field, the hourly pass ending a grant, the pages.
- `test_recovery_security.py`: pending address-change links invalidated by
  recovery and global sign-out, old-inbox resets rejected after an address
  change, verified-address requirements for provider linking, and recovery
  removing identities attached before inbox ownership was established.
- `test_settings.py`: the defaults and validation, a bad row reading as
  `invite`, admin-only access, the secret kept out of the browser and the
  audit log, blank keeping it and `null` clearing it, Turnstile needing
  both keys, a rejected write changing nothing, the sign-up forms following
  a mode change, the Plans section's reasons, the allowed domains,
  `invitation_signup` (its values, its Admin row, a bad row reading as
  `operator`), and the upgrade importing the old variables once.
- `test_signup_abuse.py`: what bounds open registration — the canonical
  form of an address and the aliases it folds, one Gmail inbox refused a
  second account, an unlisted domain keeping its tagged addresses apart,
  the throwaway-domain list and the admin's additions, the allowed domains
  in both modes with and without a code, the IPv6 /64 bucket,
  the login and reset windows counted per inbox across aliases, a full
  limiter table dropping each window by its own length, threads sharing
  a full table without losing a count, and the upgrade's backfill.
- `test_oidc.py`: discovery and JWKS, the full desktop PKCE flow with a
  decoded ID token, the fixed desktop client id, refresh rotation, code
  replay, redirect and PKCE checks, the unverified gate, sign-in on the
  authorize page, cancel, a confidential client with basic auth and
  revoke, key rotation.
- `test_admin.py`: gating, the admin flows, an invite from creation through
  off and on to spent with the accounts that used it, the configuration
  never carrying a secret, the test mail and its limit, that a bearer
  token never reaches the admin API.
- `test_manage.py`: the CLI including `settings` (`invitation_signup`
  too), invites that end and a dated grant, purge by hand and hourly, the
  newer-file refusal.
- `test_invitations.py`: e-mail invitations — the mail per kind, no link
  from the inviter or the server's name in it (any top-level domain
  becomes "[link]", file names stay), what a server cannot send (the
  desktop client, another origin, loopback, a bad address, id or `next`),
  the per-IP, account, day, recipient, client and cancel limits, refused
  calls spending no client or shared budget, only self-connected servers
  sharing the breaker, the code minted only for an address without an
  account, only through a client the operator made (or any under `any`)
  and never while allowed domains are set, a re-send replacing the link
  and moving the code along for the same inbox only, one client unable to
  replace or cancel another's invitation, cancel, a failed mail taking the
  send back, the page signed out, for an address with an account and
  signed in, continue's redirect, registering from the page with the
  invited address or another (unconfirmed, Continue held back until the
  verify link, which goes on to `next`, is opened), a `next` with a tab or
  a line break going home, a provider sign-up and the sign-in page coming
  back, the Admin list leaving the codes out, the purge, and the step-13
  upgrade.
- `test_external.py`: Google/GitHub with the provider stubbed — signup,
  linking by a trusted address, claiming an unconfirmed account, the
  authorize page's path, state and `next` checks, one tap with a real
  RS256 token, connect/disconnect, accounts without a password, the
  allowed mail domains on a provider sign-up, the step-2 upgrade.
- `test_devices.py`: the grants behind the Devices page — a revoke landing
  while a refresh waits for the lock, `/api/health` answering while a
  `/token` request waits, code replay touching only its own grant,
  sign-out-everywhere voiding pending codes, the refresh retry window and
  reuse detection, one grant per `device_id`, last activity, the page,
  signing one browser out, the 503, the same-origin check, the client
  address, the audit, the checklist, `/login?next=`, the step-3 upgrade.
- `test_connect.py`: connecting a server — the approval page and its
  refusals, the code's single use and PKCE, the client it makes, reconnect
  rotating the secret while grants live on, the per-account limit,
  disconnect, and the Devices page's one list of servers.
- `test_zotero.py`: the Zotero broker with zotero.org faked — off until
  both app credentials are set, the round trip with each call's signature
  checked, the key's name, the code's single use and PKCE, which servers
  may ask, the keys one server receives an hour (only a key Zotero made
  counts; a sidecar, the share host and a hosted server are not capped), a
  per-IP limit's refusal as the broker's own page, a refusal and a failure
  at Zotero, no key made for a code never redeemed, nothing replayable in
  cloud.db, the hourly purge, the Admin page's entry, the signature against
  a published example, the wire, the step-14 upgrade.
- `test_profile.py`: the preference profile (the scope or the portal
  session, last-writer-wins and its 409, time normalization and clamping,
  the caps, the write limit), a confidential client's refresh token with
  `prefs` (rotation, one grant per device, revocation, the Devices row),
  the server list (normalization, loopback, the client's own origin, the
  Overview), the build and schema a server reports, the username lookup
  and its limits, deletion, the step-4 and step-8 upgrades, and the share host's address in `/api/me` and discovery.
- `test_share_host_deletions.py`: the deleted accounts the share host
  asks for — one deleted in the portal listed for the share host's client,
  a restored one left out until it is deleted again, a purged one still
  listed, the cursor's pages, a wrong pair 401 and another client's 403,
  and the Settings page's Delete account saying the shared server's
  library goes.
- `test_reports.py`: the reports Gamma servers forward — an unsigned one
  kept as sent, a retry stored once, the fields checked and cut (a link
  that is not http(s) dropped), the reporter's token and the server's
  client secret recorded and a bad one refused, the desktop client proving
  nothing, the per-IP limit of unsigned calls, the alert mailed once, the
  Admin list, resolve, reopen and delete with their audit, the CLI, the
  purge of old resolved reports, a purged account's reports kept without
  it, the terms on the sign-up page, the step-15 upgrade.
- `test_in_app.py`: a native app's sign-in — the mark kept in the cookie
  and cleared by a sign-in no app started, the top bar without links on
  the sign-in, register, reset and error pages, a new account sent back
  to the sign-in (its verify mail sent or not), the verify notice's
  resend going back to the sign-in, the verify notice, verify link page,
  confirm card and no-library page without their portal links, the
  terms and the privacy policy as their only gammapdf.com links, and the same pages with them in a browser of
  its own.
- `test_entrance.py`: the entrance — where the authorize step sends a
  signed-in person when the shared server asks, the sign-ins that skip the
  confirm card, the chooser, the no-library page, a plan's end closing the
  shared server, `/open`, a hosted server's address and a client's second
  redirect URI.
- `test_billing.py`, `test_hosted.py`, `test_fleet.py`, `test_dns.py`,
  `test_alerts.py` and `test_metrics.py`: billing, the hosted servers, the
  DNS records of a routed host, the operator's alerts and the Overview, and
  the history ([billing.md](billing.md), [hosted.md](hosted.md) "Tests").

`conftest.py` points the data directory at a temp folder and the mail
backend at the in-memory outbox before the package is imported. CI runs
the tests in the `test` job of `cloud.yml` on a PR to `main` that touches
`cloud/`. Dispatching `cloud.yml` from any branch (the `build-cloud` and
`update-account-server` skills) tests and publishes
`ghcr.io/<owner>/gamma-cloud:latest` and `:sha-<short>`; no merge to
`main` is involved. The fleet agent's tests and image are `fleet.yml`'s
([hosted.md](hosted.md) "Tests"). The Gamma app's `check.yml` /
`docker.yml` skip changes that only touch the account server
([github_actions.md](github_actions.md)).

## The Gamma side: Sign in with Gamma Cloud

`backend/gamma/cloud_auth.py` (the client, the identity seam and access
tokens), `backend/gamma/cloud_sync.py` (the grant check, the preference
profile, the server list), `backend/gamma/routers/cloud_auth.py` (the
endpoints), `frontend/src/settings/SettingsCloudSignIn.jsx` (the Users
pane's Sign-in section and the Account pane's row), the login page's
button. Tests: `backend/tests/test_cloud_auth.py` (a fake account server
signing real Ed25519 tokens, rotating refresh tokens and answering the
profile, server-list, lookup and invitation endpoints),
`backend/tests/test_email_invites.py` and the `cloudSignIn` browser
scenario.

**Nothing downstream changes.** The callback mints the same `sessions` row
the password login does (`routers/auth.py` `new_session`) and sets the
same cookie; every other module keeps reading `request.state.user_id`. The
row is marked `via = 'cloud'` (migration step 18; a password login leaves
it empty), which only the grant check below reads. What is new is one
table in users.db, `identities` (migration step 14): which account server
subject is which local account, the last verified claims
(`preferred_username`, `plan`, `email`), the refresh token,
Fernet-encrypted with the data directory's key, and `revoked_at`, set when
the account server refused that grant and cleared by the next sign-in.

**The device.** The desktop client names this install on the code
exchange (`cloud_auth.device`): `device_id`, made once and kept in the
`settings` KV as `cloud_device_id`, and `device_name`, the machine's host
name. The user agent is `Gamma/<version> (<system>; <address>)`. Every
call this server makes to another (the account server, the username
lookup, a mirror's remote) carries it, since Cloudflare in front of the
account server blocks the bare Python-urllib signature. A refresh token
this server stops holding is revoked at the account server
(`revoke_later`, RFC 7009, on a background thread, failures logged as
warnings): the one a newer sign-in replaced (`link` returns it), the one a
refused sign-in or a failed ID-token check leaves behind, and the one an
unlink (`/api/auth/cloud/unlink`, `manage.py unlink-identity`) or an
account deletion (Settings → Users, `manage.py delete-user`) drops. So a
row on the Devices page always stands for a key this server holds.

**Configuration.** Settings → Users › Sign-in (its Sign in with
Gamma Cloud switch, Who may join, the connection details), stored in the `settings`
KV: the account server's address (`cloud_issuer`; empty = off), the client
(`cloud_client_id`, default the public desktop client `gamma-desktop`;
`cloud_client_secret` encrypted, write-only) and the policy. A provisioned
container gets the same through the environment — `GAMMA_CLOUD_ISSUER`,
`GAMMA_CLOUD_CLIENT_ID`, `GAMMA_CLOUD_CLIENT_SECRET`, `GAMMA_CLOUD_POLICY`,
`GAMMA_CLOUD_ADMIN_SUBJECT` — which makes the pane read-only (a hosted
container's policy comes from its plan instead, "Hosted containers"
below). The desktop app starts with sign-in on: its sidecar sets
`GAMMA_CLOUD_DEFAULT_ISSUER=https://account.gammapdf.com`, the address
while `cloud_issuer` has never been saved. Unlike `GAMMA_CLOUD_ISSUER` it
leaves the pane editable, and a saved empty address keeps sign-in off.
A self-hosted server starts with it off. Under the
`provision` policy the pane also offers *Accept published pages*
(`cloud_share_host`, env `GAMMA_CLOUD_SHARE_HOST=1`), which makes the server
the share host (below).
`GET /api/server-config` tells the login page whether to show the button,
and with `cloud.lead` to lead with it: on a hosted container and on a share
host, whose people all come from Gamma Cloud, the page is that one button
and the password form folds behind *Admin sign-in*.

A server whose confirmed public URL is an https one cannot sign in
as the desktop client (`cloud_auth.needs_connect`). Gamma Cloud reads the
public URL through `cloud_auth.cloud_public_url`, an https or loopback
address alone: a plain-http address of this network, confirmed for
assistants ([mcp.md](mcp.md#self-hosted-and-remote-connections)), counts
as none, so such a server signs in as one with no public URL and is
offered no connection. Until it has a client
of its own:

- the login page shows no cloud button, and `start` sends the browser back
  with "not connected yet" as `?cloud_error=`;
- the Account pane's Link row says an admin connects the server first;
- the Account pane's Zotero row does not offer signing in at zotero.org
  through Gamma Cloud's broker ("Connecting Zotero" above), which sends
  the browser back only to a server it knows; a pasted Zotero key still
  works ([zotero_sync.md](zotero_sync.md#accounts-and-access));
- the Users pane's *Server client* row offers *Connect*: the round trip
  under "Connecting a server" above, through
  `GET /api/auth/cloud/connect/start?next=` and `…/connect/callback`
  (admins only).

The callback trades the code and saves the client id and secret as if
typed into the row. It returns to `next` with `?cloud_connect=ok` or
`?cloud_connect_error=`, which the pane shows once; the Settings dialog
reopens on the Users pane (`REOPEN_SETTINGS_KEY`). Switching a server
that already had people signed in to a new client id ends their grants:
they link again.

**The flow.** `GET /api/auth/cloud/start?next=` stores the pending sign-in
(state, PKCE verifier, nonce, the callback URL — this server's confirmed
public URL, else the request's own origin, which for a local sidecar is the
loopback the account server's desktop client allows) in the `mcp_oauth`
table and redirects to the account server's authorize endpoint. Every
client asks for `openid email profile offline_access prefs`, so a
container holds a refresh token as well as a sidecar does. An account
server older than the `prefs` scope refuses a confidential client's sign-in
with `invalid_scope`, so the account server must be updated before the
containers.
`GET /api/auth/cloud/callback` consumes the state, exchanges the code
(client secret included for a confidential client), verifies the ID token
against the discovery document and the JWKS (both cached in memory, the
JWKS refetched on an unknown key id): issuer, audience, expiry, nonce, and
`email_verified` — an unverified cloud account is refused here as well as
on the account server. A refusal is a message on the page the sign-in
started from, signed out: `next` with `?cloud_error=`, its query kept, so a
share link's sign-in gate shows it and keeps its link — never a stack
trace. `next` never carries what an earlier round trip reported there
(`cloud_auth.safe_next` drops `cloud_error`, `cloud_join` and the connect
outcomes), so a sign-in that succeeds lands on the page as it was.

**The desktop app's sign-in.** The desktop window cannot run this flow
itself. Its navigation guard sends the account server's page to the system
browser, and the cookie the callback sets would then land in that browser,
not the app. The page cannot simply run inside the window either: Google
refuses sign-in from embedded windows. So the shell takes over the page's
navigation to `start` (`desktop/lib/cloudSignIn.js`) and does the loopback
round trip native apps use (RFC 8252 §7.3):

1. It listens on a free port of `127.0.0.1` and posts
   `/api/auth/cloud/app-start` with the page's `next` and `link`, its
   address (`http://127.0.0.1:<port>/cloud-signin`) and the S256 challenge
   of a verifier it keeps (`cloud_auth.app_params`). The pending sign-in
   remembers both (`app`), and the shell opens the authorize URL in the
   system browser.
2. The account server calls back as for any sign-in. The callback resolves
   the account, pulls the profile and registers the server as usual, but
   mints no session. It keeps a one-time result for the account
   (`app_result`, two minutes, in `mcp_oauth`) and sends the browser to the
   app's address with `?result=`, or with `?error=` when the sign-in was
   refused or cancelled.
3. The shell's listener shows "Signed in to Gamma" in that tab and closes.
   The content view then posts the result and the verifier to
   `/api/auth/cloud/app-claim` with `X-Gamma-Desktop: claim`. That answer
   sets the session cookie in the window and redirects to `next`.

Only the machine the browser runs on can reach the loopback address. So a
sign-in link someone else started and sent to a victim delivers its result
to the victim's machine, never to the machine holding the verifier. The
verifier, a one-try check, also keeps any other program on the same
machine from redeeming a result it intercepted. The header requirement stops
another site from posting a claim and signing this browser into an account
of its choosing. The account server sees one thing new, the authorize
URL's `gamma_app=1`, which only changes its pages' links ("From a native
app" above): its redirect URI is still the server's own callback, so this works for a local sidecar and for
a remote server alike, and the session lands on the origin the window has
open, whatever the server's public URL. A share host's forward of a paying
person to their own server (`entrance.py`, above) starts a browser sign-in
there and still ends in the system browser.

**Which local account** (`cloud_auth.resolve_account`):

| the identity is… | policy `refuse` (default) | `claim` | `provision` | `invited` |
|---|---|---|---|---|
| linked already | that account | that account | that account | that account |
| unknown, username = username exists, unlinked (exact, else one case-insensitive match — usernames are lowercase, usernames need not be) | refused: "if it is yours, sign in with its password and link it; if it is someone else's, ask the admin" | linked to it | refused, as under `refuse` | refused, as under `refuse` |
| unknown, username in use otherwise (an account linked to another subject, a guest, or several case variants) | as for no such username, the account under that variant | as under `refuse` | a new account under the first free variant of the username, `name-2`, `name-3`, … | as for no such username, the account under that variant |
| unknown, no such username | refused, unless the sign-in came through the mailed link of an admin's invitation by e-mail to this server: then a new account as under `provision` | as under `refuse` | a new account under the username, empty password hash, personal workspace | a new account as under `provision` when something here admits the subject — an invitation by cloud username waiting for it, to a shared workspace or to a share, the mailed link of an invitation by e-mail the sign-in came through, or its request to join an admin approved —, else refused (`NotInvited`, "This server admits invited people only"), and the sign-in asks to join ("Requests to join" below) |

Admission comes before the name: a policy that refuses the subject, or
`invited` asking it to join, does so whatever its username, and the name
only matters once an account is made. An invitation by e-mail admits only
the sign-in that came back through its mailed link (an identity linked
here signs in anyway), and never links an existing unlinked account: the
second row's refusal comes first ("Invitations by e-mail" below). A
local name is unique whatever its case (a page host finds its account by
name, case-insensitively). So a cloud username some other account here
goes by, linked to another cloud identity, gives the new account the
first variant no account goes by in any case (`cloud_auth._free_name`).
The link, not the name, signs it in again, and invitations by cloud
username are keyed by subject, so they land on it all the same.
An account of that name with no cloud link is left alone: it may be the
person's own, from before Gamma Cloud, and linking it automatically would
hand it to anyone with that cloud username, so only `claim` and the admin
subject link it. Not built: the choice for that case on the sign-in page
(sign in to it with its password and link it, or continue as a new account
under a variant); the refusal says what to do. Lists of people show an
account's Gamma Cloud username beside a name here that differs from it in
more than case (`cloud_auth.cloud_names`): the share popover's invited
people and a workspace's members, as `cloud`.

On a hosted container a new account is also refused once the plan's
account cap is reached ("Hosted containers" below).

`GAMMA_CLOUD_ADMIN_SUBJECT` names one subject that becomes the server
admin whatever the policy (creating or claiming the account under its
username) — how a provisioned container gets its first admin with no
password on the wire. A signed-in account can link its own identity
(`start?link=1`, the Account pane's button) whatever the policy: one
cloud account per local account and one local account per cloud account.
Unlinking (`POST /api/auth/cloud/unlink`) is refused while the account has
no password, since nothing else could sign it in. `manage.py
list-identities` / `link-identity` / `unlink-identity` are the shell
equivalents. An identity names its account by id (`identities.user_id`),
so a rename leaves it linked; deleting the account drops it.
Once the account is known, every sign-in claims what waits for its
subject: the shared-workspace invitations
(`workspaces.claim_pending_memberships`, [workspaces.md](workspaces.md)
"Pending invitations") and the share invitations (`shares.claim_pending`,
"Requests to join" below), then the invitation by e-mail whose mailed
link the sign-in came through (`email_invites.claim`, "Invitations by
e-mail" below), and drops its request to join, answered
(`join_requests.joined`).

**Access tokens.** `cloud_auth.access_token_for(user_id)` turns the
stored refresh token into an access token for the endpoints under "What
Gamma servers call with a token": a refresh-token grant at the token
endpoint (client secret included for a confidential client). The rotated
refresh token is saved before the access token is used, and a lock per
account keeps it to one refresh at a time, as the reuse detection
requires. A refresh that loses a race with a new sign-in or an unlink
leaves their token in place and revokes the one it got. The access token
stays in memory until two minutes before its `expires_in`; the sign-in's
own access token starts the cache. A 401 from the account server drops the
cached token.

**The grant check** (`cloud_sync.check_all`, run by the app lifespan
(`app.every`) at startup and then every hour) refreshes every identity holding a refresh
token. `invalid_grant` means the grant is gone: the person signed this
server out on the Devices page, changed their password or deleted the
account. Then the refresh token is dropped, the identity gets
`revoked_at`, and the account's `via = 'cloud'` sessions are deleted;
on a share host, its integration tokens too ("Who the shared server
takes"). Password sessions stay, and so do sessions from before step 18, which
count as password sessions. Every other failure (no network, a 5xx,
`invalid_client`) is a warning in the server log and is retried an hour
later. That is the offline grace: a laptop without network stays signed
in on its year-long session. The same refusal found by any other refresh,
such as an invitation's lookup, signs out the same way. The check then
syncs the profile and refreshes the server list entry.

**The preference profile.** The account-wide `profile` pref
([settings.md](settings.md)) is kept in step with the account server's
`profile` key the way VS Code's settings sync works: merged preference by
preference, with explicit fetch and push when you want one side to win
(`cloud_sync.sync_profile`):

- **Merge.** `profile-base` (a `users.db` pref never served by
  `/api/prefs`) holds the copy both sides last agreed on, with the cloud
  subject it was agreed with (a base agreed with another cloud account is
  no base). Each sync merges the two copies against it: a preference changed
  on one side only takes that side's value; one changed on both takes the
  newer profile's (`updated_at` compared to the millisecond, the account
  server's precision). The result is written here and pushed there as
  needed, then becomes the new base.
- **First sync.** Without a base, one side missing takes the other, and
  equal copies just record the base. Two different copies wait for the
  person (state `choose`): nothing is replaced, the notice
  `cloud-sync-choice` lights the dot, the profile's `GET` answers
  `cloud_choice: true`, and the app opens Settings → Account & sync once
  per page load. There the Settings sync row opens a dialog, "Settings
  differ from Gamma Cloud": **Fetch from cloud** (the cloud's copy replaces
  this server's) or **Push to cloud** (the other way round). Cancelled, the
  row's **Sync now** asks again while the state lasts. The API also takes
  `merge` (the web app's defaults as the base, so each side keeps what it
  changed from them); no button sends it.
- **By hand.** The same row, once synced, offers only **Sync now** (the
  merge, through `POST /api/auth/cloud/sync`); an answer of `choose` opens
  the same dialog. Fetch and push exist only inside a conflict.
- **When.** The callback syncs before it redirects (5 s timeout), so the
  browser's first load already sees the synced profile. A browser reading
  the profile (a load, a refocused tab) syncs first when the last attempt
  is over a minute old (`sync_if_stale`), so a change made on another
  server shows up as soon as you switch to this one. A change made here
  syncs once changes have settled for 5 seconds, on a timer thread that
  never blocks the request. Every grant check syncs again.
- **Browsers.** The web app saves with `PATCH /api/prefs/profile`, only the
  entries it changed (`db.patch_profile`): a tab loaded before a cloud
  change arrived still holds the old value of every other entry, and a
  whole-object save would read to the merge as a local change back to it.
- **Races.** One sync per account at a time. A push the account server
  refuses as older (409, another server pushed meanwhile) and a local write
  that finds the profile changed since it was read
  (`db.replace_profile_if`) both read the two sides again and merge anew,
  against the base that is still the old one.
- **Clocks.** A local edit is stamped at least a millisecond after the
  stored time. A push is stamped now or a millisecond past the cloud's
  copy, whichever is later; when the account server stores it under
  another time (clamped from the future, or cut to the millisecond), the
  local row takes that time.
- **Never.** `ai-settings` and `ai-models` never sync. Nothing syncs
  without cloud sign-in or without a linked identity holding a token, so a
  server without cloud sign-in makes no call at all (a test asserts it).

The last outcome per account (`synced` / `pending` / `error` / `choose`, `off`
worked out on each read) is kept in memory by `cloud_sync` and read, with
no network, from `GET /api/auth/cloud/sync-status`, which the Settings
dialog's account tags show ([settings.md](settings.md)).

**The server list.** After a sign-in, and at every grant check, the server
posts itself to `POST /api/me/servers` (an upsert, which refreshes
`last_seen_at`) with two more fields: `version`, its build label
(`version.label()`: a release reads `v1.4.0 (abc123def456)`, a checkout
`development build`), and `schema`, the data directory's `PRAGMA
user_version` (`migrations.data_version()`; left out on a fresh install).
Only a server linked to Gamma Cloud reports, and only these two numbers.
The address is the confirmed public URL (`cloud_public_url`), named by its
host. A local sidecar has no public URL: it sends the loopback origin the
sign-in came in on (remembered in the `settings` KV as `cloud_server_url`
for the hourly check) and names itself after the machine. A plain LAN
address is not listed. An unlink (`/api/auth/cloud/unlink`, `manage.py
unlink-identity`) or an account deletion takes the server off the list
with `DELETE /api/me/servers`, then revokes the grant
(`cloud_sync.release`). If no access token is cached, the release refreshes
once first. Failures are warnings, never errors to the person.

**The username lookup** (`cloud_auth.lookup_username`) serves both kinds
of invitation by Gamma Cloud username, to a shared workspace
([workspaces.md](workspaces.md) "Pending invitations") and to a share
(below). It runs on the inviter's own grant (`cloud_auth._lookup_token` →
`access_token_for`). An inviter whose account here is not linked gets
"Link your own Gamma Cloud account" (503). Both kinds count against one
budget per inviting account, 30 lookups in 10 minutes
(`cloud_auth.LOOKUPS_PER_10_MIN`).

**A share's invitations by cloud username** (`gamma/shares.py`). A page
or folder share invites the accounts here by username (`share_users`); on
a server with cloud sign-in the API also names someone who has no account
here yet, by their Gamma Cloud username
(`POST /api/share-settings/{page}/invites`, [api.md](api.md) "Shares").
The twin of a pending membership: the lookup answers the subject, and the
invitation waits in `pending_share_users` (users.db: the share's token,
the subject, the cloud username, the role, the inviter, the time; one per
share and subject). The person's first cloud sign-in creates, claims or
links their account and turns the invitation into a `share_users` row
with its role and an Inbox item from the inviter (`shares.claim_pending`;
an invitation the account holds already keeps its own role). Inviting again,
by name or by the subject (no lookup), changes the role. Someone whose
cloud identity is linked here already is invited at once, as by username.
The rows go with their share (`db.delete_shares`: stopping it, the folder
or the workspace going), and a share takes at most 100 waiting
(`shares.MAX_PENDING_PER_SHARE`). A waiting invitation is also what the
`invited` policy admits a newcomer on (`shares.waiting`), so a server that
admits invited people only can open one page to one person. Never a guest
or an integration token: the lookup spends the caller's own grant. The
Share popover's invite box takes an e-mail address (below); the API keeps
the username: Approve on a request to join is an invitation by subject,
and the waiting ones list with their withdraw button.

**Invitations by e-mail** (`gamma/email_invites.py`). Someone is invited
by their address: to this server by an admin (Settings → Users,
`/api/admin/invitations`), to a shared workspace by its owners
([workspaces.md](workspaces.md) "Pending invitations"), to a page or
folder share by its managers (the Share popover's E-mail box,
[api.md](api.md) "Shares"). This server never sends mail. It keeps the
invitation in `email_invites` (users.db, migration step 43) and asks the
account server, on the inviter's own grant, to mail it
(`cloud_auth.send_invitation`; "E-mail invitations from Gamma servers"
above). It never learns whether the address has a Gamma Cloud account.

**Only the mailed link admits.** The person's own click on the link they
were mailed is the one way an invitation turns into access. A sign-in's
e-mail is never matched against the invitations, and a workspace's or a
share's invitation never looks the address up among the accounts here:
an answer that differed for a known address would tell an editor, and on
the share host anyone, which account owns it, and a confirmed address
says nothing about who received this mail
([research/email-invitations.md](../research/email-invitations.md)).

- **The row.** One per target and address: an `id`, a `link_id`, the
  address as typed (`email`) and lowercased (`email_norm`), the kind
  (`server`, `workspace`, `share`), the workspace id or the share's token,
  the role (`editor` / `viewer` for a workspace, `view` / `edit` for a
  share, '' for the server), the inviter's id, `server_url` (the address
  its last mail went out with, `callback_base`, under which the account
  server keeps its link), `created_at`, `mailed_at` and `expires_at` (14
  days on, `TTL_DAYS`).
- **Two ids.** The `link_id` (`secrets.token_urlsafe(24)`) is the
  invitation's secret: it goes to the account server as `invite_id`, the
  mailed link carries it back through the sign-in, and whoever holds it
  is admitted with the invitation's role. No entry, list, answer or log
  line carries it. The `id` is the handle the lists show and the people
  who manage the invitation withdraw, resend and change it by, and it
  admits nothing.
- **Where it can go out** (`email_invites.available`, no network; the
  `cloud.email_invites` flags of `GET /api/server-config`). `server`, an
  admin's invitation to this server, needs cloud sign-in on, the server
  connected (`needs_connect` false) and a client of its own: a server
  signing in through the desktop app's public client sits on one
  computer, where a mailed link could not reach it, and the account
  server refuses that client's tokens too. `members`, a workspace's or a
  share's, needs that and the `provision` or `invited` policy. Under
  `refuse` and `claim` only an admin brings someone new in, and the two
  member UIs hide the E-mail choice. Where it cannot go, the API answers
  400 with the reason, the first failing condition in words a person can
  act on.
- **Sending.** A workspace's or a share's invitation is mailed whoever
  the address belongs to: someone with an account here, a member, the
  inviter themselves. The answer is always `{pending: entry}`, so it
  tells the inviter nothing about the address. Only an admin's invitation
  to this server is refused for an address an account here is linked
  under ("… already has an account here: <name>."; `identities.email`,
  case-insensitive, not a guest), since that person signs in already. The
  account server gets the link id, this server's address
  (`callback_base`: the confirmed public URL, else the request's origin)
  and name, its kind (`server`, `workspace`, `page` or `folder`), what it
  is called (the workspace's name, the page's title, the folder's name,
  '' for the server) and the path here to land on (`/`, `/?ws=<id>`,
  `/?share=<token>`). Only then is the row written, under
  `BEGIN IMMEDIATE`, with the target checked again: a share stopped or a
  workspace no longer shared meanwhile, or a target filled by other
  requests, drops the link just mailed and is a 400. If another request
  mailed the same address meanwhile, the newest link stands and the other
  is dropped.
- **Again.** Inviting an address to the same target again keeps its `id`
  and `link_id`, changes the role and mails it again (the account server
  replaces its link, so the one mailed before stops working). Resend
  mails the same link id again, makes the sender its inviter and starts
  its 14 days over. Both record the address the new mail went out with.
  The account server replaces a link only under the same address, so
  when that changed (a server with no confirmed public URL, reached on
  another origin) the link at the earlier one is dropped
  (`_superseded`). A role change mails nothing. Withdrawing deletes the
  row and drops its link (below).
- **Limits.** 100 waiting per workspace or share (`MAX_PER_TARGET`), 200
  for the server (`MAX_SERVER`), counting the unexpired ones for other
  addresses. 20 sends and resends an hour per inviting account
  (`SENDS_PER_HOUR`, `email_invites.check_send_limit`), a
  workspace's, a share's and the server's together. Never a guest or an
  integration token.
- **The call** (`cloud_auth.send_invitation`) uses the inviter's access
  token (`_lookup_token`) and waits up to 60 seconds
  (`INVITATION_TIMEOUT`, cancels too), since the account server mails
  before it answers and a mail relay can be slow. The account server's
  answer becomes an `InvitationError`, which an app-wide handler answers
  with its status:

  | the account server, or the call | the inviter gets |
  |---|---|
  | sign-in off, the inviter's account not linked, no access token | 503, "Link your own Gamma Cloud account (Settings → Account & sync) to invite people through Gamma Cloud." and the like |
  | no answer in time / no connection | 503, "Gamma Cloud did not answer in time. Try again." / "Gamma Cloud could not be reached. Try again later." |
  | 400, 403, 409 | 400 with its `detail` |
  | 404 (an account server without the endpoint) | 503, "The account server does not take e-mail invitations yet." |
  | 429 | 429, "Too many invitations for now. Try again later." |
  | 401 | the cached access token dropped; 503 |
  | 503 | 503 with its `detail` |
  | anything else | 503, naming the status |

  A call that got no answer (a timeout, a refused connection) is marked
  `unanswered`, since the mail may have gone out all the same. `invite`
  and `resend` (`_mail`) then drop the link at that address unless a row
  here carries the link id there (or records no address). A first send
  stored nothing, and a row withdrawn while the call hung is gone, so the
  mail leads to the account server's "not valid any more" page rather
  than to a sign-in nothing admits. A row whose mail went out at another
  address would never drop this copy later, so it goes now. A re-invite
  or a resend at the row's own address drops nothing: the row keeps its
  role, `mailed_at` and expiry, and still admits through the same link
  id, whichever of the account server's rows for it survived.
- **Dropping links** (`email_invites.cancel_links`). A row that goes for
  any reason but its expiry has its mailed link dropped at the account
  server, so the mail leads to the "not valid any more" page and an
  invite code nobody used goes with it: withdrawn, claimed (a used link
  stops working), gone with its target (below), or never kept (the
  target gone or full while the mail went, a newer link for the same
  address, a first send with no answer, a copy at an address the row no
  longer records). `cancel_links([(link_id, invited_by, server_url)],
  by=, server_url=, wait=)` asks on one background thread, each link on
  the first Gamma Cloud grant this server holds among whoever acts
  (`by`), the row's inviter and the admin who last signed in with Gamma
  Cloud (`_grantee`). The account server checks only that the token is
  this server's client's, so a withdrawer with no Gamma Cloud link of
  their own, or a row whose inviter is gone, still has its link dropped.
  With no grant at all it logs a warning, and the row goes here all the
  same.

  Each link goes at its row's own `server_url`, the address its mail
  went out with, which the account server keeps it under. Without a
  confirmed public URL that is the inviter's request origin (a proxy's
  https address, say): a later request may come in on another, the
  cascades have none, and `cloud_auth.server_url()` gives the remembered
  loopback origin, which the account server refuses. A row that recorded
  no address (one written outside `invite`) goes at the caller's
  `server_url`, else `cloud_auth.server_url()`; with neither it skips
  the account server, whose link then expires on its own. With `wait`
  the calls run before `cancel_links` returns: `delete_account` passes
  its `release_now`, since `manage.py delete-user` exits right after and
  would end the thread first. Nothing while cloud sign-in is off.
  `cloud_auth.cancel_invitation` is the call itself (synchronous; a
  failure is a warning in the log).
- **Admission.** The account server's *Continue* opens
  `GET /api/auth/cloud/start?next=&invite=<link id>`; the desktop app's
  `app-start` takes `invite` too. `begin` keeps a link id of the right
  shape (16 to 64 of `[A-Za-z0-9_-]`, `email_invites.LINK_ID_RE`; any
  other is dropped) in the pending sign-in, and `exchange` hands it on as
  the internal claim `_invite`, beside `_link_user`. The publish
  exchange strips every `_` key from the claims it gets, so a token cannot
  bring one. `_resolve` asks `email_invites.admits(conn, link_id,
  policy)`: an unexpired row named by that link id, whose target is still
  there (a shared workspace, a share not stopped). A server invitation
  admits under every policy; a workspace's or a share's under `provision`
  and `invited` (`MEMBER_POLICIES`). Under `invited` the sign-in is
  admitted when an invitation by e-mail or `_invited` admits it; under
  `refuse` and `claim` a new account is made only when an invitation by
  e-mail admits it. A hosted plan's account cap and the read-only check
  still apply. A sign-in without the link, under the invited address or
  not, is admitted or refused as if no invitation by e-mail waited.
- **The claim** (`email_invites.claim(user_id, link_id, server_url)`,
  from `resolve_account` after the two claims by subject, on every cloud
  sign-in; the callback passes `callback_base(request)`, the address for
  a row that recorded none). The unexpired row the link id names becomes
  a membership of its workspace (still shared) or an entry of its share
  (not stopped), with its role. Someone who has an account here already
  accepts like anyone else: the mail's *Continue as @name* signs them in
  through the link, and a membership or an entry they have keeps its own
  role (`ON CONFLICT DO NOTHING`). A server invitation did its work when
  it admitted the sign-in. The row goes, and its link at the account
  server, at the row's address and on the claimer's grant first, so the
  mail's link opens the "not valid any more" page once used. A new
  membership or entry gets its `invited` or `shared` Inbox item from the
  inviter. Nothing for a guest; nothing without a link id, so it costs
  nothing on an ordinary sign-in.
- **Who sees them.** The addresses are personal data, so the entries go
  only to the people who manage them: a workspace's owners and the
  admins (the workspace's `members`, `GET /workspaces/{id}/invites`), a
  share's managers signed in with a session (the settings' `pending`;
  not a viewer, a guest or an integration token), and the admins for the
  server's (`GET /api/admin/invitations`). An entry is `{id, email, role,
  invited_by, created_at, mailed_at, expires_at}`, `invited_by` being the
  inviter's username ('' once that account is gone).
- **Expiry and cascades.** An hourly sweep (`email_invites.sweep`, the app
  lifespan) deletes the rows past their expiry; it drops no links, as the
  account server's own purge expires them on the same 14 days. Stopping a
  share (`db.delete_shares`: stop sharing, and the shares of a deleted
  folder), deleting a workspace (`workspaces._delete_rows`, also an
  account's personal ones when the account goes) and converting a shared
  workspace to personal delete theirs. Each reads the rows' `link_id`,
  `invited_by` and `server_url` before the delete
  (`db.delete_email_invites`) and drops their links once it committed,
  each at its own address; `manage.py delete-user` waits for those of
  the workspaces it deletes before it exits. An account deleted here
  leaves the invitations it sent to targets that remain, with an inviter
  that no longer exists; dropping their links later falls back to an
  admin's grant.

**Requests to join** (`gamma/join_requests.py`). Under the `invited`
policy a cloud account that nothing admits is refused (`NotInvited`), and
that refusal asks to join instead: the callback keeps a row in
`join_requests` (users.db: one per subject, with the username and e-mail
address it signed in with, the share link its `next` opened, if that share
exists, the status `pending` / `approved` / `declined`, who decided, when
it asked first and last) and sends the browser back to `next` with
`?cloud_join=`:

- `sent`: a new request. The share's maker and the workspace's owners,
  while they edit there, get a `join_request` Inbox item from
  `cloud:<subject>` with the username as its snippet
  ([comments.md](comments.md) "The inbox"); the admins a `join-requests`
  notice ([settings.md](settings.md) "Notices").
- `waiting`: one waits already. It takes this sign-in's share (a sign-in
  from the login page keeps the one it had) and time; a share it moves to
  is told as for a new one.
- `declined`: it asks nothing more until an admin removes the row.
- with 200 waiting already (`MAX_PENDING`) nothing is kept, and the plain
  refusal goes back as `cloud_error`.

The refused sign-in's refresh token is revoked as for any refusal, so the
person has no device here. A sign-in the desktop app started gets the
outcome as its `error` sentence (`join_requests.MESSAGES`).
`server-config`'s `cloud.join_requests` tells the login page, whose foot
then says that signing in asks to join, whom (the person who shared the
page, on a share link's gate; else the admin), and that they see the
username and e-mail address. Two places decide:

- **The share's managers** (its workspace's editors and owners, no guest)
  see the requests through its link in its settings (`requests`) and in
  the Share popover: Approve is an invitation by the subject
  (`POST …/invites {subject, role: "view"}`), which answers the request,
  admits the person at their next sign-in and opens the page for them;
  Decline (`DELETE …/requests/{subject}`) marks it declined.
- **An admin** sees every request in Settings → Users › Waiting to join
  (`GET /api/admin/join-requests`): Approve (`approved`: the next sign-in
  gets them an account and what is shared with every signed-in account —
  a page shared with invited people only stays its sharer's to open),
  Decline, and Remove for a decided one (a declined person may ask again,
  an approval not used yet goes). The list names the share's maker, never
  the page, which an admin may not read.

The row goes when the person's sign-in is admitted, however that came
about (`join_requests.joined`). An Inbox item settles once its request no
longer waits on that page's or folder's share. Not built: a request from
an account already here that a share refuses (the "Not shared with you"
page has no button), and a mail to the requester when they are let in;
the gate says to sign in again.

**The share host.** One Gamma in cloud mode holds every free account's
published pages (the plan's step 5). It runs cloud sign-in under the
`provision` policy with the `cloud_share_host` switch on: Settings → Users
→ Sign-in, *Accept published pages*, or `GAMMA_CLOUD_SHARE_HOST=1` on a
provisioned one; the switch counts only while cloud sign-in is on. The
account server hands its address to every Gamma server
(`GAMMA_CLOUD_SHARE_HOST_URL`, surfaced as `gamma_share_host` in discovery
and `share_host` in `/api/me`). The switch does three things:

- **The exchange.** `POST /api/auth/cloud/exchange` trades a person's
  Gamma Cloud access token for a write token on their workspace here
  (below).
- **No guest.** `/api/login-guest` answers 403 and `/api/server-config`
  says `guest: false`; the login page then hides its guest button.
- **No account directory.** `GET /api/accounts` answers admins in full and
  anyone else only with the account named exactly `?q=`. The pickers
  (`AccountPicker`) take an empty directory as a hidden one and look the
  typed name up with `?q=`.

**The exchange** (`gamma/publish.py` `exchange`, `routers/publish.py`)
takes a Gamma Cloud access token as `Authorization: Bearer`: the token a
publishing server got for the person through `access_token_for`. It checks
the token at the account server's `/userinfo` (the endpoint from the cached
discovery document; nothing about the token or its answer is cached) and
refuses an unconfirmed e-mail. The account is resolved by
`resolve_account` under the server's policy exactly as a first sign-in
would: provisioned with its personal workspace under `provision`, pending
invitations claimed. No session is minted and no refresh token is stored.
The answer is `{token, workspace_id, username, url}`: a write-scope
integration token for 365 days on the account's default personal
workspace, and this server's address. The token is named "Published pages
from <server>" after the caller's `{server}`, one live per account and
name (the previous one is revoked). Limits: 20 per IP and 10 per cloud
account in 10 minutes. While the switch is off the exchange is a 403,
before the account server is asked. The publishing side is
[mirror.md](mirror.md) "Publishing".

Two more settings shape what a share host serves, both environment only
([mirror.md](mirror.md) "Publishing" has the mechanics).

**Its two addresses.** People reach the share host at
`GAMMA_CLOUD_APP_URL` (`app.gammapdf.com`), which is also its
`GAMMA_PUBLIC_URL` and so its sign-in callback. Gamma servers publish to
`GAMMA_CLOUD_SHARE_HOST_URL` (`share.gammapdf.com`), the name it had
first: a server that has published keeps that address in its mirror and
refuses to publish to another (`publish._check_mirror`), so the
publishing address does not move. Both names reach the same container, and
its OIDC client lists both callbacks (`manage.py client-redirect` adds
one).

**Plans on the share host.** The share host is also where a Lite or Plus
library lives: the person signs in there and is an ordinary account, not
an admin. Only an account on a plan is signed in ("The entrance", "Who
the shared server takes"). What the plan adds is storage. The account
server sends it as the `limits` claim, and
`server_settings.user_limits` uses it as the account's default quota in
place of the server's default (`cloud_auth.plan_limits`). An admin's override for the account still wins.
Three rules keep it honest:

- only a share host reads the claim. On any other server a cloud plan
  changes no limit;
- the claim counts only while the identity holds a live grant (a refresh
  token, not revoked). The hourly grant check reads the account's claims
  again from `/userinfo` on a share host (`cloud_auth.refresh_claims`), so
  a plan that changed is followed within the hour or at the next sign-in;
  this is why the Plan page's Open goes through the cloud sign-in. A plan
  that ended has its refresh refused instead, which ends the sessions and
  the allowance together. A grant signed out on the account server loses
  the allowance with it;
- an identity made by a publish exchange alone holds no grant, so it has
  the server's defaults until the person signs in on the share host.

A free account, and a plan that ended, have the server's defaults for what
they publish: nothing is deleted, and uploads are refused while the
account holds more than its quota ([user_db.md](user_db.md)). Neither can
sign in, so a library left by a plan that ended is closed until a new plan
opens it. A Pro account's claim carries Plus's
storage (`config.SHARED_FALLBACK`), for the library it may still have
there. Not built: the share host reporting each account's usage to the
account server, so the Plan page shows the allowance but not what is used;
and deleting a closed library, or its files beyond the free allowance,
after a plan ended.

**The plan's cap.** How many pages each plan may publish is
`config.PLAN_PAGE_LIMITS` in `gamma/config.py`:

| plan | published pages |
|---|---|
| `free` | 5 (`GAMMA_FREE_PAGE_LIMIT` overrides it; 0 lifts the cap) |
| `lite`, `plus`, `pro`, anything else | unlimited |

The plan is the `plan` claim the share host stored for the identity at its
last exchange or sign-in. Every page there counts, so a published page and
each page inside it (which its publication carries) are one each: the
Share popover says so before Publish and in the refusal (`going`), and a
page made later inside a published page that finds the plan full waits on
the publishing side without a round error until a page is unpublished or
the plan grows ([mirror.md](mirror.md) "Publishing").

**Page hosts.** `GAMMA_PAGE_HOST` is the hostname pattern of the
per-account page hosts, with one `{username}` placeholder:
`{username}-pages.gammapdf.com` gives every published page the address
`https://<username>-pages.gammapdf.com/<slug>-<page id>`. Empty (the
default) means token links only. The server refuses to start on a pattern
without exactly one `{username}`, or on one that is otherwise not a
hostname. Cloud usernames are single DNS labels (`[a-z0-9-]`, 3 to 32
characters), and the `-pages` suffix keeps every page host apart from a
service hostname, so `accounts.RESERVED_USERNAMES` need not change; name no
service with the suffix.

Deploying page hosts takes a wildcard DNS record, `*.gammapdf.com`
pointing at the share host (named records such as `account` keep
precedence over the wildcard), and a wildcard site in front of the
container. `cloud/deploy/Caddyfile` sends `app.gammapdf.com`,
`share.gammapdf.com` and every `<name>-pages.gammapdf.com` to the `share`
service of `cloud/deploy/compose.yml` (its settings in
`share.env.example`). Behind Cloudflare in "Full" mode Caddy's internal
certificate covers the wildcard, so no DNS challenge is needed. The proxy
passes the `Host` header through (Caddy does by default); the app reads
the username out of it. It also passes Cloudflare's `CF-Connecting-IP` as
`X-Forwarded-For`, which the share host believes from the project's
pinned network only, so its rate limits count each visitor rather than
each Cloudflare edge. Setup steps: [cloud/deploy/README.md](../../cloud/deploy/README.md)
"The free share host".

**A deleted account on the share host** (`gamma/cloud_deletions.py`).
Deleting a Gamma Cloud account deletes its library on the share host: its
account there, the workspaces `workspaces.delete_account` removes with it
(its personal ones and the shared ones only it owned, their files and
snapshots, and the shares that published its pages, so its links and its
page host stop answering), its sessions and integration tokens. A share
it made in a shared workspace that stays is that page's one link, which
the workspace's owners manage, so it stays with the workspace, as the
policy pages say. The
account server keeps the record: each `account.delete` audit entry is a
deletion, and `GET /api/share-host/deletions?after=<entry id>`
(`routers/share_host.py`, `accounts.deletions`) lists those after a cursor,
oldest first, 500 at a time, as `{deletions: [{id, account_id,
deleted_at}], next}`, leaving out an account restored since (a later
delete is a new entry) and keeping a purged one, so a share host that was
down misses nothing. Only a `share-host` client may ask, with its client
id and secret as Basic auth (`oidc.basic_client`, which the reports use
too): a wrong pair is a 401 counted per IP (30 an hour), another client's
a 403; the client's own limit is 120 an hour.

The share host asks at startup and then every hour (`cloud_deletions.tick`
in the app lifespan), when it has cloud sign-in, the share-host switch and
a client secret. Each deletion whose subject has an identity here (one
that signed in, or one a publish exchange made) is deleted by the
`account-delete` job an admin's delete runs
(`workspaces.start_account_delete`, [tasks.md](tasks.md)), owned by the
server itself (`jobs.WORKSPACE`, so no one's task list shows it), a final
copy of each workspace first in `backups/deleted/` for 90 days
([user_db.md](user_db.md) "Data directory layout"). Two run at a time
(`AT_ONCE`); one that ends done asks again at once, so a backlog does not
wait an hour per pair. The cursor (`cloud_deletions_after` in the
`settings` KV) moves past every deletion a tick reads (at most 20 pages);
each whose subject has an account here goes on the list of those due
(`cloud_deletions_pending`, `{subject: entry id}`) and stays there while
that account does, so a delete that failed or waits its turn is tried
again at the next tick, and one that is kept never holds back the
deletions after it. Before it starts or keeps one, the tick asks again
from that entry (`_stands`): a deletion the account server no longer
lists, its account restored, comes off the list and the account here
stays. The job checks, as it starts and at its point of no return, that the
account is still linked to that subject and is not the server's last
admin; such an account is kept, with a warning at every tick, and
unlinking it (`manage.py unlink-identity`) keeps it for good. A share host
whose account server predates the endpoint logs a warning every hour, so
the account server is updated first. The first tick on a share host reads
every deletion the audit log holds, so the libraries of accounts deleted
before this existed go too. Tests: `backend/tests/test_cloud_deletions.py`.

The rest of the plan's cloud mode is configuration, not code: registration
is off on every Gamma (accounts come from the admin or the cloud), the
default quota is the storage setting, and per-IP limits belong to the
edge.

**Not built yet** (step 6 of the plan): the desktop shell's first-run
sign-in (signing in from a server's own login page or Settings works, "The
desktop app's sign-in" above) and reading `/api/me` for the person's
servers in the launcher. The
grant check refreshes every identity every hour, which is fine for a
sidecar or a container but will need spreading out on a share host with
many accounts (the exchange stores no refresh token, so an account that only
publishes adds nothing to it).

### Hosted containers

`backend/gamma/hosted.py`, with its consumers in `server_settings.py`,
`cloud_auth.py`, `app.py` (`read_only_gate`), `notices.py` and the Server
pane's Plan section (`frontend/src/settings/SettingsServer.jsx`
`HostedPlan`). Tests: `backend/tests/test_hosted.py`, against the fake
account server above with `/api/hosted/sync` added. The design is
[research/cloud-plans.md](../research/cloud-plans.md) "What a container
enforces, and where it learns it from".

A paid hosted container runs with `GAMMA_HOSTED=1` next to the cloud
variables above. `GAMMA_CLOUD_CLIENT_ID` and `GAMMA_CLOUD_CLIENT_SECRET`
must name the container's own confidential client: the sync
authenticates with them, and without them it logs a warning and does
nothing. Two first-run behaviours of the image are off there:

- **No seeded admin.** With `GAMMA_HOSTED` and `GAMMA_CLOUD_ADMIN_SUBJECT`
  set, `seed.ensure_admin_seed` creates no `admin` account. The owner
  becomes admin at their first cloud sign-in as the admin subject; a
  seeded login would belong to nobody and take one of the plan's accounts.
- **No guests.** `GAMMA_HOSTED` turns guest logins off by itself
  (`server_options.guest_max`, [guests.md](guests.md)), since a guest would not
  count against the plan's accounts. The account server also starts every
  container with `GAMMA_GUEST_MAX=0`, which covers an image older than
  that rule. Settings → Users shows no Guests section there.

**The sync.** At startup and then every hour (the app's `every()` loop,
`hosted.tick`) the container posts its report to
`<issuer>/api/hosted/sync` with HTTP Basic auth `client_id:client_secret`,
through `cloud_auth._http` and its user agent:

```json
{"version": "v1.4.0 (abc123def456)", "schema": 31, "accounts": 4,
 "active_accounts": 2, "uploads_bytes": 734003200, "data_bytes": 912680550,
 "public_url": "https://alice-user.gammapdf.com",
 "last_write_at": "2026-10-05T08:41:17Z", "errors": 0, "uptime_s": 259200}
```

`accounts` counts non-guest accounts, `uploads_bytes` sums the uploads of
every workspace (`storage.usage`), `data_bytes` is the size of the whole
data directory and `public_url` the confirmed public URL ("" without one).
The last four say whether the server is used and failing, in counts and
times only:

- `active_accounts` counts the non-guest accounts that, in the last 7
  days, signed in (a session made then), had a preference saved (the app
  saves the open tabs and the recently viewed pages as a person opens
  pages) or were the newest writer of a page (`page_changes`). The sync
  reads these from users.db and each workspace's pages.db; nothing is
  written to learn them. Someone who only reads in a tab left open is not
  counted.
- `last_write_at` is when the server last answered a POST, PUT, PATCH or
  DELETE under `/api/` below 400 (a sign-in counts too, a read sent as a
  POST does not: `hosted.POST_READS`), null when there was none. It is
  kept in memory and saved in the `settings` KV under `hosted_last_write`
  at each sync, so a restart loses at most the writes since the last sync.
- `errors` counts the answers with a 5xx status (an uncaught exception, or
  a 502 or 503 the server chose) since the last successful sync. A
  successful sync takes off the ones it reported; a failed one leaves
  them. It is kept in memory only and starts at 0 after a restart.
- `uptime_s` is the seconds since this process started.

`app.read_only_gate` notes each answer (`hosted.answered`: a comparison and
an assignment, no database write). Off a hosted server it passes every
request on and notes nothing.

The answer is the plan's limits:

```json
{"plan": "pro", "status": "active", "read_only": false,
 "policy": "invited", "max_accounts": 10,
 "quota_mb": 102400,
 "offsite": {"interval_s": 3600, "keep": 30},
 "grace_until": null, "message": ""}
```

`status` is `active`, `grace`, `read_only` or `stopped`; `policy` one of
the policies above ("" leaves the environment's); `max_accounts`,
`quota_mb` 0 for no limit. Each field is checked; an
answer that is not a plan's limits counts as a failed call. The answer is
kept with the time in the users.db `settings` KV under `hosted_limits`
(with `status_since`, when the status took its value), so it survives a
restart. A failed call (no network, a 5xx, the client refused) changes
nothing: the last answer stands and the server log gets a warning. The
pane names the failure, which is kept in memory only. A container that
never synced runs on its own settings. Settings → Server → Plan → Sync now
(`POST /api/admin/hosted/sync`) and `manage.py hosted-sync` run one sync on
demand. The answer is read on every write (the gate below) and by every
`cloud_auth.settings()`. So the server keeps it in memory, loaded from the
KV at startup and replaced by its own syncs. A `manage.py hosted-sync` run
beside a running server reaches it at the server's next sync.

**Where each field lands:**

| field | effect |
|---|---|
| `quota_mb` | the server-wide default quota (`server_settings._plan_caps`). With no saved default the plan's value is the default; a saved default, a per-account override or a shared workspace's quota counts only where it is lower. Saving a higher value (or an unlimited quota) is refused with 400: a hosted admin may tighten, never loosen. `GET /api/admin/settings` reports the default's source as `saved`, `default` or `plan`, and `plan_caps` |
| `policy` | replaces `GAMMA_CLOUD_POLICY` (`cloud_auth.settings`, `policy_source: "plan"`), so a plan change switches it with the next sync |
| `max_accounts` | once that many non-guest accounts exist, a cloud sign-in that would provision one is refused with "This server has reached its plan's N accounts.", and so is `POST /api/admin/users`. The admin subject is exempt |
| `read_only` | the gate below; a `read_only` or `stopped` status sets it whatever the flag says |
| `plan`, `status`, `grace_until`, `message` | the Plan rows, `GET /api/server-config` and the `hosted` notice |
| `offsite` | the off-site copies' interval and copies kept (`offsite._held_to_plan`): the plan's value where `GAMMA_OFFSITE_INTERVAL` / `GAMMA_OFFSITE_KEEP` are unset. Over a value the environment sets, and over the saved settings, it wins only where it is stricter (a shorter interval, more copies) |

**The `invited` policy.** A new account is provisioned only for a subject
something here admits: an invitation to a shared workspace (a
`pending_memberships` row, [workspaces.md](workspaces.md) "Pending
invitations") or to a share (a `pending_share_users` row) waiting for it,
an invitation by e-mail to this server, a shared workspace or a share
whose mailed link the sign-in came through (an `email_invites` row,
"Invitations by e-mail" above), or its request to join an admin approved;
the sign-in then claims what waits as every sign-in does. Anyone else is
refused with "This server admits invited people only. Ask its admin for an
invitation.", and the refused sign-in asks to join ("Requests to join"
above). An existing unlinked account is not claimed, as under `refuse`. It
is a policy like the others: the environment, the Sign-in pane and the
admin API take it on any server.

**Read-only.** While the cached answer says `read_only`, every POST, PUT,
PATCH and DELETE under `/api/` but the reads sent as a POST (below) is
answered 423 with `{detail, read_only: true}`, `detail` being the account
server's `message` or "This server is read-only: its plan has lapsed. You
can still sign in, read and export your data." (`app.read_only_gate`,
inside the session middleware so the refusal is logged). The rule is
`hosted.read_only()` plus two documented tuples: `hosted.POST_READS`, the
reads sent as a POST, and `hosted.READ_ONLY_ALLOWED`, the writes that
still go through:

- `/api/login`, `/api/logout` and everything under `/api/auth/cloud/`:
  signing in and out;
- `/api/jobs/export` and `/api/jobs/workspace-export`: the export jobs
  (the downloads themselves are GETs, like the page and folder exports,
  the workspace backups and the server snapshots);
- `/api/notices/…/seen`, so a seen notice stays seen;
- everything under `/api/inbox/`: marking Inbox items read or archived
  is the account's own bookkeeping ([comments.md](comments.md) "The
  inbox"); a comment is content and is refused like any write;
- `/api/admin/hosted/sync`, the admin's Sync now, which is how a paid-up
  server comes back without waiting for the hour.

Reads are untouched, and so are the reads sent as a POST because their ids
do not fit a URL, `hosted.POST_READS`: `/api/pages/by-docs` (the file
chips' page lookup), `/api/pages/summaries` (the tabs' and recents' pages
the listing leaves out), `POST /api/block-search` and `/api/document-search`
(the Ctrl+F panel's searches, with the folder, label and page ids its
filters keep) and `POST /api/bibliography` (the citation copies of a
selection of pages, [citations.md](citations.md#the-bibliography-answer)). The gate
treats them as reads, so they also move no `last_write_at`.

Collaboration needs nothing of its own: an op batch is
`POST /api/pages/{id}/ops`, which the editor answers with its "Save
rejected" message and a reload, and the page socket carries only carets.
The guest login is refused like any write, and the login page hides its
button. A cloud sign-in still opens an existing account but provisions no
new one (the admin subject excepted). Background rounds (backup tasks,
mirror syncs) are not gated.

**What people see.** `GET /api/server-config` adds `read_only` and
`hosted: {plan, status}` (null off a hosted server or before the first
sync); the login page shows a read-only banner. The `hosted` notice
([settings.md](settings.md) "Notices") warns admins during `grace`, naming
`grace_until`, and is an error for everyone while read-only.

Settings → Server → Plan reads the `hosted` block of `GET
/api/admin/settings` (`hosted.pane()`: the cached answer, the account
count, the last failure, the issuer). It shows the plan with its status
and when it last synced, and the accounts, quota and sign-in
policy the plan allows. Its buttons are a Manage plan link to the account
server's `/plan` and Sync now. The storage rows under it name the plan's
cap when it decides, and the Sign-in pane's policy row says the plan sets
it.
