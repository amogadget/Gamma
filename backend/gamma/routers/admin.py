"""Admin-only user management: the GUI mirror of manage.py.

Admin is a privilege flag (users.is_admin), not a special account name. Grant
the first one via `python manage.py set-admin <user> on` or the Docker
GAMMA_ADMIN_USER bootstrap; after that admins manage everyone from Settings.

Safety rails: a guest account (gamma/guests.py) takes storage limits and
deletion but no password, privilege or new name; you cannot delete your own
account, and the last remaining admin cannot be demoted or deleted — so the
instance can never lock itself out.

Accounts and workspaces are separate (gamma/workspaces.py): creating an
account creates its personal workspace, deleting one removes the workspaces
it alone owned, renaming changes its username alone (everything else names
the account by its id, ``users.id``). The endpoints address an account by
username, as the people who manage it do.

Someone who has no account here yet is invited by e-mail address
(``/api/admin/invitations``, gamma/email_invites.py): the account server
mails them a link to make a Gamma Cloud account or sign in with theirs,
and their sign-in through it gets them an account here, whatever the
sign-in policy.
"""

import re
import sqlite3
from urllib.parse import urlsplit

import bcrypt
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, StreamingResponse
from pydantic import BaseModel

from .. import (ai_settings, backups, cloud_account, cloud_auth, email_invites, guests,
                hosted, integrity, jobs, ocr_auto, ocr_engine, offsite, proxy_settings, server_options, snapshot_copies,
                workspaces, zotero_oauth)
from ..backup_store import StoreConfigError, StoreError
from ..auth import require_admin
from .ai import (AIProviderRequest, SignInComplete, SignInStart, SignInStatus, begin_signin, new_signin_entry,
                 reconnect_signin_entry, redeem_signin, seeded_signin_models, signin_fields, signin_status)
from .zotero import CALLBACK_PATH as ZOTERO_CALLBACK_PATH, oauth_base as zotero_oauth_base
from ..db import account_name, account_names, connect_users_db
from ..logbuf import tail as _log_tail
from .. import html_page, version
from ..seed import create_account
from ..server_settings import (
    LOOPBACK_HOSTS,
    QUOTA_MB_MAX,
    QUOTA_MB_MIN,
    GUEST_TTL_MAX,
    GUEST_TTL_MIN,
    check_within_plan,
    get_defaults,
    guest_settings,
    public_url_settings,
    set_demo_mode,
    set_guest_logins,
    set_guest_ttl_hours,
    validate_guest_ttl_hours,
    set_public_url,
    confirmable_public_url,
    set_default_quota_mb,
    usage_bytes,
    validate_quota_mb,
)

router = APIRouter(prefix="/api/admin", tags=["admin"])
# The admin's background jobs start at /api/jobs/<kind> like everyone's (routers/jobs.py).
jobs_router = APIRouter(prefix="/api/jobs", tags=["admin"])

_USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
MAX_PASSWORD_LEN = 128


def _user_list(conn: sqlite3.Connection, with_usage: bool = False) -> list:
    """with_usage stats every upload of every account's workspaces — only
    the GET listing pays for it; mutation responses omit used_bytes and the
    client keeps its last known values."""
    rows = conn.execute(
        "SELECT username, is_guest, is_admin, created_at, quota_mb, default_workspace, id "
        "FROM users ORDER BY created_at"
    ).fetchall()
    return [{"username": u, "is_guest": bool(g), "is_admin": bool(a), "created_at": c,
             "quota_mb": q,  # override; null = server default
             "default_workspace": dw,
             **({"used_bytes": usage_bytes(i)} if with_usage else {})}
            for u, g, a, c, q, dw, i in rows]


def _get_user(conn: sqlite3.Connection, username: str):
    """``(id, is_guest, is_admin)`` of the account named ``username``, or None."""
    return conn.execute(
        "SELECT id, is_guest, is_admin FROM users WHERE username = ?", (username,)
    ).fetchone()


def _admin_count(conn: sqlite3.Connection) -> int:
    return conn.execute("SELECT COUNT(*) FROM users WHERE is_admin = 1 AND is_guest = 0").fetchone()[0]


def _check_password(password: str) -> str:
    password = str(password or "")
    if not password or len(password) > MAX_PASSWORD_LEN:
        raise HTTPException(status_code=400, detail="password must be 1-128 characters")
    return password


@router.get("/server-info")
def server_info(request: Request, refresh: bool = False):
    """The Settings → Server pane's Overview: build, uptime, log counts by level,
    the latest GitHub release, for a ``-dev`` build its branch's newest
    build, and whether either is newer (``update``, ``update_available``:
    True/False, or None for an unversioned build). ``refresh=1`` bypasses
    the cache. Sync on purpose: the update check is a network call."""
    require_admin(request)
    return version.server_info(refresh=refresh)


@router.get("/logs")
async def get_logs(request: Request, after: int = 0):
    """Scrubbed in-memory server log (see gamma.logbuf) for Settings →
    Server › Log: the latest lines, after the latest warnings and errors
    from before them. `after` is the last seq the client has seen, so the
    UI polls incrementally. Admin-only: log lines reveal other users'
    activity."""
    require_admin(request)
    return {"entries": _log_tail(after)}


@router.get("/settings")
def get_settings(request: Request):
    """The server-wide default storage quota (per-user overrides live on
    the users list), the public URL, the cloud sign-in and the guest settings
    (the sign-in switch, the lifetime and demo mode — each with its source —
    and ``guest_logins_available``) for the admin rows in the Settings
    dialog, the server options (``options``: ``server_options.view``); on a
    hosted container ``hosted`` (``hosted.pane``: the plan's limits, the
    Plan rows), else null."""
    require_admin(request)
    return {**get_defaults(), **public_url_settings(), **_guests(), "cloud": _cloud(),
            "hosted": hosted.pane(), "options": server_options.view(),
            "quota_mb_range": [QUOTA_MB_MIN, QUOTA_MB_MAX],
            "guest_ttl_hours_range": [GUEST_TTL_MIN, GUEST_TTL_MAX]}


