"""Session middleware and request → identity / workspace resolution.

Two questions every endpoint answers through this module:

- WHO is asking — ``request.state.user_id`` (the account's ``users.id``,
  what storage takes) and ``request.state.user`` (its username, what is
  shown and logged) from the session cookie (``require_user`` /
  ``require_user_id`` for account-level endpoints: session, AI keys, prefs,
  admin — an integration token is refused there).
- WHICH WORKSPACE the data comes from — ``require_ws`` (session member of
  the workspace named by ``?ws=`` / ``X-Gamma-Workspace`` / the account's
  default), ``resolve_ws`` (a ``?share=`` token's workspace, else
  ``require_ws``), ``require_ws_writer`` (an edit share, else a member
  with the editor or owner role) and ``require_commenter`` (a comment's
  writer: any member, or a signed-in account a share admits). The returned id is what every data helper
  takes (``connect_pages_db``, ``ws_uploads_dir``, ...). docs/dev/workspaces.md.
"""

import asyncio
import json
import re
import secrets
from urllib.parse import unquote
import time
from datetime import datetime, timezone

import anyio
from anyio.lowlevel import RunVar
from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse

from . import guests, host_scope, publisher_sessions
from .local_agents import tools as agent_tools
from .blocks_store import (folder_subtree_ids, page_ancestors, page_descendants, page_in_folder, page_root_id,
                           pages_in_folder)
from .db import account_names, connect_pages_db, connect_users_db, parse_stamp, share_token_workspace
from .jobs import share_owner
from .logbuf import log

SESSION_COOKIE = "session"
SESSION_MAX_AGE = 365 * 24 * 3600
WORKSPACE_HEADER = "x-gamma-workspace"
_AUTH_PATHS = {"/api/login", "/api/login-guest", "/api/logout", "/api/session"}
# A computer's channel (gamma/computers/, gamma/routers/computers.py): the
# only routes a token of the ``computer`` scope opens are below this prefix
# (the announce, the poll, its people, and its turns' claims, writes and
# pictures), and nothing else lives there. The poll is held up to half a
# minute, by design.
CHANNEL_PREFIX = "/api/computers/"
_HELD_PATHS = {"/api/computers/poll"}
CHANNEL_ONLY = "This token is a computer's channel; it opens nothing else."
# The token of an agent's turn (integrations.mint_turn) reads through MCP
# alone: every route of the HTTP API refuses it, its reads included.
TURN_ONLY = "This token is an agent's turn; it opens Gamma's MCP endpoint alone."


def _session_expired(created_at: str) -> bool:
    """True if a session row is older than SESSION_MAX_AGE. Unparseable
    timestamps are treated as expired (fail closed)."""
    created = parse_stamp(created_at)
    if created is None:
        return True
    return (datetime.now(timezone.utc) - created).total_seconds() > SESSION_MAX_AGE


def _is_https(request: Request) -> bool:
    """True when the client's connection to us (or the TLS-terminating proxy in
    front) is HTTPS. Used to add Secure/HSTS only when they won't break the
    plain-HTTP LAN access this app also supports."""
    if request.url.scheme == "https":
        return True
    return request.headers.get("x-forwarded-proto", "").split(",")[0].strip() == "https"


def _hsts(request: Request) -> bool:
    """Whether a response sends HSTS: over https (a forwarded scheme
    believed from anyone, since HSTS over plain http is ignored) to a
    public DNS name (host_scope ``name``: not an IP address, a single
    label, localhost or a local suffix). HSTS covers every port of the
    name, and a NAS's IP address or ``.lan`` name often serves plain http
    beside it. Never ``includeSubDomains``, never ``max-age=0``: that
    would cancel the HSTS a TLS proxy in front adds (docs/dev/https.md)."""
    return _is_https(request) and host_scope.literal(request.url.hostname or "") == host_scope.NAME


# The baseline hardening headers of every response (``_apply_security_headers``;
# gamma/standby.py's too). Deliberately conservative: a resource-restricting
# CSP would break the SPA, so only frame-ancestors (clickjacking), nosniff
# and the referrer policy.
SECURITY_HEADERS = {"X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN",
                    "Referrer-Policy": "no-referrer", "Content-Security-Policy": "frame-ancestors 'self'"}


def _apply_security_headers(request: Request, response) -> None:
    """``SECURITY_HEADERS`` on every response, HSTS where it applies, and a
    share read's CORS."""
    h = response.headers
    for name, value in SECURITY_HEADERS.items():
        h.setdefault(name, value)
    if _hsts(request):
        h.setdefault("Strict-Transport-Security", "max-age=31536000")
    _apply_share_cors(request, response)


