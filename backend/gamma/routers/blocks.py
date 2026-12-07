"""Unified blocks API (/api/blocks/*) and block search."""

import json
import sqlite3
import time

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from fractional_indexing import generate_key_between
from pydantic import BaseModel

from ..auth import (actor_of, person_of, require_ws, require_ws_writer, resolve_ws, share_scope, share_via,
                    writer_client)
from ..blocks_store import (
    BLOCK_COLUMNS,
    FOLDERS,
    IN_LISTED,
    IN_PAGE,
    LABELS,
    MAX_SEARCH_PAGES,
    TREES,
    ancestor_chains,
    backlinks,
    assert_block_in_scope,
    batch_page,
    block_to_dict,
    create_page,
    delete_children,
    fetch_subtree,
    filing,
    flatten_tree,
    folder_subtree_ids,
    free_position,
    get_or_create_doc_page,
    load_json,
    new_block_id,
    page_for_doc,
    page_parents,
    page_root_id,
    pages_in_folder,
    pages_in_scope,
    second_owner_as_copy,
    subtree_refs,
    top_of,
    trash_entry,
    valid_block_id,
    write_lock,
)
from .. import cloud_auth, comments, ocr_auto, page_reading, trash, upload_gc
from ..db import connect_pages_db, page_now
from ..documents.model import document_props
from ..json_response import OrjsonResponse
from ..markdown_export import build_tree
from ..ops import (MAX_CONTENT, OpError, StorableBody, after_commits, apply_each, commit_ops, delete_page, delete_pages,
                   latest_seq, move_across_pages, note_reload, trash_page, trash_pages)
from ..storage import upload_refs
from ..textnorm import fuzzy_pattern, literal_runs
from ..work_folders.library import SQL_IN_LISTING
from .search import scope_pages

router = APIRouter(prefix="/api", tags=["blocks"])

# The Ctrl+F notes scan answers with what it found so far (``partial``)
# once it has run this long.
BLOCK_SEARCH_BUDGET_S = 2.0
# The block kinds a notes search may keep to (``kinds``): every ``kind`` a
# block of a page has (db.BLOCK_HOT_COLUMNS, blocks_store.block_kind).
SEARCH_KINDS = frozenset({"page", "note", "highlight", "link", "picture", "text_box", "ink", "sheet", "recording"})


class UBCreateRequest(StorableBody):
    parent_id: str
    content: str = ""
    properties: dict = {}
    before: str | None = None   # fractional position of the sibling before this one
    after: str | None = None    # fractional position of the sibling after this one


class UBUpdateRequest(StorableBody):
    content: str | None = None
    base: str | None = None     # the text `content` was edited from: merged, not replaced (ops.py)
    properties: dict | None = None
    base_properties: dict | None = None  # the values `properties` was computed from (an ink merge, ops.py)
    base_ids: list[str] | None = None    # an ink merge: the base file's stroke ids as the client loaded it
    batch: str | None = None    # the writer's name for this write: sent again, it is answered from the op log, not applied twice


class BulkPatch(BaseModel):
    id: str
    properties: dict


class BulkRequest(StorableBody):
    """POST /blocks/bulk: the pages to move to Recently deleted (``trash``)
    or the properties patches to apply (``patches``), one of them."""
    trash: list[str] | None = None
    patches: list[BulkPatch] | None = None


# The most pages one POST /blocks/bulk takes (the app sends library/pageBatch.js CHUNK at a time).
MAX_BULK = 1000


class UBReorderRequest(BaseModel):
    parent_id: str | None = None   # if provided, also reparents the block
    before: str | None = None
    after: str | None = None


class UBByDocCreate(BaseModel):
    default_title: str
    source_url: str | None = None
    original_filename: str | None = None
    folder: str | None = None       # a folder id: files a NEWLY created page (ignored when the page exists)


class UBPutChildrenRequest(StorableBody):
    blocks: list


class NotesSearch(BaseModel):
    """POST /block-search: the GET's q mode, kept to the folders and labels
    of the panel's chips (``folders``, ``labels``) and the pages its
    predicates keep, sent as their ids (``pages``: None for the whole
    library, [] for none) — routers/search.scope_pages — and to the block
    kinds ``in:`` keeps (``kinds``, [] for all)."""
    q: str = ""
    limit: int = 10
    case: bool = False
    whole: bool = False
    cursor: str = ""
    pages: list[str] | None = None
    folders: list[str] | None = None
    labels: list[str] | None = None
    kinds: list[str] = []


