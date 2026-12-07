"""Collaboration endpoints: the op batch write, a synced vault's plan, the
op-log catch-up read (also what a tab without a socket reads every 2 s),
the per-page websocket (presence + fan-out) and the 426 its path answers a
plain HTTP GET (a proxy that dropped the upgrade) — for the pages and for
the pseudo-pages ``folders`` / ``labels`` (the folder and label trees;
members only). See gamma/ops.py for the op vocabulary and gamma/collab.py
for the rooms; docs/dev/collab.md for the whole picture."""

import json
import secrets
import time

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from .. import collab, version
from ..auth import (ANONYMOUS_NAME, SESSION_COOKIE, actor_of, is_link_visitor, link_name, link_ratelimit,
                    note_share_miss, person_of, require_ws_writer, requested_ws, resolve_ws, session_lookup,
                    share_lookup, share_scope, share_via, workspace_access, writer_client)
from ..blocks_store import is_op_page
from ..db import connect_pages_db
from ..json_response import OrjsonResponse
from ..logbuf import log
from ..ops import OpError, OpsRequest, PlanRequest, client_ops, commit_ops, commit_plan, latest_seq, ops_since

router = APIRouter(prefix="/api", tags=["collab"])

# Link visitors (an anyone-with-the-link edit share) are rate limited per IP:
# typing flushes a batch every few hundred ms at most, so this stops floods
# without touching a real editor.
LINK_OPS_PER_MINUTE = 600


def _scope_page(request: Request, ws: str, page_id: str):
    """The request's ShareScope (None for a member), 403 unless it reaches ``page_id``."""
    scope = share_scope(request)
    if scope is not None:
        with connect_pages_db(ws) as conn:
            if not scope.allows_page(conn, page_id):
                raise HTTPException(status_code=403, detail="not accessible via this share link")
    return scope


@router.post("/pages/{page_id}/ops")
def post_ops(page_id: str, payload: OpsRequest, request: Request):
    """Apply a batch of block ops to a page: ``{client, batch?, ops,
    cursor?}`` → ``{seq, at, ops, ink_conflicts?, changes?}`` with the ops
    as applied (positions the server had to re-key carry their final value),
    each ink merge's report by block and, for a person's batch
    (``auth.person_of``), the suggestions it made, updated, dropped or
    closed (gamma/change_tracking.py; ``{rows, dropped, closed}``, as the
    fan-out carries them to the page's editors). ``cursor`` (``{block,
    anchor, head}``, the writer's caret in the text after the batch) is
    fanned out with the batch and stored as the writer's presence. A batch
    id already applied for this client gets the same answer again (without
    reports), nothing re-applied. A refused batch: ``{detail, missing?,
    conflict?, index?}`` (gamma/ops.py ``OpError``; ``locked``, a 403: the
    work-folder rule keeps that op's file or folder to its vault;
    ``untrackable``, a 403: in Reviewing, a change too large to keep as a
    suggestion), or 423 ``page_reading`` for a page the writer set to
    Reading (gamma/page_reading.py), the whole batch. ``client`` is the writer's
    as ``auth.writer_client`` takes it: the vault's and the mirror's names
    only from an integration token. A workspace editor or an edit share. Sync
    def, like every endpoint that touches a database: the batch may wait on
    the workspace's write lock, and the fan-out (``collab.publish``) is
    scheduled on the sockets' loop from the worker thread."""
    ws = require_ws_writer(request)
    link_ratelimit(request, "ops", LINK_OPS_PER_MINUTE, 60)
    scope = _scope_page(request, ws, page_id)
    ops = [op.model_dump(exclude_unset=True) for op in payload.ops]
    cursor = None
    if payload.cursor is not None:
        cursor = {"block": payload.cursor.block[:64], "anchor": payload.cursor.anchor,
                  "head": payload.cursor.head}
    client = writer_client(request, payload.client)
    try:
        result = commit_ops(ws, page_id, client_ops(ops, client), actor=actor_of(request), client=client,
                            share_scoped=scope is not None, cursor=cursor, batch_id=payload.batch[:64],
                            via=share_via(request), person=person_of(request, client))
    except OpError as e:
        body = {"detail": e.detail, **({"missing": e.missing} if e.missing else {}),
                **({"conflict": e.conflict, "index": e.index} if e.conflict else {})}
        return JSONResponse(status_code=e.status, content=body)
    out = {"seq": result["seq"], "at": result["at"], "ops": result["ops"]}
    if "ink_conflicts" in result:  # each ink merge's {clean, lost_ours, returned} by block (handwriting.md "Two writers")
        out["ink_conflicts"] = result["ink_conflicts"]
    if "changes" in result:  # the writer's suggestions the batch made, updated, dropped or closed (gamma/change_tracking.py)
        out["changes"] = result["changes"]
    return out


