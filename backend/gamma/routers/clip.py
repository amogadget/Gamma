"""The browser extension's endpoints (Gamma Connector).

One fat endpoint, ``POST /api/clip`` (``save_clip``, which the chat agent's
save_paper calls too), runs the whole "save this page" ingest that the
app's ``openPdf`` orchestrates client-side: dedup by identifier,
resolve the link to a PDF, store a copy, create the page, file it, and kick
off the metadata lookup. When no PDF can be resolved the clip still becomes a
page — one carrying the tab's URL as ``properties.web_url`` (and the clipped
selection as its first block, or a web clip's article as its blocks:
gamma/web_clip.py) instead of a PDF attachment — unless the request
says ``web_fallback: false``: the extension first tries the download with the
browser's own session, which gets past walls the server can't. The companions
are read-only helpers for the popup (``/api/library/lookup`` for the "already in
your library" badge, ``/api/library/preview`` for the paper's registry title
before it is saved, ``/api/library/folders`` for the folder and label
pickers) and
``POST /api/clip/note`` for text selections appended into an existing page.
Session-only — never share-token readable. Design: docs/dev/extension.md.
"""

import json
import re
import threading
import urllib.parse

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from ..auth import actor_of, require_user_id, require_ws
from ..blocks_store import (
    BLOCK_COLUMNS,
    FOLDERS,
    LABELS,
    block_to_dict,
    create_page,
    existing_in,
    filed_folders,
    filing,
    folder_chain,
    folder_paths,
    get_or_create_doc_page,
    insert_page_tree,
    label_names,
    new_block_id,
    page_for_doc,
    page_parents,
    page_top,
    refiled,
    split_path,
    top_of,
    tree_parents,
    write_lock,
)
from ..db import connect_pages_db, get_pref, safe_doc_id
from ..documents.model import own_hash, page_document, stored_name, upload_url, url_hash
from ..logbuf import log
from ..markdown_import import TooManyBlocks
from ..net_guard import browsing_session
from ..ops import after_commit, apply_ops, ensure_filing
from ..server_settings import can_store
from .. import ocr_auto, page_reading, pdf_meta, storage, upload_gc
from ..storage import put_upload, url_filename
from ..web_clip import MAX_HTML_CHARS, article_blocks
from ..work_folders.filing import refusal_text
from ..work_folders.library import SQL_LIBRARY_PDF, SQL_LISTED, is_library_pdf
from ..work_folders.marks import Tree, filing_targets
from .metadata import fetch_page_metadata, registry_record, web_names_a_work, web_record
from .pdf import ARXIV_ID, download_pdf, resolve_source

router = APIRouter(prefix="/api", tags=["clip"])

_DOI_RE = re.compile(r"(10\.\d{4,9}/[^\s?#\"'<>]+)", re.I)
_ARXIV_RE = re.compile(r"(?:arxiv(?:\.org/(?:abs|pdf|html)/|[:.]\s*)|^)(" + ARXIV_ID + r")(?:v\d+)?", re.I)

WEB_CLIPS_TITLE = "Web clips"


# --- identifiers ---------------------------------------------------------------

_DOI_PATH_TAIL_RE = re.compile(r"(?:/(?:e?pdf|full|abs(?:tract)?|meta|download))?(?:\.pdf)?$", re.I)


def norm_doi(text: str) -> str:
    """The first DOI in a string, lowercased. Publisher URLs build paths on
    the DOI (APS ``/prl/pdf/<doi>``, Springer ``/content/pdf/<doi>.pdf``, IOP
    ``/article/<doi>/pdf``) — the view/file suffix is not part of it."""
    m = _DOI_RE.search(urllib.parse.unquote(text or ""))
    if not m:
        return ""
    return _DOI_PATH_TAIL_RE.sub("", m.group(1).rstrip(".,;)]}")).lower()


def norm_arxiv(text: str) -> str:
    """Version-stripped arXiv id from a URL, "arXiv:…" string, or bare id."""
    m = _ARXIV_RE.search((text or "").strip())
    return m.group(1) if m else ""


