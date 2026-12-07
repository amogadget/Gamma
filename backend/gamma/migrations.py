"""Versioned upgrades of the data directory.

Two stamps, one number. ``PRAGMA user_version`` of ``users.db`` is the data
directory's schema version (``db.SCHEMA_VERSION`` is what this code
expects); each workspace's ``pages.db`` has its own, the newest step whose
per-workspace part has run on it (``db.workspace_version``: a file stamped
0 is at ``db.WS_VERSION_BASE``). A release that changes stored shapes ships
a numbered step here and bumps the constant; the step is the whole change —
moved files, rebuilt tables, rewritten rows — and ``db.py``'s ``CREATE
TABLE`` statements always describe the CURRENT shape, so nothing is
patched lazily on a read.

A step has a global part (``STEPS``: a function of the users.db
connection, run at startup) and/or, from version 34 on, a workspace part
(``WORKSPACE_STEPS``: a function of one workspace's files, run on each
workspace when it is first opened after the upgrade, ``upgrade_workspace``;
in a background walk after startup, ``warm``; by ``manage.py migrate``; and
on a restored backup's copy). Steps up to the base walk every workspace
themselves (``_each_pages_db``).

The rules that keep this safe and small:

- **Runs before anything else.** ``ensure_current()`` is the first thing
  the server does at startup (and ``python manage.py migrate`` by hand). A
  data directory AHEAD of the binary, or below ``MIN_UPGRADABLE``, is
  refused: the server then serves one page saying what to run instead
  (``guidance()``, gamma/app.py), and an older Gamma never opens files it
  does not understand.
- **Backup first.** Before an upgrade changes anything users.db — and
  every workspace's databases when a pending step walks them — is
  snapshotted with the SQLite backup API into ``backups/<time>-v<N>/``
  (``gamma/backups.py``; uploads are never copied — steps move them, never
  rewrite them; step 41 is the one exception, writing a new
  content-addressed file beside each stroke file it converts). A
  workspace's own steps copy its two databases into that
  snapshot first (``workspaces/<id>/``). An upgrade that does not finish
  keeps that snapshot named in ``backups/upgrade.json`` and every retry
  reuses it, so a restart loop neither piles up copies nor rotates the
  clean one out. Once an upgrade finishes, only the newest
  ``backups.KEEP_BACKUPS`` automatic snapshots are kept; hand-made ones are
  never pruned.
- **One step, one stamp.** Steps run in order; the version is stamped after
  each one (in users.db for a global part, in the pages.db for a workspace
  part), so an interrupted upgrade resumes at the step that did not
  finish. Every step is written to be re-runnable (it checks what it is
  about to do).
- **Nothing piles up.** A step is kept only while ``MIN_UPGRADABLE`` is
  below it. Raising ``MIN_UPGRADABLE`` (a release or two later) deletes the
  older steps; a data directory that old must first run a release that
  still has them (the refusal says which). Content normalization of
  per-workspace files (``gamma/normalize.py``) is not a step: it also runs
  on backup restore, because a backup can be older than any step.

Docs: docs/dev/migrations.md.
"""

import json
import re
import shutil
import sqlite3
import threading
import time
from contextlib import closing, contextmanager, nullcontext
from pathlib import Path

from . import backups, bibtex, bibtex_keys, bibtex_parse, config, meta_fields, names, version
from .blocks_store import FOLDERS, folder_by_path
from .colors import normalize_color
from .db import (BUSY_TIMEOUT_S, SCHEMA_VERSION, USERS_SCHEMA, WORKSPACE_PREFS_SCHEMA, WS_VERSION_BASE,
                 connect_pages_db, connect_users_db, new_account_id, page_now, register_functions, safe_ws_id,
                 users_db_version,
                 workspace_ids, workspace_version, ws_dir)
from .logbuf import log
from .normalize import (block_columns, block_fts, folder_blocks, highlight_shape, normalize_data_db, page_changes,
                        page_documents, page_ops_batch_id, pages_db_chats)

# The lowest version this release upgrades from: a data directory at it
# has had the steps up to it, and this release carries the steps after it
# (docs/dev/migrations.md "Nothing piles up"). One below it must first run
# UPGRADE_VIA, the newest release that still carries the deleted steps.
MIN_UPGRADABLE = 19
UPGRADE_VIA = {
    "image": "ghcr.io/tim4431/gamma:sha-8708ebb",  # the server image built from that release
    "release": "the Gamma release of 2026-10-01",
    "schema": 24,                                   # what it brings a data directory to
}


class MigrationError(RuntimeError):
    """The data directory cannot be brought to SCHEMA_VERSION by this
    process: a step failed (``step``, ``snapshot``), or one of the two
    refusals below. With ``workspace``, one workspace's own steps failed as
    it opened (``upgrade_workspace``): that workspace is not served, every
    other one is. ``guidance()`` turns any of them into what the person
    should do."""

    step = ""
    snapshot = ""
    version: int | None = None
    workspace = ""


class NewerDataError(MigrationError):
    """The data directory was written by a newer Gamma."""


class TooOldDataError(MigrationError):
    """The data directory predates MIN_UPGRADABLE."""


# --- inspection ---------------------------------------------------------------

def data_version() -> int | None:
    """The data directory's schema version; None when it has no users.db yet
    (a fresh install — ``db.connect_users_db`` creates it at SCHEMA_VERSION)."""
    if not config.USERS_DB.exists():
        return None
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        has_users = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").fetchone()
        if not has_users:
            return None
        return users_db_version(conn)


def pending_steps(version: int) -> list:
    """The global steps a data directory at ``version`` has still to run."""
    return [(v, name, fn) for v, name, fn in STEPS if v > version]


def workspace_steps_after(version: int) -> list:
    """The workspace steps a pages.db at ``version`` has still to run."""
    return [(v, name, fn) for v, name, fn in WORKSPACE_STEPS if v > version]


def _newest_step() -> int:
    """The version the steps lead to (SCHEMA_VERSION, as the bump rule
    keeps it)."""
    return max(v for v, _, _ in STEPS + WORKSPACE_STEPS)


def workspace_format() -> int:
    """The shape of what a workspace's files hold: the newest step with a
    workspace part (WS_VERSION_BASE below them). Two servers keeping copies
    of one workspace in step must agree on it (gamma/sync_engine.py); a step
    with a global part only leaves it as it is, and so do one that only
    derives a column (``DERIVED_STEPS``) and one that only changes tables no
    copy keeps in step with another (``LOCAL_STEPS``)."""
    return max([WS_VERSION_BASE, *(v for v, _, _ in WORKSPACE_STEPS if v not in DERIVED_STEPS | LOCAL_STEPS)])


def status() -> dict:
    """``{"version", "target", "fresh", "pending": [{"version", "name"}],
    "workspace_steps": [{"version", "name"}], "backups": [...]}`` for the
    CLI and the startup line: the global steps still to run, and every
    workspace step a workspace can be behind on. Cheap: it opens no
    workspace (``workspaces_behind`` counts those, for the CLI)."""
    version = data_version()
    fresh = version is None
    pending = [] if fresh else pending_steps(version)
    return {
        "version": SCHEMA_VERSION if fresh else version,
        "target": SCHEMA_VERSION,
        "fresh": fresh,
        "pending": [{"version": v, "name": name} for v, name, _ in pending],
        "workspace_steps": [{"version": v, "name": name} for v, name, _ in workspace_steps_after(WS_VERSION_BASE)],
        "backups": [b["name"] for b in backups.list_backups()],
    }


# --- the runner ---------------------------------------------------------------

def ensure_current(dry_run: bool = False) -> dict:
    """Bring the data directory to SCHEMA_VERSION: the global steps, then
    users.db stamped. The workspace steps this upgrade brings run on each
    workspace later (``upgrade_workspace``). Returns ``{"from", "to",
    "applied": [names], "workspace_steps": [names], "backup": path |
    None}``. Raises ``NewerDataError`` / ``TooOldDataError`` (refuse to
    run) or ``MigrationError`` (a step failed — the version stays at the
    last completed step; fix or restore the backup and rerun)."""
    version = data_version()
    if version is None:
        return {"from": SCHEMA_VERSION, "to": SCHEMA_VERSION, "applied": [], "workspace_steps": [], "backup": None}
    if version > SCHEMA_VERSION:
        raise _refusal(NewerDataError, version,
                       f"the data directory ({config.DATA_DIR}) is at schema version {version}, newer than "
                       f"this Gamma (version {SCHEMA_VERSION}). Run the Gamma release that wrote it, or "
                       f"restore the matching snapshot from {config.BACKUPS_DIR}.")
    if version < MIN_UPGRADABLE:
        raise _refusal(TooOldDataError, version,
                       f"the data directory is at schema version {version}; this release upgrades from "
                       f"{MIN_UPGRADABLE} at the earliest. Run {UPGRADE_VIA['release']} "
                       f"({UPGRADE_VIA['image']}) once on the same data directory first: it brings it "
                       f"to schema version {UPGRADE_VIA['schema']}.")
    pending = pending_steps(version)
    result = {"from": version, "to": SCHEMA_VERSION, "applied": [],
              "workspace_steps": [name for _, name, _ in workspace_steps_after(version)], "backup": None}
    if dry_run:
        return result
    newest = _newest_step()
    if version >= newest:
        if backups.unfinished_upgrade():  # stamped its last step, stopped before tidying up
            _finish_upgrade()
        return result
    # The workspaces' files are copied up front only when a pending step
    # walks them all (the steps up to the base); a workspace step copies its
    # own workspace's into the same snapshot when it runs.
    result["backup"] = _snapshot_before(version, workspaces=any(v <= WS_VERSION_BASE for v, _, _ in pending))
    log.info(f"[migrate] upgrading data directory from schema version {version} to "
             f"{SCHEMA_VERSION}; snapshot in {result['backup']}")
    for v, name, fn in pending:
        try:
            with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
                fn(conn)
                conn.execute(f"PRAGMA user_version = {v}")
                conn.commit()
        except Exception as e:
            failed = MigrationError(
                f"migration step {v} ({name}) failed: {e}. The data directory is at the last "
                f"completed step; fix the cause and rerun `manage.py migrate`, or restore "
                f"{result['backup']}.")
            failed.step, failed.snapshot, failed.version = f"{v} ({name})", result["backup"], data_version()
            raise failed from e
        result["applied"].append(name)
        log.info(f"[migrate] step {v} ({name}) done")
    if data_version() < newest:  # the newest steps have a workspace part only
        with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
            conn.execute(f"PRAGMA user_version = {newest}")
            conn.commit()
    _finish_upgrade()
    if result["workspace_steps"]:
        log.info(f"[migrate] workspace steps {', '.join(result['workspace_steps'])} run on each workspace as it "
                 f"is opened, and in the background")
    return result


def _refusal(kind, version: int, message: str) -> MigrationError:
    error = kind(message)
    error.version = version
    return error


# How Gamma is updated, by the install's channel (``version.channel``): the
# one step of the guidance for a library a newer Gamma wrote, as the log,
# the CLI and the 503 JSON say it. The page words it itself, with a button
# to where the update is (frontend shared/lib/updates.js).
UPDATE_STEPS = {
    "ipad": "Open TestFlight on this iPad, update Gamma, then open it again.",
    "android": "Install the newest Gamma APK from the releases page, then open it again.",
    "desktop": "Update Gamma: its top bar offers the update when it is ready, and Help → Check for Updates… "
               "asks now; or install the latest release from the releases page.",
    "store": "Update Gamma from the Microsoft Store, then open it again.",
    "mas": "Update Gamma from the Mac App Store, then open it again.",
    "docker": "Pull the newest image (`docker compose pull && docker compose up -d`), then reload this page.",
    "checkout": "Update this checkout to the newest commit and start the server again.",
}


def guidance(error: MigrationError) -> dict:
    """What the person running this server should do about ``error``, as
    ``{"kind", "title", "status", "summary", "steps": [str], "fallback":
    {"lead", "steps": [str]}, "details": [str], "data_dir", "backups_dir",
    "snapshot"}`` — the one text the startup page, the API's 503, the CLI
    and the log share (gamma/standby.py, ``manage.py migrate``). ``kind``
    is ``newer``, ``too_old``, ``workspace`` or ``failed``; ``status`` is
    the one calm line that comes first (the data is intact, the other
    workspaces are served); ``steps`` is the way forward, which for data a
    newer Gamma wrote is to update this one, in the words of how it was
    installed (``version.channel``); ``fallback`` is the other way (going back),
    folded away on the page and empty when there is none; ``details`` are
    the technical lines the page folds away too. Nothing below changes the
    data directory."""
    data_dir, backups_dir = str(config.DATA_DIR), str(config.BACKUPS_DIR)
    intact = "Your data is intact. Nothing has been changed."
    none = {"lead": "", "steps": []}
    if isinstance(error, NewerDataError):
        where = version.channel()
        details = [f"This library is at schema version {error.version}; this Gamma reads up to version "
                   f"{SCHEMA_VERSION}, so it opens nothing rather than guess at the newer layout."]
        if where in ("docker", "checkout"):
            details += [
                "Several Gammas sharing one data directory: update them all, or give each its own directory.",
                f"To stay on this release instead: the newer Gamma took a snapshot before it upgraded, in "
                f"{backups_dir}. With the server stopped, `manage.py backups` lists them and `manage.py backups "
                f"--restore <name>` puts one back; anything saved after that snapshot is not in it.",
            ]
        return {
            "kind": "newer",
            "title": "Gamma needs an update to open your library",
            "status": "Your library is safe. Nothing has been changed.",
            "summary": "A newer version of Gamma last opened this library and saved it in a way this version "
                       "can't read yet. Update Gamma and everything will be where you left it.",
            "steps": [UPDATE_STEPS[where]],
            "fallback": none,
            "details": details,
            "data_dir": data_dir, "backups_dir": backups_dir, "snapshot": "",
        }
    if isinstance(error, TooOldDataError):
        via = UPGRADE_VIA
        return {
            "kind": "too_old",
            "title": "This Gamma needs an earlier release to upgrade your data first",
            "status": intact,
            "summary": (f"Your data directory is at schema version {error.version}; this Gamma (schema "
                        f"{SCHEMA_VERSION}) upgrades from version {MIN_UPGRADABLE} on, and {via['release']} "
                        f"carries the earlier steps. Run it once on the same data directory: it upgrades it to "
                        f"schema version {via['schema']}, taking a snapshot of the databases first; then start "
                        f"this version again and it finishes the upgrade."),
            "steps": [
                f"Back up the data directory ({data_dir}): a plain copy of the folder or volume is enough.",
                f"Docker Compose: in docker-compose.yml set `image: {via['image']}`, run `docker compose up -d`, "
                f"wait for the log line \"data directory upgraded\" (`docker logs gamma`), then put the image "
                f"back and run `docker compose up -d` again.",
                f"Docker without Compose: `docker run --rm -v <your data volume>:/data {via['image']}`, wait for "
                f"the same log line, stop it with Ctrl+C, then start your usual container.",
                "Desktop app: install that release from the GitHub releases page, open it once with this data "
                "directory, then install the current version again.",
            ],
            "fallback": none,
            "details": [],
            "data_dir": data_dir, "backups_dir": backups_dir, "snapshot": "",
        }
    if error.workspace:
        kept = (f"A copy of its databases from before the upgrade is in {error.snapshot}, under "
                f"workspaces/{error.workspace}/." if error.snapshot else
                "No copy of its databases could be taken, so nothing in it was changed.")
        return {
            "kind": "workspace",
            "title": "One workspace could not be upgraded yet",
            "status": "Every other workspace is served.",
            "summary": (f"Workspace {error.workspace} stopped at migration step {error.step}; it stays at schema "
                        f"version {error.version}, the last step that completed, and is not served until the "
                        f"step succeeds. The upgrade is tried again the next time the workspace is opened."),
            "steps": [
                f"Read the cause in the server log: {error}",
                "Fix it (disk space, file permissions, a damaged database) and open the workspace again, or run "
                "`manage.py migrate` with the server stopped: the upgrade continues where it stopped.",
                kept,
            ],
            "fallback": none,
            "details": [],
            "data_dir": data_dir, "backups_dir": backups_dir, "snapshot": error.snapshot,
        }
    back = (f"With the server stopped, `manage.py backups --restore {Path(error.snapshot).name}` restores the "
            f"snapshot from before the upgrade; then run the previous release." if error.snapshot else
            "Go back to the previous release with the snapshot `manage.py backups` lists.")
    return {
        "kind": "failed",
        "title": "The upgrade paused before it finished",
        "status": "A snapshot from before the upgrade is kept.",
        "summary": (f"Migration step {error.step} failed; the data directory is at schema version "
                    f"{error.version}, the last step that completed. The upgrade resumes from this step at "
                    f"the next start, with the same snapshot."),
        "steps": [
            f"Read the cause in the server log: {error}",
            "Fix it (disk space, file permissions, a damaged database) and start the server again: the "
            "upgrade continues where it stopped.",
        ],
        "fallback": {"lead": "Would you rather go back?", "steps": [back]},
        "details": [],
        "data_dir": data_dir, "backups_dir": backups_dir, "snapshot": error.snapshot,
    }


