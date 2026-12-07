"""Unreferenced uploads: kept for RETAIN_S, then purged.

A stored file (``uploads/<name>``) is in use while a block names it —
``/api/uploads/<name>`` in its content or properties, a block's ``doc``
(the file it stores, reads in place, caches or shows as a copy),
or a highlight's ``pdf_position.doc_id`` or ``prev.doc_id``, the file its
rectangles were measured on, which a pending highlight holds until it is
resolved (its reference, matched from at every later replacement) (``storage.upload_refs``, the one grammar) — while an AI chat
names it, while an open ``zotero_file`` conflict keeps it (Zotero's PDF
a Zotero link kept when Gamma's went over it, for that conflict's
"theirs", gamma/zotero_sync_pdfs.py), and while an open comment thread
holds the version it was opened on (its root's ``anchor``,
gamma/annotations/kept.py: released at its resolve, claimed again at a
reopen). When the last reference goes the
file is NOT deleted: its name goes into the workspace's ``upload_orphans``
table (pages.db: ``name``, ``since``) and the file stays stored, served as
before — so an undo, a cut pasted in a later batch, an AI edit, an ink undo
or a re-attached PDF finds it again. A reference that comes back clears the
row. A file still unreferenced RETAIN_S after both its row's ``since`` and
its own mtime (an upload of the same bytes re-dates it,
``storage._store``, under the workspace's ``guard``) is purged. A file
``retain`` named (a PDF a sync replaced with a newer build) is kept for its
own ``keep_s`` instead, counted the same way: its row in
``upload_retention`` (pages.db: ``name``, ``keep_s``, ``since``) applies
once nothing references the file, and a reference written to the file
again removes it. Only a file nothing shows any more gets one: a file
another page still carries or shows (its ``doc``, an image) or a Zotero
conflict keeps holds RETAIN_S for when that reference
goes too. Nothing here touches the quota: an unreferenced file counts like
any stored one until it goes. Files are listed, dated and deleted through
the store's calls (gamma/storage.py).

Who notices what:

- An op batch knows the names it dropped and the ones it added
  (``ops._Batch``). The added ones clear their rows inside the batch's own
  transaction (``claim``); the dropped ones go to ``schedule`` — a check
  DEBOUNCE_S later on this module's thread, never on the request.
  ``PUT /blocks/{id}/children`` does both, ``ops.delete_page`` schedules
  the names the page held, ``blocks_store.create_page`` claims its PDF
  (what a trashed copy it replaces held is left to ``reconcile``). A batch
  that drops nothing (typing in a block that keeps its image) costs nothing.
- ``retain``, after a replacement that asked for a short life for the
  outgoing file, records that file's row at once when nothing references
  it: UPLOAD_GRACE_S is for an upload not attached yet, and this one was.
  A file some block still shows gets no short life at all.
- ``reconcile`` is the whole picture of one workspace in one pass: one scan
  of the blocks that mention an upload, diffed against the stored files
  (``storage.list``) — a row for every unreferenced file past UPLOAD_GRACE_S (an
  upload is stored before the block naming it is written), the rows of
  referenced or vanished files cleared (and the ``upload_retention`` rows
  of vanished ones and of ones a block shows again), then the purge. The
  thread runs it for every workspace FIRST_PASS_S after startup and every
  RECONCILE_EVERY_S after: the safety net for writers that bypass the op
  path (imports, a restore, a mirror).
- The purge reads the references again under the write lock, so no batch
  can add one while it deletes, and each due file's date (``storage.stat``,
  one file at a time, never a listing of the workspace while writers wait),
  and refuses a database that looks wrong (``purge_blocker``): logged as a
  warning, nothing deleted. It deletes at most ``purge_cap`` files, the
  longest due first; the due files past the cap wait for the next full
  pass, a warning saying how many (a big Empty of Recently deleted makes
  hundreds due on one day, and they go a cap at a time). A purged PDF's
  recognized text (gamma/pdf_ocr.py) goes with it (``pdf_ocr.drop``).

Docs: docs/dev/user_db.md "Stored files".
"""