@router.post("/pages/{page_id}/plan")
def post_plan(page_id: str, payload: PlanRequest, request: Request):
    """A synced vault's plan for the page, from the desktop app of another
    computer (gamma/vault/http_remote.py): ``{client, batch, seq, ops}`` → ``{seq}``,
    every op in one transaction or none, refused whole (409, ``conflict``
    ``stale``) when the page's op log moved past ``seq``, the seq the plan
    was made at (gamma/ops.py ``commit_plan``); a batch id the log holds
    already is answered from it. A refused plan: ``{detail, conflict?,
    index?}``. A workspace editor: no share link writes a plan."""
    ws = require_ws_writer(request)
    if share_scope(request) is not None:
        raise HTTPException(status_code=403, detail="a share link cannot write a plan")
    ops = [op.model_dump(exclude_unset=True) for op in payload.ops]
    try:
        result = commit_plan(ws, page_id, ops, actor=actor_of(request),
                             client=writer_client(request, payload.client), batch_id=payload.batch[:64],
                             seq=payload.seq)
    except OpError as e:
        body = {"detail": e.detail, **({"conflict": e.conflict, "index": e.index} if e.conflict else {})}
        return JSONResponse(status_code=e.status, content=body)
    return result


@router.get("/pages/{page_id}/ops")
def get_ops(page_id: str, request: Request, since: int = 0):
    """The page's op log after ``since``: ``{seq, batches: [{seq, actor,
    client, at, ops, batch}], build}``; 410 when the log was pruned past ``since``
    or the batches after it are more than a catch-up carries
    (ops.CATCHUP_MAX_BATCHES / CATCHUP_MAX_BYTES) — reload the tree instead.
    A reconnecting client's catch-up, and every 2 s the whole live channel
    of a tab whose socket never connects (collabSession.js), which is why it
    carries ``build`` as the socket's hello does (the handwriting fence)."""
    ws = resolve_ws(request)
    _scope_page(request, ws, page_id)
    with connect_pages_db(ws) as conn:
        if not is_op_page(conn, page_id):
            raise HTTPException(status_code=404, detail="page not found")
        batches, pruned = ops_since(conn, page_id, since)
        seq = latest_seq(conn, page_id)
    if pruned:
        raise HTTPException(status_code=410, detail="op log pruned — reload the page")
    # up to a megabyte: encoded off the event loop
    return OrjsonResponse({"seq": seq, "batches": batches, "build": version.build_info()})


# A page socket that arrives as a plain GET: the proxy in front dropped its
# Upgrade (nginx without proxy_http_version 1.1 and the two headers, say).
# Said once an hour at most: such a tab tries again every minute.
PROXY_WARNING_EVERY_S = 3600
_proxy_warned_at: float | None = None


@router.get("/ws/page/{page_id}")
def socket_over_http(page_id: str, request: Request):
    """The page socket's path asked as plain HTTP: 426 with ``Upgrade:
    websocket``, never the SPA's index.html. A request carrying
    ``Sec-WebSocket-Key`` is a browser's socket whose upgrade the proxy
    dropped: it logs a warning naming the fix, at most once an hour (the
    tabs fall back to polling the op log, collabSession.js). Reads nothing
    and checks no access: the answer reveals nothing."""
    global _proxy_warned_at
    if request.headers.get("sec-websocket-key"):
        now = time.monotonic()
        if _proxy_warned_at is None or now - _proxy_warned_at >= PROXY_WARNING_EVERY_S:
            _proxy_warned_at = now
            log.warning("[collab] a page socket reached the server as plain HTTP: the proxy in front drops "
                        "WebSocket upgrades; pages fall back to polling and nobody sees anyone's cursor. "
                        "Pass Upgrade and Connection on /api/ws/ (README, reverse proxy)")
    raise HTTPException(status_code=426, detail="a websocket endpoint: the upgrade did not reach the server",
                        headers={"Upgrade": "websocket"})


def _socket_access(sock: WebSocket, page_id: str) -> tuple[str, collab.Peer] | None:
    """Who may join a page's room: ``(workspace, the peer to be)`` — not in
    a room yet, its client id and colour still to come — or None. The HTTP
    middleware never sees a websocket, so the session cookie, the workspace
    (``?ws=`` or the account's default) and the share token are resolved
    here; whether they admit the viewer is ``collab.peer_access`` — the rule
    ``revalidate`` applies again when access changes. A visitor without an
    account shows under the display name in ``?name=`` (else Anonymous).
    Reads users.db and pages.db: the handshake runs it in a worker thread."""
    sess = session_lookup(sock.cookies.get(SESSION_COOKIE))
    sock.state.user_id = sess[0] if sess else None
    sock.state.user = sess[1] if sess else None
    sock.state.is_guest = bool(sess and sess[2])
    sock.state.is_admin = bool(sess and sess[3])
    token = sock.query_params.get("share") or ""
    if token:
        share = share_lookup(token)
        if not share:
            try:
                note_share_miss(sock)
            except HTTPException:
                pass  # the socket is closed either way
            return None
        ws = share["workspace_id"]
    elif sock.state.user_id:
        ws, _role = workspace_access(sock.state.user_id, requested_ws(sock), sess[4])
    else:
        return None
    account, is_guest = sock.state.user_id or "", sock.state.is_guest
    can_edit = collab.peer_access(ws, page_id, account, is_guest, token)
    if can_edit is None:
        return None
    if is_link_visitor(sock):
        user, name = "", link_name(sock.query_params.get("name", ""))
    else:
        user = sock.state.user or ""
        name = user or ANONYMOUS_NAME
    return ws, collab.Peer(ws=sock, client="", user=user, name=name, can_edit=can_edit,
                           account=account, is_guest=is_guest, token=token,
                           session=sock.cookies.get(SESSION_COOKIE, "") if sess else "")


