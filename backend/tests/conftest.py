"""Test bootstrap: the whole suite runs against a throwaway data directory,
with AI providers unconfigured, using FastAPI's in-process TestClient (no
network, no running server needed)."""

import ipaddress
import os
import socket
import sys
import threading
import time
import traceback
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[2] / "tests"))
from testrun import own_folder, pytest_configure, pytest_enter_pdb, pytest_leave_pdb, pytest_runtest_logreport  # noqa: E402,F401  (hooks)

# Must happen BEFORE importing gamma — config reads the environment at import.
os.environ["GAMMA_DATA_DIR"] = own_folder("gamma-test-")
os.environ["GAMMA_SYNC_INTERVAL"] = "0"  # mirror rounds run only when a test asks
for var in ("GAMMA_STATIC_DIR", "GAMMA_AI_ANTHROPIC_API_KEY", "GAMMA_AI_OPENAI_API_KEY",
            "GAMMA_AI_API_KEY", "ANTHROPIC_AUTH_TOKEN", "GAMMA_AI_MODELS", "GAMMA_AI_MODEL",
            "GAMMA_ADMIN_USER", "GAMMA_ADMIN_PASSWORD", "GAMMA_FOLDER_LINKS", "GAMMA_SHELL_SECRET",
            "GAMMA_AGENT_CODEX", "GAMMA_AGENT_CLAUDE", "GAMMA_LOCAL_AGENTS", "GAMMA_AGENT_RUN_TIMEOUT",
            "GAMMA_CLAUDE_TEST_OWNER", "GAMMA_CLAUDE_TEST_SOCKET"):
    os.environ.pop(var, None)
# Nor a developer's off-site bucket: a test server's startup round must never
# copy into it (gamma/offsite.py reads these at every round). Nor a Zotero
# stand-in or OAuth app: Zotero tests install the fake (tests/zotero_fake.py).
for var in [name for name in os.environ if name.startswith(("GAMMA_S3_", "GAMMA_OFFSITE", "GAMMA_ZOTERO_"))]:
    os.environ.pop(var)

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import dataclasses

import pytest
from fastapi.testclient import TestClient

from gamma import server_options

# No scan an upload stores is recognized by itself unless a test turns it on
# (server_option("ocr_auto", True)): the option's default, in every data
# directory a test makes, and what the server_option fixture goes back to.
server_options.OPTIONS["ocr_auto"] = dataclasses.replace(server_options.OPTIONS["ocr_auto"], default=False)


S3_TEST_BUCKET = "gamma-test"


@pytest.fixture
def s3_bucket():
    """moto's in-process S3 with one empty bucket, ``S3_TEST_BUCKET``, for the
    S3 tests (gamma/s3.py, gamma/offsite.py): the raw boto3
    client, live for the test. Skipped where moto is not installed."""
    moto = pytest.importorskip("moto")
    with moto.mock_aws():
        import boto3

        raw = boto3.client("s3", region_name="us-east-1", aws_access_key_id="testing",
                           aws_secret_access_key="testing")
        raw.create_bucket(Bucket=S3_TEST_BUCKET)
        yield raw


@pytest.fixture(autouse=True)
def _quick_approvals(monkeypatch):
    """A chat test whose tool call waits on an approval nobody answers gives
    up in seconds, not the ten minutes a person gets (gamma/ai_permissions.py)."""
    from gamma import ai_permissions
    monkeypatch.setattr(ai_permissions, "APPROVAL_TIMEOUT", 3.0)


@pytest.fixture(autouse=True)
def _no_tool_checks(monkeypatch):
    """A chat with tools runs as if its model had passed the check whether
    it calls them (routers/ai.py _checked_tools), so the tests that fake
    the provider and count its calls see no check call, and nothing is
    stored. test_ai_tool_check.py puts the real gate back."""
    from gamma.routers import ai
    monkeypatch.setattr(ai, "_checked_tools", lambda *args, **kwargs: "")