def find_page(conn, doi: str = "", arxiv_id: str = "", urls: tuple = ()) -> dict | None:
    """Lookup BY ATTACHMENT: the page whose PDF attachment is this paper, by
    DOI, arXiv id, or any of its URLs — only pages that own a PDF (the
    ``doc_id`` column) are candidates (a clip dedups against files, not
    titles), and only library documents (``SQL_LIBRARY_PDF``: a page reading
    its PDF from this computer is none, nor is a work folder's file not in
    the library). Identifier matches come from the metadata cache
    (properties.meta), the identifiers the web page it was saved from
    carried in its tags (properties.web_meta, there before the lookup lands
    and after one that failed; never a DOI only seen in that page's text)
    and the source URL; URL matches from the proxy-cache hash
    (``url_hash``), the document's address (where it is shown from, else
    its stored file's), or the web page the extension saved it from
    (web_url).

    An arXiv id that finds nothing, with no DOI beside it, is looked for
    again by the DOI its arXiv record gives the published version
    (``registry_record``, cached): a journal paper filed by its DOI alone is
    the paper its preprint's PDF tab shows. The abstract page carries that
    DOI in its tags (``citation_doi``); the PDF and HTML tabs only the id."""
    page = _find_attached(conn, doi, arxiv_id, urls)
    if page or doi or not arxiv_id:
        return page
    published = norm_doi(str((registry_record("", arxiv_id) or {}).get("doi") or ""))
    return _find_attached(conn, published) if published else None


def _find_attached(conn, doi: str = "", arxiv_id: str = "", urls: tuple = ()) -> dict | None:
    """find_page's scan of the library's PDF pages, without the registry."""
    doi = (doi or "").lower()
    urls = tuple(u for u in urls if u)
    url_ids = {url_hash(u) for u in urls}
    rows = conn.execute(
        f"SELECT {BLOCK_COLUMNS} FROM unified_blocks WHERE doc_id IS NOT NULL AND parent_id = 'root' "
        f"AND {SQL_LIBRARY_PDF}"
    ).fetchall()
    for row in rows:
        props = json.loads(row[4] or "{}")
        view = page_document(props)
        if view is None:
            continue
        meta = props.get("meta") or {}
        tags = props.get("web_meta") if isinstance(props.get("web_meta"), dict) else {}
        src = view["url"]
        web = str(props.get("web_url") or "")
        if own_hash(view) in url_ids or (urls and (src in urls or web in urls)):
            return block_to_dict(row)
        if doi and (doi in (str(meta.get("doi") or "").lower(), str(tags.get("doi") or "").lower())
                    or doi in src.lower() or norm_doi(web) == doi):
            return block_to_dict(row)
        if arxiv_id and (arxiv_id in (norm_arxiv(str(meta.get("arxiv_id") or "")),
                                      norm_arxiv(str(tags.get("arxiv_id") or "")))
                         or norm_arxiv(src) == arxiv_id or norm_arxiv(web) == arxiv_id):
            return block_to_dict(row)
    return None


def find_web_page(conn, url: str) -> dict | None:
    """The page a web clip (no PDF) made from ``url`` — a root page whose
    ``web_url`` is that URL and that carries no document. Pages WITH a PDF
    are find_page's business (they dedup by identifier too)."""
    url = (url or "").strip()
    if not url:
        return None
    for row in conn.execute(
            f"SELECT {BLOCK_COLUMNS} FROM unified_blocks WHERE parent_id = 'root' "
            "AND json_extract(properties, '$.web_url') = ?", (url,)).fetchall():
        props = json.loads(row[4] or "{}")
        if not page_document(props):
            return block_to_dict(row)
    return None