import json
import sqlite3
import threading
import time

from . import pdf_ocr, storage
from .db import connect_pages_db, page_now, parse_stamp, workspace_ids, ws_dir
from .documents.model import stored_name
from .logbuf import log
from .storage import UPLOAD_REF_RE, upload_refs

RETAIN_S = 30 * 86400         # how long an unreferenced file is kept
UPLOAD_GRACE_S = 15 * 60      # a younger file is never recorded (upload → attach window)
DEBOUNCE_S = 2.0              # a check runs this long after the last batch that dropped a name
FIRST_PASS_S = 60             # the first full pass, after startup
RECONCILE_EVERY_S = 6 * 3600  # the full pass's cadence afterwards
PARTIAL_MAX_AGE_S = 86400     # a temp file (a write, an upload in parts) older than this is a dead one

# One purge deletes at most PURGE_MAX files, and at most PURGE_SHARE of the
# workspace's files when that is over PURGE_FLOOR (``purge_cap``); the rest
# wait for the next full pass.
PURGE_MAX = 100
PURGE_FLOOR = 10
PURGE_SHARE = 0.2


# --- references ----------------------------------------------------------------------

def referenced(conn) -> set[str]:
    """Every stored-file name the workspace's blocks reference (``_references``)."""
    return _references(conn)[0]


def _references(conn) -> tuple[set[str], set[str]]:
    """``(every name referenced, the names shown)``: every stored-file name
    the workspace's blocks reference, lowercased
    (compared without case, as the old ``LIKE`` did), in one pass over the
    rows that mention an upload or name a file by its stem: a block's
    ``doc`` (a copy's too, whose address is not stored), or a ``"doc_id"``
    in the properties (a highlight's position and its ``prev``; only rows
    that hold the word are parsed for it) — every
    one its AI chats name: a picture attached to a message is a stored
    upload the conversation points at (``/api/uploads/<name>`` in the saved
    messages' JSON, the one grammar; gamma/ai_pictures.py), in the active
    conversations and the archived ones alike — the PDF each open
    ``zotero_file`` conflict keeps (its ``base``'s ``doc_id``, ``_kept_pdf``): resolved
    ("keep", or "theirs", which makes it a page's PDF) or gone with its
    link, it is a file like any other — every one a change of the journal
    names (``agent_changes``' revert records: the file a deleted block, a
    replaced drawing or picture had, which only that record names until a
    Reject or an undo writes it back) — and the version each open comment
    thread was opened on (its root's anchor, ``annotations.kept.held_files``).
    The names shown are the same less those only a highlight's position or
    a thread holds, and a work folder's build (``storage.upload_refs`` with
    ``held=False``)."""
    names, shown = set(), set()
    for content, props in conn.execute(
            "SELECT content, properties FROM unified_blocks WHERE instr(content, '/api/uploads/') > 0 "
            "OR instr(properties, '/api/uploads/') > 0 OR doc_id IS NOT NULL "
            "OR instr(properties, '\"doc_id\"') > 0 OR instr(properties, '\"doc\"') > 0"):
        names.update(n.lower() for n in upload_refs(content or "", props or "{}"))
        shown.update(n.lower() for n in upload_refs(content or "", props or "{}", held=False))
    try:
        kept = conn.execute("SELECT base FROM sync_conflicts WHERE resolved = 0 AND kind = 'zotero_file'").fetchall()
    except sqlite3.OperationalError:  # a database from before the table existed
        kept = []
    for (base,) in kept:
        found = {n.lower() for n in _kept_pdf(base)}
        names |= found
        shown |= found
    for table, column in (("chats", "messages"), ("chat_history", "messages"), ("agent_changes", "revert")):
        try:
            rows = conn.execute(f"SELECT {column} FROM {table} WHERE instr({column}, '/api/uploads/') > 0")
        except sqlite3.OperationalError:  # a database from before the table existed
            continue
        for (text,) in rows:
            found = {n.lower() for n in UPLOAD_REF_RE.findall(text or "")}
            names |= found
            shown |= found
    from .annotations.kept import held_files  # local: kept reaches comments and blocks_store, which import this module

    names |= {n.lower() for n in held_files(conn)}
    return names, shown