def _snapshot_before(version: int, workspaces: bool) -> str:
    """The snapshot this upgrade rolls back to: users.db, and every
    workspace's databases when ``workspaces`` (a pending step walks them).
    An earlier attempt that did not finish (a failed step, a crash — and a
    restart loop retrying it) took one before it changed anything, and that
    one is reused: retries neither pile up copies nor push the clean one
    out. A snapshot that cannot be written stops the upgrade before any
    step runs."""
    unfinished = backups.unfinished_upgrade()
    if unfinished:
        kept = backups.info(unfinished.get("backup") or "")
        if kept:
            log.info(f"[migrate] resuming the upgrade that started at schema version "
                     f"{unfinished.get('from')}; its snapshot {kept['name']} is kept")
            return kept["path"]
    try:
        taken = backups.create(f"v{version}", auto=True, workspaces=workspaces)
        backups.mark_upgrade({"from": version, "to": SCHEMA_VERSION, "backup": taken["name"],
                              "started_at": page_now()})
    except Exception as e:
        raise MigrationError(
            f"could not snapshot the data directory before upgrading it: {e}. Nothing was "
            f"changed; free disk space (or fix the cause) and start again.") from e
    return taken["path"]


def _finish_upgrade() -> None:
    """The upgrade is done: forget its marker, then keep only the newest
    automatic snapshots (a failure to prune never stops the server)."""
    backups.clear_upgrade()
    try:
        backups.prune_backups()
    except OSError as e:
        log.warning(f"[migrate] could not prune old pre-upgrade snapshots: {e}")


# --- per workspace --------------------------------------------------------------
# A workspace's steps (WORKSPACE_STEPS) run when its pages.db is first
# opened behind them (db._open_ws_db calls upgrade_workspace), in the
# background walk after startup (``warming``), by ``manage.py migrate``
# (``upgrade_workspaces``) and on a restored backup's copy
# (ws_backup._normalize_copies, ``run_workspace_steps``).

WARM_PAUSE_MAX_S = 1.0  # the background walk rests as long as its last workspace took, at most this

_locks_guard = threading.Lock()
_ws_locks: dict[str, threading.Lock] = {}  # per workspace: one thread runs its steps, the others wait
_snapshot_lock = threading.Lock()
_snapshot: tuple = ()  # (backups dir, name, the data version it holds): where the workspaces' copies go


def _workspace_lock(ws: str) -> threading.Lock:
    with _locks_guard:
        return _ws_locks.setdefault(ws, threading.Lock())


def upgrade_workspace(conn) -> None:
    """Run the workspace steps a pages.db is behind on, as a connection
    opens it (db._open_ws_db: the SQL functions registered, the schema
    statements not applied yet). Under this process's lock for the
    workspace, so a second thread opening it waits here rather than on
    SQLite's busy timeout, and finds the version current when it reads it
    again. A file with no tables yet (the connection created it) is
    stamped current: the schema statements give it the current shape.
    Otherwise the workspace's two databases are copied into the upgrade's
    snapshot first (``_snapshot_workspace``), then the steps run
    (``run_workspace_steps``). Raises MigrationError when the copy cannot
    be written or a step fails: the workspace is not served (a request gets
    a 503 with ``guidance``), every other one is, and the next open tries
    again."""
    ws = conn.ws
    with _workspace_lock(ws):
        stamp = workspace_version(conn)
        pending = workspace_steps_after(stamp)
        if not pending:
            return
        if not conn.execute("SELECT 1 FROM sqlite_master").fetchone():
            conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
            return
        started = time.monotonic()
        snapshot = _snapshot_workspace(ws, stamp, pending)
        data_db = Path(conn._path).with_name("data.db")
        with (closing(sqlite3.connect(str(data_db), timeout=BUSY_TIMEOUT_S)) if data_db.is_file()
              else nullcontext()) as data:
            run_workspace_steps(ws, conn, data, pending, snapshot=snapshot)
        log.debug(f"[migrate] workspace {ws}: steps {', '.join(str(v) for v, _, _ in pending)} done in "
                  f"{time.monotonic() - started:.2f} s; its files from before are in {snapshot}")


def run_workspace_steps(ws: str, pages, data, steps, *, snapshot: str = "") -> None:
    """``steps`` (``workspace_steps_after`` the file's version) on one
    workspace's files, in order: each in one transaction on ``pages``, taken
    with ``BEGIN IMMEDIATE`` (the workspace's write lock), which also
    writes its stamp; ``data`` (the workspace's data.db, None when there is
    none) has a transaction of its own, committed just before. A step does
    not commit. ``ws`` is '' for a backup's copy. The version is read again
    under the lock, so a step another process ran meanwhile is not run
    twice. Raises MigrationError naming the step that failed, both its
    transactions rolled back: the version stays at the last completed
    step."""
    for v, name, fn in steps:
        try:
            pages.execute("BEGIN IMMEDIATE")
            if workspace_version(pages) >= v:
                pages.rollback()
                continue
            if data is not None:
                data.execute("BEGIN")
            fn(ws, pages, data)
            if data is not None:
                data.commit()
            pages.execute(f"PRAGMA user_version = {v}")
            pages.commit()
        except Exception as e:
            pages.rollback()
            if data is not None:
                data.rollback()
            where = f"workspace {ws}" if ws else "a backup's copy"
            failed = MigrationError(
                f"migration step {v} ({name}) failed on {where}: {e}. It is at the last completed step; "
                f"fix the cause and open it again (or run `manage.py migrate`).")
            failed.step, failed.snapshot, failed.workspace = f"{v} ({name})", snapshot, ws
            failed.version = workspace_version(pages)
            raise failed from e


def _snapshot_workspace(ws: str, stamp: int, pending: list) -> str:
    """Copy the workspace's databases into the upgrade's snapshot before
    its steps run (``backups.add_workspace``: one it holds already keeps
    its first copy); returns the snapshot's path. Raises MigrationError
    when the copy cannot be written: nothing was changed then."""
    try:
        return backups.add_workspace(_upgrade_snapshot(stamp), ws)
    except Exception as e:
        failed = MigrationError(f"could not snapshot workspace {ws} before upgrading it: {e}. Nothing was "
                                f"changed; free disk space (or fix the cause) and open it again.")
        failed.step, failed.version, failed.workspace = f"{pending[0][0]} ({pending[0][1]})", stamp, ws
        raise failed from e


def _upgrade_snapshot(stamp: int) -> str:
    """The snapshot a workspace at ``stamp`` is copied into: the newest
    automatic one (the snapshot of the latest upgrade), once it holds a
    data directory at least that new (its ``schema_version``) — restoring
    it then gives users.db and the workspace's files of one time. When
    there is none (deleted, or a workspace copied in behind a current data
    directory), a new one of users.db alone is taken. Looked up once per
    process."""
    global _snapshot
    with _snapshot_lock:
        where = str(config.BACKUPS_DIR)
        if (_snapshot and _snapshot[0] == where and _snapshot[2] >= stamp
                and backups.backup_path(_snapshot[1]).is_dir()):
            return _snapshot[1]
        newest = backups.latest_auto()
        if newest is None or (newest.get("schema_version") or 0) < stamp:
            newest = backups.create(f"v{data_version()}", auto=True, workspaces=False)
        _snapshot = (where, newest["name"], newest.get("schema_version") or 0)
        return newest["name"]


def is_behind(ws: str) -> bool:
    """Whether the workspace's pages.db has a workspace step still to run,
    read from its stamp without opening it for real. False at once,
    opening nothing, while no workspace step is above WS_VERSION_BASE. A
    file that cannot be read counts as behind: opening it says what is
    wrong."""
    if not workspace_steps_after(WS_VERSION_BASE):
        return False
    path = ws_dir(ws) / "pages.db"
    if not path.is_file():
        return False
    try:
        with closing(sqlite3.connect(str(path), timeout=BUSY_TIMEOUT_S)) as conn:
            return bool(workspace_steps_after(workspace_version(conn)))
    except sqlite3.Error:
        return True


def workspaces_behind() -> list[str]:
    """Every workspace ``is_behind`` (``manage.py migrate --status``: one
    read of every workspace's pages.db, so never on the startup path)."""
    if not workspace_steps_after(WS_VERSION_BASE):
        return []
    return [ws for ws in workspace_ids() if is_behind(ws)]


def upgrade_workspaces(stop: threading.Event | None = None) -> dict:
    """Open every workspace that is behind (``is_behind``), past the
    connection cache, so its steps run (``upgrade_workspace``); returns
    ``{"upgraded": [ids], "failed": {id: error}}``. A workspace that fails
    is logged and the walk goes on. ``stop`` (the background walk's) makes
    it rest after each workspace as long as that one took, at most
    WARM_PAUSE_MAX_S, so requests keep most of the disk, and end early once
    set."""
    done = {"upgraded": [], "failed": {}}
    for ws in workspace_ids():
        if stop is not None and stop.is_set():
            break
        if not is_behind(ws):
            continue
        started = time.monotonic()
        try:
            connect_pages_db(ws).close()
        except Exception as e:  # noqa: BLE001 — one workspace never stops the walk
            done["failed"][ws] = str(e)
            log.error(f"[migrate] workspace {ws} could not be upgraded, the others go on: {e}")
        else:
            done["upgraded"].append(ws)
        if stop is not None:
            stop.wait(min(time.monotonic() - started, WARM_PAUSE_MAX_S))
    return done


def warm(stop: threading.Event | None = None) -> dict:
    """The background walk after startup: ``upgrade_workspaces``, resting
    between workspaces, so most are upgraded before anyone opens them (the
    first request to one that is not does it inline). Returns at once,
    opening nothing, while no workspace step is above WS_VERSION_BASE."""
    if not workspace_steps_after(WS_VERSION_BASE):
        return {"upgraded": [], "failed": {}}
    done = upgrade_workspaces(stop or threading.Event())
    if done["upgraded"] or done["failed"]:
        log.info(f"[migrate] background walk: {len(done['upgraded'])} workspace(s) upgraded, "
                 f"{len(done['failed'])} failed")
    return done


def _warm_thread(stop: threading.Event) -> None:
    try:
        warm(stop)
    except Exception:  # noqa: BLE001 — a daemon thread's error goes to the log
        log.exception("[migrate] the background walk failed")


@contextmanager
def warming():
    """While the app runs (its lifespan): ``warm`` in a daemon thread,
    started only when a workspace step is above WS_VERSION_BASE, and told
    to stop at shutdown (it finishes the workspace it is on; one cut off by
    the exit rolls back and runs again at the next open)."""
    stop = threading.Event()
    if workspace_steps_after(WS_VERSION_BASE):
        threading.Thread(target=_warm_thread, args=(stop,), name="migrate-warm", daemon=True).start()
    try:
        yield
    finally:
        stop.set()


# --- steps --------------------------------------------------------------------
# A global step (STEPS) gets an open users.db connection (autocommit off)
# and must leave the database consistent when it returns; the runner stamps
# the version. From version 34 on it never touches a workspace's files:
# that is a workspace step (WORKSPACE_STEPS), ``fn(ws, pages, data)`` on
# one workspace's pages.db and data.db connections (data None when there
# is no data.db; ws '' on a backup's copy), inside the runner's
# transaction (it does not commit). A workspace step is also what a restored
# backup goes through, so it is re-runnable and finds a table it changes
# missing on an old copy (the schema statements, applied after it, create
# that one).

def _columns(conn, table: str) -> list[str]:
    return [r[1] for r in conn.execute(f"PRAGMA table_info({table})")]


# users.db as schema version 24 shaped it, frozen: steps 20-24 create their
# tables from this, never from db.USERS_SCHEMA, which step 25 moved on (an
# account is named by its id there).
_V24_USERS_SCHEMA = [
    """CREATE TABLE IF NOT EXISTS ai_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        at TEXT NOT NULL,
        kind TEXT NOT NULL,
        provider_id TEXT NOT NULL DEFAULT '',
        provider_name TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        input INTEGER NOT NULL DEFAULT 0,
        output INTEGER NOT NULL DEFAULT 0,
        cache_read INTEGER NOT NULL DEFAULT 0,
        cache_write INTEGER NOT NULL DEFAULT 0
    )""",
    "CREATE INDEX IF NOT EXISTS ai_usage_user_at ON ai_usage (username, at)",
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
        username TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        scope TEXT NOT NULL DEFAULT 'read'
    )""",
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
    """CREATE TABLE IF NOT EXISTS publisher_sessions (
        username TEXT NOT NULL,
        host TEXT NOT NULL,
        encrypted TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (username, host)
    )""",
    """CREATE TABLE IF NOT EXISTS users (
        username TEXT PRIMARY KEY,
        password_hash TEXT NOT NULL,
        is_guest INTEGER NOT NULL DEFAULT 0,
        is_admin INTEGER NOT NULL DEFAULT 0,
        max_upload_mb INTEGER,
        quota_mb INTEGER,
        default_workspace TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS identities (
        provider TEXT NOT NULL,
        subject TEXT NOT NULL,
        username TEXT NOT NULL REFERENCES users(username),
        email TEXT NOT NULL DEFAULT '',
        claims TEXT NOT NULL DEFAULT '{}',
        refresh_token TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        last_login_at TEXT NOT NULL,
        revoked_at TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (provider, subject)
    )""",
    """CREATE UNIQUE INDEX IF NOT EXISTS identities_account ON identities(provider, username)""",
    """CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        username TEXT NOT NULL REFERENCES users(username),
        guest_date TEXT,
        created_at TEXT NOT NULL,
        via TEXT NOT NULL DEFAULT ''
    )""",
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
        username TEXT NOT NULL REFERENCES users(username),
        role TEXT NOT NULL,
        added_by TEXT NOT NULL DEFAULT '',
        added_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, username)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_wm_user ON workspace_members(username)",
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
    """CREATE TABLE IF NOT EXISTS shares (
        token TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        page_id TEXT NOT NULL DEFAULT '',
        folder TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT '',
        audience TEXT NOT NULL DEFAULT 'anyone',
        role TEXT NOT NULL DEFAULT 'view',
        allowed_users TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
    )""",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_shares_page ON shares(workspace_id, page_id) WHERE page_id != ''",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_shares_folder ON shares(workspace_id, folder) WHERE folder != ''",
    """CREATE TABLE IF NOT EXISTS user_prefs (
        username TEXT NOT NULL,
        workspace_id TEXT NOT NULL DEFAULT '',
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (username, workspace_id, key)
    )""",
    """CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )""",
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
]

# pages.db as schema version 25 shaped it, frozen: the statements steps 20-25
# found a workspace's file with (``_each_pages_db`` applies them), never
# db.PAGES_SCHEMA, whose block table step 26 moved on (its typed hot fields)
# and whose tombstones step 27 folded into the change log. A step after 27
# that walks the workspaces applies none of them (``schema=()``: its files
# are in the shape step 27 left, and these would give every file its
# ``deleted_pages`` back) or a frozen copy of its own time.
_V25_PAGES_SCHEMA = [
    """CREATE TABLE IF NOT EXISTS unified_blocks (
        id TEXT PRIMARY KEY,
        parent_id TEXT REFERENCES unified_blocks(id),
        position TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        properties TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_ub_parent ON unified_blocks(parent_id, position)",
    """CREATE TABLE IF NOT EXISTS deleted_pages (
        page_id TEXT PRIMARY KEY,
        deleted_at TEXT NOT NULL,
        actor TEXT NOT NULL DEFAULT ''
    )""",
    """CREATE TABLE IF NOT EXISTS sync_pages (
        page_id TEXT PRIMARY KEY,
        remote_seq INTEGER NOT NULL DEFAULT 0,
        base TEXT NOT NULL DEFAULT '{}',
        synced_at TEXT NOT NULL
    )""",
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
    """CREATE TABLE IF NOT EXISTS upload_orphans (
        name TEXT PRIMARY KEY,
        since TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS page_ops (
        page_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        actor TEXT NOT NULL DEFAULT '',
        client TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL,
        ops TEXT NOT NULL,
        PRIMARY KEY (page_id, seq)
    ) WITHOUT ROWID""",
]


