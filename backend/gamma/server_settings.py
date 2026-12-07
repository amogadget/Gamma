"""Storage limits admins edit at runtime, and their enforcement.

Two layers, both in users.db:
  - the server-wide default storage quota per account in the `settings` KV;
  - per-user overrides in the nullable `users.quota_mb` column (NULL =
    inherit the default).

`user_limits()` resolves the effective quota for an account; a missing or
corrupt value can never break request handling — it falls back to the
default. Quota 0 means unlimited. One file has no size cap of its own: the
quota bounds what an account stores, and an upload is spooled to disk as it
arrives; the `users.max_upload_mb` column and the `max_upload_mb` settings
key are not read.

What a workspace's uploads are checked against (`workspace_quota`):
  - a PERSONAL workspace: its account's quota, and the account's usage is
    the stored files of all its personal workspaces together
    (``storage.usage``: their uploads/) — nothing anyone puts into a shared
    workspace counts against a person;
  - a SHARED workspace: the workspace's own `workspaces.quota_mb` (NULL =
    unlimited), which admins set.
The databases are not metered.

On a hosted container (gamma/hosted.py) the plan's ``quota_mb`` caps all of
these: a default nobody saved is the plan's, and a saved default, a per-user
override or a workspace quota counts only where it is lower (``_plan_caps``;
an admin may tighten, never loosen).

The module also owns the admin-confirmed public server URL (`settings` key
`public_url`, or the `GAMMA_PUBLIC_URL` override) and the MCP host allowlist
derived from it ([mcp.md](../../docs/dev/mcp.md)), and the guest settings
(`guest_logins`, whether this server takes guest logins at all;
`guest_ttl_hours`, how long a guest account lives, `GAMMA_GUEST_TTL_HOURS`
overriding it; `demo_mode`, `GAMMA_DEMO` overriding it —
docs/dev/guests.md). Other modules keep their
server-wide values in the same KV through ``_get_raw``/``_set_raw``: the
cloud sign-in (`cloud_*`, gamma/cloud_auth.py), the shared AI providers
(`ai_providers`, gamma/ai_settings.py), and the off-site copies (`offsite`,
gamma/offsite.py) and the network proxy (`proxy`, gamma/proxy_settings.py),
which read theirs with ``_peek_raw``, on a connection of their own.
"""

import ipaddress
import re
import socket
import sqlite3
from contextlib import closing
from ipaddress import IPv6Address
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import HTTPException

from . import config, db, host_scope
from .db import account_name, connect_users_db, page_now

MB = 1024 * 1024
DEFAULT_QUOTA_MB = 0  # unlimited
# Guest accounts are minted by anyone on the internet, so each gets a bounded
# default quota (an admin can still override it per account). Applied only
# when no explicit per-user override is set.
GUEST_DEFAULT_QUOTA_MB = 200
# How long a guest account lives after it was created (gamma/guests.py).
DEFAULT_GUEST_TTL_HOURS = 24
GUEST_TTL_MIN, GUEST_TTL_MAX = 1, 720
QUOTA_MB_MIN, QUOTA_MB_MAX = 0, 1024 * 1024  # 0 = unlimited, cap 1 TB


def validate_quota_mb(mb) -> int:
    mb = int(mb)
    if not QUOTA_MB_MIN <= mb <= QUOTA_MB_MAX:
        raise ValueError(f"storage quota must be {QUOTA_MB_MIN}-{QUOTA_MB_MAX} MB (0 = unlimited)")
    return mb


def _parse(raw, default: int, lo: int, hi: int) -> int:
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return default
    return value if lo <= value <= hi else default


def _get_raw(key: str, default: str = "") -> str:
    """A stored value; ``default`` when the key was never saved (a saved ""
    stays "")."""
    with connect_users_db() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return row[0] if row else default


def _peek_raw(key: str) -> str:
    """A stored value, "" when there is none, read on a connection of its
    own, closed at once, that never creates users.db: it works before the
    schema guard (manage.py) and on an empty data directory, and holds
    nothing a restore's in-use check would see. sqlite3.Error when users.db
    cannot be read."""
    path = Path(db.USERS_DB)
    if not path.is_file():
        return ""
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=rw", uri=True, timeout=5)) as conn:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return row[0] if row and row[0] else ""


def _set_raw(key: str, value: str) -> None:
    with connect_users_db() as conn:
        conn.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            (key, value, page_now()),
        )
        conn.commit()


# Hosts that may use plain HTTP: the machine itself.
LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
PLAIN_HTTP_ONLY = {False: "HTTP is allowed only for localhost.",
                   True: "Plain HTTP is allowed only for localhost and addresses on this network (a private IP "
                         "address, or a .local, .lan, .home.arpa or .internal name)."}


