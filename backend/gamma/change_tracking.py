"""A person's own changes to a page as suggestions authored by them
(docs/dev/ai.md "Reviewing changes"). In Reviewing (the
account's ``agent_changes.REVIEW_PREF_KEY``) every change a person makes
to a page from their own session — a note's text, a note made, moved or
deleted, a highlight, handwriting, a text box, a picture, a page of paper
and their moves, resizes and edits — is written at once, as in Editing,
and is an open row of the workspace's ``agent_changes`` journal
(``source`` ``agent_changes.PERSON``, ``account`` the author, no
connection, no stamp) until someone accepts or rejects it, as an agent's
change is (gamma/ai_revert.py takes it back). The page's title, its
filing and folds are never journaled.

The op path (gamma/ops.py ``_Batch``) collects a Reviewing person's steps
while it holds each one's before and after, and ``track`` journals them
on the batch's own connection, under its write lock, before it commits:
the change and its suggestion stand or fall together, and nothing lands
between the read of the page's open rows and their update. A row's kind
is the agents': ``edit`` (``{before, after}``), ``create`` (one new block
``{after, parent, position, props}``, or a block with the blocks made
under it ``{blocks: [[id, parent, position, text, props JSON], …]}``,
parent first), ``move`` (``{parent, position, to_parent, to_position}``),
``delete`` (``{blocks}``, the subtree), and ``props`` for a change of an
existing block's properties (``{before: {key: value | null}, after}``,
an ink group's three ``ops.INK_KEYS`` together).

Rows are per author and block. A step folds into the author's open row
on the block while no one else's open row on it is newer and the block,
just before the write, is as that row left it (``_Journal._foldable``):
so many saves of one person's typing, strokes or drags on one block are
one suggestion, and a step after anyone else's is a row of its own, so a
Reject never takes someone else's work with it. Folding:

- a text: into the author's ``edit`` (its ``after``; typed back to its
  ``before``, the row goes), or the text of their ``create``;
- properties: into their ``props`` row (each key's first ``before`` kept;
  all back as they were, the row goes), or their ``create``'s ``props``;
  the properties no person reviews (``ops.UNTRACKED_PROPS``: a fold, a
  recording's state) make no row and keep their ``create``'s current;
- a block made under one their ``create`` covers joins that row (a new
  note with its children, a page of paper with its drawings: one
  suggestion), unless that row is an earlier batch's and the block would
  make it too long to keep: then the batch's blocks under it are a
  ``create`` of their own (a paste longer than a batch); one they deleted
  and put back (the top of their own open ``delete``) takes that row
  away, the blocks under it with it, and the top of someone else's closes
  that row as undone (the deletion no longer stands);
- a move: into their ``move`` (its ``to``; back where it was, the row
  goes), or their ``create``'s place (a block of it moved out of its tree
  becomes a row of its own, or joins the tree it moved into);
- a deletion of blocks that are all the author's own new ones, each as
  their ``create`` left it (its text and the properties anyone sees), with
  no one else's row and no comment thread on them, takes their rows away
  and journals nothing.

A move to another page (``ops.move_across_pages``) takes the open rows on
the blocks it moves to that page with them (``carry``), whoever moves
them, before a Reviewing person's move is journaled there: so a new note
moved on is still one suggestion, and a note moved away and back is none.

A row's ``at`` is when it was made, never moved by a fold, the rows one
batch makes a microsecond apart in op order: Reject all walks them newest
first. A row whose record would pass ``PERSON_REVERT_MAX`` characters (a
huge paste or deletion) refuses the op that made it, for a new row the
first (a paste's top, so the client drops the paste whole), else the op
that last changed it (``ops.UNTRACKABLE``), and the rest of the batch
goes. A new row prunes the author's decided rows (``KEEP_PER_PERSON``,
``agent_changes.KEEP_DAYS``); a fold does not.

Every other batch (``settle``: an Editing person's, an agent's, a
machine's, a revert's) goes through untracked and closes what it makes
moot, so no open row outlives its block unless an open ``delete`` row
covers that block: a deletion closes every open row on a block it took as
undone (an agent's deletion is closed so once it is journaled kept,
``close_deleted``, since in Reviewing it is a suggestion), but as kept on
a block joined into another (its words stand there); the top of an open
``delete`` row inserted again closes that row as undone; and an Editing
person's text written into a block keeps the block's open rows made for
them (their AI's, their own earlier suggestions: the words are theirs
now). Other authors' rows on a block that stands stay open.

Both answer what the batch moved in the journal as the page's editors
read it: ``{rows: [the rows made or updated, agent_changes.wire_rows],
dropped: [ids taken away], closed: {id: "kept" | "undone"}, made: [ids
among rows that are new]}`` — the op path hands the first three to the
writer and the page's room (``changes``) and nudges the page's watchers
when ``made``, ``dropped`` or ``closed`` holds one (never on a fold).
"""

