"""Taking back one change an agent (the AI chat's, an MCP connection's)
or a person in Reviewing made to the notes, or a folder or label an agent
deleted, and putting it back again.

Each note tool's action records what its change needs to be undone and
redone (``revert`` on the action, gamma/ai_tools/): an edit the block's
text just before and just after the write, a new block the text it was
made with and where it went, a move the parent and key it left and the
ones it went to, a deletion every block of the subtree it took. A folder's
or label's deletion (``tree`` on its revert) records the blocks it took and
each library page's ids of them, and a folder's the chats the deletion
moved into the library chat's history. Its revert puts the blocks back
under the same ids, refiles those pages and moves those chats back, and
its redo deletes it again (``ops.delete_tree``). The chat keeps the action
with the reply, and its row under the reply sends it back here
(``POST /api/ai/revert``) when the user reverts the change, or redoes one
they reverted.

A person's change journaled in Reviewing (gamma/change_tracking.py)
records the same shapes, and a change of an existing block's properties
(``props``: strokes drawn or erased, a frame moved or resized, a colour)
the values of the keys it changed before and after; its revert merges
the old values back into what the block holds now (``_plan_props``).

A delete_page call records the pages it moved to Recently deleted
(``trash``), a restore_page call the pages it brought back (``restore``).
The revert of either puts each page where the call found it — a deleted
one restored, a restored one deleted again — and its redo does the call
again (``_plan_trash``).

A rename_page, move_page or label_page call records each page's title,
folders or labels before and after it (``pages``). Its revert puts back
what the call changed, every page in one step: a title only while it
reads as the call left it, folders and labels by what the call put on
and took off, so a filing made since stays. Its redo makes the call's
change again the same way. A page changed since, deleted or in Recently
deleted — or one it would leave in no folder, the folders to go back to
deleted since — is left as it is and counted (``kept``); nothing there
is forced. When every page is such a page, nothing is written and the
revert stops (409 ``kept``), so the change is not marked reverted.

Neither direction assumes the note still says what it last said. An edit
goes as a patch: the change ``after → before`` (redo: ``before → after``)
is merged into the text stored now (gamma/textmerge.py, the merge the
agent's own writes use), so whatever anyone typed since stays. Only where
someone changed the text that patch rewrites does the merge fall short.
The write then stops and answers with the result of forcing it (the
target text with the later changes that don't overlap), shown as a word
diff, until the user forces it. A new block that was typed in or given
notes since, and a block moved on from where the last write put it, stop
the same way. Each write is the user's (client ``"revert"``), fanned out
like any other.
"""

import json

from . import textmerge
from . import ink as inkmod
from .ai_tools.base import text_diff
from .ai_tools.notes import cross_page_refusal
from .ai_tools.organizing import BATCH_MAX
from .blocks_store import (FOLDERS, LABELS, TRASH, TREES, existing_in, fetch_subtree, filing, free_position,
                           load_props, named, page_root_id, sub_pages, tree_children, write_lock)
from .db import connect_pages_db
from .ops import (INK_KEYS, PLACED_KEYS, OpError, after_commit, after_commits, apply_batches, apply_ops, delete_tree,
                  merged_ink, move_across_pages, placed_again, restore_page, trash_page)

CLIENT = "revert"  # the op log's writer for a revert or redo: not the agent's "ai", not any tab
MALFORMED = "This change can't be reverted."
DELETED = "The note was deleted since."


class RevertError(Exception):
    """A revert or redo that did not happen: ``status`` 404 (the note is
    gone), 409 (``conflict``: it changed since — ``preview`` is what forcing
    would do — or it can't go back there at all), 400 for a malformed
    change."""

    def __init__(self, status: int, detail: str, conflict: str = "", preview: dict | None = None):
        super().__init__(detail)
        self.status, self.detail, self.conflict, self.preview = status, detail, conflict, preview

    def body(self) -> dict:
        """The answer a route gives with ``status``: ``{detail, conflict?,
        preview?}`` (the chat's revert, the Changes list's undo)."""
        return {"detail": self.detail, **({"conflict": self.conflict} if self.conflict else {}),
                **({"preview": self.preview} if self.preview else {})}


