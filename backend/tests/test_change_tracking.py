"""A person's own changes as suggestions (gamma/change_tracking.py): in
Reviewing every change a person makes on a page from their session is
journaled in the batch's transaction as an open row authored by them, a
step folding into their open row on the block while no one else's is newer
and the block is as that row left it; a Reject takes each kind back
(gamma/ai_revert.py, ``props`` included); every other write goes through
untracked and closes what it makes moot, so no suggestion outlives its
block but under a deletion's; a move to another page takes the
suggestions on it along; a page they set to Reading refuses their batches
but for filing, folds and a recording's saves; and no machine writer,
agent, token or share link is a person."""

import json

import pytest
from starlette.requests import Request

from conftest import account_of, fresh_client, login, make_page, make_user, thread_on, token_for
from gamma import agent_changes, ai_revert, change_tracking, collab, ink as inkmod, page_reading, upload_gc, workspaces
from gamma.auth import person_of
from gamma.db import connect_pages_db
from gamma.ops import Person, apply_ops, commit_ops, delete_page

BOX = {"x": 10, "y": 10, "w": 60, "h": 23, "auto": True, "size": 12, "color": "#1f1f1f", "bg": None}
PIC = {"url": "/api/uploads/3f2a9c.png", "x": 10, "y": 10, "w": 100, "h": 80, "angle": 0,
       "crop": {"x": 0, "y": 0, "w": 1, "h": 1}, "flip_h": False, "flip_v": False}


@pytest.fixture(scope="module")
def lab():
    """A shared workspace of ct_alice's with ct_bob an editor: ``(ws, alice, bob)``, each client asking in it."""
    make_user("ct_alice", "pw")
    make_user("ct_bob", "pw")
    ws = workspaces.create("CT lab", account_of("ct_alice"), kind="shared")["id"]
    workspaces.set_member(ws, account_of("ct_bob"), "editor", by=account_of("ct_alice"))
    alice, bob = login("ct_alice", "pw"), login("ct_bob", "pw")
    alice.params = bob.params = {"ws": ws}
    return ws, alice, bob


def _review(c, on: bool) -> None:
    assert c.put("/api/prefs/ai-review", json={"value": on}).status_code == 200


def _page(lab, title, blocks=()):
    """A page of the lab with ``blocks`` (``(id, parent | None, text, props)``) written by no person."""
    ws, alice, _ = lab
    page = make_page(alice, title)["id"]
    if blocks:
        commit_ops(ws, page, [{"op": "insert", "id": bid, "parent": parent or page, "content": text, "props": props}
                              for bid, parent, text, props in blocks], actor=account_of("ct_alice"))
    return page


def _ops(c, page, ops, status=200):
    r = c.post(f"/api/pages/{page}/ops", json={"client": "tab", "ops": ops})
    assert r.status_code == status, r.text
    return r.json()


def _open(ws, page):
    """The page's open rows, oldest first, their records parsed."""
    with connect_pages_db(ws) as conn:
        rows = conn.execute("SELECT id, account, source, kind, tool, block_id, revert FROM agent_changes "
                            "WHERE page_id = ? AND kept_at = '' AND undone_at = '' ORDER BY at", (page,)).fetchall()
    return [{"id": r[0], "account": r[1], "source": r[2], "kind": r[3], "tool": r[4], "block_id": r[5],
             "revert": json.loads(r[6])} for r in rows]


def _block(ws, bid):
    with connect_pages_db(ws) as conn:
        row = conn.execute("SELECT parent_id, content, properties FROM unified_blocks WHERE id = ?", (bid,)).fetchone()
    return (row[0], row[1], json.loads(row[2])) if row else None


def _undo(ws, change_id, **kw):
    return agent_changes.undo(ws, agent_changes.find(ws, change_id), actor=account_of("ct_bob"), **kw)


def _stroke(sid, x=100.0):
    return {"id": sid, "tool": "pen", "color": "#1f1f1f", "size": 2, "opacity": 1, "pen": True, "ch": "xy",
            "pts": inkmod.encode_points([{"x": x, "y": 200.0}, {"x": x + 20, "y": 210.0}], "xy")}


def _upload(c, *ids):
    ink = {"format": "gamma-ink", "version": 2, "space": {"kind": "pdf-page", "page": 1, "width": 612, "height": 792},
           "strokes": [_stroke(sid, 100.0 + 40 * i) for i, sid in enumerate(ids)]}
    r = c.post("/api/upload-ink", content=inkmod.dumps(ink), headers={"Content-Type": "application/json"})
    assert r.status_code == 200, r.text
    return r.json()["url"]


def _strokes(ws, c, bid):
    url = _block(ws, bid)[2]["ink_url"]
    return [s.id for s in inkmod.parse_ink(c.get(url).content).strokes] if url else []


