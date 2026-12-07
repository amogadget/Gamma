"""SQLite helpers: schemas, connections, workspace paths, prefs, timestamps.

Three kinds of database (docs/dev/user_db.md):

- ``users.db`` — global: accounts, sessions, workspaces + memberships, page
  shares, account-wide prefs, server settings. Every column that names an
  account holds its ``users.id`` (``new_account_id``), never its username,
  so a rename is one UPDATE; ``account_id`` / ``account_name`` translate.
  Its ``PRAGMA user_version`` is
  the data directory's schema version (``SCHEMA_VERSION``); a data
  directory behind it is upgraded by ``gamma/migrations.py`` before the
  server serves anything, one ahead of it is refused.
- ``vaults.db``: global, and only on the desktop app's own server: what
  this computer knows of its synced vaults and of the PDFs read where they
  are. It stays out of a workspace's files, so no workspace backup carries
  a path. Its statements are ``CREATE ... IF NOT EXISTS``, never migrated.
- per workspace, under ``workspaces/<id>/``: ``pages.db`` (the block tree,
  the op and change logs, the AI chats, the comments, the notes index,
  each account's prefs that name its pages) and ``data.db``
  (only what can be deleted and rebuilt: the PDF index and manifests,
  cover snapshots). Their statements are ``CREATE ... IF NOT EXISTS``
  applied when a connection opens. pages.db carries its own version (its
  ``PRAGMA user_version``, ``workspace_version``): the workspace's pending
  migration steps run when a connection first opens it, before those
  statements (``_open_ws_db``), and a restored backup is brought to the
  current shape when it is imported (gamma/ws_backup.py).

``USERS_SCHEMA`` is always the CURRENT shape. Older shapes are not patched
here on connect — that is what the numbered migration steps are for.
"""

import atexit
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import weakref
from collections import OrderedDict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .config import USERS_DB, VAULTS_DB, WORKSPACES_DIR
from .textnorm import normalize_text

# The data-directory schema version this code expects (users.db
# ``PRAGMA user_version``). Bump it together with a new step in
# gamma/migrations.py — never without one, never without bumping.
SCHEMA_VERSION = 74
# A workspace's pages.db keeps a version of its own (its ``PRAGMA
# user_version``): the newest step whose per-workspace part has run on it
# (gamma/migrations.py WORKSPACE_STEPS). One stamped 0 is at this version:
# every workspace that existed when the stamps came had had every step up
# to it from the runner that walked them all at startup. Never changes.
WS_VERSION_BASE = 33


# How long a connection waits for another connection's write lock before
# "database is locked" (sqlite3's own default is 5 s). Pass it to every
# sqlite3.connect of users.db and of a workspace's databases.
BUSY_TIMEOUT_S = 10


class SchemaOutdated(RuntimeError):
    """users.db is behind SCHEMA_VERSION: run the migrations first (the app
    does at startup; ``python manage.py migrate`` by hand)."""


def page_now() -> str:
    # UTC ISO string with Z suffix so clients parse it correctly.
    return format_stamp(datetime.now(timezone.utc))


def format_stamp(t: datetime) -> str:
    """A UTC datetime in the ``page_now`` shape."""
    return t.strftime("%Y-%m-%dT%H:%M:%S.%f") + "Z"


def parse_stamp(stamp) -> datetime | None:
    """A stored time (the ``page_now`` shape, or any ISO time) as a
    datetime; None when it cannot be read — what that means (expired, due,
    now) is the caller's call."""
    try:
        return datetime.fromisoformat(str(stamp).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None


# Identifiers that become a single path segment. Both exclude '/' and '\', so
# a validated value can never introduce a path separator; '.'/'..' are
# rejected outright so they can't climb out of the data directory either.
# These guard every filesystem path built from a workspace id or doc id — the
# last line of defense against traversal even after upstream auth checks.
_WS_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_DOC_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,128}\Z")


def safe_ws_id(ws: str) -> str:
    """A workspace id names the directory workspaces/<id>/."""
    if not isinstance(ws, str) or not _WS_ID_RE.match(ws):
        raise ValueError(f"unsafe workspace id: {ws!r}")
    return ws


def safe_doc_id(doc_id: str) -> str:
    if not isinstance(doc_id, str) or doc_id in (".", "..") or not _DOC_ID_RE.match(doc_id):
        raise ValueError(f"unsafe doc id: {doc_id!r}")
    return doc_id