def _apply_share_cors(request: Request, response) -> None:
    """Share reads are readable cross-origin, so another Gamma's frontend can
    pull a shared page straight into its library (Import → share link, the
    share view's "Add to my library"): a GET carrying ?share= or resolving
    /api/share/{token} answers ``Access-Control-Allow-Origin: *``. Nothing
    leaks that the token alone doesn't already grant: ``*`` makes browsers
    refuse credentialed responses, so a cross-origin fetch arrives without a
    session and only ``anyone`` shares open (a signed-in-only share answers
    401 as it would to any stranger). Writes and every other endpoint keep the
    browser's same-origin default."""
    if request.method != "GET":
        return
    path = request.url.path
    if request.query_params.get("share") or path.startswith("/api/share/"):
        response.headers["Access-Control-Allow-Origin"] = "*"


def _finish_request_log(request: Request, response, started: float, expected: str | None, reason: str = ""):
    """Correlate browser diagnostics with useful, low-noise CLI context."""
    request_id = request.state.request_id
    response.headers["X-Gamma-Request-ID"] = request_id
    _apply_security_headers(request, response)
    elapsed_ms = (time.perf_counter() - started) * 1000
    status = response.status_code
    path = request.url.path
    # Uvicorn already prints every access. Supplement only failures,
    # authentication operations, and requests slow enough to investigate
    # (a held poll is slow on purpose).
    if status < 400 and path not in _AUTH_PATHS and (elapsed_ms < 2000 or path in _HELD_PATHS):
        return response
    if not reason:
        if status == 401:
            reason = "authentication-required"
        elif status == 403:
            reason = "forbidden"
        elif status == 404:
            # Nothing was rejected: the thing asked for is not here. Routine
            # for a client polling something the server may have let go — a
            # chat's fetch handoff after its six hours or a restart.
            reason = "not-found"
        elif status >= 500:
            reason = "server-error"
        elif path in _AUTH_PATHS:
            reason = "session-operation"
        elif status < 400:
            # Successful but ≥2s — logged for the duration, not a failure
            # (AI calls, big downloads). The old fallback stamped these
            # "request-rejected", which read as an error.
            reason = "slow-request"
        else:
            reason = "request-rejected"
    log.info(
        f"[http] request={request_id} {request.method} {path} status={status} "
        f"duration_ms={elapsed_ms:.1f} session={request.state.user or '-'} "
        f"expected={expected if expected is not None else '-'} reason={reason}"
    )
    return response


def set_session_cookie(response, token: str, request: Request | None = None):
    # Secure only when the connection is HTTPS — this app is also reached over
    # plain HTTP on the LAN, where a Secure cookie would never be sent and login
    # would silently fail. Behind TLS (or a proxy sending X-Forwarded-Proto) the
    # flag turns on automatically.
    secure = bool(request is not None and _is_https(request))
    response.set_cookie(SESSION_COOKIE, token, httponly=True, samesite="lax",
                        max_age=SESSION_MAX_AGE, secure=secure)


# s.created_at: the session's age (SESSION_MAX_AGE); u.created_at: a guest
# account's age (its lifetime, gamma/guests.py).
_SESSION_SQL = ("SELECT u.id, u.username, u.is_guest, u.is_admin, u.default_workspace, s.created_at, u.created_at "
                "FROM sessions s JOIN users u ON s.user_id = u.id WHERE s.token = ?")


def session_lookup(token: str | None):
    """``(user_id, username, is_guest, is_admin, default_workspace)`` for a
    live session token, else None (an expired guest account included).
    Read-only — what a websocket handshake uses, since
    ``session_middleware`` only runs for HTTP requests; the middleware or
    the sweeper deletes the expired guest."""
    if not token:
        return None
    with connect_users_db() as conn:
        row = conn.execute(_SESSION_SQL, (token,)).fetchone()
    if not row or _session_expired(row[5]) or (row[2] and guests.is_expired(row[6])):
        return None
    return row[0], row[1], bool(row[2]), bool(row[3]) and not row[2], row[4] or ""


def _middleware_session(token: str) -> tuple[tuple | None, tuple | None]:
    """The middleware's read of a session cookie: ``(row, expired_guest)`` —
    ``row`` the live session's ``(user_id, username, is_guest, is_admin,
    default_workspace, …)``, else None; ``expired_guest`` that row instead
    for a guest past its lifetime. An expired session row is deleted here:
    server-side expiry, so a stolen token can't outlive its window even
    though the browser cookie's Max-Age is long."""
    with connect_users_db() as conn:
        row = conn.execute(_SESSION_SQL, (token,)).fetchone()
        if row and _session_expired(row[5]):
            conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
            return None, None
    if row and row[2] and guests.is_expired(row[6]):
        return None, row
    return row, None


# The middleware's database reads run in worker threads — never on the event
# loop, where one waiting on a lock (another connection writing users.db)
# would stall every request and socket of the server. They get their own
# token count, so a threadpool full of slow requests (PDF downloads, AI
# calls) never makes the next request wait just to learn who is asking.
AUTH_THREADS = 16
_auth_limiter = RunVar("gamma_auth_limiter")  # one per event loop, like AnyIO's default limiter


def _off_loop(fn, *args):
    try:
        limiter = _auth_limiter.get()
    except LookupError:
        limiter = anyio.CapacityLimiter(AUTH_THREADS)
        _auth_limiter.set(limiter)
    return anyio.to_thread.run_sync(fn, *args, limiter=limiter)