def page_id_drift(conn):
    """The blocks whose stored ``page_id`` is not where their parent links
    lead, ``[(id, stored, walked)]`` — empty when every writer kept it. The
    walk, in Python apart from the migration's SQL one: '' on a reserved
    parentless row (and on a row no walk from one reaches: its parent gone,
    a cycle), every block below ``folders`` / ``labels`` is in that tree, the
    block right under another reserved row is its own page, any other block
    is in its parent's page."""
    rows = conn.execute("SELECT id, parent_id, page_id FROM unified_blocks").fetchall()
    parent = {r[0]: r[1] for r in rows}

    def walked(block_id):
        below, cur, seen = "", block_id, set()
        while cur in parent and cur not in seen:
            seen.add(cur)
            if parent[cur] is None:
                return cur if below and cur in ("folders", "labels") else below
            below, cur = cur, parent[cur]
        return ""

    return [(bid, stored, walked(bid)) for bid, _, stored in rows if stored != walked(bid)]


def page_changes_drift(conn):
    """The pages whose row of the change log (``page_changes``) does not say
    what they are, ``[(id, where, kind)]`` — empty when every writer touched
    what it wrote (blocks_store.touch_page): a page of the library has a
    ``live`` row stamped no earlier than the page (a writer that stamped the
    page without touching it leaves the page newer than its row), a page in
    Recently deleted a ``deleted`` one, the folder or label tree (the
    pseudo-pages) a ``live`` one no older than its newest block once it has
    blocks, and no ``live`` row names anything else."""
    rows = conn.execute(
        "SELECT b.id, b.parent_id, c.kind FROM unified_blocks b LEFT JOIN page_changes c ON c.page_id = b.id "
        "WHERE b.parent_id IN ('root', 'trash') AND (c.kind IS NULL OR c.kind IS NOT "
        "(CASE WHEN b.parent_id = 'trash' THEN 'deleted' WHEN c.at >= b.updated_at THEN 'live' END))").fetchall()
    trees = conn.execute(
        "SELECT t.page_id, NULL, c.kind FROM (SELECT page_id, MAX(updated_at) AS at FROM unified_blocks "
        "WHERE page_id IN ('folders', 'labels') GROUP BY page_id) t LEFT JOIN page_changes c ON c.page_id = t.page_id "
        "WHERE c.kind IS NOT 'live' OR c.at < t.at").fetchall()
    return rows + trees + conn.execute(
        "SELECT c.page_id, b.parent_id, c.kind FROM page_changes c LEFT JOIN unified_blocks b ON b.id = c.page_id "
        "WHERE c.kind = 'live' AND b.parent_id IS NOT 'root' "
        "AND NOT (c.page_id IN ('folders', 'labels') AND b.id IS NOT NULL AND b.parent_id IS NULL)").fetchall()


def notes_index_drift(conn):
    """'' when the notes index (``block_fts``) holds exactly what its view
    makes of the block rows — every writer's rows went through the
    triggers — else FTS5's complaint. FTS5's check is an INSERT: ``conn``
    is writable, with db.register_functions; nothing is kept."""
    import sqlite3

    try:
        conn.execute("INSERT INTO block_fts (block_fts, rank) VALUES ('integrity-check', 1)")
        return ""
    except sqlite3.OperationalError:
        raise  # a locked file: no verdict
    except sqlite3.DatabaseError as e:  # SQLITE_CORRUPT_VTAB: the index and the rows disagree
        return str(e)
    finally:
        conn.rollback()


_PAGES_DBS_CHECKED: dict = {}


