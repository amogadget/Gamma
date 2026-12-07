"""Reading: a page one account set to read only, for itself (docs/dev/ai.md
"Reading a page"). A row of the workspace's ``page_reading`` table
(db.PAGES_SCHEMA) per account and page; collaborators are unaffected.
SDK-free, like ``agent_changes``.

On a page the account set to Reading nothing it does changes the page:
its own UI is locked in the client, and the server refuses its agents
(Gamma AI in the chat, an MCP connection, a computer agent) when a call
would change the page (``refusal``, read on every call so a lock set
mid-reply stops the reply's next write), its own session's op batches
(``PageReading``, from gamma/ops.py), its decisions on the page's
suggestions and any undo or redo that would write the page, a move's
from another page included (``record_lock``), the deletion of a page
with it inside, the Gamma Connector's appends and the imports it starts
into the page. Commenting on the page or a note, filing it and the
machines' writes (the vault, a mirror, the background jobs) go on. Each switch tells the account's open tabs
(``{t: "reading", ws, page_id, on}``). Private to the account, as its
prefs are: a backup carries none (ws_backup.PRIVATE_TABLES), and the rows
go with its membership (db.delete_workspace_prefs) and with the page
deleted for good.
"""

from fastapi import HTTPException

from . import collab
from .blocks_store import page_descendants, page_root_id
from .db import connect_pages_db, page_now

# What an agent's refused call reads, starting ``error:`` so its chip is an
# error and MCP answers isError (ai_tools.registry ``settled_action`` marks
# the chip ``reading`` by the prefix).
READING_PREFIX = "error: the user set this page to Reading"
_REFUSAL = (READING_PREFIX + " (“{title}”) in Gamma, so nothing on it can be changed: not its notes, its PDF, its "
            "drawings, text boxes, pictures, pages of paper or its title. Do not change it another way. Commenting on "
            "the page or on a note still works. Say what you would have changed, and that they can switch the page "
            "back to Editing or Reviewing in its header.")
# The header a refusal carries, which the web app's fetch wrapper learns the
# page's lock from (frontend shared/lib/utils.js).
HEADER = "X-Gamma-Page-Reading"
DETAIL = "You set this page to Reading."


class PageReading(HTTPException):
    """A person's write to a page they set to Reading: 423 by default (an op
    batch, the Connector's append, an import), 403 for a decision on a
    suggestion, an undo or a redo.
    The app's handler answers ``{detail, error: "page_reading", page_id}``
    with the ``HEADER`` (gamma/app.py), as it does for
    ``workspaces.WorkspaceDeleting``."""

    def __init__(self, page_id: str, status: int = 423):
        super().__init__(status_code=status, detail=DETAIL, headers={HEADER: page_id})
        self.page_id = page_id


def reading(conn, account: str, page_id: str) -> bool:
    """Whether ``account`` (users.id) set the page to Reading, on the
    workspace's pages.db ``conn``."""
    return bool(account and page_id) and conn.execute(
        "SELECT 1 FROM page_reading WHERE user_id = ? AND page_id = ?", (account, page_id)).fetchone() is not None


def refusal(conn, account: str, page_id: str, title: str = "") -> str:
    """What an agent of ``account`` reads for a call that would change a
    page the account set to Reading, "" when it may: the page named by
    ``title``, else by its stored title."""
    if not reading(conn, account, page_id):
        return ""
    if not title:
        row = conn.execute("SELECT content FROM unified_blocks WHERE id = ?", (page_id,)).fetchone()
        title = (row[0] if row else "") or "Untitled"
    return _REFUSAL.format(title=title)


def _page_of(conn, block_id) -> str | None:
    return page_root_id(conn, block_id) if isinstance(block_id, str) and block_id else None


def _written(conn, kind: str, block_id: str, revert: dict) -> list:
    """The pages taking back or putting back a recorded change of ``kind``
    (gamma/ai_revert.py) writes: the page its block is on now, else the
    one its record puts it back on (a new block's parent, a deletion's
    first block's), and for a move both the page it left and the one it
    went to, a revert putting it back on the one and a redo on the other;
    for a page tool's record the pages it made, deleted or restored, with
    the pages inside them, and the ones it renamed (its filing aside,
    which Reading leaves free)."""
    pages = [_page_of(conn, block_id)]
    if kind == "move":
        pages += [_page_of(conn, revert.get("parent")), _page_of(conn, revert.get("to_parent"))]
    elif kind in ("create", "delete"):
        rows = revert.get("blocks")
        first = rows[0] if isinstance(rows, list) and rows and isinstance(rows[0], list) else []
        pages += [_page_of(conn, revert.get("parent")), _page_of(conn, first[1] if len(first) > 1 else None)]
    elif kind in ("made", "trash"):
        named = [revert.get("made")] + [page for key in ("trash", "restore") if isinstance(revert.get(key), list)
                                        for page in revert[key]]
        for page in named:
            if isinstance(page, str):
                pages += [page, *page_descendants(conn, page)]
    elif kind == "pages" and isinstance(revert.get("pages"), list):
        pages += [item[0] for item in revert["pages"] if isinstance(item, list) and len(item) > 1
                  and item[1] == "title"]
    return pages


def record_lock(conn, account: str, kind: str, block_id: str, revert: dict, *, page_id: str = "") -> str:
    """The first page ``account`` set to Reading among those a revert or a
    redo of a recorded change writes (``_written``), ``page_id`` first (the
    page a journaled change is drawn on, which decides none there); ""
    when there is none: what refuses an undo, a redo or a reply's revert
    (``PageReading``, 403) and an agent's ``undo_change`` (``refusal``)."""
    if not account:
        return ""
    written = _written(conn, kind, block_id, revert if isinstance(revert, dict) else {})
    for page in dict.fromkeys(p for p in [page_id, *written] if isinstance(p, str) and p):
        if reading(conn, account, page):
            return page
    return ""


def pages(ws: str, account: str) -> list[str]:
    """The pages of ``ws`` the account set to Reading, oldest first."""
    if not account:
        return []
    with connect_pages_db(ws) as conn:
        return [r[0] for r in conn.execute("SELECT page_id FROM page_reading WHERE user_id = ? ORDER BY at",
                                           (account,))]


def set_reading(ws: str, account: str, page_id: str, on: bool) -> None:
    """Set the page to Reading for the account, or lift it (``on`` false),
    and tell the account's open tabs."""
    with connect_pages_db(ws) as conn:
        if on:
            conn.execute("INSERT OR IGNORE INTO page_reading (user_id, page_id, at) VALUES (?, ?, ?)",
                         (account, page_id, page_now()))
        else:
            conn.execute("DELETE FROM page_reading WHERE user_id = ? AND page_id = ?", (account, page_id))
        conn.commit()
    collab.publish_account(account, {"t": "reading", "ws": ws, "page_id": page_id, "on": on})