def _plain_scope(host: str) -> str:
    """``host_scope.literal`` of a normalized host, a host written as one
    number or in hex (3405803781, 0xcb007105) read as the IPv4 address a
    client connects to, never as a single-label name."""
    try:
        return host_scope.literal(str(ipaddress.IPv4Address(socket.inet_aton(host))))
    except (OSError, ValueError):
        return host_scope.literal(host)


def validate_origin(value: str, *, lan_http: bool) -> str:
    """``value`` as an http(s) origin, normalized (the host lower case and
    IDNA-encoded, its default port dropped), "" for none, or ValueError: a
    path, a query, a fragment or a user is refused. https anywhere; plain
    http to this computer (LOOPBACK_HOSTS) and, with ``lan_http``, to an
    address of this network by the normalized host's form alone
    (``_plain_scope`` "lan", no DNS)."""
    value = value.strip()
    if not value:
        return ""
    try:
        url = urlsplit(value)
        host = url.hostname or ""
        port = url.port
        if (len(value) > 2048 or re.search(r"[\s\\\x00-\x1f\x7f]", value)
                or url.scheme not in {"http", "https"} or not host
                or url.username is not None or url.password is not None
                or url.path not in ("", "/") or "?" in value or "#" in value
                or (port is not None and port < 1)):
            raise ValueError
        if ":" in host:
            host = str(IPv6Address(host))
            if "%" in host:
                raise ValueError
        else:
            host = host.encode("idna").decode("ascii")
            if len(host) > 253 or not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
                                          for label in host.split(".")):
                raise ValueError
        if url.scheme != "https" and not (host in LOOPBACK_HOSTS
                                          or (lan_http and _plain_scope(host) == host_scope.LAN)):
            raise ValueError
        authority = f"[{host}]" if ":" in host else host
        if port is not None and port != (443 if url.scheme == "https" else 80):
            authority += f":{port}"
        return f"{url.scheme}://{authority}"
    except (ValueError, UnicodeError):
        raise ValueError("Enter an HTTPS server address without a path, query, or fragment. "
                         + PLAIN_HTTP_ONLY[lan_http]) from None


def validate_public_url(value: str) -> str:
    """The public server URL's form: https, or plain http on this computer or
    this network, where assistants reach a NAS without a certificate
    (docs/dev/https.md "Plain http"). Gamma Cloud uses only an https or
    loopback one (cloud_auth.cloud_public_url)."""
    return validate_origin(value, lan_http=True)


def confirmable_public_url(value: str) -> str:
    """``validate_public_url``, and DNS for plain http to a name of this
    network: assistants send their tokens to it, so one that resolves to an
    address on the internet is refused (``host_scope.resolved``: a search
    domain can make nas.lan public), as a new link there is, and so is one
    whose lookup did not answer in time. Only on a confirmation in Settings;
    reads of the saved address ask no DNS, and GAMMA_PUBLIC_URL is taken as
    the operator wrote it."""
    url = validate_public_url(value)
    parts = urlsplit(url)
    host = parts.hostname or ""
    if parts.scheme == "http" and host not in LOOPBACK_HOSTS:
        scope, unsure = host_scope.resolved(host)
        if scope == host_scope.FAR:
            raise ValueError(f"{host} resolves to an address on the internet, where assistants would sign in over "
                             "plain HTTP. Enter its https:// address.")
        if unsure:
            raise ValueError(f"{host} could not be looked up in time. Confirm it again, or enter its IP address.")
    return url


def public_url_settings() -> dict:
    override = config.public_url_override().rstrip("/")
    with connect_users_db() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key = 'public_url'").fetchone()
    saved = row[0] if row else ""
    return {"public_url": override or saved,
            "public_url_source": "environment" if override else "saved" if saved else "unset"}


def set_public_url(value: str) -> None:
    if config.public_url_override():
        raise ValueError("The public server URL is managed by GAMMA_PUBLIC_URL on this server.")
    _set_raw("public_url", confirmable_public_url(value))


def mcp_allowed_hosts(public_url: str | None = None) -> list[str]:
    hosts = config.mcp_extra_hosts()
    if public_url is None:
        public_url = public_url_settings()["public_url"]
    if public_url:
        try:
            hosts.append(urlsplit(validate_public_url(public_url)).netloc)
        except ValueError:
            pass  # An invalid configured URL must never widen the allowlist.
    return ["127.0.0.1", "localhost", "[::1]", "127.0.0.1:*", "localhost:*", "[::1]:*", *hosts]