@pytest.fixture(autouse=True)
def _page_ids_kept():
    """After every test, the suite's workspaces whose pages.db it wrote hold
    a ``page_id`` on every row that matches the parent walk
    (``page_id_drift``), a change-log row on every page that says what it
    is (``page_changes_drift``) and a notes index that matches the rows
    (``notes_index_drift``): whatever writer the test drove kept all
    three. A file in an older shape (a test building one) or that will not
    open is passed by."""
    import sqlite3
    from contextlib import closing

    from gamma.db import register_functions

    yield
    from gamma import config
    for db in config.WORKSPACES_DIR.glob("*/pages.db"):
        try:
            stamp = tuple(p.stat().st_mtime_ns for p in (db, db.with_name("pages.db-wal")) if p.exists())
            if _PAGES_DBS_CHECKED.get(db) == stamp:
                continue
            _PAGES_DBS_CHECKED[db] = stamp
            with closing(sqlite3.connect(f"{db.as_uri()}?mode=ro", uri=True, timeout=10)) as conn:
                if "page_id" not in {r[1] for r in conn.execute("PRAGMA table_info(unified_blocks)")}:
                    continue
                drift = page_id_drift(conn)
                has_log = conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'page_changes'").fetchone()
                untouched = page_changes_drift(conn) if has_log else []
                has_index = conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'block_fts'").fetchone()
            stale = ""
            if has_index:
                with closing(sqlite3.connect(str(db), timeout=10)) as conn:
                    register_functions(conn)
                    stale = notes_index_drift(conn)
        except (OSError, sqlite3.Error):
            continue
        assert not drift, f"workspace {db.parent.name}: page_id off the parent walk (id, stored, walked): {drift[:5]}"
        assert not untouched, f"workspace {db.parent.name}: pages the change log misreads (id, parent, kind): {untouched[:5]}"
        assert not stale, f"workspace {db.parent.name}: the notes index does not match the blocks: {stale}"


@pytest.fixture(autouse=True)
def _shell_secret_forgotten():
    """The shell's secret a test set (``GAMMA_SHELL_SECRET``, read once and
    taken off the environment: config.shell_secret) is forgotten after it,
    so the next test reads its own, or none."""
    yield
    from gamma import config
    config._shell_secret = None


@pytest.fixture(autouse=True)
def _mcp_address_forgotten():
    """The address of this server's /mcp a test's request named
    (gamma/local_agents/tools.py ``heard``: one sent as from 127.0.0.1 to
    127.0.0.1, as test_zotero_routes' and test_cloud_auth's are) is
    forgotten after it, so a later agent turn runs without Gamma's tools
    unless its own test names an address."""
    yield
    from gamma.local_agents import tools
    tools._url = ""


@pytest.fixture(autouse=True)
def _reset_ratelimit():
    """The whole suite shares one TestClient source IP, so the per-IP login
    throttle would trip mid-run. Clear counters before each test — production
    behavior is unchanged."""
    from gamma import ratelimit
    ratelimit._buckets.clear()
    yield


_LOOPBACK = {"localhost", "127.0.0.1", "::1", None, ""}
_socket_connect = socket.socket.connect
_getaddrinfo = socket.getaddrinfo


def _host_is_local(host):
    """Loopback names, and numeric addresses: the SSRF guard test hands
    getaddrinfo IP literals such as 169.254.169.254, which resolve without
    any network and are refused before a connect."""
    if host in _LOOPBACK:
        return True
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return False


def _blocked_connect(self, addr):
    host = addr[0] if isinstance(addr, tuple) else str(addr)
    if host in _LOOPBACK or (isinstance(host, str) and host.startswith("127.")):
        return _socket_connect(self, addr)
    raise AssertionError(f"test tried to open a network connection to {addr!r} — stub the fetch")


def _blocked_getaddrinfo(host, *args, **kwargs):
    if _host_is_local(host):
        return _getaddrinfo(host, *args, **kwargs)
    raise AssertionError(f"test tried to resolve {host!r} — stub the fetch")