async def session_middleware(request: Request, call_next):
    """Resolve the session cookie to request.state.user_id / user / is_guest
    / is_admin / default_ws (the database read in a worker thread,
    ``_off_loop``).

    A guest account past its lifetime (gamma/guests.py) is deleted on the
    spot and the request goes on signed out, its cookie cleared.
    """
    started = time.perf_counter()
    agent_tools.heard(request.scope)   # this server's /mcp as an agent on this computer reaches it
    request.state.request_id = secrets.token_hex(4)
    token = request.cookies.get(SESSION_COOKIE)
    request.state.user = None
    request.state.user_id = None
    request.state.is_guest = False
    request.state.is_admin = False
    request.state.default_ws = ""
    request.state.auth = "session"
    request.state.token_ws = ""
    request.state.token_scope = ""
    request.state.token_id = ""
    request.state.token_name = ""
    request.state.token_comments = False
    expired_guest = None
    bearer = _api_bearer(request) if not token else None
    if bearer:
        # An integration token on the HTTP API (a mirror syncing, a script):
        # the account behind it, confined to the token's workspace by
        # require_ws, never an admin, never a session to manage tokens or
        # accounts with (require_personal_user_id refuses it).
        from .integrations import resolve_token_scope  # local: integrations imports workspaces
        found = await _off_loop(resolve_token_scope, bearer)
        if not found:
            resp = JSONResponse({"detail": "invalid or expired token"}, status_code=401)
            return _finish_request_log(request, resp, started, None, "bad-token")
        (request.state.user_id, request.state.user, request.state.token_ws, request.state.token_scope,
         request.state.token_id, request.state.token_name, request.state.token_comments) = found
        request.state.auth = "token"
        if found.scope == "computer" and not request.url.path.startswith(CHANNEL_PREFIX):
            # A computer's token is its channel, never a credential for the
            # workspace's data, its reads included.
            resp = JSONResponse({"detail": CHANNEL_ONLY}, status_code=403)
            return _finish_request_log(request, resp, started, None, "channel-token")
        if found.scope == "turn":
            resp = JSONResponse({"detail": TURN_ONLY}, status_code=403)
            return _finish_request_log(request, resp, started, None, "turn-token")
    if token:
        row, expired_guest = await _off_loop(_middleware_session, token)
        if row:
            user_id, username, is_guest, is_admin, default_ws, _created, _account_created = row
            request.state.user_id = user_id
            request.state.user = username
            request.state.is_guest = bool(is_guest)
            request.state.is_admin = bool(is_admin) and not is_guest
            request.state.default_ws = default_ws or ""
    if expired_guest:
        # The guest's lifetime is over: the account and its workspace go now
        # (off the event loop — it removes a directory), the request goes on
        # signed out.
        from . import workspaces  # local, like the helpers below

        log.info(f"[guests] {expired_guest[1]} expired; deleting the account")
        try:
            await asyncio.to_thread(workspaces.delete_account, expired_guest[0])
        except Exception:
            log.exception(f"[guests] could not delete the expired account {expired_guest[1]}")
    # The session cookie is browser-wide, so logging in from a second tab
    # silently switches every other tab's identity. Tabs declare who they
    # think is signed in (X-Gamma-User); on mismatch refuse the request
    # instead of reading/writing the wrong account's data. Requests without
    # the header (share views, pdf.js range requests) behave as before.
    expected = request.headers.get("x-gamma-user")
    if expected is not None and request.url.path.startswith("/api/") \
            and expected != (request.state.user or ""):
        now_who = f'"{request.state.user}"' if request.state.user else "signed out"
        resp = JSONResponse(
            {"detail": f'This tab is signed in as "{expected}", but the browser '
                       f"session is now {now_who}. Reload the tab to continue."},
            status_code=409,
        )
        resp.headers["X-Gamma-Session-User"] = request.state.user or ""
        if expired_guest:
            resp.delete_cookie(SESSION_COOKIE)
        return _finish_request_log(request, resp, started, expected, "session-mismatch")
    # Bind publisher sessions for interactive PDF operations. AI fetch_paper
    # binds its authenticated caller separately inside the tool worker.
    # Public/share reads and guest accounts must never borrow credentials.
    publisher_user = (request.state.user_id
                      if request.url.path in publisher_sessions.PDF_PATHS
                      and not request.state.is_guest and not request.query_params.get("share")
                      else None)
    publisher_token = publisher_sessions.current_user.set(publisher_user)
    try:
        response = await call_next(request)
    finally:
        publisher_sessions.current_user.reset(publisher_token)
    if expired_guest:
        response.delete_cookie(SESSION_COOKIE)
    return _finish_request_log(request, response, started, expected)