import json
import secrets
from datetime import timedelta

from .agent_changes import KEEP_DAYS, KEPT, OPEN, PERSON, UNDONE, nudge, wire_rows
from .blocks_store import write_lock
from .db import connect_pages_db, format_stamp, page_now, parse_stamp
from .ops import UNTRACKABLE, UNTRACKED_PROPS, OpError

PERSON_REVERT_MAX = 2_000_000
KEEP_PER_PERSON = 100  # decided person rows kept per account (the agents' cap is per connection)
TOO_LARGE = "Too large to keep as a suggestion. Switch to Editing to make this change."
# The open rows, written as the partial index idx_agent_changes_open names
# them (db.PAGES_SCHEMA; agent_changes' undecided rows).
_OPEN = "kept_at = '' AND undone_at = ''"
_COLUMNS = "id, account, source, token_id, agent, at, tool, kind, block_id, summary, revert"
# A row's ``tool``, the agent tool of the same shape (frontend chat/noteReview.js
# draws by it): a placed object's family whatever the change, a note's by kind.
_OBJECT_TOOLS = {"highlight": "highlight", "ink": "draw", "text_box": "add_text_box", "picture": "place_picture",
                 "sheet": "add_sheet"}
_NOTE_TOOLS = {"create": "create_block", "edit": "edit_block", "move": "move_block", "delete": "delete_block",
               "props": "edit_block"}
_NOUNS = {"highlight": "a highlight", "draw": "a drawing", "add_text_box": "a text box", "place_picture": "a picture",
          "add_sheet": "a page of paper"}
_VERBS = {"create": "Added", "edit": "Edited", "move": "Moved", "delete": "Deleted", "props": "Changed"}


def _tool(block_kind, kind: str) -> str:
    return _OBJECT_TOOLS.get(block_kind) or _NOTE_TOOLS[kind]


def _summary(kind: str, tool: str, revert: dict) -> str:
    """A row's ``summary``: a short line for logs and lists (the page words
    a change itself, by kind and tool)."""
    noun = _NOUNS.get(tool, "a note")
    blocks = revert.get("blocks") if kind == "create" else None
    if blocks and len(blocks) > 1:
        return f"Added {len(blocks)} notes" if tool == "create_block" else f"Added {noun} and {len(blocks) - 1} more"
    return f"{_VERBS[kind]} {noun}"


def _loads(text: str) -> dict:
    try:
        value = json.loads(text or "{}")
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def _seen(props: str) -> dict:
    """A block's properties (JSON) as anyone sees them: ``UNTRACKED_PROPS`` left out."""
    return {k: v for k, v in _loads(props).items() if k not in UNTRACKED_PROPS}


def _parent_first(entries: list) -> list:
    """A create record's ``blocks`` in an order where each block comes after
    its parent, the order kept otherwise (a block of it moved under another
    of it): what ``ai_revert._put_back`` writes in."""
    ids = {e[0] for e in entries}
    under: dict = {}
    for e in entries:
        under.setdefault(e[1] if e[1] in ids else None, []).append(e)
    out, todo = [], list(reversed(under.get(None, [])))
    while todo:
        e = todo.pop()
        out.append(e)
        todo.extend(reversed(under.get(e[0], [])))
    return out