def _each_pages_db(step: str, fn, schema=_V25_PAGES_SCHEMA) -> None:
    """``fn(conn)`` on every workspace's pages.db, the ``schema`` statements
    applied first (``_V25_PAGES_SCHEMA`` unless the step says otherwise) and
    the SQL functions registered (``db.register_functions``), then the
    file's own version raised to the step's (``step`` is ``"<version>
    (<name>)"``), so a file the steps up to the base walked carries a
    stamp. A file that fails — a damaged database — is logged as an error
    and skipped: one broken library must not keep every other account's
    server from starting. That workspace stays as it was for an admin to
    restore; a restore from the step's snapshot needs the step run again on
    that file. Steps from version 34 on never walk the workspaces: their
    workspace part is a WORKSPACE_STEPS function."""
    if not config.WORKSPACES_DIR.is_dir():
        return
    version = int(step.split(" ", 1)[0])
    for ws_root in sorted(config.WORKSPACES_DIR.iterdir()):
        pages_db = ws_root / "pages.db"
        if not ws_root.is_dir() or not pages_db.is_file() or ws_root.name.startswith("."):
            continue  # (a dot-name: a deleted workspace's leftover, workspaces.remove_leftovers)
        try:
            with closing(sqlite3.connect(str(pages_db))) as pdb:
                register_functions(pdb)
                for stmt in schema:
                    pdb.execute(stmt)
                fn(pdb)
                if pdb.execute("PRAGMA user_version").fetchone()[0] < version:
                    pdb.execute(f"PRAGMA user_version = {version}")
                pdb.commit()
        except sqlite3.Error as e:
            log.error(f"[migrate] step {step}: workspace {ws_root.name} skipped, its pages.db failed: {e}")


def _v20_guest_accounts(conn: sqlite3.Connection) -> None:
    """Guests became throwaway accounts minted per visitor (gamma/guests.py,
    docs/dev/guests.md): the legacy shared ``guest`` account goes with its
    sessions, memberships, prefs and personal workspace (rows, directory and
    stored snapshots). Any other ``is_guest`` row — ``create-user`` without a
    password used to make one — becomes a normal password-less account, so
    the new guest expiry never deletes it."""
    legacy = conn.execute("SELECT default_workspace FROM users WHERE username = 'guest' AND is_guest = 1").fetchone()
    if legacy:
        ws_ids = {r[0] for r in conn.execute(
            "SELECT w.id FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id "
            "WHERE m.username = 'guest' AND w.kind = 'personal'")}
        if legacy[0]:
            ws_ids.add(legacy[0])
        for ws in sorted(ws_ids):
            try:
                safe_ws_id(ws)
            except ValueError:
                continue
            for path in (config.WORKSPACES_DIR / ws, config.BACKUPS_DIR / "workspaces" / ws):
                if path.is_dir():
                    try:
                        shutil.rmtree(str(path))
                    except OSError as e:  # a leftover directory is listed to admins as an orphan
                        log.warning(f"[migrate] could not remove the guest workspace directory {path}: {e}")
            for table, column in (("integration_tokens", "workspace_id"), ("workspace_members", "workspace_id"),
                                  ("pending_memberships", "workspace_id"), ("shares", "workspace_id"),
                                  ("user_prefs", "workspace_id"), ("mirrors", "workspace_id"),
                                  ("workspaces", "id")):
                conn.execute(f"DELETE FROM {table} WHERE {column} = ?", (ws,))
        for table in ("sessions", "identities", "integration_tokens", "publisher_sessions", "user_prefs",
                      "workspace_members", "ai_usage"):
            conn.execute(f"DELETE FROM {table} WHERE username = 'guest'")
        conn.execute("DELETE FROM users WHERE username = 'guest' AND is_guest = 1")
        log.info("[migrate] removed the legacy shared guest account and its workspace")
    conn.execute("UPDATE users SET is_guest = 0 WHERE is_guest = 1")
    conn.commit()


def _v21_folder_shares(conn: sqlite3.Connection) -> None:
    """``shares`` gains ``folder``: a share names a page (``page_id``) or a
    folder-label path (``folder``, the pages filed there or below it), the
    other column ''. The page unique index becomes partial and a folder
    twin joins it (docs/dev/api.md "Shares")."""
    if "folder" not in _columns(conn, "shares"):
        conn.execute("ALTER TABLE shares ADD COLUMN folder TEXT NOT NULL DEFAULT ''")
    conn.execute("DROP INDEX IF EXISTS idx_shares_page")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_shares_page ON shares(workspace_id, page_id) WHERE page_id != ''")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_shares_folder ON shares(workspace_id, folder) WHERE folder != ''")
    conn.commit()


def _v22_upload_orphans(conn: sqlite3.Connection) -> None:
    """Every workspace's pages.db gains ``upload_orphans`` (``name``,
    ``since``): stored files nothing references any more are kept 30 days
    before they are purged, instead of being deleted with their last
    reference (gamma/upload_gc.py). The table starts empty — the old sweep
    left no unreferenced file older than its 15-minute grace; the first
    background pass after startup records whatever there is."""
    _each_pages_db("22 (upload_orphans)", lambda pdb: pdb.commit())


def _v23_page_trash(conn: sqlite3.Connection) -> None:
    """Every workspace's pages.db gains the reserved ``trash`` row beside
    ``root``: the parent of the pages in Recently deleted (gamma/trash.py),
    written now so no block can take the id before the first page is
    deleted. A workspace where a block already holds it is named in the log
    and left as it is (moving a page to the trash then refuses)."""
    def add_trash(pdb):
        row = pdb.execute("SELECT parent_id FROM unified_blocks WHERE id = 'trash'").fetchone()
        if row is None:
            now = page_now()
            pdb.execute("INSERT INTO unified_blocks (id, parent_id, position, content, properties, created_at, "
                        "updated_at) VALUES ('trash', NULL, 'a1', '', '{}', ?, ?)", (now, now))
            pdb.commit()
        elif row[0] is not None:
            log.warning("[migrate] step 23 (page_trash): a block holds the reserved id 'trash' in "
                        f"{pdb.execute('PRAGMA database_list').fetchone()[2]}; that workspace has no trash")

    _each_pages_db("23 (page_trash)", add_trash)


def _v24_jobs(conn: sqlite3.Connection) -> None:
    """Adds the ``jobs`` table (+ its owner and workspace indexes) in
    users.db: background jobs — exports, backups, restores, imports, the
    search indexer — with their progress, result and produced file
    (gamma/jobs.py). Nothing else changes."""
    for stmt in _V24_USERS_SCHEMA:
        if stmt.startswith(("CREATE TABLE IF NOT EXISTS jobs ", "CREATE INDEX IF NOT EXISTS idx_jobs_")):
            conn.execute(stmt)
    conn.commit()


# The op-log labels of writers that are no account, frozen: a share link's
# visitor (gamma/auth.py LINK_ACTOR_PREFIX) and a mirror's round
# (gamma/sync_engine.py ACTOR). Step 25 keeps them as they are.
_V25_LINK_PREFIX = "link:"
_V25_MIRROR_ACTOR = "mirror"
# The users.db tables whose ``username`` column becomes ``user_id``.
_V25_RENAMED = ("sessions", "identities", "integration_tokens", "publisher_sessions", "workspace_members",
                "user_prefs", "ai_usage")
# The users.db columns that keep their name and hold the id from step 25 on.
_V25_PEOPLE = (("workspaces", "created_by"), ("workspace_members", "added_by"),
               ("pending_memberships", "invited_by"), ("mirrors", "owner"), ("jobs", "owner"))
# The users.db tables step 25 rebuilds or creates, as schema versions 25-30
# shaped them, frozen: step 25 builds them from this, never from
# db.USERS_SCHEMA, whose ``sessions`` step 31 moved on (``guest_date`` went).
# The tables step 25 leaves standing (mirrors, workspaces, jobs, ...) are not
# here: it only rewrites their rows.
_V25_USERS_SCHEMA = [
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
        cache_write INTEGER NOT NULL DEFAULT 0
    )""",
    "CREATE INDEX IF NOT EXISTS ai_usage_user_at ON ai_usage (user_id, at)",
    """CREATE TABLE IF NOT EXISTS integration_tokens (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        scope TEXT NOT NULL DEFAULT 'read'
    )""",
    """CREATE TABLE IF NOT EXISTS publisher_sessions (
        user_id TEXT NOT NULL,
        host TEXT NOT NULL,
        encrypted TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, host)
    )""",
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
    """CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        guest_date TEXT,
        created_at TEXT NOT NULL,
        via TEXT NOT NULL DEFAULT ''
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
    """CREATE TABLE IF NOT EXISTS share_users (
        token TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        PRIMARY KEY (token, user_id)
    )""",
    """CREATE TABLE IF NOT EXISTS user_prefs (
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL DEFAULT '',
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, workspace_id, key)
    )""",
]
# mcp_oauth records that name an account (an assistant's consent and code, a
# cloud sign-in that links): minutes-long, dropped rather than rewritten.
_V25_NAMED_OAUTH = ("consent", "code", "cloud_login")


def _v25_account_ids(conn: sqlite3.Connection) -> None:
    """Accounts are keyed by a stable id: ``users`` gains ``id`` (a random
    token, the primary key) beside a unique ``username``, and every column
    that named an account holds the id — ``username`` columns become
    ``user_id`` (rows of no account dropped), ``created_by`` / ``added_by``
    / ``invited_by`` / ``owner`` keep their names (a name no account has
    becomes ''; a job of one goes). ``shares.allowed_users`` becomes
    ``share_users`` rows (names no account has dropped). The publisher
    sessions are sealed under the id. Then every workspace's op log,
    tombstones and trashed pages' ``deleted_by``, and the backup task files,
    name the id. users.db changes as one transaction; the rest is rewritten
    where it still names an account, so a rerun finishes what a crash
    left."""
    if "id" not in _columns(conn, "users"):
        conn.execute("BEGIN")
        _v25_users_db(conn)
        conn.commit()
    ids = dict(conn.execute("SELECT username, id FROM users").fetchall())
    known = set(ids.values())
    _each_pages_db("25 (account_ids)", lambda pdb: _v25_actors(pdb, ids, known))
    tasks = config.BACKUPS_DIR / "tasks"
    for path in sorted(tasks.glob("*.json")) if tasks.is_dir() else []:
        task = json.loads(path.read_text(encoding="utf-8"))
        owner = task.get("owner") or ""
        if owner and owner not in known:
            temp = path.with_suffix(".tmp")
            temp.write_text(json.dumps({**task, "owner": ids.get(owner, "")}), encoding="utf-8")
            temp.replace(path)


def _rebuild_table(conn, schema: list, table: str, columns: str, select: str) -> None:
    """Recreate ``table`` as the ``schema`` statements shape it, with its
    indexes, from the rows ``select`` reads out of the old one (into
    ``columns``). ``schema`` is the list of the step's time: a frozen one
    for a step a later step moved past, db.USERS_SCHEMA for the newest."""
    create = next(s for s in schema if s.startswith(f"CREATE TABLE IF NOT EXISTS {table} ("))
    conn.execute(f"DROP TABLE IF EXISTS {table}_new")
    conn.execute(create.replace(f"IF NOT EXISTS {table} (", f"{table}_new (", 1))
    conn.execute(f"INSERT INTO {table}_new ({columns}) {select}")
    conn.execute(f"DROP TABLE {table}")
    conn.execute(f"ALTER TABLE {table}_new RENAME TO {table}")
    for stmt in schema:
        if re.search(rf" ON {table} ?\(", stmt):
            conn.execute(stmt)


def _v25_users_db(conn) -> None:
    """Step 25's users.db half (one transaction, the caller's)."""
    conn.execute("ALTER TABLE users ADD COLUMN id TEXT")
    for name, in conn.execute("SELECT username FROM users").fetchall():
        conn.execute("UPDATE users SET id = ? WHERE username = ?", (new_account_id(), name))
    cols = _columns(conn, "users")
    _rebuild_table(conn, _V25_USERS_SCHEMA, "users", ", ".join(cols), f"SELECT {', '.join(cols)} FROM users")
    for table in _V25_RENAMED:
        cols = _columns(conn, table)
        new = ", ".join("user_id" if c == "username" else c for c in cols)
        old = ", ".join("u.id" if c == "username" else f"t.{c}" for c in cols)
        _rebuild_table(conn, _V25_USERS_SCHEMA, table, new,
                       f"SELECT {old} FROM {table} t JOIN users u ON u.username = t.username")
    conn.execute("DELETE FROM jobs WHERE owner != '' AND owner NOT IN (SELECT username FROM users)")
    for table, column in _V25_PEOPLE:
        conn.execute(f"UPDATE {table} SET {column} = "
                     f"COALESCE((SELECT u.id FROM users u WHERE u.username = {table}.{column}), '')")
    conn.execute(next(s for s in _V25_USERS_SCHEMA if s.startswith("CREATE TABLE IF NOT EXISTS share_users (")))
    for token, allowed in conn.execute("SELECT token, allowed_users FROM shares WHERE allowed_users != ''").fetchall():
        for item in allowed.split(","):
            name, _, role = item.strip().partition(":")
            conn.execute("INSERT OR IGNORE INTO share_users (token, user_id, role) "
                         "SELECT ?, id, ? FROM users WHERE username = ?",
                         (token, role if role in ("view", "edit") else "view", name))
    cols = [c for c in _columns(conn, "shares") if c != "allowed_users"]
    old = ", ".join("COALESCE(u.id, '')" if c == "created_by" else f"s.{c}" for c in cols)
    _rebuild_table(conn, _V25_USERS_SCHEMA, "shares", ", ".join(cols),
                   f"SELECT {old} FROM shares s LEFT JOIN users u ON u.username = s.created_by")
    conn.execute(f"DELETE FROM mcp_oauth WHERE kind IN ({', '.join('?' * len(_V25_NAMED_OAUTH))})", _V25_NAMED_OAUTH)
    _v25_reseal_publisher_sessions(conn)