def _filing(ws: str, actor: str, payload: "ClipRequest") -> tuple[str, list[str]]:
    """Where a clip files its page: ``(folder id or "", label ids)`` — the
    request's ``folder`` (an id; 400 when it is no folder, or one of a work
    folder's, whose files come from its directory), else its
    ``folder_path`` (names split on "/", a work folder passed by), and its
    label names, each folder or label made when it is missing
    (``ops.ensure_filing``)."""
    names = split_path(payload.folder_path or "")
    labels = [str(label).strip() for label in (payload.labels or [])[:50] if str(label).strip()]
    with connect_pages_db(ws) as conn:
        if payload.folder and not folder_chain(conn, payload.folder):
            raise HTTPException(status_code=400, detail="no such folder")
        if payload.folder and Tree.read(conn).work_of(payload.folder):
            raise HTTPException(status_code=400, detail=refusal_text("directories"))
        folder_ids, label_ids = ensure_filing(ws, conn, paths=[names] if names and not payload.folder else [],
                                              labels=labels, actor=actor)
    return payload.folder or folder_ids.get(tuple(names), ""), list(dict.fromkeys(label_ids[n] for n in labels))


def _file_page(conn, ws: str, actor: str, block: dict, folder: str, labels: list[str],
               extra: dict | None = None) -> dict:
    """File the page in the folder ``folder`` (an id, or "") with the labels
    ``labels`` (ids) — adding: the page keeps its other folders and labels
    (those that exist), and only a folder above the new one gives way
    (filing into a subfolder refines, it does not duplicate) — and set the
    properties in ``extra`` (``_remembered``) with them. An op batch like
    every write to a page — logged under ``actor`` and fanned out to the
    page's open tabs. A page inside another is filed where its top is, so
    for a sub-page the folder goes to its top (a batch of the top's own),
    and the labels and ``extra`` to the page."""
    props = block.get("properties") or {}
    patch = dict(extra or {})
    top = page_top(conn, block["id"])
    folders = filed_folders(conn, top)  # the top's own: the page's where it is a library page
    if folder and folder not in folders:
        refile = {FOLDERS: refiled(conn, existing_in(conn, FOLDERS, folders), folder)}
        if top != block["id"]:
            after_commit(ws, conn, apply_ops(conn, top, [{"op": "set", "id": top, "props": refile}], actor=actor))
        else:
            patch.update(refile)
    have = filing(props, LABELS)
    if any(label not in have for label in labels):
        patch[LABELS] = existing_in(conn, LABELS, have + labels)
    if patch:
        result = after_commit(ws, conn, apply_ops(conn, block["id"], [
            {"op": "set", "id": block["id"], "props": patch}], actor=actor))
        applied = result["ops"][0].get("props") or {}
        block = {**block, "properties": {k: v for k, v in {**props, **applied}.items() if v is not None}}
    return block


def _remembered(block: dict, web_meta: dict, web_url: str = "") -> dict:
    """What a clip adds to its page's properties: the tab it was saved from
    (``web_url``; the caller passes "" when the tab is the PDF itself) and
    what that tab said about the paper (``web_meta``, metadata.web_record),
    each only where the page has none yet, so a later clip from another
    page of the same paper changes neither."""
    props = block.get("properties") or {}
    patch = {}
    if web_url and not props.get("web_url"):
        patch["web_url"] = web_url
    if web_meta and not props.get("web_meta"):
        patch["web_meta"] = web_meta
    return patch


def _start_metadata(ws: str, actor: str, block_id: str) -> None:
    """Metadata lookup off the request: arXiv → DOI → AI fallback can take
    seconds to minutes and the extension only needs the page id back. What
    the web page said (``web_meta``) is on the page already, so this lookup
    and the one the app starts on open read the same hints."""
    def run():
        try:
            fetch_page_metadata(ws, block_id, actor)
        except HTTPException as e:
            log.info(f"[clip] metadata for {block_id}: {e.detail}")
        except Exception as e:  # a failed lookup must not take the thread down noisily
            log.warning(f"[clip] metadata for {block_id} failed: {e}")
    threading.Thread(target=run, name=f"clip-meta-{block_id}", daemon=True).start()


def _clean_title(title: str) -> str:
    return re.sub(r"\s+", " ", (title or "").replace("\x00", "")).strip()[:500]


def _web_title(url: str) -> str:
    """Automatic title for a web clip without a tab title: the URL's file
    name (last path segment), else its host, else "Untitled" (create_page's
    default)."""
    return url_filename(url) or urllib.parse.urlsplit((url or "").strip()).netloc