@pytest.fixture(autouse=True)
def _no_network(monkeypatch):
    """The suite is offline by construction: every metadata / PDF / AI fetch
    is stubbed, and a test that forgets to is a failure here, not a slow
    pass that depends on the network. TestClient talks to the app in-process,
    so only loopback ever needs a real socket."""
    monkeypatch.setattr(socket.socket, "connect", _blocked_connect)
    monkeypatch.setattr(socket, "getaddrinfo", _blocked_getaddrinfo)
    yield


_SESSION: dict = {}  # "client": the worker's context-managed TestClient


def session_client():
    """The worker's one context-managed TestClient: it runs the app's
    lifespan, and its portal is the event loop every client made here
    shares (``fresh_client``), so the whole suite's sockets live on one
    loop, as they do under uvicorn. Entered on first use, left when the
    session ends (``pytest_sessionfinish``)."""
    c = _SESSION.get("client")
    if c is None:
        from gamma.app import app
        c = _SESSION["client"] = TestClient(app).__enter__()
    return c


def pytest_sessionfinish(session, exitstatus):
    c = _SESSION.pop("client", None)
    if c is not None:
        c.__exit__(None, None, None)


def pytest_collection_modifyitems(config, items):
    """``GAMMA_TEST_SHUFFLE=<seed>``: the files in an order of that seed's,
    each file's tests kept in theirs, so each worker runs other files before
    a given one (``--dist loadfile`` hands them out in this order). A test
    that passes only after some other file, or never after one, shows up
    (docs/dev/debugging.md "Order and timing"); the seed gives the order
    again. Every worker collects alike, so the order is the same in each."""
    seed = os.environ.get("GAMMA_TEST_SHUFFLE")
    if not seed:
        return
    import random

    files: dict = {}
    for item in items:
        files.setdefault(item.path, []).append(item)
    order = list(files)
    random.Random(seed).shuffle(order)
    items[:] = [item for path in order for item in files[path]]


def fresh_client(**kwargs):
    """A TestClient of its own (its own cookies) on the session client's
    loop. A bare ``TestClient(app)`` opens a loop per request and per
    socket; a room's fan-out, sent from one socket's loop to a reader
    already waiting on another, wakes no one, and the test hangs for
    good. So every client the tests make comes from here."""
    from gamma.app import app
    c = TestClient(app, **kwargs)
    c.portal = session_client().portal
    return c


@pytest.fixture
def server_option():
    """``server_option(name, value)`` sets a server option (Settings,
    gamma/server_options.py) for one test; each goes back to its default
    after it."""
    from gamma import server_options

    names = []

    def set_option(name, value):
        names.append(name)
        server_options.update({name: value})

    yield set_option
    if names:
        server_options.update({name: server_options.OPTIONS[name].default for name in names})


@pytest.fixture(scope="session")
def client():
    return session_client()


@pytest.fixture
def anon():
    """A TestClient with no session at all — for "not signed in" checks.
    (`client` is shared by the whole run and carries whatever cookie the
    last login left, so it is never anonymous by the time most tests run.)"""
    return fresh_client()


_GUEST: dict = {}


@pytest.fixture(scope="session")
def guest(client):
    """A TestClient logged in as a guest account of its own (cookie persists
    on the client). Every guest login mints a fresh account
    (gamma/guests.py); ``guest_name()`` is the one this fixture got."""
    r = client.post("/api/login-guest")
    assert r.status_code == 200, r.text
    _GUEST["name"] = r.json()["username"]
    return client


def guest_name():
    """The username of the session's ``guest`` fixture account (request the
    fixture first)."""
    assert _GUEST.get("name"), "request the guest fixture before guest_name()"
    return _GUEST["name"]


_USER_OWNERS: dict = {}


def _caller_file():
    """The test module whose code asked for the account (a fixture imported
    from another module counts for the module that defines it)."""
    import inspect
    return Path(inspect.stack()[2].filename).name