class SettingsUpdateRequest(BaseModel):
    public_url: str | None = None
    quota_mb: int | None = None  # 0 = unlimited
    # Sign in with Gamma Cloud (gamma/cloud_auth.py); the secret is write-only.
    cloud_issuer: str | None = None
    cloud_client_id: str | None = None
    cloud_client_secret: str | None = None
    cloud_policy: str | None = None
    cloud_share_host: bool | None = None   # accept published pages (gamma/publish.py)
    # Guests (docs/dev/guests.md): refused (400) while the environment decides,
    # and the sign-in switch where the server takes no guests either way.
    guest_logins: bool | None = None
    guest_ttl_hours: int | None = None     # 1-720
    demo_mode: bool | None = None
    # The server options (gamma/server_options.py), {name: value}; a secret
    # left out is kept, "" removes it.
    options: dict | None = None


@router.put("/settings")
def update_settings(payload: SettingsUpdateRequest, request: Request):
    require_admin(request)
    try:
        if payload.public_url is not None:
            origin = request.headers.get("origin")
            if (request.headers.get("sec-fetch-site") == "cross-site"
                    or (origin and urlsplit(origin).netloc.lower() != request.url.netloc.lower())):
                raise HTTPException(403, "Cross-origin server settings changes are not allowed.")
            confirmable_public_url(payload.public_url)
        # Validate the complete request before persisting any setting.
        if payload.quota_mb is not None:
            check_within_plan(validate_quota_mb(payload.quota_mb))
        if payload.guest_ttl_hours is not None:
            validate_guest_ttl_hours(payload.guest_ttl_hours)
        if payload.guest_logins is not None and not guests.logins_possible():
            raise ValueError("This server takes no guest logins.")
        if payload.options:
            server_options.check_admin_change(payload.options)
        if payload.public_url is not None:
            set_public_url(payload.public_url)
        if payload.quota_mb is not None:
            set_default_quota_mb(payload.quota_mb)
        if payload.guest_logins is not None:
            set_guest_logins(payload.guest_logins)
        if payload.guest_ttl_hours is not None:
            set_guest_ttl_hours(payload.guest_ttl_hours)
        if payload.demo_mode is not None:
            set_demo_mode(payload.demo_mode)
        if payload.options:
            server_options.update(payload.options)
        if any(v is not None for v in (payload.cloud_issuer, payload.cloud_client_id, payload.cloud_client_secret,
                                       payload.cloud_policy, payload.cloud_share_host)):
            cloud_auth.save_settings(issuer=payload.cloud_issuer, client_id=payload.cloud_client_id,
                                     client_secret=payload.cloud_client_secret, policy=payload.cloud_policy,
                                     share_host=payload.cloud_share_host)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if payload.options and ({"ocr", "ocr_auto"} & set(payload.options)):
        _text_recognition_on(payload.options)
    return {**get_defaults(), **public_url_settings(), **_guests(), "cloud": _cloud(),
            "hosted": hosted.pane(), "options": server_options.view()}


# Sync def: one call to the account server.
@router.post("/hosted/sync")
def hosted_sync(request: Request):
    """Settings → Server → Plan's Sync now: one sync of the plan's limits
    (gamma/hosted.py) → ``{ok, hosted, ...the storage defaults}``; a failed
    call is ``ok: false`` with ``hosted.last_failure`` saying why, the last
    answer unchanged. 400 off a hosted container."""
    require_admin(request)
    if not hosted.enabled():
        raise HTTPException(status_code=400, detail="This server is not a hosted Gamma server.")
    ok = hosted.sync_now() is not None
    return {"ok": ok, "hosted": hosted.pane(), **get_defaults()}


def _guests() -> dict:
    """The guest rows (the sign-in switch, the lifetime and demo mode, each
    with its source). ``guest_logins`` is what the server does — the switch
    held to what this server can do — and ``guest_logins_available`` is
    false where it takes no guests whatever the switch says (a hosted
    container, a share host), so the pane leaves the rows out."""
    return {**guest_settings(), "guest_logins": guests.logins_open(),
            "guest_logins_available": guests.logins_possible()}


def _text_recognition_on(changes: dict) -> None:
    """After an admin's save of the text recognition's options: recognition
    on, it checks its engine (ocr_engine ``start_check``, which the startup
    skips while it is off), and the files the automatic recognition left
    waiting start (ocr_auto ``resume``) once it may run."""
    if "ocr" in changes and server_options.ocr_enabled():
        ocr_engine.start_check()
    if ocr_auto.enabled():
        ocr_auto.resume()


def _cloud() -> dict:
    """The cloud sign-in settings, with whether this server still has to be
    connected (Settings → Users › Sign-in's Connect button)."""
    return {**cloud_auth.settings(), "needs_connect": cloud_auth.needs_connect()}


# --- the server's shared AI connections (gamma/ai_settings.py) ---------------
# Mirrors /api/ai/providers*: the key is write-only, reads are masked. The
# ids are the namespaced ``server:<id>`` every account's runtime uses; the
# Test button, the model list and a sign-in's subscription usage go through
# /api/ai/providers/{id}/test|usage and /api/ai/model-catalog, which take
# that id from an admin. A sign-in (ChatGPT, Gemini) is made or reconnected
# through /ai-providers/<protocol>/start + status + complete, the account flow's helpers
# with the state bound to ("server", admin). Each entry carries its
# ``access`` (who may use it), set on add or edit.

