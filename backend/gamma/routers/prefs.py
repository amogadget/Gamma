"""Per-account UI preferences: a tiny JSON key-value store.

Lets browser state that should follow the account (open tabs, ...) sync
across devices: last write wins, `updated_at` tells clients whether the
stored copy is newer than what they have. Most keys are stored per account
AND workspace (open tabs name that workspace's pages), in the request's
workspace's pages.db (``workspace_prefs``, which no export of the
workspace carries); the keys in ``db.USER_PREF_KEYS`` (the preference
profile, the AI provider entries) follow the account everywhere, in
users.db (``user_prefs``). ``db.get_pref`` / ``set_pref`` pick the store.
Session-only — share links never read or write prefs. Values are opaque
JSON blobs; keep them small. ``GET /prefs?keys=a,b`` reads several keys in
one answer, as the web app's first load does, and leaves out a profile
whose read could wait on Gamma Cloud.

`profile` holds every account-scoped setting of the web app as one object
keyed by preference name (``db.get_profile`` / ``db.set_profile``); the
server does not look inside it beyond requiring an object. The web app
saves it with ``PATCH /prefs/profile`` (only the preferences it changed,
``db.patch_profile``), so a tab's stale copy of the others never undoes a
change synced from Gamma Cloud; reading it syncs with Gamma Cloud first
when the last sync is over a minute old (``cloud_sync.sync_if_stale``) and
says whether a first sync waits for the person's choice (``cloud_choice``).
``profile-base`` (the cloud sync's merge base) is never served here.

The `ai-settings` key holds the user's AI provider API keys and is reserved:
it is only reachable through /api/ai/settings, which masks the keys — these
generic endpoints must never serve it raw. The same goes for
`translate-engines` (the machine-translation keys, /api/translate/engines)
and `search-services` (the web search and OpenAlex keys,
/api/ai/search-services), `zotero-account` (the connected Zotero account
and its sealed API key, /api/zotero/account), `skills` (the account's
own skills, /api/ai/skills, whose writes check a version) and `ai-models`
(the model each task uses, /api/ai/models/roles).

Every endpoint here is a sync def: they read and write users.db or the
workspace's pages.db (and data.db for the covers), which may wait on
another connection's write lock — FastAPI's threadpool keeps the event loop
free meanwhile.

Also here: /api/page-snaps — the recents-card cover thumbnails (small JPEG
data URLs the client captures from the rendered viewer). Same "UI state that
follows the account" idea, but far over the prefs size cap, so they get their
own table in the workspace's data.db (shared by its members) with a
per-entry newest-wins write and a hard count cap.
"""

import json
import re
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from .. import cloud_sync, collab
from ..agent_changes import REVIEW_PREF_KEY
from ..ai_roles import AI_MODELS_PREF_KEY
from ..ai_settings import AI_SETTINGS_PREF_KEY
from ..search_services import PREF_KEY as SEARCH_PREF_KEY
from ..skills import PREF_KEY as SKILLS_PREF_KEY
from ..translate_engines import ENGINES_PREF_KEY
from ..zotero_account import PREF_KEY as ZOTERO_PREF_KEY
from ..auth import require_user_id, require_ws
from ..json_response import OrjsonResponse
from ..db import (
    CLAUDE_ACCOUNT_PREF_KEY,
    PROFILE_BASE_PREF_KEY,
    PROFILE_PREF_KEY,
    USER_PREF_KEYS,
    delete_page_snap,
    get_page_snaps,
    get_pref,
    get_profile,
    patch_profile,
    safe_doc_id,
    set_page_snap,
    set_pref,
)

router = APIRouter(prefix="/api", tags=["prefs"])

_KEY_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
# Tabs/folders are a few KB and the profile (settings plus four custom
# prompts) well under this; anything bigger is a bug. The same 64 KB is the
# account server's per-key cap for synced prefs.
MAX_VALUE_BYTES = 64 * 1024


def _check_key(key: str):
    if not _KEY_RE.match(key or "") or key in (AI_SETTINGS_PREF_KEY, AI_MODELS_PREF_KEY, ENGINES_PREF_KEY,
                                               SEARCH_PREF_KEY, PROFILE_BASE_PREF_KEY, ZOTERO_PREF_KEY,
                                               SKILLS_PREF_KEY, CLAUDE_ACCOUNT_PREF_KEY):
        raise HTTPException(status_code=400, detail="invalid pref key")


class PrefWriteRequest(BaseModel):
    value: Any = None  # any JSON value


class ProfilePatchRequest(BaseModel):
    set: dict[str, Any]  # preference name -> its new value; the others stay as stored


@router.patch("/prefs/profile")
def write_profile_entries(payload: ProfilePatchRequest, request: Request):
    user_id = require_user_id(request)
    if len(json.dumps({**get_profile(user_id)[0], **payload.set})) > MAX_VALUE_BYTES:
        raise HTTPException(status_code=413, detail="pref value too large")
    value, updated_at = patch_profile(user_id, payload.set)
    return {"key": PROFILE_PREF_KEY, "value": value, "updated_at": updated_at}