def make_user(username, password, is_admin=0):
    """Create (idempotently) a password account plus its personal workspace.
    Returns the workspace id.

    The whole run shares one data directory, so an account name belongs to
    the module that first creates it: a second module asking for the same
    name (with whatever password) would pass or fail depending on file
    order. Prefix names with the module's area (`bk_admin`, `ca_alice`)."""
    import bcrypt
    from gamma import workspaces
    from gamma.db import account_id, connect_users_db
    from gamma.seed import insert_account

    owner = _USER_OWNERS.setdefault(username.lower(), _caller_file())
    if owner != _caller_file():
        pytest.fail(f"account {username!r} is already used by {owner}; pick a module-unique name")

    with connect_users_db() as conn:
        user_id = account_id(conn, username)
        if not user_id:
            user_id = insert_account(conn, username, bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode(),
                                     is_admin=bool(is_admin))
            conn.commit()
    return workspaces.ensure_personal(user_id)


def drop_user(username):
    """Remove an account ``make_user`` made, with its sessions: a module that
    makes an admin must not leave one behind (test_admin_users assumes it
    knows every admin in the shared users.db)."""
    from gamma.db import connect_users_db

    with connect_users_db() as conn:
        conn.execute("DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ?)",
                     (username,))
        conn.execute("DELETE FROM users WHERE username = ?", (username,))
        conn.commit()


def account_of(username):
    """The id of the account named ``username`` ("" when none is) — what the
    storage helpers and the account columns take."""
    from gamma.db import account_id, connect_users_db
    with connect_users_db() as conn:
        return account_id(conn, username)


def workspace_of(username):
    """The account's personal workspace id."""
    from gamma import workspaces
    return workspaces.default_workspace(account_of(username))


def login(username, password):
    """A fresh TestClient logged in as the account (cookie persists on it)."""
    c = fresh_client()
    r = c.post("/api/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    """A data directory of the test's own (tmp_path): every module that
    caches a data-directory path is pointed at it, so the suite's shared one
    is never touched. The app is built on the suite's directory first."""
    import gamma.app  # noqa: F401
    import gamma.db as db_mod
    import gamma.seed as seed_mod
    import gamma.workspaces as ws_mod
    from gamma import config

    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "USERS_DB", tmp_path / "users.db")
    monkeypatch.setattr(config, "VAULTS_DB", tmp_path / "vaults.db")
    monkeypatch.setattr(config, "WORKSPACES_DIR", tmp_path / "workspaces")
    monkeypatch.setattr(config, "AGENTS_DIR", tmp_path / "agents")
    monkeypatch.setattr(config, "BACKUPS_DIR", tmp_path / "backups")
    monkeypatch.setattr(db_mod, "USERS_DB", tmp_path / "users.db")
    monkeypatch.setattr(db_mod, "VAULTS_DB", tmp_path / "vaults.db")
    monkeypatch.setattr(db_mod, "WORKSPACES_DIR", tmp_path / "workspaces")
    monkeypatch.setattr(seed_mod, "WORKSPACES_DIR", tmp_path / "workspaces")
    monkeypatch.setattr(ws_mod, "WORKSPACES_DIR", tmp_path / "workspaces")
    return tmp_path


JOB_END_WAIT_S = 30.0


@pytest.fixture(autouse=True)
def _jobs_end_with_their_test(monkeypatch, _page_ids_kept):
    """A background job (gamma/jobs.py) ends within the test that started
    it: after the test, every job still queued or running on the worker, or
    running its ``ended`` hook, is waited for. A test that checks only that
    a start is taken leaves its job running, and one ending during the next
    test records itself in whatever users.db is current then: a
    ``data_dir`` test's own, where a migration test's hand-built old file
    was upgraded under it. Taking ``monkeypatch`` puts the wait before the
    test's patches are undone, so the job ends in the data directory and
    under the stubs it started with; taking ``_page_ids_kept`` puts it
    before that check, which then sees what the job left. A job still
    running after ``JOB_END_WAIT_S`` fails the test that left it."""
    yield
    from gamma import jobs
    deadline = time.monotonic() + JOB_END_WAIT_S
    while (jobs._live or jobs._ending) and time.monotonic() < deadline:
        time.sleep(0.01)
    with jobs._lock:
        left = [f"{live.kind} {live.id} ({live.state})" for live in jobs._live.values()]
        left += [f"{job_id} (its ended hook)" for job_id in list(jobs._ending)]  # discarded outside the lock
    assert not left, f"jobs still running {JOB_END_WAIT_S:.0f} s after the test that started them: {left}"