def _shared_ai_view() -> dict:
    config = ai_settings.load_server_ai()
    with connect_users_db() as conn:
        names = account_names(conn, [u for e in config["providers"] for u in e["access"]["users"]])
    return {"providers": [{**ai_settings.mask_entry(e), "shared": True, "access": ai_settings.access_view(e, names)}
                          for e in config["providers"]],
            "allowance": config["allowance"],
            **ai_settings.protocol_choices(), "can_edit": True}


def _shared_entry(config: dict, provider_id: str) -> dict:
    entry = next((e for e in config["providers"] if e.get("id") == provider_id), None)
    if not entry:
        raise HTTPException(status_code=404, detail="provider not found")
    return entry


def _add_shared(entry: dict) -> None:
    def add(config):
        if len(config["providers"]) >= ai_settings.MAX_PROVIDERS:
            raise HTTPException(status_code=400, detail="too many providers")
        config["providers"].append(entry)
    ai_settings.edit_server_ai(add)


class SharedAiRequest(BaseModel):
    # Tokens per account per 24 h through the shared entries, 0 = unlimited:
    # {"accounts"?: N, "guests"?: N} — a key left out stays as it is.
    allowance: dict | None = None


class SharedProviderRequest(AIProviderRequest):
    # Who may use the entry: {"who": "everyone" | "selected", "users"?:
    # [usernames], "guests"?: bool} (ai_settings.validated_access); left out
    # on an edit, the access stays, on an add it is everyone but guests.
    access: dict | None = None


@router.get("/ai-providers")
def list_ai_providers(request: Request):
    require_admin(request)
    return _shared_ai_view()


@router.put("/ai-providers")
def update_ai_providers(payload: SharedAiRequest, request: Request):
    require_admin(request)
    allowance = ai_settings.validated_allowance(payload.allowance) if payload.allowance is not None else {}
    if allowance:
        ai_settings.edit_server_ai(lambda config: config["allowance"].update(allowance))
    return _shared_ai_view()


@router.post("/ai-providers")
def add_ai_provider(payload: SharedProviderRequest, request: Request):
    require_admin(request)
    entry = ai_settings.new_key_entry(payload, ai_settings.new_server_provider_id())
    entry["access"] = (ai_settings.validated_access(payload.access) if payload.access is not None
                       else ai_settings.default_access())
    _add_shared(entry)
    return _shared_ai_view()


# Sync def: asking for a device code is a network round trip.
@router.post("/ai-providers/{protocol}/start")
def shared_signin_start(protocol: str, request: Request, payload: SignInStart | None = None):
    require_admin(request)
    return begin_signin(protocol, ("server", request.state.user_id), request, payload)


@router.post("/ai-providers/{protocol}/status")
def shared_signin_status(protocol: str, payload: SignInStatus, request: Request):
    require_admin(request)
    return signin_status(protocol, ("server", request.state.user_id), payload.state)


# Sync def: the code exchange and the model listing are network round trips.
@router.post("/ai-providers/{protocol}/complete")
def shared_signin_complete(protocol: str, payload: SignInComplete, request: Request):
    """Redeem a shared sign-in: a new shared entry, or, with
    ``provider_id``, new tokens on an existing one (reconnect)."""
    require_admin(request)
    me = request.state.user_id
    oauth = redeem_signin(protocol, ("server", me), payload.state, payload.callback,
                          **signin_fields(protocol, payload))
    if payload.provider_id:
        def reconnect(config):
            entry = _shared_entry(config, payload.provider_id)
            if entry.get("protocol") != protocol:
                raise HTTPException(status_code=404, detail="provider not found")
            reconnect_signin_entry(entry, oauth, payload.name, payload.models)
        ai_settings.edit_server_ai(reconnect)
        return _shared_ai_view()
    entry = new_signin_entry(protocol, ai_settings.new_server_provider_id(), oauth, payload.name, payload.models)
    _add_shared(entry)
    if not entry["models"]:
        # Listed live through the admin's runtime, which offers the shared
        # entries after the admin's own.
        models = seeded_signin_models(me, entry["id"])
        if models:
            def seed(config):
                for e in config["providers"]:
                    if e.get("id") == entry["id"] and not e.get("models"):
                        e["models"] = models
            ai_settings.edit_server_ai(seed)
    return _shared_ai_view()


@router.put("/ai-providers/{provider_id}")
def update_ai_provider(provider_id: str, payload: SharedProviderRequest, request: Request):
    require_admin(request)
    access = ai_settings.validated_access(payload.access) if payload.access is not None else None

    def change(config):
        entry = _shared_entry(config, provider_id)
        ai_settings.update_entry(entry, payload)
        if access is not None:
            entry["access"] = access
    ai_settings.edit_server_ai(change)
    return _shared_ai_view()


@router.delete("/ai-providers/{provider_id}")
def delete_ai_provider(provider_id: str, request: Request):
    require_admin(request)

    def drop(config):
        config["providers"] = [e for e in config["providers"] if e.get("id") != provider_id]
    ai_settings.edit_server_ai(drop)
    return _shared_ai_view()


@router.get("/users")
def list_users(request: Request):
    me = require_admin(request)
    with connect_users_db() as conn:
        return {"users": _user_list(conn, with_usage=True), "me": me}


@router.get("/workspaces")
def list_workspaces(request: Request):
    """Every workspace on the server with its members and upload size, plus
    directories under workspaces/ that no row names (leftovers to inspect)."""
    require_admin(request)
    return {"workspaces": workspaces.all_workspaces(), "orphans": workspaces.orphan_dirs()}


