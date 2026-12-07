"""Metadata writes must not clobber properties changed while a lookup runs.

Lookups take seconds to minutes; labelling the page in the meantime merges
into the same properties blob via PUT /api/blocks/{id}. The metadata endpoints
therefore write a delta, not the snapshot they read before the lookup.
"""

import json
import sqlite3

import pytest
from conftest import doc_props, make_folder, make_label, make_page, workspace_of, guest_name
from gamma.db import register_functions


def _label(user, block_id, label_id):
    """What PUT /api/blocks/{id} does: merge one key (the page's labels)
    into the properties."""
    from gamma.db import ws_db_path

    with sqlite3.connect(ws_db_path(workspace_of(user), "pages.db")) as conn:
        row = conn.execute(
            "SELECT properties FROM unified_blocks WHERE id = ?", (block_id,)
        ).fetchone()
        props = json.loads(row[0] or "{}")
        props["labels"] = [label_id]
        conn.execute("UPDATE unified_blocks SET properties = ? WHERE id = ?",
                     (json.dumps(props), block_id))
        conn.commit()


@pytest.fixture
def label_during_lookup(monkeypatch):
    """Label the page from inside the arXiv call — i.e. after metadata_fetch
    has read the properties but before it writes them back."""
    from gamma.routers import metadata

    def arm(block_id, result, label_id):
        def fake_fetch_arxiv(arxiv_id):
            _label(guest_name(), block_id, label_id)
            return result
        monkeypatch.setattr(metadata, "_fetch_arxiv", fake_fetch_arxiv)
    return arm


ARXIV_META = {
    "title": "Fetched Title", "authors": ["Ada Lovelace"], "year": "2026",
    "venue": "arXiv:2601.00001", "volume": "", "pages": "",
    "doi": "", "arxiv_id": "2601.00001", "source": "arxiv",
}


def test_label_set_during_fetch_survives(guest, label_during_lookup):
    page = make_page(guest, "Racy page",
                     properties=doc_props(url="https://arxiv.org/abs/2601.00001"))
    quantum = make_label(guest, "quantum")
    label_during_lookup(page["id"], ARXIV_META, quantum)

    r = guest.post("/api/metadata/fetch", json={"block_id": page["id"]})
    assert r.status_code == 200, r.text
    props = guest.get(f"/api/blocks/{page['id']}").json()["properties"]
    assert props["meta"]["title"] == "Fetched Title"
    assert props["labels"] == [quantum]            # not clobbered
    assert props["doc"]["url"]                     # nor is anything else