def _v25_reseal_publisher_sessions(conn) -> None:
    """A publisher snapshot is sealed with the account it belongs to
    (gamma/publisher_sessions.py checks it on use): seal each under the id.
    One that no longer opens could never be used again and goes."""
    rows = conn.execute("SELECT user_id, host, encrypted FROM publisher_sessions").fetchall()
    if not rows:
        return
    from cryptography.fernet import InvalidToken

    from .publisher_sessions import cipher  # local: the key file is only needed here

    box = cipher()
    for user_id, host, encrypted in rows:
        try:
            payload = json.loads(box.decrypt(encrypted.encode("ascii")))
        except (InvalidToken, ValueError):
            conn.execute("DELETE FROM publisher_sessions WHERE user_id = ? AND host = ?", (user_id, host))
            continue
        payload["user"] = user_id
        conn.execute("UPDATE publisher_sessions SET encrypted = ? WHERE user_id = ? AND host = ?",
                     (box.encrypt(json.dumps(payload).encode()).decode("ascii"), user_id, host))


def _v25_actor(actor: str, ids: dict, known: set) -> str:
    """A writer as step 25 records it: an account's name becomes its id; an
    id, a label of a writer that is no account and '' stay; a name no
    account has becomes ''."""
    if not actor or actor in known or actor.startswith(_V25_LINK_PREFIX) or actor == _V25_MIRROR_ACTOR:
        return actor
    return ids.get(actor, "")


def _v25_actors(pdb, ids: dict, known: set) -> None:
    """One workspace's op log, tombstones and trashed pages name the id."""
    for table in ("page_ops", "deleted_pages"):
        for actor, in pdb.execute(f"SELECT DISTINCT actor FROM {table}").fetchall():
            new = _v25_actor(actor, ids, known)
            if new != actor:
                pdb.execute(f"UPDATE {table} SET actor = ? WHERE actor = ?", (new, actor))
    for page_id, props in pdb.execute(
            "SELECT id, properties FROM unified_blocks WHERE parent_id = 'trash'").fetchall():
        try:
            data = json.loads(props or "{}")
        except ValueError:
            continue
        by = data.get("deleted_by")
        new = _v25_actor(by, ids, known) if isinstance(by, str) else by
        if new != by:
            pdb.execute("UPDATE unified_blocks SET properties = ? WHERE id = ?",
                        (json.dumps({**data, "deleted_by": new}), page_id))
    pdb.commit()


def _v26_block_columns(conn: sqlite3.Connection) -> None:
    """Every workspace's block table gains its typed hot fields, indexed:
    ``page_id`` (stored, filled in by the parent walk — the page a row lives
    under, '' on the reserved rows) and the generated ``kind`` and
    ``doc_id`` (gamma/normalize.py ``block_columns``, which a restored older
    backup goes through as well). One transaction per file; a file that has
    them is left as it is."""
    _each_pages_db("26 (block_columns)", block_columns)


def _v27_page_changes(conn: sqlite3.Connection) -> None:
    """Every workspace's pages.db gains its change log, ``page_changes``
    (gamma/normalize.py ``page_changes``, which a restored older backup goes
    through as well): a row per page with seqs in the order the pages were
    last written — live in the library, deleted in Recently deleted — then
    one per ``deleted_pages`` tombstone, which is dropped. One transaction
    per file. A mirror's cursors into the old time-ordered feeds mean
    nothing in the log: they start over (``''``), and the next round walks
    both feeds whole, finding nothing to do for a page that did not move."""
    _each_pages_db("27 (page_changes)", page_changes)
    conn.execute("UPDATE mirrors SET remote_cursor = '', local_cursor = '' "
                 "WHERE remote_cursor != '' OR local_cursor != ''")
    conn.commit()


def _v28_chats_and_notes_index(conn: sqlite3.Connection) -> None:
    """Every workspace's pages.db takes what its data.db held that is not
    derived, and the notes index: the AI chats move in (gamma/normalize.py
    ``pages_db_chats`` — ``chats.block_id`` becomes ``bucket``), the notes
    index is created there and built from the blocks (``block_fts``: the
    view, the FTS5 table, the triggers), and data.db drops its own notes
    index and bookkeeping (``normalize_data_db``). A restored older backup
    goes through the same. The files are at step 27's shape: no frozen
    statements first. Re-running finds the chats moved and builds the
    index again."""
    _each_pages_db("28 (chats_and_notes_index)", _v28_workspace, schema=())


def _v28_workspace(pdb: sqlite3.Connection) -> None:
    data_db = Path(pdb.execute("PRAGMA database_list").fetchone()[2]).with_name("data.db")
    pages_db_chats(pdb, data_db)
    block_fts(pdb)
    if data_db.is_file():
        with closing(sqlite3.connect(str(data_db))) as ddb:
            normalize_data_db(ddb)


def _v29_folder_blocks(conn: sqlite3.Connection) -> None:
    """Folders and labels become blocks (docs/dev/home_library.md). Every
    workspace's pages.db: the ``kind`` column gains its ``folder`` /
    ``label`` cases (``block_columns``), and the folder and label trees are
    built from the paths and names in use, the pages' filing and the folder
    chats rewritten to their ids (``folder_blocks``; a restored older backup
    goes through both). Then in users.db, per workspace: a folder share
    names its folder's id (one whose folder is gone is deleted), and each
    account's ``pinned-folders`` pref becomes ``pinned`` on those folders —
    the newest pin of any member, as the folder is one block for all of
    them — and is dropped. Re-runnable: a converted file is left as it is,
    and the users.db half resolves the paths against the trees it finds."""
    _each_pages_db("29 (folder_blocks)", lambda pdb: _v29_workspace(conn, pdb), schema=())
    conn.execute("DELETE FROM user_prefs WHERE key = 'pinned-folders'")
    conn.commit()


def _v29_workspace(conn: sqlite3.Connection, pdb: sqlite3.Connection) -> None:
    block_columns(pdb)
    folder_blocks(pdb)
    ws = Path(pdb.execute("PRAGMA database_list").fetchone()[2]).parent.name
    folders = {r[0] for r in pdb.execute("SELECT id FROM unified_blocks WHERE page_id = ?", (FOLDERS,))}

    def folder_of(value: str) -> str:
        if value in folders:
            return value
        found = folder_by_path(pdb, [s for s in value.split("/") if s.strip()])
        return found[0] if found else ""

    pins: dict[str, str] = {}
    for (raw,) in conn.execute("SELECT value FROM user_prefs WHERE key = 'pinned-folders' AND workspace_id = ?",
                               (ws,)).fetchall():
        try:
            listed = json.loads(raw)
        except ValueError:
            continue
        for pin in listed if isinstance(listed, list) else []:
            folder_id = folder_of(str(pin.get("path") or "")) if isinstance(pin, dict) else ""
            if folder_id:
                pins[folder_id] = max(pins.get(folder_id, ""), str(pin.get("at") or "") or page_now())
    for folder_id, at in pins.items():
        props = json.loads(pdb.execute("SELECT properties FROM unified_blocks WHERE id = ?", (folder_id,)).fetchone()[0])
        if str(props.get("pinned") or "") < at:
            pdb.execute("UPDATE unified_blocks SET properties = ? WHERE id = ?",
                        (json.dumps({**props, "pinned": at}), folder_id))
    pdb.commit()
    for token, value in conn.execute("SELECT token, folder FROM shares WHERE workspace_id = ? AND folder != ''",
                                     (ws,)).fetchall():
        folder_id = folder_of(value)
        # One share per folder (idx_shares_folder): a second path that
        # resolves to the same folder (a case variant) would keep its path
        # and never open, so it goes like a share whose folder is gone.
        if folder_id and folder_id != value:
            folder_id = "" if conn.execute("UPDATE OR IGNORE shares SET folder = ? WHERE token = ?",
                                           (folder_id, token)).rowcount == 0 else folder_id
        if not folder_id:
            conn.execute("DELETE FROM share_users WHERE token = ?", (token,))
            conn.execute("DELETE FROM shares WHERE token = ?", (token,))
    conn.commit()


def _v30_highlight_shape(conn: sqlite3.Connection) -> None:
    """The highlight shape (gamma/highlights.py). Every workspace's
    pages.db: the ``kind`` column's ``highlight`` case reads
    ``pdf_position`` (``block_columns``), and the blocks take the shape
    (``highlight_shape``: the block id is the highlight's id, a position
    keeps the page size once, ``pdf_page`` goes but on text boxes, links
    to a highlight name its block, a page's PDF URL is derived from its
    ``doc_id``). Nothing is stamped or touched: a shape is no edit, and
    a mirror and its remote upgraded apart rewrite their copies of a page
    alike. users.db is untouched. Re-runnable: a converted file is left as
    it is; a restored older backup goes through the same."""
    _each_pages_db("30 (highlight_shape)", _v30_workspace, schema=())


def _v30_workspace(pdb: sqlite3.Connection) -> None:
    block_columns(pdb)
    highlight_shape(pdb)


def _v31_session_columns(conn: sqlite3.Connection) -> None:
    """``sessions`` loses ``guest_date``, a column the guest login wrote and
    nothing read: the table is rebuilt in its db.USERS_SCHEMA shape with its
    rows, so every session stays signed in. This is the newest step, so it
    builds from the live statements; a step that moves ``sessions`` on
    again freezes them. A table without the column is left as it is."""
    cols = [c for c in _columns(conn, "sessions") if c != "guest_date"]
    if len(cols) < len(_columns(conn, "sessions")):
        _rebuild_table(conn, USERS_SCHEMA, "sessions", ", ".join(cols), f"SELECT {', '.join(cols)} FROM sessions")
    conn.commit()


def _v32_share_token_workspace(conn: sqlite3.Connection) -> None:
    """A share token carries its workspace, ``<workspace id>.<secret>``
    (``db.share_token_workspace``), so a router can place share traffic by
    the prefix without a lookup. Every token of ``shares`` without a dot
    (the bare secret every share had until now) gains its share's workspace
    id and a dot in front, and the ``share_users`` rows keyed by it follow,
    in one transaction. Links sent out before this step stop opening.
    Re-runnable: a token with a dot is left as it is."""
    conn.execute("UPDATE share_users SET token = (SELECT s.workspace_id || '.' || s.token FROM shares s "
                 "WHERE s.token = share_users.token) "
                 "WHERE instr(token, '.') = 0 AND token IN (SELECT token FROM shares)")
    conn.execute("UPDATE shares SET token = workspace_id || '.' || token WHERE instr(token, '.') = 0")
    conn.commit()


def _v33_page_ops_batch_id(conn: sqlite3.Connection) -> None:
    """Every workspace's op log keeps the client's name for each batch
    (gamma/ops.py ``apply_ops``): ``page_ops`` gains ``batch_id`` and
    ``cursor`` ('' on the rows logged before) and the unique index on page,
    client and batch id (gamma/normalize.py ``page_ops_batch_id``, which a
    restored older backup goes through as well), so a retried batch is
    answered from its row across restarts instead of from memory. No frozen
    statements first (``schema=()``); users.db is untouched. Re-runnable: a
    file that has them is left as it is."""
    _each_pages_db("33 (page_ops_batch_id)", page_ops_batch_id, schema=())


# The account-wide pref keys step 34 leaves in users.db (db.USER_PREF_KEYS
# when it was frozen, so a key added to or dropped from that set later
# leaves the step as it is).
_V34_ACCOUNT_WIDE = ("ai-provider", "ai-settings", "notices-seen", "profile", "profile-base", "reminders-done",
                     "search-services", "translate-engines", "zotero-account")


def _v34_workspace_prefs(ws: str, pages: sqlite3.Connection, data) -> None:
    """The prefs that name a workspace's pages (open tabs, recents, reading
    positions: every key but the account-wide ones, ``_V34_ACCOUNT_WIDE``)
    move into the workspace. Its pages.db gains ``workspace_prefs``
    (db.WORKSPACE_PREFS_SCHEMA), and the rows users.db ``user_prefs`` holds
    under the workspace's id are copied in through a read connection of the
    step's own; a row the workspace has at the same or a later time is kept,
    so a second run changes nothing and never undoes a later write. A
    backup's copy (``ws`` '') has nothing to copy: its table starts empty.
    users.db is not written: the rows stay where a rerun, or a workspace
    still behind the step, reads them."""
    pages.execute(WORKSPACE_PREFS_SCHEMA)
    if not ws or not config.USERS_DB.is_file():
        return
    with closing(sqlite3.connect(str(config.USERS_DB), timeout=BUSY_TIMEOUT_S)) as users:
        if not users.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_prefs'").fetchone():
            return
        rows = users.execute(
            "SELECT user_id, key, value, updated_at FROM user_prefs WHERE workspace_id = ? "
            f"AND key NOT IN ({', '.join('?' * len(_V34_ACCOUNT_WIDE))})", (ws, *_V34_ACCOUNT_WIDE)).fetchall()
    pages.executemany(
        "INSERT INTO workspace_prefs (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) "
        "ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at "
        "WHERE excluded.updated_at > workspace_prefs.updated_at", rows)



# users.db ``folder_links`` as schema version 35 shaped it, frozen: step 35
# creates it from this, and step 36 brings a table release 0.2.16 shaped
# otherwise to it. ``workspace_id`` is a workspace of this server or, with
# ``remote_url``, of the other server, so it is no foreign key.
_V35_FOLDER_LINKS = """CREATE TABLE IF NOT EXISTS folder_links (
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
        token_id TEXT NOT NULL DEFAULT ''
    )"""


def _v35_folder_links(conn: sqlite3.Connection) -> None:
    """users.db gains ``folder_links`` (gamma/folder_links.py): the folders
    kept as directories on disk, with the change-log seq and the status of
    their last round, and for a folder of another Gamma server that
    server's address and a token of it (``remote_url``, ``token``,
    ``token_id``), in the frozen shape ``_V35_FOLDER_LINKS``. Re-runnable:
    the statement is ``IF NOT EXISTS``. No workspace is touched."""
    conn.execute(_V35_FOLDER_LINKS)
    conn.commit()


# The remote source's columns, which release 0.2.16's folder_links lacked.
_V36_COLUMNS = (("remote_url", "TEXT NOT NULL DEFAULT ''"), ("token", "TEXT NOT NULL DEFAULT ''"),
                ("token_id", "TEXT NOT NULL DEFAULT ''"))


def _v36_folder_links_remote(conn: sqlite3.Connection) -> None:
    """``folder_links`` in the shape ``_V35_FOLDER_LINKS`` wherever an
    earlier build shaped it otherwise. Release 0.2.16 created the table
    with ``workspace_id`` a foreign key to ``workspaces`` and without the
    remote source's columns, and added the columns as its own step 36, so
    its data is stamped 36 already; the release after folded the columns
    into step 35, dropped the foreign key (a link to another server's
    workspace cannot satisfy it) and, by mistake, the version with it,
    which made that data "newer" than the code. This step is what makes
    36 current again: a 0.2.16 directory is simply current (its foreign
    key stays, inert: no connection turns ``foreign_keys`` on), and a
    directory at 35 gets the table created if missing, each missing
    column added, and a table that has the foreign key rebuilt without
    it, rows kept. Re-runnable. No workspace is touched."""
    conn.execute(_V35_FOLDER_LINKS)
    have = _columns(conn, "folder_links")
    for name, decl in _V36_COLUMNS:
        if name not in have:
            conn.execute(f"ALTER TABLE folder_links ADD COLUMN {name} {decl}")
    ddl = conn.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'folder_links'").fetchone()[0]
    if "REFERENCES" in ddl:
        cols = ", ".join(_columns(conn, "folder_links"))
        conn.execute("ALTER TABLE folder_links RENAME TO folder_links_v35")
        conn.execute(_V35_FOLDER_LINKS)
        conn.execute(f"INSERT INTO folder_links ({cols}) SELECT {cols} FROM folder_links_v35")
        conn.execute("DROP TABLE folder_links_v35")
    conn.commit()


# The columns a link to disk gained with files followed and PDFs sent back
# (gamma/folder_links.py): its kind, a file link's page and what it knows
# of the file, and whether PDFs changed on disk go back to Gamma.
_V46_COLUMNS = (("kind", "TEXT NOT NULL DEFAULT 'folder'"), ("page_id", "TEXT NOT NULL DEFAULT ''"),
                ("push", "INTEGER NOT NULL DEFAULT 0"), ("state", "TEXT NOT NULL DEFAULT '{}'"))


