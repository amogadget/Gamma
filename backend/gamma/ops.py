"""Block operations — THE write path for a page's blocks.

A page's notes change through small, typed operations rather than a whole-
tree replace, so several clients (two browsers of one account, share editors)
can edit one page at once and only the touched rows move:

- ``set {id, content?, base?, props?, base_props?, quiet?}`` — ``content``
  replaces the text; with ``base`` (the text the client's change was
  computed from) it is applied as a patch when the block changed
  meanwhile, so two people editing different spans of one block both keep
  their edit (gamma/textmerge.py; the applied op carries the merged text).
  ``props`` is a PATCH (``{key: value | null}``, null deletes), so
  unrelated properties never conflict (Figma's property-level rule).
  ``base_props`` holds the values the patch was computed from; an ink
  group's new ``ink_url`` whose base is not the stored one is merged into
  the stored drawing by stroke (``gamma/ink.py`` ``merge_ink``, the applied
  op names the merged file), so two people drawing in one group both keep
  their strokes, and a text box's ``text_box`` or a picture's ``picture``
  is merged key by key (``PLACED_KEYS``: ``gamma/text_box.py``
  ``merge_text_box``, ``gamma/picture.py`` ``merge_picture``; the applied
  op carries the merged value), so one person's move survives another's
  typing or crop. Other keys stay last-writer-wins.
- ``insert {id, parent, position?, content, props}`` — the client mints the
  id and the fractional position; a position that collides with a sibling is
  re-keyed here and the applied op carries the final value. Re-inserting a
  known id of the page (a retried batch, a client re-sending a block it
  thought lost) is create-if-absent: the block stays as it is and the
  applied op echoes it, so a newer edit or move someone made is never undone.
- ``move {id, parent, position?}`` — cycle-checked, same collision rule.
- ``delete {id}`` — the subtree.
- ``merge {id, into, marker?}`` — block ``id`` joined to the end of ``into``:
  the two texts as they are now, ``id``'s without a leading ``marker`` (the
  list or heading marker it had), its children as they are now under
  ``into``, ``id`` gone. One op holds through a race where a set and a
  delete lose text: of two merges the later joins what the earlier stored,
  or is refused and its block stays. Logged and fanned out as the moves, the
  set and the delete it came to, so the log, a catch-up and a mirror know no
  fifth op.

Every touched block (and every insert parent) must be inside the page; the
page root may only be ``set`` (a share editor: content only — rename — never
its properties), never moved or deleted. A page's filing
(``properties.folders`` / ``labels``) must be a list of block ids; it is
stored as given, an id of a block this copy does not have included — a
mirror's page may name a folder its tree has not brought yet, a published
page folders the share host never sees — and every reader passes such an id
by (gamma/blocks_store.py ``filing``).

A work folder's files and folders are held to the work-folder rule
(gamma/work_folders/filing.py; docs/dev/work_folders.md "The op rule"), by
the writer the batch's op client names: the mirror (``sync``) passes it,
the vault (``disk``) is held to the shape a file keeps, its mark to no
folder of a clone or a Zotero-linked workspace nor inside or around another
work folder (``mark_rule``), anyone else is a person. A person changes no file's stamps, document or directory (a note
of a work folder that pulls follows: its title and directory move its
file), files no page of the library in a work folder, and changes no
folder inside one (its directories follow the disk); trashing and restoring
a file, and deleting a folder, go by the same rule (``trash_page``,
``restore_page``, ``tree_deletion``). A refusal is a 403 with the conflict
``LOCKED``, so a client drops that op alone. A page root's ``set`` the
vault or the mirror marks ``quiet`` leaves the page's ``updated_at``: a
vault stamping its pages never reorders anyone's recent pages.

The folder and label trees are pseudo-pages to this path
(gamma/blocks_store.py ``TREES``): a batch may name ``folders`` or
``labels`` as its page and touches the blocks under it — a folder's rename
is one ``set`` of its content, a move (or a reorder) one ``move``, a new
folder one ``insert``; labels stay flat (their parent is always
``labels``). The reserved row itself is never set, moved or deleted. A
pseudo-page has its op log, its room and its row of the change log like
any page, so the home view and a mirror follow it as they follow a page.

Only touched rows get ``updated_at``; the page is touched once per batch
(``touch_page``: the root's stamp — home-feed order — and the workspace
change log's next seq). One batch is one transaction — the notes index
follows the touched rows in it (db.BLOCK_FTS_SCHEMA's triggers) — and one
row of the per-page op log (``page_ops``, ``seq`` counting up per page) —
live clients follow the log over the page's websocket (gamma/collab.py), a
reconnecting one reads it back with ``ops_since``. A batch refused because
someone else changed the page meanwhile (the block is gone, lives in another
page now, or the move would make a cycle) says so in ``OpError.conflict``,
with the op's index, so a client can drop that op and send the rest.

A client names each batch (``batch``, the same id on every retry of it),
and the batch's log row keeps the name (``batch_id``) with the writer's
caret as stored (``cursor``): a retry finds that row under the write lock
and gets the same answer instead of applying twice, across restarts. A
retry whose row was pruned from the log is applied again.

``ws`` everywhere below is the workspace id (docs/dev/workspaces.md),
``actor`` who makes the change (an account's id, or a writer's label —
gamma/auth.py ``actor_of``). Server-side writers (the block endpoints, AI
tools, page rename/attach, metadata) go through ``apply_ops`` too, so
everything a page's viewers see comes from one code path and one log.

A batch a person sends from their own session names them (``Person``,
``auth.person_of``: the ops route and the block routes; no machine, agent,
token or share link is one). A page they set to Reading refuses it
(``page_reading.PageReading``) but for filing the page, folding its
notes and a recording's saves; in Reviewing each change of a block of the
page is journaled, in the batch's transaction, as their suggestion. Every
other batch (theirs in Editing, an agent's, a machine's) settles the
suggestions its writes make moot in the same transaction
(gamma/change_tracking.py).
"""

import json
import math
import re
from dataclasses import dataclass
from datetime import timedelta
from typing import Annotated, Literal, Union

from fastapi import HTTPException
from fractional_indexing import BASE_62_DIGITS, FIError, generate_key_between, validate_order_key
from pydantic import BaseModel, Field, model_validator

from . import collab, comments, inbox, mentions, page_reading, storage, textmerge, upload_gc
from . import ink as inkmod
from .auth import DISK_CLIENT, ZOTERO_CLIENT
from .picture import merge_picture, normalize_picture, resend_picture
from .text_box import merge_text_box, normalize_text_box
from .blocks_store import (
    BLOCK_COLUMNS, FOLDERS, LABELS, MAX_PAGE_DEPTH, PARENT_PAGE, TRASH, TREES, block_kind, block_to_dict,
    delete_subtree, ensure_reserved, fetch_subtree, filing, filing_ids, folder_inserts, free_position, is_file,
    is_op_page, label_inserts, last_child_position, load_props, move_subtree_to_page, page_descendants,
    page_for_file, page_root_id, subtree_refs, touch_page, trashed_page, valid_block_id, valid_parent_value,
    write_lock)
from .db import connect_pages_db, format_stamp, page_now, parse_stamp
from .documents.model import document_props, own_hash, page_document
from .logbuf import log
from .search import index as text_index
from .storage import content_digest, store_file, upload_refs
from .work_folders import elsewhere, filing as work_filing, marks
from .work_folders.library import STAMPS, work_folder_of

SYNC_CLIENT = "sync"  # the mirror's own writes, here and on its remote (sync_engine.CLIENT reads it)
# The batches that make no one follow the page (blocks_store.follow_page):
# an offline copy's, a Zotero link's and a synced vault's (typed elsewhere),
# and the paper-metadata worker's (routers/metadata.py, no one's keystrokes).
UNFOLLOWED = (SYNC_CLIENT, ZOTERO_CLIENT, DISK_CLIENT, "meta")
MAX_OPS = 500
MAX_PLAN_OPS = 50 * MAX_OPS   # a synced vault's plan, one transaction (``commit_plan``)
MAX_CONTENT = 200_000
# The log per page is bounded three ways — a set logs the block's whole
# text, so typing in one long block would otherwise keep KEEP_OPS copies of
# it. The newest row always stays (seq continues from it).
KEEP_OPS = 300                # rows
KEEP_OPS_HOURS = 24           # age
KEEP_OPS_BYTES = 2_000_000    # payload
PRUNE_EVERY = 16     # prune check cadence (every Nth seq, or a batch over its share of the bytes)
# A catch-up (ops_since) longer than this is answered "reload the tree"
# (410) instead: refetching the page is cheaper than replaying it.
CATCHUP_MAX_BATCHES = 200
CATCHUP_MAX_BYTES = 1_000_000
# A deleted block's agent stamp is kept this long for an undo to bring it
# back with (``_Batch.keep_stamps``, pages.db ``agent_stamps``).
STAMP_KEEP_DAYS = 7
_SURROGATE = re.compile(r"[\ud800-\udfff]")
# The properties that place an object on a page, each with its module's
# normaliser and merge: a text box's ``text_box`` (gamma/text_box.py) and a
# picture's ``picture`` (gamma/picture.py). Every change sends one whole, so
# a ``set`` whose ``base_props`` names the value it was changed from is
# merged key by key into the value stored now. The mirror's diff and resend
# (gamma/sync_tree.py, sync_engine.py) read the same table, and the client
# its twin (frontend/src/shared/model/blockOps.js PLACED).
PLACED_KEYS = {"text_box": (normalize_text_box, merge_text_box), "picture": (normalize_picture, merge_picture)}
# An ink group's drawing and what is derived from it (gamma/ink.py): they
# change together, so a mirror's resend sends them together and a person's
# change is journaled with all three (gamma/change_tracking.py).
INK_KEYS = ("ink_url", "ink_strokes", "pdf_position")
# The properties a person's change is never journaled for: a fold
# (``collapsed``, a view choice), a new object's stamp no one sees (``t0``)
# and a recording's own state (``recording``: its segments, written by the
# recorder as they are uploaded, gamma/recording.py). A set of these alone
# also passes on a page its writer set to Reading, so a recording under
# way keeps saving.
UNTRACKED_PROPS = frozenset({"collapsed", "t0", "recording"})
# What a page's root may still be set to on a page its writer set to Reading
# (gamma/page_reading.py), by the library: its filing, its pin and a work
# folder's file put in the library or taken out.
READING_FILING = frozenset({FOLDERS, LABELS, PARENT_PAGE, "pinned", "library"})
# The op client of the agents' writes (gamma/ai_tools/): a deletion of
# theirs is a suggestion in Reviewing, so the registry closes what it makes
# moot once it is journaled kept (change_tracking.close_deleted).
AGENT_CLIENT = "ai"

# Conflict codes: the page changed under the batch, so an op no longer applies.
MISSING = "missing"  # the block or the parent is gone
MOVED = "moved"      # it lives in another page now
CYCLE = "cycle"      # the move would put a block inside itself
STALE = "stale"      # the page moved past the seq a plan was made at (``commit_plan``)
LOCKED = "locked"    # a work folder's file or directory is its vault's (gamma/work_folders/filing.py)
UNTRACKABLE = "untrackable"  # a person's change too large to journal as a suggestion (gamma/change_tracking.py)

# What the vault adds to the stamps of a page it sends to Recently deleted:
# its file was deleted or untracked, so only the file brings it back.
DELETED_BY_VAULT = "deleted_by_vault"
TRASH_STAMPS = ("deleted_at", "deleted_by", "deleted_with", DELETED_BY_VAULT)
# The root keys the work-folder rule reads a page's patch for (``_Batch.work_patch``)
_WORK_KEYS = (*STAMPS, FOLDERS, PARENT_PAGE, "doc")


class OpError(Exception):
    """A refused batch. ``missing``: the unknown block or parent id behind a
    404, so a client that holds that block can send it again as an insert.
    ``conflict`` (MISSING / MOVED / CYCLE / STALE): refused because someone else
    changed the page meanwhile, not because the batch is malformed; LOCKED,
    a 403: the work-folder rule refuses that op (its words in ``detail``), so
    a client drops it alone and sends the rest, as for the others;
    UNTRACKABLE, a 403: a person's change in Reviewing too large to keep as
    a suggestion (gamma/change_tracking.py), dropped alone the same way.
    ``index`` is the refused op's place in the batch."""

    def __init__(self, status: int, detail: str, missing: str = "", conflict: str = ""):
        super().__init__(detail)
        self.status = status
        self.detail = detail
        self.missing = missing
        self.conflict = conflict
        self.index: int | None = None