def _hand_edit(block_id, title):
    """What POST /api/metadata/update leaves on the page: the record typed
    in the popover."""
    from gamma.db import ws_db_path

    with sqlite3.connect(ws_db_path(workspace_of(guest_name()), "pages.db")) as conn:
        register_functions(conn)  # the notes index's triggers call textnorm
        row = conn.execute("SELECT properties FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()
        props = {**json.loads(row[0] or "{}"), "meta": {"title": title, "authors": ["Zhaoli Guo"], "source": "manual"}}
        conn.execute("UPDATE unified_blocks SET properties = ? WHERE id = ?", (json.dumps(props), block_id))
        conn.commit()


@pytest.mark.parametrize("found", [ARXIV_META, None], ids=["found", "nothing-found"])
def test_a_hand_edit_saved_during_a_lookup_stands(guest, monkeypatch, found):
    """The lookup the app starts as a paper opens takes seconds; a record
    typed and saved in the popover meanwhile is what the page keeps, and
    what the lookup answers with, found or not (no "nothing found" mark
    beside it). The ↻ refresh, asked for, still replaces it."""
    from gamma.routers import metadata

    page = make_page(guest, "Slow lookup", properties=doc_props(url="https://arxiv.org/abs/2601.00001"))

    def typed_meanwhile(_arxiv_id):
        _hand_edit(page["id"], "Typed by hand")
        return found
    monkeypatch.setattr(metadata, "_fetch_arxiv", typed_meanwhile)

    r = guest.post("/api/metadata/fetch", json={"block_id": page["id"]})
    assert r.status_code == 200, r.text
    assert r.json()["cached"] is True and r.json()["meta"]["title"] == "Typed by hand"
    props = guest.get(f"/api/blocks/{page['id']}").json()["properties"]
    assert props["meta"]["title"] == "Typed by hand" and "meta_error" not in props

    if found:
        monkeypatch.setattr(metadata, "_fetch_arxiv", lambda _arxiv_id: found)
        r = guest.post("/api/metadata/fetch", json={"block_id": page["id"], "force": True})
        assert r.json()["meta"]["title"] == "Fetched Title"


def test_label_set_during_failed_fetch_survives(guest, label_during_lookup):
    """The negative-cache write is the same read-modify-write hazard."""
    page = make_page(guest, "Racy failing page",
                     properties=doc_props(url="https://arxiv.org/abs/2601.00002"))
    quantum = make_label(guest, "quantum")
    label_during_lookup(page["id"], None, quantum)  # lookup finds nothing, AI unconfigured

    r = guest.post("/api/metadata/fetch", json={"block_id": page["id"]})
    assert r.status_code == 404
    props = guest.get(f"/api/blocks/{page['id']}").json()["properties"]
    assert props["meta_error"]["at"]
    assert props["labels"] == [quantum]


def test_fetch_clears_stale_markers(guest, label_during_lookup):
    page = make_page(guest, "Refetched page", properties={
        **doc_props(url="https://arxiv.org/abs/2601.00003"),
        "meta_error": {"at": "2026-01-01T00:00:00Z", "detail": "old failure"},
        "ppt_cite": "stale citation",
        "folders": [make_folder(guest, "reading")],
    })
    quantum = make_label(guest, "quantum")
    label_during_lookup(page["id"], ARXIV_META, quantum)

    r = guest.post("/api/metadata/fetch", json={"block_id": page["id"], "force": True})
    assert r.status_code == 200, r.text
    props = guest.get(f"/api/blocks/{page['id']}").json()["properties"]
    assert "meta_error" not in props
    assert "ppt_cite" not in props
    assert props["labels"] == [quantum]
    assert props["folders"] == [make_folder(guest, "reading")]


def test_label_set_during_cite_survives(guest, monkeypatch):
    from gamma.routers import metadata

    page = make_page(guest, "Cited page",
                     properties={"meta": {"title": "T"}, "bibtex": "@article{t}"})
    cited = make_label(guest, "cited")
    monkeypatch.setattr(metadata, "require_ai_runtime", lambda user: {"enabled": True})
    monkeypatch.setattr(metadata, "_resolve_model", lambda rt, model, role="chat": "m")

    def fake_call_ai(messages, system, model, rt, **kw):
        _label(guest_name(), page["id"], cited)
        return "Lovelace et al., 2026"
    monkeypatch.setattr(metadata, "_call_ai", fake_call_ai)

    r = guest.post("/api/metadata/cite", json={"block_id": page["id"]})
    assert r.status_code == 200, r.text
    props = guest.get(f"/api/blocks/{page['id']}").json()["properties"]
    assert props["ppt_cite"] == "Lovelace et al., 2026"
    assert props["labels"] == [cited]


def test_save_props_missing_page_404s(guest):
    from gamma.routers.metadata import _save_props
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as e:
        _save_props(workspace_of(guest_name()), "no-such-block", {"meta": {}})
    assert e.value.status_code == 404


def test_uploaded_filename_is_auto_replaced_by_metadata(guest, monkeypatch):
    from gamma.routers import metadata

    created = guest.post("/api/blocks/by-doc/filetitle1", json={
        "default_title": "original-paper.pdf",
        "original_filename": "original-paper.pdf",
        "source_url": "https://arxiv.org/abs/2601.00001",
    }).json()
    assert created["content"] == "original-paper.pdf"
    assert created["properties"]["auto_title"] == "original-paper.pdf"

    monkeypatch.setattr(metadata, "_fetch_arxiv", lambda _arxiv_id: ARXIV_META)
    r = guest.post("/api/metadata/fetch", json={"block_id": created["id"]})
    assert r.status_code == 200, r.text
    assert r.json()["title_updated"] is True
    saved = guest.get(f"/api/blocks/{created['id']}").json()
    assert saved["content"] == "Fetched Title"
    assert "auto_title" not in saved["properties"]


def test_uploaded_pdf_title_keeps_the_whole_filename(guest):
    # A "/" or "\\" in an uploaded name is part of the name, never a
    # directory (storage.display_filename): the title, the document's name
    # and the automatic-title marker keep it whole.
    name = "papers\\readout\\original-paper.pdf"
    created = guest.post("/api/blocks/by-doc/filetitlepath", json={
        "default_title": "papers/readout/original-paper.pdf",
        "original_filename": name,
        "source_url": "/api/uploads/filetitlepath.pdf",
    }).json()
    assert created["content"] == name
    assert created["properties"]["doc"]["name"] == name
    assert created["properties"]["auto_title"] == name


def test_rename_during_metadata_fetch_wins(guest, monkeypatch):
    from gamma.db import ws_db_path
    from gamma.routers import metadata

    created = guest.post("/api/blocks/by-doc/filetitle2", json={
        "default_title": "slow-paper.pdf",
        "original_filename": "slow-paper.pdf",
        "source_url": "https://arxiv.org/abs/2601.00001",
    }).json()

    def fetch_after_rename(_arxiv_id):
        # Same transaction effect as an explicit PUT /blocks/{id}: write the
        # user's title and clear the automatic-title compare-and-swap marker.
        with sqlite3.connect(ws_db_path(workspace_of(guest_name()), "pages.db")) as conn:
            register_functions(conn)  # the notes index's triggers call textnorm
            row = conn.execute(
                "SELECT properties FROM unified_blocks WHERE id=?", (created["id"],)
            ).fetchone()
            props = json.loads(row[0])
            props.pop("auto_title", None)
            conn.execute(
                "UPDATE unified_blocks SET content=?, properties=? WHERE id=?",
                ("My deliberate title", json.dumps(props), created["id"]),
            )
            conn.commit()
        return ARXIV_META

    monkeypatch.setattr(metadata, "_fetch_arxiv", fetch_after_rename)
    r = guest.post("/api/metadata/fetch", json={"block_id": created["id"]})
    assert r.status_code == 200, r.text
    assert r.json()["title_updated"] is False
    saved = guest.get(f"/api/blocks/{created['id']}").json()
    assert saved["content"] == "My deliberate title"
    assert saved["properties"]["meta"]["title"] == "Fetched Title"


def test_fetch_reports_title_renamed_by_concurrent_lookup(guest, monkeypatch):
    """Two lookups race (the extension's background one and the app's on
    open): the loser must still report the page's current title — the
    winner's rename — or the open page keeps showing the filename."""
    from gamma.db import ws_db_path
    from gamma.routers import metadata

    created = guest.post("/api/blocks/by-doc/filetitle3", json={
        "default_title": "raced-paper.pdf",
        "original_filename": "raced-paper.pdf",
        "source_url": "https://arxiv.org/abs/2601.00001",
    }).json()

    def other_lookup_wins(_arxiv_id):
        # What the winning lookup's _save_props leaves behind: the paper's
        # title, marker cleared.
        with sqlite3.connect(ws_db_path(workspace_of(guest_name()), "pages.db")) as conn:
            register_functions(conn)  # the notes index's triggers call textnorm
            row = conn.execute(
                "SELECT properties FROM unified_blocks WHERE id=?", (created["id"],)
            ).fetchone()
            props = json.loads(row[0])
            props.pop("auto_title", None)
            conn.execute(
                "UPDATE unified_blocks SET content=?, properties=? WHERE id=?",
                ("Fetched Title", json.dumps(props), created["id"]),
            )
            conn.commit()
        return ARXIV_META

    monkeypatch.setattr(metadata, "_fetch_arxiv", other_lookup_wins)
    r = guest.post("/api/metadata/fetch", json={"block_id": created["id"]})
    assert r.status_code == 200, r.text
    assert r.json()["title_updated"] is False
    assert r.json()["page_title"] == "Fetched Title"

    # The cached answer carries the title too.
    r = guest.post("/api/metadata/fetch", json={"block_id": created["id"]})
    assert r.json()["cached"] is True
    assert r.json()["page_title"] == "Fetched Title"