def _api_bearer(request: Request) -> str:
    """The ``Authorization: Bearer gamma_…`` token of an /api request, else
    "". The MCP endpoint resolves its own (audience-bound OAuth tokens
    included); the HTTP API takes manual tokens only."""
    if not request.url.path.startswith("/api/"):
        return ""
    scheme, _, value = request.headers.get("authorization", "").partition(" ")
    value = value.strip()
    if scheme.lower() != "bearer" or not value.startswith("gamma_") or value.startswith("gamma_oauth_"):
        return ""
    return value


TOKEN_REFUSAL = "an integration token cannot do this — sign in"


def is_token(request: Request) -> bool:
    """Whether the request came with an integration token (a bearer on the
    HTTP API) rather than a browser session."""
    return getattr(request.state, "auth", "session") == "token"


def signed_in(request: Request) -> str:
    """The id of the account behind the request — a session's, or an
    integration token's — or 401. What the workspace helpers build on; an
    endpoint asks require_user_id (the account itself) or require_ws (its
    data) instead."""
    user_id = request.state.user_id
    if not user_id:
        raise HTTPException(status_code=401)
    return user_id


def require_user_id(request: Request) -> str:
    """The session account's id or 401. For ACCOUNT-level endpoints (AI
    providers and usage, preferences, the workspace list, backups, ...), so
    an integration token gets 403: it is bound to one workspace and reaches
    that workspace's data only — endpoints that touch a workspace use
    require_ws / resolve_ws instead. The id is what storage takes."""
    user_id = signed_in(request)
    if is_token(request):
        raise HTTPException(403, TOKEN_REFUSAL)
    return user_id


def require_user(request: Request) -> str:
    """``require_user_id``'s checks, returning the session's username: what
    an endpoint shows or compares with a name it was given."""
    require_user_id(request)
    return request.state.user


def require_personal_user_id(request: Request, detail: str) -> str:
    """The id of a signed-in, non-guest account; guests get 403 `detail`."""
    user_id = require_user_id(request)
    if request.state.is_guest:
        raise HTTPException(403, detail)
    return user_id


async def read_body(request: Request, limit: int, detail: str) -> bytes:
    """The raw request body, refused with 413 `detail` as soon as it passes
    `limit` bytes (before the rest is buffered)."""
    chunks, total = [], 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > limit:
            raise HTTPException(413, detail)
        chunks.append(chunk)
    return b"".join(chunks)


def require_admin(request: Request) -> str:
    """Return the session username or raise 401/403. Admin-only endpoints."""
    user = require_user(request)
    if not request.state.is_admin:
        raise HTTPException(status_code=403, detail="admin privilege required")
    return user


# --- workspaces --------------------------------------------------------------

def requested_ws(carrier) -> str:
    """The workspace a request names: ``?ws=`` (explicit — links, the
    websocket), else the ``X-Gamma-Workspace`` header (the frontend's fetch
    wrapper), else "" (the caller falls back to the account's default).
    ``carrier`` is a Request or a WebSocket."""
    return (carrier.query_params.get("ws") or carrier.headers.get(WORKSPACE_HEADER) or "").strip()


def workspace_access(user_id: str, requested: str, default_ws: str) -> tuple[str, str | None]:
    """``(workspace_id, role)`` for an account's request: the named
    workspace, else the account's default (created on the spot if the
    account somehow has none). role is None when not a member."""
    from . import workspaces  # local: workspaces imports seed, which imports db

    ws = requested or default_ws or workspaces.ensure_personal(user_id)
    return ws, workspaces.role_of(ws, user_id)


def require_ws(request: Request, write: bool = False) -> str:
    """The workspace this session request works in (401 without a session,
    403 when the account is not a member — or is only a viewer and ``write``
    is set; 423 for ``write`` while a delete holds the workspace,
    ``workspaces.refuse_writes``). Cached on request.state as ``ws`` /
    ``ws_role``."""
    user_id = signed_in(request)
    ws = getattr(request.state, "ws", None)
    if ws is None:
        if is_token(request):
            # A token names its workspace; a request may only repeat it.
            wanted = requested_ws(request)
            if wanted and wanted != request.state.token_ws:
                raise HTTPException(status_code=403, detail="this token belongs to another workspace")
            ws, role = workspace_access(user_id, request.state.token_ws, "")
        else:
            ws, role = workspace_access(user_id, requested_ws(request), request.state.default_ws)
        request.state.ws, request.state.ws_role = ws, role
    if not request.state.ws_role:
        raise HTTPException(status_code=403, detail="you are not a member of this workspace")
    refusal = _write_refusal(request) if write else ""
    if refusal:
        raise HTTPException(status_code=403, detail=refusal)
    if write:
        _refuse_deleting(ws)
    return ws


def _refuse_deleting(ws: str) -> None:
    """WorkspaceDeleting (the app's 423) when a delete holds ``ws``."""
    from . import workspaces  # local: workspaces imports seed, which imports db

    workspaces.refuse_writes(ws)


def _write_refusal(request: Request) -> str:
    """Why this request may not change its (resolved) workspace, "" when it
    may: a viewer only reads, and an integration token writes only with the
    write scope."""
    if request.state.ws_role == "viewer":
        return "you can only view this workspace"
    if is_token(request) and request.state.token_scope != "write":
        return "this token is read-only"
    return ""