def test_typing_in_a_note_is_one_suggestion_until_it_is_typed_back(lab, monkeypatch):
    ws, alice, _ = lab
    _review(alice, True)
    page = _page(lab, "ct typing", [("cttA", None, "a", {})])
    nudged = []
    monkeypatch.setattr(collab, "publish_page", lambda w, pages, message, **kw: nudged.append(message))
    first = _ops(alice, page, [{"op": "set", "id": "cttA", "content": "ab", "base": "a"}])["changes"]
    [row] = first["rows"]
    assert (row["kind"], row["tool"], row["source"], row["author"], row["state"]) == \
        ("edit", "edit_block", "person", "ct_alice", "open")
    assert row["revert"] == {"before": "a", "after": "ab"} and nudged == [{"t": "ai_changes", "ws": ws, "page_id": page}]
    again = _ops(alice, page, [{"op": "set", "id": "cttA", "content": "abc", "base": "ab"}])["changes"]
    assert [r["id"] for r in again["rows"]] == [row["id"]] and again["rows"][0]["revert"]["after"] == "abc"
    assert len(nudged) == 1, "a fold is drawn from the batch's changes, not nudged"
    [stored] = _open(ws, page)
    assert (stored["id"], stored["account"], stored["revert"]) == (row["id"], account_of("ct_alice"),
                                                                   {"before": "a", "after": "abc"})
    back = _ops(alice, page, [{"op": "set", "id": "cttA", "content": "a", "base": "abc"}])["changes"]
    assert back == {"rows": [], "dropped": [row["id"]], "closed": {}} and _open(ws, page) == [] and len(nudged) == 2
    # a fold and a stamp no one sees are no change of anyone's
    assert "changes" not in _ops(alice, page, [{"op": "set", "id": "cttA", "props": {"collapsed": True, "t0": 5}}])


def test_a_step_after_someone_elses_is_a_row_of_its_own(lab):
    ws, alice, bob = lab
    _review(alice, True)
    _review(bob, True)
    page = _page(lab, "ct authors", [("ctaA", None, "one", {})])
    _ops(alice, page, [{"op": "set", "id": "ctaA", "content": "one two"}])
    _ops(bob, page, [{"op": "set", "id": "ctaA", "content": "one two three"}])
    _ops(alice, page, [{"op": "set", "id": "ctaA", "content": "one two three four"}])
    rows = _open(ws, page)
    assert [(r["account"], r["revert"]["before"], r["revert"]["after"]) for r in rows] == [
        (account_of("ct_alice"), "one", "one two"), (account_of("ct_bob"), "one two", "one two three"),
        (account_of("ct_alice"), "one two three", "one two three four")]
    # someone typing in Editing keeps their own (the words are theirs now) and breaks the chain:
    # the block is no longer as the author's row left it
    _review(bob, False)
    _ops(bob, page, [{"op": "set", "id": "ctaA", "content": "one two three four five"}])
    _ops(alice, page, [{"op": "set", "id": "ctaA", "content": "one two three four five six"}])
    assert [(r["account"], r["revert"]["before"]) for r in _open(ws, page)] == [
        (account_of("ct_alice"), "one"), (account_of("ct_alice"), "one two three"),
        (account_of("ct_alice"), "one two three four five")]


def test_a_new_note_with_its_children_is_one_suggestion_a_move_out_its_own(lab):
    ws, alice, _ = lab
    _review(alice, True)
    page = _page(lab, "ct paste", [("ctpX", None, "an older note", {})])
    _ops(alice, page, [{"op": "insert", "id": "ctpN", "parent": page, "content": "new"},
                       {"op": "insert", "id": "ctpC", "parent": "ctpN", "content": "child"}])
    [row] = _open(ws, page)
    assert (row["kind"], row["tool"], row["block_id"]) == ("create", "create_block", "ctpN")
    assert [(b[0], b[1], b[3]) for b in row["revert"]["blocks"]] == [("ctpN", page, "new"), ("ctpC", "ctpN", "child")]
    # typed into, a block added under it later, dragged within it: still the one new note
    _ops(alice, page, [{"op": "set", "id": "ctpC", "content": "child typed"},
                       {"op": "insert", "id": "ctpD", "parent": "ctpC", "content": "grandchild"}])
    _ops(alice, page, [{"op": "move", "id": "ctpD", "parent": "ctpN"}])
    [row] = _open(ws, page)
    assert [(b[0], b[1], b[3]) for b in row["revert"]["blocks"]] == [
        ("ctpN", page, "new"), ("ctpC", "ctpN", "child typed"), ("ctpD", "ctpN", "grandchild")]
    # moved out of it, a block of it is a new note of its own there
    _ops(alice, page, [{"op": "move", "id": "ctpD", "parent": "ctpX"}])
    top, moved = _open(ws, page)
    assert [b[0] for b in top["revert"]["blocks"]] == ["ctpN", "ctpC"]
    assert (moved["kind"], moved["block_id"], moved["revert"]["parent"], moved["revert"]["after"]) == \
        ("create", "ctpD", "ctpX", "grandchild")
    # deleting one's own new notes leaves nothing to review
    _ops(alice, page, [{"op": "delete", "id": "ctpN"}])
    assert [r["block_id"] for r in _open(ws, page)] == ["ctpD"]
    # and a Reject deletes a new note again
    _undo(ws, moved["id"])
    assert _block(ws, "ctpD") is None and _open(ws, page) == []


