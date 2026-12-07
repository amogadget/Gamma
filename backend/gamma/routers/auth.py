"""Login, logout, session inspection, the account directory and guest login.
(Workspace backups as downloads and uploads — /export, /export-all,
/import-data — are routers/ws_backups.py.)"""

import secrets

import bcrypt
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from .. import cloud_auth, guests, ratelimit, version, workspaces
from ..auth import TOKEN_REFUSAL, is_token, require_user, set_session_cookie
from ..ratelimit import client_ip
from ..db import connect_users_db, get_profile, page_now

router = APIRouter(prefix="/api", tags=["auth"])

# The preference profile's entries /api/session carries: what the first
# screen is drawn with (frontend main.jsx).
SESSION_PROFILE_ENTRIES = ("theme", "language")


class LoginRequest(BaseModel):
    username: str
    password: str


def new_session(user_id: str, via: str = "") -> str:
    """Mint a session row for an account (its id); the caller sets the
    cookie. Shared by the password login and the cloud sign-in callback,
    which passes ``via="cloud"``: the grant check ends those sessions, and
    only those, when the account server refuses the account's grant."""
    token = secrets.token_urlsafe(32)
    with connect_users_db() as conn:
        conn.execute("INSERT INTO sessions (token, user_id, created_at, via) VALUES (?, ?, ?, ?)",
                     (token, user_id, page_now(), via))
        conn.commit()
    return token


@router.post("/login")
def login(payload: LoginRequest, request: Request):
    # Throttle guessing: per-IP and per-username fixed windows. bcrypt is slow
    # by design, but that alone doesn't stop distributed/patient guessing.
    ip = client_ip(request)
    ratelimit.check(f"login:ip:{ip}", max_hits=10, window_seconds=300)
    ratelimit.check(f"login:user:{payload.username}", max_hits=10, window_seconds=300)
    with connect_users_db() as conn:
        row = conn.execute(
            "SELECT username, password_hash, is_guest, id FROM users WHERE username = ?",
            (payload.username,),
        ).fetchone()
    # Guest accounts have no password; a cloud-provisioned account has an
    # empty hash (only its cloud identity signs it in, gamma/cloud_auth.py).
    if not row or row[2] or not row[1]:
        raise HTTPException(status_code=401, detail="invalid credentials")
    if not bcrypt.checkpw(payload.password.encode(), row[1].encode()):
        raise HTTPException(status_code=401, detail="invalid credentials")
    ratelimit.reset(f"login:ip:{ip}")
    ratelimit.reset(f"login:user:{payload.username}")
    token = new_session(row[3])
    resp = JSONResponse({"ok": True, "username": row[0]})
    set_session_cookie(resp, token, request)
    return resp


# Sync def: a guest's logout deletes its workspace directory.
@router.post("/logout")
def logout(request: Request):
    """End the session. A guest account can never be signed into again (no
    password), so a guest's logout deletes the account on the spot instead
    of leaving it to the sweeper."""
    token = request.cookies.get("session")
    if token:
        with connect_users_db() as conn:
            conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
            conn.commit()
    if request.state.is_guest and request.state.user_id:
        workspaces.delete_account(request.state.user_id)
    resp = JSONResponse({"ok": True})
    resp.delete_cookie("session")
    return resp


@router.get("/session")
def get_session(request: Request):
    """Who am I, plus the workspaces I belong to (``workspaces``: [{id,
    name, role, personal, members}]) and my default one — enough for the
    frontend to pick a workspace and paint the switcher without another
    round trip. ``build`` (version, commit, label, frozen) is what a
    problem report names this server by; the login page gets it too.
    ``profile`` holds the entries of the account's preference profile the
    first screen is drawn with (``theme``, ``language``; those it has), so a
    browser that has never seen the account paints in its theme and
    language at once; a guest's preferences stay in its browser, so it gets
    none."""
    user = request.state.user
    build = version.build_info()
    if not user:
        return {"user": None, "build": build}
    if is_token(request):  # a token is no session: GET /api/sync/whoami says who it is
        raise HTTPException(status_code=403, detail=TOKEN_REFUSAL)
    user_id = request.state.user_id
    out = {"user": user, "is_guest": request.state.is_guest, "is_admin": request.state.is_admin,
           "default_workspace": request.state.default_ws or workspaces.ensure_personal(user_id),
           "workspaces": workspaces.list_for_user(user_id), "build": build}
    if request.state.is_guest:
        out["guest_expires_at"] = guests.account_expires_at(user_id)  # when the account and its workspace go
    else:
        profile = get_profile(user_id)[0]
        out["profile"] = {name: profile[name] for name in SESSION_PROFILE_ENTRIES if name in profile}
    return out


@router.get("/accounts")
def list_accounts(request: Request, q: str = ""):
    """The account directory — ``{accounts: [{username, is_admin}]}``, every
    non-guest account by name — for the invite and owner pickers. Any
    signed-in non-guest account may read it (a self-hosted server's
    members know each other; the guest sees nothing). On a share host
    (``cloud_share_host``: strangers' accounts side by side) only admins get
    the list; everyone else gets the account named exactly ``q``, if any."""
    require_user(request)
    if request.state.is_guest:
        raise HTTPException(status_code=403, detail="a guest account cannot list accounts")
    accounts = workspaces.accounts()
    if cloud_auth.settings()["share_host"] and not request.state.is_admin:
        accounts = [a for a in accounts if q and a["username"] == q.strip()]
    return {"accounts": accounts}


# Sync def: a guest login creates a workspace (and may restore the seed zip).
@router.post("/login-guest")
def login_guest(request: Request):
    """A fresh throwaway account for this visitor (gamma/guests.py): its own
    workspace, gone ``guest_ttl_hours`` after now."""
    if not guests.logins_open():
        # no guests at all (GAMMA_GUEST_MAX=0, a hosted container, a public
        # share host holding strangers' published pages), or an admin turned
        # them off (Settings → Users › Sign-in): what /api/server-config's
        # `guest` says. The places are counted in new_guest, which answers
        # 503 once they are gone.
        raise HTTPException(status_code=403, detail="This server has no guest access.")

    # Each call creates an account and a workspace directory: a tight rate per
    # IP, and GAMMA_GUEST_MAX live guests at most (new_guest's 503).
    ratelimit.check(f"guest:ip:{client_ip(request)}", max_hits=10, window_seconds=3600)
    user_id, username = guests.new_guest()
    now = page_now()
    token = secrets.token_urlsafe(32)
    with connect_users_db() as conn:
        conn.execute("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)", (token, user_id, now))
        conn.commit()
    resp = JSONResponse({"ok": True, "username": username})
    set_session_cookie(resp, token, request)
    return resp