def can_write(request: Request) -> bool:
    """Whether the request may change its workspace — an editor or owner,
    and a write-scope token when it comes with one: the rule
    ``require_ws(write=True)`` enforces, for a caller that offers less
    instead of refusing (the AI chat arms no mutating tools); false too
    while a delete holds the workspace. 403 for a non-member, like
    ``require_ws``."""
    from . import workspaces  # local: workspaces imports seed, which imports db

    ws = require_ws(request)
    return not _write_refusal(request) and not workspaces.is_deleting(ws)


def can_comment(request: Request) -> bool:
    """Whether the request may comment in its workspace (a member of any
    role, a viewer's too, and a token that comments there:
    ``token_comments``): ``require_commenter``'s rule, for a caller that
    offers less instead of refusing (the AI chat arms no commenting tool);
    false too while a delete holds the workspace. 403 for a non-member,
    like ``require_ws``."""
    from . import workspaces  # local: workspaces imports seed, which imports db

    ws = require_ws(request)
    return (not is_token(request) or token_comments(request)) and not workspaces.is_deleting(ws)


def ws_role(request: Request) -> str | None:
    """The session's role in the request's workspace (None: not resolved or
    not a member). Read after require_ws / resolve_ws."""
    return getattr(request.state, "ws_role", None)


# --- shares --------------------------------------------------------------------

SHARE_AUDIENCES = ("anyone", "users", "list")
SHARE_ROLES = ("view", "edit")


class ShareScope:
    """What a share token reaches inside its workspace: one page (``page``,
    the root block id, with the pages inside it) or one folder (``folder``,
    a folder block's id — the pages filed there or below it with the pages
    inside them, ``blocks_store.pages_in_folder``, membership read live so
    pages filed later join, pages moved out leave and a folder moved in
    brings its pages along). Every share-enabled endpoint asks it what is
    in reach, and the shares router uses it as a share's target; nothing
    else branches on the kind.
    """

    __slots__ = ("page", "folder")

    def __init__(self, page: str = "", folder: str = ""):
        self.page, self.folder = page, folder

    @classmethod
    def of(cls, share: dict) -> "ShareScope":
        return cls(page=share.get("page_id") or "", folder=share.get("folder") or "")

    @property
    def lists_library(self) -> bool:
        """Whether the share view is a library (the root listing of the pages
        in reach, folder-export progress): a folder share's is, a page share
        never enumerates the workspace."""
        return bool(self.folder)

    def allows_page(self, conn, page_id: str) -> bool:
        """Whether ``page_id`` is a root page inside the scope: the shared
        page or a page inside it (one of its ancestors is the shared page),
        or a page whose top is filed in the folder (``page_in_folder``). A
        page in Recently deleted is none: its share reaches nothing until
        it is restored."""
        if not self.page:
            return page_in_folder(conn, page_id, self.folder)
        if page_id == self.page:
            return conn.execute(
                "SELECT 1 FROM unified_blocks WHERE id = ? AND parent_id = 'root'", (page_id,)).fetchone() is not None
        return self.page in page_ancestors(conn, page_id)

    def allows_block(self, conn, block_id: str) -> bool:
        """Whether ``block_id`` is a page in the scope or lives inside one."""
        root = page_root_id(conn, block_id)
        return bool(root) and self.allows_page(conn, root)

    def pages(self, conn) -> list[str]:
        """Every root page in the scope, by the ``allows_page`` rule — what
        a read across the shared pages walks instead of the workspace."""
        if self.page:
            return [self.page, *page_descendants(conn, self.page)] if self.allows_page(conn, self.page) else []
        return pages_in_folder(conn, self.folder)

    def block_ids(self, conn) -> set[str]:
        """Every block in reach — the pages and everything inside them — for
        a read that scans the workspace (block search) and must see only
        what the share opens."""
        pages = self.pages(conn)
        if not pages:
            return set()
        return {r[0] for r in conn.execute(
            "SELECT id FROM unified_blocks WHERE page_id IN (SELECT value FROM json_each(?))",
            (json.dumps(pages),))}

    def allows_folder(self, conn, folder_id: str) -> bool:
        """Whether a folder-wide read (export) of the folder ``folder_id``
        stays inside the scope: a folder share covers its folder and the
        folders below it."""
        return bool(self.folder) and folder_id in folder_subtree_ids(conn, self.folder)

    def __repr__(self):
        return f"ShareScope(page={self.page!r}, folder={self.folder!r})"