def test_a_page_of_paper_with_its_drawings_is_one_suggestion(lab):
    ws, alice, _ = lab
    _review(alice, True)
    page = _page(lab, "ct sheet")
    _ops(alice, page, [{"op": "insert", "id": "ctsS", "parent": page, "props": {"sheet": {"width": 612}, "collapsed": True}}])
    _ops(alice, page, [{"op": "insert", "id": "ctsG", "parent": "ctsS", "props": {"ink_url": "", "ink_strokes": 0}}])
    url = _upload(alice, "a")
    assert alice.put("/api/blocks/ctsG", json={"properties": {"ink_url": url, "ink_strokes": 1},
                                               "base_properties": {"ink_url": ""}}).status_code == 200
    [row] = _open(ws, page)
    assert (row["tool"], [b[0] for b in row["revert"]["blocks"]]) == ("add_sheet", ["ctsS", "ctsG"])
    assert json.loads(row["revert"]["blocks"][1][4])["ink_url"] == url, "the drawing's saves fold in"
    _undo(ws, row["id"])
    assert _block(ws, "ctsS") is None and _block(ws, "ctsG") is None


def test_moves_fold_and_a_move_back_withdraws(lab):
    ws, alice, _ = lab
    _review(alice, True)
    page = _page(lab, "ct moves", [("ctmA", None, "a", {}), ("ctmB", None, "b", {}), ("ctmC", None, "c", {})])
    was = _block(ws, "ctmC")[0]
    _ops(alice, page, [{"op": "move", "id": "ctmC", "parent": "ctmA"}])
    _ops(alice, page, [{"op": "move", "id": "ctmC", "parent": "ctmB"}])
    [row] = _open(ws, page)
    assert (row["kind"], row["revert"]["parent"], row["revert"]["to_parent"]) == ("move", was, "ctmB")
    with connect_pages_db(ws) as conn:
        position = conn.execute("SELECT position FROM unified_blocks WHERE id = 'ctmC'").fetchone()[0]
    assert row["revert"]["to_position"] == position
    _ops(alice, page, [{"op": "move", "id": "ctmC", "parent": was, "position": row["revert"]["position"]}])
    assert _open(ws, page) == []


def test_a_deletion_is_a_suggestion_and_putting_it_back_withdraws_it(lab):
    ws, alice, _ = lab
    _review(alice, True)
    page = _page(lab, "ct delete", [("ctdA", None, "kept", {}), ("ctdB", "ctdA", "under", {})])
    _ops(alice, page, [{"op": "delete", "id": "ctdA"}])
    [row] = _open(ws, page)
    assert (row["kind"], row["tool"], [b[0] for b in row["revert"]["blocks"]]) == ("delete", "delete_block",
                                                                                     ["ctdA", "ctdB"])
    # the tab's undo puts the same blocks back: nothing is left to review
    _ops(alice, page, [{"op": "insert", "id": b[0], "parent": b[1], "position": b[2], "content": b[3]}
                       for b in row["revert"]["blocks"]])
    assert _open(ws, page) == []
    # a deletion Rejected comes back as it was
    _ops(alice, page, [{"op": "delete", "id": "ctdA"}])
    [row] = _open(ws, page)
    _undo(ws, row["id"])
    assert _block(ws, "ctdB")[:2] == ("ctdA", "under")


def test_a_change_too_large_to_keep_refuses_that_op_alone(lab, monkeypatch):
    ws, alice, _ = lab
    _review(alice, True)
    page = _page(lab, "ct large", [("ctlA", None, "x" * 400, {})])
    monkeypatch.setattr(change_tracking, "PERSON_REVERT_MAX", 300)
    refused = _ops(alice, page, [{"op": "insert", "id": "ctlN", "parent": page, "content": "small"},
                                 {"op": "delete", "id": "ctlA"}], status=403)
    assert (refused["conflict"], refused["index"]) == ("untrackable", 1)
    assert refused["detail"] == change_tracking.TOO_LARGE
    assert _block(ws, "ctlA") and _block(ws, "ctlN") is None and _open(ws, page) == [], "nothing of the batch written"


def test_a_new_drawing_rejected_keeps_what_someone_else_drew_into_it(lab):
    ws, alice, bob = lab
    _review(alice, True)
    _review(bob, False)
    page = _page(lab, "ct ink new")
    _ops(alice, page, [{"op": "insert", "id": "ctiG", "parent": page, "props": {"ink_url": "", "ink_strokes": 0}}])
    mine = _upload(alice, "a")
    alice.put("/api/blocks/ctiG", json={"properties": {"ink_url": mine, "ink_strokes": 1},
                                        "base_properties": {"ink_url": ""}})
    [row] = _open(ws, page)
    assert (row["kind"], row["tool"], row["revert"]["props"]["ink_url"]) == ("create", "draw", mine)
    both = _upload(bob, "a", "x")
    bob.put("/api/blocks/ctiG", json={"properties": {"ink_url": both, "ink_strokes": 2},
                                      "base_properties": {"ink_url": mine}})
    _undo(ws, row["id"])
    assert _strokes(ws, alice, "ctiG") == ["x"], "her stroke goes, his stays, and the drawing with it"
    # nobody else's: the drawing goes
    _ops(alice, page, [{"op": "insert", "id": "ctiH", "parent": page, "props": {"ink_url": mine, "ink_strokes": 1}}])
    _undo(ws, _open(ws, page)[-1]["id"])
    assert _block(ws, "ctiH") is None