@router.websocket("/ws/page/{page_id}")
async def page_socket(sock: WebSocket, page_id: str):
    """The page's live channel. Server → client: ``hello {client, seq,
    peers}`` on join, ``join {peer}`` / ``leave {client}``, ``cursor
    {client, block, anchor, head}``, ``ops {seq, actor, client, at, ops}``
    for every applied batch, ``reload`` for changes ops can't express (a
    restore included), ``trashed`` when the page went to Recently deleted,
    ``ink-live {client, …}`` a peer's handwriting stroke in progress.
    Client → server: ``cursor {block, anchor, head}`` and ``ink-live``
    (relayed to the others when the sender may edit, never stored:
    ``collab.ink_live``) — writes are ``POST /pages/{id}/ops``. Refused
    before accept, the handshake is answered HTTP 403 (uvicorn turns the
    close into it; a browser sees 1006); closed with 4403 when access is
    revoked while open (``collab.revalidate``), 4409 when the same tab
    joined again.
    The database reads (the access check, the log position) run in worker
    threads; the room itself lives on the loop. A client gone at any point
    of the handshake (navigated away as the socket opened) is an ordinary
    close, never an error."""
    access = await run_in_threadpool(_socket_access, sock, page_id)
    if not access:
        await collab.close_quietly(sock, collab.CLOSE_REVOKED)
        return
    ws, peer = access
    room = None
    try:
        await sock.accept()
        client = peer.client = (sock.query_params.get("client") or secrets.token_urlsafe(6))[:32]
        room = collab.join(ws, page_id, peer)
        if not await collab.live_sessions([(room, peer)]):
            return
        # The log position is read only now that the peer is in the room: a
        # batch committed before this read is counted in the hello (the client
        # catches up on it), one after it reaches the peer as it is fanned out —
        # possibly just before the hello, which the client's ordered inbox takes
        # as it takes any batch.
        def log_position() -> int:
            with connect_pages_db(ws) as conn:
                return latest_seq(conn, page_id)
        seq = await run_in_threadpool(log_position)
        # `build`: what the client's handwriting fence compares with the
        # build it loaded under (docs/dev/handwriting.md "Client", the build fence).
        await sock.send_text(json.dumps({"t": "hello", "client": client, "seq": seq,
                                         "peers": room.presence(), "build": version.build_info()}))
        await room.broadcast(json.dumps({"t": "join", "peer": peer.public()}), exclude=client)
        # Access once more now that the peer is in the room (after the hello,
        # which stays the first message a socket gets): a revoke that landed
        # between the handshake's check and the join found no peer to close
        # (revalidate walks the rooms); this finds it.
        can_edit = await run_in_threadpool(collab.peer_access, ws, page_id, peer.account, peer.is_guest, peer.token)
        if can_edit is None:
            if collab.leave(room, peer):
                collab.publish(ws, page_id, {"t": "leave", "client": client})
            await collab.close_quietly(sock, collab.CLOSE_REVOKED)
            return
        if can_edit != peer.can_edit:
            peer.can_edit = can_edit
            collab.publish(ws, page_id, {"t": "join", "peer": peer.public()}, exclude=client)
        while True:
            msg = await sock.receive_json()
            if not await collab.live_sessions([(room, peer)]):
                break
            if not isinstance(msg, dict):
                continue
            if msg.get("t") == "cursor":
                peer.block = str(msg.get("block") or "")[:64]
                peer.anchor = int(msg.get("anchor", -1)) if msg.get("anchor") is not None else -1
                peer.head = int(msg.get("head", -1)) if msg.get("head") is not None else -1
                await room.broadcast(json.dumps({
                    "t": "cursor", "client": client, "block": peer.block,
                    "anchor": peer.anchor, "head": peer.head}), exclude=client)
            elif msg.get("t") == "ink-live":
                # a stroke in progress, relayed to the others and kept nowhere
                text = collab.ink_live(msg, peer)
                if text is not None:
                    await room.broadcast(text, exclude=client)
    except (WebSocketDisconnect, RuntimeError, ValueError, TypeError):
        pass
    finally:
        # Announce through publish (its own task on the loop), never by
        # awaiting here: a handler being torn down may be inside a cancelled
        # scope, and a cancelled send would leave the others with a ghost peer.
        # Nothing to announce when a newer socket of this tab took its place,
        # access was revoked (revalidate announced it) or a failed send
        # dropped it (the room announced it).
        if room is not None and collab.leave(room, peer):
            collab.publish(ws, page_id, {"t": "leave", "client": peer.client})