def validate_guest_ttl_hours(hours) -> int:
    try:
        hours = int(hours)
    except (TypeError, ValueError):
        hours = 0
    if not GUEST_TTL_MIN <= hours <= GUEST_TTL_MAX:
        raise ValueError(f"the guest lifetime must be {GUEST_TTL_MIN}-{GUEST_TTL_MAX} hours")
    return hours


def guest_ttl_settings() -> dict:
    """``{guest_ttl_hours, guest_ttl_source}``: ``GAMMA_GUEST_TTL_HOURS``
    ("environment") when it holds a valid number, else the saved value
    ("saved"), else the default ("default")."""
    raw = config.guest_ttl_override()
    if raw:
        try:
            return {"guest_ttl_hours": validate_guest_ttl_hours(raw), "guest_ttl_source": "environment"}
        except ValueError:
            pass  # an invalid override is ignored, like an unset one
    saved = _get_raw("guest_ttl_hours")
    if saved:
        return {"guest_ttl_hours": _parse(saved, DEFAULT_GUEST_TTL_HOURS, GUEST_TTL_MIN, GUEST_TTL_MAX),
                "guest_ttl_source": "saved"}
    return {"guest_ttl_hours": DEFAULT_GUEST_TTL_HOURS, "guest_ttl_source": "default"}


def guest_ttl_hours() -> int:
    return guest_ttl_settings()["guest_ttl_hours"]


def set_guest_ttl_hours(hours) -> None:
    hours = validate_guest_ttl_hours(hours)
    if guest_ttl_settings()["guest_ttl_source"] == "environment":
        raise ValueError("The guest lifetime is managed by GAMMA_GUEST_TTL_HOURS on this server.")
    _set_raw("guest_ttl_hours", str(hours))


def guest_logins_settings() -> dict:
    """``{guest_logins, guest_logins_source}``: the admin's switch for guest
    sign-in (Settings → Users › Sign-in), on unless it was turned off
    ("saved" once an admin has set it either way, else "default"). What a
    server can do at all — ``GAMMA_GUEST_MAX``, a hosted container, a share
    host — is ``guests.logins_possible()``, and no switch turns that on."""
    saved = _get_raw("guest_logins")
    return {"guest_logins": saved != "0", "guest_logins_source": "saved" if saved else "default"}


def guest_logins_enabled() -> bool:
    return guest_logins_settings()["guest_logins"]


def set_guest_logins(on: bool) -> None:
    from . import guests  # local: guests imports this module

    if not guests.logins_possible():
        raise ValueError("This server takes no guest logins.")
    _set_raw("guest_logins", "1" if on else "0")


def demo_settings() -> dict:
    """``{demo_mode, demo_mode_source}``: on when ``GAMMA_DEMO`` is truthy
    ("environment"), else the saved switch ("saved" / "default")."""
    if config.demo_override():
        return {"demo_mode": True, "demo_mode_source": "environment"}
    saved = _get_raw("demo_mode")
    return {"demo_mode": saved == "1", "demo_mode_source": "saved" if saved else "default"}


def demo_mode() -> bool:
    return demo_settings()["demo_mode"]


def set_demo_mode(on: bool) -> None:
    if config.demo_override():
        raise ValueError("Demo mode is turned on by GAMMA_DEMO on this server.")
    _set_raw("demo_mode", "1" if on else "")


def guest_settings() -> dict:
    """The admin Settings rows: the guest sign-in switch, the guest lifetime
    and demo mode, each with its source."""
    return {**guest_logins_settings(), **guest_ttl_settings(), **demo_settings()}


def _plan_caps(conn) -> dict:
    """The hosted plan's caps (gamma/hosted.py): ``{quota_mb}``, 0 where
    the plan sets none; {} when this is no hosted server or it never
    synced."""
    from . import hosted  # local: hosted imports this module

    found = hosted.limits(conn)
    return {"quota_mb": found["quota_mb"]} if found else {}


def _within(value: int, cap: int) -> int:
    """``value`` held to a plan's ``cap`` (0 = no cap; a quota of 0 is
    unlimited, so the cap replaces it)."""
    if not cap:
        return value
    return min(value, cap) if value else cap


def _limit_settings(conn) -> dict:
    """The server-wide default quota with where it comes from:
    ``{quota_mb, quota_mb_source, plan_caps}`` — ``saved`` (the admin's
    value), ``default`` (none saved) or ``plan`` (a hosted plan's cap: there
    is no saved value, or it is higher); ``plan_caps`` the plan's caps, {}
    off a hosted server."""
    row = conn.execute("SELECT value FROM settings WHERE key = 'quota_mb'").fetchone()
    caps = _plan_caps(conn)
    saved = _parse(row[0] if row else None, None, QUOTA_MB_MIN, QUOTA_MB_MAX)
    cap = caps.get("quota_mb", 0)
    if saved is None:
        value, source = (cap, "plan") if cap else (DEFAULT_QUOTA_MB, "default")
    else:
        value = _within(saved, cap)
        source = "saved" if value == saved else "plan"
    return {"quota_mb": value, "quota_mb_source": source, "plan_caps": caps}