def test_strokes_added_to_a_drawing_are_one_suggestion_and_its_reject_merges(lab):
    ws, alice, bob = lab
    _review(alice, True)
    _review(bob, False)
    first = _upload(alice, "a")
    page = _page(lab, "ct ink props", [("ctkG", None, "", {"ink_url": first, "ink_strokes": 1})])
    added = _upload(alice, "a", "b")
    alice.put("/api/blocks/ctkG", json={"properties": {"ink_url": added, "ink_strokes": 2},
                                        "base_properties": {"ink_url": first}})
    more = _upload(alice, "a", "b", "c")
    alice.put("/api/blocks/ctkG", json={"properties": {"ink_url": more, "ink_strokes": 3},
                                        "base_properties": {"ink_url": added}})
    [row] = _open(ws, page)
    assert (row["kind"], row["tool"]) == ("props", "draw")
    assert row["revert"] == {"before": {"ink_url": first, "ink_strokes": 1}, "after": {"ink_url": more, "ink_strokes": 3}}
    his = _upload(bob, "a", "b", "c", "x")
    bob.put("/api/blocks/ctkG", json={"properties": {"ink_url": his, "ink_strokes": 4},
                                      "base_properties": {"ink_url": more}})
    assert "detail" not in _undo(ws, row["id"])
    assert _strokes(ws, alice, "ctkG") == ["a", "x"], "what she added goes, what he drew since stays"


def test_a_text_box_or_picture_moved_goes_back_part_by_part(lab):
    ws, alice, bob = lab
    _review(alice, True)
    _review(bob, False)
    page = _page(lab, "ct placed", [("ctbT", None, "box", {"text_box": BOX, "pdf_page": 1, "t0": 1}),
                                    ("ctbP", None, "", {"picture": PIC, "pdf_page": 1})])
    _ops(alice, page, [{"op": "set", "id": "ctbT", "props": {"text_box": {**BOX, "x": 50}}, "base_props": {"text_box": BOX}}])
    _ops(alice, page, [{"op": "set", "id": "ctbT", "props": {"text_box": {**BOX, "x": 90}},
                        "base_props": {"text_box": {**BOX, "x": 50}}}])
    [row] = _open(ws, page)
    assert row["revert"] == {"before": {"text_box": BOX}, "after": {"text_box": {**BOX, "x": 90}}}
    _ops(bob, page, [{"op": "set", "id": "ctbT", "props": {"text_box": {**BOX, "x": 90, "w": 120}}}])
    _undo(ws, row["id"])
    assert _block(ws, "ctbT")[2]["text_box"] == {**BOX, "w": 120}, "the move goes back, his resize stays"
    # every part changed since: it stops, and forced it goes back whole
    _ops(alice, page, [{"op": "set", "id": "ctbP", "props": {"picture": {**PIC, "x": 200}}}])
    [row] = _open(ws, page)
    _ops(bob, page, [{"op": "set", "id": "ctbP", "props": {"picture": {**PIC, "x": 300}}}])
    with pytest.raises(ai_revert.RevertError) as stop:
        _undo(ws, row["id"])
    assert (stop.value.status, stop.value.conflict, stop.value.preview) == (409, "changed", {"keys": ["picture"]})
    _undo(ws, row["id"], force=True)
    assert _block(ws, "ctbP")[2]["picture"]["x"] == PIC["x"]


def test_a_plain_key_goes_back_while_it_reads_as_the_change_left_it(lab):
    ws, alice, bob = lab
    _review(alice, True)
    _review(bob, False)
    place = {"pageNumber": 1, "rects": [{"x1": 0, "y1": 0, "x2": 1, "y2": 1}]}
    page = _page(lab, "ct plain", [("ctcH", None, "", {"pdf_position": place, "color": "yellow"})])
    _ops(alice, page, [{"op": "set", "id": "ctcH", "props": {"color": "blue"}}])
    [row] = _open(ws, page)
    assert (row["kind"], row["tool"], row["revert"]) == ("props", "highlight",
                                                          {"before": {"color": "yellow"}, "after": {"color": "blue"}})
    _ops(bob, page, [{"op": "set", "id": "ctcH", "props": {"color": "green"}}])
    with pytest.raises(ai_revert.RevertError) as stop:
        _undo(ws, row["id"])
    assert stop.value.conflict == "changed" and _block(ws, "ctcH")[2]["color"] == "green"
    _ops(bob, page, [{"op": "set", "id": "ctcH", "props": {"color": "blue"}}])
    _undo(ws, row["id"])
    assert _block(ws, "ctcH")[2]["color"] == "yellow"
    # recoloured back by the author: nothing to review
    _ops(alice, page, [{"op": "set", "id": "ctcH", "props": {"color": "red"}}])
    _ops(alice, page, [{"op": "set", "id": "ctcH", "props": {"color": "yellow"}}])
    assert _open(ws, page) == []