# --- the bucket (gamma/offsite.py, gamma/snapshot_copies.py) ----------------
# Settings → Backups › Backup destinations › Bucket. The secret key is write-only: a GET says
# whether one is set, a PUT or a test without it keeps the saved one. While
# GAMMA_S3_BUCKET is set the environment decides (``from_env``): a PUT is
# refused with 409, a test checks the environment's bucket, and the
# environment's rounds run (``status``, Copy now).

class OffsiteSettingsRequest(BaseModel):
    bucket: str | None = None
    endpoint: str | None = None
    region: str | None = None
    access_key: str | None = None
    secret_key: str | None = None   # only when changing it: absent or "" keeps the saved one
    prefix: str | None = None


def _offsite_view() -> dict:
    conf = offsite.settings()
    return {"settings": offsite.public(conf), "from_env": conf["from_env"], "status": offsite.status(conf)}


@router.get("/offsite")
def get_offsite(request: Request):
    """``{settings: {bucket, endpoint, region, access_key, secret_set,
    prefix}, from_env, status}`` — ``status`` is ``offsite.status``, the
    environment's rounds."""
    require_admin(request)
    return _offsite_view()


@router.put("/offsite")
def update_offsite(payload: OffsiteSettingsRequest, request: Request):
    """Save the fields sent (a field left out stays as it is); the GET's
    answer. 400 with the reason when one is wrong, 409 while the
    environment sets the bucket."""
    require_admin(request)
    try:
        offsite.save(payload.model_dump(exclude_none=True))
    except offsite.FromEnvError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return _offsite_view()


# Sync def: one listing of the bucket, a network round trip.
@router.post("/offsite/test")
def test_offsite(request: Request, payload: OffsiteSettingsRequest | None = None):
    """One listing of the bucket, tried once, with the saved settings or
    the unsaved ones sent laid over them: ``{ok, message}``, 200 either
    way."""
    require_admin(request)
    return offsite.test(payload.model_dump(exclude_none=True) if payload else None)


class OffsiteBrowseRequest(OffsiteSettingsRequest):
    path: str = ""


# Sync def: one listing of the bucket.
@router.post("/offsite/browse")
def browse_offsite(payload: OffsiteBrowseRequest, request: Request):
    """The folder browser's listing of the folder ``path`` from the
    bucket's top, whatever the prefix (``offsite.browse``), with the
    unsaved settings sent laid over the saved ones as the test lays them:
    ``backup_store.listing``'s ``{folders, files, more}``; 400 with the
    reason when the bucket cannot be used or the path cannot be a folder."""
    require_admin(request)
    fields = payload.model_dump(exclude_none=True)
    path = fields.pop("path")
    return _store_call(offsite.browse, fields, path)


@router.post("/offsite/run")
def run_offsite(request: Request):
    """The environment's rounds' Copy now: ``{started: true}``, or
    ``{started: false, message}`` with the rounds off or one running. The
    pane follows the round through the GET's ``status.running``."""
    require_admin(request)
    return offsite.run_now()


def _bucket_call(fn, *args):
    """A call to a store's copies: 400 when it cannot be used (none set
    up, boto3 missing, no OAuth client, a connection the service no longer
    honours), 404 for a copy that is not there, 502 when the store refuses
    or cannot be reached."""
    try:
        return fn(*args)
    except StoreConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:  # a name, a workspace id or a store no copy has
        raise HTTPException(status_code=404, detail=str(e))
    except OSError as e:  # a StoreError
        raise HTTPException(status_code=502, detail=str(e))


# Sync def: a listing of the store, network round trips.
@router.get("/offsite/snapshots")
def list_snapshot_copies(request: Request, store: str = "bucket"):
    """The backup tasks' copies in the bucket, or with ``store`` in another
    store (``drive``, ``onedrive``; ``snapshot_copies.listing``):
    ``{groups: [{workspace, name, here, snapshots: [{name, size_bytes,
    created_at, task}]}]}``."""
    require_admin(request)
    return {"groups": _bucket_call(snapshot_copies.listing, store)}


@router.delete("/offsite/snapshots/{ws}/{name}")
def delete_bucket_snapshot(ws: str, name: str, request: Request, store: str = "bucket"):
    require_admin(request)
    _bucket_call(snapshot_copies.delete, store, ws, name)
    return {"ok": True}


# --- the clouds (gamma/cloud_account.py) ---------------------------------------
# Settings → Backups → Backup destinations: the server's Google Drive and
# OneDrive connections, one set of routes for every cloud, ``{store}`` its
# key (cloud_account.ACCOUNTS: ``drive``, ``onedrive``). Connect answers the
# code to enter; while it is shown the pane posts /poll, which asks the
# service at most once per its interval; the GET (``CloudAccount.status``)
# also answers the code while one waits. Where Gamma is opened on its own
# computer, /authorize opens the service's page instead, which comes back
# to /callback. The tokens and a client's secret never leave the server.

class CloudFolderRequest(BaseModel):
    folder: str | None = None   # None: the cloud's default (``Gamma backups``)


class CloudPathRequest(BaseModel):
    path: str


def _store_call(fn, *args):
    """A call to a cloud, or the bucket's folder browser:
    400 with the reason for a folder, a path or a client that cannot be, no
    OAuth client or a store that cannot be used (a StoreConfigError is a
    ValueError), 502 when the store refuses or cannot be reached."""
    try:
        return fn(*args)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except StoreError as e:
        raise HTTPException(status_code=502, detail=str(e))


def _cloud_of(store: str) -> cloud_account.CloudAccount:
    """The cloud ``store`` names; 404 for none."""
    try:
        return cloud_account.account(store)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