class _Row:
    """An open row of the page's journal, as a batch reads and changes it."""

    def __init__(self, id, account, source, token_id, agent, at, tool, kind, block_id, summary, raw):
        self.id, self.account, self.source, self.token_id, self.agent = id, account, source, token_id, agent
        self.at, self.tool, self.kind, self.block_id, self.summary = at, tool, kind, block_id, summary
        self.raw = raw          # the stored ``revert``, parsed when a step needs it
        self._revert = None
        self._ids = None        # the blocks a create's or a deletion's ``blocks`` names
        self.size = None        # the record's length as stored, once measured (``fits``)
        self.new = self.changed = self.gone = False
        self.closed = ""        # KEPT or UNDONE: decided by the batch (``settle``'s rules)
        self.index = 0          # the op that made it (a new row) or last changed it: an over-long record refuses it

    @property
    def revert(self) -> dict:
        if self._revert is None:
            self._revert = _loads(self.raw)
        return self._revert

    @property
    def live(self) -> bool:
        """Still open: neither taken away nor closed by the batch."""
        return not (self.gone or self.closed)

    def put(self, revert: dict, index: int) -> None:
        self._revert, self._ids, self.size, self.changed = revert, None, None, True
        if not self.new:
            self.index = index

    def own(self, account: str) -> bool:
        return self.source == PERSON and self.account == account and self.live

    def blocks(self) -> list | None:
        """A create's or a deletion's block rows (``[id, parent, position,
        text, props JSON]``), None for one block or another kind."""
        if self.kind not in ("create", "delete"):
            return None
        rows = self.revert.get("blocks")
        return rows if isinstance(rows, list) and rows and all(isinstance(r, list) and len(r) == 5 for r in rows) \
            else None

    def ids(self) -> set:
        if self._ids is None:
            self._ids = {r[0] for r in self.blocks() or ()} | {self.block_id}
        return self._ids

    def _several(self) -> bool:
        """Whether the row may name blocks beside its own (a paste, a
        deletion), read without parsing a record that names none."""
        return self.kind in ("create", "delete") and (self._revert is not None or '"blocks"' in self.raw)

    def covers(self, block_id: str) -> bool:
        """Whether the row is on the block: its own, a block a paste of it
        made, a block its deletion took."""
        return self.live and (block_id == self.block_id or (self._several() and block_id in self.ids()))

    def touches(self, ids: set) -> bool:
        """Whether the row is on one of the blocks ``ids``."""
        return self.live and (self.block_id in ids or (self._several() and bool(self.ids() & ids)))

    # --- a create's blocks ----------------------------------------------------

    def entries(self) -> list:
        """A create's blocks as block rows, a single block's as one."""
        rows = self.blocks()
        if rows is not None:
            return [list(r) for r in rows]
        r = self.revert
        return [[self.block_id, r.get("parent"), r.get("position"), r.get("after") or "",
                 json.dumps(r.get("props") or {})]]

    def made(self, entries: list, index: int) -> None:
        """Set a create's blocks: one block as ``{after, parent, position,
        props}``, several as ``{blocks}`` parent first."""
        if len(entries) == 1:
            bid, parent, position, text, props = entries[0]
            self.put({"after": text, "parent": parent, "position": position, "props": _loads(props)}, index)
        else:
            self.put({"blocks": _parent_first(entries)}, index)

    def entry(self, block_id: str) -> list | None:
        return next((e for e in self.entries() if e[0] == block_id), None)

    def fits(self, entry: list) -> bool:
        """Whether the create's record, with the block row ``entry`` added,
        stays within ``PERSON_REVERT_MAX`` (``{blocks}`` grows by the
        entry and its separator)."""
        if self.size is None:
            self.size = len(json.dumps(self.revert))
        return self.size + len(json.dumps(entry)) + 2 <= PERSON_REVERT_MAX

    def join(self, entry: list, index: int) -> None:
        """The block row ``entry`` added to the create's blocks, its
        measured length kept up with."""
        size = self.size if self.blocks() is not None else None
        self.made([*self.entries(), entry], index)
        if size is not None:
            self.size = size + len(json.dumps(entry)) + 2

    def with_entry(self, block_id: str, index: int, **fields) -> None:
        """A create's block ``block_id`` with ``fields`` changed (``text``,
        ``props``, ``parent``, ``position``)."""
        at = {"parent": 1, "position": 2, "text": 3, "props": 4}
        entries = self.entries()
        for e in entries:
            if e[0] == block_id:
                for name, value in fields.items():
                    e[at[name]] = json.dumps(value) if name == "props" else value
        self.made(entries, index)