def share_lookup(token: str) -> dict | None:
    """The share row for a token as a dict ({token, workspace_id, page_id,
    folder, created_by, audience, role, users: [{user_id, role}]} —
    ``created_by`` and the invited are account ids), or None. A row names a
    page OR a folder (exactly one of ``page_id`` / ``folder`` is set). A
    token is ``<workspace id>.<secret>`` (``db.share_token_workspace``): one
    of another shape, or whose prefix is not its row's workspace, names no
    share — the request paths count it with ``note_share_miss`` like an
    unknown token."""
    ws = share_token_workspace(token)
    if not ws:
        return None
    with connect_users_db() as conn:
        row = conn.execute(
            "SELECT workspace_id, page_id, folder, created_by, audience, role FROM shares WHERE token = ?", (token,)
        ).fetchone()
        invited = conn.execute(
            "SELECT user_id, role FROM share_users WHERE token = ? ORDER BY rowid", (token,)).fetchall() if row else []
    if not row:
        return None
    workspace_id, page_id, folder, created_by, audience, role = row
    if workspace_id != ws or bool(page_id) == bool(folder):
        return None
    return {
        "token": token, "workspace_id": workspace_id, "page_id": page_id or "", "folder": folder or "",
        "created_by": created_by,
        "audience": audience if audience in SHARE_AUDIENCES else "anyone",
        "role": role if role in SHARE_ROLES else "view",
        "users": [{"user_id": u, "role": r if r in SHARE_ROLES else "view"} for u, r in invited],
    }


def share_access(share: dict, viewer: str | None, is_guest: bool):
    """What ``viewer`` (the session's account id, None without one) may do
    with a share: ("edit" | "view", "") when allowed, else (None, "login" |
    "forbidden").

    Notion-style and additive: a member of the page's workspace keeps their
    workspace role (editors and owners edit, viewers view — the share can
    only add to that, never take away); a signed-in account the sharer
    INVITED (``users``) gets its own per-person role regardless of general
    access; everyone else goes through the general access gate — ``anyone``
    needs no session and grants the share's role (an edit link works for
    whoever holds it, attributed as ``link:<name>`` by actor_of), ``users``
    admits any signed-in non-guest account with the share's role, ``list``
    admits nobody beyond the invited. Guests count as not signed in.
    """
    from . import workspaces

    signed_in = bool(viewer) and not is_guest
    best = None
    if signed_in:
        role = workspaces.role_of(share["workspace_id"], viewer)
        if role in ("editor", "owner"):
            return "edit", ""
        if role == "viewer":
            best = "view"
        for invited in share["users"]:
            if invited["user_id"] == viewer:
                return invited["role"], ""
    audience = share["audience"]
    if audience == "anyone":
        return share["role"], ""
    if not signed_in:
        return None, "login"
    if audience == "list":
        return (best, "") if best else (None, "forbidden")
    return share["role"], ""


def request_share_access(share: dict, request: Request):
    """The HTTP caller's share access, intersected with its credential.

    A share can add access to a browser session, but an integration token
    remains confined to its own workspace and write scope. Apply this in
    both the share-link resolver and the data endpoints using that link.
    """
    if is_token(request):
        ws = require_ws(request)
        if share["workspace_id"] != ws:
            raise HTTPException(status_code=403, detail="this token belongs to another workspace")
    level, reason = share_access(share, request.state.user_id, request.state.is_guest)
    if level == "edit" and is_token(request) and not can_write(request):
        level = "view"
    return level, reason


def share_grant(request: Request):
    """(workspace_id, ShareScope, level) for a valid, permitted ?share=<token>
    on this request, else None. Cached on request.state.

    A share token is minted per page or per folder and names its workspace,
    so access is scoped to that page's subtree, or to the pages filed in that
    folder. When a token is present it takes precedence over the session for
    choosing WHOSE data is read (a signed-in visitor sees the shared page,
    not their own library), while the session still decides whether the
    audience gate lets them in.
    """
    cached = getattr(request.state, "_share_grant", "unset")
    if cached != "unset":
        return cached
    grant = None
    token = request.query_params.get("share")
    if token:
        share = share_lookup(token)
        if not share:
            note_share_miss(request)
        else:
            level, _reason = request_share_access(share, request)
            if level:
                grant = (share["workspace_id"], ShareScope.of(share), level)
    request.state._share_grant = grant
    return grant


# ---- Who a write is attributed to ------------------------------------------
# Anyone-with-the-link shares may grant edit. A visitor without an account
# gets a display name in the share view; the frontend sends it as the
# X-Gamma-Name header on writes (percent-encoded UTF-8 — header values may
# not carry non-Latin-1 text) and as ?name= on the page websocket (browser
# handshakes cannot carry headers). It is a label, not an identity: stored
# as ``link:<name>`` in the op log and shown as the name in presence — never
# confusable with an account, which the log names by its id.
LINK_NAME_HEADER = "x-gamma-name"
LINK_ACTOR_PREFIX = "link:"
MIRROR_ACTOR = "mirror"  # a mirror's round (gamma/sync_engine.py), the other writer that is no account
ZOTERO_ACTOR = "zotero"  # a Zotero link's round (gamma/zotero_sync.py), shown as "Zotero"
ZOTERO_CLIENT = "zotero"  # ...and the op-log client its writes carry (zotero_sync.CLIENT)
DISK_CLIENT = "disk"  # the op-log client of a synced vault's writes (gamma/vault/sync.py), as the account that made it
LINK_NAME_MAX = 40
ANONYMOUS_NAME = "Anonymous"
# The writer a route that takes no op batch names itself by (a vault of
# another computer, gamma/vault/http_remote.py; the mirror): ``writer_client``.
CLIENT_HEADER = "x-gamma-client"
# The op clients the work-folder rule trusts (gamma/work_folders/filing.py
# ``writer_of``): the vault's, and the mirror's (ops.SYNC_CLIENT).
_RULED_CLIENTS = (DISK_CLIENT, "sync")


