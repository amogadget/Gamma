"""Live rooms: who is on a page right now, and the fan-out of applied
operations to them.

One room per ``(workspace, page_id)``, in memory: a page, or one of the
pseudo-pages ``folders`` / ``labels`` (the folder and label trees, for a
client that follows them live; the web app's home view re-reads them
instead). Gamma runs as one uvicorn process everywhere (Docker,
the desktop sidecar), so nothing needs to be shared across workers. A room
holds the websocket peers
(``routers/collab.py`` accepts them) with their identity and last
cursor; ``publish`` sends a message to every peer and is safe to call from
the event loop AND from threadpool code (the sync AI chat endpoint runs the
agent's tools there): sends are always scheduled on the loop the sockets
live on. ``publish_account`` sends to one account's sockets in every room
(the Inbox's content-free nudge), ``publish_page`` to the tabs that may
draw a page (its suggestions moved on) and ``publish_file`` to those that
may show a stored file (its recognized text changed).

Presence is never persisted. Document changes never travel over the socket
towards the server — writes are ``POST /api/pages/{id}/ops`` (gamma/ops.py),
the socket only carries the applied batches back out.

Access is decided by ``peer_access`` — at the handshake (once more right
after the join, so a revoke landing in between is not missed), and again
for every peer of a workspace by ``revalidate`` whenever who may see what
changes there (a share stopped or narrowed, a member removed or re-roled, a
page refiled out of a shared folder — ``revalidate_shares`` —, an account
deleted — ``revalidate_account``): a peer that lost access is dropped and
its socket closed with 4403.
"""

import asyncio
import json
from dataclasses import dataclass, field

from .logbuf import log

CLOSE_REVOKED = 4403   # the peer lost access to the page
CLOSE_REPLACED = 4409  # the same tab (client id) joined again on a newer socket

_rooms: dict[tuple[str, str], "Room"] = {}
_loop: asyncio.AbstractEventLoop | None = None  # the loop the sockets live on


@dataclass
class Peer:
    ws: object
    client: str
    user: str          # session username (what the others see), "" for an anonymous share viewer
    name: str
    can_edit: bool
    block: str = ""    # block the peer is on (focused row or open editor)
    anchor: int = -1   # selection inside the open editor, -1 = no editor open
    head: int = -1
    # What admitted it, re-checked by revalidate (never sent to the others):
    account: str = ""  # the session account's id, guests included ("" without a session)
    is_guest: bool = False
    token: str = ""    # the share token it came through, "" for a member
    session: str = field(default="", repr=False)  # bound browser session, never sent to peers

    def public(self) -> dict:
        return {"client": self.client, "user": self.user, "name": self.name, "can_edit": self.can_edit,
                "block": self.block, "anchor": self.anchor, "head": self.head}

    @property
    def reviews(self) -> bool:
        """Whether the tab may see a page's suggestions (gamma/agent_changes.py):
        a member's who edits, never through a share link."""
        return not self.token and self.can_edit and bool(self.account)


@dataclass
class Room:
    key: tuple[str, str]
    peers: dict[str, Peer] = field(default_factory=dict)

    def presence(self) -> list[dict]:
        return [p.public() for p in self.peers.values()]

    async def broadcast(self, text: str, exclude: str = "", reviewed: str = "") -> None:
        """Send ``text`` to every peer but ``exclude``'s, and ``reviewed``,
        when given, instead to the peers that see suggestions
        (``Peer.reviews``)."""
        targets = await live_sessions([(self, p) for p in list(self.peers.values()) if p.client != exclude])
        if not targets:
            return
        results = await asyncio.gather(*(p.ws.send_text(reviewed if reviewed and p.reviews else text)
                                         for _, p in targets), return_exceptions=True)
        for (_, peer), res in zip(targets, results):
            # A dead socket leaves now, not when its handler notices, to keep
            # it out of the next send. Its handler's teardown then finds
            # nothing to remove, so the others hear it went from here.
            if isinstance(res, BaseException) and leave(self, peer):
                publish(self.key[0], self.key[1], {"t": "leave", "client": peer.client})


def join(ws: str, page_id: str, peer: Peer) -> Room:
    """Add ``peer`` to the page's room. The same tab joining again (its
    client id — a reconnect before the server noticed the old socket drop)
    replaces its earlier peer, whose socket is closed; that socket's own
    teardown then finds nothing of its to remove (``leave``)."""
    global _loop
    _loop = asyncio.get_running_loop()
    room = _rooms.setdefault((ws, page_id), Room((ws, page_id)))
    old = room.peers.get(peer.client)
    room.peers[peer.client] = peer
    if old is not None and old.ws is not peer.ws:
        _schedule(close_quietly(old.ws, CLOSE_REPLACED))
    return room