class _Journal:
    """The page's open rows for one batch of the person ``account``, read
    once, changed step by step in memory and written at the end (``flush``).
    ``also``: another page whose open rows a step may fold into (the page a
    block moved to this one from); the rows made are this page's."""

    def __init__(self, conn, account: str, page_id: str, now: str, also: str = ""):
        self.conn, self.account, self.page_id = conn, account, page_id
        pages = (page_id, also) if also and also != page_id else (page_id,)
        self.rows = [_Row(*r) for r in conn.execute(
            f"SELECT {_COLUMNS} FROM agent_changes WHERE page_id IN ({', '.join('?' * len(pages))}) AND {_OPEN} "
            "ORDER BY at, id", pages)]
        self.now, self.start = now, parse_stamp(now)
        self.count = 0
        self.restored: set = set()  # the blocks of a deletion the author put back in this batch
        self.overflow: dict = {}    # a create of an earlier batch that is full → the batch's create beside it

    # --- finding the row a step folds into -----------------------------------

    def _foldable(self, block_id: str, kinds) -> _Row | None:
        """The author's newest open row on the block of one of ``kinds``,
        when no one else's open row on it is newer: the row a step on the
        block may fold into."""
        for row in reversed(self.rows):
            if not row.covers(block_id):
                continue
            if not row.own(self.account):
                return None
            if row.kind in kinds:
                return row
        return None

    def _own_create(self, block_id: str) -> _Row | None:
        """The author's newest open create on the block: a block made under
        it joins it."""
        return next((r for r in reversed(self.rows) if r.kind == "create" and r.own(self.account)
                     and r.covers(block_id)), None)

    # --- writing ---------------------------------------------------------------

    def add(self, kind: str, step: dict, revert: dict) -> _Row:
        stamp = format_stamp(self.start + timedelta(microseconds=self.count))
        self.count += 1
        row = _Row(secrets.token_urlsafe(9), self.account, PERSON, "", "{}", stamp, _tool(step.get("kind"), kind),
                   kind, step["id"], "", "")
        row._revert, row.new, row.index = revert, True, step["index"]
        self.rows.append(row)
        return row

    @staticmethod
    def withdraw(row: _Row) -> None:
        row.gone = True

    # --- the steps -------------------------------------------------------------

    def step(self, step: dict) -> None:
        op = step["op"]
        if op == "set":
            if "before" in step:
                self.text(step)
            if "old" in step:
                self.props(step)
            if "quiet" in step:
                self.quiet(step)
        elif op == "insert":
            self.insert(step)
        elif op == "move":
            self.move(step)
        elif op == "delete":
            self.delete(step)

    def text(self, step: dict) -> None:
        block, before, after = step["id"], step["before"], step["after"]
        row = self._foldable(block, ("edit", "create"))
        if row is not None and row.kind == "edit":
            if row.revert.get("after") == before:
                if row.revert.get("before") == after:
                    return self.withdraw(row)
                return row.put({**row.revert, "after": after}, step["index"])
        elif row is not None:
            entry = row.entry(block)
            if entry is not None and entry[3] == before:
                return row.with_entry(block, step["index"], text=after)
        self.add("edit", step, {"before": before, "after": after})

    def props(self, step: dict) -> None:
        block, old, new = step["id"], step["old"], step["new"]
        row = self._foldable(block, ("props", "create"))
        if row is not None and row.kind == "props":
            before, after = dict(row.revert.get("before") or {}), dict(row.revert.get("after") or {})
            if all(after[k] == old[k] for k in old if k in after):
                for k in old:
                    before.setdefault(k, old[k])
                    after[k] = new[k]
                if before == after:
                    return self.withdraw(row)
                return row.put({"before": before, "after": after}, step["index"])
        elif row is not None:
            entry = row.entry(block)
            props = _loads(entry[4]) if entry is not None else None
            if props is not None and all(props.get(k) == old[k] for k in old):
                merged = {k: v for k, v in {**props, **new}.items() if v is not None}
                return row.with_entry(block, step["index"], props=merged)
        self.add("props", step, {"before": old, "after": new})

    def quiet(self, step: dict) -> None:
        """Properties no person reviews (``UNTRACKED_PROPS``) changed on a
        block of the author's own open create: kept current in its record,
        so a Redo of its Reject makes the block as it is now. Never a row."""
        block = step["id"]
        row = self._own_create(block)
        entry = row.entry(block) if row is not None else None
        if entry is not None:
            was = _loads(entry[4])
            props = {k: v for k, v in {**was, **step["quiet"]}.items() if v is not None}
            if props != was:
                row.with_entry(block, step["index"], props=props)

    def insert(self, step: dict) -> None:
        block = step["id"]
        if block in self.restored:
            return
        undone = next((r for r in reversed(self.rows) if r.kind == "delete" and r.block_id == block and r.live), None)
        if undone is not None and undone.own(self.account):  # their own deletion put back (an undo): nothing to review
            self.restored |= undone.ids()
            return self.withdraw(undone)
        if undone is not None:  # someone else's: it no longer stands, and putting it back is this author's change
            undone.closed = UNDONE
        entry = [block, step["parent"], step["position"], step["content"], json.dumps(step["props"])]
        full = self._own_create(step["parent"])
        row = full
        if full is not None and not full.new and not full.fits(entry):
            # a create of an earlier batch this block would make too long to keep: the
            # batch's blocks under it are a create of their own (a paste longer than a batch)
            row = self.overflow.get(full.id)
        if row is not None:
            return row.join(entry, step["index"])
        made = self.add("create", step, {"after": step["content"], "parent": step["parent"],
                                         "position": step["position"], "props": step["props"]})
        if full is not None:
            self.overflow[full.id] = made

    def move(self, step: dict) -> None:
        block = step["id"]
        was, to = (step["parent"], step["position"]), (step["to_parent"], step["to_position"])
        row = self._foldable(block, ("move", "create"))
        if row is not None and row.kind == "move":
            r = row.revert
            if (r.get("to_parent"), r.get("to_position")) == was:
                if (r.get("parent"), r.get("position")) == to:
                    return self.withdraw(row)
                return row.put({**r, "to_parent": to[0], "to_position": to[1]}, step["index"])
        elif row is not None:
            entry = row.entry(block)
            if entry is not None and (entry[1], entry[2]) == was:
                return self.move_made(row, block, to, step)
        self.add("move", step, {"parent": was[0], "position": was[1], "to_parent": to[0], "to_position": to[1]})

    def move_made(self, row: _Row, block: str, to: tuple, step: dict) -> None:
        """A block of the author's own create ``row`` moved: still a new
        block of theirs, so its place there follows. Moved under another
        block of the same create, it stays in it; out of its tree, it (with
        the blocks of the row under it) becomes a create of its own there,
        or joins the author's create it moved into."""
        index = step["index"]
        entries = row.entries()
        made = {e[0] for e in entries}
        into = self._own_create(to[0])
        if into is row or (block == row.block_id and into is None):
            return row.with_entry(block, index, parent=to[0], position=to[1])
        moving, kids = {block}, {}
        for e in entries:
            kids.setdefault(e[1], []).append(e[0])
        todo = [block]
        while todo:
            for kid in kids.get(todo.pop(), ()):
                if kid in made and kid not in moving:
                    moving.add(kid)
                    todo.append(kid)
        taken = [[*e[:1], *to, *e[3:]] if e[0] == block else e for e in entries if e[0] in moving]
        left = [e for e in entries if e[0] not in moving]
        if left:
            row.made(left, index)
        else:
            self.withdraw(row)
        if into is not None:
            into.made([*into.entries(), *taken], index)
        else:
            self.add("create", {**step, "id": block}, {}).made(taken, index)

    def delete(self, step: dict) -> None:
        rows = step["rows"]
        gone = {r[0] for r in rows}
        on = [r for r in self.rows if r.touches(gone)]
        made = {e[0]: e for r in on if r.kind == "create" for e in r.entries()} \
            if all(r.own(self.account) for r in on) and not step.get("threads") else {}
        # each block as the author's own create left it: its text, and the properties anyone sees
        mine = all(b[0] in made and made[b[0]][3] == b[3] and _seen(made[b[0]][4]) == _seen(b[4]) for b in rows)
        if not mine:
            self.add("delete", step, {"blocks": rows})
            return
        # all the author's own new blocks, no one else's work on them: nothing to review
        for r in on:
            if r.kind == "create" and r.block_id not in gone:
                r.made([e for e in r.entries() if e[0] not in gone], step["index"])
            else:
                self.withdraw(r)

    # --- the end of the batch --------------------------------------------------

    def flush(self) -> dict:
        """The rows made, changed and taken away written; the journal's
        answer (the module doc). Raises the refusal of the op behind a
        record too long to keep."""
        made, changed, dropped, closed = [], [], [], {}
        for row in self.rows:
            if row.gone:
                if not row.new:
                    dropped.append(row.id)
                continue
            if row.closed:
                closed[row.id] = row.closed
                continue
            if not (row.new or row.changed):
                continue
            text = json.dumps(row.revert)
            if len(text) > PERSON_REVERT_MAX:
                e = OpError(403, TOO_LARGE, conflict=UNTRACKABLE)
                e.index = row.index
                raise e
            row.summary = _summary(row.kind, row.tool, row.revert)
            (made if row.new else changed).append((row, text))
        if not (made or changed or dropped or closed):
            return {}
        if dropped:
            self.conn.execute(f"DELETE FROM agent_changes WHERE id IN ({', '.join('?' * len(dropped))})", dropped)
        self.conn.executemany(
            "INSERT INTO agent_changes (id, account, source, token_id, agent, at, tool, kind, block_id, page_id, "
            "summary, revert) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [(r.id, r.account, r.source, "", r.agent, r.at, r.tool, r.kind, r.block_id, self.page_id, r.summary, text)
             for r, text in made])
        self.conn.executemany("UPDATE agent_changes SET revert = ?, summary = ? WHERE id = ?",
                              [(text, r.summary, r.id) for r, text in changed])
        _close(self.conn, closed, self.now)
        if made:
            self._prune()
        return {"rows": self._wire([r for r, _ in made + changed]), "dropped": dropped, "closed": closed,
                "made": [r.id for r, _ in made]}

    def _prune(self) -> None:
        """The author's decided rows past KEEP_PER_PERSON or KEEP_DAYS go."""
        cutoff = format_stamp(self.start - timedelta(days=KEEP_DAYS))
        mine = "account = ? AND source = ? AND token_id = ''"
        self.conn.execute(f"DELETE FROM agent_changes WHERE {mine} AND at < ? AND NOT ({_OPEN})",
                          (self.account, PERSON, cutoff))
        self.conn.execute(f"DELETE FROM agent_changes WHERE {mine} AND NOT ({_OPEN}) AND id NOT IN (SELECT id FROM "
                          f"agent_changes WHERE {mine} AND NOT ({_OPEN}) ORDER BY at DESC LIMIT ?)",
                          (self.account, PERSON, self.account, PERSON, KEEP_PER_PERSON))

    def _wire(self, rows: list) -> list:
        return wire_rows([
            {"id": r.id, "at": r.at, "tool": r.tool, "kind": r.kind, "block_id": r.block_id, "page_id": self.page_id,
             "summary": r.summary, "revert": r.revert, "agent": _loads(r.agent), "source": r.source, "state": OPEN,
             "account": r.account} for r in rows])