def writer_client(request: Request, claimed: str = "") -> str:
    """The op client a write is made under: ``claimed`` (a batch's
    ``client``), else the ``X-Gamma-Client`` header, cut to 32 characters.
    The vault's ``disk`` and the mirror's ``sync``, which the work-folder
    rule lets change a work folder's files, are taken only from an
    integration token on a request with no ``?share=``, and are "" from
    anyone else; any other name is the writer's own (a tab's id). A token
    that claims ``disk`` is trusted as a vault: an integrity rule for the
    app's own writers, not a guard against a script that holds a token
    (docs/dev/work_folders.md)."""
    client = (claimed or request.headers.get(CLIENT_HEADER, ""))[:32]
    if client in _RULED_CLIENTS and not (is_token(request) and not request.query_params.get("share")):
        return ""
    return client


def link_name(raw) -> str:
    """A visitor's display name, cleaned: control characters dropped,
    whitespace collapsed, capped at LINK_NAME_MAX code points; ``Anonymous``
    when empty. The share view cleans a name it shows alike
    (collaboration/linkName.js ``cleanLinkName``; tests/shared/linkname.json
    pins both)."""
    text = re.sub(r"[\x00-\x1f\x7f]", "", str(raw or ""))
    text = re.sub(r"\s+", " ", text).strip()[:LINK_NAME_MAX].strip()
    return text or ANONYMOUS_NAME


def is_link_visitor(carrier) -> bool:
    """A share-token request from someone without a personal account (no
    session, or the guest account) — the case a display name stands in for."""
    return bool(carrier.query_params.get("share")) and (not carrier.state.user or carrier.state.is_guest)


def actor_of(carrier) -> str:
    """Who a write is recorded under: the signed-in account's id, else — for
    a link visitor — ``link:<display name>``. Takes a Request or a WebSocket."""
    if is_link_visitor(carrier):
        if isinstance(carrier, Request):
            raw = unquote(carrier.headers.get(LINK_NAME_HEADER, ""))
        else:
            raw = carrier.query_params.get("name", "")
        return LINK_ACTOR_PREFIX + link_name(raw)
    return carrier.state.user_id or ""


def person_of(request: Request, client: str = ""):
    """The person a page write is from, for the op path (gamma/ops.py
    ``Person``): the signed-in account writing from its own session, with
    whether it reviews (Reviewing: its changes become its suggestions,
    gamma/change_tracking.py). None for an integration token, a request
    through a share link (``?share=``, a link visitor's too), no account,
    and the vault's and the mirror's op clients: none of them is tracked,
    nor refused by a page set to Reading."""
    from . import agent_changes  # local: the journal reaches the op path, which imports this module
    from .ops import Person

    account = request.state.user_id or ""
    if not account or is_token(request) or request.query_params.get("share") or client in _RULED_CLIENTS:
        return None
    return Person(account, agent_changes.reviewing(account))


def actor_names(actors) -> dict[str, str]:
    """``actor_of`` backwards, for a list that shows who wrote: ``{actor:
    shown}`` — an account by its username ("" once it is deleted), a link
    visitor's ``link:<name>`` and the mirror as they are, a Zotero link's
    round as "Zotero". One users.db read."""
    with connect_users_db() as conn:
        names = account_names(conn, actors)
    return {a: names.get(a) or ("Zotero" if a == ZOTERO_ACTOR else
                                a if a.startswith(LINK_ACTOR_PREFIX) or a == MIRROR_ACTOR else "")
            for a in set(actors)}


def link_ratelimit(request: Request, what: str, max_hits: int, window_seconds: int) -> None:
    """Per-IP fixed-window limit that applies to link visitors only — an
    account is accountable, a link is not. Crossing it is one warning in
    the server log per window (Settings → Server › Log)."""
    if is_link_visitor(request):
        from . import ratelimit
        ip = ratelimit.client_ip(request)
        ratelimit.check(f"link:{what}:{ip}", max_hits=max_hits, window_seconds=window_seconds,
                        on_first_exceed=lambda n: log.warning(
                            f"[share] link visitor {ip} sent more than {max_hits} {what} requests in "
                            f"{window_seconds}s — throttled for the rest of the window"))


# Unknown share tokens. Links are 96 random bits, so guessing one is hopeless,
# but a scanner trying is worth seeing: past this many misses in five minutes
# the address is answered 429 for the rest of the window and the server log
# gets one warning — the only signal an admin has that someone is probing.
SHARE_MISSES_PER_5_MIN = 30