def leave(room: Room, peer: Peer) -> bool:
    """Take ``peer`` out of its room — only that very peer (a newer socket of
    the same tab may hold its client id by now), and the room out of the
    registry only while it is still the registered one. True when the peer
    was removed, i.e. when the others should hear it left."""
    if room.peers.get(peer.client) is not peer:
        return False
    del room.peers[peer.client]
    if not room.peers and _rooms.get(room.key) is room:
        del _rooms[room.key]
    return True


async def close_quietly(sock, code: int) -> None:
    """Close a socket that may be gone already (the client navigated away)."""
    try:
        await sock.close(code=code)
    except Exception:  # noqa: BLE001 — already closed / torn down
        pass


def room_for(ws: str, page_id: str) -> Room | None:
    return _rooms.get((ws, page_id))


def open_pages() -> list[tuple[str, str]]:
    """``(workspace, page id)`` of every page someone has open in a room now:
    the pages a synced vault looks at often (gamma/folder_links.py
    ``hot_tick``). The pseudo-pages' rooms are left out."""
    from .blocks_store import TREES  # local: they import db / seed, which must not import rooms

    return [key for key, room in list(_rooms.items()) if room.peers and key[1] not in TREES]


def editing(ws: str, page_id: str) -> set[str]:
    """The blocks of the page someone in its room is on (a focused row or an
    open editor): what a writer that is no person leaves alone for now."""
    room = _rooms.get((ws, page_id))
    return {peer.block for peer in list(room.peers.values()) if peer.block} if room else set()


def _schedule(coro) -> None:
    """Run a coroutine on the sockets' loop from anywhere."""
    if _loop is None or _loop.is_closed():
        coro.close()
        return
    try:
        running = asyncio.get_running_loop()
    except RuntimeError:
        running = None
    if running is _loop:
        _loop.create_task(coro)
    else:
        asyncio.run_coroutine_threadsafe(coro, _loop)


def publish(ws: str, page_id: str, message: dict, exclude: str = "", *, reviewed: dict | None = None) -> None:
    """Send ``message`` to everyone in the page's room (no room → no-op);
    ``reviewed``, when given, instead to the peers that see suggestions
    (``Peer.reviews``)."""
    room = _rooms.get((ws, page_id))
    if not room or not room.peers:
        return
    try:
        _schedule(room.broadcast(json.dumps(message), exclude, json.dumps(reviewed) if reviewed is not None else ""))
    except Exception as e:  # never let a fan-out failure break the write
        log.warning(f"[collab] publish failed: {e}")


def publish_account(user_id: str, message: dict) -> None:
    """Send ``message`` to every open page socket of the account
    ``user_id``, in any room of any workspace (a member's, or one it came
    to through a share link): the Inbox's content-free ``{t: "inbox"}``.
    The peers are read now; one coroutine on the sockets' loop sends, and
    a peer whose send fails leaves its room, as in ``Room.broadcast``.
    Safe from anywhere; a no-op when the account has no socket open."""
    if not user_id:
        return
    targets = [(room, peer) for room in list(_rooms.values()) for peer in list(room.peers.values())
               if peer.account == user_id]
    if not targets:
        return
    try:
        _schedule(_send_each(targets, json.dumps(message)))
    except Exception as e:  # never let a nudge break the write
        log.warning(f"[collab] account nudge failed: {e}")


def publish_page(ws: str, page_ids, message: dict, *, accounts=()) -> None:
    """Send ``message`` about pages of workspace ``ws`` to the tabs that may
    draw them: everyone in the rooms of ``page_ids``, share visitors
    included, and the members' peers in the workspace's other rooms (a
    member's tab draws a page in a split pane or a dock, with one socket,
    its focused page's); and every socket of ``accounts`` in any room, as
    ``publish_account`` reaches it; each peer once. A share visitor of
    another page hears nothing: a socket learns nothing of a page its share
    does not reach. Content-free (the journal's ``{t: "ai_changes", ws,
    page_id}``, gamma/agent_changes.py): a tab reads what changed over HTTP
    by the page's own rule. Sent as ``publish_account`` sends; safe from
    anywhere, a no-op without targets."""
    pages, wanted = set(page_ids), {a for a in accounts if a}
    targets = [(room, peer) for key, room in list(_rooms.items()) for peer in list(room.peers.values())
               if (key[0] == ws and (key[1] in pages or not peer.token)) or peer.account in wanted]
    if not targets:
        return
    try:
        _schedule(_send_each(targets, json.dumps(message)))
    except Exception as e:  # never let a nudge break the work that sent it
        log.warning(f"[collab] page nudge failed: {e}")