def test_in_editing_typing_keeps_ones_own_suggestions_and_a_deletion_undoes_the_rows_on_it(lab):
    ws, alice, bob = lab
    _review(bob, True)
    page = _page(lab, "ct editing", [("cteA", None, "a", {}), ("cteB", None, "b", {})])
    ai = agent_changes.record(ws, account=account_of("ct_alice"), source="chat", token_id="", agent={},
                              tool="edit_block", kept=False, action={"block_id": "cteA", "page_id": page,
                                                                     "kind": "edit", "revert": {"before": "", "after": "a"}})
    _ops(bob, page, [{"op": "set", "id": "cteA", "content": "a by bob"}])
    _ops(bob, page, [{"op": "set", "id": "cteB", "content": "b by bob"}])
    by_bob = {r["block_id"]: r["id"] for r in _open(ws, page) if r["source"] == "person"}
    _review(alice, False)
    changes = _ops(alice, page, [{"op": "set", "id": "cteA", "content": "a by bob, then alice"}])["changes"]
    assert changes == {"rows": [], "dropped": [], "closed": {ai: "kept"}}, "her AI's; Bob's stays open"
    assert agent_changes.states(ws, [ai, by_bob["cteA"]]) == {ai: "kept", by_bob["cteA"]: "open"}
    changes = _ops(alice, page, [{"op": "delete", "id": "cteB"}])["changes"]
    assert changes["closed"] == {by_bob["cteB"]: "undone"}


def test_reading_refuses_a_persons_batch_but_filing_and_folds(lab):
    ws, alice, bob = lab
    page = _page(lab, "ct reading", [("ctrA", None, "a", {})])
    page_reading.set_reading(ws, account_of("ct_alice"), page, True)
    r = alice.post(f"/api/pages/{page}/ops", json={"client": "tab", "ops": [{"op": "set", "id": "ctrA", "content": "b"}]})
    assert (r.status_code, r.json()["error"], r.headers[page_reading.HEADER]) == (423, "page_reading", page)
    assert _ops(alice, page, [{"op": "set", "id": page, "content": "renamed"}], status=423)
    assert alice.put("/api/blocks/ctrA", json={"content": "b"}).status_code == 423
    _ops(alice, page, [{"op": "set", "id": "ctrA", "props": {"collapsed": True}},
                       {"op": "set", "id": page, "props": {"pinned": "2026-11-28", "labels": None}}])
    _ops(bob, page, [{"op": "set", "id": "ctrA", "content": "by bob"}])  # a collaborator is unaffected
    commit_ops(ws, page, [{"op": "set", "id": "ctrA", "content": "a machine's"}], actor=account_of("ct_alice"),
               client="sync")
    assert _block(ws, "ctrA")[1] == "a machine's"
    sub = alice.get(f"/api/blocks/{page}/subtree").json()
    assert sub["reading"] is True and bob.get(f"/api/blocks/{page}/subtree").json()["reading"] is False
    # a move to or from it is refused, whichever page it is
    other = _page(lab, "ct reading other", [("ctrB", None, "b", {})])
    assert alice.post("/api/blocks/ctrB/reorder", json={"parent_id": page}).status_code == 423
    page_reading.set_reading(ws, account_of("ct_alice"), page, False)
    assert alice.get(f"/api/blocks/{other}/subtree").json()["reading"] is False


def test_a_move_to_another_page_is_a_suggestion_on_the_page_it_went_to(lab):
    ws, alice, _ = lab
    _review(alice, True)
    src = _page(lab, "ct across from", [("ctxA", None, "travels", {})])
    dst = _page(lab, "ct across to")
    assert alice.post("/api/blocks/ctxA/reorder", json={"parent_id": dst}).status_code == 200
    assert _open(ws, src) == []
    [row] = _open(ws, dst)
    assert (row["kind"], row["block_id"], row["revert"]["parent"], row["revert"]["to_parent"]) == \
        ("move", "ctxA", src, dst)
    _undo(ws, row["id"])
    assert _block(ws, "ctxA")[0] == src


def test_no_machine_agent_token_or_share_is_a_person(lab):
    ws, alice, _ = lab
    _review(alice, True)
    account = account_of("ct_alice")
    page = _page(lab, "ct machines", [("ctnA", None, "a", {})])
    for client in ("sync", "disk", "ai", "revert", "meta", ""):
        commit_ops(ws, page, [{"op": "set", "id": "ctnA", "content": f"by {client}"}], actor=account, client=client)
    script = fresh_client(headers={"Authorization": f"Bearer {token_for(alice)}"})
    r = script.post(f"/api/pages/{page}/ops", json={"client": "script", "ops": [{"op": "set", "id": "ctnA",
                                                                                "content": "by a token"}]})
    assert r.status_code == 200, r.text
    assert _open(ws, page) == []

    def request(*, token=False, share="", user=account):
        return Request({"type": "http", "method": "POST", "path": f"/api/pages/{page}/ops", "headers": [],
                        "query_string": f"share={share}".encode() if share else b"",
                        "state": {"auth": "token" if token else "session", "user_id": user}})

    assert person_of(request()) == Person(account, True)
    assert person_of(request(token=True)) is None and person_of(request(share="s")) is None
    assert person_of(request(user=None)) is None
    assert person_of(request(), "sync") is None and person_of(request(), "disk") is None
    _review(alice, False)
    assert person_of(request()) == Person(account, False)