def _close(conn, closed: dict, now: str) -> None:
    """The rows ``closed`` (``{id: KEPT | UNDONE}``) decided as of ``now``."""
    for state, column in ((KEPT, "kept_at"), (UNDONE, "undone_at")):
        ids = [i for i, s in closed.items() if s == state]
        if ids:
            conn.execute(f"UPDATE agent_changes SET {column} = ? WHERE id IN ({', '.join('?' * len(ids))})",
                         (now, *ids))


def track(conn, *, person, page_id: str, steps: list[dict], now: str, also: str = "") -> dict:
    """A Reviewing person's steps on the page (gamma/ops.py ``_Batch``)
    journaled as their suggestions on the batch's connection ``conn``, in
    its transaction (the module doc): ``{rows, dropped, closed, made}``, {}
    for no steps or nothing journaled. ``also``: the page a move brought a
    block from, whose open rows a step may fold into too. Raises
    ``OpError`` (403 ``UNTRACKABLE``, the op's index) for a change too large
    to keep as one."""
    if not steps:
        return {}
    journal = _Journal(conn, person.account, page_id, now, also)
    for step in steps:
        journal.step(step)
    return journal.flush()


def settle(conn, *, person, page_id: str, typed=(), deleted=(), inserted=(), joined=(), now: str) -> dict:
    """A batch on the page that is no one's suggestion (an Editing
    person's, ``person``; an agent's, a machine's or a revert's, None), on
    its connection, closing what it makes moot (the module doc): the open
    rows on a block it deleted (``deleted``) and did not insert again
    (``inserted``) as undone, as kept on one it joined into another
    (``joined``, a ``merge``); an open deletion whose top it inserted again
    as undone; and the open rows made for the person on a block whose text
    they wrote (``typed``) as kept. A deletion row is closed only so.
    ``{rows: [], dropped: [], closed, made: []}``, or {} when none closed."""
    gone = set(deleted) - set(inserted)
    back = sorted(set(inserted))
    if not (typed or gone or back):
        return {}
    closed = {}
    if gone:
        for change, block in conn.execute(
                f"SELECT id, block_id FROM agent_changes WHERE page_id = ? AND {_OPEN} AND kind != 'delete' "
                "AND block_id IN (SELECT value FROM json_each(?))", (page_id, json.dumps(sorted(gone)))):
            closed[change] = KEPT if block in joined else UNDONE
    if back:
        for (change,) in conn.execute(
                f"SELECT id FROM agent_changes WHERE page_id = ? AND {_OPEN} AND kind = 'delete' "
                "AND block_id IN (SELECT value FROM json_each(?))", (page_id, json.dumps(back))):
            closed[change] = UNDONE
    if person is not None and typed:
        for row in _Journal(conn, person.account, page_id, now).rows:
            if row.id not in closed and row.kind != "delete" and row.account == person.account \
                    and any(row.covers(b) for b in typed):
                closed[row.id] = KEPT
    if not closed:
        return {}
    _close(conn, closed, now)
    return {"rows": [], "dropped": [], "closed": closed, "made": []}