def _cloud_callback(request: Request, cloud: cloud_account.CloudAccount) -> str:
    """Where the service's page sends the browser back: this server's
    callback at the port the page itself was opened at, when that is a
    loopback address over plain HTTP (the desktop app, a server opened on
    its own computer) and there is a client for the page; on the host
    Gamma was opened at, or the one the cloud's app registered (Microsoft's
    ``localhost``). "" anywhere else, where the pane connects with a
    code."""
    url = request.url
    if url.scheme != "http" or (url.hostname or "").strip("[]") not in LOOPBACK_HOSTS \
            or cloud.browser_client() is None:
        return ""
    host = cloud.cloud.loopback_host
    netloc = (f"{host}:{url.port}" if url.port else host) if host else url.netloc
    return f"http://{netloc}/api/admin/clouds/{cloud.key}/callback"


@router.get("/clouds/{store}")
def get_cloud(store: str, request: Request):
    """``{available, connected, email, name, folder, connected_at,
    problem, pending: {user_code, verification_url, expires_at, interval}
    | null, error, revokes, browser}``; ``browser``: Connect… opens the
    service's page here rather than showing a code."""
    require_admin(request)
    cloud = _cloud_of(store)
    return {**cloud.status(), "browser": bool(_cloud_callback(request, cloud))}


@router.post("/clouds/{store}/authorize")
def authorize_cloud(store: str, payload: CloudFolderRequest, request: Request):
    """Start signing in on the service's page: ``{url}``, the page to
    open; it comes back to ``/clouds/{store}/callback``. 400 where Gamma is
    not opened on the server's own computer (connect with a code there)."""
    require_admin(request)
    cloud = _cloud_of(store)
    callback = _cloud_callback(request, cloud)
    if not callback:
        raise HTTPException(status_code=400, detail="The sign-in page comes back only where Gamma is opened on the "
                                                    "server's own computer: connect with a code instead.")
    return {"url": _store_call(cloud.start_browser, payload.folder, callback)}


@router.get("/clouds/{store}/callback", response_class=HTMLResponse)
def cloud_callback(store: str, state: str = "", code: str = "", error: str = ""):
    """The service's page comes back here, in whatever browser it opened in
    (the system browser of the desktop app, which has no session): the
    state, unguessable and used once, names the sign-in an admin started.
    A page that says how it went; the pane, polling, sees the
    connection."""
    cloud = _cloud_of(store)
    problem = cloud.finish_browser(state[:128], code[:4096], error[:100])
    if problem:
        return HTMLResponse(html_page.page(f"{cloud.name} was not connected", problem), headers=html_page.headers())
    return HTMLResponse(html_page.page(f"{cloud.name} is connected",
                                       f"Backups can go to your {cloud.name} now. Close this tab and go back to Gamma."),
                        headers=html_page.headers())


# Sync defs from here: each may call the service.
@router.post("/clouds/{store}/connect")
def connect_cloud(store: str, payload: CloudFolderRequest, request: Request):
    """Start connecting: the GET's answer with ``pending``, the code to
    enter at the service's address."""
    require_admin(request)
    return _store_call(_cloud_of(store).start, payload.folder)


@router.post("/clouds/{store}/poll")
def poll_cloud(store: str, request: Request):
    """Whether the code was entered: the GET's answer, ``connected`` once
    it was, ``error`` when the connection ended without it."""
    require_admin(request)
    return _cloud_of(store).poll()


@router.delete("/clouds/{store}/connect")
def cancel_cloud(store: str, request: Request):
    """Stop waiting for the code."""
    require_admin(request)
    return _cloud_of(store).cancel()


@router.put("/clouds/{store}")
def update_cloud(store: str, payload: CloudFolderRequest, request: Request):
    """The folder new copies go to; 400 when it cannot be."""
    require_admin(request)
    return _store_call(_cloud_of(store).set_folder, payload.folder or "")


@router.delete("/clouds/{store}")
def disconnect_cloud(store: str, request: Request):
    """Forget the connection, revoking it at the service where it can; the
    copies stay."""
    require_admin(request)
    return _cloud_of(store).disconnect()


@router.get("/clouds/{store}/browse")
def browse_cloud(store: str, request: Request, path: str = ""):
    """The folder browser's listing of the folder ``path`` from the
    cloud's top ("" the top itself): ``{folders, files, more}``."""
    require_admin(request)
    return _store_call(_cloud_of(store).browse, path)


@router.post("/clouds/{store}/folders")
def make_cloud_folder(store: str, payload: CloudPathRequest, request: Request):
    """Make the folder ``path`` from the cloud's top, and those above it
    that are not there: ``{path}``, the path as made."""
    require_admin(request)
    return _store_call(_cloud_of(store).make_folder, payload.path)


@router.post("/clouds/{store}/test")
def test_cloud(store: str, request: Request):
    """What the folder holds, tried once: ``{ok, message}``, 200 either
    way."""
    require_admin(request)
    return _cloud_of(store).test()


# --- this server's Zotero app (gamma/zotero_oauth.py) --------------------------
# Settings → Server → Online services → Zotero app: the app an admin registered at
# zotero.org, through which people connect Zotero by signing in there
# (routers/zotero.py ``server`` mode). The secret never leaves the server.

class ZoteroAppRequest(BaseModel):
    client_key: str
    client_secret: str = ""   # empty keeps the saved secret of the same key


def _zotero_app(request: Request) -> dict:
    """``{client_key, callback_url}``: the saved app's key ("" for none)
    and the callback URL to register it with, "" while signing in is not
    offered at this address (no public URL confirmed)."""
    base = zotero_oauth_base(request)
    return {"client_key": zotero_oauth.app()[0], "callback_url": f"{base}{ZOTERO_CALLBACK_PATH}" if base else ""}


@router.get("/zotero-app")
def get_zotero_app(request: Request):
    require_admin(request)
    return _zotero_app(request)