def locked(refused: work_filing.Refused) -> OpError:
    """The work-folder rule's refusal as the op path answers it: a 403 with
    the ``LOCKED`` conflict, never a 409 (the ops route retries a 409, and a
    refusal without a conflict drops a collab batch whole)."""
    return OpError(403, refused.detail, conflict=LOCKED)


@dataclass(frozen=True)
class Person:
    """The person a batch is from: an account writing from its own session
    (``auth.person_of``; never a machine, an agent, a token or a share
    link). ``tracked``: the account was Reviewing when the request came, so
    the batch's changes are journaled as its suggestions
    (gamma/change_tracking.py); else it is Editing, and its writes settle
    the suggestions they make moot. A page the account set to Reading
    refuses its batches (``page_reading.PageReading``) but for filing and
    folds (``READING_FILING``)."""
    account: str   # users.id
    tracked: bool  # agent_changes.reviewing(account) when the request came


def placed_again(key, mine, base, now):
    """A change ``base`` → ``mine`` of a placed object (a text box's
    ``text_box``, a picture's ``picture``, the property ``key``) against
    the value ``now`` stored: the value to write (``now`` with the keys of
    ours it still shows as they were), None when it shows each of them as
    ours or changed since, False when one of them is no such object (the
    plain rule). A picture's frame goes as merge_picture merges it, its
    size key by key and its centre as one (picture.py ``resend_picture``).
    What a mirror's push sends again (gamma/sync_engine.py ``_unlanded``)
    and a Reject of a person's frame change writes back
    (gamma/ai_revert.py ``_plan_props``)."""
    if key == "picture":
        return resend_picture(mine, base, now)
    normalize, _merge = PLACED_KEYS[key]
    m, b, n = normalize(mine), normalize(base), normalize(now)
    if m is None or b is None or n is None:
        return False
    pending = {k: v for k, v in m.items() if v != b[k] and n[k] == b[k]}
    return {**n, **pending} if pending else None


def merged_ink(ws: str, new, base, now: str, base_ids=None):
    """The ink group's drawing a write of the file ``new`` (``""``: the
    drawing erased), made from the file ``base``, stores over the file
    ``now`` when they differ: the writer's change merged into the stored
    drawing stroke by stroke (gamma/ink.py ``merge_ink``), as
    ``(url, the InkFile, the merge's report)``; the url is "" when an
    erased drawing's merge leaves nothing. ``base_ids`` (the base file's
    stroke ids as the writer loaded it) lets a base that is gone merge by
    deletions instead of a blind union. None when there is nothing to
    merge (``now`` is the base or the new file), a file cannot be read, the
    result cannot be stored, or it is over the file budgets: the write
    goes as sent. A merged file is written only when it is new; one stored
    already stays (the purge deletes only under the write lock its caller
    holds, so it is still there when the caller commits the reference)."""
    if not (isinstance(new, str) and isinstance(base, str)) or not (new or base) or now in (base, new) or not ws:
        return None
    stored = storage.files(ws)
    ours = inkmod.read_upload(stored, new) if new else None
    theirs = inkmod.read_upload(stored, now) if now else None
    base_file = inkmod.read_upload(stored, base) if base else None
    if (new and ours is None) or (now and theirs is None):
        return None
    space = next((f.space for f in (ours, base_file, theirs) if f is not None), None)
    if space is None:
        return None

    def empty():
        return inkmod.InkFile(format=inkmod.FORMAT, version=inkmod.VERSION, space=space, strokes=[])

    ours = ours or empty()
    ids = [i for i in base_ids if isinstance(i, str)] if isinstance(base_ids, list) else None
    try:
        result = inkmod.merge_ink(base_file if base else empty(), ours, theirs or empty(), ids)
    except ValueError:
        return None
    merged = result.ink
    if merged is ours and new:
        url = new
    elif merged is theirs:
        url = now
    elif not merged.strokes and not new:
        url = ""
    else:
        data = inkmod.dumps(merged)
        name = f"{content_digest(data)}.ink"
        if not stored(name):
            try:
                store_file(ws, data, ".ink")
            except Exception as e:  # noqa: BLE001 — storage full: the writer's file as sent
                log.warning(f"[ops] ink merge in {ws} not stored: {e}")
                return None
        url = f"/api/uploads/{name}"
    return url, merged, result.report()


def _work_rule(rule, conn, props: dict, writer: str, memo: dict | None = None):
    """``rule`` (filing.may_trash or may_restore) on a page's ``props`` for
    ``writer``, its answer; the folder tree is read only for a work
    folder's file, and once per ``memo`` (a call over many pages). A
    refusal raises ``locked``."""
    if not work_folder_of(props):
        return props
    memo = {} if memo is None else memo
    if "tree" not in memo:
        memo["tree"] = marks.Tree.read(conn)
    try:
        return rule(memo["tree"], props, writer)
    except work_filing.Refused as e:
        raise locked(e) from None


def storable(value, *, finite: bool = True):
    """``value`` with every lone UTF-16 surrogate in its strings (dict keys
    and nested values too) replaced by U+FFFD. A browser can send half an
    emoji ("\\ud83d" in JSON); SQLite cannot encode it, so one such string
    would fail its whole batch on every retry. A number that is not finite
    is refused, OpError(400): Python's JSON reader takes a bare ``NaN`` or
    ``Infinity`` (and ``1e999``), which would be stored and which no JSON
    answer can carry back. ``finite=False`` lets one through, for the tree
    reads that send a stored one as null (gamma/json_response.py)."""
    if isinstance(value, str):
        if not _SURROGATE.search(value):
            return value
        # a high + low half that arrived as two escapes become the one character
        return value.encode("utf-16", "surrogatepass").decode("utf-16", "replace")
    if isinstance(value, dict):
        return {storable(k, finite=finite): storable(v, finite=finite) for k, v in value.items()}
    if isinstance(value, list):
        return [storable(v, finite=finite) for v in value]
    if finite and isinstance(value, float) and not math.isfinite(value):
        raise OpError(400, f"not a finite number: {json.dumps(value)}")
    return value


class StorableBody(BaseModel):
    """A request body whose strings are made ``storable`` as it is parsed:
    half an emoji becomes U+FFFD before it can reach SQLite (or a JSON
    answer, which cannot encode it either), and a NaN or an infinity is
    refused with the op batch's 400 and wording rather than a 422."""

    @model_validator(mode="before")
    @classmethod
    def _storable(cls, data):
        try:
            return storable(data)
        except OpError as e:  # not a ValueError, so pydantic passes the 400 on as it is
            raise HTTPException(status_code=e.status, detail=e.detail) from None


class SetOp(BaseModel):
    op: Literal["set"]
    id: str
    content: str | None = None
    base: str | None = None  # the text `content` was edited from (three-way merge)
    props: dict | None = None
    base_props: dict | None = None  # the values `props` was computed from (an ink group's, a text box's merge)
    base_ids: list[str] | None = None  # an ink merge: the base file's stroke ids, for a base that is gone
    quiet: bool | None = None  # the vault's or the mirror's stamp of a page root: its updated_at stays


class InsertOp(BaseModel):
    op: Literal["insert"]
    id: str
    parent: str
    position: str | None = None
    content: str = ""
    props: dict = Field(default_factory=dict)


class MoveOp(BaseModel):
    op: Literal["move"]
    id: str
    parent: str
    position: str | None = None


class DeleteOp(BaseModel):
    op: Literal["delete"]
    id: str


class MergeOp(BaseModel):
    op: Literal["merge"]
    id: str
    into: str
    marker: str = ""  # what the block's text loses at its start, when it still starts with it
    base: str | None = None  # the text `into` had when it was joined: the client's, for a rescue (never read here)


Op = Annotated[Union[SetOp, InsertOp, MoveOp, DeleteOp, MergeOp], Field(discriminator="op")]


class CursorState(BaseModel):
    """The writer's caret at the moment it sent the batch (see collab.py)."""
    block: str = ""
    anchor: int = -1
    head: int = -1


class OpsRequest(BaseModel):
    client: str = ""
    batch: str = ""  # the client's id for this batch, the same on every retry of it
    ops: list[Op]
    cursor: CursorState | None = None


def order_key_error(key) -> str:
    """Why ``key`` is no sibling position fractional-indexing could have
    minted, "" when it is one (tests/shared/fractionalkeys.json holds the
    client's library to the same keys). The library fails on an empty key
    with an IndexError rather than its FIError, so an empty key, or one that
    is no string, is answered before the library reads it. Neither library
    checks a key's digits, and the server's next key beside one
    outside the base-62 alphabet fails with a ValueError, so such a key is
    refused here too."""
    if not isinstance(key, str) or not key:
        return "invalid order key: empty"
    if any(ch not in BASE_62_DIGITS for ch in key):
        return "invalid order key: a character outside the base-62 alphabet"
    try:
        validate_order_key(key)
    except FIError as e:
        return str(e)
    return ""


class PlanRequest(BaseModel):
    """A synced vault's plan (``commit_plan``): its ops, any number up to
    ``MAX_PLAN_OPS``, made against the page at ``seq``."""
    client: str = ""
    batch: str = ""
    seq: int
    ops: list[Op] = Field(max_length=MAX_PLAN_OPS)


def props_patch(old: dict, new: dict) -> dict:
    """The ``set.props`` patch turning ``old`` into ``new`` (keys gone from
    ``new`` become null). Lets writers that compute a full property dict
    express it as an op."""
    patch = {k: v for k, v in new.items() if old.get(k) != v or k not in old}
    for k in old:
        if k not in new:
            patch[k] = None
    return patch