def _quote_content(text: str, source_url: str, title: str) -> str:
    """A clipped selection as a block: a markdown quote plus a source line."""
    text = (text or "").replace("\r\n", "\n").strip()[:20_000]
    quote = "\n".join(f"> {line}" if line.strip() else ">" for line in text.split("\n"))
    src = (source_url or "").strip()
    label = _clean_title(title)[:200] or src
    return quote + (f"\n— [{label}]({src})" if src else "")


def _result(conn, block: dict, existed: bool, note: str = "") -> dict:
    """What a clip or a lookup answers about the page ``block``: ``doc_id``
    the hash of the PDF it owns ("" for none, ``own_hash``), ``folders``
    the ones it is listed in (``filed_folders``: a sub-page's are its
    top's), ``labels`` its own."""
    props = block.get("properties") or {}
    out = {
        "block_id": block["id"], "doc_id": own_hash(page_document(props)),
        "title": block.get("content", ""), "existed": existed,
        "open_url": f"/?block={urllib.parse.quote(block['id'])}",
        "folders": filed_folders(conn, block["id"]), "labels": filing(props, LABELS),
    }
    if note:
        out["note"] = note
    return out


# --- endpoints -----------------------------------------------------------------

class ClipArticle(BaseModel):
    """A web clip's content (extension/clip.js): the tab's article, as
    Mozilla's Readability finds it in the browser, or its selection."""
    html: str = ""                # a clean fragment; "" when the browser found nothing to clip
    kind: str = "article"         # "article" or "selection"
    site: str = ""                # the site's name, the author and the date, for the source line
    byline: str = ""
    published: str = ""
    images: dict[str, str] = {}   # a picture's address on the page → its copy the browser uploaded


class ClipRequest(BaseModel):
    source_url: str = ""          # the tab the user saved from (kept as properties.web_url)
    pdf_url: str = ""             # detector output; any may be empty
    doi: str = ""
    doi_from_text: bool = False   # the DOI was only found in the page's text (detect.js kind "maybe")
    arxiv_id: str = ""
    record: dict = {}             # the page's citation tags (pageRecord.js): title, authors, year, venue…
    doc_id: str = ""              # set when the PDF bytes were uploaded first (/api/uploads)
    title: str = ""               # citation_title / document.title
    selection: str = ""           # selected text on the tab; a web clip's first block
    folder: str = ""              # the folder (an id) to file the page in, or ...
    folder_path: str = ""         # ... one by its names ("a/b"), made when missing (one typed in the popup)
    labels: list[str] = []        # label names, made when missing
    allow_oa: bool = True         # substitute an open-access copy behind paywalls
    save_copy: bool = True        # store the PDF server-side (else proxy on open)
    fetch_metadata: bool = True
    web_fallback: bool = True     # no PDF → a page with its web source; False → the 400 (the
                                  # extension then downloads it in the browser first)
    article: ClipArticle | None = None  # a web clip: the page's content, made into its blocks


def _article_tree(payload: ClipRequest, source_url: str, title: str) -> tuple[list, set[str]]:
    """A web clip's blocks (gamma/web_clip.py) and the uploads they show;
    none without an article. 413 past the blocks a page may hold."""
    article = payload.article
    if not article or not article.html.strip():
        return [], set()
    try:
        return article_blocks(article.html, base_url=source_url, images=article.images, title=title,
                              site=article.site, byline=article.byline, published=article.published)
    except TooManyBlocks as exc:
        raise HTTPException(status_code=413, detail=f"the clipped page has {exc}")


def _new_web_page(conn, title: str, props: dict, tree: list, shown: set[str], actor: str) -> dict:
    """A web clip's page, with its blocks when it has any: written in one
    transaction, as an import writes a page (``insert_page_tree``), the
    pictures it shows claimed in it. Commits."""
    if not tree:
        return create_page(conn, title, props, actor=actor)
    page_id = new_block_id()
    try:
        insert_page_tree(conn, page_id, (title or "").strip() or "Untitled", props, tree, actor)
        upload_gc.claim(conn, shown)
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    return block_to_dict(conn.execute(f"SELECT {BLOCK_COLUMNS} FROM unified_blocks WHERE id = ?",
                                      (page_id,)).fetchone())