def get_defaults() -> dict:
    with connect_users_db() as conn:
        return _limit_settings(conn)


def check_within_plan(mb: int) -> None:
    """ValueError when the quota ``mb`` (the default or one account's
    override) would go past the hosted plan's cap: a hosted admin may
    tighten it, never loosen it."""
    with connect_users_db() as conn:
        cap = _plan_caps(conn).get("quota_mb", 0)
    if cap and _within(mb, cap) != mb:
        raise ValueError(f"This server's plan allows at most {cap} MB of storage per account.")


def set_default_quota_mb(mb: int) -> None:
    mb = validate_quota_mb(mb)
    check_within_plan(mb)
    _set_raw("quota_mb", str(mb))


def user_limits(user_id: str) -> dict:
    """Effective limits for an account (its id): ``{quota_mb}``, the
    per-user override, else on a share host what the account's Gamma Cloud
    plan gives it (``cloud_auth.plan_limits``), else the server default,
    held to a hosted plan's cap."""
    from . import cloud_auth  # local: cloud_auth imports this module

    with connect_users_db() as conn:
        found = _limit_settings(conn)
        row = conn.execute("SELECT quota_mb, is_guest FROM users WHERE id = ?", (user_id,)).fetchone()
        plan = cloud_auth.plan_limits(conn, user_id)
    default_quota = plan.get("quota_mb") or found["quota_mb"]
    quota_override = row[0] if row else None
    # A guest account falls back to a bounded quota rather than the (often
    # unlimited) server default, unless an admin has set an explicit override.
    if row and row[1] and quota_override is None and default_quota == 0:
        default_quota = GUEST_DEFAULT_QUOTA_MB
    return {"quota_mb": _within(_parse(quota_override, default_quota, QUOTA_MB_MIN, QUOTA_MB_MAX),
                                found["plan_caps"].get("quota_mb", 0))}


def workspace_bytes(ws: str) -> int:
    """Upload bytes stored in one workspace (``storage.usage``, cached)."""
    from . import storage  # local: storage imports this module

    try:
        return storage.usage(ws)
    except ValueError:
        return 0


def usage_bytes(user_id: str) -> int:
    """Upload bytes that count against an account: its personal workspaces."""
    from . import workspaces  # local: workspaces imports seed → db

    return sum(workspace_bytes(ws) for ws in workspaces.personal_workspaces(user_id))


def workspace_quota(ws: str) -> dict:
    """The limits and usage that apply to uploads into ``ws``:
    ``{quota_mb, used_bytes, workspace_bytes, account}`` —
    ``account`` is the username of the person whose limits these are (a
    personal workspace), "" for a shared workspace under its own quota."""
    from . import workspaces

    used = workspace_bytes(ws)
    owner = workspaces.personal_owner(ws)
    if owner:
        with connect_users_db() as conn:
            name = account_name(conn, owner)
        return {**user_limits(owner), "used_bytes": usage_bytes(owner), "workspace_bytes": used, "account": name}
    info = workspaces.get(ws) or {}
    with connect_users_db() as conn:
        found = _limit_settings(conn)
    return {"quota_mb": _within(_parse(info.get("quota_mb"), 0, QUOTA_MB_MIN, QUOTA_MB_MAX),
                                found["plan_caps"].get("quota_mb", 0)),
            "used_bytes": used, "workspace_bytes": used, "account": ""}


def check_upload_allowed(ws: str, nbytes: int) -> None:
    """Hard gate for explicit uploads into a workspace: 507 over the quota
    that applies (``workspace_quota``).

    Callers should skip this when the content hash is stored already —
    re-uploading a stored file costs nothing, so it is always allowed.
    """
    limits = workspace_quota(ws)
    quota = limits["quota_mb"]
    if quota:
        used = limits["used_bytes"]
        if used + nbytes > quota * MB:
            raise HTTPException(
                status_code=507,
                detail=f"storage quota exceeded ({used // MB} of {quota} MB used — "
                       f"this file needs {max(1, nbytes // MB)} MB more)")


def can_store(ws: str, nbytes: int) -> bool:
    """Soft gate for best-effort caches (external-PDF save, AI re-download):
    same rules as check_upload_allowed, but the caller just skips the save."""
    try:
        check_upload_allowed(ws, nbytes)
        return True
    except HTTPException:
        return False