class _Batch:
    """One apply_ops call: the page, the timestamp, an ancestry cache."""

    def __init__(self, conn, page_id: str, now: str, share_scoped: bool, cursor: dict | None = None,
                 merges: dict | None = None, client: str = "", person: Person | None = None):
        self.conn = conn
        # who writes, by the op client (gamma/work_folders/filing.py): the mirror, the vault or a person
        self.writer = work_filing.writer_of(client)
        self.mirror = self.writer == "mirror"  # an offline copy's own batch: a merged parent cycle is stored
        self._work_tree: marks.Tree | None = None  # the folder tree as the work-folder rule reads it
        self.quiet = 0  # the quiet root sets among the ops (``set``)
        self.ws = getattr(conn, "ws", "")  # the workspace whose files an ink merge reads
        self.page_id = page_id
        self.tree = page_id in TREES  # a batch on the folder or label tree
        self.now = now
        self.share_scoped = share_scoped
        self.cursor = cursor  # the writer's caret, remapped when its block's text is merged
        self.merges = {} if merges is None else merges  # text merges by their texts (``_merged``)
        self._page_of: dict[str, str | None] = {page_id: page_id}
        self.applied: list[dict] = []
        self.ink_conflicts: dict[str, dict] = {}  # each ink merge's {clean, lost_ours, returned}, by block
        self.deleted: list[str] = []
        self.inserted: list[str] = []  # the blocks a real insert made (not a create-if-absent echo)
        self.joined: set[str] = set()  # the blocks a merge joined into another
        # upload names the ops stopped / started referencing (gamma/upload_gc.py)
        self.dropped: set[str] = set()
        self.added: set[str] = set()
        self.doc_deleted = False  # a deleted block carried a PDF (a doc, or a highlight's doc_id)
        self.chats_filed: dict[str, str] = {}  # folder chats a tree delete filed into the library's history
        # block id → (the people its text named before the batch, and names now), for the Inbox
        self.people: dict[str, tuple[set, set]] = {}
        self.texts: dict[str, str] = {}  # and the text now
        # A person's batch (gamma/change_tracking.py): Reviewing journals each
        # change of a block of the page as a step, with its before and after,
        # at the index of the op it came from; Editing keeps the blocks
        # whose text it changed, for the suggestions that makes moot (every
        # other batch closes those its deletions and inserts make moot).
        self.person = person
        self.tracked = bool(person and person.tracked and not self.tree)
        self.steps: list[dict] = []
        self.typed: set[str] = set()
        self.index = 0  # the op being applied

    def note_mentions(self, block_id: str, old: str, new: str) -> None:
        """A block's text went from ``old`` to ``new`` (``""`` for a block
        inserted or deleted): the people each names, kept for the Inbox
        (``mention_changes``). The folder and label trees mention no one."""
        if self.tree:
            return
        before, after = mentions.people_in(old), mentions.people_in(new)
        if block_id in self.people:
            before = self.people[block_id][0]
        elif not (before or after):
            return
        self.people[block_id] = (before, after)
        self.texts[block_id] = new

    def mention_changes(self) -> dict:
        """The batch's mentions diffed whole, so a name that moves from one
        note to another (a split before ``@name``, a join) is no new one:
        ``mentions_added`` (``[{block_id, users, text}]``, a block's text
        gained people no text of the batch lost), ``mentions_moved``
        (``[{user, from, to}]``, a person some texts lost and the ``to``
        block's gained) and ``mentions_dropped`` (``[{block_id, users}]``,
        a text still there that names people no more whom no text gained;
        a deleted block's are left to the Inbox's settle)."""
        gained = {b: after - before for b, (before, after) in self.people.items() if after - before}
        lost = {b: before - after for b, (before, after) in self.people.items() if before - after}
        every_gained = set().union(*gained.values()) if gained else set()
        every_lost = set().union(*lost.values()) if lost else set()
        gone = set(self.deleted)
        return {
            "mentions_added": [{"block_id": b, "users": sorted(users - every_lost), "text": self.texts[b]}
                               for b, users in gained.items() if users - every_lost],
            "mentions_moved": [{"user": u, "from": sorted(b for b, users in lost.items() if u in users),
                                "to": next(b for b, users in gained.items() if u in users)}
                               for u in sorted(every_gained & every_lost)],
            "mentions_dropped": [{"block_id": b, "users": sorted(users - every_gained)}
                                 for b, users in lost.items() if b not in gone and users - every_gained]}

    def refs_changed(self, old: set, new: set) -> None:
        self.dropped |= old - new
        self.added |= new - old

    def page_of(self, block_id: str) -> str | None:
        """The page a block lives in: its ``page_id`` — ``TRASH`` for one in
        Recently deleted (no batch reaches it), '' for a reserved row, None
        for an unknown block. Memoized per batch."""
        if block_id not in self._page_of:
            row = self.conn.execute(
                "SELECT b.page_id, p.parent_id FROM unified_blocks b "
                "LEFT JOIN unified_blocks p ON p.id = b.page_id WHERE b.id = ?", (block_id,)).fetchone()
            self._page_of[block_id] = None if not row else TRASH if row[1] == TRASH else row[0]
        return self._page_of[block_id]

    def require_in_page(self, block_id: str, what: str = "block") -> None:
        page = self.page_of(block_id)
        if page is None:
            raise OpError(404, f"no such {what}: {block_id}", missing=block_id, conflict=MISSING)
        if page != self.page_id:
            raise OpError(403, f"{what} {block_id} is outside this page", conflict=MOVED)

    def free_position(self, parent: str, position: str | None, block_id: str) -> str:
        if position is not None and (why := order_key_error(position)):
            raise OpError(400, f"invalid position: {why}")
        return free_position(self.conn, parent, position, block_id)

    def check_parent(self, parent: str, block_id: str | None) -> None:
        if parent == "root":
            raise OpError(403, "ops never create or move pages")
        if self.page_id == LABELS and parent != LABELS:
            raise OpError(400, "labels do not nest")
        self.require_in_page(parent, "parent")
        if block_id and (parent == block_id
                         or parent in {r[0] for r in fetch_subtree(self.conn, block_id)}):
            raise OpError(400, "cannot move a block into its own subtree", conflict=CYCLE)

    # --- the work-folder rule (gamma/work_folders/filing.py) -----------------

    def work_tree(self) -> marks.Tree:
        """The folder tree, read once a batch and only when a rule asks."""
        if self._work_tree is None:
            self._work_tree = marks.Tree.read(self.conn)
        return self._work_tree

    def tree_rule(self, op: dict) -> None:
        """A person's op on the folder tree, held to the work-folder rule
        (``filing.tree_op``: inside a work folder the tree is the disk's),
        and a vault's mark to ``mark_rule``. A move, an insert or a delete
        changes the tree the next op is judged by (W moved under a folder
        that the batch then deletes), so the tree is read again after one."""
        if self.page_id != FOLDERS:
            return
        if self.writer == "person":
            try:
                work_filing.tree_op(self.work_tree(), op, self.writer)
            except work_filing.Refused as e:
                raise locked(e) from None
        elif self.writer == "vault":
            self.mark_rule(op)
        if op["op"] != "set":
            self._work_tree = None

    def mark_rule(self, op: dict) -> None:
        """A vault's ``set`` or ``insert`` of a folder that carries a mark
        (``props.vault`` not null; taking one off always passes), refused
        403 ``locked`` with why: in a clone or a Zotero-linked workspace,
        which write it too (``elsewhere.kept_elsewhere``; a computer of
        another server is not asked there), and for a folder inside another
        work folder or around one, which would split a work folder or have
        two vaults keep one (W(f) is the nearest mark)."""
        props = op.get("props")
        if op["op"] not in ("set", "insert") or not isinstance(props, dict) or props.get("vault") is None:
            return
        refusal = elsewhere.kept_elsewhere(self.ws) if self.ws else ""
        if refusal:
            raise OpError(403, refusal, conflict=LOCKED)
        tree, folder = self.work_tree(), op.get("id")
        parent = op.get("parent") if op["op"] == "insert" else tree.parent.get(folder)
        below = tree.subtree(folder)
        if tree.work_of(parent) or any(w != folder and w in below for w in tree.roots()):
            raise OpError(403, "A synced folder is never inside another synced folder, nor around one.", conflict=LOCKED)

    def work_patch(self, page_id: str, before: dict, patch: dict | None, content: str | None) -> dict | None:
        """A page root's ``set`` held to the work-folder rule
        (``filing.root_patch``): ``patch`` as stored (clearing ``library``
        drops the library folders), or ``locked``. ``before``: the page's
        properties; ``content``: its new title, None when it stays. Passed
        by for the mirror, and for a write that touches no stamp, filing,
        parent or document and no file's title. A person who puts a file in
        the library does so only while its bytes are stored here and no
        other library page owns them (one page per library document)."""
        if self.mirror or not ((patch and any(key in patch for key in _WORK_KEYS))
                               or (content is not None and work_folder_of(before))):
            return patch
        try:
            out = work_filing.root_patch(self.work_tree(), before, patch, content, self.writer,
                                         target_is_file=is_file(self.conn, (patch or {}).get(PARENT_PAGE)))
        except work_filing.Refused as e:
            raise locked(e) from None
        if self.writer == "person" and (out or {}).get("library") is True and before.get("library") is not True:
            view = page_document(before)
            if view is not None and view["file"] and self.ws and not storage.exists(self.ws, view["file"]):
                raise OpError(403, "Its bytes are on another computer.", conflict=LOCKED)
            held = page_for_file(self.conn, own_hash(view), view["ext"], "id, content") if view is not None else None
            if held and held[0] != page_id:
                raise OpError(403, f"Already in the library as “{held[1] or 'Untitled'}”.", conflict=LOCKED)
        return out

    # --- the five ops --------------------------------------------------------

    def set(self, op: dict) -> None:
        block_id = op["id"]
        row = self.conn.execute(
            "SELECT content, properties FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()
        if not row:
            raise OpError(404, f"no such block: {block_id}", missing=block_id, conflict=MISSING)
        self.require_in_page(block_id)
        content, patch = op.get("content"), op.get("props")
        # a stamp of the vault's or the mirror's on a page root leaves its updated_at (the recents' order)
        quiet = op.get("quiet") is True and block_id == self.page_id and self.writer != "person"
        self.quiet += quiet
        if content is None and patch is None:
            return
        if block_id == self.page_id and self.tree:
            raise OpError(403, f"the reserved row {block_id!r} cannot be changed")
        renamed = content if content != (row[0] or "") else None
        if self.tree:
            self.tree_rule({"op": "set", "id": block_id, "content": renamed, "props": patch})
        if patch and block_id == self.page_id and self.share_scoped:
            raise OpError(403, "share editors cannot change page settings")
        props = json.loads(row[1] or "{}")
        if patch and block_id == self.page_id:
            patch = _parent_patch(self.conn, block_id, _filing_patch(patch), check_chain=not self.mirror)
        if block_id == self.page_id:
            patch = self.work_patch(block_id, props, patch, renamed)
        if content is not None and len(content) > MAX_CONTENT:
            raise OpError(413, "content too long")
        if content is not None and op.get("base") is not None:
            content = _merged(self.merges, block_id, op["base"], content, row[0] or "", self.cursor)
        if patch:
            patch = _document_patch(patch)
        base_props = op.get("base_props")
        if patch and base_props:
            patch = self.merge_ink(block_id, props, patch, base_props, op.get("base_ids"))
            for key, (_normalize, merge) in PLACED_KEYS.items():
                if key in patch and key in base_props:
                    patch = {**patch, key: merge(props.get(key), patch[key], base_props[key])}
        tracked = self.tracked and block_id != self.page_id
        # the values the patch replaces, read before the loop below writes it into ``props``
        was = {k: props.get(k) for k in (*(patch or ()), *INK_KEYS)} if tracked else None
        echo = {"op": "set", "id": block_id}
        sets, values = ([], []) if quiet else (["updated_at = ?"], [self.now])
        if content is not None:
            sets.append("content = ?")
            values.append(content)
            echo["content"] = content
            self.note_mentions(block_id, row[0] or "", content)
            # An explicit title write is user intent: drop the automatic-title
            # marker so a slow metadata lookup can't overwrite the rename.
            if props.pop("auto_title", None) is not None and not (patch and "auto_title" in patch):
                patch = {**(patch or {}), "auto_title": None}
        if patch is not None:
            for k, v in patch.items():
                if v is None:
                    props.pop(k, None)
                else:
                    props[k] = v
            echo["props"] = patch
        sets.append("properties = ?")
        values.append(json.dumps(props))
        values.append(block_id)
        self.conn.execute(f"UPDATE unified_blocks SET {', '.join(sets)} WHERE id = ?", values)
        new_content = (row[0] or "") if content is None else content
        new_props = (row[1] or "{}") if patch is None else props
        self.refs_changed(upload_refs(row[0] or "", row[1] or "{}"), upload_refs(new_content, new_props))
        self.applied.append(echo)
        if tracked:
            self.track_set(block_id, row[0] or "", new_content, was, patch or {}, props)
        elif self.person and new_content != (row[0] or "") and block_id != self.page_id:
            self.typed.add(block_id)

    def track_set(self, block_id: str, before: str, after: str, was: dict, patch: dict, props: dict) -> None:
        """A Reviewing person's ``set`` as a step: the text before and after
        when it changed, the values of the keys it changed before and after
        (an ink group's ``INK_KEYS`` all together) and, apart (``quiet``),
        the new values of the keys no person reviews (``UNTRACKED_PROPS``);
        none when it changed nothing."""
        step = {"op": "set", "id": block_id, "index": self.index, "kind": block_kind("", self.page_id, props)}
        if after != before:
            step["before"], step["after"] = before, after
        changed = {k for k in patch if k in was and was[k] != props.get(k)}
        quiet = changed & UNTRACKED_PROPS
        changed -= quiet
        if changed & set(INK_KEYS):
            changed |= {k for k in INK_KEYS if was[k] is not None or props.get(k) is not None}
        if changed:
            step["old"] = {k: was[k] for k in changed}
            step["new"] = {k: props.get(k) for k in changed}
        if quiet:
            step["quiet"] = {k: props.get(k) for k in quiet}
        if "before" in step or "old" in step or "quiet" in step:
            self.steps.append(step)

    def merge_ink(self, block_id: str, props: dict, patch: dict, base_props: dict, base_ids=None) -> dict:
        """``patch`` for the ink group ``block_id`` whose drawing changed
        since the writer read it (its base ``ink_url`` is not the stored
        one): the writer's file merged into the stored one (``merged_ink``),
        and the patch naming the result with its stroke count and box; as
        sent when there is nothing to merge. What the merge dropped or
        brought back goes into the batch result, under the block's id in
        ``ink_conflicts``: never into the echo, so the op log and a catch-up
        never carry it, and a retry answered from the log (``_replayed``)
        has none; a mirror reads it off the answer to its own push, and a
        Reject of a person's strokes (gamma/ai_revert.py) off its batch's."""
        merged = merged_ink(self.ws, patch.get("ink_url"), base_props.get("ink_url"), props.get("ink_url") or "",
                            base_ids)
        if merged is None:
            return patch
        url, ink, self.ink_conflicts[block_id] = merged
        out = {**patch, "ink_url": url, "ink_strokes": len(ink.strokes)}
        if "pdf_position" in patch:
            out["pdf_position"] = inkmod.pdf_position(ink)
        return out

    def insert(self, op: dict) -> None:
        block_id, parent = op["id"], op["parent"]
        if not valid_block_id(block_id):
            raise OpError(400, f"invalid block id: {block_id!r}")
        if self.tree:
            self.tree_rule({"op": "insert", "id": block_id, "parent": parent, "props": op.get("props")})
        content = op.get("content") or ""
        if len(content) > MAX_CONTENT:
            raise OpError(413, "content too long")
        props = _document_patch(op.get("props") or {}, patch=False)
        existing = self.conn.execute(
            "SELECT parent_id, position, content, properties FROM unified_blocks WHERE id = ?",
            (block_id,)).fetchone()
        if existing and existing[0] != TRASH and self.page_of(block_id) == TRASH:
            # A block a page in Recently deleted still holds, inserted here (a
            # mirror bringing over a block the other side moved out of that
            # page before deleting it): it leaves the trashed copy, new here.
            gone = fetch_subtree(self.conn, block_id)
            delete_subtree(self.conn, block_id)
            for r in gone:
                self._page_of.pop(r[0], None)
            self.refs_changed(subtree_refs(gone), set())
            comments.orphan(self.conn, [r[0] for r in gone if r[0] != block_id], self.now)
            existing = None
        if existing:
            # A retried batch, or a client re-sending a block it thought the
            # server lost: create-if-absent. The block stays as it is — an
            # edit, move or property change someone made since is never
            # undone — and the echo carries it, so the sender converges.
            self.require_in_page(block_id)
            if block_id == self.page_id:
                raise OpError(400, "the page itself cannot be inserted")
            self.applied.append({"op": "insert", "id": block_id, "parent": existing[0],
                                 "position": existing[1], "content": existing[2] or "",
                                 "props": json.loads(existing[3] or "{}")})
            return
        self.check_parent(parent, None)
        position = self.free_position(parent, op.get("position"), block_id)
        props = self.stamp_back(block_id, content, props)
        self.conn.execute(
            f"INSERT INTO unified_blocks ({BLOCK_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (block_id, parent, position, content, json.dumps(props), self.now, self.now, self.page_id))
        self._page_of[block_id] = self.page_id
        # an undo or a revert brings its threads back; a share editor only this page's, since
        # another page's hidden threads are no business of a writer the share confines here
        comments.place(self.conn, [block_id], self.page_id, any_page=not self.share_scoped)
        self.note_mentions(block_id, "", content)
        self.refs_changed(set(), upload_refs(content, props))
        self.applied.append({"op": "insert", "id": block_id, "parent": parent,
                             "position": position, "content": content, "props": props})
        self.inserted.append(block_id)
        if self.tracked:
            self.steps.append({"op": "insert", "id": block_id, "index": self.index, "parent": parent,
                               "position": position, "content": content, "props": props,
                               "kind": block_kind(parent, self.page_id, props)})

    def keep_stamps(self, rows) -> None:
        """The stamps (``properties.agent``, agents.stamp) of the deleted
        ``rows`` an agent made, kept by block id with the block's text then
        (pages.db ``agent_stamps``), so an undo's insert gets them back
        (``stamp_back``); a stamp kept more than ``STAMP_KEEP_DAYS`` goes."""
        kept = []
        for r in rows:
            stamp = load_props(r[4]).get("agent") if '"agent"' in (r[4] or "") else None
            if isinstance(stamp, dict):
                kept.append((r[0], json.dumps(stamp), r[3] or "", self.now))
        if kept:
            cutoff = format_stamp(parse_stamp(self.now) - timedelta(days=STAMP_KEEP_DAYS))
            self.conn.execute("DELETE FROM agent_stamps WHERE deleted_at < ?", (cutoff,))
            self.conn.executemany("INSERT OR REPLACE INTO agent_stamps (block_id, stamp, content, deleted_at) "
                                  "VALUES (?, ?, ?, ?)", kept)

    def stamp_back(self, block_id: str, content: str, props: dict) -> dict:
        """``props`` of a block inserted again under the id of one an op
        deleted: the stamp kept of it (``keep_stamps``) back where its text
        is the one deleted and the writer sent none, which a client never
        does (``client_ops``), so an undo of the deletion of an agent's
        block keeps who made it and no client sets a stamp. A copy made
        under a fresh id (a Duplicate) finds none. The kept stamp goes
        either way."""
        row = self.conn.execute("SELECT stamp, content FROM agent_stamps WHERE block_id = ?", (block_id,)).fetchone()
        if row is None:
            return props
        self.conn.execute("DELETE FROM agent_stamps WHERE block_id = ?", (block_id,))
        if SERVER_KEYS[0] in props or row[1] != content:
            return props
        return {**props, SERVER_KEYS[0]: json.loads(row[0])}

    def move(self, op: dict) -> None:
        block_id, parent = op["id"], op["parent"]
        self.require_in_page(block_id)
        if block_id == self.page_id:
            raise OpError(403, "the page itself cannot be moved")
        if self.tree:
            self.tree_rule({"op": "move", "id": block_id, "parent": parent})
        self.check_parent(parent, block_id)
        position = self.free_position(parent, op.get("position"), block_id)
        was = self.conn.execute("SELECT parent_id, position, kind FROM unified_blocks WHERE id = ?",
                                (block_id,)).fetchone() if self.tracked else None
        self.conn.execute(
            "UPDATE unified_blocks SET parent_id = ?, position = ?, updated_at = ? WHERE id = ?",
            (parent, position, self.now, block_id))
        self.applied.append({"op": "move", "id": block_id, "parent": parent, "position": position})
        if was and (was[0], was[1]) != (parent, position):
            self.steps.append({"op": "move", "id": block_id, "index": self.index, "parent": was[0],
                               "position": was[1], "to_parent": parent, "to_position": position, "kind": was[2]})

    def delete(self, op: dict) -> None:
        block_id = op["id"]
        page = self.page_of(block_id)
        if page is None:
            return  # already gone: a retried or concurrent delete
        if page != self.page_id:
            raise OpError(403, f"block {block_id} is outside this page", conflict=MOVED)
        if block_id == self.page_id:
            raise OpError(403, "the page itself cannot be deleted through ops")
        if self.tree:
            self.tree_rule({"op": "delete", "id": block_id})
        rows = fetch_subtree(self.conn, block_id)
        delete_subtree(self.conn, block_id)
        if self.tracked:
            # whether someone's comment thread is on it: a deletion that takes one is never withdrawn
            threads = self.conn.execute(
                "SELECT 1 FROM comments WHERE id = thread_id AND deleted_at IS NULL AND orphaned_at IS NULL "
                "AND block_id IN (SELECT value FROM json_each(?)) LIMIT 1", (json.dumps([r[0] for r in rows]),)
            ).fetchone() is not None
            self.steps.append({"op": "delete", "id": block_id, "index": self.index, "threads": threads,
                               "rows": [[r[0], r[1], r[2], r[3] or "", r[4] or "{}"] for r in rows],
                               "kind": block_kind(rows[0][1], self.page_id, load_props(rows[0][4]))})
        comments.orphan(self.conn, [r[0] for r in rows], self.now)  # hidden, and swept unless the blocks return
        self.keep_stamps(rows)
        for r in rows:
            self._page_of[r[0]] = None
            self.deleted.append(r[0])
            if r[0] in self.people or "@" in (r[3] or ""):
                self.note_mentions(r[0], r[3] or "", "")
            self.doc_deleted = self.doc_deleted or '"doc_id"' in (r[4] or "") or '"doc"' in (r[4] or "")
        self.dropped |= subtree_refs(rows)
        if self.page_id == FOLDERS:
            # A folder's conversations are never dropped with it, whichever
            # path deletes it (DELETE /folders/{id}, or a tree batch as a
            # mirror or the iPad relays one): filed into the library chat's
            # history in this transaction, and so are its conversations with
            # a computer's agent. Local imports: the router imports ops, the
            # agents' package is loaded where it is used.
            from .local_agents import chats as agent_chats
            from .routers.chats import file_into_home
            self.chats_filed.update(file_into_home(self.conn, [r[0] for r in rows]))
            agent_chats.file_into_home(self.conn, [r[0] for r in rows])
        self.applied.append({"op": "delete", "id": block_id})

    def merge(self, op: dict) -> None:
        """Block ``id`` joined to the end of ``into``, both as they are now.
        Its children keep their reading order: in its place when ``into`` is
        its parent, else last under ``into``, which they already follow. A
        refusal leaves both blocks as they are. A client's copy of ``into``
        already holds this block's text, so its ``missing`` is sent again
        only with text ``into`` must not lose, as it was before the join
        (collabSession ``refused``), and the merge after it."""
        block_id, into = op["id"], op["into"]
        if self.tree:
            raise OpError(400, "folders and labels do not merge")
        self.require_in_page(block_id)
        if self.page_id in (block_id, into):
            raise OpError(403, "the page itself cannot be merged")
        self.check_parent(into, block_id)
        parent, position, text = self.conn.execute(
            "SELECT parent_id, position, content FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()
        stored = self.conn.execute("SELECT content FROM unified_blocks WHERE id = ?", (into,)).fetchone()[0]
        text, marker = text or "", op.get("marker") or ""
        if text.startswith(marker):
            text = text[len(marker):]
        low, high = last_child_position(self.conn, into), None
        if parent == into:
            low = position
            high = self.conn.execute("SELECT MIN(position) FROM unified_blocks WHERE parent_id = ? AND position > ?",
                                     (into, position)).fetchone()[0]
        for row in self.conn.execute("SELECT id FROM unified_blocks WHERE parent_id = ? ORDER BY position, id",
                                     (block_id,)).fetchall():
            low = generate_key_between(low, high)
            self.move({"id": row[0], "parent": into, "position": low})
        self.set({"id": into, "content": (stored or "") + text})
        self.delete({"id": block_id})
        self.joined.add(block_id)  # its words stand in ``into``: the open rows on it close as kept (``_journal``)


def _memo(memo: dict, fn, *args):
    """``fn(*args)``, kept in ``memo`` by the function and its arguments."""
    key = (fn, *args)
    if key not in memo:
        memo[key] = fn(*args)
    return memo[key]


def _merged(merges: dict, block_id: str, base: str, content: str, stored: str, cursor: dict | None) -> str:
    """The text a ``set`` of ``content``, edited from ``base``, stores over
    the block's text ``stored`` now, the writer's ``cursor`` remapped into
    it when it is in that block. When someone else changed the block since
    the writer read it, the writer's edit is applied as a patch on the
    current text (gamma/textmerge.py). An edit that is already the text —
    the same change made twice, a retried batch — has nothing to merge:
    patching it in again would double it. An edit that took its text back
    to its base (a word typed and deleted again within one save) changes
    nothing: the text stored now stands, never the older text it was made
    from (textmerge.merge keeps it), with the writer's cursor remapped into
    it like any merge's. The diffs are kept in ``merges`` by their texts,
    so a merge ``_premerge`` computed before the write lock is not computed
    again under it."""
    if len(base) > MAX_CONTENT or stored in (base, content):
        return content
    merged, _clean = _memo(merges, textmerge.merge, base, content, stored)
    if cursor and cursor.get("block") == block_id and merged != content:
        for end in ("anchor", "head"):
            at = cursor.get(end, -1)
            cursor[end] = _memo(merges, textmerge.map_offset, content, merged, at) if at >= 0 else -1
    return merged


def _premerge(conn, page_id: str, ops: list[dict], cursor: dict | None) -> dict:
    """The batch's text merges (``_merged``) against the texts its blocks
    hold now, computed before the write lock is taken: the merge of a block
    edited in many places (an offline copy's round, the agent's edit of a
    long note) takes tens of milliseconds, which under the lock every
    writer of the workspace would wait out. Returns the memo the batch
    starts from under the lock, where a merge whose block still holds the
    text merged into is taken from it and any other is computed as before:
    the batch stores the same either way."""
    sets = [op for op in ops if op.get("op") == "set" and isinstance(op.get("id"), str)
            and isinstance(op.get("content"), str) and isinstance(op.get("base"), str)
            and len(op["content"]) <= MAX_CONTENT]
    merges: dict = {}
    if not sets:
        return merges
    rows = conn.execute(  # by id: the page's index would walk all of its blocks
        "SELECT id, content, page_id FROM unified_blocks WHERE id IN (SELECT value FROM json_each(?))",
        (json.dumps([op["id"] for op in sets]),)).fetchall()
    stored = {r[0]: r[1] or "" for r in rows if r[2] == page_id}  # the lock refuses any other block
    cursor = dict(cursor) if cursor else None  # remapped here only to fill the memo
    for op in sets:
        if op["id"] in stored:
            _merged(merges, op["id"], op["base"], op["content"], stored[op["id"]], cursor)
    return merges


def _filing_patch(patch: dict) -> dict:
    """A page root's ``patch`` with its ``folders`` / ``labels`` (a list of
    block ids, or null) without repeats; an empty list removes the key.
    400 for anything that is no list of ids (a new page's row drops it
    instead: blocks_store.page_root_props)."""
    for tree in TREES:
        if patch.get(tree) is None:
            continue
        ids = filing_ids(patch[tree])
        if ids is None:
            raise OpError(400, f"{tree} must be a list of block ids")
        patch = {**patch, tree: ids or None}
    return patch


def _parent_patch(conn, page_id: str, patch: dict, check_chain: bool = True) -> dict:
    """A page root's ``patch`` with its ``parent_page`` checked: null or ""
    removes the key; anything but a page id is 400, and so is the page
    itself (a CYCLE). A target that is a page, live or in Recently deleted
    (a restore brings it back with its own parent), is refused as a CYCLE
    too when it is inside the page (the stored chain up from it passes
    through the page) or MAX_PAGE_DEPTH - 1 pages below its top already.
    A target that is no page is stored as written, as a folder id is: a
    mirror may bring a sub-page before its parent, which reads as a
    library page till then (blocks_store.page_parents). ``check_chain``
    False (the mirror's own batches) skips the chain test: two copies may
    each have moved one page into the other, and the merged cycle is
    stored, which every reader takes for two library pages, rather than
    refused on every round. A parent set drops the page's own
    ``folders``: a sub-page is filed where its top is."""
    if PARENT_PAGE not in patch:
        return patch
    target = patch[PARENT_PAGE]
    if target is None or target == "":
        return {**patch, PARENT_PAGE: None}
    if target == page_id:
        raise OpError(400, "a page cannot be inside itself", conflict=CYCLE)
    if not valid_parent_value(target, page_id):
        raise OpError(400, "parent_page must be a page id")
    if check_chain and conn.execute(
            "SELECT 1 FROM unified_blocks WHERE id = ? AND parent_id IN ('root', ?)", (target, TRASH)).fetchone():
        chain = _stored_chain(conn, target)
        if page_id in chain:
            raise OpError(400, "a page cannot be inside one of its own sub-pages", conflict=CYCLE)
        if len(chain) >= MAX_PAGE_DEPTH:
            raise OpError(400, f"pages nest at most {MAX_PAGE_DEPTH} deep", conflict=CYCLE)
    return {**patch, PARENT_PAGE: target, FOLDERS: None}


def _stored_chain(conn, page_id: str) -> list[str]:
    """``page_id`` and the pages up the chain its stored ``parent_page``
    names, whatever each row's place (live, trashed or gone), stopped at a
    repeat and after MAX_PAGE_DEPTH pages."""
    chain = [page_id]
    while len(chain) < MAX_PAGE_DEPTH:
        row = conn.execute("SELECT parent_page FROM unified_blocks WHERE id = ?", (chain[-1],)).fetchone()
        if not row or row[0] is None or row[0] in chain:
            break
        chain.append(row[0])
    return chain


def kept_out_of(conn, parent: str) -> dict:
    """The page-root patch that takes a page out of ``parent``, a page
    deleted (here or on the other side of a mirror) while the page stays,
    and files it where ``parent`` was filed: ``parent_page`` removed and
    ``folders`` those of the top of the stored chain up from ``parent``
    (``_stored_chain``: the last of its pages this copy has a row of, live
    or in Recently deleted; None when that top is filed nowhere). A
    ``parent`` this copy has no row of leaves the folders as they are. So
    a page kept out of a deleted tree lands in the folders it was listed
    under, as Move to library sends it, not loose in the library."""
    patch: dict = {PARENT_PAGE: None}
    top = None
    for page in _stored_chain(conn, parent):
        row = conn.execute("SELECT properties FROM unified_blocks WHERE id = ?", (page,)).fetchone()
        if not row:
            break
        top = row[0]
    if top is not None:
        patch[FOLDERS] = filing(load_props(top), FOLDERS) or None
    return patch


def _document_patch(props: dict, *, patch: bool = True) -> dict:
    """A block's properties patch (``patch`` False: a new block's
    properties) held to the one shape of a document
    (``documents.model.document_props``): ``doc`` checked and stored in
    canonical form, ``None`` removing it from a patch; a flat key a
    document was kept in before (``LEGACY_KEYS``) refused with a value and
    dropped as a removal. 400 on what does not check."""
    try:
        return document_props(props, patch=patch)
    except ValueError as e:
        raise OpError(400, str(e))


SERVER_KEYS = ("agent",)  # properties only the server's own writers set (agents.stamp)


def client_ops(ops: list[dict], client: str) -> list[dict]:
    """A request's ops with the server's keys (``SERVER_KEYS``) taken out of
    each insert's and set's props: a block's ``agent`` stamp is written by
    the server's writers (an agent's create_block, the hand's highlight),
    never by a client's batch; its removal (None in a set) passes, and an
    undo of an agent's block's deletion gets the stamp from the server's
    own record of it (``_Batch.stamp_back``). The
    mirror's batch (``sync``, from an integration token only:
    ``auth.writer_client``) keeps them, as it keeps every property."""
    if work_filing.writer_of(client) == "mirror":
        return ops
    for op in ops:
        props = op.get("props")
        if op.get("op") in ("insert", "set") and isinstance(props, dict):
            for key in SERVER_KEYS:
                if props.get(key) is not None:
                    props.pop(key)
    return ops


def _log(conn, page_id: str, actor: str, client: str, now: str, applied: list, after: int = 0, *,
         batch_id: str = "", cursor: dict | None = None) -> int:
    """One row of the page's log. ``batch_id`` and ``cursor`` (the caret as
    stored, kept for a named batch only) are what a retry of the batch is
    answered from (``_replayed``); every other writer logs ''."""
    seq = max(conn.execute(
        "SELECT COALESCE(MAX(seq), 0) FROM page_ops WHERE page_id = ?", (page_id,)).fetchone()[0], after) + 1
    payload = json.dumps(applied)
    caret = json.dumps(cursor) if batch_id and cursor is not None else ""
    conn.execute(
        "INSERT INTO page_ops (page_id, seq, actor, client, at, ops, batch_id, cursor) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (page_id, seq, actor, client, now, payload, batch_id, caret))
    if seq % PRUNE_EVERY == 0 or len(payload) > KEEP_OPS_BYTES // PRUNE_EVERY:
        _prune(conn, page_id, now)
    return seq


def _prune(conn, page_id: str, now: str) -> None:
    """Drop the page's oldest log rows past KEEP_OPS rows, KEEP_OPS_HOURS of
    age or KEEP_OPS_BYTES of payload, keeping the newest row whatever its
    size. Only a prefix of the log goes, so ``ops_since`` still tells a gap
    by the lowest seq left."""
    cutoff = format_stamp(parse_stamp(now) - timedelta(hours=KEEP_OPS_HOURS))
    # length() of the ASCII JSON payload (json.dumps escapes the rest) is its byte count
    rows = conn.execute(
        "SELECT seq, at, length(ops) FROM page_ops WHERE page_id = ? ORDER BY seq DESC", (page_id,)).fetchall()
    keep_from, size = None, 0
    for i, (seq, at, n) in enumerate(rows):
        size += n
        if i and (i >= KEEP_OPS or size > KEEP_OPS_BYTES or at < cutoff):
            break
        keep_from = seq
    if keep_from is not None:
        conn.execute("DELETE FROM page_ops WHERE page_id = ? AND seq < ?", (page_id, keep_from))


def _replayed(conn, page_id: str, client: str, batch_id: str) -> dict | None:
    """``apply_ops``'s result for the batch ``client`` named ``batch_id``
    on the page, applied earlier (a retry whose answer was lost on the way
    back), read back from its row of the log. None when the log holds no
    such row: never applied, or pruned since. ``replayed`` marks it, so
    nothing is fanned out or derived again."""
    row = conn.execute(
        "SELECT seq, at, actor, ops, cursor FROM page_ops "
        "WHERE page_id = ? AND client = ? AND batch_id = ? AND batch_id != ''",  # the partial index's term
        (page_id, client, batch_id)).fetchone()
    if not row:
        return None
    result = {"page_id": page_id, "seq": row[0], "at": row[1], "actor": row[2], "client": client,
              "ops": json.loads(row[3]), "deleted_ids": [], "dropped_uploads": [],
              "doc_deleted": False, "replayed": True}
    if row[4]:
        result["cursor"] = json.loads(row[4])
    return result


def apply_ops(conn, page_id: str, ops: list[dict], *, actor: str, client: str = "",
              share_scoped: bool = False, cursor: dict | None = None, batch_id: str = "",
              person: Person | None = None) -> dict:
    """Apply one batch inside one transaction (committed here) and log it.
    Returns ``{page_id, seq, at, actor, client, ops (as applied), deleted_ids,
    dropped_uploads, doc_deleted, chats_filed, mentions_added, mentions_moved,
    mentions_dropped, cursor?, ink_conflicts?, changes?, nudge?}`` — hand it
    to ``after_commit`` for the derived-data work and the room fan-out. The
    ``mentions_*`` are the batch's person mentions (``@name`` outside code;
    an insert counts every one it has) diffed across the whole batch, for
    the Inbox (``_Batch.mention_changes``). ``person``: the person the batch
    is from (``auth.person_of``; None for every other writer): a page they
    set to Reading refuses the batch (``page_reading.PageReading``, 423)
    unless it only files the page or folds its notes; in Reviewing its
    changes are journaled as their suggestions; any other batch settles the
    suggestions its writes make moot, in the same transaction
    (gamma/change_tracking.py). ``changes`` is the journal's rows the batch
    made or updated, the ids it dropped and the ones it closed, for the
    page's editors; ``nudge`` says a row was made, dropped or closed, which
    the page's watchers hear (``after_commit``).
    ``chats_filed``: the folder conversations a tree delete filed into the
    library chat's history, ``{history id: folder}`` (``after_commit`` adds
    ``shares_stopped``). ``dropped_uploads``: the
    upload names the batch stopped referencing (the names it started
    referencing have their orphan rows cleared in the same transaction —
    gamma/upload_gc.py); ``doc_deleted``: a deleted block carried a PDF.
    ``cursor`` (``{block, anchor, head}``, the writer's
    caret in the text it sent) comes back remapped into the text actually
    stored when a merge changed it; the text merges are computed before the
    write lock is taken (``_premerge``). Raises ``OpError`` (nothing
    written) on a bad op. ``batch_id``: the client's name for the batch,
    kept on its log row with the caret: one the page's log holds for that
    client is answered from that row again (``replayed``), not re-applied, a restart
    in between or not; one pruned from the log since is applied again. Lone
    surrogates in the ops' strings are stored as U+FFFD. ``page_id`` is a
    page of the library or a pseudo-page (``TREES``)."""
    ops = _checked(ops)
    merges = _premerge(conn, page_id, ops, cursor)  # the slow part of a batch, before the lock
    write_lock(conn)  # then at once: seq is per page, and a retry waiting here finds the row its first try wrote
    try:
        if not is_op_page(conn, page_id):
            raise OpError(404, "page not found")
        replay = _replayed(conn, page_id, client, batch_id) if batch_id else None
        if replay:
            conn.rollback()
            return replay
        result = _apply(conn, page_id, ops, actor=actor, client=client, share_scoped=share_scoped,
                        cursor=dict(cursor) if cursor else None, batch_id=batch_id, merges=merges, person=person)
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    return result


def apply_batches(conn, batches: list[tuple[str, list[dict]]], *, actor: str, client: str = "",
                  batch_id: str = "") -> list[dict]:
    """Several batches, ``[(page_id, ops), …]`` — each its own page's, each
    logged on its page — in the caller's transaction: what one request
    changes across pages as one step (a folder deleted together with the
    ids it leaves on the pages filed in it). Takes the write lock; the
    caller commits, or rolls back and nothing is written, then hands each
    result to ``after_commit``. ``client`` names the writer on each
    batch's log row, as ``apply_ops``'s does, and ``batch_id`` the first
    batch's (a synced vault's journal looks for it after a crash). Raises
    ``OpError`` as ``apply_ops`` does."""
    write_lock(conn)
    results = []
    for k, (page_id, ops) in enumerate(batches):
        ops = _checked(ops)
        if not is_op_page(conn, page_id):
            raise OpError(404, "page not found")
        results.append(_apply(conn, page_id, ops, actor=actor, client=client, batch_id=batch_id if k == 0 else ""))
    return results


def apply_each(conn, batches: list[tuple[str, list[dict]]], *, actor: str,
               client: str = "") -> list[dict | OpError]:
    """``apply_batches`` for batches that stand or fall one by one, in the
    caller's transaction: each runs in a savepoint of it, and one refused
    (``OpError``) is undone alone and answered in its place, while the
    others stand. The library's bulk patches (``POST /blocks/bulk``): a
    page someone else just trashed fails, the rest of the selection goes
    with one commit. Takes the write lock; the caller commits and hands
    the results (the dicts) to ``after_commits``."""
    write_lock(conn)
    out: list[dict | OpError] = []
    for page_id, ops in batches:
        conn.execute("SAVEPOINT apply_each")
        try:
            out += apply_batches(conn, [(page_id, ops)], actor=actor, client=client)
        except OpError as e:
            conn.execute("ROLLBACK TO apply_each")
            out.append(e)
        conn.execute("RELEASE apply_each")
    return out


def _checked(ops: list[dict]) -> list[dict]:
    if not ops:
        raise OpError(400, "no ops")
    if len(ops) > MAX_OPS:
        raise OpError(413, f"too many ops in one batch (>{MAX_OPS})")
    return storable(ops)


def _apply(conn, page_id: str, ops: list[dict], *, actor: str, client: str = "",
           share_scoped: bool = False, cursor: dict | None = None, batch_id: str = "",
           merges: dict | None = None, person: Person | None = None) -> dict:
    """One checked batch on ``page_id`` inside the caller's transaction,
    under its write lock: the ops applied, the person's changes journaled,
    the page touched, the batch logged (under ``batch_id``, with the caret
    as stored). ``merges``: the text merges ``_premerge`` computed before
    the lock. Returns ``apply_ops``' result; commits nothing."""
    if person and page_id not in TREES and page_reading.reading(conn, person.account, page_id) \
            and not all(_reading_allows(op, page_id) for op in ops):
        raise page_reading.PageReading(page_id)
    now = page_now()
    batch = _Batch(conn, page_id, now, share_scoped, cursor, merges, client=client, person=person)
    for i, op in enumerate(ops):
        kind = op.get("op")
        batch.index = i
        try:
            if kind == "set":
                batch.set(op)
            elif kind == "insert":
                batch.insert(op)
            elif kind == "move":
                batch.move(op)
            elif kind == "delete":
                batch.delete(op)
            elif kind == "merge":
                batch.merge(op)
            else:
                raise OpError(400, f"unknown op: {kind!r}")
        except OpError as e:
            e.index = i
            raise
    changes = _journal(conn, batch, now, client)
    # a name one op dropped and another took up (a cut and paste within
    # the batch) changed nothing
    dropped = batch.dropped - batch.added
    upload_gc.claim(conn, batch.added - batch.dropped)
    touch_page(conn, page_id, actor, now=now, quiet=bool(ops) and batch.quiet == len(ops),
               follow=client not in UNFOLLOWED)
    seq = _log(conn, page_id, actor, client, now, batch.applied, batch_id=batch_id, cursor=cursor)
    result = {"page_id": page_id, "seq": seq, "at": now, "actor": actor, "client": client,
              "ops": batch.applied, "deleted_ids": batch.deleted, "dropped_uploads": sorted(dropped),
              "doc_deleted": batch.doc_deleted, "chats_filed": batch.chats_filed, **batch.mention_changes()}
    if cursor is not None:
        result["cursor"] = cursor
    if batch.ink_conflicts:
        result["ink_conflicts"] = batch.ink_conflicts
    if changes:
        made = changes.pop("made")
        result["changes"] = changes
        result["nudge"] = bool(made or changes["dropped"] or changes["closed"])
    return result


def _journal(conn, batch: _Batch, now: str, client: str) -> dict:
    """The batch in the journal of suggestions, on its connection
    (gamma/change_tracking.py): a Reviewing person's steps journaled; any
    other batch closes the suggestions its writes make moot (an Editing
    person's text, a deletion — but an agent's, which the registry settles
    once it is journaled, ``AGENT_CLIENT`` — a join, an insert that puts a
    deletion back). ``{rows, dropped, closed, made}``, or {} when nothing
    moved. The folder and label trees have none."""
    if batch.tree:
        return {}
    from . import change_tracking  # local: change_tracking builds on this module and on the journal's

    if batch.tracked:
        return change_tracking.track(conn, person=batch.person, page_id=batch.page_id, steps=batch.steps, now=now)
    return change_tracking.settle(conn, person=batch.person, page_id=batch.page_id, typed=batch.typed,
                                  deleted=() if client == AGENT_CLIENT else batch.deleted, inserted=batch.inserted,
                                  joined=batch.joined, now=now)


def _reading_allows(op: dict, page_id: str) -> bool:
    """Whether a person's ``op`` leaves alone a page they set to Reading:
    filing it (a ``set`` of the root with no text, whose keys are all
    ``READING_FILING``), a ``set`` of a note's properties no person reviews
    alone (``UNTRACKED_PROPS``: folding it, a recording under way saving),
    or a ``set`` of nothing."""
    if op.get("op") != "set" or op.get("content") is not None:
        return False
    keys = set(op.get("props") or ())
    return keys <= READING_FILING if op.get("id") == page_id else keys <= UNTRACKED_PROPS


# Called after every committed write with ``(ws, client, page_id)``: an
# offline copy's sync-on-change (sync_engine._on_commit). Each listener
# registers itself at import.
commit_listeners: list = []


def notify_commit(ws: str, client: str = "", page_id: str = "") -> None:
    """Tell the commit listeners a write committed (``page_id`` "" for a
    write across the workspace, such as a restore)."""
    for fn in commit_listeners:
        try:
            fn(ws, client, page_id)
        except Exception as e:  # noqa: BLE001 — a listener must never break a write
            log.warning(f"[ops] commit listener: {e}")


def after_commit(ws: str, conn, result: dict, *, via: str = "", shares: bool = True) -> dict:
    """After a committed batch: the fan-out to the page's room first, so
    batches committed one after the other by several worker threads reach
    the room in seq order as a rule (the client's ordered inbox copes with
    the exception). Then the derived data: the upload names the batch
    dropped go to the orphan check (gamma/upload_gc.py, debounced on its own
    thread, never on the request), and when a deleted block carried a PDF,
    data.db's rows of papers nothing carries any more go
    (``search.index.purge_unused``; it may wait on data.db's lock). A batch
    that changed what a folder holds — a page refiled, a folder moved or
    deleted — re-checks the room peers a folder share admitted, and the
    shares of folders that are gone stop (``shares_stopped`` in the
    result), whichever path deleted them. Then the people the batch
    mentioned hear of it in their Inbox (``inbox.from_ops``, which never
    raises; ``via``: the share token the writer came through, the one way
    in such an item may hand a non-member beside a share that names them).
    ``shares`` False leaves the folder-share check to the caller
    (``after_commits``). The batch's suggestions (``changes``) ride on the
    fan-out, and when it made, dropped or closed one (``nudge``) every tab
    that may draw the page hears so, content-free (``ai_changes``)."""
    collab.publish_ops(ws, result)
    if result.get("nudge"):
        from . import agent_changes  # local: the journal builds on this module

        agent_changes.nudge("", ws, result["page_id"])
    if shares and _refiles(result):
        collab.revalidate_shares(ws)
    if result["page_id"] == FOLDERS and result["deleted_ids"]:
        from .routers.shares import delete_folder_shares  # local: the router imports ops' neighbours
        result["shares_stopped"] = delete_folder_shares(ws, result["deleted_ids"])
    upload_gc.schedule(ws, result["dropped_uploads"])
    if result["doc_deleted"]:
        text_index.purge_unused(ws, conn)
    inbox.from_ops(ws, result, via)
    notify_commit(ws, result.get("client") or "", result.get("page_id") or "")
    return result


def _refiles(result: dict) -> bool:
    """Whether an applied batch may have changed what a share reaches: a
    page's ``folders`` or ``parent_page`` set (a page share reaches the
    pages inside its page, a folder share those of its pages), a folder
    moved or deleted."""
    if result["page_id"] == FOLDERS:
        return any(op["op"] in ("move", "delete") for op in result["ops"])
    return any(op["op"] == "set" and op["id"] == result["page_id"]
               and (FOLDERS in (op.get("props") or {}) or PARENT_PAGE in (op.get("props") or {}))
               for op in result["ops"])


def after_commits(ws: str, conn, results: list[dict]) -> None:
    """``after_commit`` for the batches one transaction committed, in order,
    with the folder-share check run once for all of them: a call that
    refiles a hundred pages re-checks a share's peers once, not a hundred
    times (``collab.revalidate_shares`` schedules a pass per call when a
    peer came through a share link)."""
    for result in results:
        after_commit(ws, conn, result, shares=False)
    if any(_refiles(result) for result in results):
        collab.revalidate_shares(ws)


def commit_ops(ws: str, page_id: str, ops: list[dict], *, actor: str, client: str = "",
               share_scoped: bool = False, cursor: dict | None = None, batch_id: str = "",
               via: str = "", person: Person | None = None) -> dict:
    """``apply_ops`` + ``after_commit`` on a fresh connection. ``cursor``
    (``{block, anchor, head}``): the writer's caret in the text the batch
    produces, fanned out with the batch so peers place it against the same
    text (a standalone presence message would reach them first, in
    offsets their copy doesn't have yet). ``person``: the person the batch
    is from, as ``apply_ops`` takes it. A replayed batch (``batch_id``
    found in the page's log) was fanned out the first time and is only
    answered."""
    with connect_pages_db(ws) as conn:
        result = apply_ops(conn, page_id, ops, actor=actor, client=client,
                           share_scoped=share_scoped, cursor=cursor, batch_id=batch_id, person=person)
        if result.get("replayed"):
            return result
        return after_commit(ws, conn, result, via=via)


def commit_plan(ws: str, page_id: str, ops: list[dict], *, actor: str, client: str, batch_id: str, seq: int) -> dict:
    """A synced vault's plan for a page from another computer
    (gamma/vault/http_remote.py): every op of it in one transaction, in
    ``MAX_OPS`` batches each logged on the page, the first under
    ``batch_id``, or none of them. Planned against the page as it stood at
    ``seq`` (its op log's, ``latest_seq``), so a page written since is
    refused whole, ``OpError`` 409 ``STALE``, and the vault plans again from
    what it holds now: what someone typed in between, a child under a block
    the file dropped among it, is never written over. A plan the log holds
    already (a retry whose answer was lost) is answered from its row. →
    ``{seq}``, the page's after the plan."""
    if not ops:
        raise OpError(400, "no ops")
    chunks = [(page_id, ops[i:i + MAX_OPS]) for i in range(0, len(ops), MAX_OPS)]
    with connect_pages_db(ws) as conn:
        write_lock(conn)
        try:
            if not is_op_page(conn, page_id):
                raise OpError(404, "page not found")
            replay = _replayed(conn, page_id, client, batch_id) if batch_id else None
            if replay:
                conn.rollback()
                return {"seq": replay["seq"] + len(chunks) - 1}
            if latest_seq(conn, page_id) != seq:
                raise OpError(409, "the page changed since the plan was made", conflict=STALE)
            results = apply_batches(conn, chunks, actor=actor, client=client, batch_id=batch_id)
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        after_commits(ws, conn, results)
    return {"seq": results[-1]["seq"]}


def ensure_filing(ws: str, conn, *, paths=(), labels=(), under: str = "",
                  actor: str, client: str = "") -> tuple[dict, dict]:
    """The folders at ``paths`` (lists of names, from the top or from the
    folder ``under``, "" = the top) and the labels called ``labels``, made where they are
    missing — one batch on each tree that needs one
    (``blocks_store.folder_inserts`` / ``label_inserts``), committed — for a
    writer about to file pages by name (an import, a clip, the agent).
    ``client`` names the writer on each batch's log row, as ``apply_ops``'s
    does. Returns ``({tuple(names): folder id}, {name: label id})``."""
    folder_ops, folder_ids = folder_inserts(conn, paths, under)
    label_ops, label_ids = label_inserts(conn, labels)
    for tree, tree_ops in ((FOLDERS, folder_ops), (LABELS, label_ops)):
        if tree_ops:
            after_commit(ws, conn, apply_ops(conn, tree, tree_ops, actor=actor, client=client))
    return folder_ids, label_ids


def delete_page(ws: str, conn, page_id: str, *, actor: str, client: str = "", sweep: bool = True,
                went: list[str] | None = None) -> dict:
    """Delete a page for good with the pages inside it, in one transaction
    committed here. Each page goes the same way (``_purge``): its subtree
    (its notes index rows with it), its comments (``comments.purge``), its
    op log and its AI chats — the active conversation and the history of
    its bucket; this is the one path that drops them — and its row of the
    change log turns ``deleted`` (``touch_page``), so a copy of the
    workspace can tell a deleted page from one it never had (a page purged
    from Recently deleted keeps the row its trashing wrote: to a copy it
    went then). The pages inside it are, for a page still in the library
    (a share host's delete), its live descendants (``page_descendants``),
    and the rows of Recently deleted that went there with it
    (``deleted_with``, ``trash_page``; ``went``: those rows as a caller
    deleting many pages read them for all at once, ``_went_with`` read
    here otherwise). Then the upload names the pages
    held go to the orphan check, data.db's rows of papers no block carries
    any more are purged (``sweep`` False leaves that to a caller deleting
    many pages, which purges once after them: ``search.index.purge_unused``
    reads every block's properties), and each page's room is told to reload
    (which surfaces the 404). Returns ``{deleted_ids, dropped_uploads}``
    over every page deleted.

    Deleting a page in the app moves it to the trash (``trash_page``); this
    runs on Delete permanently, Empty, the 30-day purge (gamma/trash.py) and
    a share host's deletes. Pages are not blocks of any page, so the page
    writers here are the ones outside the op batches — every other block
    write goes through ``apply_ops``. ``client`` names the writer to the
    commit listeners like a batch's."""
    write_lock(conn)  # the pages inside it are read under the lock that deletes them
    went = _went_with(conn, page_id) if went is None else went
    return purge_pages(ws, conn, [page_id, *page_descendants(conn, page_id), *went], actor=actor, client=client,
                       sweep=sweep)


def purge_pages(ws: str, conn, pages: list[str], *, actor: str, client: str = "", sweep: bool = True) -> dict:
    """``delete_page`` for the pages ``pages`` and no other: a page inside
    one of them that is not listed stays, and reads as a library page once
    its parent is gone (blocks_store's sub-pages). What takes back out the
    pages a merge of its own added, by the merge's list, where a page inside
    one of them may have come another way and be written on there
    (gamma/linked_files.py ``_carry``). In the caller's transaction when it
    holds the write lock already (``write_lock``); commits. ``sweep`` as
    ``delete_page``'s."""
    write_lock(conn)
    try:
        rows = [row for page in pages for row in _purge(conn, page, actor)]
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    return _purged(ws, conn, pages, rows, client=client, sweep=sweep)


def delete_pages(ws: str, conn, page_ids: list[str], *, actor: str, client: str = "") -> list[dict | OpError]:
    """``delete_page`` for many library pages in one transaction committed
    here, in order (a share host's bulk delete, ``POST /blocks/bulk``):
    each page goes with its live descendants and the rows of Recently
    deleted that went with it, as there. One that is no longer a library
    page when its turn comes (gone with a page before it, or asked twice)
    is answered ``OpError(404)`` and writes nothing, while the others go.
    The upload check, data.db's purge and the rooms' reloads run once
    after the one commit. Returns each page's ``{deleted_ids,
    dropped_uploads}`` (the pages it took) or its refusal."""
    write_lock(conn)
    out: list[dict | OpError] = []
    pages: list[str] = []
    rows: list = []
    try:
        for page_id in page_ids:
            row = conn.execute("SELECT parent_id FROM unified_blocks WHERE id = ?", (page_id,)).fetchone()
            if not row or row[0] != "root":
                out.append(OpError(404, "block not found"))
                continue
            took = [page_id, *page_descendants(conn, page_id), *_went_with(conn, page_id)]
            purged = [r for page in took for r in _purge(conn, page, actor)]
            out.append({"deleted_ids": [r[0] for r in purged], "dropped_uploads": sorted(subtree_refs(purged))})
            pages += took
            rows += purged
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    if pages:
        _purged(ws, conn, pages, rows, client=client, sweep=True)
    return out


def _purged(ws: str, conn, pages: list[str], rows: list, *, client: str, sweep: bool) -> dict:
    """What follows the commit of deletions for good: the upload names the
    deleted ``rows`` held go to the orphan check, data.db is purged
    (``sweep``), and each page's room reloads and the commit listeners are
    told. Returns ``{deleted_ids, dropped_uploads}``."""
    deleted_ids = [r[0] for r in rows]
    dropped = sorted(subtree_refs(rows))
    upload_gc.schedule(ws, dropped)
    if sweep:
        text_index.purge_unused(ws, conn)
    for page in pages:
        collab.publish_reload(ws, page)
        notify_commit(ws, client, page)
    return {"deleted_ids": deleted_ids, "dropped_uploads": dropped}


def _purge(conn, page_id: str, actor: str) -> list:
    """``delete_page``'s part for one page, in the caller's transaction:
    its subtree, comments, followers, Reading locks (gamma/page_reading.py),
    its changes in the journal (``agent_changes``: none can be taken back or
    redone with the page gone, and their records would keep its files from
    the orphan check, gamma/upload_gc.py; a chat's action whose row is gone
    keeps the mark it was saved with), op log and chats (its computer chats
    too) go, and a page that was not in Recently deleted is touched
    ``deleted``. Returns the subtree's ``fetch_subtree`` rows."""
    rows = fetch_subtree(conn, page_id)
    trashed = any(r[0] == page_id and r[1] == TRASH for r in rows)
    delete_subtree(conn, page_id)
    comments.purge(conn, page_id, [r[0] for r in rows])
    conn.execute("DELETE FROM page_follows WHERE page_id = ?", (page_id,))
    conn.execute("DELETE FROM page_reading WHERE page_id = ?", (page_id,))
    conn.execute("DELETE FROM agent_changes WHERE page_id = ?", (page_id,))
    conn.execute("DELETE FROM page_ops WHERE page_id = ?", (page_id,))
    conn.execute("DELETE FROM chats WHERE bucket = ?", (page_id,))
    conn.execute("DELETE FROM chat_history WHERE bucket = ?", (page_id,))
    conn.execute("DELETE FROM computer_chats WHERE bucket = ?", (page_id,))
    conn.execute("DELETE FROM computer_chat_runs WHERE bucket = ?", (page_id,))
    if not trashed:
        touch_page(conn, page_id, actor, "deleted")
    return rows


# ``_went_with``'s read, kept apart so its test plans this very statement
WENT_WITH_SQL = "SELECT id FROM unified_blocks WHERE deleted_with = ? AND +parent_id = ? ORDER BY position, id"


def _went_with(conn, page_id: str) -> list[str]:
    """The pages of Recently deleted that went there with ``page_id``
    (stamped ``deleted_with`` by ``trash_page``), in their trash order: a
    read of the generated column's partial index (``idx_ub_deleted_with``,
    migration step 48), which holds those rows alone (``+parent_id`` keeps
    the planner off ``idx_ub_parent``, which would walk the whole trash).
    The statement is ``WENT_WITH_SQL``, whose plan the step's test reads."""
    return [r[0] for r in conn.execute(WENT_WITH_SQL, (page_id, TRASH))]


def trash_page(ws: str, conn, page_id: str, *, actor: str, client: str = "") -> dict:
    """Move a page to Recently deleted (gamma/trash.py) with the pages
    inside it: its root goes under the reserved ``trash`` block, stamped
    ``deleted_at`` / ``deleted_by``, and so does each of its descendants
    (``page_descendants``, read before the move), stamped the same plus
    ``deleted_with``: the page. Their blocks, files, chats and op logs stay
    as they are (every row keeps its ``page_id``, the trash entry a 404
    names). To everything else they are deleted: listings and searches
    pass them by, ops to them are refused, each one's room hears
    ``trashed`` (an open tab keeps what its typist has not sent yet, for a
    restore to take back), and each one's row of the change log turns
    ``deleted`` as on a hard delete — the page's first, then its
    descendants' in order, so a copy reading the feed meets the page
    before the pages inside it — and a copy of the workspace removes its
    copies. ``restore_page`` brings them back, ``delete_page`` removes them
    for good. A work folder's file leaves as the work-folder rule says
    (``filing.may_trash``: a person sends only a note that follows), and the
    vault's trashing (``client`` ``disk``) is stamped ``deleted_by_vault``
    too: its file is gone or untracked, so a person cannot restore it.
    Commits; returns the page's trash entry. OpError(404) unless
    ``page_id`` is a page, 409 when a block holds the reserved id, 403
    ``LOCKED`` for a file the rule keeps."""
    return trash_pages(ws, conn, [page_id], actor=actor, client=client, each=False)[0]


def trash_pages(ws: str, conn, page_ids: list[str], *, actor: str, client: str = "",
                each: bool = True) -> list[dict | OpError]:
    """``trash_page`` for many pages in one transaction committed here, in
    order (the library's bulk trash, ``POST /blocks/bulk``): each page goes
    in a savepoint of it, and one refused (``OpError``: no page any more,
    gone with a page before it, or a work folder's file the rule keeps) is
    answered in its place while the others go. The rooms hear ``trashed``
    and the commit listeners are told after the one commit. ``each`` False
    raises the first refusal instead, nothing written (``trash_page``).
    Returns each page's trash entry or its refusal."""
    write_lock(conn)
    out: list[dict | OpError] = []
    gone: list[str] = []
    memo: dict = {}  # the folder tree, read once for the work folders' files among the pages
    try:
        for page_id in page_ids:
            if each:
                conn.execute("SAVEPOINT trash_pages")
            try:
                entry, went = _trash(conn, page_id, actor, client, memo)
                gone += [page_id, *went]
            except OpError as e:
                if not each:
                    raise
                conn.execute("ROLLBACK TO trash_pages")
                entry = e
            if each:
                conn.execute("RELEASE trash_pages")
            out.append(entry)
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    for page in gone:
        collab.publish(ws, page, {"t": "trashed"})
        notify_commit(ws, client, page)
    return out


def _trash(conn, page_id: str, actor: str, client: str = "", memo: dict | None = None) -> tuple[dict, list[str]]:
    """``trash_page``'s move of a page and the pages inside it, in the
    caller's transaction (``memo``: ``_work_rule``'s). Returns its trash
    entry and the pages that went with it."""
    row = conn.execute("SELECT parent_id, content, properties FROM unified_blocks WHERE id = ?",
                       (page_id,)).fetchone()
    if not row or row[0] != "root":
        raise OpError(404, "page not found")
    writer = work_filing.writer_of(client)
    _work_rule(work_filing.may_trash, conn, load_props(row[2]), writer, memo)
    if not ensure_reserved(conn, TRASH):
        raise OpError(409, f"a block holds the reserved id {TRASH!r}")
    went = page_descendants(conn, page_id)  # read first: once the page is gone they read as library pages
    stamps = {"deleted_at": page_now(), "deleted_by": actor}
    if writer == "vault":
        stamps[DELETED_BY_VAULT] = True
    props = _to_trash(conn, page_id, stamps, actor)
    for sub in went:
        _to_trash(conn, sub, {**stamps, "deleted_with": page_id}, actor)
    return trashed_page(conn, page_id, row[1], props), went


def _to_trash(conn, page_id: str, stamps: dict, actor: str) -> str:
    """``trash_page``'s move of one page, in the caller's transaction: last
    under ``trash``, its properties with ``stamps`` laid over, touched
    ``deleted`` at the stamp's time. Returns the properties stored."""
    raw = conn.execute("SELECT properties FROM unified_blocks WHERE id = ?", (page_id,)).fetchone()[0]
    props = json.dumps({**json.loads(raw or "{}"), **stamps})
    conn.execute("UPDATE unified_blocks SET parent_id = ?, position = ?, properties = ? WHERE id = ?",
                 (TRASH, generate_key_between(last_child_position(conn, TRASH), None), props, page_id))
    touch_page(conn, page_id, actor, "deleted", now=stamps["deleted_at"])
    return props


def restore_page(ws: str, conn, page_id: str, *, actor: str, client: str = "") -> dict:
    """Bring a page back from Recently deleted with the pages that went
    there with it: under ``root`` again, last in the library, filed where
    it was, the deletion stamps gone. Its ``parent_page`` stays when it
    names a live page that is not inside it (the stored chain up from that
    page does not pass through it: merged copies may have closed a cycle
    meanwhile) and is removed otherwise, so a page trashed on its
    own (a sub-page, or one of the pages that went with another, restored
    by itself) goes back inside its parent when that is in the library,
    else to the library root. Then the pages stamped ``deleted_with`` it
    come back after it in their trash order, inside the pages they were
    in, and so do, for a page that went there with another one (stamped
    ``deleted_with`` that one) and comes back alone, the pages that went
    with that one from inside it (``went_inside``). Each page is touched
    live by ``actor`` (``touch_page``), this one first, so the change feed
    shows the pages (re)created and a copy of the workspace takes them
    back whole; each one's room hears ``reload`` (a tab still open on it
    refetches and sends what it kept). A work folder's file comes back as
    the work-folder rule says (``filing.may_restore``): a person restores
    only a note that follows and that its vault did not trash, and a file
    whose work folder is gone (its vault removed meanwhile) comes back a
    library page, its stamps dropped. Commits; returns the page's block
    dict. OpError(404) unless the page is in the trash, 403 ``LOCKED`` for
    a file the rule keeps there."""
    write_lock(conn)
    try:
        row = conn.execute("SELECT parent_id, properties FROM unified_blocks WHERE id = ?", (page_id,)).fetchone()
        if not row or row[0] != TRASH:
            raise OpError(404, "not in Recently deleted")
        writer = work_filing.writer_of(client)
        props = json.loads(row[1] or "{}")
        if writer != "mirror":
            try:
                props = work_filing.may_restore(marks.Tree.read(conn), props, writer)
            except work_filing.Refused as e:
                raise locked(e) from None
        stamp = props.get("deleted_with")
        parent = props.get(PARENT_PAGE)
        if parent is not None and not (valid_parent_value(parent, page_id) and page_root_id(conn, parent) == parent
                                       and page_id not in _stored_chain(conn, parent)
                                       and (writer == "mirror" or not is_file(conn, parent))):
            del props[PARENT_PAGE]
        _from_trash(conn, page_id, props, actor)
        went = _went_with(conn, page_id)
        if isinstance(stamp, str):
            went += [sub for sub in went_inside(conn, page_id, stamp) if sub not in went]
        _restore_rows(conn, went, actor)
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    _restored(ws, (page_id, *went), client)
    return block_to_dict(conn.execute(
        f"SELECT {BLOCK_COLUMNS} FROM unified_blocks WHERE id = ?", (page_id,)).fetchone())


def restore_inside(ws: str, conn, page_id: str, stamp: str, *, actor: str, client: str = "",
                   skip=()) -> list[str]:
    """Bring back from Recently deleted the pages that went there with
    ``stamp`` (``deleted_with``) from inside ``page_id`` (``went_inside``),
    but those of ``skip``, inside the pages they were in: what
    ``restore_page`` brings along with a page that comes back alone, for a
    page that came back another way (a mirror's copy of it laid in anew,
    ``create_page``). Commits; returns the pages restored."""
    write_lock(conn)
    try:
        went = [sub for sub in went_inside(conn, page_id, stamp) if sub not in skip]
        _restore_rows(conn, went, actor)
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    _restored(ws, went, client)
    return went


def went_inside(conn, page_id: str, stamp: str) -> list[str]:
    """The pages of Recently deleted that went there with ``stamp``
    (``_went_with``) from inside ``page_id``: the stored chain up from each
    passes through it (``trash_page`` stamps every page inside the page
    trashed with that page, not with its own parent). In trash order,
    parents before the pages inside them."""
    return [sub for sub in _went_with(conn, stamp) if sub != page_id and page_id in _stored_chain(conn, sub)[1:]]


def _restore_rows(conn, pages: list[str], actor: str) -> None:
    """``_from_trash`` for each of ``pages``, its stored properties kept
    (its ``parent_page`` with them), in the caller's transaction."""
    for sub in pages:
        raw = conn.execute("SELECT properties FROM unified_blocks WHERE id = ?", (sub,)).fetchone()[0]
        _from_trash(conn, sub, json.loads(raw or "{}"), actor)


def _restored(ws: str, pages, client: str) -> None:
    for page in pages:
        collab.publish_reload(ws, page)
        notify_commit(ws, client, page)


def _from_trash(conn, page_id: str, props: dict, actor: str) -> None:
    """``restore_page``'s move of one page, in the caller's transaction:
    last under ``root``, ``props`` stored without the stamps the trash
    wrote, touched live."""
    for key in TRASH_STAMPS:
        props.pop(key, None)
    conn.execute("UPDATE unified_blocks SET parent_id = 'root', position = ?, properties = ? WHERE id = ?",
                 (generate_key_between(last_child_position(conn, "root"), None), json.dumps(props), page_id))
    touch_page(conn, page_id, actor)


def tree_deletion(conn, tree: str, block_id: str, *, client: str = "") -> tuple[list, dict, list]:
    """What deleting the folder or label ``block_id`` of ``tree`` takes, read
    and nothing written: ``(rows, carried, batches)`` — the subtree as it is
    (``fetch_subtree`` rows, parent first), ``{page id: the subtree's ids it
    carries}`` for every library page filed under it, in library order, and
    the batches ``delete_tree`` applies: the tree's ``delete``, then one
    ``set`` per page taking those ids off. The agent's delete tools read it
    for their card and their revert record. OpError(404) unless
    ``block_id`` is a block of the tree (the reserved row is none); 403
    ``LOCKED`` when ``client`` is a person's and the folder is a work
    folder, inside one or above one (``filing.tree_op``: its vault deletes
    its directories, and removing the vault its folder), so a preview
    refuses as the delete would."""
    if not conn.execute("SELECT 1 FROM unified_blocks WHERE id = ? AND page_id = ?",
                        (block_id, tree)).fetchone():
        raise OpError(404, "folder not found" if tree == FOLDERS else "label not found")
    if tree == FOLDERS and work_filing.writer_of(client) == "person":
        try:
            work_filing.tree_op(marks.Tree.read(conn), {"op": "delete", "id": block_id}, "person")
        except work_filing.Refused as e:
            raise locked(e) from None
    rows = fetch_subtree(conn, block_id)
    ids = {r[0] for r in rows}
    carried, batches = {}, [(tree, [{"op": "delete", "id": block_id}])]
    for page_id, raw in conn.execute(
            f"SELECT id, properties FROM unified_blocks p WHERE parent_id = 'root' AND EXISTS ("
            f"SELECT 1 FROM json_each(p.properties, '$.{tree}') f WHERE f.value IN "
            "(SELECT value FROM json_each(?))) ORDER BY position", (json.dumps(sorted(ids)),)).fetchall():
        filed = filing(json.loads(raw), tree)
        carried[page_id] = [i for i in filed if i in ids]
        batches.append((page_id, [{"op": "set", "id": page_id,
                                   "props": {tree: [i for i in filed if i not in ids] or None}}]))
    return rows, carried, batches


def delete_tree(ws: str, conn, tree: str, block_id: str, *, actor: str,
                client: str = "") -> tuple[list, dict, list[dict]]:
    """Delete the folder or label ``block_id`` of ``tree`` with everything
    below it and take those ids off the library pages that carry them
    (``tree_deletion``), in one transaction committed here, each batch
    logged on its page (``apply_batches``). The tree's ``delete`` op files a
    deleted folder's chats into the library chat's history and
    ``after_commit`` stops its shares, as for any tree batch that deletes a
    folder. DELETE /api/folders/{id}, DELETE /api/labels/{id}, the agent's
    delete_folder / delete_label and a revert's redo run it; a caller that
    holds the write lock already may (``write_lock`` is a no-op inside a
    transaction). Returns ``(rows, carried, results)``: ``tree_deletion``'s
    first two and the batches' results, the tree's first. Raises
    ``OpError``."""
    write_lock(conn)
    try:
        rows, carried, batches = tree_deletion(conn, tree, block_id, client=client)
        results = apply_batches(conn, batches, actor=actor, client=client)
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    after_commits(ws, conn, results)
    return rows, carried, results


def record_ops(ws: str, conn, page_id: str, ops: list[dict], *, actor: str, client: str = "") -> int:
    """Log + publish ops a writer performed with its own SQL (a cross-page
    move, whose two halves are a delete on one page and an arrival on the
    other), touching the page like a batch. ``client`` is logged, sent with
    the ops and told to the commit listeners, as a batch's is. Commits."""
    now = page_now()
    touch_page(conn, page_id, actor, now=now, follow=client not in UNFOLLOWED)
    seq = _log(conn, page_id, actor, client, now, ops)
    conn.commit()
    collab.publish(ws, page_id, {"t": "ops", "seq": seq, "at": now, "actor": actor,
                                   "client": client, "ops": ops})
    notify_commit(ws, client, page_id)
    return seq


def move_across_pages(ws: str, conn, block_id: str, parent_id: str, position: str,
                      src_page_id: str, page_id: str, *, actor: str, client: str = "",
                      person: Person | None = None) -> None:
    """Move a block with its subtree under ``parent_id`` on another page.
    The op vocabulary is per page, so this is its own SQL: the subtree's
    rows take the page's id, a delete is logged on the page it leaves and a
    reload on the page it joins (each touching its page, both under
    ``client``); the subtree's comments follow it (``comments.place``), and
    so do the open suggestions on its blocks (``change_tracking.carry``).
    ``person``: the person moving it (routers/blocks.py); in Reviewing the
    move is journaled as their suggestion on the page it went to, after the
    carry, so it folds into their own new note or move there
    (``change_tracking.track``). Commits; when a suggestion moved, both
    pages' watchers hear so (``agent_changes.nudge``). Raises ``OpError``
    (``UNTRACKABLE``) with nothing written for a move too large to keep."""
    from . import agent_changes, change_tracking  # local: the journal builds on this module

    was = conn.execute("SELECT parent_id, position, kind FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()
    now = page_now()
    conn.execute("UPDATE unified_blocks SET parent_id = ?, position = ?, updated_at = ? WHERE id = ?",
                 (parent_id, position, now, block_id))
    move_subtree_to_page(conn, block_id, page_id)
    ids = [r[0] for r in fetch_subtree(conn, block_id)]
    comments.place(conn, ids, page_id)
    moved = change_tracking.carry(conn, ids, src_page_id, page_id)
    changes = {}
    if person and person.tracked and was:
        step = {"op": "move", "id": block_id, "index": 0, "parent": was[0], "position": was[1],
                "to_parent": parent_id, "to_position": position, "kind": was[2]}
        changes = change_tracking.track(conn, person=person, page_id=page_id, steps=[step], now=now,
                                        also=src_page_id)
    record_ops(ws, conn, src_page_id, [{"op": "delete", "id": block_id}], actor=actor, client=client)
    note_reload(ws, conn, page_id, actor, client=client)
    if moved or changes:
        for page in (src_page_id, page_id):
            agent_changes.nudge("", ws, page)


def note_reload(ws: str, conn, page_id: str, actor: str, *, client: str = "") -> int:
    """``log_reload`` + commit + fan-out, for writers that rewrote a page's
    tree wholesale (the subtree replace, imports into an existing page);
    ``client`` as ``record_ops`` takes it."""
    seq = log_reload(conn, page_id, actor, client=client)
    conn.commit()
    collab.publish_reload(ws, page_id, seq)
    notify_commit(ws, client, page_id)
    return seq


def log_reload(conn, page_id: str, actor: str, *, after: int = 0, client: str = "",
               follow: bool = True) -> int:
    """Log a change ops can't express (a subtree replace, an import into an
    existing page) so a catching-up client knows to refetch, and touch the
    page like any batch (``touch_page``: the home feed and the change feed).
    ``after``: a seq the entry must land above even when this log is behind
    it (a restored backup's log, which a client may have seen past —
    gamma/ws_backup.py). ``client``: the writer's, logged. ``follow`` False:
    the actor does not follow the page for it (a backup restored in place
    puts back pages no one edited). Caller commits and publishes
    (``collab.publish_reload``)."""
    now = page_now()
    touch_page(conn, page_id, actor, now=now, follow=follow and client not in UNFOLLOWED)
    return _log(conn, page_id, actor, client, now, [{"op": "reload"}], after)


def latest_seq(conn, page_id: str) -> int:
    return conn.execute(
        "SELECT COALESCE(MAX(seq), 0) FROM page_ops WHERE page_id = ?", (page_id,)).fetchone()[0]


def ops_since(conn, page_id: str, since: int) -> tuple[list[dict], bool]:
    """``(batches after seq, pruned)`` — pruned means the log no longer
    reaches back to ``since``, or what it holds after it is more than a
    catch-up carries (CATCHUP_MAX_BATCHES / CATCHUP_MAX_BYTES), or it cannot
    continue from ``since`` at all: it ends before it (the page's log was
    replaced — a backup restore — or restarted) or skips the batch right
    after it (a restore moved the page's seq forward). Either way the client
    must reload the tree. Each batch names its writer's ``batch`` ("" for
    none): a synced vault of another server asks it whether a batch of its
    landed (gamma/vault/http_remote.py ``HttpRemote.landed``)."""
    low = conn.execute(
        "SELECT MIN(seq) FROM page_ops WHERE page_id = ?", (page_id,)).fetchone()[0]
    if low is not None and since < low - 1:
        return [], True
    if since > latest_seq(conn, page_id):
        return [], True
    batches, size = [], 0
    for seq, actor, client, at, ops, batch_id in conn.execute(
            "SELECT seq, actor, client, at, ops, batch_id FROM page_ops WHERE page_id = ? AND seq > ? ORDER BY seq",
            (page_id, since)):
        if not batches and seq != since + 1:
            return [], True
        size += len(ops)
        if len(batches) >= CATCHUP_MAX_BATCHES or size > CATCHUP_MAX_BYTES:
            return [], True
        batches.append({"seq": seq, "actor": actor, "client": client, "at": at, "ops": json.loads(ops),
                        "batch": batch_id or ""})
    return batches, False