def _clip_web_page(ws: str, actor: str, conn, payload: ClipRequest, source_url: str, title: str,
                   folder: str, labels: list[str], web_meta: dict, reason: str) -> dict:
    """The no-PDF outcome of a clip: a page carrying the tab as
    ``properties.web_url`` (title from the tab, else the URL) and what the
    tab said about its paper as ``web_meta``; its blocks the clipped
    article (``payload.article``), else the clipped selection as its first
    block. Re-clipping the same URL finds that page (``find_web_page``) and
    only files it / appends the new selection — looked up under the write
    lock, so two clips at once make one page; a selection for that page
    is refused when the writer set it to Reading (``PageReading``, before
    anything is written). ``reason`` says why a PDF the clip named couldn't
    be had ("" for a page that named none), which the answer's ``note``
    repeats."""
    write_lock(conn)
    existing = find_web_page(conn, source_url)
    if existing:
        if (payload.selection or "").strip() and page_reading.reading(conn, actor, existing["id"]):
            raise page_reading.PageReading(existing["id"])
        block = _file_page(conn, ws, actor, existing, folder, labels, _remembered(existing, web_meta))
        _append_selection(ws, actor, conn, block["id"], payload, source_url, title)
        _maybe_start_metadata(ws, actor, payload, block)
        return _result(conn, block, existed=True)
    props = {"web_url": source_url} if source_url else {}
    if web_meta:
        props["web_meta"] = web_meta
    tree, shown = _article_tree(payload, source_url, title)
    block = _new_web_page(conn, title or _web_title(source_url), props, tree, shown, actor)
    _append_selection(ws, actor, conn, block["id"], payload, source_url, title)
    block = _file_page(conn, ws, actor, block, folder, labels)
    # A DOI/arXiv id or a citation record found on the page still identifies
    # the work — the lookup needs no PDF for those, so the note can cite even
    # without one (a DOI only seen in the page's text is stored unconfirmed).
    _maybe_start_metadata(ws, actor, payload, block)
    note = ""
    if reason:
        note = f"No PDF found — saved as a page with its web source ({reason})."
    elif payload.article and not tree:
        note = ("Nothing was selected on the page, so only its link was saved." if payload.article.kind == "selection"
                else "Gamma found no article text on this page, so only its link was saved.")
    return _result(conn, block, existed=False, note=note)


def _append_selection(ws: str, actor: str, conn, page_id: str, payload: ClipRequest, source_url: str,
                      title: str) -> None:
    """The clipped selection, when there is one, as the last block of the
    page ``page_id``: an op batch, like every other write to a page."""
    if (payload.selection or "").strip():
        after_commit(ws, conn, apply_ops(conn, page_id, [{
            "op": "insert", "id": new_block_id(), "parent": page_id,
            "content": _quote_content(payload.selection, source_url, title)}], actor=actor))


def _maybe_start_metadata(ws: str, actor: str, payload: ClipRequest, block: dict) -> None:
    """Start the page's lookup when the clip asks for one, the page has no
    record yet and something names a work: its PDF (a library PDF the page
    owns, ``is_library_pdf``: a document of another format names no paper),
    an identifier, a DOI from the web page's text or a citation record
    (``web_names_a_work``). Not for a page the writer set to Reading
    (gamma/page_reading.py), whose title a record may change."""
    props = block.get("properties") or {}
    if payload.fetch_metadata and not props.get("meta") and (
            is_library_pdf(props) or web_names_a_work(props.get("web_meta"))):
        with connect_pages_db(ws) as conn:
            if page_reading.reading(conn, actor, block["id"]):
                return
        _start_metadata(ws, actor, block["id"])