def test_the_journal_names_the_files_its_records_hold_until_their_page_is_purged(lab):
    ws, alice, _ = lab
    _review(alice, True)
    name = "ab" * 12 + ".png"
    page = _page(lab, "ct purge", [("ctuA", None, f"![](/api/uploads/{name})", {})])
    _ops(alice, page, [{"op": "delete", "id": "ctuA"}])
    [row] = _open(ws, page)
    with connect_pages_db(ws) as conn:
        assert name in upload_gc.referenced(conn), "a rejected deletion brings its picture back"
    page_reading.set_reading(ws, account_of("ct_alice"), page, True)
    with connect_pages_db(ws) as conn:
        delete_page(ws, conn, page, actor=account_of("ct_alice"))
    assert agent_changes.states(ws, [row["id"]]) == {}, "nothing of it can be taken back any more"
    with connect_pages_db(ws) as conn:
        assert name not in upload_gc.referenced(conn), "so the files only its journal named can go"
    assert page_reading.pages(ws, account_of("ct_alice")) == []


def test_a_reject_writes_nothing_its_author_or_the_decider_suggests(lab):
    ws, alice, bob = lab
    _review(alice, True)
    _review(bob, True)
    page = _page(lab, "ct reject")
    _ops(alice, page, [{"op": "insert", "id": "ctjA", "parent": page, "content": "new"}])
    _ops(alice, page, [{"op": "set", "id": "ctjA", "content": "new text", "base": "new"}])
    _ops(alice, page, [{"op": "insert", "id": "ctjQ", "parent": page, "content": "another"}])
    # one new note moved under another of hers joins its suggestion
    _ops(alice, page, [{"op": "move", "id": "ctjQ", "parent": "ctjA"}])
    [row] = _open(ws, page)
    assert [(b[0], b[1], b[3]) for b in row["revert"]["blocks"]] == [("ctjA", page, "new text"),
                                                                     ("ctjQ", "ctjA", "another")]
    _undo(ws, row["id"])
    assert _block(ws, "ctjA") is None and _block(ws, "ctjQ") is None
    with connect_pages_db(ws) as conn:
        assert apply_ops(conn, page, [{"op": "insert", "id": "ctjB", "parent": page}], actor=account_of("ct_bob"),
                         client="ai").get("changes") is None
    assert _open(ws, page) == []


def test_deleting_ones_own_new_note_withdraws_it_only_as_they_made_it(lab):
    ws, alice, bob = lab
    _review(alice, True)
    _review(bob, False)
    page = _page(lab, "ct own new")
    _ops(alice, page, [{"op": "insert", "id": "ctoN", "parent": page, "content": "alice's"}])
    _ops(bob, page, [{"op": "set", "id": "ctoN", "content": "alice's and bob's", "base": "alice's"}])
    _ops(alice, page, [{"op": "delete", "id": "ctoN"}])
    gone = _open(ws, page)[-1]
    assert (gone["kind"], gone["block_id"]) == ("delete", "ctoN"), "his words in it: her deletion is a suggestion"
    _undo(ws, gone["id"])
    assert _block(ws, "ctoN")[1] == "alice's and bob's"
    # a comment thread on it holds it the same way; a fold of someone else's does not
    _ops(alice, page, [{"op": "insert", "id": "ctoT", "parent": page, "content": "talked about"},
                       {"op": "insert", "id": "ctoF", "parent": page, "content": "folded"}])
    thread_on(bob, page, "ctoT", "Why this?")
    _ops(bob, page, [{"op": "set", "id": "ctoF", "props": {"collapsed": True}}])
    _ops(alice, page, [{"op": "delete", "id": "ctoT"}, {"op": "delete", "id": "ctoF"}])
    assert [(r["kind"], r["block_id"]) for r in _open(ws, page) if r["block_id"] != "ctoN"] == [
        ("create", "ctoT"), ("delete", "ctoT")]


def test_a_highlights_passage_goes_back(lab):
    ws, alice, _ = lab
    _review(alice, True)
    was = {"pageNumber": 1, "rects": [{"x1": 0, "y1": 0, "x2": 1, "y2": 1}]}
    page = _page(lab, "ct passage", [("ctgH", None, "", {"pdf_position": was, "color": "yellow", "quote": "a"})])
    _ops(alice, page, [{"op": "set", "id": "ctgH", "props": {
        "pdf_position": {**was, "rects": [{"x1": 0, "y1": 0, "x2": 5, "y2": 1}]}, "quote": "a b"}}])
    [row] = _open(ws, page)
    assert (row["tool"], row["revert"]["before"]) == ("highlight", {"pdf_position": was, "quote": "a"})
    assert _undo(ws, row["id"])["noop"] is False
    assert (_block(ws, "ctgH")[2]["pdf_position"], _block(ws, "ctgH")[2]["quote"]) == (was, "a")