@pytest.fixture(autouse=True)
def _agent_probes_end_with_their_test(monkeypatch):
    """An agent's probe that a read path started in the background
    (gamma/local_agents/catalog.py ``cached``, ``known``) ends within the
    test that started it, and the probes kept are then dropped. One still
    running into the next test outlives that test's ``catalog.forget()``,
    keeps its answer after it, and is the answer the next fresh probe takes
    (callers at the same time share one probe): this computer's own Codex
    where the test set up the stand-in. Taking ``monkeypatch`` puts the wait
    before the test's patches are undone, so the probe ends under the
    stand-ins it started with."""
    yield
    from fake_agents import settle_probes
    from gamma.local_agents import catalog
    settle_probes()
    catalog.forget()


@pytest.fixture(autouse=True)
def _catalog_fetches_end_with_their_test(monkeypatch):
    """A model-catalog fetch a read path started in the background
    (gamma/ai_catalog.py ``_background``: /api/ai/models warming its facts,
    a stale listing refreshed) ends within the test that started it.
    Taking ``monkeypatch`` puts the wait before the test's patches are
    undone, so it ends under the stubs (and the offline sockets) it
    started with."""
    yield
    from gamma import ai_catalog
    ai_catalog.settle()


@pytest.fixture(autouse=True, scope="session")
def _no_timed_upload_pass():
    """The upload GC's full pass over every workspace runs only when a test
    calls it (``upload_gc.reconcile_all``). On the timer the app's start
    sets (``FIRST_PASS_S`` after the import) it lands in whichever test runs
    then, and opens the pages.db of that test's own ``data_dir`` — giving
    a database the test built by hand the whole schema while it checks it."""
    import gamma.app  # noqa: F401 — create_app starts the thread and the timer
    from gamma import upload_gc
    with upload_gc._cond:
        upload_gc._next_full = None


def make_page(guest, title="Test page", properties=None):
    r = guest.post("/api/blocks", json={"parent_id": "root", "content": title})
    assert r.status_code == 200, r.text
    block = r.json()
    if properties:
        r = guest.put(f"/api/blocks/{block['id']}", json={"properties": properties})
        assert r.status_code == 200, r.text
    return block


def doc_props(hash="", *, url="", name="", at=None, copy=False, format="pdf", ext=None, size=None) -> dict:
    """The properties of a page whose document is ``hash`` (a PDF, else
    ``format`` stored as ``ext``): stored, read in place (``at="path"``),
    at the address ``url``, listed (``at="listed"`` with ``size``), or a
    copy; ``documents.model.document``'s canonical doc. ``doc_props(url=
    "/api/uploads/X.pdf")`` is a copy of X, as a duplicated page stores it."""
    from gamma.documents.model import document

    return {"doc": document(hash, url, name, at=at, format=format, ext=ext, size=size, copy=copy)}


def mark_work_folder(owner, folder_id, *, pull=True, library=False) -> dict:
    """Make the folder ``folder_id`` of the client ``owner``'s workspace (its
    ``X-Gamma-Workspace``, else the account's own) a work folder's root, as
    its vault does: the mark ``properties.vault = {pull, library}`` set on
    the folder block as ``DISK_CLIENT``, the one writer a person's op may
    not stand in for (docs/dev/work_folders.md "The mark"). Returns the
    mark."""
    from gamma.auth import DISK_CLIENT
    from gamma.blocks_store import FOLDERS
    from gamma.ops import commit_ops

    session = owner.get("/api/session").json()
    ws = owner.headers.get("X-Gamma-Workspace") or session["default_workspace"]
    mark = {"pull": pull, "library": library}
    commit_ops(ws, FOLDERS, [{"op": "set", "id": folder_id, "props": {"vault": mark}}],
               actor=account_of(session["user"]), client=DISK_CLIENT)
    return mark