# Sync on purpose: resolving and downloading run in FastAPI's threadpool.
@router.post("/clip")
def clip(payload: ClipRequest, request: Request):
    return save_clip(require_ws(request, write=True), actor_of(request), payload)


def save_clip(ws: str, actor: str, payload: ClipRequest) -> dict:
    """The clip ingest for a writer of ``ws``, which the caller has checked:
    ``POST /api/clip`` and the chat agent's save_paper (gamma/ai_tools/web.py).
    Raises HTTPException like the route."""
    source_url = (payload.source_url or "").strip()
    pdf_url = (payload.pdf_url or "").strip()
    url_doi = norm_doi(pdf_url) or norm_doi(source_url)
    # A DOI the Connector found only in the page's text, the one DOI there
    # (detect.js): it names the paper the page is about, so it finds that
    # paper in the library and its PDF, but the record it resolves to is
    # confirmed only by the PDF's text (the page may merely cite it).
    text_doi = norm_doi(payload.doi) if payload.doi_from_text else ""
    trusted_doi = url_doi if payload.doi_from_text else (norm_doi(payload.doi) or url_doi)
    doi = trusted_doi or text_doi
    arxiv_id = norm_arxiv(payload.arxiv_id) or norm_arxiv(pdf_url) or norm_arxiv(source_url)
    web_meta = web_record(payload.record, trusted_doi, arxiv_id, text_doi)
    title = _clean_title(payload.title)
    if payload.article and len(payload.article.html) > MAX_HTML_CHARS:
        raise HTTPException(status_code=413, detail="the clipped page is too large")
    folder, labels = _filing(ws, actor, payload)
    note = ""

    # 1. Dedup by identifier — the same paper reached via abs / pdf / DOI
    #    URLs hashes to different doc ids, so URL equality isn't enough.
    with connect_pages_db(ws) as conn:
        existing = find_page(conn, doi, arxiv_id, (pdf_url, source_url))
        if existing:
            block = _file_page(conn, ws, actor, existing, folder, labels, _remembered(existing, web_meta))
            _maybe_start_metadata(ws, actor, payload, block)
            return _result(conn, block, existed=True)

    if not (payload.doc_id or pdf_url or arxiv_id or doi):
        # Nothing points at a PDF: a plain web page. No resolver round-trip —
        # its HTML would never pass the PDF check anyway.
        if not (source_url or title or (payload.selection or "").strip()):
            raise HTTPException(status_code=400, detail="nothing to save: no URL, title or selection")
        if not payload.web_fallback:
            raise HTTPException(status_code=400, detail="nothing here names a PDF")
        with connect_pages_db(ws) as conn:
            return _clip_web_page(ws, actor, conn, payload, source_url, title, folder, labels, web_meta, "")

    if payload.doc_id:
        # 2a. The extension uploaded the bytes itself (its browser session got
        #     past a paywall the server can't). The file must already exist.
        try:
            doc_id = safe_doc_id(payload.doc_id)
        except ValueError:
            raise HTTPException(status_code=400, detail="invalid doc_id")
        if not storage.exists(ws, stored_name(doc_id, ".pdf")):
            raise HTTPException(status_code=404, detail="no uploaded PDF with this doc_id — upload it first")
        page_source = upload_url(stored_name(doc_id, ".pdf"))
    else:
        # 2b. Resolve the best identifier to a fetchable PDF URL, then make
        #     sure it really delivers a PDF before any PDF page exists. A
        #     dead link never leaves a page with a broken attachment behind
        #     (same rule as openPdf) — the clip becomes a web-source page
        #     instead, so nothing the user asked to keep is lost; or, without
        #     ``web_fallback``, the 400 goes back to the extension, which can
        #     still try the browser's session.
        candidate = pdf_url or arxiv_id or doi or source_url
        try:
            # One cookie jar for the walk and the download, like a browser tab.
            with browsing_session():
                resolved = resolve_source(candidate, payload.allow_oa)
                page_source = resolved["source_url"]
                note = resolved.get("note", "")
                doc_id = url_hash(page_source)
                if not storage.exists(ws, stored_name(doc_id, ".pdf")):
                    _, data = download_pdf(page_source, want_bytes=payload.save_copy,
                                           referer=resolved.get("referer", ""))
                    if payload.save_copy:
                        if can_store(ws, len(data)):
                            put_upload(ws, stored_name(doc_id, ".pdf"), data)
                            pdf_meta.schedule(ws, doc_id)
                        else:
                            log.info(f"[clip] not caching {doc_id} ({len(data)} bytes): over storage limits")
                            note = (note + " " if note else "") + \
                                "Not stored: over your storage limit — the PDF is proxied on open."
        except HTTPException as e:
            if e.status_code != 400 or not payload.web_fallback or not (source_url or title):
                log.info(f"[clip] no PDF for {candidate}: {e.detail}")
                raise
            log.info(f"[clip] no PDF for {candidate}: {e.detail} — saving as a web page")
            with connect_pages_db(ws) as conn:
                return _clip_web_page(ws, actor, conn, payload, source_url, title, folder, labels,
                                      web_meta, str(e.detail))

    # 3. The page, filed and tagged.
    with connect_pages_db(ws) as conn:
        # No tab title: the page is named after the URL's file name, else the
        # doc id (document_title), marked auto_title for the metadata lookup.
        write_lock(conn)  # whether the PDF has a page, and its creation, as one step
        existed = page_for_doc(conn, doc_id) is not None
        block = get_or_create_doc_page(conn, doc_id, title, page_source, ws=ws, actor=actor)
        # The tab feeds later lookups (``web_url``, ``web_meta``), set in the
        # same op batch as the folder and labels.
        web_url = source_url if source_url != page_source else ""
        block = _file_page(conn, ws, actor, block, folder, labels, _remembered(block, web_meta, web_url))
        result = _result(conn, block, existed=existed, note=note)

    # 4. Metadata, off the request; a new page's scan with no text recognized by itself (gamma/ocr_auto.py).
    _maybe_start_metadata(ws, actor, payload, block)
    if not existed:
        ocr_auto.consider(ws, doc_id, block["id"], actor)
    return result