@router.put("/zotero-app")
def set_zotero_app(payload: ZoteroAppRequest, request: Request):
    """Save this server's Zotero app: the GET's answer; 400 for a key or
    secret that cannot be."""
    require_admin(request)
    try:
        zotero_oauth.save_app(payload.client_key, payload.client_secret)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return _zotero_app(request)


@router.delete("/zotero-app")
def forget_zotero_app(request: Request):
    """Forget it; accounts it connected stay connected."""
    require_admin(request)
    zotero_oauth.forget_app()
    return _zotero_app(request)


# --- the network proxy (gamma/proxy_settings.py) -----------------------------
# Settings → Administration → Network proxy: how this server reaches the
# internet. The password is write-only: a GET says whether one is set, a PUT
# or a Test without one keeps the saved one for the same proxy host and user
# name, and is refused with 400 for another, so the saved password never
# goes to a proxy it wasn't typed for. A hosted container's network is the
# operator's: a PUT is refused with 409. A change redirects every outbound
# connection, so like the public URL it is refused cross-origin.

class ProxySettingsRequest(BaseModel):
    mode: str | None = None         # system | none | manual
    server: str | None = None       # http://host:port or socks5://host:port; a sign-in in it moves to the fields
    username: str | None = None
    password: str | None = None     # only when changing it: absent or "" keeps the saved one (same host, user)
    bypass: str | None = None       # "Don't use the proxy for": hosts, domains, IP addresses and ranges
    proxy_dns: bool | None = None   # the proxy resolves the names of the links people open


class ProxyTestRequest(ProxySettingsRequest):
    url: str | None = None          # an address to try besides the fixed ones


def _refuse_cross_origin_proxy(request: Request) -> None:
    origin = request.headers.get("origin")
    if (request.headers.get("sec-fetch-site") == "cross-site"
            or (origin and urlsplit(origin).netloc.lower() != request.url.netloc.lower())):
        raise HTTPException(403, "Cross-origin network proxy changes are not allowed.")


@router.get("/proxy")
def get_proxy(request: Request):
    """``proxy_settings.public``: the mode, the server, the username,
    ``password_set``, the bypass list and its default, ``proxy_dns``,
    ``managed`` and what ``system`` mode finds."""
    require_admin(request)
    return proxy_settings.public()


@router.put("/proxy")
def update_proxy(payload: ProxySettingsRequest, request: Request):
    """Save the fields sent (a field left out stays as it is); the GET's
    answer. 400 with the reason when one is wrong, 409 on a hosted
    container."""
    require_admin(request)
    _refuse_cross_origin_proxy(request)
    try:
        return proxy_settings.save(payload.model_dump(exclude_none=True))
    except proxy_settings.ManagedError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# Sync def: a handful of fetches in parallel, up to 10 s each.
@router.post("/proxy/test")
def test_proxy(request: Request, payload: ProxyTestRequest | None = None):
    """Try the saved setting, or the unsaved fields sent laid over it,
    against a few destinations and ``url``: ``{results: [...]}``
    (``proxy_settings.test``), nothing saved. 400 when a field or the
    address is wrong."""
    require_admin(request)
    _refuse_cross_origin_proxy(request)
    fields = payload.model_dump(exclude_none=True) if payload else {}
    url = fields.pop("url", "")
    try:
        return proxy_settings.test(fields, url)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# --- server backups (gamma/backups.py) ---------------------------------------

@router.get("/backups")
def list_backups(request: Request):
    """Every snapshot under backups/ (name, time, label, schema version,
    files, size, whether uploads were included, ``auto``, ``integrity`` and
    ``damaged`` — ``backups.info``)."""
    require_admin(request)
    return {"backups": backups.list_backups()}


class BackupCreateRequest(BaseModel):
    label: str = "manual"
    uploads: bool = False


# Sync def: copying a library's uploads can take a while.
@router.post("/backups")
def create_backup(payload: BackupCreateRequest, request: Request):
    require_admin(request)
    try:
        return backups.create(payload.label.strip() or "manual", uploads=payload.uploads)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except OSError as e:  # a full disk: nothing of the half-written copy is left
        raise HTTPException(status_code=507, detail=f"the backup could not be written: {e}")


@jobs_router.post("/server-backup")
def start_server_backup(payload: BackupCreateRequest, request: Request):
    """``POST /api/admin/backups`` as a background job (kind
    ``server-backup``, what Settings → Server's snapshot menu starts): its
    result is the new snapshot's info."""
    require_admin(request)
    label = payload.label.strip() or "manual"
    if not backups.LABEL_RE.match(label):
        raise HTTPException(status_code=400, detail="label must be 1-40 chars of letters, digits, _ . -")

    def run(job):
        try:
            return backups.create(label, uploads=payload.uploads, progress=job.progress)
        except OSError as e:
            raise OSError(f"the backup could not be written: {e}") from e

    return jobs.start("server-backup", owner=request.state.user_id, run=run, title="Server snapshot",
                      params={"label": label, "uploads": payload.uploads})


def _named_backup(name: str) -> dict:
    b = backups.info(name)
    if not b:
        raise HTTPException(status_code=404, detail="no such backup")
    return b


@router.get("/backups/{name}/download")
def download_backup(name: str, request: Request):
    """The snapshot as a zip, streamed as it is made (backups.stream_zip):
    the browser's download starts at once and shows its bytes, however big
    the snapshot, and no copy of it waits on the disk."""
    require_admin(request)
    _named_backup(name)
    return StreamingResponse(backups.stream_zip(name), media_type="application/zip",
                             headers={"Content-Disposition": f'attachment; filename="gamma-backup-{name}.zip"'})


@router.delete("/backups/{name}")
def delete_backup(name: str, request: Request):
    require_admin(request)
    _named_backup(name)
    backups.delete(name)
    return {"ok": True}