def _row(conn, block_id: str):
    return conn.execute(
        "SELECT parent_id, position, content FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()


def _plan_edit(conn, block_id: str, revert: dict, force: bool, redo: bool):
    row = _row(conn, block_id)
    if not row:
        raise RevertError(404, DELETED)
    before, after = revert.get("before"), revert.get("after")
    if not isinstance(before, str) or not isinstance(after, str):
        raise RevertError(400, MALFORMED)
    src, dst = (before, after) if redo else (after, before)
    page_id, current = page_root_id(conn, block_id), row[2] or ""
    # Done already (a second click, another tab, or by hand): merging it
    # again would apply it twice.
    if current == dst or textmerge.contains(src, dst, current):
        return page_id, None
    # Word-level hunks: a later rewrite of the agent's sentence clashes with
    # it as a whole instead of interleaving characters with it.
    text, clean = textmerge.merge(src, dst, current, semantic=True)
    if not clean:
        # Someone changed the text this patch rewrites: forcing it keeps
        # their changes that don't overlap it and loses the ones that do.
        forced, _ = textmerge.merge(src, current, dst, semantic=True)
        if not force:
            raise RevertError(409, "The note was changed since.", "changed",
                              {"diff": text_diff(current, forced)})
        text = forced
    return page_id, None if text == current else [{"op": "set", "id": block_id, "content": text}]


def _threads_on(conn, block_id: str) -> int:
    """The comment threads open or resolved on the block (not deleted):
    someone's writing about it, which a revert of the block would hide."""
    return conn.execute("SELECT COUNT(*) FROM comments WHERE block_id = ? AND id = thread_id AND deleted_at IS NULL "
                        "AND orphaned_at IS NULL", (block_id,)).fetchone()[0]


def _plan_create(conn, block_id: str, revert: dict, force: bool, redo: bool):
    """A new block deleted again; a redo makes it again where it went, with
    the properties it was made with (``props``: a drawing's, a text box's,
    a picture's or a page of paper's, gamma/ai_draw.py, and a person's new
    block's; a note made by create_block records none). The deletion stops
    (``filled``, forceable) once someone else's work is in it: its text
    changed, notes under it, comment threads on it. A drawing someone drew into since (its stroke
    file is another) loses only the strokes it was made with, merged out
    of it as the op path merges a drawing (``ops.merged_ink``): what
    others drew stays, and so does the block while anything of theirs is
    in it; forced, it goes whole. A redo of a drawing that stayed so
    merges those strokes back in (``_drawn_again``). A move or a restyle
    loses nothing and does not stop it. A paste of several blocks
    (``blocks``) is ``_plan_pasted``'s."""
    if revert.get("blocks") is not None:
        return _plan_pasted(conn, block_id, revert["blocks"], force, redo)
    row = _row(conn, block_id)
    props = revert.get("props", {})
    if not isinstance(props, dict):
        raise RevertError(400, MALFORMED)
    if redo:
        if row:
            return page_root_id(conn, block_id), _drawn_again(conn, block_id, props)  # back already, but its strokes
        # The block the revert deleted, made again under the same id where
        # the agent put it (re-keyed if a sibling took the key since).
        parent, position, content = revert.get("parent"), revert.get("position"), revert.get("after")
        if not isinstance(parent, str) or not isinstance(content, str):
            raise RevertError(400, MALFORMED)
        page_id = page_root_id(conn, parent)
        if not page_id:
            raise RevertError(409, "The note it was added under was deleted.", "gone")
        return page_id, [{"op": "insert", "id": block_id, "parent": parent, "content": content,
                          "position": position if isinstance(position, str) else None,
                          **({"props": props} if props else {})}]
    if not row:
        return "", None  # deleted already
    if row[0] == "root":
        raise RevertError(400, MALFORMED)
    under = len(fetch_subtree(conn, block_id)) - 1
    threads = _threads_on(conn, block_id)
    current = row[2] or ""
    stored = load_props(conn.execute("SELECT properties FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()[0])
    drawn = bool(props.get("ink_url")) and stored.get("ink_url") != props["ink_url"]
    filled = bool(current != revert.get("after") or under or threads)
    page_id = page_root_id(conn, block_id)
    merged = merged_ink(conn.ws, "", props["ink_url"], stored.get("ink_url") or "") if drawn and not force else None
    if merged is not None:
        url, ink, _report = merged
        if not ink.strokes and not filled:
            return page_id, [{"op": "delete", "id": block_id}]
        return page_id, [{"op": "set", "id": block_id, "props": _ink_patch(url, ink, "pdf_position" in stored)}]
    if (filled or drawn) and not force:
        raise RevertError(409, "The note was changed since.", "filled",
                          {"diff": text_diff(current, ""), "children": under, "threads": threads, "drawn": drawn})
    return page_id, [{"op": "delete", "id": block_id}]


def _plan_pasted(conn, block_id: str, rows, force: bool, redo: bool):
    """The blocks a create_block paste made (``rows``: every one, parent
    first, with its parent, key, text and properties, as a deletion records
    them; a person's new page of paper with its drawings too) deleted
    again, top block by top block; a redo makes them again under the same
    ids (``_pasted_again``). The deletion stops (``filled``, forceable) once
    someone else's work is in them: a block's text changed, a block under
    one that the paste did not make, comment threads on one. A drawing of
    it someone drew into since (its stroke file another) loses only the
    strokes the paste made it with, as ``_plan_create`` merges one out: it
    stays while it holds anything of theirs, and so do the blocks of the
    paste it is in (a page of paper with someone's strokes on it), the rest
    going; forced, everything goes whole."""
    if not isinstance(rows, list) or not rows or not all(isinstance(r, list) and len(r) == 5 and isinstance(r[0], str)
                                                         for r in rows) or rows[0][0] != block_id:
        raise RevertError(400, MALFORMED)
    made = {r[0]: r[3] or "" for r in rows}
    inked = {r[0]: load_props(r[4]).get("ink_url") for r in rows if '"ink_url"' in (r[4] or "")}
    roots = [r[0] for r in rows if r[1] not in made]
    if redo:
        return _pasted_again(conn, rows, made, inked)
    there = [root for root in roots if _row(conn, root)]
    if not there:
        return "", None  # deleted already
    texts, under, threads, changed = [], 0, 0, False
    parent, drawn = {}, {}  # each block of the paste still in it: its parent; one drawn into since: its properties
    for root in there:
        for sub in fetch_subtree(conn, root):
            if sub[0] not in made:
                under += 1
            else:
                parent[sub[0]] = sub[1]
                texts.append(sub[3] or "")
                changed = changed or (sub[3] or "") != made[sub[0]]
                if sub[0] in inked and load_props(sub[4]).get("ink_url") != inked[sub[0]]:
                    drawn[sub[0]] = load_props(sub[4])
            threads += _threads_on(conn, sub[0])
    page_id = page_root_id(conn, there[0])
    if force:
        return page_id, [{"op": "delete", "id": root} for root in there]
    merged = {bid: merged_ink(conn.ws, "", inked[bid], stored.get("ink_url") or "") for bid, stored in drawn.items()}
    if changed or under or threads or None in merged.values():
        raise RevertError(409, "The notes were changed since.", "filled",
                          {"diff": text_diff("\n".join(texts), ""), "children": under, "threads": threads,
                           "drawn": bool(drawn)})
    sets, keep = [], set()
    for bid, (url, ink, _report) in merged.items():
        if ink.strokes:  # someone else's strokes are left: it stays, and so do the blocks of the paste it is in
            sets.append({"op": "set", "id": bid, "props": _ink_patch(url, ink, "pdf_position" in drawn[bid])})
            while bid in parent and bid not in keep:
                keep.add(bid)
                bid = parent[bid]
    tops = [r[0] for r in rows if r[0] in parent and r[0] not in keep and (r[0] in there or parent[r[0]] in keep)]
    return page_id, sets + [{"op": "delete", "id": top} for top in tops]


def _pasted_again(conn, rows, made: dict, inked: dict):
    """A paste's redo (``_plan_pasted``): the blocks of it that are gone
    made again under their ids, parent first, and a drawing of it that
    stayed when the revert merged its strokes out given them back
    (``_drawn_again``); None when every block is back."""
    present = {r[0] for r in conn.execute("SELECT id FROM unified_blocks WHERE id IN (SELECT value FROM json_each(?))",
                                          (json.dumps(list(made)),))}
    missing = [r for r in rows if r[0] not in present]
    page_id = page_root_id(conn, rows[0][0] if rows[0][0] in present else rows[0][1])
    if not page_id or any(r[1] not in made and not _row(conn, r[1]) for r in missing):
        raise RevertError(409, "The note it was added under was deleted.", "gone")
    ops = _put_back(missing)
    for r in rows:
        if r[0] in present and r[0] in inked:
            ops += _drawn_again(conn, r[0], load_props(r[4])) or []
    return page_id, ops or None  # None: back already


def _ink_patch(url: str, ink, positioned: bool) -> dict:
    """The properties naming the drawing ``url`` (its InkFile ``ink``) a
    revert's merge left, with its place on a PDF page when the block has
    one (``positioned``)."""
    patch = {"ink_url": url, "ink_strokes": len(ink.strokes)}
    if ink.strokes and positioned:
        patch["pdf_position"] = inkmod.pdf_position(ink)
    return patch


def _drawn_again(conn, block_id: str, props: dict) -> list[dict] | None:
    """A redo's ``set`` giving the drawing ``block_id`` back the strokes it
    was made with (``props``' ``ink_url``, a create's record) that a revert
    merged out while it kept someone else's: the two drawings merged with
    no base, which holds every stroke of both (``ops.merged_ink``). None
    when it holds them already, the record names no drawing, or a file
    cannot be read."""
    url = props.get("ink_url")
    if not isinstance(url, str) or not url:
        return None
    stored = load_props(conn.execute("SELECT properties FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()[0])
    now = stored.get("ink_url") or ""
    if now == url:
        return None
    if not now:  # nothing left of the drawing: it is the record's again
        return [{"op": "set", "id": block_id, "props": {k: props[k] for k in INK_KEYS if k in props}}]
    merged = merged_ink(conn.ws, url, "", now)
    if merged is None or merged[0] == now:
        return None
    return [{"op": "set", "id": block_id,
             "props": _ink_patch(merged[0], merged[1], "pdf_position" in stored or "pdf_position" in props)}]


def _put_back(rows) -> list[dict]:
    """The inserts that make recorded blocks again (``[id, parent, key,
    text, properties JSON]``, parent first) under their ids."""
    ops = []
    for bid, par, position, content, props in rows:
        try:
            props = json.loads(props or "{}")
        except ValueError:
            props = {}
        ops.append({"op": "insert", "id": bid, "parent": par, "content": content or "",
                    "position": position if isinstance(position, str) else None, "props": props})
    return ops


def _plan_made(conn, block_id: str, revert: dict, force: bool, redo: bool):
    """A page create_page made (``revert["made"]``, its id) moved to Recently
    deleted, and with ``redo`` brought back from there, as ``("trash",
    [(page id, "trash" | "restore")], 0)`` for ``_move_pages``. The move
    stops (``filled``, forceable) while the page holds anything: notes,
    pages inside it, comment threads. The agent's own notes on it are
    changes of their own, which the Revert… dialog takes back first (newest
    first), so the page is empty by then. A page already where it goes is a
    no-op; one deleted for good since is gone."""
    if revert.get("made") != block_id:
        raise RevertError(400, MALFORMED)
    row = conn.execute("SELECT parent_id FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()
    if redo:
        if not row:
            raise RevertError(409, "The page was deleted for good since.", "gone")
        if row[0] != TRASH:
            return block_id, None
        return block_id, ("trash", [(block_id, "restore")], 0)
    if not row or row[0] != "root":
        return "", None  # deleted already
    notes = conn.execute("SELECT COUNT(*) FROM unified_blocks WHERE page_id = ? AND id != ?",
                         (block_id, block_id)).fetchone()[0]
    pages = len(sub_pages(conn, block_id))
    threads = conn.execute("SELECT COUNT(*) FROM comments WHERE page_id = ? AND id = thread_id AND deleted_at IS NULL "
                           "AND orphaned_at IS NULL", (block_id,)).fetchone()[0]
    if (notes or pages or threads) and not force:
        raise RevertError(409, "The page was filled in since.", "filled",
                          {"page": True, "children": notes, "pages": pages, "threads": threads})
    return block_id, ("trash", [(block_id, "trash")], 0)


def _plan_move(conn, block_id: str, revert: dict, force: bool, redo: bool):
    """The ops on the page the block goes to, or ``("across", parent,
    position, src)`` for a move from page ``src`` to another one."""
    row = _row(conn, block_id)
    if not row:
        raise RevertError(404, DELETED)
    # A revert moves it from where the agent put it back to where it was; a
    # redo the other way. An older action has no `to_position`: last there.
    if redo:
        (parent, position), expected = (revert.get("to_parent"), revert.get("to_position")), revert.get("parent")
        place = "it went to"
    else:
        (parent, position), expected = (revert.get("parent"), revert.get("position")), revert.get("to_parent")
        place = "it came from"
    if not isinstance(parent, str) or not isinstance(position, (str, type(None))) or row[0] == "root" \
            or (position is None and not redo):
        raise RevertError(400, MALFORMED)
    src = page_root_id(conn, block_id)
    if row[0] == parent and position in (None, row[1]):
        return src, None
    dest = page_root_id(conn, parent)
    if not dest:
        raise RevertError(409, f"The place {place} was deleted.", "gone")
    if parent in {r[0] for r in fetch_subtree(conn, block_id)}:
        raise RevertError(409, f"The place {place} is now inside this note.", "gone")
    if row[0] != expected and not force:
        raise RevertError(409, "The note was moved since.", "moved")
    if src == dest:
        return src, [{"op": "move", "id": block_id, "parent": parent, "position": position}]
    refusal = cross_page_refusal(conn, block_id)
    if refusal:
        raise RevertError(409, refusal[0].upper() + refusal[1:] + ".", "gone")
    return dest, ("across", parent, free_position(conn, parent, position, block_id), src)


def _plan_props(conn, block_id: str, revert: dict, force: bool, redo: bool):
    """A change of a block's properties (a person's suggestion,
    gamma/change_tracking.py: strokes added to or erased from a drawing, a
    text box's or a picture's move, resize or style, a highlight's colour
    or place, a page of paper's paper; ``revert`` ``{before, after}``,
    each ``{key: value | null}``) put back as it was, with ``redo`` as it
    left it, onto what the block holds now. A drawing (a record that names
    its ``ink_url``, with the rest of its ``INK_KEYS``) goes as the op path
    merges one (``base_props``, ``ops.merged_ink``):
    the strokes the change added go, the ones it erased come back, what
    was drawn since stays; it never stops. A text box's or a picture's
    value goes part by part (``ops.placed_again``): a part someone changed
    since keeps theirs, and when every part was, it stops. Any other key
    goes back while it reads as the change left it. A stop is ``changed``
    (forceable: the value goes back whole)."""
    row = conn.execute("SELECT properties FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()
    if not row:
        raise RevertError(404, DELETED)
    before, after = revert.get("before"), revert.get("after")
    if not isinstance(before, dict) or not isinstance(after, dict) or not before or set(before) != set(after):
        raise RevertError(400, MALFORMED)
    src, dst = (before, after) if redo else (after, before)
    now = load_props(row[0])
    patch, base, changed = {}, {}, []
    ink = "ink_url" in dst  # a drawing's change; a highlight's place (``pdf_position`` alone) is a plain key
    if ink and now.get("ink_url") != dst["ink_url"]:
        patch = {k: dst[k] for k in INK_KEYS if k in dst and (dst[k] is not None or now.get(k) is not None)}
        base["ink_url"] = src.get("ink_url") or ""
    for key, want in dst.items():
        have = now.get(key)
        if (ink and key in INK_KEYS) or have == want:
            continue
        again = placed_again(key, want, src[key], have) if key in PLACED_KEYS else False
        if again is None and PLACED_KEYS[key][0](have) == PLACED_KEYS[key][0](want):
            continue  # back already, as normalized
        if again:
            patch[key] = again
            continue
        if again is None or have != src[key]:
            changed.append(key)
        patch[key] = want
    if changed and not force:
        raise RevertError(409, "It was changed since.", "changed", {"keys": sorted(changed)})
    page_id = page_root_id(conn, block_id)
    if not patch:
        return page_id, None
    return page_id, [{"op": "set", "id": block_id, "props": patch, **({"base_props": base} if base else {})}]


def _plan_delete(conn, block_id: str, revert: dict, force: bool, redo: bool):
    """A deleted subtree put back as it was (``revert["blocks"]``: every
    block, parent first, with its parent, key, text and properties); a redo
    deletes it again. A folder's or label's deletion is
    ``_plan_tree_delete``'s."""
    if revert.get("tree") is not None:
        return _plan_tree_delete(conn, block_id, revert, force, redo)
    rows = revert.get("blocks")
    if not isinstance(rows, list) or not rows or not all(isinstance(r, list) and len(r) == 5 for r in rows) \
            or rows[0][0] != block_id:
        raise RevertError(400, MALFORMED)
    row = _row(conn, block_id)
    if redo:
        if not row:
            return "", None  # deleted already
        return page_root_id(conn, block_id), [{"op": "delete", "id": block_id}]
    if row:
        return page_root_id(conn, block_id), None  # back already (another tab, or by hand)
    parent = rows[0][1]
    page_id = page_root_id(conn, parent)
    if not page_id:
        raise RevertError(409, "The note it was under was deleted.", "gone")
    return page_id, _put_back(rows)


def _plan_tree_delete(conn, block_id: str, revert: dict, force: bool, redo: bool):
    """A deleted folder (with its subfolders) or label put back as it was —
    the same ids, parents, keys (re-keyed if taken), names and properties —
    the library pages that carried it filed in it again and a folder's
    chats moved back (``("batches", batches, 0, chats)``: ``apply_batches``,
    then ``routers.chats.chats_back`` in the same transaction); a redo
    deletes it again as it is then (``("tree", tree)``, ``ops.delete_tree``,
    which files the chats into the library's history again). Nothing here
    can be forced."""
    tree, rows, pages = revert.get("tree"), revert.get("blocks"), revert.get("pages")
    if tree not in TREES or not isinstance(rows, list) or not rows or not isinstance(pages, dict) \
            or not all(isinstance(r, list) and len(r) == 5 and isinstance(r[0], str) for r in rows) \
            or rows[0][0] != block_id:
        raise RevertError(400, MALFORMED)
    there = conn.execute("SELECT 1 FROM unified_blocks WHERE id = ? AND page_id = ?", (block_id, tree)).fetchone()
    if redo:
        if not there:
            return "", None  # deleted already
        if tree == FOLDERS:
            from .routers.shares import shared_folders  # local: keep gamma.* free of the routers package
            if shared_folders(conn.ws, {r[0] for r in fetch_subtree(conn, block_id)}):
                raise RevertError(409, "The folder is shared now. Stop sharing it before deleting it again.", "gone")
        return "", ("tree", tree)
    if there:
        return "", None  # back already (another tab, or by hand)
    parent, name = rows[0][1], rows[0][3] or ""
    if parent != tree and not conn.execute(
            "SELECT 1 FROM unified_blocks WHERE id = ? AND page_id = ?", (parent, tree)).fetchone():
        raise RevertError(409, "The folder it was in was deleted.", "gone")
    if name and named(tree_children(conn, tree).get(parent, []), name):
        raise RevertError(409, f"There is a {'folder' if tree == FOLDERS else 'label'} “{name}” there again.", "gone")
    inserts = [{"op": "insert", "id": bid, "parent": par, "content": content or "",
                "position": position if isinstance(position, str) else None, "props": load_props(props)}
               for bid, par, position, content, props in rows]
    ids = {r[0] for r in rows}
    batches = [(tree, inserts)]
    live = dict(conn.execute(
        "SELECT id, properties FROM unified_blocks WHERE parent_id = 'root' AND id IN (SELECT value FROM json_each(?))",
        (json.dumps([p for p in pages if isinstance(p, str)]),)).fetchall())
    for page_id, carried in pages.items():
        if page_id not in live or not isinstance(carried, list):
            continue  # deleted or in Recently deleted since
        have = filing(load_props(live[page_id]), tree)
        back = [i for i in carried if i in ids and i not in have]
        if back:
            batches.append((page_id, [{"op": "set", "id": page_id, "props": {tree: have + back}}]))
    chats = revert.get("chats") if tree == FOLDERS and isinstance(revert.get("chats"), dict) else {}
    return "", ("batches", batches, 0, {k: v for k, v in chats.items() if v in ids})


def _trash_ids(revert: dict) -> tuple[list, bool] | None:
    """A ``trash`` record's pages and whether the call deleted them
    (``trash``: delete_page) or restored them (``restore``: restore_page);
    None for a malformed one."""
    for key, deleted in (("trash", True), ("restore", False)):
        ids = revert.get(key)
        if isinstance(ids, list) and ids and len(ids) <= BATCH_MAX and all(isinstance(i, str) for i in ids):
            return list(dict.fromkeys(ids)), deleted
    return None


def _plan_trash(conn, block_id: str, revert: dict, force: bool, redo: bool):
    """The pages a delete_page call moved to Recently deleted brought back,
    or those a restore_page call brought back deleted again — with
    ``redo``, the call made again — as ``("trash", [(page id, "restore" |
    "trash")], kept)``, one ``ops.restore_page`` or ``ops.trash_page`` each.
    A page already where it goes is passed by; one deleted for good since
    is counted (``kept``), and when that is every page, nothing is written
    (409 ``kept``). A page goes back with the pages inside it, as each of
    those ops takes them. Nothing here is forced."""
    record = _trash_ids(revert)
    if record is None:
        raise RevertError(400, MALFORMED)
    ids, deleted = record
    to_trash = deleted == redo  # a deletion's redo, a restore's revert
    where = dict(conn.execute("SELECT id, parent_id FROM unified_blocks WHERE id IN (SELECT value FROM json_each(?))",
                              (json.dumps(ids),)).fetchall())
    steps, kept = [], 0
    for page_id in ids:
        parent = where.get(page_id)
        if parent not in ("root", TRASH):
            kept += 1  # deleted for good since (or never a page)
        elif (parent == "root") == to_trash:
            steps.append((page_id, "trash" if to_trash else "restore"))
    if kept == len(ids):
        raise RevertError(409, KEPT_TRASH, "kept", {"kept": kept})
    return "", ("trash", steps, kept)


# What a page tool's revert record names (``revert["pages"]``): the field
# each change wrote, and the tree a folders or labels change files by.
_PAGE_FIELDS = {"title": "", "folders": FOLDERS, "labels": LABELS}


def _move_pages(ws: str, conn, steps: list, kept: int, actor: str) -> dict:
    """``_plan_trash``'s steps run, each page its own ``ops.restore_page``
    or ``ops.trash_page`` (each commits): ``{page_id: "", noop, kept?}``.
    A page another tab moved meanwhile is passed by and counted with
    ``kept`` (the op's 404); any other failure stops the rest, and the
    pages moved before it stay moved, which a second try passes by."""
    done = 0
    for page_id, step in steps:
        try:
            (trash_page if step == "trash" else restore_page)(ws, conn, page_id, actor=actor, client=CLIENT)
            done += 1
        except OpError as e:
            if e.status != 404:
                raise
            kept += 1
    return {"page_id": "", "noop": not done, **({"kept": kept} if kept else {})}
KEPT = "The pages changed since, or were deleted, and were left as they are."


def _page_item(item) -> bool:
    """Whether ``item`` is ``[page id, field, before, after]`` as the page
    tools record it: titles as text, folders and labels as id lists."""
    if not (isinstance(item, list) and len(item) == 4 and isinstance(item[0], str)
            and isinstance(item[1], str) and item[1] in _PAGE_FIELDS):
        return False
    if item[1] == "title":
        return isinstance(item[2], str) and isinstance(item[3], str)
    return all(isinstance(v, list) and all(isinstance(i, str) for i in v) for v in item[2:])


def _plan_pages(conn, block_id: str, revert: dict, force: bool, redo: bool):
    """The pages a rename_page, move_page or label_page call changed, put
    back as they were — with ``redo`` as the call left them — in one step
    (``("batches", [(page id, ops), …], kept)``). A title goes back only
    while the page reads as the call (or its revert) left it. Folders and
    labels go by set delta: the ids the change put on come off, the ones it
    took off go back where they still exist, and whatever was filed since
    stays. A page renamed since, deleted or in Recently deleted — or one
    whose folders to go back to were all deleted since, which would leave
    it in no folder — is left as it is and counted (``kept``); when every
    page is, there is nothing to put back (409 ``kept``). Nothing here is
    forced."""
    items = revert.get("pages")
    if not isinstance(items, list) or not items or len(items) > BATCH_MAX or not all(map(_page_item, items)):
        raise RevertError(400, MALFORMED)
    live = {r[0]: (r[1] or "", load_props(r[2])) for r in conn.execute(
        "SELECT id, content, properties FROM unified_blocks WHERE parent_id = 'root' "
        "AND id IN (SELECT value FROM json_each(?))", (json.dumps([i[0] for i in items]),))}
    batches, kept = [], 0
    for page_id, field, before, after in items:
        src, dst = (before, after) if redo else (after, before)
        if page_id not in live:
            kept += 1  # deleted, or in Recently deleted, since
            continue
        title, props = live[page_id]
        if field == "title":
            if title == dst:
                continue  # back already
            if title != src:
                kept += 1  # renamed since: the user's title stays
                continue
            batches.append((page_id, [{"op": "set", "id": page_id, "content": dst}]))
            continue
        tree = _PAGE_FIELDS[field]
        now = filing(props, tree)
        take = [i for i in src if i not in dst]
        give = existing_in(conn, tree, [i for i in dst if i not in src and i not in now])
        want = [i for i in now if i not in take] + give
        if want == now:
            continue
        if tree == FOLDERS and dst and not want:
            kept += 1  # the folders it goes back to were deleted since: it would be filed in none
            continue
        batches.append((page_id, [{"op": "set", "id": page_id, "props": {tree: want or None}}]))
    if kept == len(items):
        raise RevertError(409, KEPT, "kept", {"kept": kept})
    return "", ("batches", batches, kept)


KEPT_TRASH = "The pages were deleted for good since."

_PLANS = {"edit": _plan_edit, "create": _plan_create, "move": _plan_move, "delete": _plan_delete,
          "props": _plan_props, "pages": _plan_pages, "trash": _plan_trash, "made": _plan_made}


def _strokes_kept(result: dict, block_id: str) -> dict:
    """``{detail}`` saying how many strokes someone changed since a drawing's
    revert kept over it (its merge's ``lost_ours``), {} for none."""
    n = len(result.get("ink_conflicts", {}).get(block_id, {}).get("lost_ours") or ())
    if not n:
        return {}
    return {"detail": f"{n} stroke someone changed since was kept." if n == 1
            else f"{n} strokes someone changed since were kept."}


def revert_change(ws: str, kind: str, block_id: str, revert: dict, *, force: bool = False,
                  redo: bool = False, actor: str = "", prepare=None) -> dict:
    """Take back one recorded change, or with ``redo`` put a reverted one
    back: ``{page_id, noop, kept?, detail?}`` — ``noop`` when the note
    already reads that way (nothing written), ``kept``: the pages a page
    tool's revert left as they are (409 ``kept`` when that is all of them),
    ``detail``: the strokes someone changed since that a drawing's revert
    kept. Planned and written under one write lock, so nobody's edit lands
    in between. ``kind`` is one of ``_PLANS`` (the endpoint's model says
    so). ``prepare``, called with the connection under that lock before
    the plan, answers the ``(kind, block_id, revert)`` to plan from: a
    change of the journal read again there, with its new state written in
    the transaction, which commits with the revert (a move in or out of
    Recently deleted with its first page; agent_changes.undo). Whatever it
    raises stops the revert with nothing written (a page the person set to
    Reading). Raises ``RevertError``."""
    if not block_id and kind not in ("pages", "trash"):
        raise RevertError(400, MALFORMED)
    with connect_pages_db(ws) as conn:
        write_lock(conn)
        try:
            if prepare:
                kind, block_id, revert = prepare(conn)
            page_id, plan = _PLANS[kind](conn, block_id, revert, force, redo)
            page_id = page_id or ""
            if not plan:
                conn.commit()  # nothing to write but what ``prepare`` wrote
                return {"page_id": page_id, "noop": True}
            if isinstance(plan, tuple) and plan[0] == "tree":
                delete_tree(ws, conn, plan[1], block_id, actor=actor, client=CLIENT)  # commits
                return {"page_id": page_id, "noop": False}
            if isinstance(plan, tuple) and plan[0] == "trash":
                # each op below commits on its own, the first with what ``prepare`` wrote
                moved = _move_pages(ws, conn, plan[1], plan[2], actor)
                conn.commit()  # what ``prepare`` wrote, when no page moved
                return moved
            if isinstance(plan, tuple) and plan[0] == "batches":
                kept = {"kept": plan[2]} if len(plan) > 2 and plan[2] else {}
                if not plan[1]:
                    conn.commit()  # nothing to write but what ``prepare`` wrote
                    return {"page_id": page_id, "noop": True, **kept}
                results = apply_batches(conn, plan[1], actor=actor, client=CLIENT)
                if len(plan) > 3 and plan[3]:
                    from .routers.chats import chats_back  # local: keep gamma.* free of the routers package
                    chats_back(conn, plan[3])
                conn.commit()
                after_commits(ws, conn, results)
                return {"page_id": page_id, "noop": False, **kept}
            if isinstance(plan, tuple):
                _, parent, position, src = plan
                move_across_pages(ws, conn, block_id, parent, position, src, page_id, actor=actor)
                return {"page_id": page_id, "noop": False}
            result = after_commit(ws, conn, apply_ops(conn, page_id, plan, actor=actor, client=CLIENT))
        except OpError as e:
            conn.rollback()
            raise RevertError(e.status if e.status in (400, 404) else 409, e.detail, "gone") from e
        except BaseException:
            conn.rollback()
            raise
    return {"page_id": page_id, "noop": False, **_strokes_kept(result, block_id)}