def close_deleted(ws: str, page_id: str, block_ids) -> dict:
    """An agent's deletion on the page that stands (journaled kept, or not
    journaled at all; gamma/ai_tools/registry.py, once ``record`` ran): the
    open rows on the blocks it took (``block_ids``, its revert record's)
    that are still gone closed as undone, as ``settle`` closes a deletion's,
    and the page's watchers nudged. A deletion journaled as a suggestion
    leaves them open: its row covers them until someone decides it.
    ``{id: UNDONE}`` of the rows closed."""
    ids = sorted({i for i in block_ids if isinstance(i, str) and i})
    if not ids:
        return {}
    with connect_pages_db(ws) as conn:
        write_lock(conn)
        gone = [r[0] for r in conn.execute("SELECT value FROM json_each(?) j WHERE NOT EXISTS "
                                           "(SELECT 1 FROM unified_blocks b WHERE b.id = j.value)", (json.dumps(ids),))]
        changes = settle(conn, person=None, page_id=page_id, deleted=gone, now=page_now()) if gone else {}
        conn.commit()
    if changes:
        nudge("", ws, page_id)
    return changes.get("closed", {})


def carry(conn, ids, src: str, dst: str) -> int:
    """The open rows on the blocks ``ids``, which moved from page ``src`` to
    ``dst`` (``ops.move_across_pages``), moved to ``dst`` with them, in the
    caller's transaction: how many."""
    return conn.execute(f"UPDATE agent_changes SET page_id = ? WHERE page_id = ? AND {_OPEN} "
                        "AND block_id IN (SELECT value FROM json_each(?))", (dst, src, json.dumps(list(ids)))).rowcount