def publish_file(ws: str, page_ids, message: dict) -> None:
    """Send ``message`` about a stored file of workspace ``ws`` to the tabs
    that may show it (``publish_page``'s): the rooms of ``page_ids``, the
    pages showing the file (blocks_store ``pages_showing``), and the
    members' tabs of the workspace. Content-free (the recognized text's
    ``{t: "ocr", doc_id, stamp}``): a tab reads what changed over HTTP by
    the file's own rule."""
    publish_page(ws, page_ids, message)


async def _send_each(targets: list, text: str) -> None:
    targets = await live_sessions(targets)
    results = await asyncio.gather(*(peer.ws.send_text(text) for _room, peer in targets), return_exceptions=True)
    for (room, peer), res in zip(targets, results):
        if isinstance(res, BaseException) and leave(room, peer):
            publish(room.key[0], room.key[1], {"t": "leave", "client": peer.client})


def _live_session_accounts(tokens: set[str]) -> dict[str, str]:
    """Resolve each distinct browser session once, off the event loop."""
    from .auth import session_lookup

    return {token: found[0] if (found := session_lookup(token)) else "" for token in tokens}


async def live_sessions(targets: list) -> list:
    """Keep live ``(room, peer)`` pairs; close revoked session sockets.

    Check before sending data and accepting presence, so logout, expiry,
    password changes and revocation from another process all take effect
    on already-open sockets. Anonymous share visitors carry no session
    and retain their independent share access.
    """
    tokens = {peer.session for _, peer in targets if peer.session}
    accounts = await asyncio.to_thread(_live_session_accounts, tokens) if tokens else {}
    live = []
    for room, peer in targets:
        if room.peers.get(peer.client) is not peer:
            continue
        if peer.session and accounts.get(peer.session) != peer.account:
            if leave(room, peer):
                publish(room.key[0], room.key[1], {"t": "leave", "client": peer.client})
            await close_quietly(peer.ws, CLOSE_REVOKED)
        else:
            live.append((room, peer))
    return live


INK_LIVE_MAX_BYTES = 16 * 1024  # one relayed ink-live message, serialised
INK_LIVE_MAX_SAMPLES = 64       # samples in one chunk


def ink_live(msg: dict, peer: Peer) -> str | None:
    """A peer's handwriting stroke in progress (docs/dev/collab.md
    "ink-live") as the text to relay to the room's others, or None to drop
    it: only an editor's, with a string ``id``, at most
    ``INK_LIVE_MAX_SAMPLES`` samples and ``INK_LIVE_MAX_BYTES`` serialised,
    ``client`` set to the sender's own. The rest is relayed as it came: it
    is presence, never stored, logged or replayed to a later joiner, and
    the receiving clients judge its contents."""
    if not peer.can_edit or not isinstance(msg.get("id"), str):
        return None
    samples = msg.get("samples")
    if samples is not None and (not isinstance(samples, list) or len(samples) > INK_LIVE_MAX_SAMPLES):
        return None
    try:
        text = json.dumps({**msg, "t": "ink-live", "client": peer.client}, separators=(",", ":"), allow_nan=False)
    except (TypeError, ValueError):
        return None
    return text if len(text.encode()) <= INK_LIVE_MAX_BYTES else None


def publish_ops(ws: str, result: dict) -> None:
    """Fan out an applied batch (the dict ``ops.apply_ops`` returns). A
    ``cursor`` on the result (the writer's caret after the batch) rides
    along and becomes the writer's stored presence, so a later joiner's
    ``hello`` shows it too. The suggestions the batch made, changed or
    settled (``changes``, gamma/change_tracking.py) ride along to the peers
    that see suggestions (``Peer.reviews``) alone."""
    msg = {
        "t": "ops", "seq": result["seq"], "at": result["at"],
        "actor": result["actor"], "client": result["client"], "ops": result["ops"],
    }
    cursor = result.get("cursor")
    if cursor is not None:
        msg["cursor"] = cursor
        room = _rooms.get((ws, result["page_id"]))
        peer = room.peers.get(result["client"]) if room else None
        if peer is not None:
            peer.block = str(cursor.get("block") or "")[:64]
            peer.anchor = int(cursor.get("anchor", -1))
            peer.head = int(cursor.get("head", -1))
    changes = result.get("changes")
    publish(ws, result["page_id"], msg, reviewed={**msg, "changes": changes} if changes else None)


def publish_reload(ws: str, page_id: str, seq: int | None = None) -> None:
    """Tell the room the page changed in a way ops can't express (a whole
    subtree replace, an import): clients refetch the tree."""
    publish(ws, page_id, {"t": "reload", "seq": seq})