def test_a_join_keeps_what_was_on_the_note_joined(lab):
    ws, alice, bob = lab
    _review(bob, True)
    _review(alice, False)
    page = _page(lab, "ct join", [("ctyA", None, "first", {}), ("ctyB", None, "second", {}),
                                  ("ctyC", None, " made by ai", {})])
    _ops(bob, page, [{"op": "set", "id": "ctyB", "content": " second by bob", "base": "second"}])
    [bobs] = _open(ws, page)
    ai = agent_changes.record(ws, account=account_of("ct_alice"), source="chat", token_id="", agent={},
                              tool="create_block", kept=False, action={
                                  "block_id": "ctyC", "page_id": page, "kind": "create",
                                  "revert": {"after": " made by ai", "parent": page, "position": None}})
    changes = _ops(alice, page, [{"op": "merge", "id": "ctyB", "into": "ctyA"},
                                 {"op": "merge", "id": "ctyC", "into": "ctyA"}])["changes"]
    assert changes["closed"] == {bobs["id"]: "kept", ai: "kept"}, "their words stand in the note joined into"
    assert _block(ws, "ctyA")[1] == "first second by bob made by ai"


def test_a_paste_too_large_to_keep_goes_whole_and_one_longer_than_a_batch_goes_on_in_a_row_of_its_own(
        lab, monkeypatch):
    ws, alice, _ = lab
    _review(alice, True)
    monkeypatch.setattr(change_tracking, "PERSON_REVERT_MAX", 1000)
    page = _page(lab, "ct big paste")
    paste = [{"op": "insert", "id": "ctqT", "parent": page, "content": "top"}] + [
        {"op": "insert", "id": f"ctq{i}", "parent": "ctqT", "content": "x" * 100} for i in range(12)]
    refused = _ops(alice, page, paste, status=403)
    assert (refused["conflict"], refused["index"]) == ("untrackable", 0), "named at its top, the client drops it whole"
    # a batch at a time: what the first batch's row cannot keep is a create of its own
    _ops(alice, page, paste[:6])
    _ops(alice, page, paste[6:])
    first, more = _open(ws, page)
    ids = [b[0] for b in first["revert"]["blocks"]] + [b[0] for b in more["revert"]["blocks"]]
    assert ids == [op["id"] for op in paste] and more["block_id"] == more["revert"]["blocks"][0][0]
    with connect_pages_db(ws) as conn:
        assert all(len(r[0]) <= 1000 for r in conn.execute(
            "SELECT revert FROM agent_changes WHERE id IN (?, ?)", (first["id"], more["id"])))
    _undo(ws, more["id"])
    assert _block(ws, "ctqT") and all(_block(ws, b[0]) is None for b in more["revert"]["blocks"])
    _undo(ws, first["id"])
    assert _block(ws, "ctqT") is None


def test_a_move_to_another_page_takes_the_suggestions_on_it_along(lab):
    ws, alice, bob = lab
    _review(bob, True)
    _review(alice, False)
    src = _page(lab, "ct carry from", [("ctwA", None, "travels", {}), ("ctwB", "ctwA", "under", {})])
    dst = _page(lab, "ct carry to")
    _ops(bob, src, [{"op": "set", "id": "ctwB", "content": "under by bob", "base": "under"}])
    [bobs] = _open(ws, src)
    assert alice.post("/api/blocks/ctwA/reorder", json={"parent_id": dst}).status_code == 200
    assert [r["id"] for r in _open(ws, dst)] == [bobs["id"]] and _open(ws, src) == []
    # in Reviewing: a new note moved on is still one suggestion, a note moved away and back none
    _review(alice, True)
    _ops(alice, src, [{"op": "insert", "id": "ctwN", "parent": src, "content": "new"}])
    assert alice.post("/api/blocks/ctwN/reorder", json={"parent_id": "ctwA"}).status_code == 200
    made = _open(ws, dst)[-1]
    assert (made["kind"], made["block_id"], made["revert"]["parent"]) == ("create", "ctwN", "ctwA")
    assert _open(ws, src) == []
    _undo(ws, made["id"])
    assert _block(ws, "ctwN") is None
    away = _page(lab, "ct away from", [("ctwX", None, "goes and comes back", {})])
    assert alice.post("/api/blocks/ctwX/reorder", json={"parent_id": dst}).status_code == 200
    assert [r["kind"] for r in _open(ws, dst)] == ["edit", "move"]
    assert alice.post("/api/blocks/ctwX/reorder", json={"parent_id": away}).status_code == 200
    assert [r["kind"] for r in _open(ws, dst)] == ["edit"] and _open(ws, away) == []


def test_an_agents_drawing_merged_out_by_its_undo_comes_back_on_redo(lab):
    ws, alice, bob = lab
    _review(bob, False)
    mine = _upload(alice, "a")
    page = _page(lab, "ct ai ink", [("ctvG", None, "", {"ink_url": mine, "ink_strokes": 1})])
    change = agent_changes.record(ws, account=account_of("ct_alice"), source="chat", token_id="", agent={},
                                  tool="draw", kept=True, action={
                                      "block_id": "ctvG", "page_id": page, "kind": "create",
                                      "revert": {"after": "", "parent": page, "position": None,
                                                 "props": {"ink_url": mine, "ink_strokes": 1}}})
    both = _upload(bob, "a", "x")
    bob.put("/api/blocks/ctvG", json={"properties": {"ink_url": both, "ink_strokes": 2},
                                      "base_properties": {"ink_url": mine}})
    _undo(ws, change)
    assert _strokes(ws, alice, "ctvG") == ["x"]
    assert _undo(ws, change, redo=True)["noop"] is False
    assert sorted(_strokes(ws, alice, "ctvG")) == ["a", "x"] and agent_changes.states(ws, [change])[change] == "kept"
    assert _undo(ws, change, redo=True)["noop"] is True, "back already"