USERS_SCHEMA = [
    # One row per AI call an account made, from the provider's own token
    # report (gamma/ai_usage.py); Settings -> AI sums them. ``billing``: how
    # it was paid for ('' = before step 71 kept it), ``cost``: USD for a call
    # paid per token, NULL when unknown or nothing is spent per token.
    """CREATE TABLE IF NOT EXISTS ai_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        at TEXT NOT NULL,
        kind TEXT NOT NULL,
        provider_id TEXT NOT NULL DEFAULT '',
        provider_name TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        input INTEGER NOT NULL DEFAULT 0,
        output INTEGER NOT NULL DEFAULT 0,
        cache_read INTEGER NOT NULL DEFAULT 0,
        cache_write INTEGER NOT NULL DEFAULT 0,
        billing TEXT NOT NULL DEFAULT '',
        cost REAL
    )""",
    "CREATE INDEX IF NOT EXISTS ai_usage_user_at ON ai_usage (user_id, at)",
    """CREATE TABLE IF NOT EXISTS mcp_oauth (
        kind TEXT NOT NULL,
        key_hash TEXT NOT NULL,
        value TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        PRIMARY KEY (kind, key_hash)
    )""",
    """CREATE TABLE IF NOT EXISTS integration_tokens (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        scope TEXT NOT NULL DEFAULT 'read',
        workspaces TEXT NOT NULL DEFAULT '',
        edits TEXT NOT NULL DEFAULT '',
        asks INTEGER NOT NULL DEFAULT 1,
        comments TEXT NOT NULL DEFAULT '',
        deletes INTEGER NOT NULL DEFAULT 0
    )""",
    # mirrors = local workspaces that are offline copies of a workspace on
    # another Gamma server (gamma/sync_engine.py): where it lives, the
    # write-scope token that signs the sync in (Fernet-encrypted with the
    # data directory's key, publisher_sessions.cipher), the change-feed
    # cursors, and the last run's status as JSON.
    """CREATE TABLE IF NOT EXISTS mirrors (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
        remote_url TEXT NOT NULL,
        remote_ws TEXT NOT NULL,
        remote_name TEXT NOT NULL DEFAULT '',
        token TEXT NOT NULL,
        owner TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'two-way',
        remote_cursor TEXT NOT NULL DEFAULT '',
        local_cursor TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        poll_s INTEGER NOT NULL DEFAULT 30,
        on_change INTEGER NOT NULL DEFAULT 1,
        page_filter TEXT
    )""",
    # zotero_links = personal workspaces kept in step with one Zotero library
    # (gamma/zotero_sync.py): whose link it is (owner, an account id; the API
    # key is that account's Zotero connection, gamma/zotero_account.py), the
    # library ("users/<id>" | "groups/<id>") and its name, the direction
    # (mode: two-way | pull | off = detached), which PDFs come (download:
    # all | open, when the page is opened), whether PDFs Zotero lacks go up
    # (upload), whether Zotero's automatic tags become labels (auto_tags),
    # whether PDF pages without a record go as documents (send_unrecorded),
    # the cadence (poll_s: 5 = Live, 0 = only by hand; on_change), and the
    # last round's status as JSON. What the link holds of each object is in
    # the workspace's pages.db (zotero_objects, zotero_queue, zotero_state).
    """CREATE TABLE IF NOT EXISTS zotero_links (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
        owner TEXT NOT NULL,
        library TEXT NOT NULL,
        library_name TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'two-way',
        download TEXT NOT NULL DEFAULT 'all',
        upload INTEGER NOT NULL DEFAULT 1,
        auto_tags INTEGER NOT NULL DEFAULT 0,
        send_unrecorded INTEGER NOT NULL DEFAULT 0,
        poll_s INTEGER NOT NULL DEFAULT 5,
        on_change INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )""",
    # an owner links a library once (gamma/zotero_sync.py create_link checks it; this is the backstop)
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_zotero_links_owner_library ON zotero_links(owner, library)",
    # folder_links = what the desktop app's own server keeps in step with
    # this computer's disk (gamma/folder_links.py). A folder link (kind
    # 'folder') keeps a folder (a folder block id, or 'root' for the whole
    # library) as the directory at `path`: whether notes files are written,
    # whether PDFs changed there are sent back (`push`), the change-log seq
    # the last round saw, and that round's status as JSON. A file link
    # (kind 'file') makes the PDF at `path` the page `page_id`'s file each
    # time it changes, `push` always 1; `state` holds what its rounds know of
    # the file ({doc, size, mtime, ...}; a folder link's live in its
    # directory's state file). `push` is 0 off, 1 PDFs, 2 everything;
    # `pull` is whether Gamma's changes reach the disk, 0 on a file link,
    # which Gamma never writes. `library` is a work folder's switch: whether
    # the pages of the files it tracks are made library documents too
    # (docs/dev/work_folders.md). A link whose folder or page is on another
    # Gamma server names it (remote_url; workspace_id is then its workspace
    # there) with a token of it, Fernet-encrypted, and that token's id for
    # whoever revokes it there.
    """CREATE TABLE IF NOT EXISTS folder_links (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        folder_id TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE COLLATE NOCASE,
        notes INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        cursor TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '{}',
        remote_url TEXT NOT NULL DEFAULT '',
        token TEXT NOT NULL DEFAULT '',
        token_id TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'folder',
        page_id TEXT NOT NULL DEFAULT '',
        push INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT '{}',
        pull INTEGER NOT NULL DEFAULT 1,
        library INTEGER NOT NULL DEFAULT 0
    )""",
    """CREATE TABLE IF NOT EXISTS publisher_sessions (
        user_id TEXT NOT NULL,
        host TEXT NOT NULL,
        encrypted TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, host)
    )""",
    # id: the account's stable key (new_account_id), what every column that
    # names an account holds — NOT NULL, which a TEXT primary key in SQLite
    # is not by itself: a row inserted without one would be an account
    # nothing can name; username: the name people see and sign in with,
    # which a rename alone changes. default_workspace: the personal
    # workspace created with the account — where a request lands when it
    # names no workspace (the browser extension, older clients), and the one
    # that cannot be left or deleted.
    """CREATE TABLE IF NOT EXISTS users (
        id TEXT NOT NULL PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        is_guest INTEGER NOT NULL DEFAULT 0,
        is_admin INTEGER NOT NULL DEFAULT 0,
        max_upload_mb INTEGER,
        quota_mb INTEGER,
        default_workspace TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
    )""",
    # A cloud identity linked to an account (gamma/cloud_auth.py): the
    # account server's stable subject, the last verified claims (handle,
    # plan, email), the refresh token (Fernet-encrypted with the data
    # directory's key; empty when the sign-in handed none out) and
    # revoked_at, when the account server last refused that grant (cleared
    # by the next sign-in). One per account and provider.
    """CREATE TABLE IF NOT EXISTS identities (
        provider TEXT NOT NULL,
        subject TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id),
        email TEXT NOT NULL DEFAULT '',
        claims TEXT NOT NULL DEFAULT '{}',
        refresh_token TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        last_login_at TEXT NOT NULL,
        revoked_at TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (provider, subject)
    )""",
    """CREATE UNIQUE INDEX IF NOT EXISTS identities_account ON identities(provider, user_id)""",
    # via: how the session was minted — '' a password (or the guest), 'cloud'
    # a Gamma Cloud sign-in; the grant check ends only the 'cloud' ones.
    """CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL,
        via TEXT NOT NULL DEFAULT ''
    )""",
    # A workspace is a library: its own pages.db / data.db / uploads under
    # workspaces/<id>/. `id` is a random token (never a name, so renaming a
    # workspace or an account moves no files). kind (gamma/workspaces.py):
    # "personal" = one account's own library (its single member; counts
    # against that account's quota; one of them is users.default_workspace);
    # "shared" = admin-created, members with roles — owner (manage members,
    # rename, delete), editor (read + write), viewer (read). access:
    # "private" = members only; "public" = every signed-in account on the
    # server is in at public_role, explicit members keep their own role.
    # quota_mb: a shared workspace's own storage cap (NULL = unlimited).
    """CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'personal',
        access TEXT NOT NULL DEFAULT 'private',
        public_role TEXT NOT NULL DEFAULT 'viewer',
        quota_mb INTEGER
    )""",
    """CREATE TABLE IF NOT EXISTS workspace_members (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        role TEXT NOT NULL,
        added_by TEXT NOT NULL DEFAULT '',
        added_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, user_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_wm_user ON workspace_members(user_id)",
    # An invitation to a shared workspace for someone who has no account on
    # this server yet, named by their Gamma Cloud account (gamma/workspaces.py
    # invite_cloud): subject = the account server's stable id, username = the
    # cloud username as typed (lowercase). Their first cloud sign-in turns it
    # into a workspace_members row (claim_pending_memberships).
    """CREATE TABLE IF NOT EXISTS pending_memberships (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        subject TEXT NOT NULL,
        username TEXT NOT NULL,
        role TEXT NOT NULL,
        invited_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, subject)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_pending_subject ON pending_memberships(subject)",
    # Share links, one per (workspace, page) or per (workspace, folder): a row
    # names a page (page_id, the shared page's root block) OR a folder
    # (folder, a folder block's id — the pages filed there or below it,
    # read live); the other column is ''. audience: who may open the link —
    # "anyone" (no login), "users" (any signed-in non-guest account), "list"
    # (only the people share_users invites). role: "view" or "edit" (edit
    # never applies to anonymous viewers — see gamma/auth.py share_access).
    """CREATE TABLE IF NOT EXISTS shares (
        token TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        page_id TEXT NOT NULL DEFAULT '',
        folder TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT '',
        audience TEXT NOT NULL DEFAULT 'anyone',
        role TEXT NOT NULL DEFAULT 'view',
        created_at TEXT NOT NULL
    )""",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_shares_page ON shares(workspace_id, page_id) WHERE page_id != ''",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_shares_folder ON shares(workspace_id, folder) WHERE folder != ''",
    # The people a share link invites, each with their own role ("view" or
    # "edit") whatever the link's general access says, and when they were
    # invited (`added_at`, '' on the rows from before step 40). The rows go
    # with their share and with their account.
    """CREATE TABLE IF NOT EXISTS share_users (
        token TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        added_at TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (token, user_id)
    )""",
    # A share's invitation for someone who has no account here yet, named by
    # their Gamma Cloud account (gamma/shares.py invite_cloud): the share's
    # twin of pending_memberships. subject = the account server's stable id,
    # username = the cloud username (lowercase), role "view" or "edit",
    # invited_by an account id. Their first cloud sign-in turns it into a
    # share_users row (shares.claim_pending); the rows go with their share.
    """CREATE TABLE IF NOT EXISTS pending_share_users (
        token TEXT NOT NULL,
        subject TEXT NOT NULL,
        username TEXT NOT NULL,
        role TEXT NOT NULL,
        invited_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        PRIMARY KEY (token, subject)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_pending_share_subject ON pending_share_users(subject)",
    # A Gamma Cloud account asking to join this server (gamma/join_requests.py):
    # its sign-in was refused under the `invited` policy. One row per subject:
    # the cloud username and e-mail it signed in with, the share link it came
    # from ('' from the login page), status "pending" / "approved" /
    # "declined", who decided (an account id), and when it asked first and
    # last (or was decided).
    """CREATE TABLE IF NOT EXISTS join_requests (
        subject TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        share_token TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        decided_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )""",
    # An invitation by e-mail address (gamma/email_invites.py): to this
    # server (kind "server", from Settings → Users, for someone who has no
    # account here), to a shared workspace ("workspace", workspace_id) or to
    # a share ("share", share_token). id = the handle the lists and the people
    # who manage the invitation name it by; link_id = a secret apart from
    # it, which the account server is told as its invite_id and the mailed
    # link carries back through the sign-in, never listed (whoever holds it
    # is admitted with the invitation's role); email as typed, email_norm
    # lowercased; role "editor" / "viewer" for a workspace, "view" / "edit"
    # for a share, '' for the server; invited_by an account id; server_url
    # this server's address the last mail went out with, under which the
    # account server keeps its link (the one to drop it at). The account
    # server mails it (cloud_auth.send_invitation); the person's cloud
    # sign-in through that link, and nothing else, admits them and turns it
    # into a membership or a share entry. One per target and address; gone
    # after expires_at (the sweep), and with its workspace or share.
    """CREATE TABLE IF NOT EXISTS email_invites (
        id TEXT PRIMARY KEY,
        link_id TEXT NOT NULL,
        email TEXT NOT NULL,
        email_norm TEXT NOT NULL,
        kind TEXT NOT NULL,
        workspace_id TEXT NOT NULL DEFAULT '',
        share_token TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT '',
        invited_by TEXT NOT NULL DEFAULT '',
        server_url TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        mailed_at TEXT NOT NULL DEFAULT '',
        expires_at TEXT NOT NULL
    )""",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_email_invites_target "
    "ON email_invites(kind, workspace_id, share_token, email_norm)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_email_invites_link ON email_invites(link_id)",
    # A report of a comment, a page or an AI reply that someone made from its
    # menu (gamma/reports.py): kind comment / page / ai, the reason, the
    # reporter's words, the text reported and who wrote it (a comment's
    # author, a share's maker, the AI model), the page's title, where it is
    # (workspace, page, comment), a public link when it has one, and the
    # reporter (an account id and its name; '' for a link visitor). Kept for
    # this server's admins (state open / resolved); on a server with Gamma
    # Cloud sign-in, also forwarded to the account server: sent_at once it
    # took it, send_error the last failure (the hourly round tries again).
    """CREATE TABLE IF NOT EXISTS content_reports (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        reason TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        author TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        workspace_id TEXT NOT NULL DEFAULT '',
        page_id TEXT NOT NULL DEFAULT '',
        comment_id TEXT NOT NULL DEFAULT '',
        link TEXT NOT NULL DEFAULT '',
        reporter_id TEXT NOT NULL DEFAULT '',
        reporter TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        resolved_at TEXT NOT NULL DEFAULT '',
        resolved_by TEXT NOT NULL DEFAULT '',
        sent_at TEXT NOT NULL DEFAULT '',
        send_error TEXT NOT NULL DEFAULT ''
    )""",
    "CREATE INDEX IF NOT EXISTS idx_content_reports_state ON content_reports(state, created_at)",
    # Small JSON values that follow the ACCOUNT (docs/dev/settings.md):
    # workspace_id '' = account-wide (the profile, the AI provider entries:
    # USER_PREF_KEYS). The prefs per account AND workspace (open tabs,
    # recents — they name pages of that workspace) live in that workspace's
    # pages.db since step 34 (WORKSPACE_PREFS_SCHEMA); the rows here with a
    # workspace id are their copies from before it, which the step's
    # workspace part reads when it upgrades a workspace still behind it.
    # They go with their workspace, membership and account. See pref_scope.
    """CREATE TABLE IF NOT EXISTS user_prefs (
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL DEFAULT '',
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, workspace_id, key)
    )""",
    # reminders_done = the reminders each account has dismissed
    # (gamma/mentions.py): the reminder's key (mentions.reminder_key: its
    # block, date and time), the workspace a listing last found it in (''
    # until one has) and when it was dismissed. A listing drops the rows
    # whose reminder is gone; the rest go with their workspace and their
    # account.
    """CREATE TABLE IF NOT EXISTS reminders_done (
        user_id TEXT NOT NULL,
        key TEXT NOT NULL,
        workspace_id TEXT NOT NULL DEFAULT '',
        done_at TEXT NOT NULL,
        PRIMARY KEY (user_id, key)
    )""",
    # inbox_items = each account's Inbox (docs/dev/comments.md "The
    # inbox"): one row per event that concerns the account (`user_id`, the
    # recipient) — `kind` mention / comment_mention / reply / comment /
    # resolved / shared / invited / join_request, `actor` who did it (an
    # account id), where it
    # happened (the workspace, page, block, thread and comment; '' where
    # the kind has none; a folder share's folder in `block_id`),
    # `share_token` when the recipient reaches the page only through a
    # share, `snippet` (at most 200 characters of the text at the time),
    # `at`, the recipient's `read_at` / `archived_at`, and the agent whose
    # write made the item (gamma/agents.py; '' for a person's): `agent` its
    # name (step 54), `agent_id` its id and `agent_owner` its owner's
    # username where it wrote for a co-author (step 66). Written when the
    # event happens; no unique index, the producers dedupe.
    """CREATE TABLE IF NOT EXISTS inbox_items (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        actor TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        page_id TEXT NOT NULL DEFAULT '',
        block_id TEXT NOT NULL DEFAULT '',
        thread_id TEXT NOT NULL DEFAULT '',
        comment_id TEXT NOT NULL DEFAULT '',
        share_token TEXT NOT NULL DEFAULT '',
        snippet TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL,
        read_at TEXT,
        archived_at TEXT,
        agent TEXT NOT NULL DEFAULT '',
        agent_id TEXT NOT NULL DEFAULT '',
        agent_owner TEXT NOT NULL DEFAULT ''
    )""",
    "CREATE INDEX IF NOT EXISTS idx_inbox_user ON inbox_items(user_id, at)",
    "CREATE INDEX IF NOT EXISTS idx_inbox_unread ON inbox_items(user_id) WHERE read_at IS NULL AND archived_at IS NULL",
    "CREATE INDEX IF NOT EXISTS idx_inbox_comment ON inbox_items(comment_id) WHERE comment_id != ''",
    # citation_styles = the CSL styles an account added beside the bundled
    # ones (gamma/routers/citations.py): the style's own id (the
    # last segment of its <id>), what its <info> says of it (title, short
    # title, kind: the citation format, author-date / numeric / note /
    # label / author; the default-locale, '' for none), a dependent style's
    # bundled parent ('' for none), the XML, a dependent style's parent
    # fetched from the repository when none of the bundled ones is it
    # ('' otherwise), where it came from (repository / file) and when. At
    # most 50 an account, each XML 512 KB at most. They go with the account
    # (workspaces.delete_account_workspaces). Additive: no step
    # (docs/dev/migrations.md rule 2).
    """CREATE TABLE IF NOT EXISTS citation_styles (
        user_id TEXT NOT NULL,
        style_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        short_title TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT '',
        locale TEXT NOT NULL DEFAULT '',
        parent TEXT NOT NULL DEFAULT '',
        xml TEXT NOT NULL,
        parent_xml TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        added_at TEXT NOT NULL,
        PRIMARY KEY (user_id, style_id)
    )""",
    # Server-wide admin-tunable settings (see gamma/server_settings.py) — a
    # tiny KV, global because limits like upload size apply to every user.
    """CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )""",
    # Background jobs (gamma/jobs.py, docs/dev/tasks.md): exports, backups,
    # restores, imports, the search indexer. owner: the id of the account that
    # started it, '' for a workspace's own work (the indexer). key: what makes two
    # jobs of one owner and kind the same work (an import's review id).
    # params / progress / result are JSON. The artifact_* columns describe
    # the file a finished job produced (jobs/<id>/artifact); instance is the
    # server process that runs it, so a restart can tell its own jobs from
    # the ones a stopped process left behind.
    """CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        workspace_id TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL,
        key TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        params TEXT NOT NULL DEFAULT '{}',
        state TEXT NOT NULL,
        progress TEXT NOT NULL DEFAULT '{}',
        result TEXT,
        error TEXT NOT NULL DEFAULT '',
        artifact_name TEXT NOT NULL DEFAULT '',
        artifact_type TEXT NOT NULL DEFAULT '',
        artifact_size INTEGER NOT NULL DEFAULT 0,
        downloaded_at TEXT NOT NULL DEFAULT '',
        instance TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        started_at TEXT NOT NULL DEFAULT '',
        finished_at TEXT NOT NULL DEFAULT ''
    )""",
    "CREATE INDEX IF NOT EXISTS idx_jobs_owner ON jobs(owner, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_jobs_workspace ON jobs(workspace_id, owner)",
    # computers = what a computer announced over its channel to this server
    # (gamma/computers/registry.py), one row per integration token of the
    # ``computer`` scope (token_id): its account and that token's
    # workspace, the computer's id for this server and its name, the
    # folders and pages it keeps there (JSON [{kind, folder_id | page_id,
    # paused}], ids only), its assistants (JSON [{name, label, found, ready,
    # version, code}]), the app's version, when it was last seen, and
    # whether the computer lets this server answer what its agents ask
    # (``asks``, step 67), and the directories it offers its agents there
    # (``dirs``, step 68: JSON [{id, name}], ids and names only). Never a
    # path. Whether it is online now is in memory.
    """CREATE TABLE IF NOT EXISTS computers (
        token_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        computer TEXT NOT NULL,
        name TEXT NOT NULL,
        vaults TEXT NOT NULL DEFAULT '[]',
        assistants TEXT NOT NULL DEFAULT '[]',
        app TEXT NOT NULL DEFAULT '',
        seen_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        asks INTEGER NOT NULL DEFAULT 0,
        dirs TEXT NOT NULL DEFAULT '[]'
    )""",
    "CREATE INDEX IF NOT EXISTS idx_computers_user ON computers(user_id, workspace_id)",
    # computer_links = this computer's channel to another Gamma server
    # (gamma/computers/channel.py), kept by the desktop app's own server:
    # one per server, workspace there and local account (created_by), with
    # the ``computer`` token of that server (Fernet-encrypted, as
    # folder_links keeps a vault's) and its id for whoever revokes it, the
    # account there the server named (its id and username), the channel's
    # status as JSON ({state: connecting | connected | refused | older |
    # unreachable, error, at}), whether that server may answer what this
    # computer's agents ask (``asks``: decision 7 of
    # docs/research/agents-as-participants-plan.md, off until the shell's
    # word turns it on) and the name of the workspace there as that server
    # last named it (``workspace_name``), both step 67's.
    """CREATE TABLE IF NOT EXISTS computer_links (
        id TEXT PRIMARY KEY,
        remote_url TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        created_by TEXT NOT NULL,
        token TEXT NOT NULL,
        token_id TEXT NOT NULL,
        account TEXT NOT NULL DEFAULT '',
        username TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT '{}',
        asks INTEGER NOT NULL DEFAULT 0,
        workspace_name TEXT NOT NULL DEFAULT '',
        UNIQUE(remote_url, workspace_id, created_by)
    )""",
    # server_addresses = the other servers' addresses this computer's links moved
    # (gamma/remote_servers.py): ``origin`` (scheme://host[:port], lowercased as
    # channel.computer_id reads it) and the string this computer's id for that
    # server is computed from (``id_origin``: the first address it was shown at,
    # kept across moves; a fresh generation for a new server at an address a
    # server left). ``moved_to``: '' for a current address, else the base URL its
    # links went to; a left address's id_origin is never used again.
    # Additive: no step (docs/dev/migrations.md rule 2).
    """CREATE TABLE IF NOT EXISTS server_addresses (
        origin TEXT PRIMARY KEY,
        id_origin TEXT NOT NULL,
        moved_to TEXT NOT NULL DEFAULT ''
    )""",
    # tls_pins = certificates the desktop app's shell was told to trust for one
    # origin (gamma/tls_trust.py; docs/dev/https.md): the SHA-256 of the leaf
    # certificate's DER (64 lowercase hex), what it said of itself when trusted
    # (subject, issuer, validity, ISO 8601), and when. The shell keeps the list
    # and replaces it whole (PUT /api/remote-servers/pins); never on a hosted
    # server. Additive: no step (docs/dev/migrations.md rule 2).
    """CREATE TABLE IF NOT EXISTS tls_pins (
        origin TEXT PRIMARY KEY,
        sha256 TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT '',
        issuer TEXT NOT NULL DEFAULT '',
        not_before TEXT NOT NULL DEFAULT '',
        not_after TEXT NOT NULL DEFAULT '',
        pinned_at TEXT NOT NULL
    )""",
]


# vaults.db: what this computer knows, never migrated (additive statements,
# like a workspace's data.db). linked_files = files read where they are
# (gamma/linked_files.py): the workspace, the stored name a page reads them by
# (<doc_id><ext>, .pdf for a PDF), the path and what the file was when last read (size, time,
# file id), the page, '' for a vault's picture, the account a change of the
# file is made as, and why that file's replacement placed no highlights. One
# name may have several paths; a path has one page. vault_files = a vault's
# files as the last round left them, one row a path, a trashed file's being
# the trash path with ``was`` where it lived (kind 'notes', 'pdf', 'picture'
# or 'file', its class, gamma/vault/kinds.py; the hash and stat and when they
# were read, for the racy rule; a
# note's base text, its nodes [{id, g, m?}] in document order and ``gone``,
# the blocks the file dropped [{id, hash, anchor, props, at}]; the title and
# first filing this base recorded, the page's change-log seq it is level
# with, whether pull made the file, when a scan first missed it, why it could
# not be written, and the journal ``pending``, JSON {token, ...});
# vault_dirs = a vault's directories, their folders and file ids;
# vault_history = the bytes a write replaced, zlib, kept some days. A file id
# is text: it can pass 63 bits. computer_agents = the agents of this computer
# (gamma/local_agents/store.py: codex or claude, whether it is on, what it
# may run, ``never`` or ``ask``, the account that turned it on, which owns
# it, and when; a row stays when it is turned off); agent_dirs = the
# directories this computer offers its agents beyond its vaults (an id, the
# path, a name, when it was added); agent_folders = what each vault's agent
# was before agents were the computer's, read once into computer_agents
# (``store.carry_over``) and never since; agent_runs = one row a Send's run
# and agent_threads = the thread such a run answered last, both emptied at
# start (``store.carry_over``) and left unread since the Sends went (step 3.7 of docs/research/agents-as-participants-plan.md):
# vaults.db is additive; agent_conversations = the session
# a page's computer chat (pages.db computer_chats) ran its agent in last,
# and the directory: what its next turn resumes (``link_id`` its vault's, ""
# for a conversation that works in no vault); agent_turns = one row a turn
# of that chat (``page_id`` its conversation's bucket: a page's id, a
# folder's or "home"), its state (queued, running, done, failed, stopped),
# its process and ``error``, this computer's record (the whole error, the
# stderr tail), never written in the conversation (a turn of another
# server's names the channel, computer_links.id, as its ``ws`` and
# ``link_id`` both); agent_policies = what a
# vault's agent could run, read with agent_folders and never since;
# agent_grants = the commands allowed in a chat keyed by its vault, left
# unread; agent_dir_grants = a command a person allowed in a conversation of
# that chat, exactly as asked, keyed by the directory the turn works in, the
# folder below it the command runs in (``.`` the directory itself) and the
# network host it reaches ("" none), with the conversation's agent;
# agent_people = a person the agent's owner lets use it (a co-author): the
# server of the workspace ("" for this server, else the address a channel of
# the owner's names, computer_links.remote_url), its workspace there, the
# person's account there, the agent, how Settings names the person, when.
VAULTS_SCHEMA = [
    """CREATE TABLE IF NOT EXISTS linked_files (
        ws TEXT NOT NULL,
        name TEXT NOT NULL,
        path TEXT NOT NULL,
        size INTEGER NOT NULL,
        mtime_ns INTEGER NOT NULL,
        file_id TEXT NOT NULL DEFAULT '',
        page_id TEXT NOT NULL DEFAULT '',
        actor TEXT NOT NULL DEFAULT '',
        relocation_error TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (ws, name, path)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_linked_files_page ON linked_files(ws, page_id)",
    # A path's workspace and name, for the PDF reader's recognized text
    # (gamma/pdf_ocr.py ``view_of``), which is handed a path alone.
    "CREATE INDEX IF NOT EXISTS idx_linked_files_path ON linked_files(path)",
    """CREATE TABLE IF NOT EXISTS vault_files (
        link_id TEXT NOT NULL,
        path TEXT NOT NULL,
        page_id TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL,
        hash TEXT NOT NULL DEFAULT '',
        size INTEGER NOT NULL DEFAULT 0,
        mtime_ns INTEGER NOT NULL DEFAULT 0,
        file_id TEXT NOT NULL DEFAULT '',
        read_at REAL NOT NULL DEFAULT 0,
        text TEXT,
        nodes TEXT,
        gone TEXT,
        title TEXT,
        folder TEXT,
        seq INTEGER NOT NULL DEFAULT 0,
        ours INTEGER NOT NULL DEFAULT 0,
        was TEXT NOT NULL DEFAULT '',
        missing_since REAL NOT NULL DEFAULT 0,
        problem TEXT NOT NULL DEFAULT '',
        pending TEXT,
        PRIMARY KEY (link_id, path)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_vault_files_page ON vault_files(page_id)",
    """CREATE TABLE IF NOT EXISTS vault_dirs (
        link_id TEXT NOT NULL,
        path TEXT NOT NULL,
        folder_id TEXT NOT NULL,
        file_id TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (link_id, path)
    )""",
    """CREATE TABLE IF NOT EXISTS vault_history (
        id INTEGER PRIMARY KEY,
        link_id TEXT NOT NULL,
        path TEXT NOT NULL,
        at TEXT NOT NULL,
        data BLOB NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS agent_folders (
        link_id TEXT PRIMARY KEY,
        agent TEXT NOT NULL,
        set_by TEXT NOT NULL DEFAULT '',
        set_at TEXT NOT NULL DEFAULT ''
    )""",
    """CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        ws TEXT NOT NULL,
        link_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        session TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        detail TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        changes TEXT NOT NULL DEFAULT '[]',
        built INTEGER NOT NULL DEFAULT 0,
        steps TEXT NOT NULL DEFAULT '[]',
        pid INTEGER NOT NULL DEFAULT 0
    )""",
    "CREATE INDEX IF NOT EXISTS idx_agent_runs_request ON agent_runs(ws, request_id)",
    "CREATE INDEX IF NOT EXISTS idx_agent_runs_open ON agent_runs(ended_at) WHERE ended_at IS NULL",
    """CREATE TABLE IF NOT EXISTS agent_threads (
        link_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        session TEXT NOT NULL DEFAULT '',
        cwd TEXT NOT NULL DEFAULT '',
        seen_at TEXT NOT NULL DEFAULT '',
        read_ids TEXT NOT NULL DEFAULT '[]',
        comment_id TEXT NOT NULL DEFAULT '',
        request_id TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL,
        PRIMARY KEY (link_id, thread_id)
    )""",
    """CREATE TABLE IF NOT EXISTS agent_conversations (
        conversation_id TEXT PRIMARY KEY,
        link_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        session TEXT NOT NULL DEFAULT '',
        cwd TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS agent_turns (
        id TEXT PRIMARY KEY,
        ws TEXT NOT NULL,
        link_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        state TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        error TEXT NOT NULL DEFAULT '',
        pid INTEGER
    )""",
    "CREATE INDEX IF NOT EXISTS idx_agent_turns_open ON agent_turns(ended_at) WHERE ended_at IS NULL",
    """CREATE TABLE IF NOT EXISTS agent_policies (
        link_id TEXT PRIMARY KEY,
        runs TEXT NOT NULL,
        set_by TEXT NOT NULL,
        set_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS agent_grants (
        conversation_id TEXT NOT NULL,
        command TEXT NOT NULL,
        cwd TEXT NOT NULL,
        host TEXT NOT NULL,
        link_id TEXT NOT NULL,
        at TEXT NOT NULL,
        PRIMARY KEY (conversation_id, command, cwd, host)
    )""",
    """CREATE TABLE IF NOT EXISTS computer_agents (
        agent TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        runs TEXT NOT NULL DEFAULT 'never',
        set_by TEXT NOT NULL DEFAULT '',
        set_at TEXT NOT NULL DEFAULT ''
    )""",
    """CREATE TABLE IF NOT EXISTS agent_dirs (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        added_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS agent_dir_grants (
        conversation_id TEXT NOT NULL,
        dir TEXT NOT NULL,
        command TEXT NOT NULL,
        cwd TEXT NOT NULL,
        host TEXT NOT NULL,
        agent TEXT NOT NULL,
        at TEXT NOT NULL,
        PRIMARY KEY (conversation_id, dir, command, cwd, host)
    )""",
    """CREATE TABLE IF NOT EXISTS agent_people (
        server TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        account TEXT NOT NULL,
        agent TEXT NOT NULL,
        username TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL,
        PRIMARY KEY (server, workspace_id, account, agent)
    )""",
]

# unified_blocks' typed hot fields, after the seven columns blocks always
# had (docs/dev/user_db.md "pages.db"). ``page_id`` is stored, and every
# writer sets it: the top block the row lives under — a page's own id on the
# page and on every block inside it, kept while the page is in Recently
# deleted; ``folders`` / ``labels`` on a folder or label block (the
# pseudo-pages, gamma/blocks_store.py ``TREES``); '' on the reserved
# parentless rows (``root``, ``trash``, ``folders``, ``labels``).
# ``kind``, ``doc_id``, ``parent_page`` and ``deleted_with`` are generated VIRTUAL columns,
# computed from ``parent_id``, ``page_id`` and ``properties`` when read
# and never written: the op log and the mirror carry ``properties`` alone.
# ``kind`` is NULL on the reserved rows, ``page`` on a page (in the library
# or the trash), ``folder`` / ``label`` in the pseudo-pages, else what the
# block's properties make it, tested in this order the way the frontend
# tests them (ink: an ``ink_url`` key; text box, picture, sheet, recording:
# an object; link: a non-empty value; highlight: a ``pdf_position``,
# ``image_position`` or ``text_position`` object — a place on a PDF page,
# which ink groups and link regions carry too, a region of a picture, a
# range of a text file — gamma/highlights.py).
# ``doc_id`` is the hash of the document the row owns (its ``properties.doc``,
# gamma/documents/model.py ``own_hash``), on every row, nested and trashed
# ones included: NULL on a row with no document, one shown from an address
# alone and a copy. ``parent_page`` is the page a sub-page is inside (its
# ``properties.parent_page``, gamma/blocks_store.py ``page_parents``), NULL
# on every other row. ``deleted_with`` is the page a page in Recently
# deleted went there with (its ``properties.deleted_with``, stamped by
# ops.trash_page: the page it was inside was trashed), NULL on every other
# row. ``work_folder`` is the work folder a page is a file of (its
# ``properties.work_folder``, a folder id the synced vault stamps:
# gamma/work_folders/library.py), NULL on every other row and for an empty
# or non-text value; ``first_folder`` is the first id of a row's
# ``properties.folders``, a file's directory. An older file gains them, or a
# ``kind`` of an older definition, through normalize.block_columns.
BLOCK_HOT_COLUMNS = {
    "page_id": "page_id TEXT NOT NULL DEFAULT ''",
    "kind": """kind TEXT GENERATED ALWAYS AS (CASE
            WHEN parent_id IS NULL THEN NULL
            WHEN parent_id IN ('root', 'trash') THEN 'page'
            WHEN page_id = 'folders' THEN 'folder'
            WHEN page_id = 'labels' THEN 'label'
            WHEN json_type(properties, '$.ink_url') IS NOT NULL THEN 'ink'
            WHEN json_type(properties, '$.text_box') = 'object' THEN 'text_box'
            WHEN json_type(properties, '$.picture') = 'object' THEN 'picture'
            WHEN json_type(properties, '$.sheet') = 'object' THEN 'sheet'
            WHEN json_type(properties, '$.recording') = 'object' THEN 'recording'
            WHEN json_extract(properties, '$.link_url') != ''
                OR json_extract(properties, '$.link_page_id') != '' THEN 'link'
            WHEN json_type(properties, '$.pdf_position') = 'object'
                OR json_type(properties, '$.image_position') = 'object'
                OR json_type(properties, '$.text_position') = 'object' THEN 'highlight'
            ELSE 'note' END) VIRTUAL""",
    "doc_id": """doc_id TEXT GENERATED ALWAYS AS (CASE WHEN json_extract(properties, '$.doc.copy') IS NULL
            THEN NULLIF(json_extract(properties, '$.doc.hash'), '') END) VIRTUAL""",
    "parent_page": "parent_page TEXT GENERATED ALWAYS AS (json_extract(properties, '$.parent_page')) VIRTUAL",
    "deleted_with": "deleted_with TEXT GENERATED ALWAYS AS (json_extract(properties, '$.deleted_with')) VIRTUAL",
    "work_folder": """work_folder TEXT GENERATED ALWAYS AS (CASE WHEN json_type(properties, '$.work_folder') = 'text'
            THEN NULLIF(json_extract(properties, '$.work_folder'), '') END) VIRTUAL""",
    "first_folder": "first_folder TEXT GENERATED ALWAYS AS (json_extract(properties, '$.folders[0]')) VIRTUAL",
}
# What the library listing carries, over a unified_blocks row: a page the
# library lists (work_folders.library.SQL_LISTED) or a pinned one. Here, not
# in gamma/work_folders/library.py, which re-exports it, because
# idx_ub_listing repeats it: SQLite uses a partial index only for a query
# that names its condition as written.
SQL_IN_LISTING = ("(work_folder IS NULL OR json_type(properties, '$.library') = 'true' "
                  "OR (json_type(properties, '$.pinned') = 'text' AND json_extract(properties, '$.pinned') != ''))")
# A work folder's file by its name (GET /api/files): its ``file_name``, or
# its title for a note made in Gamma that its vault has not named yet. Here
# for SQL_IN_LISTING's reason: idx_ub_file_name repeats it, and SQLite uses
# an expression index only for a query that names the expression as written.
SQL_FILE_NAME = "COALESCE(json_extract(properties, '$.file_name'), content)"
BLOCK_HOT_INDEXES = [
    "CREATE INDEX IF NOT EXISTS idx_ub_page ON unified_blocks(page_id)",
    "CREATE INDEX IF NOT EXISTS idx_ub_kind ON unified_blocks(kind)",
    "CREATE INDEX IF NOT EXISTS idx_ub_doc ON unified_blocks(doc_id) WHERE doc_id IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS idx_ub_parent_page ON unified_blocks(parent_page) WHERE parent_page IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS idx_ub_deleted_with ON unified_blocks(deleted_with) WHERE deleted_with IS NOT NULL",
    # the library listing in its order; a work folder's directory, its files
    # and their counts; a work folder's files, those in Recently deleted
    # too; quick open's files by name, the name's expression covered. Once
    # ANALYZE (db_maintenance's PRAGMA optimize) has its numbers,
    # idx_ub_parent's few rows a parent on average win the planner over the
    # first two, and the planner never takes the fourth unaided, so their
    # readers name them (INDEXED BY), and the lookups of the third write
    # +parent_id.
    "CREATE INDEX IF NOT EXISTS idx_ub_listing ON unified_blocks(parent_id, position) "
    f"WHERE parent_id = 'root' AND {SQL_IN_LISTING}",
    "CREATE INDEX IF NOT EXISTS idx_ub_dir ON unified_blocks(parent_id, first_folder) "
    "WHERE parent_id = 'root' AND work_folder IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS idx_ub_work_folder ON unified_blocks(work_folder) WHERE work_folder IS NOT NULL",
    f"CREATE INDEX IF NOT EXISTS idx_ub_file_name ON unified_blocks({SQL_FILE_NAME}, first_folder, id) "
    "WHERE parent_id = 'root' AND work_folder IS NOT NULL",
]
_HOT_COLUMNS_SQL = ",\n        ".join(BLOCK_HOT_COLUMNS.values())

# The notes index (docs/dev/user_db.md "pages.db"): ``block_fts``, an FTS5
# table whose content is the view ``block_fts_src`` — every block inside a
# page, highlights included (not a page's own row, nor the reserved rows;
# folder and label names are rows of their pseudo-pages), keyed by the
# block's rowid, its text in the search form (``textnorm``, the function
# ``register_functions`` gives a pages.db connection) cut at
# NOTES_INDEX_CHARS. A page in Recently deleted keeps its rows (its blocks
# keep their ``page_id``), and a search keeps to the pages it reaches
# (gamma/block_index.py), so trashing and restoring a page, which move only
# its own row, change nothing here. The triggers keep the index current
# inside each write's own transaction, for the rows the write touched. The
# index holds no text of its own: snippets and the UNINDEXED columns are
# read back through the view, and a trigger's 'delete' must hand FTS5
# exactly what was indexed. Hence two rules: a change to the textnorm rules
# ships with a migration step that rebuilds every pages.db's index
# (normalize.block_fts), and nothing may renumber the block rowids — no
# VACUUM of a pages.db (unified_blocks has no INTEGER PRIMARY KEY, so VACUUM
# may give its rows new rowids).
NOTES_INDEX_CHARS = 20000  # per block


def _fts_row(row: str) -> str:
    """A trigger's ``old`` or ``new`` row as the view shows it."""
    return f"{row}.rowid, {row}.id, {row}.page_id, substr(textnorm({row}.content), 1, {NOTES_INDEX_CHARS})"


def _fts_indexed(row: str) -> str:
    """Whether the view shows a trigger's ``old`` or ``new`` row."""
    return f"{row}.parent_id NOT IN ('root', 'trash') AND {row}.page_id != ''"


BLOCK_FTS_SCHEMA = [
    f"""CREATE VIEW IF NOT EXISTS block_fts_src (rowid, block_id, page_id, content) AS
        SELECT {_fts_row('b')} FROM unified_blocks b WHERE {_fts_indexed('b')}""",
    "CREATE VIRTUAL TABLE IF NOT EXISTS block_fts USING fts5(block_id UNINDEXED, page_id UNINDEXED, content, "
    "content='block_fts_src')",
    f"""CREATE TRIGGER IF NOT EXISTS block_fts_insert AFTER INSERT ON unified_blocks
        WHEN {_fts_indexed('new')} BEGIN
            INSERT INTO block_fts (rowid, block_id, page_id, content) VALUES ({_fts_row('new')});
        END""",
    f"""CREATE TRIGGER IF NOT EXISTS block_fts_delete AFTER DELETE ON unified_blocks
        WHEN {_fts_indexed('old')} BEGIN
            INSERT INTO block_fts (block_fts, rowid, block_id, page_id, content) VALUES ('delete', {_fts_row('old')});
        END""",
    f"""CREATE TRIGGER IF NOT EXISTS block_fts_update AFTER UPDATE OF content, page_id, parent_id ON unified_blocks
        WHEN old.content IS NOT new.content OR old.page_id IS NOT new.page_id
            OR old.parent_id IS NOT new.parent_id BEGIN
            INSERT INTO block_fts (block_fts, rowid, block_id, page_id, content)
                SELECT 'delete', {_fts_row('old')} WHERE {_fts_indexed('old')};
            INSERT INTO block_fts (rowid, block_id, page_id, content)
                SELECT {_fts_row('new')} WHERE {_fts_indexed('new')};
        END""",
]

# The AI chats (gamma/routers/chats.py), kept with the pages they are about.
CHATS_SCHEMA = [
    # chats = the ACTIVE conversation per bucket: a page's id, a folder
    # block's id (the folder view's chat) or "home" (the library root);
    # `title` is the user-given name of that conversation, `updated_at` its
    # version. A page's chats go when the page is deleted for good
    # (ops.delete_page); a deleted folder's are filed into the library's
    # history (routers/folders.py).
    """CREATE TABLE IF NOT EXISTS chats (
        bucket TEXT PRIMARY KEY,
        messages TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT ''
    )""",
    # chat_history = earlier conversations of a bucket ("New chat" archives
    # the active one here; opening an entry swaps it back into `chats`).
    """CREATE TABLE IF NOT EXISTS chat_history (
        id TEXT PRIMARY KEY,
        bucket TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        messages TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS chat_history_bucket ON chat_history (bucket, updated_at)",
]
# computer_chats = the conversations of a chat with a computer's agent
# (gamma/local_agents/chats.py, docs/dev/local_agents.md "The chat's
# computer side"), not chats: one account's (`user_id`), read by it and by
# `owner`, the account whose agent it talks to (`user_id` itself but for a
# co-author's, docs/dev/local_agents.md "A co-author's turn"), `bucket`
# what it is about as chats.bucket says it (a page's id, a folder block's
# or "home"), `dir` where its agent works, chosen when it starts
# (``chats.place_of``): the work folder W its bucket is in (that vault's
# directory), an offered directory's id (vaults.db agent_dirs), or "" for
# an empty directory of its own; `agent` the agent it began with,
# `messages` its JSON messages (the person's and the agent's turns,
# relative paths only), `version` bumped by every write (the runner's as
# the turn goes, the routes'), `archived_at` NULL for the bucket's active
# conversation of that account. `thread_id` names the comment thread a
# conversation answers ("" for a chat's; docs/dev/local_agents.md "A
# comment sent to an agent"): its bucket is the thread's page, it is never
# its bucket's active chat nor in History, and `archived_at` NULL is the
# thread's conversation of that account. Private to the account: a backup
# carries none and a restore keeps the live rows (ws_backup.PRIVATE_TABLES);
# no export, share, mirror or read_chats reads it; it goes with the page
# deleted for good (ops._purge), and a deleted folder's are filed into the
# library's (ops, ``chats.file_into_home``). `computer` the id of the other
# computer whose agent it talks to, as this server knows it (the `computers`
# row's, gamma/computers/registry.py), "" for this server's own agent: a
# conversation keeps its computer as it keeps its agent. Step 59 gave it
# `bucket` (was `page_id`) and `dir`, step 62 `thread_id`, step 63 `owner`,
# step 68 `computer` (docs/dev/migrations.md).
COMPUTER_CHATS_SCHEMA = [
    """CREATE TABLE IF NOT EXISTS computer_chats (
        id TEXT PRIMARY KEY,
        bucket TEXT NOT NULL,
        user_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        messages TEXT NOT NULL DEFAULT '[]',
        version INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT,
        dir TEXT NOT NULL DEFAULT '',
        thread_id TEXT NOT NULL DEFAULT '',
        owner TEXT NOT NULL DEFAULT '',
        computer TEXT NOT NULL DEFAULT ''
    )""",
    "CREATE INDEX IF NOT EXISTS idx_computer_chats_bucket ON computer_chats(bucket, user_id, archived_at)",
    "CREATE INDEX IF NOT EXISTS idx_computer_chats_thread ON computer_chats(thread_id, user_id) WHERE thread_id != ''",
    # computer_chat_runs = a turn of such a conversation that runs on another
    # computer (its conversation's `computer`, a computer of its `owner`'s
    # with that agent on, gamma/computers/registry.py ``seats``;
    # local_agents/chats.py, routers/computers.py): `state` queued until a
    # run of that computer claims it (`holder` its token id, `run` the id it
    # minted, `started_at`), running, then done, failed or stopped; `seq` the
    # last write taken from that run, so a retry or a late one never goes
    # back; `stop` set by the person's Stop of a running turn, which the
    # computer is told; `agent` the turn's own (its reply's); `computer` the
    # name of the computer last known to take it (the one picked at its
    # begin, then the one that claimed it), so its row names one after that
    # computer is gone; `token` the id of the turn's token of this server
    # (integrations.mint_turn: Gamma's tools for that computer's agent,
    # minted at the claim and deleted at the turn's end, step 68); `answers`
    # the answers given here to what its agent asks, kept for that computer
    # to take (JSON `{ask id: {decision, note, by, at}}`, a computer that
    # relays its asks; emptied at the turn's end, step 69); `bucket` its
    # conversation's (was `page_id` until step 59). Goes with its
    # conversation deleted.
    """CREATE TABLE IF NOT EXISTS computer_chat_runs (
        turn_id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        bucket TEXT NOT NULL,
        user_id TEXT NOT NULL,
        agent TEXT NOT NULL DEFAULT '',
        computer TEXT NOT NULL DEFAULT '',
        holder TEXT NOT NULL DEFAULT '',
        run TEXT NOT NULL DEFAULT '',
        seq INTEGER NOT NULL DEFAULT 0,
        stop INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'queued',
        queued_at TEXT NOT NULL,
        started_at TEXT NOT NULL DEFAULT '',
        token TEXT NOT NULL DEFAULT '',
        answers TEXT NOT NULL DEFAULT '{}'
    ) WITHOUT ROWID""",
    "CREATE INDEX IF NOT EXISTS idx_computer_chat_runs_user ON computer_chat_runs(user_id, state)",
    "CREATE INDEX IF NOT EXISTS idx_computer_chat_runs_holder ON computer_chat_runs(holder, state)",
]
# comments = the threads people leave on a note, a page (its root block) or
# a highlight (its block) — gamma/comments.py, docs/dev/comments.md. A
# thread is its root comment (`thread_id` = its own `id`) and the replies
# that name it. `block_id` is the anchor; `page_id` the page it was on when
# last written, a hint for the purges (a live read joins unified_blocks).
# `author` an account id, `author_name` its username at write time (shown
# once the id no longer resolves). `updated_at` moves on a body edit only;
# `resolved_at` / `resolved_by` are on the root only; `deleted_at` marks a
# root deleted while it still has replies (a tombstone); `orphaned_at` is
# set when the anchor block is deleted, cleared when it comes back, and
# the sweep deletes the row seven days on. `agent` / `agent_id` name the
# integration token that wrote the comment (its display name and id, ''
# for a session); `anchor` (JSON, the root only, NULL on a reply and on a root
# from before step 54) is the place the thread was opened on
# (gamma/annotations/anchors.py); `agent_owner` the username of the
# agent's owner when it wrote for a co-author (gamma/agents.py ``owner``,
# '' otherwise and on every comment from before step 64);
# `resolved_agent`, `resolved_agent_id` and `resolved_agent_owner` the
# same of the agent that resolved a root (cleared on reopen; step 66). Never
# part of a block, so no block reader has to skip them; a comment write
# touches no page.
COMMENTS_SCHEMA = [
    """CREATE TABLE IF NOT EXISTS comments (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        block_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        author TEXT NOT NULL,
        author_name TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        resolved_at TEXT,
        resolved_by TEXT,
        deleted_at TEXT,
        orphaned_at TEXT,
        agent TEXT NOT NULL DEFAULT '',
        agent_id TEXT NOT NULL DEFAULT '',
        resolved_agent TEXT NOT NULL DEFAULT '',
        anchor TEXT,
        agent_owner TEXT NOT NULL DEFAULT '',
        resolved_agent_id TEXT NOT NULL DEFAULT '',
        resolved_agent_owner TEXT NOT NULL DEFAULT ''
    )""",
    "CREATE INDEX IF NOT EXISTS idx_comments_block ON comments(block_id)",
    "CREATE INDEX IF NOT EXISTS idx_comments_thread ON comments(thread_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_comments_page ON comments(page_id)",
    "CREATE INDEX IF NOT EXISTS idx_comments_orphaned ON comments(orphaned_at) WHERE orphaned_at IS NOT NULL",
    # page_follows = whom a comment on a page tells beyond the people it
    # names and the thread's own (docs/dev/comments.md "Following a page",
    # Notion's Notify me): a row per page and account, `level` `all` (every
    # comment) or `replies` (replies and @mentions only), `at` when it was
    # set. A person who creates, edits or comments on a page follows it
    # (`blocks_store.follow_page`, which keeps a row there already); the
    # account's own choice replaces the row. Goes with the page deleted for
    # good. Additive: no step (docs/dev/migrations.md rule 2).
    """CREATE TABLE IF NOT EXISTS page_follows (
        page_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        level TEXT NOT NULL,
        at TEXT NOT NULL,
        PRIMARY KEY (page_id, user_id)
    ) WITHOUT ROWID""",
]
_CHAT_COLUMNS = {"chats": "bucket, messages, updated_at, title",
                 "chat_history": "id, bucket, title, messages, created_at, updated_at"}

# workspace_prefs = each account's prefs that name this workspace's pages
# (open tabs, recents, reading positions: every key but USER_PREF_KEYS,
# docs/dev/settings.md), small JSON values per account and key, last write
# wins by `updated_at` (get_pref / set_pref). Private to the account: a
# workspace's backup zip carries none of them, and a restore keeps the live
# rows (gamma/ws_backup.py). Migration step 34 creates it from this
# statement and fills it from users.db.
WORKSPACE_PREFS_SCHEMA = """CREATE TABLE IF NOT EXISTS workspace_prefs (
    user_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
)"""


def copy_chats(src: sqlite3.Connection, dst: sqlite3.Connection, where: str = "1", args=(),
               tables=tuple(_CHAT_COLUMNS)) -> int:
    """Copy the conversations ``where`` (a condition on ``bucket``, with
    ``args``) selects from the pages.db ``src`` into the pages.db ``dst``,
    both tables (or the ``tables`` named: ``("chats",)`` for the active
    ones alone), keeping every one ``dst`` has (a bucket's active
    conversation, an archived one by its id) — inside the callers'
    transactions: a backup merge, a Gamma export. Returns how many were
    added."""
    added = 0
    for table, columns in _CHAT_COLUMNS.items():
        if table not in tables:
            continue
        rows = src.execute(f"SELECT {columns} FROM {table} WHERE {where}", args).fetchall()
        marks = ", ".join("?" * len(columns.split(", ")))
        added += dst.executemany(f"INSERT OR IGNORE INTO {table} ({columns}) VALUES ({marks})", rows).rowcount
    return added


PAGES_SCHEMA = [
    # The implicit rowid is the notes index's key (BLOCK_FTS_SCHEMA): never
    # VACUUM a pages.db.
    f"""CREATE TABLE IF NOT EXISTS unified_blocks (
        id TEXT PRIMARY KEY,
        parent_id TEXT REFERENCES unified_blocks(id),
        position TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        properties TEXT NOT NULL DEFAULT '{{}}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        {_HOT_COLUMNS_SQL}
    )""",
    "CREATE INDEX IF NOT EXISTS idx_ub_parent ON unified_blocks(parent_id, position)",
    # The newest-first readers (block search, the [[ picker's suggestions,
    # backlinks) walk this index and stop at their limit instead of sorting
    # every candidate row.
    "CREATE INDEX IF NOT EXISTS idx_ub_updated ON unified_blocks(updated_at)",
    *BLOCK_HOT_INDEXES,
    # The page a Zotero item key made (routers/imports.py
    # _zotero_existing_page), looked up for each item of a library import.
    # A query uses it only when it names this expression and condition:
    # ``parent_id = 'root' AND json_extract(properties, '$.zotero_key') = ?``.
    "CREATE INDEX IF NOT EXISTS idx_ub_zotero_key ON unified_blocks(json_extract(properties, '$.zotero_key')) "
    "WHERE parent_id = 'root'",
    # page_changes = the workspace's change log (gamma/blocks_store.py
    # touch_page): one row per page that exists or ever existed, whose `seq`
    # every write to the page moves to the next value in the workspace —
    # `kind` live, or deleted (in Recently deleted, or deleted for good);
    # `at` when, `actor` who (an account id, or the label of a writer that
    # is none — gamma/auth.py actor_of). GET /api/sync/changes lists the
    # rows after a seq, so anything that keeps a copy of the workspace (a
    # mirror, a backup merge) finds what moved and tells "deleted" from
    # "never seen".
    """CREATE TABLE IF NOT EXISTS page_changes (
        page_id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        at TEXT NOT NULL,
        actor TEXT NOT NULL DEFAULT ''
    )""",
    # sync_pages / sync_conflicts: a mirror's per-page state
    # (gamma/sync_engine.py) — the remote seq the page was last reconciled
    # at and the tree as of then (the base of the three-way merge), and the
    # merges it had to decide on its own. Empty in a workspace that mirrors
    # nothing.
    """CREATE TABLE IF NOT EXISTS sync_pages (
        page_id TEXT PRIMARY KEY,
        remote_seq INTEGER NOT NULL DEFAULT 0,
        base TEXT NOT NULL DEFAULT '{}',
        synced_at TEXT NOT NULL
    )""",
    # sync_log = what the last rounds did, page by page (the header pill's
    # log), each row with its git-style block counts (stats: JSON
    # {add, del, mod}); pruned to the newest SYNC_LOG_KEEP rows.
    """CREATE TABLE IF NOT EXISTS sync_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL,
        page_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL,
        stats TEXT NOT NULL DEFAULT ''
    )""",
    """CREATE TABLE IF NOT EXISTS sync_conflicts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        page_id TEXT NOT NULL,
        block_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        mine TEXT NOT NULL DEFAULT '',
        theirs TEXT NOT NULL DEFAULT '',
        result TEXT NOT NULL DEFAULT '',
        base TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL,
        resolved INTEGER NOT NULL DEFAULT 0
    )""",
    # zotero_objects / zotero_queue / zotero_state: a Zotero link's state
    # (gamma/zotero_sync.py, docs/dev/zotero_sync.md), kept here so a
    # workspace backup restores it with the pages it describes. Empty in a
    # workspace that links no library. zotero_objects = one row per Zotero
    # object the link knows (by its key): the Gamma block it is, the
    # version last seen or written, its state and the two bases of its
    # field-by-field merge (zbase Zotero's projection, gbase Gamma's).
    """CREATE TABLE IF NOT EXISTS zotero_objects (
        key TEXT PRIMARY KEY,                 -- the Zotero key
        kind TEXT NOT NULL,                   -- collection | item | attachment | note | annotation | image
        page_id TEXT NOT NULL DEFAULT '',
        block_id TEXT NOT NULL DEFAULT '',    -- folder id | page id | note region root | annotation block | ''
        slot TEXT NOT NULL DEFAULT '',        -- 'page' for the "Notes from Gamma" region; an ink row; a split piece
        parent TEXT NOT NULL DEFAULT '',      -- Zotero parent key
        zotero_type TEXT NOT NULL DEFAULT '', -- itemType / annotationType as Zotero holds it
        version INTEGER NOT NULL DEFAULT 0,   -- Zotero's version as last seen or written; -1 = create sent, unconfirmed
        state TEXT NOT NULL DEFAULT 'live',   -- live|pending|held|waiting|trashed|rejected|readonly|skipped
        zbase TEXT NOT NULL DEFAULT '{}',     -- Zotero's projection as last seen or written
        gbase TEXT NOT NULL DEFAULT '{}',     -- Gamma's projection (in Zotero's terms) as last synced
        gsig TEXT NOT NULL DEFAULT '',        -- the cheap Gamma signature gbase was taken at
        detail TEXT NOT NULL DEFAULT '{}',    -- per state: first, adopt, reason, sent, file, md5, stroke_ids…
        synced_at TEXT NOT NULL DEFAULT ''
    )""",
    "CREATE INDEX IF NOT EXISTS idx_zotero_objects_block ON zotero_objects(block_id)",
    "CREATE INDEX IF NOT EXISTS idx_zotero_objects_page ON zotero_objects(page_id)",
    # a parent's rows (its annotations, its pictures), and the newest top-level rows ("When opened": the
    # NEWEST_FILES newest items, gamma/zotero_sync_pdfs.py ``_wants_download``) walked to their bound
    "CREATE INDEX IF NOT EXISTS idx_zotero_objects_parent_version ON zotero_objects(parent, version)",
    # every round's own look at the rows (what waits, the quota, the collections due, the collection map)
    # names a kind and a state: an idle round reads a few rows, not the table
    "CREATE INDEX IF NOT EXISTS idx_zotero_objects_kind ON zotero_objects(kind, state)",
    # zotero_queue = what the link's rounds still have to visit
    # (gamma/zotero_remote.py): Zotero objects listed and not yet applied
    # (by key), Gamma pages ("page:<page id>") and PDF transfers
    # ("file:<attachment key>"), the highest priority first, each with its
    # failures' backoff; a child's parent once a round has read it, so a
    # fill reads an item's children with it (zotero_remote.set_parents).
    """CREATE TABLE IF NOT EXISTS zotero_queue (
        id TEXT PRIMARY KEY,                  -- a Zotero key, "page:<page id>" or "file:<attachment key>"
        kind TEXT NOT NULL DEFAULT '',        -- top | child | collection | page | file
        version INTEGER NOT NULL DEFAULT 0,   -- the version listed (Zotero objects)
        priority INTEGER NOT NULL DEFAULT 0,  -- higher first: an opened page > Gamma pages > newest items > the rest
        attempts INTEGER NOT NULL DEFAULT 0,
        next_at TEXT NOT NULL DEFAULT '',     -- not before (a backoff)
        reason TEXT NOT NULL DEFAULT '',
        parent TEXT NOT NULL DEFAULT ''       -- a child's parentItem as read at its version ('' until read)
    )""",
    # the queue in the order a round takes it (zotero_remote.take: priority DESC, version DESC, id), walked
    # to its LIMIT with no sort; no index on kind, which the planner would take and sort after
    "CREATE INDEX IF NOT EXISTS idx_zotero_queue_order ON zotero_queue(priority DESC, version DESC, id)",
    # the queued children of an item, and those whose parent is not read yet in key order
    # (zotero_remote.children_of, unread_children)
    "CREATE INDEX IF NOT EXISTS idx_zotero_queue_parent ON zotero_queue(parent, id) WHERE kind = 'child'",
    # zotero_state = the link's one row: the library its rows belong to,
    # the Zotero version every change at or below which is listed, the
    # local change feed's cursor, the labels as last reconciled, a first
    # link in progress, the last workspace restore it has seen and the
    # version of the last listing from the start.
    """CREATE TABLE IF NOT EXISTS zotero_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        library TEXT NOT NULL DEFAULT '',     -- "users/<id>" | "groups/<id>"; another library wipes the rows
        version INTEGER NOT NULL DEFAULT 0,
        local_cursor TEXT NOT NULL DEFAULT '',
        labels TEXT NOT NULL DEFAULT '{}',    -- {label_id: name}
        first TEXT NOT NULL DEFAULT '',       -- '' | 'new' | 'existing' | 'notes'
        restored_at TEXT NOT NULL DEFAULT '',
        whole_version INTEGER NOT NULL DEFAULT 0  -- every child is queued with its item: zotero_remote.get_state
    )""",
    # upload_orphans = stored files nothing references any more
    # (gamma/upload_gc.py): the file name and since when. The file stays on
    # disk and is served as before; a reference that comes back clears the
    # row, and a file still unreferenced 30 days on is purged.
    """CREATE TABLE IF NOT EXISTS upload_orphans (
        name TEXT PRIMARY KEY,
        since TEXT NOT NULL
    )""",
    # upload_retention = stored files kept for less than the usual 30 days
    # once nothing references them (gamma/upload_gc.py ``retain``): a PDF a
    # sync replaced with a newer build, `keep_s` seconds counted like the
    # 30 days, since `since`. A reference written to the file again
    # removes the row. Additive: no step (docs/dev/migrations.md rule 2).
    """CREATE TABLE IF NOT EXISTS upload_retention (
        name TEXT PRIMARY KEY COLLATE NOCASE,
        keep_s INTEGER NOT NULL,
        since TEXT NOT NULL
    )""",
    # page_ops = the per-page operation log (gamma/ops.py): one row per
    # applied batch, `seq` counting up per page, `actor` who wrote it (an
    # account id, or a label — gamma/auth.py actor_of). Live clients follow
    # it over the page's websocket; a reconnecting client catches up with
    # GET /api/pages/{id}/ops?since=. Pruned to the newest rows per page.
    # `batch_id` is the client's name for the batch ('' when it gave none,
    # and for every server-side writer) and `cursor` the writer's caret as
    # stored (JSON; '' on a batch without a name or a caret): a retry of the
    # batch is answered from its row (unique per page, client and batch id).
    """CREATE TABLE IF NOT EXISTS page_ops (
        page_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        actor TEXT NOT NULL DEFAULT '',
        client TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL,
        ops TEXT NOT NULL,
        batch_id TEXT NOT NULL DEFAULT '',
        cursor TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (page_id, seq)
    ) WITHOUT ROWID""",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_page_ops_batch ON page_ops(page_id, client, batch_id) WHERE batch_id != ''",
    # translation_terms = the workspace's glossary for the PDF translated
    # view (gamma/translate_terms.py): per target language, one translation
    # (`target`) per source term, the source compared without case; `by`
    # who set it (an account id), `at` when. What people write, so here and
    # not in data.db: a backup and a replace carry it; a merge, a Gamma page
    # export and a mirror do not (docs/dev/translation.md "The glossary").
    # Additive: no step (docs/dev/migrations.md rule 2).
    """CREATE TABLE IF NOT EXISTS translation_terms (
        lang TEXT NOT NULL,
        source TEXT NOT NULL COLLATE NOCASE,
        target TEXT NOT NULL,
        by TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL,
        PRIMARY KEY (lang, source)
    ) WITHOUT ROWID""",
    # agent_stamps (gamma/ops.py ``_Batch.delete``, docs/dev/block_centric.md
    # "Made by an agent"): the stamp (`properties.agent`, JSON) of a block an
    # agent made, kept when an op deletes the block with its `content` then,
    # so a client's insert of that block again (an undo) gets it back from
    # here and never from the client. The block's return takes the row; one
    # `deleted_at` more than ops.STAMP_KEEP_DAYS ago goes at the next delete.
    # This copy's own: no mirror or Gamma export carries it. Additive: no step
    # (docs/dev/migrations.md rule 2).
    """CREATE TABLE IF NOT EXISTS agent_stamps (
        block_id TEXT PRIMARY KEY,
        stamp TEXT NOT NULL,
        content TEXT NOT NULL,
        deleted_at TEXT NOT NULL
    ) WITHOUT ROWID""",
    "CREATE INDEX IF NOT EXISTS idx_agent_stamps_at ON agent_stamps(deleted_at)",
    # page_reading (gamma/page_reading.py, docs/dev/ai.md "Reading a page"):
    # the pages an account set to Reading, for itself only, `at` when it
    # did. Each account's own: a backup carries none
    # (ws_backup.PRIVATE_TABLES), the rows go with its membership
    # (delete_workspace_prefs) and with the page deleted for good; a page in
    # Recently deleted keeps its rows. Additive: no step
    # (docs/dev/migrations.md rule 2).
    """CREATE TABLE IF NOT EXISTS page_reading (
        user_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        at TEXT NOT NULL,
        PRIMARY KEY (user_id, page_id)
    ) WITHOUT ROWID""",
    # agent_changes (gamma/agent_changes.py, docs/dev/ai.md "Reviewing
    # changes"): each change an agent made here, Gamma AI's in the
    # chat and an MCP connection's, and each change a person made in
    # Reviewing (gamma/change_tracking.py), with what drawing it and taking
    # it back need: `account` the account it was made by or for (users.id),
    # `source` `chat`, `mcp` or `person`, `token_id` the connection
    # (integration_tokens.id; '' for a person's own chat and change),
    # `agent` its stamp then (agents.stamp, JSON; {} for a person's), `tool`
    # and `summary` what it did, `kind` the revert's (ai_revert._PLANS),
    # `block_id` and `page_id` what it changed, `revert` the tool's revert
    # record (JSON: before and after), `kept_at` when it was kept (made so,
    # or accepted), `undone_at` when it was taken back (both '' while it is
    # a suggestion that waits for the page's editors). The newest per
    # account, source and connection only, and none older than
    # agent_changes.KEEP_DAYS, a suggestion excepted. Private to this copy:
    # a backup carries none (ws_backup.PRIVATE_TABLES), and no mirror or
    # Gamma export does. `account`, `source` and `kept_at` came with step
    # 73. The open rows of a page, oldest first, are what it draws and what
    # a person's next change folds into (`idx_agent_changes_open`, partial:
    # a query names its condition as written); the decided ones of an
    # account, source and connection are what the prune keeps the newest
    # of (`idx_agent_changes_bucket`). Additive indexes: no step
    # (docs/dev/migrations.md rule 2). Step 73's `idx_agent_changes_page`
    # (account, page_id) serves no query; dropping it changes a stored
    # shape, so it goes with the next numbered step on this table.
    """CREATE TABLE IF NOT EXISTS agent_changes (
        id TEXT PRIMARY KEY,
        token_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        at TEXT NOT NULL,
        tool TEXT NOT NULL,
        kind TEXT NOT NULL,
        block_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        summary TEXT NOT NULL,
        revert TEXT NOT NULL,
        undone_at TEXT NOT NULL DEFAULT '',
        account TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        kept_at TEXT NOT NULL DEFAULT ''
    ) WITHOUT ROWID""",
    "CREATE INDEX IF NOT EXISTS idx_agent_changes_token ON agent_changes(token_id, at)",
    "CREATE INDEX IF NOT EXISTS idx_agent_changes_page ON agent_changes(account, page_id)",
    "CREATE INDEX IF NOT EXISTS idx_agent_changes_open ON agent_changes(page_id, at) "
    "WHERE kept_at = '' AND undone_at = ''",
    "CREATE INDEX IF NOT EXISTS idx_agent_changes_bucket ON agent_changes(account, source, token_id, at)",
    WORKSPACE_PREFS_SCHEMA,
    *CHATS_SCHEMA,
    *COMPUTER_CHATS_SCHEMA,
    *COMMENTS_SCHEMA,
    *BLOCK_FTS_SCHEMA,
]

# data.db = what the workspace can lose and rebuild: the file may be
# deleted, and everything in it comes back on demand: the cover
# thumbnails, the viewer's PDF manifests, the kept translations below
# (made again by a model, so they cost tokens to come back), the text
# recognized from scanned pages (recognized again by Run OCR, so it
# costs hours of CPU on a long book) and the document text index
# (text_fts, extracted again by the next search), whose tables
# gamma/search/index.py applies itself (index.SCHEMA), since that is where
# an index of an older layout is dropped and made again. Nothing a person
# wrote lives here: the chats, the notes index and the translation
# glossary are in pages.db.
DATA_SCHEMA = [
    # page_snaps = the recents-card cover thumbnails (small JPEG data URLs
    # captured client-side from the rendered viewer), shared by the
    # workspace's members. Too big for the prefs KV, hence their own table
    # + /api/page-snaps. Captured again as the PDF is read.
    "CREATE TABLE IF NOT EXISTS page_snaps (page_id TEXT PRIMARY KEY, img TEXT NOT NULL, at TEXT NOT NULL)",
    # pdf_docs = the viewer's PDF manifests (gamma/pdf_meta.py): a stored
    # file's size, page count and page sizes, computed again when a PDF
    # opens.
    "CREATE TABLE IF NOT EXISTS pdf_docs (doc_id TEXT PRIMARY KEY, bytes INTEGER NOT NULL, "
    "pages INTEGER NOT NULL, dims TEXT NOT NULL, ver INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL)",
    # The kept translations of the PDF translated view and the papers'
    # briefs (gamma/translate_store.py), asked of the model again, at its
    # cost, when they are gone. src: the first 32 hex digits of the SHA-256
    # of the source text as sent (tokens and breaks included) and the stamp
    # of the glossary terms it uses (translate_store.src_hash); brief: made
    # with the paper's brief.
    "CREATE TABLE IF NOT EXISTS pdf_translations (doc_id TEXT NOT NULL, lang TEXT NOT NULL, "
    "model TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL, brief INTEGER NOT NULL DEFAULT 0, "
    "at TEXT NOT NULL, PRIMARY KEY (doc_id, lang, model, src)) WITHOUT ROWID",
    "CREATE TABLE IF NOT EXISTS pdf_translation_briefs (doc_id TEXT NOT NULL, lang TEXT NOT NULL, "
    "model TEXT NOT NULL, brief TEXT NOT NULL, at TEXT NOT NULL, "
    "PRIMARY KEY (doc_id, lang, model)) WITHOUT ROWID",
    # annotation_pictures = the region pictures of highlights and comment
    # threads (gamma/annotations/pictures.py): JPEG bytes by their key, at
    # most 48 MB in all, the oldest `at` going first. Its name until step
    # 3.1 of docs/research/agents-as-participants-plan.md was
    # feedback_pictures, dropped here: its pictures are drawn again when
    # asked for.
    "CREATE TABLE IF NOT EXISTS annotation_pictures (key TEXT PRIMARY KEY, data BLOB NOT NULL, "
    "bytes INTEGER NOT NULL, at TEXT NOT NULL)",
    "DROP TABLE IF EXISTS feedback_pictures",
    # The text recognized from a stored PDF's scanned pages
    # (gamma/pdf_ocr.py), which every PDF text reader reads in place of
    # the file's own layer on the pages it was applied to. pdf_ocr = one
    # row a file (its doc_id): the engines its live pages were read with
    # (" + " between two), the languages and pdf_ocr.VERSION of the last
    # apply, the file's page count, how many of its pages are scans or
    # pictures (NULL: not classified yet) and which (kinds: JSON {"<page>":
    # "scan" | "picture"}, NULL until classified), a counter for display,
    # the stamp the readers' caches key on (new at every applied change, ""
    # before the first), whether an apply's finishing steps (re-index,
    # briefs, quotes) are still to run, when. pdf_ocr_pages = one row a
    # page (1-based): the VERSION and languages it was recognized with,
    # whether a run staged it (0, read by nobody) or it is applied (1,
    # live), whether the page keeps its own text (kept: no words; a scan
    # page's layer, a picture page's own words), the share of the layer's
    # words the recognition read too (NULL: no layer), its words, gzip of
    # {"lines": [[[text, x0, y0, x1, y1], ...], ...]} in 1/10000 of the page
    # as shown, top-left origin, and the engine that read it (the server's
    # Tesseract, or a window's tesseract.js). pdf_ocr_auto = one row a file
    # the automatic recognition of scans with no text considered
    # (gamma/ocr_auto.py): queued, skipped (not such a scan), done or
    # declined (stopped by a person, or its recognized text forgotten),
    # who uploaded it, when.
    "CREATE TABLE IF NOT EXISTS pdf_ocr (doc_id TEXT PRIMARY KEY, engine TEXT NOT NULL, langs TEXT NOT NULL, "
    "ver INTEGER NOT NULL, pages INTEGER NOT NULL, scanned INTEGER, kinds TEXT, rev INTEGER NOT NULL, "
    "stamp TEXT NOT NULL, pending INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS pdf_ocr_pages (doc_id TEXT NOT NULL, page INTEGER NOT NULL, ver INTEGER NOT NULL, "
    "langs TEXT NOT NULL, applied INTEGER NOT NULL DEFAULT 0, kept INTEGER NOT NULL DEFAULT 0, shared REAL, "
    "words BLOB NOT NULL, engine TEXT NOT NULL DEFAULT '', PRIMARY KEY (doc_id, page))",
    "CREATE TABLE IF NOT EXISTS pdf_ocr_auto (doc_id TEXT PRIMARY KEY, state TEXT NOT NULL, by TEXT NOT NULL, "
    "at TEXT NOT NULL)",
]

# Snapshots exist only to cover the (24-entry) recents queue; keep a few
# spares so multi-device merge timing never evicts a still-live cover.
PAGE_SNAPS_CAP = 30


# --- users.db ----------------------------------------------------------------

def users_db_version(conn: sqlite3.Connection) -> int:
    return conn.execute("PRAGMA user_version").fetchone()[0]


def workspace_version(conn: sqlite3.Connection) -> int:
    """A pages.db's own version (WS_VERSION_BASE for one stamped 0)."""
    return conn.execute("PRAGMA user_version").fetchone()[0] or WS_VERSION_BASE


def new_account_id() -> str:
    """A new account's ``users.id``: a random token like a workspace id."""
    return secrets.token_urlsafe(9)


def account_id(conn: sqlite3.Connection, username: str) -> str:
    """The id of the account named ``username``; "" when no account is."""
    row = conn.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()
    return row[0] if row else ""


def delete_shares(conn: sqlite3.Connection, where: str, params) -> tuple[int, list[tuple[str, str, str]]]:
    """Delete the shares ``WHERE where`` together with their invitations
    (``share_users`` and ``pending_share_users``, keyed by token, and the
    e-mail invitations, ``email_invites`` of kind share): they always go
    together, or an invitation is left pointing at a token that no longer
    exists. Returns how many shares went, and the e-mail invitations'
    ``(link_id, invited_by, server_url)`` (``delete_email_invites``), whose
    mailed links the caller withdraws once it committed."""
    for table in ("share_users", "pending_share_users"):
        conn.execute(f"DELETE FROM {table} WHERE token IN (SELECT token FROM shares WHERE {where})", params)
    links = delete_email_invites(conn, f"kind = 'share' AND share_token IN (SELECT token FROM shares WHERE {where})",
                                 params)
    return conn.execute(f"DELETE FROM shares WHERE {where}", params).rowcount, links


def delete_email_invites(conn: sqlite3.Connection, where: str, params) -> list[tuple[str, str, str]]:
    """Delete the invitations by e-mail ``WHERE where`` (gamma/email_invites.py)
    in the caller's transaction, and return their ``(link_id, invited_by,
    server_url)``: the account server still holds their mailed links, each
    under the address it went out with, which the caller withdraws once it
    committed (``email_invites.cancel_links``)."""
    links = conn.execute(f"SELECT link_id, invited_by, server_url FROM email_invites WHERE {where}",
                         params).fetchall()
    conn.execute(f"DELETE FROM email_invites WHERE {where}", params)
    return links


def share_token_workspace(token) -> str | None:
    """The workspace a share token names. A token is ``<workspace id>.<secret>``
    (a workspace id never holds a dot, so the first one splits them), which
    lets a router place share traffic by the prefix alone. None for a token
    of any other shape, a link minted before schema version 32 among them."""
    if not isinstance(token, str):
        return None
    ws, dot, secret = token.partition(".")
    return ws if dot and secret and _WS_ID_RE.fullmatch(ws) else None


def account_name(conn: sqlite3.Connection, user_id: str) -> str:
    """The username of the account ``user_id``; "" when there is none (a
    deleted account, an actor that is no account)."""
    row = conn.execute("SELECT username FROM users WHERE id = ?", (user_id,)).fetchone()
    return row[0] if row else ""


def account_names(conn: sqlite3.Connection, user_ids) -> dict[str, str]:
    """``{id: username}`` for the accounts among ``user_ids``, in one query:
    ``account_name`` for a list that shows people."""
    wanted = sorted({u for u in user_ids if u})
    if not wanted:
        return {}
    marks = ",".join("?" * len(wanted))
    return dict(conn.execute(f"SELECT id, username FROM users WHERE id IN ({marks})", wanted).fetchall())


# --- connections -------------------------------------------------------------
#
# A ``with connect_*()`` block borrows a connection from a cache kept per
# thread and database file and hands it back at its end, so the WAL check,
# the pragmas, the schema statements and the SQL functions run once per
# connection instead of once per request (about 2 ms on Windows). A sqlite3
# connection is used by one thread at a time, and the threads that open
# them (AnyIO's worker threads, the background passes) go from one request
# or round to the next. docs/dev/user_db.md "Connections".

CACHE_FILES_PER_THREAD = 8   # idle connections a thread keeps; the least recently used goes first
CACHE_MAX_IDLE = 128         # idle connections in the process; each holds its file and WAL open
CACHE_IDLE_S = 120           # an idle connection unused this long is closed
# Set on every connection as it opens. The page cache, in KiB: twice
# SQLite's default, so at most CACHE_MAX_IDLE x 4 MiB idle, and far less in
# practice: it holds only pages read since the file last changed (a write
# by another connection empties it) and pages.db's reads come from the
# memory map instead.
CACHE_KIB = 4096
MMAP_BYTES = 256 << 20          # pages.db only: address space, not memory; the OS pages the file in
JOURNAL_SIZE_LIMIT = 64 << 20   # what a WAL is cut back to when it starts over


class Connection(sqlite3.Connection):
    """What the ``connect_*`` helpers return. Its ``with`` block commits (or
    rolls back on an exception) and then hands the connection back to the
    cache in the state a fresh one has: its cursors closed (an unfinished
    SELECT would hold its read snapshot into the next block, and keep a
    checkpoint from finishing), ``row_factory`` and the progress handler
    reset. One still in a transaction, with a database attached, not in WAL
    mode or flagged by ``close_workspace_connections`` is closed instead.
    Never use a connection after its ``with`` block. ``close()`` closes it
    for good, past the cache (the startup pass opens every workspace that
    way); one taken without ``with`` is closed by its owner. ``ws`` names
    the workspace whose database it is ("" for users.db and vaults.db), for
    writers that reach the workspace's files through the connection (the
    ink merge in gamma/ops.py)."""

    ws = ""
    _path = ""
    _file = None        # (st_dev, st_ino) of the file it opened
    _owner = None       # weakref of the _ThreadConnections it goes back to; None: closed at its end
    _cacheable = False  # in WAL mode: one in rollback mode is closed, so that a later one may switch the file
    _doomed = False     # closed at the end of its block (close_workspace_connections)
    _depth = 0          # nested ``with conn:`` blocks; the outermost one hands it back
    _released = 0.0

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._cursors = weakref.WeakSet()

    def cursor(self, factory=sqlite3.Cursor):
        cur = super().cursor(factory)
        self._cursors.add(cur)
        return cur

    def execute(self, sql, parameters=(), /):
        return self.cursor().execute(sql, parameters)

    def executemany(self, sql, parameters, /):
        return self.cursor().executemany(sql, parameters)

    def executescript(self, script, /):
        return self.cursor().executescript(script)

    def __enter__(self):
        self._depth += 1
        return self

    def __exit__(self, exc_type, exc, tb):
        try:
            return super().__exit__(exc_type, exc, tb)
        finally:
            self._depth = max(self._depth - 1, 0)
            if not self._depth:
                _release(self)

    def close(self):
        _forget(self)
        super().close()

    def _same_file(self) -> bool:
        try:
            st = os.stat(self._path)
        except OSError:
            return False
        return (st.st_dev, st.st_ino) == self._file

    def _clean(self) -> bool:
        """Back to a fresh connection's state; whether it may be cached."""
        try:
            for cur in list(self._cursors):
                cur.close()
            self.row_factory = None
            self.set_progress_handler(None, 0)
            if self.in_transaction or not self._cacheable:
                return False
            attached = sqlite3.Connection.execute(self, "PRAGMA database_list").fetchall()
            return all(row[1] in ("main", "temp") for row in attached)
        except sqlite3.Error:
            return False


class _ThreadConnections:
    """One thread's part of the cache: ``idle`` (path → connection, the
    least recently used first) and ``out`` (path → weakref of the
    connection one of the thread's ``with`` blocks holds)."""

    __slots__ = ("idle", "out", "__weakref__")

    def __init__(self):
        self.idle = {}
        self.out = {}

    def __del__(self):
        # The thread ended, and nothing takes its idle connections again:
        # the next pass closes them (``_expire``). A finalizer may run
        # anywhere, so it takes no lock.
        try:
            _orphaned.extend(self.idle.values())
        except Exception:  # noqa: BLE001 — interpreter shutdown
            pass


_lock = threading.Lock()
_local = threading.local()
_idle: "OrderedDict[int, Connection]" = OrderedDict()  # every idle connection, by id, in release order
_out = weakref.WeakSet()  # the cached connections ``with`` blocks hold now
_orphaned = deque()       # idle connections of threads that ended


def _thread_connections() -> _ThreadConnections:
    try:
        return _local.mine
    except AttributeError:
        _local.mine = mine = _ThreadConnections()
        return mine


def _cached(path: str, ws: str, open_db, *args) -> Connection:
    """A connection to ``path``: the thread's idle one when it has one and
    the file at the path is still the one it opened, else a new one,
    ``open_db(path, ws, *args)``. A block that opens the same file while
    the thread's cached connection to it is in a ``with`` block (a helper
    called inside one) gets a connection of its own, closed at its end:
    sharing one would let the inner block's commit end the outer block's
    transaction, and its rollback undo it."""
    mine = _thread_connections()
    stale = []
    with _lock:
        held = mine.out.get(path)
        nested = held is not None and held() is not None
        conn = None if nested else mine.idle.pop(path, None)
        if conn is not None:
            _idle.pop(id(conn), None)
            _check_out(mine, conn)
        _expire(time.monotonic(), stale)
    _close_all(stale)
    if conn is not None and not conn._same_file():
        conn.close()  # the file was replaced or removed behind it
        conn = None
    if conn is None:
        conn = open_db(path, ws, *args)
        if not nested:
            conn._owner = weakref.ref(mine)
            with _lock:
                _check_out(mine, conn)
    return conn


def _check_out(mine: _ThreadConnections, conn: Connection) -> None:
    mine.out[conn._path] = weakref.ref(conn)
    _out.add(conn)


def _check_in(owner: _ThreadConnections | None, conn: Connection) -> None:
    """Under the lock: undo ``_check_out``."""
    _out.discard(conn)
    held = owner.out.get(conn._path) if owner is not None else None
    if held is not None and held() is conn:
        del owner.out[conn._path]


def _thread_of(conn: Connection) -> _ThreadConnections | None:
    """The thread's part of the cache the connection goes back to; None for
    one closed at the end of its block, or whose thread ended."""
    return conn._owner() if conn._owner is not None else None


def _release(conn: Connection) -> None:
    """The end of a connection's ``with`` block: back to its thread's idle
    connections, or closed."""
    owner = _thread_of(conn)
    keep = owner is not None and not conn._doomed and conn._clean()
    stale = []
    with _lock:
        _check_in(owner, conn)
        if keep and not conn._doomed and conn._path not in owner.idle:
            conn._released = time.monotonic()
            owner.idle[conn._path] = conn
            _idle[id(conn)] = conn
            while len(owner.idle) > CACHE_FILES_PER_THREAD:
                stale.append(_drop_idle(next(iter(owner.idle.values()))))
            _expire(conn._released, stale)
        else:
            stale.append(conn)
    _close_all(stale)


def _forget(conn: Connection) -> None:
    """``close()``: the cache lets go of the connection."""
    with _lock:
        _check_in(_thread_of(conn), conn)
        _drop_idle(conn)


def _drop_idle(conn: Connection) -> Connection:
    """Under the lock: take an idle connection out of the cache."""
    _idle.pop(id(conn), None)
    owner = _thread_of(conn)
    if owner is not None and owner.idle.get(conn._path) is conn:
        del owner.idle[conn._path]
    return conn


def _expire(now: float, stale: list) -> None:
    """Under the lock: move what is due to close into ``stale`` — the idle
    connections of threads that ended, those idle CACHE_IDLE_S, and the
    oldest past CACHE_MAX_IDLE."""
    while _orphaned:
        conn = _orphaned.popleft()
        if _idle.pop(id(conn), None) is conn:
            stale.append(conn)
    while _idle:
        conn = next(iter(_idle.values()))
        if len(_idle) <= CACHE_MAX_IDLE and now - conn._released < CACHE_IDLE_S:
            break
        stale.append(_drop_idle(conn))


def _close_all(conns) -> None:
    for conn in conns:
        try:
            sqlite3.Connection.close(conn)
        except sqlite3.Error:
            pass  # closing never fails the request that happens to do it


def close_workspace_connections(ws: str) -> None:
    """Before a workspace's databases are removed, moved or replaced: close
    every idle cached connection to them, whichever thread's, and flag the
    ones in a ``with`` block now to close at its end. On Windows an open
    handle keeps the directory from being renamed or deleted; elsewhere a
    cached connection would go on reading the old file."""
    try:
        folder = str(ws_dir(ws))
    except ValueError:
        return  # no workspace id: nothing of it is cached
    _close_where(lambda conn: os.path.dirname(conn._path) == folder)


def close_connections() -> None:
    """``close_workspace_connections`` for every database, users.db
    included: before a server backup's files are copied back
    (``backups.restore``), and at exit."""
    _close_where(lambda conn: True)


def _close_where(match) -> None:
    stale = []
    with _lock:
        for conn in list(_idle.values()):
            if match(conn):
                stale.append(_drop_idle(conn))
        for conn in list(_out):
            if match(conn):
                conn._doomed = True
    _close_all(stale)


def evict_idle() -> int:
    """Close the idle connections due to go (``_expire``); how many. Every
    acquire does it too; the maintenance tick (gamma/db_maintenance.py)
    runs it for a server gone quiet."""
    stale = []
    with _lock:
        _expire(time.monotonic(), stale)
    _close_all(stale)
    return len(stale)


def cached_files() -> list[tuple[str, str]]:
    """``(path, ws)`` of every database the cache holds a connection to,
    idle or in a ``with`` block, sorted; ``ws`` is "" for users.db and
    vaults.db."""
    with _lock:
        conns = [*_idle.values(), *_out]
    return sorted({(conn._path, conn.ws) for conn in conns})


atexit.register(close_connections)


def _new_connection(path: str, ws: str) -> Connection:
    """A connection for the cache, with the busy timeout. Opened with
    ``check_same_thread=False`` so that ``close_workspace_connections`` may
    close another thread's idle one; each is still used by one thread at a
    time."""
    conn = sqlite3.connect(path, timeout=BUSY_TIMEOUT_S, factory=Connection, check_same_thread=False)
    conn.ws, conn._path = ws, path
    return conn


def _settle(conn: Connection, *, mmap: bool = False) -> None:
    """A new connection's settings: WAL (``_wal``; only a connection in WAL
    mode is cached), the page cache (CACHE_KIB), temp tables in memory, the
    WAL cut back to JOURNAL_SIZE_LIMIT when it starts over, and for pages.db
    reads through a memory map (MMAP_BYTES)."""
    conn._cacheable = _wal(conn) == "wal"
    conn.execute(f"PRAGMA cache_size = -{CACHE_KIB}")
    conn.execute("PRAGMA temp_store = MEMORY")
    conn.execute(f"PRAGMA journal_size_limit = {JOURNAL_SIZE_LIMIT}")
    if mmap:
        conn.execute(f"PRAGMA mmap_size = {MMAP_BYTES}")


def _opened(conn: Connection) -> Connection:
    """Note which file a new connection opened, for the cache's check that
    the path still names it."""
    st = os.stat(conn._path)
    conn._file = (st.st_dev, st.st_ino)
    return conn


def _wal(conn: sqlite3.Connection) -> str:
    """WAL journal mode, as every Gamma database uses (readers never wait on
    a writer, nor a writer on readers), with the sync level WAL makes safe;
    returns the mode the connection works in. Backups copy the files with
    the sqlite backup API, which is WAL-safe. The mode is stored in the
    file, so usually this only reads it. A file still in rollback mode
    (created before WAL, or copied in) is switched, but the switch needs the
    file to itself: while another connection has it open, SQLite answers
    "database is locked" at once, without waiting. So the switch is tried
    without waiting, and a connection that cannot switch works in the file's
    current mode (and is closed at the end of its block rather than cached,
    so a later one tries again). The startup pass and
    ``seed.create_workspace_files`` switch every file while nobody else has
    it open."""
    mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
    if mode != "wal":
        conn.execute("PRAGMA busy_timeout = 0")
        try:
            mode = conn.execute("PRAGMA journal_mode=WAL").fetchone()[0]
        except sqlite3.OperationalError as e:
            if "locked" not in str(e):
                raise
        finally:
            conn.execute(f"PRAGMA busy_timeout = {BUSY_TIMEOUT_S * 1000}")
    if mode == "wal":
        conn.execute("PRAGMA synchronous=NORMAL")
    return mode


def connect_vaults_db() -> Connection:
    """vaults.db, created when it does not exist yet: WAL mode and the busy
    timeout like the others, its statements (``VAULTS_SCHEMA``) applied when
    a connection opens. Only where ``config.folder_links_enabled``: a server
    that keeps no links never makes the file, and every caller asks first."""
    return _cached(str(VAULTS_DB), "", _open_vaults_db)


def _open_vaults_db(path: str, ws: str) -> Connection:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = _new_connection(path, ws)
    try:
        _settle(conn)
        for stmt in VAULTS_SCHEMA:
            conn.execute(stmt)
        conn.commit()
        return _opened(conn)
    except BaseException:
        conn.close()
        raise


def connect_users_db() -> Connection:
    """The global users.db, created at SCHEMA_VERSION when it does not exist
    yet. An existing file behind SCHEMA_VERSION raises ``SchemaOutdated`` —
    the migration runner (gamma/migrations.py) is the only code that touches
    an old-shape users.db, so nothing can ever read or write it with the
    wrong assumptions. WAL mode and the busy timeout, like the workspace
    databases. The thread's cached connection when it has one: the check
    and the schema statements ran when it opened (``Connection``)."""
    return _cached(str(USERS_DB), "", _open_users_db)


def _open_users_db(path: str, ws: str) -> Connection:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = _new_connection(path, ws)
    try:
        has_users = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").fetchone()
        version = users_db_version(conn)
        if has_users and version < SCHEMA_VERSION:
            raise SchemaOutdated(
                f"the data directory is at schema version {version}, this Gamma expects "
                f"{SCHEMA_VERSION} — run `python manage.py migrate` (the server does so at startup)")
        _settle(conn)
        for stmt in USERS_SCHEMA:
            conn.execute(stmt)
        if not has_users:
            conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
        conn.commit()
        return _opened(conn)
    except BaseException:
        conn.close()
        raise


# Prefs that follow the account regardless of workspace (users.db
# ``user_prefs``, workspace_id ''): the AI provider entries, the model each
# task uses, the translation engine keys (gamma/translate_engines.py), and
# the preference profile. Everything else is per account + workspace, because
# the value names that workspace's pages (open tabs, recents, reading
# positions), and lives with the workspace: ``workspace_prefs`` in its
# pages.db.
PROFILE_PREF_KEY = "profile"
# gamma/cloud_sync.py: the profile as this server and Gamma Cloud last agreed
# on it, the base of the next three-way merge. Never served by /api/prefs.
PROFILE_BASE_PREF_KEY = "profile-base"
NOTICES_SEEN_PREF_KEY = "notices-seen"  # gamma/notices.py: {notice id: fingerprint seen}
CLAUDE_ACCOUNT_PREF_KEY = "claude-account-linked"  # boolean only; the worker owns credentials
USER_PREF_KEYS = frozenset({"ai-settings", "translate-engines", "search-services", CLAUDE_ACCOUNT_PREF_KEY,
                            PROFILE_PREF_KEY, PROFILE_BASE_PREF_KEY, NOTICES_SEEN_PREF_KEY,
                            # gamma/zotero_account.py PREF_KEY: the connected
                            # Zotero account, its API key sealed; never served
                            # by /api/prefs, never in the synced profile.
                            "zotero-account",
                            # gamma/skills.py PREF_KEY: the account's own
                            # skills; only routers/skills.py reads or writes
                            # it, never synced to Gamma Cloud.
                            "skills",
                            # gamma/ai_roles.py AI_MODELS_PREF_KEY: the
                            # model each task uses and the favorites; only
                            # /api/ai/models/roles and /import write it,
                            # never synced to Gamma Cloud.
                            "ai-models",
                            # gamma/agent_changes.py REVIEW_PREF_KEY: true
                            # while the account reviews its agents' changes
                            # (Reviewing), else Editing; read and written
                            # through /api/prefs, never synced to Gamma Cloud
                            # (the suggestions are this server's).
                            "ai-review"})


def pref_scope(key: str, ws: str) -> str:
    """The workspace a pref is kept in: '' for an account-wide key (and for
    a call that names no workspace), else ``ws``."""
    return "" if key in USER_PREF_KEYS else (ws or "")


# Each store's upsert, (user_id, key, value, updated_at) in; last write wins.
_UPSERT_PREF = {
    "user_prefs": "INSERT INTO user_prefs (user_id, workspace_id, key, value, updated_at) VALUES (?, '', ?, ?, ?) "
                  "ON CONFLICT(user_id, workspace_id, key) DO UPDATE SET value = excluded.value, "
                  "updated_at = excluded.updated_at",
    "workspace_prefs": "INSERT INTO workspace_prefs (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) "
                       "ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, "
                       "updated_at = excluded.updated_at",
}


def _pref_store(key: str, ws: str) -> tuple[Connection, str, str]:
    """Where a pref is kept: ``(connection, table, row filter)``, the filter
    taking ``(user_id, key)``. A workspace-scoped key with a workspace: that
    workspace's pages.db, ``workspace_prefs``; otherwise users.db,
    ``user_prefs`` under workspace ''. Open it with ``with`` at once."""
    scope = pref_scope(key, ws)
    if scope:
        return connect_pages_db(scope), "workspace_prefs", "user_id = ? AND key = ?"
    return connect_users_db(), "user_prefs", "user_id = ? AND workspace_id = '' AND key = ?"


# The pref helpers below take the account's id (``users.id``) and branch on
# pref_scope: users.db for the account-wide keys, the workspace's pages.db
# for the others.

def get_pref(user_id: str, key: str, ws: str = ""):
    """(value, updated_at) from the account's prefs, or (None, "") when unset."""
    conn, table, row_of = _pref_store(key, ws)
    with conn as db:
        row = db.execute(f"SELECT value, updated_at FROM {table} WHERE {row_of}", (user_id, key)).fetchone()
    if not row:
        return None, ""
    try:
        return json.loads(row[0]), row[1]
    except ValueError:
        return None, ""


def set_pref(user_id: str, key: str, value, ws: str = "", *, updated_at: str | None = None) -> str:
    """Store a pref (last write wins); returns the updated_at in effect.

    Without ``updated_at`` this is a change made here, stamped now. The
    profile's stamp never goes back: one at or before the stored stamp
    becomes that plus a millisecond, so an edit right after a pull from a
    clock that runs ahead still counts as newer. A profile change of an
    account linked to Gamma Cloud is then pushed there (gamma/cloud_sync.py).
    With ``updated_at`` it is a copy synced from elsewhere: written only
    when newer than the stored one, and never pushed back."""
    conn, table, row_of = _pref_store(key, ws)
    with conn as db:
        if updated_at is None:
            stamp = page_now()
            if key == PROFILE_PREF_KEY:
                db.execute("BEGIN IMMEDIATE")  # the stamp read and the write as one step
                row = db.execute(f"SELECT updated_at FROM {table} WHERE {row_of}", (user_id, key)).fetchone()
                stamp = stamp_after(row[0] if row else "")
            db.execute(_UPSERT_PREF[table], (user_id, key, json.dumps(value), stamp))
        else:
            db.execute(_UPSERT_PREF[table] + f" WHERE excluded.updated_at > {table}.updated_at",
                       (user_id, key, json.dumps(value), updated_at))
            stamp = db.execute(f"SELECT updated_at FROM {table} WHERE {row_of}", (user_id, key)).fetchone()[0]
        db.commit()
    if updated_at is None and key == PROFILE_PREF_KEY:
        from . import cloud_sync  # local: cloud_sync imports this module
        cloud_sync.profile_changed(user_id)
    return stamp


def update_pref(user_id: str, key: str, change, ws: str = ""):
    """Read-modify-write one pref in one write transaction, so two edits of
    one value (a provider added in one tab while another tab's sign-in
    stores its tokens) never undo each other, as a get_pref + set_pref pair
    can. ``change`` gets the stored value (None when unset or unreadable)
    and returns the value to store; an exception from it aborts with nothing
    written. An unchanged value is not written. Returns the value in
    effect. Not for the profile: its stamp and cloud push are set_pref's."""
    conn, table, row_of = _pref_store(key, ws)
    with conn as db:
        db.execute("BEGIN IMMEDIATE")  # the write lock before the read
        row = db.execute(f"SELECT value FROM {table} WHERE {row_of}", (user_id, key)).fetchone()
        try:
            value = json.loads(row[0]) if row else None
        except ValueError:
            value = None
        new = change(value)  # may edit ``value`` in place: compare as stored
        text = json.dumps(new)
        if not row or text != row[0]:
            db.execute(_UPSERT_PREF[table], (user_id, key, text, page_now()))
        db.commit()
    return new


def restamp_pref(user_id: str, key: str, old: str, new: str, ws: str = "") -> bool:
    """Move a pref's version from ``old`` to ``new`` without touching its
    value, only while it is still at ``old`` (a change made meanwhile wins).
    The cloud sync does this when the account server stored a pushed value
    under another time (its own clock, millisecond precision)."""
    conn, table, row_of = _pref_store(key, ws)
    with conn as db:
        cur = db.execute(f"UPDATE {table} SET updated_at = ? WHERE {row_of} AND updated_at = ?",
                         (new, user_id, key, old))
        db.commit()
    return bool(cur.rowcount)


def delete_workspace_prefs(ws: str, user_id: str) -> int:
    """Delete the account's prefs kept in the workspace (``workspace_prefs``),
    the pages it follows there (``page_follows``) and set to Reading
    (``page_reading``), and its conversations with the agent on this
    computer (``computer_chats``, its alone, and their turns run on
    another, ``computer_chat_runs``): its membership ended, or the account
    is deleted. Returns how many prefs went; a workspace without a pages.db
    has none (none is created)."""
    if not os.path.isfile(ws_db_path(ws, "pages.db")):
        return 0
    with connect_pages_db(ws) as db:
        db.execute("DELETE FROM page_follows WHERE user_id = ?", (user_id,))
        db.execute("DELETE FROM page_reading WHERE user_id = ?", (user_id,))
        db.execute("DELETE FROM computer_chats WHERE user_id = ?", (user_id,))
        db.execute("DELETE FROM computer_chat_runs WHERE user_id = ?", (user_id,))
        return db.execute("DELETE FROM workspace_prefs WHERE user_id = ?", (user_id,)).rowcount


def stamp_after(stored: str) -> str:
    """A version stamp that never goes back: ``page_now()``, or ``stored``
    plus one millisecond when the clock has not passed it (a pull from a
    clock that runs ahead, two writes in one tick). The profile's stamp and
    a chat's version (routers/chats.py)."""
    stamp = page_now()
    if not stored or stored < stamp:
        return stamp
    t = parse_stamp(stored)
    if t is None:
        return stamp
    return format_stamp((t + timedelta(milliseconds=1)).astimezone(timezone.utc))


# The preference profile: every account-scoped setting of the web app in one
# JSON object keyed by preference name (frontend/src/app/prefDefs.js declares
# which). Opaque to the server; it never holds secrets — the AI provider
# entries keep their own key.

def get_profile(user_id: str) -> tuple[dict, str]:
    """(profile, updated_at); ({}, "") when the account has none yet."""
    value, updated_at = get_pref(user_id, PROFILE_PREF_KEY)
    return (value if isinstance(value, dict) else {}), updated_at


def set_profile(user_id: str, value: dict, *, updated_at: str | None = None) -> str:
    """Replace the account's profile (last write wins); returns updated_at.
    ``updated_at`` marks a copy synced from Gamma Cloud (see set_pref)."""
    if not isinstance(value, dict):
        raise ValueError("a profile is a JSON object")
    return set_pref(user_id, PROFILE_PREF_KEY, value, updated_at=updated_at)


def replace_profile_if(user_id: str, value: dict, old: str, new: str) -> bool:
    """Store ``value`` under ``new`` only while the profile is still at
    ``old`` ("" = none stored yet): the cloud sync's write, which loses to a
    change made meanwhile. Never pushes back."""
    with connect_users_db() as db:
        if old:
            cur = db.execute("UPDATE user_prefs SET value = ?, updated_at = ? WHERE user_id = ? AND workspace_id = '' "
                             "AND key = ? AND updated_at = ?", (json.dumps(value), new, user_id, PROFILE_PREF_KEY, old))
        else:
            cur = db.execute("INSERT OR IGNORE INTO user_prefs (user_id, workspace_id, key, value, updated_at) "
                             "VALUES (?, '', ?, ?, ?)", (user_id, PROFILE_PREF_KEY, json.dumps(value), new))
        db.commit()
    return bool(cur.rowcount)


def patch_profile(user_id: str, changes: dict) -> tuple[dict, str]:
    """Set the preferences in ``changes`` and keep every other entry as
    stored: how a browser saves, so its stale copy of a preference it did not
    touch never undoes one synced from elsewhere. A change made here (pushed
    like set_profile's). Returns (profile, updated_at)."""
    for _ in range(5):  # another write landed between the read and this one: read again
        value, at = get_profile(user_id)
        merged = {**value, **changes}
        stamp = stamp_after(at)
        if replace_profile_if(user_id, merged, at, stamp):
            break
    else:  # an unreadable stored row: replace it
        return merged, set_profile(user_id, merged)
    from . import cloud_sync  # local: cloud_sync imports this module
    cloud_sync.profile_changed(user_id)
    return merged, stamp


# --- workspace files ---------------------------------------------------------

def ws_dir(ws: str) -> Path:
    return WORKSPACES_DIR / safe_ws_id(ws)


def workspace_ids() -> list[str]:
    """The workspaces on disk, sorted: every directory under workspaces/
    whether or not users.db still names it (an orphaned directory, one being
    deleted). A name ``safe_ws_id`` refuses is no workspace and is left
    out."""
    if not WORKSPACES_DIR.is_dir():
        return []
    return sorted(d.name for d in WORKSPACES_DIR.iterdir() if d.is_dir() and _WS_ID_RE.match(d.name))


def ws_db_path(ws: str, db_name: str) -> str:
    return str(ws_dir(ws) / db_name)


def ws_uploads_dir(ws: str) -> Path:
    return ws_dir(ws) / "uploads"



def register_functions(conn: sqlite3.Connection) -> None:
    """The SQL functions a pages.db's schema calls: ``textnorm(text)``, the
    search form of a text (gamma/textnorm.py ``normalize_text``), in the
    notes index's view and triggers (BLOCK_FTS_SCHEMA). A connection that
    writes a pages.db's blocks or reads its notes index needs them:
    ``connect_pages_db`` registers them, and so does every raw
    ``sqlite3.connect`` that does either (a backup copy, a migration step,
    an export). Without them such a write fails ("no such function:
    textnorm") instead of leaving the index behind."""
    conn.create_function("textnorm", 1, normalize_text, deterministic=True)


def _open_ws_db(path: str, ws: str, schema, pages: bool) -> Connection:
    """A new connection to a workspace's pages.db (``pages``) or data.db:
    its settings (``_settle``); for pages.db the SQL functions and, when
    its version is behind, the workspace's pending migration steps
    (``migrations.upgrade_workspace``, which raises ``MigrationError`` when
    one fails); then the schema statements, which describe the shape the
    steps lead to. Once per connection, so a request pays nothing for the
    version check."""
    conn = _new_connection(path, ws)
    try:
        _settle(conn, mmap=pages)
        if pages:
            register_functions(conn)
            if workspace_version(conn) < SCHEMA_VERSION:
                from . import migrations  # local: migrations imports this module
                migrations.upgrade_workspace(conn)
        for stmt in schema:
            conn.execute(stmt)
        return _opened(conn)
    except BaseException:
        conn.close()  # a locked or damaged file: never leave the handle open
        raise


def connect_pages_db(ws: str) -> Connection:
    """THE way to open a workspace's pages.db. WAL mode (``_wal``), a busy
    timeout instead of an instant "database is locked", the SQL functions
    its schema calls (``register_functions``), the workspace's pending
    migration steps and the schema statements (cheap no-ops once applied),
    all when the connection opens: the thread's cached one when it has one
    (``Connection``)."""
    return _cached(ws_db_path(ws, "pages.db"), ws, _open_ws_db, PAGES_SCHEMA, True)


def connect_data_db(ws: str) -> Connection:
    """THE way to open a workspace's data.db: WAL mode, the busy timeout and
    the schema statements (``DATA_SCHEMA``), like pages.db. The document
    text index adds its own tables (gamma/search/index.py)."""
    return _cached(ws_db_path(ws, "data.db"), ws, _open_ws_db, DATA_SCHEMA, False)


def get_page_snaps(ws: str, after: str = "") -> dict:
    """{page_id: {img, at}} — optionally only entries newer than `after`."""
    with connect_data_db(ws) as db:
        rows = db.execute(
            "SELECT page_id, img, at FROM page_snaps WHERE at > ? ORDER BY at DESC",
            (after or "",),
        ).fetchall()
    return {pid: {"img": img, "at": at} for pid, img, at in rows}


def set_page_snap(ws: str, page_id: str, img: str, at: str = "") -> str:
    """Store a snapshot (newest `at` wins) and prune past the cap; returns the stored at."""
    at = at or page_now()
    with connect_data_db(ws) as db:
        db.execute("BEGIN IMMEDIATE")  # compare and write as one step: the newest capture wins
        row = db.execute("SELECT at FROM page_snaps WHERE page_id = ?", (page_id,)).fetchone()
        if row and row[0] >= at:
            return row[0]  # a newer capture (another device) already landed
        db.execute(
            "INSERT INTO page_snaps (page_id, img, at) VALUES (?, ?, ?) "
            "ON CONFLICT(page_id) DO UPDATE SET img = excluded.img, at = excluded.at",
            (page_id, img, at),
        )
        db.execute(
            "DELETE FROM page_snaps WHERE page_id NOT IN "
            "(SELECT page_id FROM page_snaps ORDER BY at DESC LIMIT ?)",
            (PAGE_SNAPS_CAP,),
        )
        db.commit()
    return at


def delete_page_snap(ws: str, page_id: str):
    with connect_data_db(ws) as db:
        db.execute("DELETE FROM page_snaps WHERE page_id = ?", (page_id,))
        db.commit()