# Sync def: reads every database of the server.
@router.post("/check-databases")
def check_databases(request: Request):
    """SQLite's quick_check of users.db and every workspace's pages.db and
    data.db as they are now (Settings → Server → Data safety): ``{ok,
    checked_at, files: [{file, workspace, name, result, ok}]}``. A failed
    file raises the admins' ``db-damage`` notice until a later check of it
    passes (gamma/integrity.py)."""
    require_admin(request)
    return integrity.check_all()


@jobs_router.post("/db-check")
def start_db_check(request: Request):
    """The check above as a background job (kind ``db-check``, Settings →
    Server → Check now): a server of many big workspaces reads for
    minutes. Its result is the check's answer; one at a time per admin."""
    require_admin(request)
    try:
        return jobs.start("db-check", owner=request.state.user_id, key="db-check", title="Database check",
                          run=lambda job: integrity.check_all(progress=job.progress))
    except jobs.Busy as busy:  # the same work asked for again: answer it
        return busy.job


# --- invitations by e-mail to this server (gamma/email_invites.py) -----------
# Settings → Users: an admin invites someone who has no account here. Every
# answer is the list of server invitations still waiting, with whether they
# can be sent from here and, when not, why.

class InvitationRequest(BaseModel):
    email: str


def _invitations() -> dict:
    open_ = email_invites.available()
    return {"invitations": email_invites.listing("server"), "available": open_["server"],
            "reason": "" if open_["server"] else open_["reason"]}


@router.get("/invitations")
def list_invitations(request: Request):
    require_admin(request)
    return _invitations()


@router.post("/invitations")
def send_invitation(payload: InvitationRequest, request: Request):
    """Invite an address to this server; ``invited: {pending: entry}``. 400
    for someone who has an account here already, an address that is none,
    or when invitations by e-mail cannot go out from here; a mail the
    account server did not send answers ``cloud_auth.InvitationError``'s
    status. Sync: the account server is asked to mail it."""
    require_admin(request)
    user_id = request.state.user_id
    email_invites.check_send_limit(user_id)
    try:
        invited = email_invites.invite("server", payload.email, user_id, server_url=cloud_auth.callback_base(request))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {**_invitations(), "invited": invited}


@router.delete("/invitations/{invite_id}")
def withdraw_invitation(invite_id: str, request: Request):
    """Withdraw a server invitation; its mailed link stops working."""
    require_admin(request)
    try:
        email_invites.withdraw(invite_id, request.state.user_id, server_url=cloud_auth.callback_base(request),
                               kind="server")
    except email_invites.NoSuchInvitation as e:
        raise HTTPException(status_code=404, detail=str(e))
    return _invitations()


@router.post("/invitations/{invite_id}/resend")
def resend_invitation(invite_id: str, request: Request):
    """Mail a server invitation again: a new link, its 14 days from now."""
    require_admin(request)
    user_id = request.state.user_id
    email_invites.check_send_limit(user_id)
    try:
        email_invites.resend(invite_id, user_id, server_url=cloud_auth.callback_base(request), kind="server")
    except email_invites.NoSuchInvitation as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return _invitations()


class UserCreateRequest(BaseModel):
    username: str
    password: str
    is_admin: bool = False


@router.post("/users")
def create_user(payload: UserCreateRequest, request: Request):
    require_admin(request)
    username = payload.username.strip()
    if not _USERNAME_RE.match(username):
        raise HTTPException(status_code=400,
                            detail="username must be 1-64 chars of letters, digits, '_', '.', '-'")
    password = _check_password(payload.password)
    with connect_users_db() as conn:
        if _get_user(conn, username):
            raise HTTPException(status_code=409, detail="user already exists")
        full = hosted.account_cap(conn)
        if full:
            raise HTTPException(status_code=403, detail=full)
    try:
        create_account(username, password, is_admin=payload.is_admin)
    except sqlite3.IntegrityError:  # created by another request since the check
        raise HTTPException(status_code=409, detail="user already exists")
    with connect_users_db() as conn:
        return {"users": _user_list(conn)}


class UserUpdateRequest(BaseModel):
    password: str | None = None   # set a new password (revokes the user's sessions)
    is_admin: bool | None = None  # grant/revoke the admin privilege
    # storage-quota override: omitted = unchanged, explicit null = inherit the
    # server default again (model_fields_set tells the two apart)
    quota_mb: int | None = None   # 0 = unlimited


@router.put("/users/{username}")
def update_user(username: str, payload: UserUpdateRequest, request: Request):
    require_admin(request)
    with connect_users_db() as conn:
        row = _get_user(conn, username)
        if not row:
            raise HTTPException(status_code=404, detail="user not found")
        if row[1] and (payload.password is not None or payload.is_admin is not None):
            # a storage quota IS settable on a guest (a public account is
            # exactly where a quota matters); credentials/privileges are not
            raise HTTPException(status_code=400, detail="a guest account has no password or privileges")
        if payload.password is not None:
            password = _check_password(payload.password)
            pwhash = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
            conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (pwhash, row[0]))
            # Revoke existing sessions so a changed/leaked password can't be
            # ridden by an already-open session (incl. an attacker's).
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (row[0],))
            conn.execute("DELETE FROM integration_tokens WHERE user_id = ?", (row[0],))
        if payload.is_admin is not None:
            if not conn.in_transaction:
                # the count and the write as one step: two admins demoting
                # each other at once must not both pass the last-admin check
                conn.execute("BEGIN IMMEDIATE")
            if not payload.is_admin and row[2] and _admin_count(conn) <= 1:
                raise HTTPException(status_code=400, detail="cannot demote the last admin")
            conn.execute("UPDATE users SET is_admin = ? WHERE id = ?",
                         (1 if payload.is_admin else 0, row[0]))
        try:
            if "quota_mb" in payload.model_fields_set:
                value = None if payload.quota_mb is None else validate_quota_mb(payload.quota_mb)
                if value is not None:
                    check_within_plan(value)
                conn.execute("UPDATE users SET quota_mb = ? WHERE id = ?", (value, row[0]))
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        conn.commit()
        return {"users": _user_list(conn)}