def _read(user_id: str, key: str, request: Request) -> dict:
    """One pref as ``GET /prefs/{key}`` answers it."""
    out = {"key": key}
    if key == PROFILE_PREF_KEY:
        cloud_sync.sync_if_stale(user_id)
        out["cloud_choice"] = cloud_sync.profile_status(user_id)["state"] == "choose"
    value, updated_at = get_pref(user_id, key, "" if key in USER_PREF_KEYS else require_ws(request))
    return {**out, "value": value, "updated_at": updated_at}


# A first load asks for five; more than this in one read is not the web app.
MAX_KEYS_PER_READ = 16


@router.get("/prefs")
def read_prefs(request: Request, keys: str = ""):
    """Several prefs in one answer: ``?keys=profile,open-tabs`` gives
    ``{prefs: {key: what GET /prefs/{key} answers}}``. The web app's first
    load reads its preferences this way, so they travel as one request
    behind the library listing rather than five queueing for the browser's
    six connections. Every key is checked as the one-key read checks it,
    and any bad one refuses the whole read.

    The answer never waits on the network: the profile of an account whose
    profile syncs through Gamma Cloud is left out, since its read may first
    sync it (a round trip to the account server, seconds when that server
    is slow) and would hold every other key's answer meanwhile. The caller
    reads it on its own."""
    user_id = require_user_id(request)
    names = list(dict.fromkeys(k.strip() for k in keys.split(",") if k.strip()))
    if not names or len(names) > MAX_KEYS_PER_READ:
        raise HTTPException(status_code=400, detail=f"name 1 to {MAX_KEYS_PER_READ} pref keys")
    for key in names:
        _check_key(key)
    if PROFILE_PREF_KEY in names and cloud_sync.syncs(user_id):
        names.remove(PROFILE_PREF_KEY)
    return {"prefs": {key: _read(user_id, key, request) for key in names}}


@router.get("/prefs/{key}")
def read_pref(key: str, request: Request):
    user_id = require_user_id(request)
    _check_key(key)
    return _read(user_id, key, request)


@router.put("/prefs/{key}")
def write_pref(key: str, payload: PrefWriteRequest, request: Request):
    user_id = require_user_id(request)
    _check_key(key)
    if len(json.dumps(payload.value)) > MAX_VALUE_BYTES:
        raise HTTPException(status_code=413, detail="pref value too large")
    if key == PROFILE_PREF_KEY and not isinstance(payload.value, dict):
        raise HTTPException(status_code=400, detail="the profile is a JSON object")
    updated_at = set_pref(user_id, key, payload.value, "" if key in USER_PREF_KEYS else require_ws(request))
    if key == REVIEW_PREF_KEY:  # the account's other tabs take the review mode at once (gamma/agent_changes.py)
        collab.publish_account(user_id, {"t": "review_mode"})
    return {"key": key, "updated_at": updated_at}


# --- Page snapshots (recents-card covers) ---------------------------------

# 320×480 max at JPEG q0.55 is a few tens of KB base64; anything bigger is a
# bug (the frontend's SNAP_WIDTH/SNAP_MAX_HEIGHT/SNAP_QUALITY in App.jsx must
# stay comfortably under this).
MAX_SNAP_CHARS = 200 * 1024


def _check_snap_id(page_id: str):
    """Page ids come from the client; the doc-id shape guard covers them."""
    try:
        safe_doc_id(page_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="invalid page id")


class SnapWriteRequest(BaseModel):
    img: str = ""
    at: str = ""  # capture time (ISO, client clock) — newest wins across devices


@router.get("/page-snaps")
def read_page_snaps(request: Request, after: str = ""):
    """All stored covers, or (with ?after=<iso>) only ones newer than that —
    the cheap focus-pull form: clients send their newest local `at`."""
    # Dozens of JPEG data URLs: encoded here, not on the event loop.
    return OrjsonResponse({"snaps": get_page_snaps(require_ws(request), after=after)})


# The covers are the workspace's, shared by its members: changing them takes
# an editor (a viewer's captures stay in its own browser).
@router.put("/page-snaps/{page_id}")
def write_page_snap(page_id: str, payload: SnapWriteRequest, request: Request):
    ws = require_ws(request, write=True)
    _check_snap_id(page_id)
    img = payload.img or ""
    if not img.startswith("data:image/jpeg;base64,"):
        raise HTTPException(status_code=400, detail="expected a JPEG data URL")
    if len(img) > MAX_SNAP_CHARS:
        raise HTTPException(status_code=413, detail="snapshot too large")
    at = set_page_snap(ws, page_id, img, at=payload.at)
    return {"page_id": page_id, "at": at}


@router.delete("/page-snaps/{page_id}")
def remove_page_snap(page_id: str, request: Request):
    ws = require_ws(request, write=True)
    _check_snap_id(page_id)
    delete_page_snap(ws, page_id)
    return {"ok": True}