def _kept_pdf(base) -> set[str]:
    """The stored PDF a ``zotero_file`` conflict's ``base`` (JSON,
    ``{"doc_id": kept, …}``: gamma/zotero_sync_pdfs.py) keeps: none for a
    malformed one or ``storage.UNSTORED``."""
    try:
        kept = json.loads(base or "{}")
    except ValueError:
        return set()
    doc = storage.stored_pdf_stem(kept.get("doc_id") if isinstance(kept, dict) else None)
    return {stored_name(doc, ".pdf")} if doc else set()


def claim(conn, names) -> None:
    """Clear the rows of ``names``, and the shorter life ``retain`` gave
    them: the writer holding ``conn`` just wrote a reference to them
    (inside its own transaction — the caller commits)."""
    if names:
        rows = [(n,) for n in names]
        conn.executemany("DELETE FROM upload_orphans WHERE name = ? COLLATE NOCASE", rows)
        conn.executemany("DELETE FROM upload_retention WHERE name = ?", rows)  # its column ignores case


def retain(ws: str, name: str, keep_s: int) -> None:
    """Keep the stored file ``name`` for ``keep_s`` seconds instead of
    RETAIN_S once nothing references it (a PDF a sync replaced with a newer
    build: ``pages.replace_attachment`` with ``keep_old_days``). Counted as
    RETAIN_S is, from both its orphan row's ``since`` and its own mtime. A
    reference written to the file again (``claim``) cancels it. A file
    nothing references now gets its orphan row at once, past no grace (it
    was attached, not just uploaded); one only highlights hold (the
    replaced page's, until they are resolved) keeps the short life for when
    the last of them goes, unless the relocation run makes it a highlight's
    reference meanwhile (the version a pending one is matched from: the run
    claims the files its written positions name, highlight_relocate._write). A file a block still shows (another page's
    ``doc``, an image) is no build let go of: it gets
    no short life and keeps RETAIN_S. Never makes a referenced file
    purgeable: the purge reads the references again under the write lock."""
    with guard(ws):
        if not _has_pages_db(ws) or not storage.exists(ws, name):
            return
        with connect_pages_db(ws) as conn:
            refs, shown = _references(conn)
            if name.lower() in shown:
                return
            stamp = page_now()
            conn.execute("INSERT OR REPLACE INTO upload_retention (name, keep_s, since) VALUES (?, ?, ?)",
                         (name, keep_s, stamp))
            if name.lower() not in refs:
                conn.execute("INSERT OR IGNORE INTO upload_orphans (name, since) VALUES (?, ?)", (name, stamp))
            conn.commit()