class UserRenameRequest(BaseModel):
    new_username: str


def rename_account(conn: sqlite3.Connection, user_id: str, new: str) -> None:
    """Rename an account (shared by the GUI and manage.py). Every other row
    and file names the account by its id, so this is its username and the
    one convention that follows it: a personal workspace of the account
    named after it takes the new name. Sessions, share links, tokens,
    tasks and jobs keep working — nobody is logged out, including the
    renamed user. Commits; sqlite3.IntegrityError when ``new`` is taken."""
    old = account_name(conn, user_id)
    conn.execute("UPDATE users SET username = ? WHERE id = ?", (new, user_id))
    conn.execute("UPDATE workspaces SET name = ? WHERE name = ? AND kind = 'personal' "
                 "AND id IN (SELECT workspace_id FROM workspace_members WHERE user_id = ?)", (new, old, user_id))
    conn.commit()


@router.post("/users/{username}/rename")
def rename_user(username: str, payload: UserRenameRequest, request: Request):
    """Rename an account (sessions and share tokens keep working — nobody is
    logged out, including the renamed user)."""
    require_admin(request)
    new = payload.new_username.strip()
    if not _USERNAME_RE.match(new):
        raise HTTPException(status_code=400,
                            detail="username must be 1-64 chars of letters, digits, '_', '.', '-'")
    with connect_users_db() as conn:
        row = _get_user(conn, username)
        if not row:
            raise HTTPException(status_code=404, detail="user not found")
        if row[1]:
            raise HTTPException(status_code=400, detail="a guest account cannot be renamed")
        if new == username:
            return {"users": _user_list(conn)}
        if _get_user(conn, new):
            raise HTTPException(status_code=409, detail="user already exists")
        try:
            rename_account(conn, row[0], new)
        except sqlite3.IntegrityError:  # taken by another request since the check
            raise HTTPException(status_code=409, detail="user already exists")
        return {"users": _user_list(conn), "renamed": {"from": username, "to": new}}


def _deletable_user(request: Request, username: str) -> tuple:
    """The account row an admin may delete (404 unknown, 400 their own
    account or the last admin)."""
    if username == require_admin(request):
        raise HTTPException(status_code=400, detail="cannot delete your own account")
    with connect_users_db() as conn:
        row = _get_user(conn, username)
        if not row:
            raise HTTPException(status_code=404, detail="user not found")
        if row[2] and _admin_count(conn) <= 1:
            raise HTTPException(status_code=400, detail="cannot delete the last admin")
    return row


# Sync def: each deleted workspace is zipped to backups/deleted/ first.
@router.delete("/users/{username}")
def delete_user(username: str, request: Request):
    """Delete an account (a guest account too) through
    ``workspaces.delete_account``. Its memberships go; the workspaces it
    alone owned (its personal one included) are deleted with their files —
    the response names them — after a final copy of each went to
    backups/deleted/ (507, nothing deleted, when one cannot be written;
    400 while another delete holds one of them). Who may delete whom is
    checked again past the final copies, as the job does."""
    row = _deletable_user(request, username)
    by = request.state.user_id
    try:
        deleted = workspaces.delete_account(row[0], by=by, allowed=lambda conn: _still_deletable(conn, by, row[0]))
    except workspaces.FinalCopyError as e:
        raise HTTPException(status_code=507, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    with connect_users_db() as conn:
        users = _user_list(conn)
    return {"users": users, "deleted_workspaces": deleted, "warning": ""}


class AccountDeleteJob(BaseModel):
    username: str


def _still_deletable(conn: sqlite3.Connection, by: str, user_id: str) -> None:
    """An account delete as it runs and again at its point of no return
    (``workspaces.delete_account``'s ``allowed``, under the users.db write
    lock): who started it is still an admin, and the account is not the
    last admin by now (ValueError, the job's message). An account past its
    own delete's point of no return is no admin any more, so of two admins
    deleting each other at once the second is refused here."""
    starter = conn.execute("SELECT is_admin FROM users WHERE id = ?", (by,)).fetchone()
    target = conn.execute("SELECT is_admin FROM users WHERE id = ?", (user_id,)).fetchone()
    if not starter or not starter[0]:
        raise ValueError("only an administrator can delete an account")
    if target and target[0] and _admin_count(conn) <= 1:
        raise ValueError("cannot delete the last admin")


@jobs_router.post("/account-delete")
def start_account_delete(payload: AccountDeleteJob, request: Request):
    """The delete above as a background job (kind ``account-delete``,
    Settings → Users → Delete account): the final copies zip every
    workspace that goes with the account first, minutes for big ones. It
    can be stopped until they are written; its result is
    ``{deleted_workspaces}``. Who may delete whom is checked as it starts,
    again as it runs, since it may wait queued, and at its point of no
    return, past the final copies. A second start while it runs answers
    that job."""
    username = payload.username
    row = _deletable_user(request, username)
    user_id, by = row[0], request.state.user_id
    again = jobs.latest(by, "account-delete", user_id)
    if again and again["state"] in jobs.ACTIVE:  # the same delete asked for again: answer it
        return again
    try:
        workspaces.check_account_deletable(user_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return workspaces.start_account_delete(user_id, username, owner=by, by=by, guest=bool(row[1]),
                                           allowed=lambda conn: _still_deletable(conn, by, user_id))