def note_share_miss(carrier) -> None:
    """A ?share= token that names no share. Counted per IP (a Request or a
    WebSocket — both carry headers and a client address); raises 429 once
    the address is over the limit."""
    from . import ratelimit
    ip = ratelimit.client_ip(carrier)
    ratelimit.check(f"share-miss:{ip}", max_hits=SHARE_MISSES_PER_5_MIN, window_seconds=300,
                    on_first_exceed=lambda n: log.warning(
                        f"[share] {ip} opened {n} unknown share links in 5 min — blocked for the rest of "
                        f"the window; someone may be probing for links"))


def _share_denied(request: Request) -> HTTPException:
    """The right status for a ?share= request that share_grant refused: 401
    when signing in could help, 403 when the viewer is signed in but not
    allowed (or the token is unknown — indistinguishable to outsiders)."""
    if request.state.user and not request.state.is_guest:
        return HTTPException(status_code=403, detail="not accessible via this share link")
    return HTTPException(status_code=401)


def share_scope(request: Request) -> ShareScope | None:
    """The ShareScope a request is confined to, or None for a full-access
    workspace member. Any request carrying ?share= is scoped — even a
    signed-in one.

    Read endpoints pass this to blocks_store.assert_block_in_scope (or ask
    ``allows_page`` themselves) so a share token can only reach the pages it
    names and their assets.
    """
    if not request.query_params.get("share"):
        return None
    grant = share_grant(request)
    if not grant:
        raise _share_denied(request)
    return grant[1]


def share_job_owner(request: Request) -> str:
    """Who owns the jobs of a ``?share=`` request: the share itself
    (``jobs.share_owner``), for any visitor it admits — so a share view
    starts an export as a job and follows it by its id, signed in or not
    (docs/dev/tasks.md "A share view's exports"). 401/403 as
    ``share_scope`` for a share that does not admit this visitor, 403 for
    an integration token (jobs are a session's). "" without a ``?share=``."""
    token = request.query_params.get("share") or ""
    if not token:
        return ""
    share_scope(request)
    if is_token(request):
        raise HTTPException(403, TOKEN_REFUSAL)
    return share_owner(token)


def share_via(request: Request) -> str:
    """The share token a request came through, when its ?share= grants
    it, else "": the one way in an Inbox item of the request's write may
    hand someone who is not a member, beside a share that names them
    (gamma/inbox.py ``reach``)."""
    token = request.query_params.get("share") or ""
    return token if token and share_grant(request) else ""


def resolve_ws(request: Request) -> str:
    """The workspace whose data to READ: the one named by a ?share=<token>
    when one is present (and permits this viewer), else the session's
    workspace (any member role). Read-only endpoints only; callers that can
    serve a share view must also enforce share_scope()."""
    if request.query_params.get("share"):
        grant = share_grant(request)
        if grant:
            return grant[0]
        raise _share_denied(request)
    return require_ws(request)


def require_ws_writer(request: Request) -> str:
    """The workspace whose data to WRITE: the shared page's workspace when
    the request's ?share= token grants edit, else the session's workspace
    with an editor or owner role. Endpoints that accept share editors must
    additionally confine every touched block to share_scope() — the
    token never reaches the rest of the workspace. 423 while a delete
    holds the workspace, either way."""
    if request.query_params.get("share"):
        grant = share_grant(request)
        if not grant:
            raise _share_denied(request)
        if is_token(request):
            require_ws(request, write=True)
        if grant[2] != "edit":
            raise HTTPException(status_code=403, detail="this share link is view-only")
        _refuse_deleting(grant[0])
        return grant[0]
    return require_ws(request, write=True)


def token_comments(request: Request) -> bool:
    """Whether a token's request may comment in its workspace: a write
    token, or a read token given the Comment level there
    (integrations.comments_in)."""
    return bool(getattr(request.state, "token_comments", False))


def require_commenter(request: Request, page_id: str) -> str:
    """The workspace in which this request may write a comment on the page
    ``page_id`` (docs/dev/comments.md "Who may comment"): the one
    ``resolve_ws`` reads — any member, viewers included, or any signed-in
    account a share admits, view or edit, confined to the share's pages.
    403 for a link visitor (no account to sign the comment with: "sign in
    to comment") and for an integration token that may not comment there
    (``token_comments``: "this token is read-only"). Whether the page is a
    page of the library is the writer's check. 423 while a delete holds the
    workspace."""
    ws = resolve_ws(request)
    if is_link_visitor(request):
        raise HTTPException(status_code=403, detail="sign in to comment")
    if is_token(request) and not token_comments(request):
        raise HTTPException(status_code=403, detail="this token is read-only")
    _refuse_deleting(ws)
    scope = share_scope(request)
    if scope is not None:
        with connect_pages_db(ws) as conn:
            if not scope.allows_page(conn, page_id):
                raise HTTPException(status_code=403, detail="not accessible via this share link")
    return ws