def restart_clocks(conn) -> None:
    """A pages.db put back from a backup carries the rows it had when the
    backup was taken; their clocks start over now, and at RETAIN_S (the
    shorter lives ``retain`` gave go), so a restore never makes a file due
    soon (the state it replaced may have used it). Commits."""
    tables = {name for (name,) in conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('upload_orphans', 'upload_retention')")}
    if "upload_orphans" in tables:
        conn.execute("UPDATE upload_orphans SET since = ?", (page_now(),))
    if "upload_retention" in tables:
        conn.execute("DELETE FROM upload_retention")
    conn.commit()


def _stored(ws: str) -> dict:
    """``{name: mtime}`` of the workspace's stored files (``storage.list``:
    not ``.partial/``)."""
    return {name: mtime for name, _size, mtime in storage.list(ws)}


def _since_s(since: str, now: float) -> float:
    t = parse_stamp(since)
    return t.timestamp() if t else now  # unreadable: the clock starts now


def _keeps(conn) -> dict:
    """``{lowercased name: keep_s}`` of the files ``retain`` named."""
    return {name.lower(): keep_s for name, keep_s in conn.execute("SELECT name, keep_s FROM upload_retention")}


def _keep(keeps: dict, name: str) -> int:
    """How long the file ``name`` is kept once nothing references it."""
    return keeps.get(name.lower(), RETAIN_S)


_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def guard(ws: str) -> threading.Lock:
    """The workspace's lock the check, the full pass and the purge hold.
    ``storage._store`` re-dates a stored file under it, so a re-upload of
    bytes the purge is about to delete lands either before the purge's
    check (the file stays) or after its delete (the file is written again)."""
    with _locks_guard:
        return _locks.setdefault(ws, threading.Lock())


def _has_pages_db(ws: str) -> bool:
    # never let a check create the file: a workspace being deleted must stay gone
    return (ws_dir(ws) / "pages.db").is_file()


# --- the check, the full pass, the purge ---------------------------------------------

def check(ws: str, names) -> list[str]:
    """Record the ``names`` a writer dropped that nothing references any
    more — stored files past the grace, not recorded yet. Returns the file
    names recorded."""
    with guard(ws):
        if not _has_pages_db(ws):
            return []
        files = _stored(ws)
        by_lower = {n.lower(): n for n in files}
        wanted = {by_lower[n.lower()] for n in names if n.lower() in by_lower}
        if not wanted:
            return []
        with connect_pages_db(ws) as conn:
            refs = referenced(conn)
            now = time.time()
            recorded = sorted(n for n in wanted
                              if n.lower() not in refs and now - files[n] >= UPLOAD_GRACE_S)
            if recorded:
                stamp = page_now()
                conn.executemany("INSERT OR IGNORE INTO upload_orphans (name, since) VALUES (?, ?)",
                                 [(n, stamp) for n in recorded])
                conn.commit()
    return recorded


def reconcile(ws: str) -> dict:
    """The whole picture of one workspace (see the module doc). Returns
    ``{recorded, cleared, purged, blocked, left}`` — the file names that
    got a row, the rows cleared, the files deleted, why a due purge was
    refused ("" when it was not), and how many due files wait for a later
    pass (those past the purge's cap, or all of them when it was refused).
    A file is due once unreferenced for its keep (``retain``'s, else
    RETAIN_S) after both its row's ``since`` and its mtime."""
    out = {"recorded": [], "cleared": [], "purged": [], "blocked": "", "left": 0}
    with guard(ws):
        if not _has_pages_db(ws):
            return out
        storage.sweep_partial(ws, PARTIAL_MAX_AGE_S)  # temp files a write that never finished left
        with connect_pages_db(ws) as conn:
            refs, shown = _references(conn)
            files = _stored(ws)
            rows = dict(conn.execute("SELECT name, since FROM upload_orphans").fetchall())
            keeps = _keeps(conn)
            now = time.time()
            out["cleared"] = sorted(n for n in rows if n not in files or n.lower() in refs)
            out["recorded"] = sorted(n for n, mtime in files.items()
                                     if n not in rows and n.lower() not in refs
                                     and now - mtime >= UPLOAD_GRACE_S)
            # the short lives of files gone, and of files a block shows again (a write past ``claim``)
            let_go = sorted((set(keeps) - {n.lower() for n in files}) | (set(keeps) & shown))
            for n in let_go:
                keeps.pop(n)
            if out["cleared"] or out["recorded"] or let_go:
                stamp = page_now()
                conn.executemany("DELETE FROM upload_orphans WHERE name = ?", [(n,) for n in out["cleared"]])
                conn.executemany("INSERT OR IGNORE INTO upload_orphans (name, since) VALUES (?, ?)",
                                 [(n, stamp) for n in out["recorded"]])
                conn.executemany("DELETE FROM upload_retention WHERE name = ?", [(n,) for n in let_go])
                conn.commit()
            cleared = set(out["cleared"])
            due_at = {n: max(_since_s(since, now), files[n]) + _keep(keeps, n)
                      for n, since in rows.items() if n not in cleared}
            due = sorted((n for n, at in due_at.items() if at <= now), key=lambda n: (due_at[n], n))
            if due:  # the longest due first: the order the cap takes them in
                out["purged"], out["blocked"], out["left"] = _purge(ws, conn, due, len(files), keeps)
    return out


def purge_blocker(conn) -> str:
    """Why no purge may run on this database, or "". A pages.db that reads
    wrong — an interrupted restore, a placeholder a sync client left, a file
    sqlite3 recreated empty after the real one went missing — must never
    turn every upload of the workspace into an orphan that is then deleted.
    How many one purge takes is ``purge_cap``'s."""
    if not conn.execute("SELECT 1 FROM unified_blocks WHERE id = 'root'").fetchone():
        return "its pages.db has no root row"
    if not conn.execute("SELECT 1 FROM unified_blocks WHERE parent_id = 'root' LIMIT 1").fetchone():
        return "its pages.db has no pages"
    result = conn.execute("PRAGMA quick_check").fetchone()[0]
    if result != "ok":
        return f"its pages.db fails quick_check ({result})"
    return ""


def purge_cap(stored: int) -> int:
    """How many of a workspace's ``stored`` files one purge may delete:
    PURGE_MAX at most, and PURGE_SHARE of them once that is over
    PURGE_FLOOR. A database that reads wrong in a way ``purge_blocker``
    cannot see loses no more than this a pass; a backlog past it (a big
    Empty, thirty days on) goes this many a pass until it is gone."""
    return min(PURGE_MAX, max(PURGE_FLOOR, int(PURGE_SHARE * stored)))


def _purge(ws: str, conn, due: list, stored: int, keeps: dict) -> tuple[list, str, int]:
    """Delete the ``due`` files (in the order given) that are still
    unreferenced, under the write lock, each one only once its mtime is as
    old as its keep (``_keep``), and no more than ``purge_cap(stored)``.
    Returns ``(purged names, blocker, how many due files wait for a later
    pass)``."""
    from .blocks_store import write_lock  # local: blocks_store imports this module

    write_lock(conn)
    try:
        refs = referenced(conn)  # again: no batch can add a reference while we hold the lock
        now = time.time()
        unreferenced = [name for name in due if name.lower() not in refs]
        cap = purge_cap(stored)
        gone, asked = [], 0
        for name in unreferenced:
            if len(gone) == cap:  # the cap's worth: the rest are not asked about, and wait
                break
            asked += 1
            st = storage.stat(ws, name)  # dated again, the due names alone: re-dated by an upload meanwhile
            if st is not None and now - st[1] >= _keep(keeps, name):
                gone.append(name)
        left = len(unreferenced) - asked
        blocker = purge_blocker(conn) if gone else ""
        if blocker:
            conn.rollback()
            log.warning(f"[uploads] workspace {ws}: not purging {len(gone) + left} file(s) unreferenced for "
                        f"{_spans(gone, keeps)} — {blocker}; they are kept")
            return [], blocker, len(gone) + left
        purged = []
        for name in gone:
            try:
                storage.delete(ws, name)  # one gone already is no error
            except OSError as e:
                log.warning(f"[uploads] workspace {ws}: could not purge {name}: {e}")
                continue
            purged.append(name)
        conn.executemany("DELETE FROM upload_orphans WHERE name = ?", [(n,) for n in purged])
        conn.executemany("DELETE FROM upload_retention WHERE name = ?", [(n,) for n in purged])
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    # The text recognized on a deleted PDF's scanned pages (gamma/pdf_ocr.py), kept while the file was stored:
    # nothing references the file, so no block carries it, and search.index.purge_unused would drop it too.
    pdf_ocr.drop(ws, [name[:-4] for name in purged if name.endswith(".pdf")])
    if left:  # a backlog (a big Empty thirty days on), or a database that reads wrong: an admin should see it
        log.warning(f"[uploads] workspace {ws}: purged {len(purged)} file(s) unreferenced for "
                    f"{_spans(gone, keeps)}: {purged}; {left} more due, left for the next pass "
                    f"(one purge deletes at most {cap} of its {stored} files)")
    elif purged:
        log.info(f"[uploads] workspace {ws}: purged {len(purged)} file(s) unreferenced for "
                 f"{_spans(purged, keeps)}: {purged}")
    return purged, "", left


def _spans(names, keeps: dict) -> str:
    """How long ``names`` were kept unreferenced, for a log line: "30
    days", "1 day or 30 days"."""
    days = sorted({_keep(keeps, n) / 86400 for n in names})
    return " or ".join(f"{d:g} day" + ("" if d == 1 else "s") for d in days)


# --- the thread ----------------------------------------------------------------------

_cond = threading.Condition()
_pending: dict[str, list] = {}   # ws -> [monotonic due time, set of dropped names]
_next_full: float | None = None  # when the next full pass is due (None: start() not called)
_thread: threading.Thread | None = None


def schedule(ws: str, names) -> None:
    """Check ``names`` (upload names a writer dropped) DEBOUNCE_S from now,
    together with whatever else the workspace drops meanwhile. Cheap: safe
    to call from a request, even on the event loop."""
    names = set(names or ())
    if not names:
        return
    with _cond:
        entry = _pending.setdefault(ws, [0.0, set()])
        entry[0] = time.monotonic() + DEBOUNCE_S
        entry[1] |= names
        _ensure_thread()
        _cond.notify()


def flush(ws: str | None = None) -> dict:
    """Run the scheduled checks now (of one workspace, or all) instead of
    waiting for the thread: ``{ws: names recorded}``."""
    with _cond:
        batch = [(w, _pending.pop(w)[1]) for w in list(_pending) if ws is None or w == ws]
    return {w: check(w, names) for w, names in batch}


def start() -> None:
    """At app startup: the thread, with its first full pass over every
    workspace FIRST_PASS_S from now — in the background, once the server
    is up, never in the startup path."""
    global _next_full
    with _cond:
        _next_full = time.monotonic() + FIRST_PASS_S
        _ensure_thread()
        _cond.notify()


def _ensure_thread() -> None:
    global _thread
    if _thread is None or not _thread.is_alive():
        _thread = threading.Thread(target=_run, name="upload-gc", daemon=True)
        _thread.start()


def _guarded(what: str, fn, ws: str, *args) -> None:
    # one broken workspace (a damaged pages.db) never stops the others
    try:
        fn(ws, *args)
    except Exception as e:  # noqa: BLE001
        log.error(f"[uploads] {what} of workspace {ws} failed: {e}")


def reconcile_all() -> None:
    """The full pass: ``reconcile`` for every workspace; one that fails is
    logged as an error and the pass goes on."""
    for w in workspace_ids():
        _guarded("the upload reconciliation", reconcile, w)


def _run() -> None:
    global _next_full
    while True:
        with _cond:
            while True:
                now = time.monotonic()
                due = [w for w, (at, _) in _pending.items() if at <= now]
                full = _next_full is not None and _next_full <= now
                if due or full:
                    break
                waits = [at for at, _ in _pending.values()] + ([_next_full] if _next_full is not None else [])
                _cond.wait(timeout=max(0.0, min(waits) - now) if waits else None)
            batch = [(w, _pending.pop(w)[1]) for w in due]
            if full:
                _next_full = now + RECONCILE_EVERY_S
        for w, names in batch:
            _guarded("the orphan check", check, w, names)
        if full:
            reconcile_all()