def _v46_folder_links_push(conn: sqlite3.Connection) -> None:
    """``folder_links`` gains ``kind`` (``folder``, what every link so far
    is, or ``file``), ``page_id``, ``push`` and ``state``
    (``_V46_COLUMNS``): a link may now follow one PDF on disk into a page,
    and a folder link may send PDFs changed on disk back. The table is
    created first where it is missing, in step 35's frozen shape with step
    36's columns. Re-runnable: a column is added only where ``_columns()``
    lacks it. No workspace is touched."""
    conn.execute(_V35_FOLDER_LINKS)
    have = _columns(conn, "folder_links")
    for name, decl in _V36_COLUMNS + _V46_COLUMNS:
        if name not in have:
            conn.execute(f"ALTER TABLE folder_links ADD COLUMN {name} {decl}")
    conn.commit()


def _v37_highlight_colors(ws: str, pages: sqlite3.Connection, data) -> None:
    """A block's ``properties.color`` (a highlight's, gamma/colors.py) is
    ``#rrggbbaa``: every stored ``rgba(…)`` / ``#rrggbb`` string takes that
    spelling, hue and alpha unchanged, and one that is no colour goes
    (readers draw the default for it). The rows are rewritten in place,
    nothing is stamped — a spelling is no edit, and a mirror and its remote
    upgraded apart rewrite their copies of a page alike. Re-runnable: a
    converted row reads as itself. The SQL filter keeps a file with no
    such row at one query."""
    cols = _columns(pages, "unified_blocks")
    if not cols:
        return  # an old copy without the table gets it from the schema statements
    changed = []
    for block_id, raw in pages.execute(
            "SELECT id, properties FROM unified_blocks WHERE properties LIKE '%\"color\":%'").fetchall():
        try:
            props = json.loads(raw) if raw else None
        except ValueError:
            continue
        if not isinstance(props, dict) or "color" not in props:
            continue
        new = normalize_color(props["color"])
        if new == props["color"]:
            continue
        if new is None:
            del props["color"]
        else:
            props["color"] = new
        changed.append((json.dumps(props), block_id))
    pages.executemany("UPDATE unified_blocks SET properties = ? WHERE id = ?", changed)


def _v38_recording_kind(ws: str, pages: sqlite3.Connection, data) -> None:
    """The generated ``kind`` gains its ``recording`` case (a ``recording``
    object, gamma/recording.py), after ``sheet``: ``block_columns`` finds
    the column's stored definition outdated and adds it again, with its
    index and the generated columns after it. It commits what it rebuilt
    itself, ahead of the stamp; a rerun finds the current definition and
    changes nothing. Nothing is stamped or touched: the column is derived."""
    if _columns(pages, "unified_blocks"):  # an old copy without the table gets it from the schema statements
        block_columns(pages)


# users.db ``reminders_done`` as schema version 39 shaped it, frozen: step
# 39 creates it from this.
_V39_REMINDERS_DONE = """CREATE TABLE IF NOT EXISTS reminders_done (
        user_id TEXT NOT NULL,
        key TEXT NOT NULL,
        workspace_id TEXT NOT NULL DEFAULT '',
        done_at TEXT NOT NULL,
        PRIMARY KEY (user_id, key)
    )"""


def _v39_reminders_done(conn: sqlite3.Connection) -> None:
    """users.db gains ``reminders_done`` (gamma/mentions.py), a row per
    reminder an account has dismissed, in place of the account-wide
    ``reminders-done`` pref, one JSON object ``{key: when}`` that kept the
    latest 500. Each account's pref becomes its rows, under workspace ''
    (the account's next listing of its reminders places them). Re-runnable:
    a row there already is kept. The pref rows are left as they are;
    nothing reads them after the step. No workspace is touched."""
    conn.execute(_V39_REMINDERS_DONE)
    # keyed by account id since step 25; the tests' v24 copies stamped later are not, and hold none
    if "user_id" in _columns(conn, "user_prefs"):
        for user_id, raw in conn.execute("SELECT user_id, value FROM user_prefs "
                                         "WHERE workspace_id = '' AND key = 'reminders-done'").fetchall():
            try:
                marks = json.loads(raw)
            except ValueError:
                continue
            if isinstance(marks, dict):
                conn.executemany("INSERT OR IGNORE INTO reminders_done (user_id, key, done_at) VALUES (?, ?, ?)",
                                 [(user_id, key, str(at)) for key, at in marks.items()])
    conn.commit()