def work_props(folder_id, file_name, *, library=False, doc=None, directory="") -> dict:
    """The properties of a work folder's file as its vault stamps them: a
    file of the work folder ``folder_id`` named ``file_name``, filed in its
    directory's folder (``directory``, else the work folder's top), in the
    library when ``library``, with the document ``doc`` (a canonical doc,
    ``documents.model.document``) when it has one. A person's write drops
    the stamps: make such a page as the vault (``DISK_CLIENT``)."""
    props = {"work_folder": folder_id, "file_name": file_name, "folders": [directory or folder_id]}
    if library:
        props["library"] = True
    if doc is not None:
        props["doc"] = doc
    return props


def token_for(owner, scope="write", name="Script", *, comments=False) -> str:
    """A token the account of the client ``owner`` makes by hand (Settings →
    AI → Integrations → Tokens, ``POST /api/integrations/tokens``) for the
    workspace it has open (its ``X-Gamma-Workspace``, else its own), of
    ``scope`` and named ``name``, at the Comment level there with
    ``comments`` (a read token): what a script or a local agent holds."""
    level = {}
    if comments:
        ws = owner.headers.get("X-Gamma-Workspace") or owner.get("/api/session").json()["default_workspace"]
        level = {"comment_workspaces": [ws]}
    r = owner.post("/api/integrations/tokens", json={"name": name, "scope": scope, **level})
    assert r.status_code == 201, r.text
    return r.json()["token"]


def thread_on(owner, page_id, block_id, body="A comment", **more) -> dict:
    """A new thread the client ``owner`` opens on the block ``block_id`` of
    the page ``page_id`` (the page itself when they are one) in the
    workspace it has open; the thread as the API answers it."""
    r = owner.post(f"/api/pages/{page_id}/comments", json={"block_id": block_id, "body": body, **more})
    assert r.status_code == 201, r.text
    return r.json()["thread"]


def files_in(folder):
    """``storage.files`` over a test's own folder: ``name -> Path | None``,
    for a renderer handed its files with no workspace behind them."""
    from gamma import storage

    def find(name):
        try:
            path = Path(folder) / storage.check_name(name)
        except ValueError:
            return None
        return path if path.is_file() else None
    return find


def _tree_block(client, tree, names, params=None):
    """The block at ``names`` (from the top) of the folder or label tree,
    inserted through the tree's ops where missing; its id."""
    import secrets
    node = client.get(f"/api/blocks/{tree}/subtree", params=params).json()["block"]
    parent = tree
    for name in names:
        node = next((c for c in node["children"] if c["content"] == name), None)
        if node is None:
            node = {"id": secrets.token_urlsafe(9), "content": name, "children": []}
            r = client.post(f"/api/pages/{tree}/ops", params=params, json={"ops": [
                {"op": "insert", "id": node["id"], "parent": parent, "content": name}]})
            assert r.status_code == 200, r.text
        parent = node["id"]
    return parent


def make_folder(client, path, params=None):
    """The id of the folder at ``path`` ("a/b": names from the top) in the
    client's workspace, made through the ``folders`` tree's ops where
    missing — what a test files pages under (``properties.folders``)."""
    return _tree_block(client, "folders", [n.strip() for n in path.split("/") if n.strip()], params)


def make_label(client, name, params=None):
    """The id of the label ``name``, made through the ``labels`` tree's ops
    when missing."""
    return _tree_block(client, "labels", [name], params)