@router.get("/library/lookup")
def library_lookup(request: Request, doi: str = "", arxiv_id: str = "", url: str = ""):
    """Is this paper already in the library? 404 when not."""
    ws = require_ws(request)
    url = (url or "").strip()
    doi = norm_doi(doi) or norm_doi(url)
    arxiv_id = norm_arxiv(arxiv_id) or norm_arxiv(url)
    if not (doi or arxiv_id or url):
        raise HTTPException(status_code=400, detail="doi, arxiv_id, or url required")
    with connect_pages_db(ws) as conn:
        block = find_page(conn, doi, arxiv_id, (url,)) or find_web_page(conn, url)
        if not block:
            raise HTTPException(status_code=404, detail="not in library")
        return _result(conn, block, existed=True)


# Registry records are public and slow (doi.org / arXiv round trips); the
# popup asks about the same tab on every open, so remember recent answers.
@router.get("/library/preview")
def library_preview(request: Request, doi: str = "", arxiv_id: str = "", url: str = ""):
    """What paper is this identifier? The registry record (title, authors,
    year, venue) for the popup to show before anything is saved — a PDF tab
    has no meta tags to read a title from. 404 when the registry has nothing."""
    require_user_id(request)
    url = (url or "").strip()
    doi = norm_doi(doi) or norm_doi(url)
    arxiv_id = norm_arxiv(arxiv_id) or norm_arxiv(url)
    if not (doi or arxiv_id):
        raise HTTPException(status_code=400, detail="doi or arxiv_id required")
    meta = registry_record(doi, arxiv_id)
    if not meta:
        raise HTTPException(status_code=404, detail="no registry record")
    return {k: meta.get(k) or ("" if k != "authors" else []) for k in
            ("title", "authors", "year", "venue", "doi", "arxiv_id", "source")}