def _scan_blocks(conn, pattern, runs: list[str], case: bool, limit: int,
                 reach: set | None = None, pages: set | None = None,
                 after: tuple | None = None, kinds: list[str] | None = None) -> tuple[list, bool, str | None]:
    """The ``limit`` most recently edited blocks of the library (only ones
    in ``reach`` when a share token limits what is seen, only ones of the
    ``pages`` when the search is scoped, only ones of the ``kinds`` when
    it names some) whose
    text the fuzzy ``pattern`` matches, as ``(rows, partial, cursor)``. Its
    separator-tolerant rules ("3000" hits "3,000-qubit") can't be SQL, but
    every match contains the query's literal ``runs``
    (textnorm.literal_runs), so SQLite drops the other blocks (outside the
    GIL) and Python runs the pattern over the candidates only, newest first,
    until it has ``limit``. Past BLOCK_SEARCH_BUDGET_S it stops with what it
    found (``partial``).

    The scan goes by ``(updated_at, rowid)``, newest first — a total order,
    the index's own — so it can go on where an earlier one stopped
    (``after``, that scan's ``cursor``) without listing a block twice or
    passing one by. ``cursor`` is set when this scan stopped before the end:
    at the last block listed when another match follows it, at the last
    block read when the budget ran out (None when it read none)."""
    where, args = "", []
    for run in runs[:3]:
        if case:
            where += " AND instr(content, ?) > 0"
            args.append(run)
        else:
            where += " AND content LIKE ? ESCAPE '\\'"
            args.append("%" + run.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")
    if pages is not None:
        where += " AND page_id IN (SELECT value FROM json_each(?))"
        args.append(json.dumps(list(pages)))
    if kinds:
        where += " AND kind IN (SELECT value FROM json_each(?))"
        args.append(json.dumps(list(kinds)))
    if after is not None:
        where += " AND (updated_at, rowid) < (?, ?)"
        args.extend(after)
    deadline = time.monotonic() + BLOCK_SEARCH_BUDGET_S
    conn.set_progress_handler(lambda: time.monotonic() > deadline, 10_000)
    rows, read, stopped = [], None, False
    try:
        for n, r in enumerate(conn.execute(
                "SELECT id, content, kind, updated_at, rowid FROM unified_blocks "
                f"WHERE content != ''{where} AND {IN_PAGE} ORDER BY updated_at DESC, rowid DESC", args)):
            if (reach is None or r[0] in reach) and pattern.search(r[1]):
                if len(rows) >= limit:  # one more match: the next page has something
                    return [x[:3] for x in rows], False, _cursor_of(rows[-1]) if rows else None
                rows.append(r)
            read = r
            if n % 1000 == 999 and time.monotonic() > deadline:
                stopped = True
                break
    except sqlite3.OperationalError as e:
        if "interrupt" not in str(e):
            raise
        stopped = True
    finally:
        conn.set_progress_handler(None, 0)
    if not stopped:
        return [x[:3] for x in rows], False, None
    # Out of time: partial unless the page filled before it ran out.
    return [x[:3] for x in rows], len(rows) < limit, _cursor_of(read) if read else None


def _cursor_of(row) -> str:
    """A scanned row's place in the scan order, as the ``cursor`` text."""
    return f"{row[3]}|{row[4]}"


def _after(cursor: str) -> tuple | None:
    """A ``cursor`` back as ``(updated_at, rowid)``; None for none. 400 when
    it is no cursor."""
    if not cursor:
        return None
    at, _, rowid = cursor.rpartition("|")
    if not at or not rowid.isdigit():
        raise HTTPException(status_code=400, detail="bad cursor")
    return at, int(rowid)


def _notes_search(conn, reach: set | None, q: str, limit: int, case: bool, whole: bool,
                  after: tuple | None, pages: set | None, kinds: list[str] | None = None) -> dict | tuple:
    """The fuzzy notes search behind Ctrl+F and the [[ref]] popup, both
    forms of /block-search: the ``limit`` newest matches of ``q`` inside
    ``reach`` (a share token's blocks), the ``pages`` (None: every page)
    and the ``kinds`` (None or []: every kind), from ``after`` on, as
    ``(rows, partial, next)``; ``{"blocks": [], "error": "empty query"}``
    when ``q`` holds nothing to search."""
    pattern = fuzzy_pattern(q, case, whole)
    if pattern is None:
        return {"blocks": [], "error": "empty query"}
    if pages is not None and not pages:
        return [], False, None  # the filters reach no page
    return _scan_blocks(conn, pattern, literal_runs(q, case), case, limit, reach, pages, after, kinds)


def _blocks_answer(conn, rows, reach: set | None, limit: int | None, partial: bool = False,
                   next_cursor: str | None = None):
    """/block-search's answer for ``rows`` (``(id, content, kind)``): each
    block with its page's title and ancestors, those out of ``reach``
    dropped, at most ``limit``; ``partial`` and ``next`` when set."""
    if reach is not None:
        rows = [r for r in rows if r[0] in reach]
    if limit is not None:
        rows = rows[:limit]
    tail = {}
    if partial:
        tail["partial"] = True
    if next_cursor:
        tail["next"] = next_cursor
    if not rows:
        return {"blocks": [], **tail}
    ancestors_by_id, page_root_by_id = ancestor_chains(conn, [r[0] for r in rows])
    results = []
    for block_id, content, kind in rows:
        block = {"id": block_id, "content": content, "kind": kind}
        ancestors = ancestors_by_id.get(block_id)
        if ancestors:
            block["ancestors"] = ancestors
            block["page_root_id"] = page_root_by_id.get(block_id, block_id)
            block["page_title"] = ancestors[0]["content"]
        else:
            block["page_root_id"] = block_id
            block["page_title"] = content
        results.append(block)
    return OrjsonResponse({"blocks": results, **tail})


@router.get("/block-search")
def block_search(request: Request, q: str = "", ids: str = "", limit: int = 10,
                 case: int = 0, whole: int = 0, regex: int = 0, scope: str = "", cursor: str = ""):
    """Blocks by id (``ids``), recently edited ones (no ``q``), or the fuzzy
    notes search behind Ctrl+F and the [[ref]] popup (``case`` / ``whole``
    word). ``partial`` when the scan ran out of time. The search keeps to
    the pages inside every folder and label of ``scope`` (comma-separated
    ids), and an answer that stopped before the end carries ``next``, the
    ``cursor`` that goes on from there. The panel sends its searches as
    the POST beside this one, with the page ids its filters keep. A
    pattern of the caller's (``regex``) is refused: one catastrophic regex
    holds the GIL, and with it the whole server. Sync def: the scan runs
    in the threadpool."""
    if regex:
        raise HTTPException(status_code=400, detail="regex search is not supported")
    after = _after(cursor)
    # Through a share token: the blocks it reaches, silently — a ref chip or
    # link title in the share view resolves when its target is shared, and
    # nothing reveals whether anything else exists. Recently deleted is out
    # of everyone's reach: a [[ref]] to a trashed block resolves to nothing,
    # and no search lists one.
    share = share_scope(request)
    with connect_pages_db(resolve_ws(request)) as conn:
        reach = share.block_ids(conn) if share is not None else None
        if ids:
            id_list = [i.strip() for i in ids.split(",") if i.strip()]
            if not id_list:
                return {"blocks": []}
            placeholders = ",".join("?" * len(id_list))
            rows = conn.execute(
                f"SELECT id, content, kind FROM unified_blocks WHERE id IN ({placeholders}) AND {IN_PAGE}",
                id_list,
            ).fetchall()
            return _blocks_answer(conn, rows, reach, None)
        if not q:
            # Empty query: recently edited blocks of the pages the library
            # lists, so the [[ref]] popup (and the "/link" slash command) can
            # suggest something before the user types a filter — never a
            # work folder's notes a vault rewrote.
            rows = conn.execute(
                f"SELECT id, content, kind FROM unified_blocks WHERE content != '' AND {IN_LISTED} "
                "ORDER BY updated_at DESC" + (" LIMIT ?" if reach is None else ""),
                (limit,) if reach is None else (),
            ).fetchall()
            return _blocks_answer(conn, rows, reach, limit)
        pages = pages_in_scope(conn, [s for s in scope.split(",") if s]) if scope else None
        found = _notes_search(conn, reach, q, limit, bool(case), bool(whole), after, pages)
        if isinstance(found, dict):
            return found
        return _blocks_answer(conn, found[0], reach, limit, found[1], found[2])


@router.post("/block-search")
def block_search_post(payload: NotesSearch, request: Request):
    """The Ctrl+F panel's notes group: GET /block-search's ``q`` mode inside
    the folders and labels of its chips and the page ids its predicates
    keep (``scope_pages``; ``pages`` at most MAX_SEARCH_PAGES: 413 past it;
    [] finds nothing) and the block kinds ``in:`` keeps (``kinds``, 400 for
    one no block has), in the body, since a URL cannot carry a library's
    ids. It answers what the GET answers, a share token's reach
    (``?share=``) included: the scope only narrows what the token reaches.
    A read, though a POST (hosted.POST_READS). Sync def: the scan runs in
    the threadpool."""
    bad = sorted(set(payload.kinds) - SEARCH_KINDS)
    if bad:
        raise HTTPException(status_code=400, detail=f"unknown kind: {', '.join(bad)}")
    if payload.pages is not None and len(payload.pages) > MAX_SEARCH_PAGES:
        raise HTTPException(status_code=413, detail=f"a search names at most {MAX_SEARCH_PAGES} pages")
    after = _after(payload.cursor)
    share = share_scope(request)
    with connect_pages_db(resolve_ws(request)) as conn:
        reach = share.block_ids(conn) if share is not None else None
        pages = scope_pages(conn, payload)
        found = _notes_search(conn, reach, payload.q, payload.limit, payload.case, payload.whole, after, pages,
                              payload.kinds)
        if isinstance(found, dict):
            return found
        return _blocks_answer(conn, found[0], reach, payload.limit, found[1], found[2])


# Route order matters: static-prefix routes must come before /{block_id}

# Lookup / create BY ATTACHMENT: the page whose PDF is `doc_id`. Text-only
# pages are created by POST /api/pages (routers/pages.py).

@router.get("/blocks/by-doc/{doc_id}")
def ub_get_by_doc(doc_id: str, request: Request):
    scope = share_scope(request)
    with connect_pages_db(resolve_ws(request)) as conn:
        row = page_for_doc(conn, doc_id, BLOCK_COLUMNS)
        # A share may only learn about its own pages — refuse before revealing
        # whether any other doc id exists.
        if scope is not None and (not row or not scope.allows_page(conn, row[0])):
            raise HTTPException(status_code=403, detail="not accessible via this share link")
    if not row:
        raise HTTPException(status_code=404, detail="block not found for doc_id")
    return block_to_dict(row)


@router.post("/blocks/by-doc/{doc_id}")
def ub_get_or_create_by_doc(doc_id: str, payload: UBByDocCreate, request: Request):
    # The page carrying this PDF, created when absent (PDF ingest from the
    # app and the extension, and "Open as document" on a PDF file block) — a
    # write, so it requires a real session (never the ?share= read principal).
    # A new page filed in a work folder is refused (``create_page``: a PDF is
    # its vault's to bring there). A page made here is a person's upload: a
    # scan of it with no text may be recognized by itself (gamma/ocr_auto.py).
    ws = require_ws(request, write=True)
    actor = actor_of(request)
    with connect_pages_db(ws) as conn:
        write_lock(conn)  # the lookup and the create as one step: one page per file
        created = page_for_doc(conn, doc_id) is None
        try:
            page = get_or_create_doc_page(
                conn, doc_id, payload.default_title, payload.source_url, payload.original_filename,
                folder=payload.folder or "", ws=ws, actor=actor)
        except ValueError:
            raise HTTPException(status_code=400, detail="invalid doc_id")
        except OpError as e:
            return op_refusal(e)
    if created:
        ocr_auto.consider(ws, doc_id, page["id"], actor)
    return page


def _not_found(conn, block_id: str) -> JSONResponse:
    """The 404 of a block no page holds. For one in Recently deleted it says
    so (``trashed``: its page's trash entry, blocks_store.trash_entry) —
    what the app's "That page is in Recently deleted" notice offers Restore
    from. Members only: a share is refused before it learns anything."""
    entry = trash_entry(conn, block_id)
    if entry:
        return JSONResponse(status_code=404, content={"detail": "page is in Recently deleted",
                                                      "trashed": trash.named([entry])[0]})
    return JSONResponse(status_code=404, content={"detail": "block not found"})


def _reach(conn, block_id: str, scope) -> str | None:
    """The page ``block_id`` is or lives in, for a read: a page of the
    library, or — for a member — the folder or label tree (``batch_page``);
    None when it is neither (``_not_found`` answers). 403 for a block a
    share does not reach."""
    assert_block_in_scope(conn, block_id, scope)
    return page_root_id(conn, block_id) if scope is not None else batch_page(conn, block_id)


@router.get("/blocks/{block_id}/children")
def ub_get_children(block_id: str, request: Request, within: str = ""):
    """A block's children (block dicts); for ``root``, the library listing:
    every page the library lists and every pinned page
    (``work_folders.library.SQL_IN_LISTING``: a work folder's file only
    when it is in the library or pinned) as its ``page_summary`` (sub-pages
    too, each naming its parent and with its preview, which the pinned and
    recents strips and a label view draw; one whose top is not carried is
    left out), the folder and label trees (``_trees``), ``work_counts``
    (``_work_counts``) and ``work_changes`` (``_work_changes``) — what the
    home view draws, in one request. A folder
    share lists the pages it reaches, a work folder's files too.
    ``within`` (a folder id; 400 through a share): the pages filed in that
    folder or below it instead, whatever the library lists (``pages_in_folder``),
    which a synced vault of another server reads its folder by
    (gamma/vault/http_remote.py). Sync def: a big library's listing is thousands
    of queries, in the threadpool."""
    scope = share_scope(request)
    if scope is not None and block_id == "root" and not scope.lists_library:
        # A page share may not enumerate the owner's library; a folder share
        # lists the pages it reaches — the share view's home library.
        raise HTTPException(status_code=403, detail="not accessible via this share link")
    if within and scope is not None:
        raise HTTPException(status_code=400, detail="a share link lists its own folder")
    with connect_pages_db(resolve_ws(request)) as conn:
        if block_id == "root":
            # one read snapshot for the pages, the trees and the trees' seqs
            if not conn.in_transaction:
                conn.execute("BEGIN")
            parents = page_parents(conn)
            if within:
                ids = pages_in_folder(conn, within, parents)
                found = {r[0]: r for r in conn.execute(
                    f"SELECT {SUMMARY_COLUMNS} FROM unified_blocks WHERE id IN (SELECT value FROM json_each(?))",
                    (json.dumps(ids),))}
                rows = [found[i] for i in ids if i in found]
            elif scope is not None:
                rows = conn.execute(f"SELECT {SUMMARY_COLUMNS} FROM unified_blocks WHERE parent_id = 'root' "
                                    "ORDER BY position ASC").fetchall()
                allowed = set(scope.pages(conn))  # the allows_page rule, in one read
                rows = [r for r in rows if r[0] in allowed]
            else:
                rows = conn.execute(f"SELECT {SUMMARY_COLUMNS} FROM unified_blocks INDEXED BY idx_ub_listing "
                                    f"WHERE parent_id = 'root' AND {SQL_IN_LISTING} ORDER BY position ASC").fetchall()
                carried = {r[0] for r in rows}
                rows = [r for r in rows if top_of(parents, r[0]) in carried]
            out = {"children": [page_summary(r, page_preview(conn, r[0]), parents.get(r[0], "")) for r in rows],
                   **_trees(conn, scope, rows), "work_counts": _work_counts(conn, scope),
                   "work_changes": _work_changes(conn, scope)}
            conn.rollback()
            return OrjsonResponse(out)
        if not conn.execute("SELECT 1 FROM unified_blocks WHERE id = ?", (block_id,)).fetchone():
            raise HTTPException(status_code=404, detail="block not found")
        if _reach(conn, block_id, scope) is None:
            return _not_found(conn, block_id)
        rows = conn.execute(
            f"SELECT {BLOCK_COLUMNS} FROM unified_blocks WHERE parent_id = ? ORDER BY position ASC",
            (block_id,),
        ).fetchall()
    return OrjsonResponse({"children": [block_to_dict(r) for r in rows]})


def _trees(conn, scope, rows) -> dict:
    """The listing's ``folders`` and ``labels``: each tree's blocks nested
    under ``children`` (block dicts, siblings in order) and, for a member,
    ``seq`` — the op log's position the tree reflects, which a client
    following the tree's room catches up from. A folder share sees its
    folder (with what is below it) and the labels its pages carry."""
    if scope is None:
        return {tree: {"seq": latest_seq(conn, tree),
                       "children": (build_tree(fetch_subtree(conn, tree), tree) or {"children": []})["children"]}
                for tree in TREES}
    folder = build_tree(fetch_subtree(conn, scope.folder), scope.folder) if scope.folder else None
    at = SUMMARY_PROPS.index(LABELS)
    carried = {i for r in rows for i in filing({LABELS: load_json(r[5])[at]}, LABELS)}
    labels = [block_to_dict(r) for r in conn.execute(
        f"SELECT {BLOCK_COLUMNS} FROM unified_blocks WHERE page_id = ? AND id IN (SELECT value FROM json_each(?)) "
        "ORDER BY position", (LABELS, json.dumps(sorted(carried))))]
    return {FOLDERS: {"children": [folder] if folder and folder["kind"] == "folder" else []},
            LABELS: {"children": [{**label, "children": []} for label in labels]}}


def _work_counts(conn, scope) -> dict[str, int]:
    """The listing's ``work_counts``: ``{folder id: n}``, the files filed
    directly in each directory of every work folder (their ``first_folder``,
    by ``idx_ub_dir``), which the listing leaves out and a folder's count
    still shows; a folder share's only for the folders it reaches."""
    counts = {folder: n for folder, n in conn.execute(
        "SELECT first_folder, COUNT(*) FROM unified_blocks INDEXED BY idx_ub_dir WHERE parent_id = 'root' "
        "AND work_folder IS NOT NULL GROUP BY first_folder") if isinstance(folder, str)}
    if scope is not None:
        reach = folder_subtree_ids(conn, scope.folder)
        counts = {folder: n for folder, n in counts.items() if folder in reach}
    return counts


WORK_CHANGES = 500  # the change log's last seqs the listing's ``work_changes`` reads


def changes_seq(conn) -> int:
    """The workspace change log's last seq (``page_changes``), 0 for none."""
    return conn.execute("SELECT COALESCE(MAX(seq), 0) FROM page_changes").fetchone()[0]


def _work_changes(conn, scope) -> dict:
    """The listing's ``work_changes``: ``{seq, since, dirs}``, ``seq`` the
    change log's last (``changes_seq``), ``dirs`` ``{folder id: seq}``, the
    last write to a file filed right in each directory of a work folder
    (its ``first_folder``) among the writes after ``since`` (the last
    WORK_CHANGES seqs), a folder share's only for the folders it reaches. A
    directory's rows read at a seq (``GET /folders/{id}/pages`` answers
    it) of at least ``since`` are as the files stand while ``dirs`` names
    no later write to that directory: a file renamed on disk, which changes
    no count, is a write to its page. One seek of the log's seq index and a
    row per page written."""
    seq = changes_seq(conn)
    since = max(0, seq - WORK_CHANGES)
    dirs = {folder: n for folder, n in conn.execute(
        "SELECT ub.first_folder, MAX(pc.seq) FROM page_changes pc JOIN unified_blocks ub ON ub.id = pc.page_id "
        "WHERE pc.seq > ? AND ub.work_folder IS NOT NULL GROUP BY ub.first_folder", (since,)) if isinstance(folder, str)}
    if scope is not None and dirs:
        reach = folder_subtree_ids(conn, scope.folder)
        dirs = {folder: n for folder, n in dirs.items() if folder in reach}
    return {"seq": seq, "since": since, "dirs": dirs}


# What the library listing carries of a page's properties: what the home
# view's cards and filters, quick open, the chat and link pickers and the
# DOI / arXiv link matching read (docs/dev/api.md "The library listing"):
# the page's document whole (``doc``: its format, name, address, and
# whether it is read where it is, gamma/documents/model.py), the mark of
# the page that holds PDFs read in place (opened_files), which the page
# menus read, and a work folder's stamps (``work_folder``, ``library``,
# ``file_name``: gamma/work_folders/library.py), by which the client tells a
# file from a library page. The rest — bibtex, ppt_cite, summary, the rest
# of meta, … — comes with the page itself (GET /blocks/{id}).
SUMMARY_PROPS = ("doc", "folders", "labels", "pinned", "seeded", "opened_files", "work_folder", "library",
                 "file_name")
SUMMARY_META = ("title", "authors", "year", "venue", "volume", "doi", "arxiv_id")
SUMMARY_COLUMNS = ("id, position, content, created_at, updated_at, json_extract(properties, "
                   + ", ".join([f"'$.{k}'" for k in SUMMARY_PROPS] + [f"'$.meta.{k}'" for k in SUMMARY_META])
                   + ")")


def page_summary(row, preview: str, parent: str = "") -> dict:
    """A page as the library listing has it, from a ``SUMMARY_COLUMNS`` row:
    ``{id, content, position, created_at, updated_at, preview, parent,
    properties}`` — ``parent`` the page's effective parent
    (blocks_store.page_parents; '' for a library page), ``properties``
    holding the SUMMARY_PROPS the page has, and ``meta`` with the
    SUMMARY_META fields it has. SQLite picks them out (one ``json_extract``
    of several paths, a JSON array), so a page's big properties are never
    parsed here."""
    values = load_json(row[5])
    props = {k: v for k, v in zip(SUMMARY_PROPS, values) if v is not None}
    meta = {k: v for k, v in zip(SUMMARY_META, values[len(SUMMARY_PROPS):]) if v is not None}
    if meta:
        props["meta"] = meta
    return {"id": row[0], "content": row[2] or "", "position": row[1], "created_at": row[3],
            "updated_at": row[4], "preview": preview, "parent": parent, "properties": props}


def summaries(conn, ids: list[str]) -> dict:
    """The live root pages among ``ids`` as ``SUMMARY_COLUMNS`` rows, by
    id. ``+parent_id``, as ops' lookups write it: the planner otherwise
    takes idx_ub_parent and walks every root row, a work folder's 20,000
    files among them, for a few ids."""
    return {r[0]: r for r in conn.execute(
        f"SELECT {SUMMARY_COLUMNS} FROM unified_blocks WHERE +parent_id = 'root' "
        "AND id IN (SELECT value FROM json_each(?))", (json.dumps(ids),))}


PREVIEW_CHARS = 240
_PREVIEW_BLOCKS = 5


def page_preview(conn, page_id: str) -> str:
    """A page's ``preview`` in the library listing — the first ~PREVIEW_CHARS
    characters of its first few child blocks that are no highlight, joined
    with " · "; "" when it has none. One index seek (idx_ub_parent walks the
    page's children in order and stops at the fifth), so the listing's cost
    follows the pages listed, never the blocks in the library."""
    preview = ""
    for (content,) in conn.execute(
            "SELECT content FROM unified_blocks WHERE parent_id = ? AND content != '' "
            "AND kind != 'highlight' ORDER BY position LIMIT ?", (page_id, _PREVIEW_BLOCKS)):
        if len(preview) >= PREVIEW_CHARS:
            break
        piece = " ".join(content.split())
        preview = f"{preview} · {piece}" if preview else piece
    return preview[:PREVIEW_CHARS]


@router.get("/blocks/{block_id}/subtree")
def ub_get_subtree(block_id: str, request: Request):
    """The block with its whole subtree. For a page — or the pseudo-page
    ``folders`` / ``labels``, a member's read of a whole tree — ``seq`` is
    the op log's position this tree reflects: the live session catches up
    from it. A page's carries ``reading``: whether the caller set it to
    Reading (gamma/page_reading.py), never through a share link."""
    scope = share_scope(request)
    with connect_pages_db(resolve_ws(request)) as conn:
        if _reach(conn, block_id, scope) is None:
            return _not_found(conn, block_id)
        # One read snapshot for the tree and its seq: a batch committed
        # between two separate reads would be counted but missing, and the
        # client would never learn of it (a block it deleted stays on screen).
        if not conn.in_transaction:
            conn.execute("BEGIN")
        rows = fetch_subtree(conn, block_id)
        page = bool(rows) and rows[0][1] == "root"
        seq = latest_seq(conn, block_id) if page or (rows and block_id in TREES) else None
        reading = page and scope is None and page_reading.reading(conn, request.state.user_id or "", block_id)
        conn.rollback()
    if not rows:
        raise HTTPException(status_code=404, detail="block not found")
    out = {"block": build_tree(rows, block_id)}
    if seq is not None:
        out["seq"] = seq
    if page:
        out["reading"] = reading
    return OrjsonResponse(out)


@router.get("/blocks/{block_id}/backlinks")
def ub_get_backlinks(block_id: str, request: Request):
    """Return all blocks that reference `block_id` via [[block_id]] syntax
    (or [[block_id|words]])."""
    # Backlinks span the whole library by nature, so a share link can't use
    # them without leaking other pages.
    if share_scope(request) is not None:
        raise HTTPException(status_code=403, detail="not accessible via this share link")
    with connect_pages_db(resolve_ws(request)) as conn:
        rows = backlinks(conn, block_id)
        if not rows:
            return {"backlinks": []}

        ancestors_by_id, page_root_by_id = ancestor_chains(conn, [r[0] for r in rows])

        results = []
        for bid, content, _page in rows:
            ancestors = ancestors_by_id.get(bid)
            results.append({
                "id": bid,
                "content": content,
                "page_root_id": page_root_by_id.get(bid, bid),
                "page_title": ancestors[0]["content"] if ancestors else content,
            })
    return {"backlinks": results}


@router.get("/blocks/{block_id}")
def ub_get_block(block_id: str, request: Request):
    scope = share_scope(request)
    with connect_pages_db(resolve_ws(request)) as conn:
        if _reach(conn, block_id, scope) is None:
            return _not_found(conn, block_id)
        row = conn.execute(
            f"SELECT {BLOCK_COLUMNS} FROM unified_blocks WHERE id = ?",
            (block_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="block not found")
    return block_to_dict(row)


def op_refusal(e: OpError) -> JSONResponse:
    """A refused write as a route answers it: ``{detail, conflict?}`` with
    its status, the conflict saying what refused it (``ops.LOCKED``: a work
    folder's file or directory is its vault's, docs/dev/work_folders.md "The
    op rule"), as the ops route answers one (routers/collab.py)."""
    return JSONResponse(status_code=e.status,
                        content={"detail": e.detail, **({"conflict": e.conflict} if e.conflict else {})})


def _ops(ws: str, page_id: str, ops: list[dict], request: Request, scope, client: str = "", batch: str = "") -> dict:
    """Apply ops to a page on behalf of the request, logged under
    ``client`` (``writer_client``'s, where the route takes the vault's): a
    share editor is confined to the shared pages; a person's write is
    theirs (``person_of``: refused on a page they set to Reading, a
    suggestion in Reviewing, gamma/change_tracking.py); a refused batch
    raises its OpError, which the route answers (``op_refusal``), or
    ``page_reading.PageReading``. ``batch``: the writer's name for the
    write, which a retry of it answers from the log (``ops.apply_ops``)."""
    if scope is not None:
        with connect_pages_db(ws) as conn:
            if not scope.allows_page(conn, page_id):
                raise HTTPException(status_code=403, detail="not accessible via this share link")
    return commit_ops(ws, page_id, ops, actor=actor_of(request), client=client, share_scoped=scope is not None,
                      batch_id=batch[:64], via=share_via(request), person=person_of(request, client))


@router.post("/blocks")
def ub_create_block(payload: UBCreateRequest, request: Request):
    block_id = new_block_id()
    ws = require_ws_writer(request)
    scope = share_scope(request)
    try:
        props = document_props(payload.properties)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if payload.parent_id == "root":
        # A new page: not an op on any page. Share editors never get here.
        if scope is not None:
            raise HTTPException(status_code=403, detail="not accessible via this share link")
        new_pos = ""  # neither neighbour named: last in the library
        if payload.before is not None or payload.after is not None:
            try:
                new_pos = generate_key_between(payload.before, payload.after)
            except Exception as e:
                raise HTTPException(status_code=400, detail=f"invalid before/after: {e}")
        with connect_pages_db(ws) as conn:
            write_lock(conn)  # the owner looked up and the page made as one step
            try:  # judged by the work-folder rule (blocks_store.create_page)
                return create_page(conn, payload.content, second_owner_as_copy(conn, props), actor=actor_of(request),
                                   client=writer_client(request), block_id=block_id, position=new_pos)
            except OpError as e:
                return op_refusal(e)
    with connect_pages_db(ws) as conn:
        page_id = page_root_id(conn, payload.parent_id)
    if not page_id:
        raise HTTPException(status_code=404, detail="parent block not found")
    try:
        position = generate_key_between(payload.before, payload.after)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"invalid before/after: {e}")
    try:
        _ops(ws, page_id, [{"op": "insert", "id": block_id, "parent": payload.parent_id,
                            "position": position, "content": payload.content,
                            "props": props}], request, scope)
    except OpError as e:
        return op_refusal(e)
    with connect_pages_db(ws) as conn:
        row = conn.execute(f"SELECT {BLOCK_COLUMNS} FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()
    if not row:  # deleted by someone else the moment it was made
        raise HTTPException(status_code=404, detail="block not found")
    return block_to_dict(row)


@router.put("/blocks/{block_id}")
def ub_update_block(block_id: str, payload: UBUpdateRequest, request: Request):
    """Content and/or a properties PATCH (a null value deletes the key).
    With ``base`` (the text the client's ``content`` was computed from) the
    edit is merged into a block that changed meanwhile instead of replacing
    it — the answer's ``content`` is the text actually stored. Likewise
    ``base_properties``: an ink group's ``ink_url`` whose base is not the
    stored one is merged by stroke, a text box's ``text_box`` and a
    picture's ``picture`` key by key, and the answer's ``properties`` is the
    patch actually applied (it names the merged file, box or picture). An
    ink merge may carry ``base_ids`` (the base file's stroke ids) and
    answers ``ink_conflict: {clean, lost_ours, returned}``
    ([handwriting.md](../../docs/dev/handwriting.md) "Two writers, one
    group"). ``batch`` names the write: the same batch sent again (its
    answer was lost) is answered from the op log with what it applied then
    and its ``seq``, not applied twice. The answer carries the block's
    ``page_id`` and the batch's ``seq``."""
    ws = require_ws_writer(request)
    scope = share_scope(request)
    with connect_pages_db(ws) as conn:
        page_id = page_root_id(conn, block_id)
    if not page_id:
        raise HTTPException(status_code=404, detail="block not found")
    op = {"op": "set", "id": block_id}
    if payload.content is not None:
        op["content"] = payload.content
        if payload.base is not None:
            op["base"] = payload.base
    if payload.properties is not None:
        op["props"] = payload.properties
        if payload.base_properties:
            op["base_props"] = payload.base_properties
            if payload.base_ids is not None:
                op["base_ids"] = payload.base_ids
    try:
        result = _ops(ws, page_id, [op], request, scope, batch=payload.batch or "")
    except OpError as e:
        return op_refusal(e)
    out = {"ok": True, "updated_at": result["at"], "seq": result["seq"], "page_id": page_id}
    if block_id in result.get("ink_conflicts", {}):
        out["ink_conflict"] = result["ink_conflicts"][block_id]
    if payload.content is not None:
        out["content"] = result["ops"][0].get("content", payload.content)
    if payload.properties is not None:
        out["properties"] = result["ops"][0].get("props", payload.properties)
    return out


@router.delete("/blocks/{block_id}")
def ub_delete_block(block_id: str, request: Request):
    if block_id == "root":
        raise HTTPException(status_code=400, detail="cannot delete root block")
    ws = require_ws_writer(request)
    scope = share_scope(request)
    with connect_pages_db(ws) as conn:
        page_id = page_root_id(conn, block_id)
        if not page_id:
            raise HTTPException(status_code=404, detail="block not found")
        if page_id == block_id:
            # Deleting a page: not an op on the page's blocks. It goes to
            # Recently deleted (gamma/trash.py) — on a share host, whose pages
            # are published copies, for good. Its room (if any) is told to
            # reload, which surfaces the 404.
            if scope is not None:
                raise HTTPException(status_code=403, detail="share editors cannot delete the shared page")
            actor, client = actor_of(request), writer_client(request)
            if cloud_auth.settings()["share_host"]:
                delete_page(ws, conn, block_id, actor=actor, client=client)
                return {"ok": True, "id": block_id}
            try:
                entry = trash_page(ws, conn, block_id, actor=actor, client=client)
            except OpError as e:
                return op_refusal(e)
            return {"ok": True, "id": block_id, "trashed": trash.named([entry])[0]}
    try:
        _ops(ws, page_id, [{"op": "delete", "id": block_id}], request, scope, writer_client(request))
    except OpError as e:
        return op_refusal(e)
    return {"ok": True, "id": block_id}


def _refused(block_id: str, status: int, detail: str, conflict: str = "") -> dict:
    return {"id": block_id, "ok": False, "status": status, "detail": detail,
            **({"conflict": conflict} if conflict else {})}


@router.post("/blocks/bulk")
def ub_bulk(payload: BulkRequest, request: Request):
    """The library's bulk actions in one request: ``DELETE /blocks/{id}`` of
    many pages (``trash``) or ``PUT /blocks/{id}``'s properties patch of
    many blocks (``patches``), in one transaction, each page checked and
    answered as its own request would be, and one refused leaving the
    others to go. → ``{results: [{id, ok: true, …} | {id, ok: false,
    status, detail, conflict?}]}``, in the order asked: a trashed page carries
    ``trashed`` (its entry), a patch ``seq``, ``updated_at`` and the
    ``properties`` applied. Workspace editors, never through a share link
    (a share editor may neither delete a page nor change a page root's
    properties). 400 unless exactly one of the two is given, 413 past
    ``MAX_BULK``."""
    ws = require_ws_writer(request)
    if share_scope(request) is not None:
        raise HTTPException(status_code=403, detail="not accessible via this share link")
    if (payload.trash is None) == (payload.patches is None):
        raise HTTPException(status_code=400, detail="give trash or patches")
    asked = payload.trash if payload.trash is not None else [p.id for p in payload.patches]
    if len(asked) > MAX_BULK:
        raise HTTPException(status_code=413, detail=f"too many pages in one request (>{MAX_BULK})")
    actor, client = actor_of(request), writer_client(request)
    out: dict[int, dict] = {}
    with connect_pages_db(ws) as conn:
        roots = [page_root_id(conn, block_id) for block_id in asked]
        if payload.trash is not None:
            # DELETE /blocks/{id} of a page root; a block inside a page is no bulk trash
            for i, (block_id, root) in enumerate(zip(asked, roots)):
                if not root:
                    out[i] = _refused(block_id, 404, "block not found")
                elif root != block_id:
                    out[i] = _refused(block_id, 400, "not a page")
            todo = [i for i in range(len(asked)) if i not in out]
            ids = [asked[i] for i in todo]
            if cloud_auth.settings()["share_host"]:  # a share host's pages go for good, as one DELETE's
                done = [_refused(block_id, r.status, r.detail, r.conflict) if isinstance(r, OpError)
                        else {"id": block_id, "ok": True}
                        for block_id, r in zip(ids, delete_pages(ws, conn, ids, actor=actor, client=client))]
            else:
                entries = trash_pages(ws, conn, ids, actor=actor, client=client)
                shown = trash.named([e for e in entries if not isinstance(e, OpError)])
                done = []
                for block_id, entry in zip(ids, entries):
                    done.append(_refused(block_id, entry.status, entry.detail, entry.conflict)
                                if isinstance(entry, OpError)
                                else {"id": block_id, "ok": True, "trashed": shown.pop(0)})
            out.update(zip(todo, done))
        else:
            for i, (patch, root) in enumerate(zip(payload.patches, roots)):
                if not root:
                    out[i] = _refused(patch.id, 404, "block not found")
            todo = [i for i in range(len(asked)) if i not in out]
            batches = [(roots[i], [{"op": "set", "id": asked[i], "props": payload.patches[i].properties}])
                       for i in todo]
            try:
                results = apply_each(conn, batches, actor=actor, client=client)
                conn.commit()
            except BaseException:
                conn.rollback()
                raise
            after_commits(ws, conn, [r for r in results if not isinstance(r, OpError)])
            for i, r in zip(todo, results):
                out[i] = (_refused(asked[i], r.status, r.detail, r.conflict) if isinstance(r, OpError)
                          else {"id": asked[i], "ok": True, "updated_at": r["at"], "seq": r["seq"],
                                "properties": r["ops"][0].get("props", payload.patches[i].properties)})
    return {"results": [out[i] for i in range(len(asked))]}


def _tree_rows(blocks: list, parent_id: str, now: str) -> list[dict]:
    """``flatten_tree`` of a request's nested blocks, validated like the ops
    it stands in for: objects only, ids of the block-id shape and never a
    reserved one (a node without one gets a fresh id), text no longer than
    an op may write, properties an object when given."""
    rows: list = []
    try:
        flatten_tree(blocks, parent_id, rows, now)
    except (AttributeError, TypeError):
        raise HTTPException(status_code=400, detail="blocks must be a tree of objects")
    for r in rows:
        if not valid_block_id(r["id"]):
            raise HTTPException(status_code=400, detail=f"invalid block id: {r['id']!r}")
        if not isinstance(r["content"], str):
            raise HTTPException(status_code=400, detail=f"block {r['id']}: content must be text")
        if len(r["content"]) > MAX_CONTENT:
            raise HTTPException(status_code=413, detail="content too long")
        if not isinstance(r["properties"], dict):
            raise HTTPException(status_code=400, detail=f"block {r['id']}: properties must be an object")
    return rows


@router.put("/blocks/{block_id}/children")
def ub_put_children(block_id: str, payload: UBPutChildrenRequest, request: Request):
    """Replace all children of a block with the provided nested tree (bulk
    paths — a duplicated page, tests; the editor sends ops), in one
    transaction: a tree that cannot be written (an id another block
    already has: 409) leaves the old children in place. The threads of the
    old children that do not come back are hidden as on a delete
    (``comments.orphan``); the rows written show theirs again, a share
    editor's only those this page held (``comments.place``). The page's room is told to reload. Never the
    library itself: ``root``'s children are the pages, created and deleted
    one by one."""
    if block_id == "root":
        raise HTTPException(status_code=400, detail="cannot replace the children of root")
    now = page_now()
    rows = _tree_rows(payload.blocks, block_id, now)
    for r in rows:
        try:
            r["properties"] = document_props(r["properties"])
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    ws = require_ws_writer(request)
    scope = share_scope(request)
    with connect_pages_db(ws) as conn:
        write_lock(conn)
        try:
            if not conn.execute("SELECT 1 FROM unified_blocks WHERE id = ?", (block_id,)).fetchone():
                raise HTTPException(status_code=404, detail="block not found")
            assert_block_in_scope(conn, block_id, scope)
            page_id = page_root_id(conn, block_id)
            if page_id is None:
                raise HTTPException(status_code=404, detail="block not found")  # in Recently deleted
            old_rows = [r for r in fetch_subtree(conn, block_id) if r[0] != block_id]
            old_refs = subtree_refs(old_rows)
            delete_children(conn, block_id)
            try:
                conn.executemany(
                    f"INSERT INTO unified_blocks ({BLOCK_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    [(r["id"], r["parent_id"], r["position"], r["content"],
                      json.dumps(r["properties"]), r["created_at"], r["updated_at"], page_id) for r in rows])
            except sqlite3.IntegrityError:
                raise HTTPException(status_code=409, detail="a block id in the tree is already taken")
            # the old children that did not come back hide their threads; the rows written show theirs
            new_ids = {r["id"] for r in rows}
            comments.orphan(conn, [r[0] for r in old_rows if r[0] not in new_ids], now)
            comments.place(conn, new_ids, page_id, any_page=scope is None)
            conn.execute("UPDATE unified_blocks SET updated_at = ? WHERE id = ?", (now, block_id))
            new_refs = set().union(*(upload_refs(r["content"], r["properties"]) for r in rows))
            upload_gc.claim(conn, new_refs - old_refs)
            # the reload is logged and the page touched in the same
            # transaction as the rows: the change feed never misses a replace
            note_reload(ws, conn, page_id, actor_of(request))
        except BaseException:
            conn.rollback()
            raise
        upload_gc.schedule(ws, old_refs - new_refs)
    return {"ok": True, "count": len(rows), "updated_at": now}