def folder_names(client, params=None):
    """{folder id: its names from the top} in the client's workspace, read
    through the API (``GET /blocks/folders/subtree``)."""
    out, todo = {}, [([], n) for n in client.get("/api/blocks/folders/subtree", params=params).json()["block"]["children"]]
    while todo:
        above, node = todo.pop()
        out[node["id"]] = [*above, node["content"]]
        todo += [(out[node["id"]], c) for c in node["children"]]
    return out


def label_names(client, params=None):
    """{label id: name} in the client's workspace."""
    tree = client.get("/api/blocks/labels/subtree", params=params).json()["block"]
    return {n["id"]: n["content"] for n in tree["children"]}


def require_math_renderer():
    """Guard for assertions that count typeset-math vector paths: they need
    ziamath, a hard requirement (requirements.txt) that is easy to miss when
    the tests run under some other interpreter than backend/venv's. Fail with
    the cause instead of a puzzling path count."""
    try:
        import ziamath  # noqa: F401
    except ImportError:
        pytest.fail("ziamath is not importable — run the tests with backend/venv's python "
                    "(pip install -r requirements.txt)")


# --- races and sockets ----------------------------------------------------------

def at_once(calls):
    """Run the callables in threads started together on a barrier; their
    results (or the exceptions they raised, noted with where and when) in
    order."""
    barrier = threading.Barrier(len(calls))
    results = [None] * len(calls)

    def run(i, fn):
        barrier.wait()
        started = time.monotonic()
        try:
            results[i] = fn()
        except Exception as e:  # noqa: BLE001 — the test reads it; the note says where and when
            where = traceback.extract_tb(e.__traceback__)[-4:]
            e.add_note(f"after {time.monotonic() - started:.2f} s at " +
                       " <- ".join(f"{Path(f.filename).name}:{f.lineno} {f.line}" for f in reversed(where)))
            results[i] = e

    threads = [threading.Thread(target=run, args=(i, fn)) for i, fn in enumerate(calls)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    return results


def together(n, fn):
    """``fn`` in ``n`` threads started together (``at_once``); its results,
    failing the test when one raised."""
    results = at_once([fn] * n)
    errors = [r for r in results if isinstance(r, Exception)]
    assert not errors, errors
    return results


def slowed(monkeypatch, module, name, seconds=0.05, *, before=False):
    """Make ``module.name`` take a moment, after its work (or ``before``
    it): the window between a writer's check and its write, wide enough for
    the others to walk into."""
    real = getattr(module, name)

    def slow(*args, **kwargs):
        if before:
            time.sleep(seconds)
        out = real(*args, **kwargs)
        if not before:
            time.sleep(seconds)
        return out
    monkeypatch.setattr(module, name, slow)


def recv(sock, kind, skip=None):
    """The next message of ``kind`` on a page socket (within 20). With
    ``skip``, only messages of those kinds may come before it; without,
    anything else is passed over."""
    for _ in range(20):
        msg = sock.receive_json()
        if msg["t"] == kind:
            return msg
        assert skip is None or msg["t"] in skip, msg
    raise AssertionError(f"no {kind} message")


def recv_hello(sock):
    """A fresh page socket's hello. Another peer's presence (join, leave,
    cursor) may come first: the socket is in the room before the server
    reads the log position the hello carries, and the hello's peer list
    replaces whatever presence came before it (collabSession.js)."""
    return recv(sock, "hello", ("join", "leave", "cursor"))


def recv_hello_and_join(sock, client):
    """A fresh page socket's hello and the join of ``client``, a socket opened
    right after it: that join may come before the hello (which recv_hello
    would pass over) or after it. Returns the join."""
    hello = join = None
    for _ in range(20):
        msg = sock.receive_json()
        if msg["t"] == "join" and msg["peer"]["client"] == client:
            join = msg
        elif msg["t"] == "hello":
            hello = msg
        else:
            assert msg["t"] in ("join", "leave", "cursor"), msg
        if hello and join:
            return join
    raise AssertionError(f"no hello and {client} join")