@router.get("/library/folders")
def library_folders(request: Request):
    """The popup's pickers: ``{folders: [{id, path}], labels: [{id,
    name}]}`` — every folder a clip may be filed in (``path`` its names
    from the top; a work folder's are its vault's, ``marks.filing_targets``),
    recently viewed first, and every label by name. A page the library lists
    counts for the folders it is filed in, a page inside another page for
    its top's (``blocks_store.filed_folders``' rule)."""
    user_id = require_user_id(request)
    ws = require_ws(request)
    recent_views, _ = get_pref(user_id, "recent-views", ws)
    viewed_at = {
        entry["id"]: entry["at"]
        for entry in (recent_views if isinstance(recent_views, list) else [])
        if isinstance(entry, dict) and isinstance(entry.get("id"), str)
        and isinstance(entry.get("at"), str)
    }
    with connect_pages_db(ws) as conn:
        targets = set(filing_targets(Tree.read(conn)))
        paths = {f: names for f, names in folder_paths(conn).items() if f in targets}
        parents = tree_parents(conn, FOLDERS)
        labels = label_names(conn)
        rows = conn.execute("SELECT id, updated_at, json_extract(properties, '$.folders') FROM unified_blocks "
                            f"WHERE parent_id = 'root' AND {SQL_LISTED}").fetchall()
        tops = page_parents(conn)
    filed_in = {page_id: filing({FOLDERS: json.loads(filed or "[]")}, FOLDERS) for page_id, _, filed in rows}
    times = dict.fromkeys(paths, ("", ""))
    for page_id, updated_at, _ in rows:
        for folder in filed_in.get(top_of(tops, page_id), []):
            while folder in times:  # a folder takes its pages' times, and its subfolders'
                viewed, updated = times[folder]
                times[folder] = (max(viewed, viewed_at.get(page_id, "")), max(updated, updated_at or ""))
                folder = parents[folder]
    # Like the library's Recently viewed sort: viewed first, then modified;
    # alphabetical order only breaks ties.
    ordered = sorted(paths, key=lambda f: ([n.lower() for n in paths[f]], paths[f]))
    ordered.sort(key=times.__getitem__, reverse=True)
    return {"folders": [{"id": f, "path": paths[f]} for f in ordered],
            "labels": [{"id": i, "name": n} for i, n in sorted(labels.items(), key=lambda label: label[1].lower())]}


class ClipNoteRequest(BaseModel):
    text: str
    source_url: str = ""
    title: str = ""
    page_id: str = ""             # empty → the account's "Web clips" note page


@router.post("/clip/note")
def clip_note(payload: ClipNoteRequest, request: Request):
    """Append a quoted selection (with its source link) as the last block of
    a page — the one matching this tab, or the "Web clips" page (created on
    first use, under the write lock so concurrent first clips make one).
    423 ``page_reading`` for a page the account set to Reading."""
    ws = require_ws(request, write=True)
    if not (payload.text or "").strip():
        raise HTTPException(status_code=400, detail="nothing selected")
    content = _quote_content(payload.text, payload.source_url, payload.title)
    with connect_pages_db(ws) as conn:
        page_id = (payload.page_id or "").strip()
        if page_id:
            if not conn.execute("SELECT 1 FROM unified_blocks WHERE id = ? AND parent_id = 'root'",
                                (page_id,)).fetchone():
                raise HTTPException(status_code=404, detail="page not found")
        else:
            write_lock(conn)
            row = conn.execute(
                "SELECT id FROM unified_blocks WHERE parent_id = 'root' "
                "AND json_extract(properties, '$.web_clips') = 1 ORDER BY created_at, id LIMIT 1"
            ).fetchone()
            page_id = row[0] if row else create_page(conn, WEB_CLIPS_TITLE, {"web_clips": 1},
                                                     actor=actor_of(request))["id"]
        if page_reading.reading(conn, actor_of(request), page_id):
            raise page_reading.PageReading(page_id)
        block_id = new_block_id()
        after_commit(ws, conn, apply_ops(conn, page_id, [
            {"op": "insert", "id": block_id, "parent": page_id, "content": content}],
            actor=actor_of(request)))
    return {"block_id": block_id, "page_id": page_id,
            "open_url": f"/?block={urllib.parse.quote(block_id)}"}