@router.post("/blocks/{block_id}/reorder")
def ub_reorder_block(block_id: str, payload: UBReorderRequest, request: Request):
    """Move a block: within its page (an op) or to another page
    (``parent_id`` there — the source room sees a delete, the target
    room reloads; the suggestions on what moved go with it). A person's
    move to another page is refused when they set either page to Reading,
    and in Reviewing it is their suggestion on the page it went to
    (``ops.move_across_pages``, gamma/change_tracking.py: a ``move`` whose
    way back is to the other page, ``ai_revert._plan_move``'s ``across``,
    or the place of their own new note), journaled in the move's own
    transaction."""
    if block_id == "root":
        raise HTTPException(status_code=400, detail="cannot reorder root block")
    ws = require_ws_writer(request)
    scope = share_scope(request)
    if scope is not None and payload.parent_id == "root":
        raise HTTPException(status_code=403, detail="not accessible via this share link")
    try:
        new_pos = generate_key_between(payload.before, payload.after)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"invalid before/after: {e}")
    with connect_pages_db(ws) as conn:
        # One snapshot for the checks and a cross-page move's writes, which
        # commit together with the source page's log row (record_ops).
        write_lock(conn)
        src_page = page_root_id(conn, block_id)
        if not src_page:
            raise HTTPException(status_code=404, detail="block not found")
        if scope is not None and (src_page == block_id or not scope.allows_page(conn, src_page)):
            raise HTTPException(status_code=403, detail="not accessible via this share link")
        if src_page == block_id:
            raise HTTPException(status_code=400, detail="pages are reordered through the library, not here")
        row = conn.execute("SELECT parent_id FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()
        parent = payload.parent_id or row[0]
        dst_page = page_root_id(conn, parent)
        if not dst_page:
            raise HTTPException(status_code=404, detail="parent block not found")
        if dst_page != src_page:
            if scope is not None:
                raise HTTPException(status_code=403, detail="not accessible via this share link")
            if parent in {r[0] for r in fetch_subtree(conn, block_id)}:
                raise HTTPException(status_code=400, detail="cannot move a block into its own subtree")
            person = person_of(request)
            for page in (src_page, dst_page) if person else ():
                if page_reading.reading(conn, person.account, page):
                    raise page_reading.PageReading(page)
            new_pos = free_position(conn, parent, new_pos, block_id)  # re-keyed like an op's move
            try:
                move_across_pages(ws, conn, block_id, parent, new_pos, src_page, dst_page,
                                  actor=actor_of(request), person=person)
            except OpError as e:
                conn.rollback()
                return op_refusal(e)
            return {"ok": True, "id": block_id, "position": new_pos}
    try:
        result = _ops(ws, src_page, [{"op": "move", "id": block_id, "parent": parent,
                                        "position": new_pos}], request, scope)
    except OpError as e:
        return op_refusal(e)
    return {"ok": True, "id": block_id, "position": result["ops"][0]["position"]}