# users.db ``inbox_items`` and its indexes, and the column ``share_users``
# gains, as schema version 40 shaped them, frozen: step 40 creates and adds
# them from these.
_V40_INBOX_ITEMS = [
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
        archived_at TEXT
    )""",
    "CREATE INDEX IF NOT EXISTS idx_inbox_user ON inbox_items(user_id, at)",
    "CREATE INDEX IF NOT EXISTS idx_inbox_unread ON inbox_items(user_id) WHERE read_at IS NULL AND archived_at IS NULL",
    "CREATE INDEX IF NOT EXISTS idx_inbox_comment ON inbox_items(comment_id) WHERE comment_id != ''",
]
_V40_SHARE_USERS_ADDED_AT = "ALTER TABLE share_users ADD COLUMN added_at TEXT NOT NULL DEFAULT ''"


def _v40_comments_inbox(conn: sqlite3.Connection) -> None:
    """users.db gains ``inbox_items`` (each account's Inbox,
    docs/dev/comments.md "The inbox") with its indexes, and ``share_users``
    gains ``added_at`` (when a person was invited; '' on the rows already
    there). Re-runnable: the table and indexes are ``IF NOT EXISTS``, the
    column is added only where it is missing (a ``share_users`` that is
    missing altogether gets it from the schema statements). No workspace is
    touched: the comments table is additive, and every pages.db gets it from
    ``db.PAGES_SCHEMA`` when it opens (migrations.md rule 2)."""
    for stmt in _V40_INBOX_ITEMS:
        conn.execute(stmt)
    cols = _columns(conn, "share_users")
    if cols and "added_at" not in cols:
        conn.execute(_V40_SHARE_USERS_ADDED_AT)
    conn.commit()


def _v41_ink_v2(ws: str, pages: sqlite3.Connection, data) -> None:
    """The stroke file moves to ``gamma-ink`` version 2 (gamma/ink.py
    ``upgrade_v1``, docs/dev/handwriting.md "Upgrading version 1"): for
    every block whose properties name an ``ink_url``, the file is read from
    the workspace's uploads; a version 1 (or unversioned) one is converted,
    its canonical bytes written as a NEW upload named by their sha256 (the
    naming ``POST /api/upload-ink`` uses) and the block's ``ink_url`` set
    to that name, ``ink_strokes`` and ``pdf_position`` untouched; the old
    file is left for the orphan cleanup. The first step that writes upload
    files (rule 4's exception); nothing is rewritten in place. A version 2
    file is skipped, so a rerun changes nothing; a file that cannot be read
    or converted is logged and its block left as it is. Pure, so every copy
    of the workspace mints the same names and a mirror's digest sync
    agrees once both sides have run it. Nothing is stamped or touched."""
    from . import ink as inkmod
    if not _columns(pages, "unified_blocks"):
        return  # an old copy without the table gets it from the schema statements
    # the uploads beside this pages.db: the live workspace's or a backup's unpacked copy
    file = pages.execute("PRAGMA database_list").fetchone()[2]
    if not file:
        return  # an in-memory database has none
    uploads = Path(file).with_name("uploads")
    where = f"workspace {ws}" if ws else "a backup's copy"
    converted: dict[str, str] = {}  # old upload name -> new (one file, many blocks)
    changed = []
    for block_id, raw in pages.execute(
            "SELECT id, properties FROM unified_blocks WHERE properties LIKE '%\"ink_url\":%'").fetchall():
        try:
            props = json.loads(raw) if raw else None
        except ValueError:
            continue
        m = inkmod._UPLOAD_RE.search(props.get("ink_url") or "") if isinstance(props, dict) else None
        if not m:
            continue
        name = m.group(1)
        if name not in converted:
            converted[name] = _upgrade_ink_file(uploads, name, where)
        if converted[name] and converted[name] != name:
            props["ink_url"] = f"/api/uploads/{converted[name]}"
            changed.append((json.dumps(props), block_id))
    pages.executemany("UPDATE unified_blocks SET properties = ? WHERE id = ?", changed)
    if changed:
        log.info(f"[migrate] {where}: {len(changed)} handwriting blocks moved to gamma-ink version 2")


def _upgrade_ink_file(uploads: Path, name: str, where: str) -> str:
    """One stored ``.ink``: its name when it is not version 1 (version 2
    already, or a newer file this release does not write; or it cannot be
    read: logged), else the name of the converted copy written beside
    it."""
    from . import ink as inkmod
    from .storage import content_digest, write_atomic
    path = uploads / name
    try:
        obj = inkmod.load_json(path.read_bytes())
        if obj.get("version", 1) != 1:
            return name
        data = inkmod.dumps(inkmod.upgrade_v1(obj))
        inkmod.parse_ink(data)  # the converted file must be a valid version 2 drawing
    except (OSError, inkmod.InkError, ValueError, TypeError, AttributeError) as e:
        log.warning(f"[migrate] {where}: handwriting file {name} left as it is: {e}")
        return name
    new = f"{content_digest(data)}.ink"
    if not (uploads / new).is_file():
        write_atomic(uploads / new, data)
    return new


_V42_CLOUD_INVITATIONS = [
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
]


def _v42_cloud_invitations(conn: sqlite3.Connection) -> None:
    """users.db gains ``pending_share_users`` (a share's invitations by
    Gamma Cloud username, gamma/shares.py) with its subject index, and
    ``join_requests`` (Gamma Cloud accounts asking to join under the
    ``invited`` policy, gamma/join_requests.py), from the step's frozen
    statements. Re-runnable: both are ``IF NOT EXISTS``. No workspace is
    touched."""
    for stmt in _V42_CLOUD_INVITATIONS:
        conn.execute(stmt)
    conn.commit()


# users.db ``email_invites`` and its two indexes as schema version 43
# shaped them, frozen: step 43 creates them from these.
_V43_EMAIL_INVITES = [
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
]


def _v43_email_invites(conn: sqlite3.Connection) -> None:
    """users.db gains ``email_invites`` (invitations by e-mail address to
    this server, a shared workspace or a share, gamma/email_invites.py)
    with its target and link indexes, from the step's frozen statements.
    Re-runnable: all three are ``IF NOT EXISTS``. No workspace is
    touched."""
    for stmt in _V43_EMAIL_INVITES:
        conn.execute(stmt)
    conn.commit()


def _v44_picture_kind(ws: str, pages: sqlite3.Connection, data) -> None:
    """The generated ``kind`` gains its ``picture`` case (a ``picture``
    object, gamma/picture.py), after ``text_box``: ``block_columns`` finds
    the column's stored definition outdated and adds it again, with its
    index and the generated columns after it. It commits what it rebuilt
    itself, ahead of the stamp; a rerun finds the current definition and
    changes nothing. Nothing is stamped or touched: the column is derived."""
    if _columns(pages, "unified_blocks"):  # an old copy without the table gets it from the schema statements
        block_columns(pages)


# users.db ``zotero_links`` and its owner-library index as schema version 45
# shaped them, frozen: step 45 creates them from these.
_V45_ZOTERO_LINKS = [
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
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_zotero_links_owner_library ON zotero_links(owner, library)",
]


def _v45_zotero_links(conn: sqlite3.Connection) -> None:
    """users.db gains ``zotero_links`` (personal workspaces kept in step
    with a Zotero library, gamma/zotero_sync.py) and its unique index on
    (owner, library), from the step's frozen statements. Re-runnable: both
    are ``IF NOT EXISTS``, and a table an earlier shape of this step made
    without the index keeps, of the links one owner made of one library,
    the oldest. No workspace is touched (the link's per-object tables are
    additive in pages.db)."""
    conn.execute(_V45_ZOTERO_LINKS[0])
    conn.execute("DELETE FROM zotero_links WHERE EXISTS (SELECT 1 FROM zotero_links o WHERE o.owner = "
                 "zotero_links.owner AND o.library = zotero_links.library AND (o.created_at, o.rowid) < "
                 "(zotero_links.created_at, zotero_links.rowid))")
    for stmt in _V45_ZOTERO_LINKS[1:]:
        conn.execute(stmt)
    conn.commit()


def _v47_parent_page(ws: str, pages: sqlite3.Connection, data) -> None:
    """``unified_blocks`` gains the generated ``parent_page`` (the page a
    sub-page is inside, its ``properties.parent_page``:
    blocks_store.page_parents) and its partial index ``idx_ub_parent_page``:
    ``block_columns`` adds the missing column after the others, with the
    index. It commits what it added itself, ahead of the stamp; a rerun
    finds the column and changes nothing. Nothing is stamped or touched:
    the column is derived, so the step leaves the workspace format as it
    is (``DERIVED_STEPS``)."""
    if _columns(pages, "unified_blocks"):  # an old copy without the table gets it from the schema statements
        block_columns(pages)


def _v48_deleted_with(ws: str, pages: sqlite3.Connection, data) -> None:
    """``unified_blocks`` gains the generated ``deleted_with`` (the page a
    page in Recently deleted went there with, its
    ``properties.deleted_with``: ops.trash_page) and its partial index
    ``idx_ub_deleted_with``, so the trash's reads of what went with a page
    (``ops._went_with``) are indexed: ``block_columns`` adds the missing
    column after the others, with the index, as step 47 does. Nothing is
    stamped or touched: the column is derived (``DERIVED_STEPS``)."""
    if _columns(pages, "unified_blocks"):
        block_columns(pages)


# users.db ``content_reports`` and its state index as schema version 49
# shaped them, frozen: step 49 creates them from these.
_V49_CONTENT_REPORTS = [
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
]


def _v49_content_reports(conn: sqlite3.Connection) -> None:
    """users.db gains ``content_reports`` (reports of comments, pages and AI
    replies, gamma/reports.py) and its state index, from the step's frozen
    statements. Re-runnable: both are ``IF NOT EXISTS``. No workspace is
    touched."""
    for stmt in _V49_CONTENT_REPORTS:
        conn.execute(stmt)
    conn.commit()


def _v50_folder_links_pull(conn: sqlite3.Connection) -> None:
    """``folder_links`` gains ``pull``, whether Gamma's changes reach the
    disk: on, what a folder link has always done, off on a file link, which
    Gamma never writes. ``push`` keeps its column and may now say 2,
    everything. Re-runnable: the column is added only where ``_columns()``
    lacks it. No workspace is touched."""
    if "pull" not in _columns(conn, "folder_links"):
        conn.execute("ALTER TABLE folder_links ADD COLUMN pull INTEGER NOT NULL DEFAULT 1")
    conn.execute("UPDATE folder_links SET pull = 0 WHERE kind = 'file'")
    conn.commit()


def _v51_integration_workspaces(conn: sqlite3.Connection) -> None:
    """``integration_tokens`` gains ``workspaces``, the workspaces a read
    token's MCP connection may read beside its own (gamma/integrations.py):
    ``''`` on every token so far, its workspace alone. Re-runnable: the
    column is added only where ``_columns()`` lacks it. No workspace is
    touched."""
    if "workspaces" not in _columns(conn, "integration_tokens"):
        conn.execute("ALTER TABLE integration_tokens ADD COLUMN workspaces TEXT NOT NULL DEFAULT ''")
    conn.commit()


def _v56_integration_edits(conn: sqlite3.Connection) -> None:
    """``integration_tokens`` gains ``edits``, the workspaces a read or
    feedback token's MCP connection may also change notes in
    (gamma/integrations.py ``edit_grant``): ``''`` on every token so far,
    which edits nothing. Re-runnable: the column is added only where
    ``_columns()`` lacks it. No workspace is touched."""
    if "edits" not in _columns(conn, "integration_tokens"):
        conn.execute("ALTER TABLE integration_tokens ADD COLUMN edits TEXT NOT NULL DEFAULT ''")
    conn.commit()


def _v57_integration_asks(conn: sqlite3.Connection) -> None:
    """``integration_tokens`` gains ``asks``: whether a connection that may
    edit notes asks the person before each change (gamma/mcp_server.py
    ``_ask``), 1 on every token so far. Re-runnable: the column is added only
    where ``_columns()`` lacks it. No workspace is touched."""
    if "asks" not in _columns(conn, "integration_tokens"):
        conn.execute("ALTER TABLE integration_tokens ADD COLUMN asks INTEGER NOT NULL DEFAULT 1")
    conn.commit()


def _v61_integration_comments(conn: sqlite3.Connection) -> None:
    """``integration_tokens`` gains ``comments``, the workspaces of those a
    read token's connection reads that it may comment in
    (gamma/integrations.py ``comment_grant``: the Comment level, shaped as
    ``edits``), ``''`` on every token so far; and the scope ``feedback``
    goes: such a token, which replied to and resolved the threads on a work
    folder's files, becomes a ``read`` token that comments in every
    workspace it reads (``'*'`` for one reading every workspace, else the
    ids it reads, its own first). Re-runnable: the column is added only
    where ``_columns()`` lacks it, and a rerun finds no ``feedback``
    token. No workspace is touched."""
    if "comments" not in _columns(conn, "integration_tokens"):
        conn.execute("ALTER TABLE integration_tokens ADD COLUMN comments TEXT NOT NULL DEFAULT ''")
    rows = conn.execute("SELECT id, workspace_id, workspaces FROM integration_tokens WHERE scope = 'feedback'").fetchall()
    for token_id, primary, value in rows:
        if value == "*":
            comments = "*"
        else:
            try:
                ids = [w for w in json.loads(value) if isinstance(w, str)] if value else []
            except ValueError:
                ids = []
            comments = json.dumps(ids or [primary])
        conn.execute("UPDATE integration_tokens SET scope = 'read', comments = ? WHERE id = ?", (comments, token_id))
    conn.commit()


def _v52_page_documents(ws: str, pages: sqlite3.Connection, data) -> None:
    """A block's document becomes one property, ``doc``
    (gamma/documents/model.py, docs/dev/documents.md):
    ``normalize.page_documents`` rewrites the flat ``doc_id`` /
    ``source_url`` / ``original_filename`` / ``linked_file`` of every row,
    and the mirror's stored bases, and ``block_columns`` gives the generated
    ``doc_id`` column its definition (the hash of the document a row owns),
    dropping and re-adding ``doc_id``, ``parent_page`` and ``deleted_with``
    with their indexes. ``block_columns`` commits, the rewrite with it; a
    rerun finds nothing of the old shape and the columns current. Nothing
    is stamped or touched: a shape is no edit. Not derived: the stored
    properties change, so the workspace format moves to 52."""
    if not _columns(pages, "unified_blocks"):
        return  # an old copy without the table gets it from the schema statements
    changed = page_documents(pages)
    block_columns(pages)
    if changed:
        where = f"workspace {ws}" if ws else "a backup's copy"
        log.info(f"[migrate] {where}: {changed} blocks' documents moved into one doc property")


def _v53_folder_links_library(conn: sqlite3.Connection) -> None:
    """``folder_links`` gains ``library``, a work folder's switch: whether
    the pages of the files it tracks are library documents too
    (docs/dev/work_folders.md). It is on for every vault that becomes a work
    folder at its first round after the upgrade (a folder of this server
    that pushes everything), so their pages stay in the library; off for
    every other link. Re-runnable: the column is added only where
    ``_columns()`` lacks it, and the update sets the same rows again. No
    workspace is touched: the vault stamps its pages itself, since only
    this computer knows its links."""
    if "library" not in _columns(conn, "folder_links"):
        conn.execute("ALTER TABLE folder_links ADD COLUMN library INTEGER NOT NULL DEFAULT 0")
    conn.execute("UPDATE folder_links SET library = 1 WHERE kind = 'folder' AND push = 2 AND remote_url = '' "
                 "AND folder_id != 'root'")
    conn.commit()


def _v53_work_folders(ws: str, pages: sqlite3.Connection, data) -> None:
    """``unified_blocks`` gains the generated ``work_folder`` (the work
    folder a page is a file of, its ``properties.work_folder``) and
    ``first_folder`` (the first of its ``properties.folders``) and the
    partial indexes ``idx_ub_listing``, ``idx_ub_dir`` and
    ``idx_ub_work_folder``: ``block_columns`` adds the missing columns after
    the others, with the indexes, as step 47 does. Nothing is stamped or
    touched: the columns are derived (``DERIVED_STEPS``)."""
    if _columns(pages, "unified_blocks"):
        block_columns(pages)


def _v54_inbox_agent(conn: sqlite3.Connection) -> None:
    """``inbox_items`` gains ``agent``, the display name of the integration
    token whose write made an item (docs/dev/comments.md "The inbox"):
    ``''`` on every item so far, a person's. Re-runnable: the column is
    added only where ``_columns()`` lacks it. No workspace is touched."""
    columns = _columns(conn, "inbox_items")
    if columns and "agent" not in columns:
        conn.execute("ALTER TABLE inbox_items ADD COLUMN agent TEXT NOT NULL DEFAULT ''")
    conn.commit()


# The columns step 54 adds to ``comments``, in order, as it adds them.
_V54_COMMENT_COLUMNS = (("agent", "TEXT NOT NULL DEFAULT ''"), ("agent_id", "TEXT NOT NULL DEFAULT ''"),
                        ("resolved_agent", "TEXT NOT NULL DEFAULT ''"), ("anchor", "TEXT"))


def _v54_comment_agents(ws: str, pages: sqlite3.Connection, data) -> None:
    """``comments`` gains ``agent``, ``agent_id`` and ``resolved_agent`` (the
    integration token that wrote a comment or resolved a thread, ``''`` on
    every comment so far) and ``anchor`` (the place a thread was opened on,
    gamma/annotations/anchors.py), each added where ``_columns()`` lacks it, in
    that order. No anchor is filled in: a thread from before the step reads
    its place from its block. Nothing is stamped or touched, and the format
    stays: comments never leave the workspace's own copy (``LOCAL_STEPS``).
    An old copy without the table gets it from the schema statements."""
    columns = _columns(pages, "comments")
    if not columns:
        return
    for name, definition in _V54_COMMENT_COLUMNS:
        if name not in columns:
            pages.execute(f"ALTER TABLE comments ADD COLUMN {name} {definition}")


def _v55_positions(ws: str, pages: sqlite3.Connection, data) -> None:
    """The generated ``kind`` reads a region of a picture
    (``image_position``, gamma/highlights.py ``is_region``) and a range of a
    text file (``text_position``, a later step's writer, defined now so one
    rebuild serves both) as ``highlight``, beside ``pdf_position``:
    ``block_columns`` finds the column's stored definition outdated and
    adds it again, with the generated columns after it (``doc_id``,
    ``parent_page``, ``deleted_with``, ``work_folder``, ``first_folder``)
    and their seven indexes; no rowid moves. It commits what it rebuilt
    itself, ahead of the stamp; a rerun finds the current definition and
    changes nothing. Nothing is stamped or touched, but the format moves
    (not in ``DERIVED_STEPS``): an older copy reads a region as a note and
    refuses a listed document (documents.model AT ``listed``, which lands
    with this step), so a clone and its origin pause until both run it."""
    if _columns(pages, "unified_blocks"):  # an old copy without the table gets it from the schema statements
        block_columns(pages)


def _v58_request_via(ws: str, pages: sqlite3.Connection, data) -> None:
    """``feedback_requests`` gains ``via``, how a Send was made: ``session``
    (a person in Gamma) or ``token`` (an integration token), ``''`` on every
    Send so far, which nobody can tell apart now. An agent on this computer
    took only a session's Send, so one made by a script holding the maker's
    token never started it. Added where ``_columns()`` has the table and
    lacks the column; a rerun changes nothing. Step 65 drops the table.
    Requests never left a workspace's own copy (``LOCAL_STEPS``)."""
    columns = _columns(pages, "feedback_requests")
    if columns and "via" not in columns:
        pages.execute("ALTER TABLE feedback_requests ADD COLUMN via TEXT NOT NULL DEFAULT ''")


def _v59_computer_chat_buckets(ws: str, pages: sqlite3.Connection, data) -> None:
    """A computer agent's conversation is about any bucket, as an AI chat
    is (docs/dev/local_agents.md "The chat's computer side"):
    ``computer_chats``' ``page_id`` becomes ``bucket`` and it gains ``dir``,
    where its agent works, and ``computer_chat_runs``' ``page_id`` becomes
    ``bucket``. Every conversation so far is of a file of a work folder, so
    its ``dir`` is that work folder (the page's ``work_folder``), "" for a
    page that is none any more. The index on ``page_id`` goes; the schema
    statements make the one on ``bucket``. Each table changes where
    ``_columns()`` has it with ``page_id``, so a rerun changes nothing and a
    copy without them gets them from the schema statements. Neither table
    leaves a workspace's own copy (``LOCAL_STEPS``)."""
    chats = _columns(pages, "computer_chats")
    if "page_id" in chats:
        pages.execute("DROP INDEX IF EXISTS idx_computer_chats_page")
        pages.execute("ALTER TABLE computer_chats RENAME COLUMN page_id TO bucket")
    if chats and "dir" not in chats:
        pages.execute("ALTER TABLE computer_chats ADD COLUMN dir TEXT NOT NULL DEFAULT ''")
        if _columns(pages, "unified_blocks"):
            pages.execute("UPDATE computer_chats SET dir = COALESCE((SELECT json_extract(b.properties, "
                          "'$.work_folder') FROM unified_blocks b WHERE b.id = computer_chats.bucket "
                          "AND json_type(b.properties, '$.work_folder') = 'text'), '')")
    if "page_id" in _columns(pages, "computer_chat_runs"):
        pages.execute("ALTER TABLE computer_chat_runs RENAME COLUMN page_id TO bucket")


def _v60_comment_agent_ids(ws: str, pages: sqlite3.Connection, data) -> None:
    """A comment a computer's agent wrote names it by the id of every agent
    (gamma/agents.py): ``agent_id`` ``local:<name>`` becomes
    ``computer:<computer>:<name>``. The computer is the run's that answered
    the Send the comment's thread was in: a run another computer held
    (``feedback_request_runs``, its ``holder`` a channel token, the newest
    that read the thread before the comment was written) is that token's
    computer as users.db's ``computers`` names it; a Send with no such run
    was run here (``agents.here_id``, where agents run on this server); a
    Send swept since, or a token gone, leaves "" (an agent on a computer
    no longer known). A rerun finds no ``local:`` id and changes nothing; a
    copy without the Sends' tables names no computer. Comments never leave
    a workspace's own copy (``LOCAL_STEPS``)."""
    from . import agents, local_agents  # local: agents reaches the computers, which import the vaults

    if not _columns(pages, "comments"):
        return
    rows = pages.execute("SELECT id, thread_id, agent_id, created_at FROM comments "
                         "WHERE agent_id LIKE 'local:%'").fetchall()
    if not rows:
        return
    sends = bool(_columns(pages, "feedback_request_threads")) and bool(_columns(pages, "feedback_requests"))
    runs = sends and bool(_columns(pages, "feedback_request_runs"))
    here = None
    with connect_users_db() as users:
        for comment_id, thread_id, agent_id, created_at in rows:
            name = agent_id[len("local:"):]
            holder = pages.execute(
                "SELECT r.holder FROM feedback_request_runs r JOIN feedback_request_threads t "
                "ON t.request_id = r.request_id WHERE t.thread_id = ? AND r.agent = ? AND r.seen_at <= ? "
                "ORDER BY r.seen_at DESC LIMIT 1", (thread_id, name, created_at)).fetchone() if runs else None
            if holder:
                found = users.execute("SELECT computer FROM computers WHERE token_id = ?", (holder[0],)).fetchone()
                computer = found[0] if found else ""
            elif sends and pages.execute(
                    "SELECT 1 FROM feedback_request_threads t JOIN feedback_requests q ON q.id = t.request_id "
                    "WHERE t.thread_id = ? AND q.at <= ?", (thread_id, created_at)).fetchone():
                if here is None:
                    here = agents.here_id() if local_agents.enabled() else ""
                computer = here
            else:
                computer = ""
            pages.execute("UPDATE comments SET agent_id = ? WHERE id = ?",
                          (f"{agents.COMPUTER}{computer}:{name}", comment_id))


def _v62_computer_chat_threads(ws: str, pages: sqlite3.Connection, data) -> None:
    """A comment sent to a computer's agent is a turn of a conversation of
    its thread (docs/dev/local_agents.md "A comment sent to an agent"):
    ``computer_chats`` gains ``thread_id``, "" on every conversation so far
    (each is a chat's). The schema statements make its index after the step.
    Added where ``_columns()`` has the table and lacks the column, so a
    rerun changes nothing and a copy without the table gets it from the
    schema statements. The table never leaves a workspace's own copy
    (``LOCAL_STEPS``)."""
    columns = _columns(pages, "computer_chats")
    if columns and "thread_id" not in columns:
        pages.execute("ALTER TABLE computer_chats ADD COLUMN thread_id TEXT NOT NULL DEFAULT ''")


def _v63_computer_chat_owners(ws: str, pages: sqlite3.Connection, data) -> None:
    """A co-author may use another account's agent (docs/dev/local_agents.md
    "A co-author's turn"): ``computer_chats`` gains ``owner``, the account
    whose agent a conversation talks to, its own ``user_id`` on every
    conversation so far (each was its owner's). Added where ``_columns()``
    has the table and lacks the column, so a rerun changes nothing and a
    copy without the table gets it from the schema statements. The table
    never leaves a workspace's own copy (``LOCAL_STEPS``)."""
    columns = _columns(pages, "computer_chats")
    if columns and "owner" not in columns:
        pages.execute("ALTER TABLE computer_chats ADD COLUMN owner TEXT NOT NULL DEFAULT ''")
        pages.execute("UPDATE computer_chats SET owner = user_id")


def _v64_comment_agent_owners(ws: str, pages: sqlite3.Connection, data) -> None:
    """A comment a computer's agent wrote for a co-author keeps whose agent
    it was (docs/dev/comments.md "Who wrote a comment"): ``comments`` gains
    ``agent_owner``, the username of the agent's owner then, ``''`` on every
    comment so far (none was written for a co-author before the column).
    Added where ``_columns()`` has the table and lacks the column, so a
    rerun changes nothing and a copy without the table gets it from the
    schema statements. Comments never leave a workspace's own copy
    (``LOCAL_STEPS``)."""
    columns = _columns(pages, "comments")
    if columns and "agent_owner" not in columns:
        pages.execute("ALTER TABLE comments ADD COLUMN agent_owner TEXT NOT NULL DEFAULT ''")


def _v65_drop_requests(ws: str, pages: sqlite3.Connection, data) -> None:
    """The Sends go (step 3.7 of docs/research/agents-as-participants-plan.md):
    a comment ticked *Send to* is a turn of its thread's conversation
    (docs/dev/local_agents.md "A comment sent to an agent"), so
    ``feedback_requests``, ``feedback_request_threads`` and
    ``feedback_request_runs`` are dropped with their indexes, the requests
    made before with them. A rerun, and a copy that never had them, finds
    nothing to drop; a backup made before the step restores, the step
    running on its copy. The tables never left a workspace's own copy
    (``LOCAL_STEPS``)."""
    for table in ("feedback_requests", "feedback_request_threads", "feedback_request_runs"):
        pages.execute(f"DROP TABLE IF EXISTS {table}")


def _v66_label_agent(conn: sqlite3.Connection, actor: str, label: str, here: tuple[str, str] | None,
                     tables: set[str]):
    """The agent an Inbox item of before step 66 named by its English label
    ("Codex on TIM-PC", gamma/agents.py ``Agent.label``) for the account
    ``actor``, read from users.db alone: Gamma AI by its name, a connection
    of the account by its display name, a computer's agent by the catalog's
    name and the computer the account's channel announced under that name,
    or this computer (``here``: its id and its name, None where agents do
    not run here) → the agent, None for one not found. ``tables``: those of
    ``integration_tokens`` and ``computers`` users.db holds (an older one
    may lack ``computers``, added at schema 58 by its statement), the other
    read as none."""
    from . import agents
    from .integrations import display_name
    from .local_agents import catalog

    if label == agents.GAMMA_NAME:
        return agents.gamma()
    tokens = conn.execute("SELECT id, name FROM integration_tokens WHERE user_id = ? ORDER BY created_at DESC",
                          (actor,)) if "integration_tokens" in tables else ()
    for token_id, name in tokens:
        if display_name(name) == label:
            return agents.Agent(token_id, "connection", label)
    for name, entry in catalog.AGENTS.items():
        if not label.startswith(f"{entry.label} on "):
            continue
        on = label[len(entry.label) + len(" on "):]
        found = conn.execute("SELECT computer FROM computers WHERE user_id = ? AND name = ? ORDER BY seen_at DESC "
                             "LIMIT 1", (actor, on)).fetchone() if "computers" in tables else None
        if found:
            return agents.computer_agent(found[0], name, on)
        if here is not None and here[1] == on:
            return agents.computer_agent(here[0], name, on)
    return None


def _v66_inbox_agents(conn: sqlite3.Connection) -> None:
    """An Inbox item names the agent whose write made it by its id, so the
    client words it in the reader's language (docs/dev/comments.md "The
    inbox"): ``inbox_items`` gains ``agent_id`` and ``agent_owner``, and an
    item's ``agent``, its English label until now, becomes the agent's name
    where the label names an agent users.db knows (``_v66_label_agent``); an
    unknown one stays as it was, read as words. Re-runnable: the columns are
    added where ``_columns()`` lacks them, and an item given an id is not
    read again. No workspace is touched."""
    from . import local_agents
    from .computers import channel

    columns = _columns(conn, "inbox_items")
    if columns:
        for name in ("agent_id", "agent_owner"):
            if name not in columns:
                conn.execute(f"ALTER TABLE inbox_items ADD COLUMN {name} TEXT NOT NULL DEFAULT ''")
        here = None
        if local_agents.enabled():
            from . import agents

            device = conn.execute("SELECT value FROM settings WHERE key = 'cloud_device_id'").fetchone()
            here = (agents.here_id(device[0]), channel.computer_name()) if device and device[0] else None
        tables = {t for t in ("integration_tokens", "computers") if _columns(conn, t)}
        found = {}
        for item_id, actor, label in conn.execute("SELECT id, actor, agent FROM inbox_items "
                                                  "WHERE agent != '' AND agent_id = ''").fetchall():
            if (actor, label) not in found:
                found[actor, label] = _v66_label_agent(conn, actor, label, here, tables)
            agent = found[actor, label]
            if agent is not None:
                conn.execute("UPDATE inbox_items SET agent = ?, agent_id = ? WHERE id = ?",
                             (agent.name, agent.id, item_id))
    conn.commit()


def _v66_resolved_agents(ws: str, pages: sqlite3.Connection, data) -> None:
    """A thread an agent resolved names it by its id, as a comment does
    (docs/dev/comments.md "Who wrote a comment"): ``comments`` gains
    ``resolved_agent_id`` and ``resolved_agent_owner``, and a root's
    ``resolved_agent``, its English label until now, becomes the agent's
    name: Gamma AI's by its name, another's from the newest comment of the
    thread its resolver's account wrote through an agent that label names
    (its name, or its name and " on " a computer). A label no comment names
    stays as it was, read as words. Re-runnable: the columns are added where
    ``_columns()`` lacks them, and a root given an id is not read again.
    Comments never leave a workspace's own copy (``LOCAL_STEPS``)."""
    from . import agents

    columns = _columns(pages, "comments")
    if not columns:
        return
    for name in ("resolved_agent_id", "resolved_agent_owner"):
        if name not in columns:
            pages.execute(f"ALTER TABLE comments ADD COLUMN {name} TEXT NOT NULL DEFAULT ''")
    rows = pages.execute("SELECT id, resolved_by, resolved_agent FROM comments WHERE id = thread_id "
                         "AND resolved_agent != '' AND resolved_agent_id = ''").fetchall()
    for root, by, label in rows:
        if label == agents.GAMMA_NAME:
            found = (agents.GAMMA_NAME, agents.GAMMA, "")
        else:
            found = pages.execute(
                "SELECT agent, agent_id, agent_owner FROM comments WHERE thread_id = ? AND author = ? "
                "AND agent_id != '' AND (agent = ? OR substr(?, 1, length(agent) + 4) = agent || ' on ') "
                "ORDER BY created_at DESC LIMIT 1", (root, by or "", label, label)).fetchone()
        if found:
            pages.execute("UPDATE comments SET resolved_agent = ?, resolved_agent_id = ?, resolved_agent_owner = ? "
                          "WHERE id = ?", (*found, root))


def _v67_computer_asks(conn: sqlite3.Connection) -> None:
    """A computer linked to another server (docs/dev/computers.md) lets that
    server answer what its agents ask, or not (decision 7 of
    docs/research/agents-as-participants-plan.md): ``computer_links``, the
    desktop app's own server's, gains ``asks`` (0 on every link so far: off
    until the shell's word turns it on) and ``workspace_name`` (the name of
    the workspace there, '' until that server names it at the next
    announce); ``computers``, every server's record of what a computer
    announced, gains ``asks`` (0 until it announces otherwise). Re-runnable:
    a column is added only where ``_columns()`` has the table and lacks it.
    No workspace is touched."""
    wanted = {"computer_links": (("asks", "INTEGER NOT NULL DEFAULT 0"), ("workspace_name", "TEXT NOT NULL DEFAULT ''")),
              "computers": (("asks", "INTEGER NOT NULL DEFAULT 0"),)}
    for table, columns in wanted.items():
        have = _columns(conn, table)
        for name, kind in columns:
            if have and name not in have:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {kind}")
    conn.commit()


def _v68_computer_dirs(conn: sqlite3.Connection) -> None:
    """A computer's agent is offered on any page of a server it is linked
    to (step 4.2 of docs/research/agents-as-participants-plan.md), working
    in a directory the computer offers it there: ``computers``, every
    server's record of what a computer announced, gains ``dirs``, those
    directories by id and name (``'[]'`` until it announces them). The
    workspace part (``_v68_far_chats``) binds each conversation to its
    computer. Re-runnable: the column is added only where ``_columns()`` has
    the table and lacks it."""
    have = _columns(conn, "computers")
    if have and "dirs" not in have:
        conn.execute("ALTER TABLE computers ADD COLUMN dirs TEXT NOT NULL DEFAULT '[]'")
    conn.commit()


def _v68_far_chats(ws: str, pages: sqlite3.Connection, data) -> None:
    """A conversation with a computer's agent names the computer it talks
    to, as it names its agent (docs/dev/local_agents.md "The chat on another
    server's page"): ``computer_chats`` gains ``computer`` (the computer's
    id as users.db ``computers`` has it, "" for this server's own agent) and
    ``computer_chat_runs`` gains ``token`` (the id of a far turn's token of
    this server, "" for every turn so far: none had one). Every far
    conversation so far worked in a work folder: it takes the computer of
    its newest run's holder, else the computer of its owner's that announced
    a vault of its work folder in this workspace last, else none (its next
    turn then begins another conversation). Re-runnable: a column is added
    where ``_columns()`` has the table and lacks it, and only a conversation
    whose ``computer`` is "" is filled. Neither table leaves a workspace's
    own copy (``LOCAL_STEPS``)."""
    chats = _columns(pages, "computer_chats")
    if chats and "computer" not in chats:
        pages.execute("ALTER TABLE computer_chats ADD COLUMN computer TEXT NOT NULL DEFAULT ''")
    runs = _columns(pages, "computer_chat_runs")
    if runs and "token" not in runs:
        pages.execute("ALTER TABLE computer_chat_runs ADD COLUMN token TEXT NOT NULL DEFAULT ''")
    if not chats or not runs:
        return
    far = pages.execute(
        "SELECT c.id, COALESCE(NULLIF(c.owner, ''), c.user_id), c.dir, (SELECT r.holder FROM computer_chat_runs r "
        "WHERE r.conversation_id = c.id AND r.holder != '' ORDER BY r.started_at DESC LIMIT 1) FROM computer_chats c "
        "WHERE c.computer = '' AND EXISTS (SELECT 1 FROM computer_chat_runs r WHERE r.conversation_id = c.id)").fetchall()
    if not far:
        return
    with connect_users_db() as users:
        for conversation_id, owner, folder, holder in far:
            found = users.execute("SELECT computer FROM computers WHERE token_id = ?", (holder,)).fetchone() \
                if holder else None
            if found is None and folder:
                found = users.execute("SELECT computer FROM computers WHERE user_id = ? AND workspace_id = ? "
                                      "AND vaults LIKE ? ORDER BY seen_at DESC LIMIT 1",
                                      (owner, ws, f'%"{folder}"%')).fetchone()
            if found:
                pages.execute("UPDATE computer_chats SET computer = ? WHERE id = ?", (found[0], conversation_id))


def _v70_integration_deletes(conn: sqlite3.Connection) -> None:
    """``integration_tokens`` gains ``deletes``: whether a connection that
    may edit notes may also delete them (gamma/mcp_server.py
    ``DELETE_TOOLS``), which the person allows on its row in Settings; 0 on
    every token so far, so no grant made before gains it. Re-runnable: the
    column is added only where ``_columns()`` lacks it. No workspace is
    touched."""
    if "deletes" not in _columns(conn, "integration_tokens"):
        conn.execute("ALTER TABLE integration_tokens ADD COLUMN deletes INTEGER NOT NULL DEFAULT 0")
    conn.commit()


def _v69_far_answers(ws: str, pages: sqlite3.Connection, data) -> None:
    """What a far turn's agent asks is answered here where its computer
    relays its asks (step 4.3 of docs/research/agents-as-participants-plan.md,
    docs/dev/computers.md "The agents' turns there"): ``computer_chat_runs``
    gains ``answers`` (``'{}'`` on every turn so far: none was answered
    here), the answers kept for that computer to take. Re-runnable: the
    column is added only where ``_columns()`` has the table and lacks it.
    The table never leaves a workspace's own copy (``LOCAL_STEPS``)."""
    runs = _columns(pages, "computer_chat_runs")
    if runs and "answers" not in runs:
        pages.execute("ALTER TABLE computer_chat_runs ADD COLUMN answers TEXT NOT NULL DEFAULT '{}'")


def _v73_agent_changes(ws: str, pages: sqlite3.Connection, data) -> None:
    """Every agent's changes are journaled, Gamma AI's in the chat as an
    MCP connection's, and each waits for the person's review
    (docs/dev/ai.md "Reviewing changes"): ``agent_changes``
    gains ``account`` (the account a change was for), ``source`` (``chat``
    or ``mcp``), ``kept_at`` (when the person kept it) and ``cleared_at``
    (when they cleared a kept one's mark). Every row so far is an MCP
    connection's, and none was made to be reviewed, so each one that stands
    is kept and cleared as of when it was made: no note starts showing
    changes made before the step. ``account`` stays '' on them, as the
    connection's row in Settings finds them by their token. Re-runnable: a
    column is added only where ``_columns()`` has the table and lacks it,
    and only rows still '' are filled. The table never leaves a
    workspace's own copy (``LOCAL_STEPS``)."""
    columns = _columns(pages, "agent_changes")
    if not columns:
        return
    for name in ("account", "source", "kept_at", "cleared_at"):
        if name not in columns:
            pages.execute(f"ALTER TABLE agent_changes ADD COLUMN {name} TEXT NOT NULL DEFAULT ''")
    pages.execute("UPDATE agent_changes SET source = 'mcp' WHERE source = ''")
    pages.execute("UPDATE agent_changes SET kept_at = at, cleared_at = at WHERE kept_at = '' AND undone_at = ''")


def _v74_review_mode(ws: str, pages: sqlite3.Connection, data) -> None:
    """An agent's change is a suggestion only while its account reviews its
    agents' changes (Reviewing, docs/dev/ai.md "Reviewing
    changes"), and a kept change leaves no mark: ``agent_changes`` loses
    ``cleared_at`` (when a kept change's mark was cleared), and every change
    that still waits for the person is kept as of when it was made, since
    none was made in Reviewing, which came with this step. An undone one
    stays undone. Re-runnable: the column is dropped only where
    ``_columns()`` has it, and only rows neither kept nor undone are kept.
    The table never leaves a workspace's own copy (``LOCAL_STEPS``)."""
    columns = _columns(pages, "agent_changes")
    if not columns:
        return
    pages.execute("UPDATE agent_changes SET kept_at = at WHERE kept_at = '' AND undone_at = ''")
    if "cleared_at" in columns:
        pages.execute("ALTER TABLE agent_changes DROP COLUMN cleared_at")


def _v71_entry_lists(conn: sqlite3.Connection) -> tuple[dict, dict]:
    """``(own, shared)``: every account's own AI provider entries as
    ``{account id: {entry id: entry}}`` (its ``ai-settings`` pref) and the
    server's shared ones as ``{entry id: entry}`` (the ``ai_providers``
    setting; only their keys and sign-ins are sealed, never the fields read
    here)."""
    def entries(text):
        try:
            value = json.loads(text or "{}")
        except ValueError:
            return {}
        listed = value.get("providers") if isinstance(value, dict) else None
        return {e["id"]: e for e in listed or [] if isinstance(e, dict) and isinstance(e.get("id"), str)}
    own = {user_id: entries(value) for user_id, value in conn.execute(
        "SELECT user_id, value FROM user_prefs WHERE workspace_id = '' AND key = 'ai-settings'")} \
        if "user_id" in _columns(conn, "user_prefs") else {}
    row = conn.execute("SELECT value FROM settings WHERE key = 'ai_providers'").fetchone() \
        if _columns(conn, "settings") else None
    return own, entries(row[0]) if row else {}


def _v71_ai_models(conn: sqlite3.Connection) -> None:
    """Models are picked per task across every connection, and usage says
    how each call was paid for (docs/dev/ai.md "Provider and models",
    "Token usage"). ``ai_usage`` gains ``billing`` ('' = not known) and
    ``cost`` (USD, NULL = unknown), and ``billing`` is filled where the
    stored rows prove it: a ``server:`` provider id was the server's shared
    entry (``shared``), an id that is one of the account's own ChatGPT
    sign-ins a ``subscription`` (a saved entry never changes between a
    sign-in and a key); every other row stays '' and no cost is guessed.
    Each account's ``ai-provider`` pref (the one connection the client
    offered models from) becomes the chat pick of a new ``ai-models`` pref
    — that entry's first model, marked ``chat_migrated`` — when the account
    has no ``ai-models`` yet and the entry still exists with a model picked;
    then every ``ai-provider`` row goes. Re-runnable: the columns are added
    only where ``_columns()`` lacks them, only rows whose billing is '' are
    filled, an existing ``ai-models`` is never touched, and once the
    ``ai-provider`` rows are gone there is nothing left to move."""
    cols = _columns(conn, "ai_usage")
    if cols and "billing" not in cols:
        conn.execute("ALTER TABLE ai_usage ADD COLUMN billing TEXT NOT NULL DEFAULT ''")
    if cols and "cost" not in cols:
        conn.execute("ALTER TABLE ai_usage ADD COLUMN cost REAL")
    own, shared = _v71_entry_lists(conn)
    if cols:
        conn.execute("UPDATE ai_usage SET billing = 'shared' WHERE billing = '' AND substr(provider_id, 1, 7) = 'server:'")
        for user_id, entries in (own.items() if "user_id" in cols else ()):
            for entry_id, entry in entries.items():
                if entry.get("protocol") == "chatgpt" and not entry_id.startswith("server:"):
                    conn.execute("UPDATE ai_usage SET billing = 'subscription' WHERE billing = '' "
                                 "AND user_id = ? AND provider_id = ?", (user_id, entry_id))
    if "user_id" not in _columns(conn, "user_prefs"):  # a hand-built file of before step 25's shape
        conn.commit()
        return
    now = page_now()
    for user_id, value in conn.execute(
            "SELECT user_id, value FROM user_prefs WHERE workspace_id = '' AND key = 'ai-provider'").fetchall():
        if conn.execute("SELECT 1 FROM user_prefs WHERE user_id = ? AND workspace_id = '' AND key = 'ai-models'",
                        (user_id,)).fetchone():
            continue
        try:
            picked = json.loads(value)
        except ValueError:
            picked = None
        if not isinstance(picked, str) or not picked:
            continue
        entry = (shared if picked.startswith("server:") else own.get(user_id, {})).get(picked) or {}
        models = [m.strip() for m in str(entry.get("models") or "").split(",") if m.strip()]
        if not models:
            continue
        conn.execute(
            "INSERT INTO user_prefs (user_id, workspace_id, key, value, updated_at) VALUES (?, '', 'ai-models', ?, ?)",
            (user_id, json.dumps({"chat": f"{picked}:{models[0]}", "metadata": "", "translate": "", "ink": "",
                                  "favorites": [], "chat_migrated": True}), now))
    conn.execute("DELETE FROM user_prefs WHERE key = 'ai-provider'")
    conn.commit()


def _v72_promoted(props: dict) -> dict | None:
    """``props`` with the issue and the month its cached BibTeX entry holds
    (``bibtex_parse.record_from_entry``: an @article's ``number``, and its
    ``month`` while the entry's year is the record's: doi.org may date the
    print issue a year after the record's online year) given to the record
    as ``issue`` and ``date`` (``YYYY-MM``, gamma/meta_fields.py), each only
    where the record has none. None when nothing is added. The entry's
    bytes stay as they are."""
    meta, entry = props.get("meta"), props.get("bibtex")
    if not isinstance(meta, dict) or not isinstance(entry, str) or (meta.get("issue") and meta.get("date")):
        return None
    year = str(meta.get("year") or "").strip()
    found = bibtex_parse.record_from_entry(entry, year)
    added = {}
    if found.get("issue") and not meta.get("issue"):
        added["issue"] = meta_fields.clean_cited("issue", found["issue"])
    date = meta_fields.parse_date(f"{year}-{found['month']}")[1] if year and found.get("month") else ""
    if date and not meta.get("date"):
        added["date"] = date
    return {**props, "meta": {**meta, **added}} if added else None


def _v72_keyed(props: dict) -> dict | None:
    """``props`` with the BibTeX entry its record was cited by until now
    cached (``properties.bibtex``, keyed ``bibtex_keys.last_word_key``)
    where it keeps none and pins no key, and its first author is a name in
    ``names.join_name``'s comma form ("Pereira Campos, Jorge Fernando",
    typed, imported or given through the API), which
    ``bibtex_keys.default_key`` reads by its surname from 72 ("campos2021"
    where it was "fernando2021"): a .tex file citing the old key keeps
    working, and a rebuild keeps it (``bibtex_keys.rebuilt_key``). None
    otherwise."""
    meta = props.get("meta")
    if not isinstance(meta, dict) or props.get("bibtex") or bibtex_keys.pinned_key(props):
        return None
    key = bibtex_keys.last_word_key(meta)
    return {**props, "bibtex": bibtex.build_entry(meta, key)} if key != bibtex_keys.default_key(meta) else None


def _v72_record(props) -> dict | None:
    """``_v72_promoted`` or ``_v72_keyed`` of a block's properties."""
    return (_v72_promoted(props) or _v72_keyed(props)) if isinstance(props, dict) else None


def _v72_citation_fields(ws: str, pages: sqlite3.Connection, data) -> None:
    """A paper's record gains the issue and the month of publication its
    cached BibTeX entry already holds (``_v72_promoted``), the fields a
    citation style prints that the record lacked until now, and a record
    with no entry whose key would move gets the entry it was cited by
    (``_v72_keyed``): every row that keeps a record, in the library, in
    Recently deleted or anywhere else, and every block entry of a mirror's
    stored bases (``sync_pages``; a push in flight, ``~pending``, is left
    as it was), so the first round after both sides upgraded sends nothing
    for it. Properties alone: no ``updated_at``, no change-log or op-log
    row. A Zotero link's item rows move to the names compared from 72
    (``_v72_zotero_names``). A rerun finds every record holding what its
    entry gives or holding an entry, and a copy without the table gets it
    from the schema statements. Not derived nor local: the record a server
    keeps changes, so the workspace format moves
    to 72 and a copy kept by an older server pauses until it upgrades
    (docs/dev/mirror.md "The data format"); without that, its popover's
    edit, which rebuilds the record from the fields it knows, would erase
    the new ones on this side."""
    if not _columns(pages, "unified_blocks"):
        return
    changed = []
    for block_id, raw in pages.execute(
            "SELECT id, properties FROM unified_blocks WHERE properties LIKE '%\"meta\"%'").fetchall():
        try:
            props = json.loads(raw or "{}")
        except ValueError:
            continue
        new = _v72_record(props)
        if new:
            changed.append((json.dumps(new), block_id))
    pages.executemany("UPDATE unified_blocks SET properties = ? WHERE id = ?", changed)
    if _columns(pages, "sync_pages"):  # a copy without the table: no mirror's bases
        bases = []
        for page_id, raw in pages.execute(
                "SELECT page_id, base FROM sync_pages WHERE base LIKE '%\"meta\"%'").fetchall():
            try:
                base = json.loads(raw or "{}")
            except ValueError:
                continue
            moved = False
            for key, entry in (base.items() if isinstance(base, dict) else ()):
                if key == "~pending" or not isinstance(entry, dict) or not isinstance(entry.get("props"), dict):
                    continue  # sync_engine.PENDING: a push in flight is resent as it was
                new = _v72_record(entry["props"])
                if new:
                    entry["props"], moved = new, True
            if moved:
                bases.append((json.dumps(base), page_id))
        pages.executemany("UPDATE sync_pages SET base = ? WHERE page_id = ?", bases)
    _v72_zotero_names(pages)
    if changed:
        where = f"workspace {ws}" if ws else "a backup's copy"
        log.info(f"[migrate] {where}: {len(changed)} records given the issue or month their BibTeX entry holds, "
                 f"or the entry their key was")


def _v72_names(authors, read=names.given_first):
    """A stored list of compared names in the form a Zotero sync compares
    them in from release 72 (``read``: ``names.given_first`` for Zotero's
    side, ``names.sent_form`` for Gamma's); anything else as it is."""
    if not isinstance(authors, list):
        return authors
    return [read(a) if isinstance(a, str) else a for a in authors]


def _v72_moved(raw, read):
    """A stored projection (``raw``, JSON, or a dict) with its authors
    moved by ``_v72_names``: ``(the projection, its authors before)``,
    the projection None when nothing moves."""
    base = _json_or_none(raw) if isinstance(raw, str) else raw
    fields = base.get("fields") if isinstance(base, dict) else None
    if not isinstance(fields, dict):
        return None, None
    was = fields.get("authors")
    now = _v72_names(was, read)
    return ({**base, "fields": {**fields, "authors": now}} if now != was else None), was


def _json_or_none(raw):
    try:
        return json.loads(raw or "{}")
    except ValueError:
        return None


def _v72_zotero_names(pages: sqlite3.Connection) -> None:
    """A Zotero link's item rows as release 72 reads them
    (docs/dev/zotero_sync.md "Names"). Until then a sync compared the
    authors as the item's two fields joined "First Last" and the page's
    names as written, and kept no split; from 72 a creator compares given
    name first as its split reads it (gamma/zotero_fields.py ``project``),
    a page's name as the creator it makes reads back (``normalized``), and
    each side's split is kept beside (``detail.names``). So each item row
    stored before 72 (no ``detail.names``) has every stored name moved to
    the form the same name, unchanged, reads as now: its bases
    (``zbase`` by ``names.given_first``, ``gbase`` by ``names.sent_form``),
    the item a create whose answer was lost was sent as (``detail.sent``,
    which a later round confirms as both bases; ``sent_form``) and the
    Zotero side an open ``zotero_field`` row of its page kept
    (``sync_conflicts`` ``base.zbase``; ``given_first``). Else "Carrasco
    Kind, M.", "Abbott, T. M. C." or "Martin Luther, Jr. King" would read
    as changed on both sides once, and the first trash, restore or removal
    of the item decide wrong. It is given the page's split as it last
    synced (``detail.names.g``: ``zotero_fields.page_splits`` of the old
    ``gbase``'s authors, which are the page's names as synced, whitespace
    runs collapsed), so a name split anew here since goes to Zotero; Zotero's
    split is not known (no ``z``), so the item's reads as unchanged. A row
    whose ``gbase`` holds no authors (a pending create, a backup restored
    since) gets an empty ``detail.names``. A rerun finds every item row
    with ``detail.names`` and moves nothing again (``given_first`` is not a
    fixed point of every name: "Smith, John, Esq.")."""
    if not _columns(pages, "zotero_objects"):
        return
    from . import zotero_fields  # (local: it reads Zotero's schema file, which no other step needs)

    moved, old_pages = [], set()
    for key, page_id, zraw, graw, draw in pages.execute(
            "SELECT key, page_id, zbase, gbase, detail FROM zotero_objects WHERE kind = 'item'").fetchall():
        detail = _json_or_none(draw)
        if not isinstance(detail, dict) or "names" in detail:
            continue  # moved already, or written from 72 on
        old_pages.add(page_id)
        zbase, _ = _v72_moved(zraw, names.given_first)
        gbase, synced = _v72_moved(graw, names.sent_form)
        sent, _ = _v72_moved(detail.get("sent"), names.sent_form)
        split = ({"g": zotero_fields.page_splits({"authors": [a for a in synced if isinstance(a, str)]})}
                 if isinstance(synced, list) else {})
        detail = {**detail, "names": split, **({"sent": sent} if sent is not None else {})}
        # (as gamma/zotero_sync_rows.py writes a row)
        moved.append((zraw if zbase is None else json.dumps(zbase, ensure_ascii=False, sort_keys=True),
                      graw if gbase is None else json.dumps(gbase, ensure_ascii=False, sort_keys=True),
                      json.dumps(detail, ensure_ascii=False, sort_keys=True), key))
    pages.executemany("UPDATE zotero_objects SET zbase = ?, gbase = ?, detail = ? WHERE key = ?", moved)
    if old_pages and _columns(pages, "sync_conflicts"):
        kept = []
        for row_id, page_id, raw in pages.execute(
                "SELECT id, page_id, base FROM sync_conflicts WHERE kind = 'zotero_field' AND resolved = 0 "
                "AND base LIKE '%\"authors\"%'").fetchall():
            base = _json_or_none(raw) if page_id in old_pages else None
            was = base.get("zbase") if isinstance(base, dict) else None
            now = _v72_names(was.get("authors")) if isinstance(was, dict) else None
            if now is not None and now != was.get("authors"):
                kept.append((json.dumps({**base, "zbase": {**was, "authors": now}}, ensure_ascii=False), row_id))
        pages.executemany("UPDATE sync_conflicts SET base = ? WHERE id = ?", kept)


STEPS = [
    (20, "guest_accounts", _v20_guest_accounts),
    (21, "folder_shares", _v21_folder_shares),
    (22, "upload_orphans", _v22_upload_orphans),
    (23, "page_trash", _v23_page_trash),
    (24, "jobs", _v24_jobs),
    (25, "account_ids", _v25_account_ids),
    (26, "block_columns", _v26_block_columns),
    (27, "page_changes", _v27_page_changes),
    (28, "chats_and_notes_index", _v28_chats_and_notes_index),
    (29, "folder_blocks", _v29_folder_blocks),
    (30, "highlight_shape", _v30_highlight_shape),
    (31, "session_columns", _v31_session_columns),
    (32, "share_token_workspace", _v32_share_token_workspace),
    (33, "page_ops_batch_id", _v33_page_ops_batch_id),
    (35, "folder_links", _v35_folder_links),
    (36, "folder_links_remote", _v36_folder_links_remote),
    (39, "reminders_done", _v39_reminders_done),
    (40, "comments_inbox", _v40_comments_inbox),
    (42, "cloud_invitations", _v42_cloud_invitations),
    (43, "email_invites", _v43_email_invites),
    (45, "zotero_links", _v45_zotero_links),
    (46, "folder_links_push", _v46_folder_links_push),
    (49, "content_reports", _v49_content_reports),
    (50, "folder_links_pull", _v50_folder_links_pull),
    (51, "integration_workspaces", _v51_integration_workspaces),
    (53, "work_folders", _v53_folder_links_library),
    (54, "feedback", _v54_inbox_agent),
    (56, "integration_edits", _v56_integration_edits),
    (57, "integration_asks", _v57_integration_asks),
    (61, "integration_comments", _v61_integration_comments),
    (66, "agent_ids", _v66_inbox_agents),
    (67, "computer_asks", _v67_computer_asks),
    (68, "far_chats", _v68_computer_dirs),
    (70, "integration_deletes", _v70_integration_deletes),
    (71, "ai_models", _v71_ai_models),
]

# The workspace parts of the steps from version 34 on: (version, name,
# fn(ws, pages, data)), in order; a step with a global part too has its
# entry in STEPS under the same version and name.
WORKSPACE_STEPS = [
    (34, "workspace_prefs", _v34_workspace_prefs),
    (37, "highlight_colors", _v37_highlight_colors),
    (38, "recording_kind", _v38_recording_kind),
    (41, "ink_v2", _v41_ink_v2),
    (44, "picture_kind", _v44_picture_kind),
    (47, "parent_page", _v47_parent_page),
    (48, "deleted_with", _v48_deleted_with),
    (52, "page_documents", _v52_page_documents),
    (53, "work_folders", _v53_work_folders),
    (54, "feedback", _v54_comment_agents),
    (55, "positions", _v55_positions),
    (58, "request_via", _v58_request_via),
    (59, "computer_chat_buckets", _v59_computer_chat_buckets),
    (60, "comment_agent_ids", _v60_comment_agent_ids),
    (62, "computer_chat_threads", _v62_computer_chat_threads),
    (63, "computer_chat_owners", _v63_computer_chat_owners),
    (64, "comment_agent_owners", _v64_comment_agent_owners),
    (65, "drop_requests", _v65_drop_requests),
    (66, "agent_ids", _v66_resolved_agents),
    (68, "far_chats", _v68_far_chats),
    (69, "far_answers", _v69_far_answers),
    (72, "citations", _v72_citation_fields),
    (73, "agent_changes", _v73_agent_changes),
    (74, "review_mode", _v74_review_mode),
]

# The workspace steps that only add a column SQLite derives from the rows
# stored before them: two copies on either side of one hold the same data,
# so they leave ``workspace_format`` as it is and a mirror keeps syncing.
DERIVED_STEPS = {47, 48, 53}

# The workspace steps that change only tables no copy of the workspace keeps
# in step with another (comments, the Inbox's rows, the Sends of before step 65, a computer
# agent's conversations): a mirror never sends them, so two copies on either
# side of one still agree.
LOCAL_STEPS = {54, 58, 59, 60, 62, 63, 64, 65, 66, 68, 69, 73, 74}