def publish_all(ws: str, message: dict) -> None:
    """Every room of one workspace (library-wide rewrites)."""
    for key in list(_rooms):
        if key[0] == ws:
            publish(ws, key[1], message)


# --- access ---------------------------------------------------------------------

def peer_access(ws: str, page_id: str, account: str, is_guest: bool, token: str) -> bool | None:
    """May this viewer be in the page's room, and edit there? True (edit),
    False (presence only) or None (no access) — the same rules as HTTP: a
    share token admits its audience (``auth.share_access``) to the pages in
    its scope; without one, a member joins with their workspace role (a
    viewer only watches). ``account`` is the session account's id ("" without
    one; a guest counts as not signed in for shares). The rooms of the
    folder and label trees are the members': no share link reaches them."""
    from . import workspaces  # local: they import db / seed, which must not import rooms
    from .auth import ShareScope, share_access, share_lookup
    from .blocks_store import TREES, is_op_page
    from .db import connect_pages_db

    scope = None
    if token:
        share = share_lookup(token)
        if not share or share["workspace_id"] != ws:
            return None
        if account and not workspaces.account_exists(account):
            account, is_guest = "", False  # deleted since it joined: a stranger to the share now
        level, _reason = share_access(share, account or None, is_guest)
        if not level:
            return None
        can_edit, scope = level == "edit", ShareScope.of(share)
    elif account:
        role = workspaces.role_of(ws, account)
        if not role:
            return None
        can_edit = role != "viewer"
    else:
        return None
    if scope is not None and page_id in TREES:
        return None
    with connect_pages_db(ws) as conn:
        if not is_op_page(conn, page_id):
            return None
        if scope is not None and not scope.allows_page(conn, page_id):
            return None
    return can_edit


def revalidate(ws: str) -> None:
    """Who may see what in the workspace changed (a share stopped or
    narrowed, a member removed or re-roled, the workspace made private):
    run ``peer_access`` again for every peer in its rooms. A peer that lost
    access leaves the room at once and its socket is closed (4403); one
    whose edit right changed is announced again (a fresh ``join``). Runs on
    the sockets' loop, so it is safe from anywhere; a no-op without rooms.
    The access checks read the databases, so they run in a worker thread."""
    if any(key[0] == ws for key in list(_rooms)):
        _schedule(_revalidate(ws))


def revalidate_shares(ws: str) -> None:
    """What a folder holds changed (a page refiled, a folder moved or
    deleted), and a folder share reaches the pages filed in its folder:
    ``revalidate`` the workspace when a peer of its rooms came through a
    share link — the only peers filing decides for (checked in memory, so a
    refiling batch pays nothing otherwise)."""
    if any(peer.token for key, room in list(_rooms.items()) if key[0] == ws
           for peer in list(room.peers.values())):
        _schedule(_revalidate(ws))


def revalidate_account(user_id: str, workspaces=()) -> None:
    """An account (its id) was deleted: ``revalidate`` every workspace with
    a room the account is in (as a member or through a share link) and
    ``workspaces``, the ones that went with it."""
    wanted = set(workspaces)
    for key, room in list(_rooms.items()):
        if any(peer.account == user_id for peer in list(room.peers.values())):
            wanted.add(key[0])
    for ws in wanted:
        revalidate(ws)


def _access_of(ws: str, targets: list) -> list:
    """``peer_access`` for each ``(page_id, peer)``; None (no access) for a
    check that fails — a workspace deleted meanwhile."""
    out = []
    for page_id, peer in targets:
        try:
            out.append(peer_access(ws, page_id, peer.account, peer.is_guest, peer.token))
        except Exception as e:  # noqa: BLE001
            log.warning(f"[collab] access check for {peer.client} failed: {e}")
            out.append(None)
    return out


async def _revalidate(ws: str) -> None:
    targets = [(key, room, peer) for key, room in list(_rooms.items()) if key[0] == ws
               for peer in list(room.peers.values())]
    if not targets:
        return
    decisions = await asyncio.to_thread(_access_of, ws, [(key[1], peer) for key, _room, peer in targets])
    for (key, room, peer), can_edit in zip(targets, decisions):
        if room.peers.get(peer.client) is not peer:
            continue  # left, or replaced by a newer socket of its tab, while the checks ran
        if can_edit is None:
            if leave(room, peer):
                publish(ws, key[1], {"t": "leave", "client": peer.client})
            await close_quietly(peer.ws, CLOSE_REVOKED)
        elif can_edit != peer.can_edit:
            peer.can_edit = can_edit
            publish(ws, key[1], {"t": "join", "peer": peer.public()}, exclude=peer.client)