def test_a_page_of_paper_rejected_keeps_what_someone_else_drew_on_it(lab):
    ws, alice, bob = lab
    _review(alice, True)
    _review(bob, False)
    page = _page(lab, "ct sheet drawn")
    a, b = _upload(alice, "a"), _upload(alice, "b")
    _ops(alice, page, [{"op": "insert", "id": "ctfS", "parent": page, "props": {"sheet": {"width": 612}}},
                       {"op": "insert", "id": "ctfG", "parent": "ctfS", "props": {"ink_url": a, "ink_strokes": 1}},
                       {"op": "insert", "id": "ctfH", "parent": "ctfS", "props": {"ink_url": b, "ink_strokes": 1}}])
    [row] = _open(ws, page)
    ax = _upload(bob, "a", "x")
    bob.put("/api/blocks/ctfG", json={"properties": {"ink_url": ax, "ink_strokes": 2},
                                      "base_properties": {"ink_url": a}})
    _undo(ws, row["id"])
    assert _block(ws, "ctfS") and _strokes(ws, alice, "ctfG") == ["x"] and _block(ws, "ctfH") is None, \
        "her drawings go, his stroke stays on the page of paper"
    _undo(ws, row["id"], redo=True)
    assert sorted(_strokes(ws, alice, "ctfG")) == ["a", "x"] and _strokes(ws, alice, "ctfH") == ["b"]


def test_no_suggestion_outlives_its_block_but_under_a_deletion(lab):
    ws, alice, bob = lab
    _review(bob, True)
    page = _page(lab, "ct gone", [("ctzA", None, "a", {}), ("ctzB", None, "b", {})])
    _ops(bob, page, [{"op": "set", "id": "ctzA", "content": "a by bob"},
                     {"op": "set", "id": "ctzB", "content": "b by bob"}])
    on_a, on_b = _open(ws, page)
    # a machine's deletion stands at once: what was on the blocks it took is undone
    changes = commit_ops(ws, page, [{"op": "delete", "id": "ctzA"}], actor=account_of("ct_alice"), client="sync")
    assert changes["changes"]["closed"] == {on_a["id"]: "undone"}
    # an agent's is a suggestion in Reviewing, which covers them; journaled kept, they close
    commit_ops(ws, page, [{"op": "delete", "id": "ctzB"}], actor=account_of("ct_alice"), client="ai")
    assert [r["id"] for r in _open(ws, page)] == [on_b["id"]]
    assert change_tracking.close_deleted(ws, page, ["ctzB"]) == {on_b["id"]: "undone"}
    assert _open(ws, page) == []


def test_a_deletion_put_back_by_anyone_no_longer_stands(lab):
    ws, alice, bob = lab
    _review(alice, True)
    _review(bob, True)
    page = _page(lab, "ct put back", [("cthA", None, "a", {}), ("cthB", None, "b", {})])
    _ops(alice, page, [{"op": "delete", "id": "cthA"}])
    _ops(bob, page, [{"op": "delete", "id": "cthB"}])
    hers, his = _open(ws, page)
    _review(alice, False)
    changes = _ops(alice, page, [{"op": "insert", "id": "cthA", "parent": page, "content": "a"}])["changes"]
    assert changes["closed"] == {hers["id"]: "undone"}, "her undo in Editing"
    _review(alice, True)
    changes = _ops(alice, page, [{"op": "insert", "id": "cthB", "parent": page, "content": "b"}])["changes"]
    assert changes["closed"] == {his["id"]: "undone"}
    [back] = _open(ws, page)
    assert (back["kind"], back["account"], back["block_id"]) == ("create", account_of("ct_alice"), "cthB")


def test_a_recordings_saves_are_no_suggestion_and_pass_reading(lab):
    ws, alice, _ = lab
    _review(alice, True)
    start = {"started": 1, "segments": [], "state": "recording", "dur": 0}
    page = _page(lab, "ct recording", [("ct5Q", None, "", {"recording": start})])
    _ops(alice, page, [{"op": "insert", "id": "ct5R", "parent": page, "props": {"recording": start}}])
    seg = {"url": "/api/uploads/" + "ef" * 12 + ".webm", "started": 1, "dur": 1000, "bytes": 10, "mime": "audio/webm"}
    saved = {**start, "segments": [seg], "dur": 1000}
    for bid in ("ct5Q", "ct5R"):
        assert alice.put(f"/api/blocks/{bid}", json={"properties": {"recording": saved}}).status_code == 200
    [row] = _open(ws, page)
    assert (row["kind"], row["revert"]["props"]["recording"]) == ("create", saved), "her new note's record kept current"
    page_reading.set_reading(ws, account_of("ct_alice"), page, True)
    try:
        done = {**saved, "state": "done"}
        assert alice.put("/api/blocks/ct5Q", json={"properties": {"recording": done}}).status_code == 200
        assert _block(ws, "ct5Q")[2]["recording"] == done, "a recording under way saves on a page set to Reading"
    finally:
        page_reading.set_reading(ws, account_of("ct_alice"), page, False)
