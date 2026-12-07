"""Reading a page, for oneself (gamma/page_reading.py, /api/reading,
/api/pages/{id}/reading): a member who edits sets one page to Reading for
their account alone, and their open tabs hear of it; a viewer, a share
link and an integration token set none. On that page the account's agents
change nothing — Gamma AI in the chat (no approval card), an MCP
connection (no question), its undo_change and the person's own undo of a
connection's change from Settings, a move's undo or redo that would write
the page it left included, nor delete a page with it inside — while
comments, filing and sub-pages go on, and another account's agent is
unaffected. The lock is read on every call: one set between two calls of
a reply stops the second. The person decides none of the page's
suggestions there (they stay drawn for the others to decide), and the
Gamma Connector and the imports they start add nothing to it. The rows
are private: a backup carries none, a restore keeps the live ones and
closes the suggestions it overwrote, and they go with a membership."""

import json
import sqlite3
import zipfile

import pytest

from conftest import account_of, fresh_client, login, make_page, make_user, token_for
from gamma import agent_changes, collab, page_reading, workspaces
from gamma.ai_tools.registry import TOOLS, TRACKED_TOOLS, run_agent_tool
from gamma.db import connect_pages_db
from gamma.page_reading import READING_PREFIX

from ai_fixtures import ALLOW_ALL, FakeResp

ANN, BOB, VIC = "rd-ann", "rd-bob", "rd-vic"
PAGE_WRITE = sorted(t["spec"]["name"] for t in TOOLS if t.get("page_write"))


@pytest.fixture(scope="module")
def lab():
    """A shared workspace ``rd-ann`` owns, ``rd-bob`` edits and ``rd-vic``
    views: ``(clients by name, workspace id)``, each client in it; ann has
    a provider, so her chat runs (its wire faked per test)."""
    for name in (ANN, BOB, VIC):
        make_user(name, "pw")
    ws = workspaces.create("Reading lab", account_of(ANN), kind="shared")["id"]
    workspaces.set_member(ws, account_of(BOB), "editor", by=account_of(ANN))
    workspaces.set_member(ws, account_of(VIC), "viewer", by=account_of(ANN))
    clients = {name: login(name, "pw") for name in (ANN, BOB, VIC)}
    for c in clients.values():
        c.headers["X-Gamma-Workspace"] = ws
    r = clients[ANN].post("/api/ai/providers", json={"protocol": "anthropic", "api_key": "sk-test-key-123",
                                                     "models": "claude-solo"})
    assert r.status_code == 200, r.text
    yield clients, ws
    for c in clients.values():
        c.close()


def _block(c, parent, content):
    r = c.post("/api/blocks", json={"parent_id": parent, "content": content, "properties": {}})
    assert r.status_code == 200, r.text
    return r.json()["id"]


@pytest.fixture
def page(lab):
    """A fresh page of ann's in the lab with two notes: ``(clients, ids)``."""
    clients, ws = lab
    c = clients[ANN]
    page = _block(c, "root", "a page to read")
    first = _block(c, page, "the first idea")
    second = _block(c, page, "the second idea")
    return clients, {"ws": ws, "page": page, "first": first, "second": second}


def _reading(c, page_id, on=True):
    return c.put(f"/api/pages/{page_id}/reading", json={"on": on})


def _text(ws, block_id):
    with connect_pages_db(ws) as conn:
        row = conn.execute("SELECT content FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()
    return row[0] if row else None


def _scope(who, *, reviewing=False, perms=None):
    """The chat's scope for ``who``'s Gamma AI in a folder chat of the whole
    library, as routers/ai.py makes it."""
    return {"type": "folder", "folder": "", "actor": account_of(who),
            "agent": {"id": "gamma", "name": "Gamma AI", "for": who},
            "journal": {"source": "chat", "token": ""}, "reviewing": reviewing, "permissions": perms or {}}


def _args(name, ids):
    """Arguments for a call of the page-writing tool ``name`` on the page."""
    page = ids["page"]
    return {"edit_block": {"block_id": ids["first"], "mode": "append", "content": " (not now)"},
            "create_block": {"parent_id": page, "content": "a new note"},
            "move_block": {"block_id": ids["second"], "parent_id": ids["first"]},
            "delete_block": {"block_id": ids["second"]},
            "highlight": {"page_id": page, "quote": "the first idea"},
            "draw": {"page_id": page, "shapes": [{"kind": "line", "from": [0.1, 0.1], "to": [0.2, 0.2]}]},
            "add_text_box": {"page_id": page, "text": "a box", "at": [0.1, 0.1]},
            "place_picture": {"page_id": page, "url": "/api/uploads/none.png", "box": [0.1, 0.1, 0.3, 0.3]},
            "add_sheet": {"page_id": page},
            "rename_page": {"renames": [{"page_id": page, "title": "A new title"}]},
            "delete_page": {"page_ids": [page]}}[name]


def _parent(ws, block_id):
    with connect_pages_db(ws) as conn:
        row = conn.execute("SELECT parent_id FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()
    return row[0] if row else None


def _unchanged(ids):
    with connect_pages_db(ids["ws"]) as conn:
        rows = conn.execute("SELECT id, parent_id, content FROM unified_blocks WHERE page_id = ? ORDER BY id",
                            (ids["page"],)).fetchall()
    return {r[0]: (r[1], r[2]) for r in rows}


# --- the switch ---------------------------------------------------------------

def test_a_page_is_set_to_reading_for_the_account_alone(page, monkeypatch):
    clients, ids = page
    ann, bob = clients[ANN], clients[BOB]
    told = []
    monkeypatch.setattr(collab, "publish_account", lambda user, message: told.append((user, message)))
    assert ann.get("/api/reading").json() == {"pages": []}
    r = _reading(ann, ids["page"])
    assert r.status_code == 200 and r.json() == {"page_id": ids["page"], "on": True}, r.text
    assert told == [(account_of(ANN), {"t": "reading", "ws": ids["ws"], "page_id": ids["page"], "on": True})]
    assert _reading(ann, ids["page"]).status_code == 200, "set twice, it is one lock"
    assert ann.get("/api/reading").json() == {"pages": [ids["page"]]}
    assert bob.get("/api/reading").json() == {"pages": []}, "for her alone"
    assert _reading(ann, ids["page"], on=False).json() == {"page_id": ids["page"], "on": False}
    assert told[-1] == (account_of(ANN), {"t": "reading", "ws": ids["ws"], "page_id": ids["page"], "on": False})
    assert ann.get("/api/reading").json() == {"pages": []}


def test_only_a_members_session_that_edits_sets_reading(page):
    clients, ids = page
    ann, vic = clients[ANN], clients[VIC]
    assert _reading(vic, ids["page"]).status_code == 403, "a viewer changes nothing anyway"
    assert vic.get("/api/reading").json() == {"pages": []}
    agent = fresh_client()
    agent.headers["Authorization"] = f"Bearer {token_for(ann, 'write', 'Codex')}"
    try:
        for r in (agent.get("/api/reading"), _reading(agent, ids["page"])):
            assert r.status_code == 403 and r.json()["detail"].startswith("an integration token"), r.text
    finally:
        agent.close()
    share = ann.post(f"/api/share/{ids['page']}").json()["token"]
    assert ann.put(f"/api/pages/{ids['page']}/reading", params={"share": share}, json={"on": True}).status_code == 403
    assert ann.get("/api/reading", params={"share": share}).status_code == 403
    assert _reading(ann, ids["first"]).status_code == 404, "a note is no page"
    assert _reading(ann, "no-such-page").status_code == 404
    assert ann.get("/api/reading").json() == {"pages": []}


# --- the account's agents -----------------------------------------------------

def test_every_page_writing_tool_is_marked():
    assert set(PAGE_WRITE) == TRACKED_TOOLS | {"rename_page", "delete_page"}


@pytest.mark.parametrize("name", PAGE_WRITE)
def test_a_page_writing_tool_is_refused_in_the_chat_without_a_card(page, name):
    """With the tool's permission on Ask, the chat's gate answers from the
    plan: no approval card; in Reviewing, where a tracked tool asks nobody,
    the call is refused as it runs and nothing is journaled."""
    from gamma.ai_agent import ApprovalGate
    from gamma.ai_tools.registry import tool_permission

    clients, ids = page
    assert _reading(clients[ANN], ids["page"]).status_code == 200
    before = _unchanged(ids)
    for reviewing in (False, True):
        scope = _scope(ANN, reviewing=reviewing, perms={tool_permission(name): "ask"})
        run = ApprovalGate(ids["ws"], scope, account_of(ANN)).run(
            name, {"id": "c1", "arguments": _args(name, ids)}, frozenset({name}))
        with pytest.raises(StopIteration) as done:
            next(run)  # no ("approval", …) event comes first
        result, action = done.value.value
        assert result.startswith(READING_PREFIX) and "“a page to read”" in result, result
        assert action["error"] and action["reading"] and "change_id" not in action
    assert _unchanged(ids) == before
    assert agent_changes.suggested_on(ids["ws"], ids["page"]) == []


def test_a_move_into_a_page_in_reading_is_refused(page):
    clients, ids = page
    elsewhere = _block(clients[ANN], "root", "another page")
    note = _block(clients[ANN], elsewhere, "a note to move")
    assert _reading(clients[ANN], ids["page"]).status_code == 200
    text, action = run_agent_tool(ids["ws"], _scope(ANN), "move_block", {"block_id": note, "parent_id": ids["page"]})
    assert text.startswith(READING_PREFIX) and action["reading"], text
    with connect_pages_db(ids["ws"]) as conn:
        assert conn.execute("SELECT parent_id FROM unified_blocks WHERE id = ?", (note,)).fetchone()[0] == elsewhere


def test_a_page_with_a_page_in_reading_inside_it_is_not_deleted(page):
    """delete_page takes the pages inside a page with it: one the account
    set to Reading refuses the outer page's deletion as it refuses its own,
    with no card, and the other pages of the call still go."""
    clients, ids = page
    ann = clients[ANN]
    inner = make_page(ann, "a page inside", {"parent_page": ids["page"]})["id"]
    other = _block(ann, "root", "a page to delete")
    assert _reading(ann, inner).status_code == 200
    text, action = run_agent_tool(ids["ws"], _scope(ANN), "delete_page", {"page_ids": [ids["page"]]})
    assert text.startswith(READING_PREFIX + " (“a page inside”)") and action["reading"], text
    text, _ = run_agent_tool(ids["ws"], _scope(ANN), "delete_page", {"page_ids": [ids["page"], other]})
    assert text.startswith("ok — moved 1 of 2") and "set this page to Reading (“a page inside”)" in text, text
    assert _parent(ids["ws"], ids["page"]) == "root" and _parent(ids["ws"], other) == "trash"


def test_comments_filing_and_sub_pages_go_on_and_another_accounts_agent_writes(page):
    """Reading locks the page's content and title: the agent still comments
    on a note, replies and resolves, files the page and makes a page inside
    it. Bob's agent is not held to Ann's lock."""
    clients, ids = page
    assert _reading(clients[ANN], ids["page"]).status_code == 200
    scope = _scope(ANN)
    text, action = run_agent_tool(ids["ws"], scope, "comment", {"block_id": ids["first"], "body": "a question"})
    assert text.startswith("ok") and not action.get("error"), text
    thread = action["thread_id"]
    text, _ = run_agent_tool(ids["ws"], scope, "comment", {"thread_id": thread, "body": "and a reply"})
    assert text.startswith("ok"), text
    text, _ = run_agent_tool(ids["ws"], scope, "resolve", {"thread_id": thread})
    assert text.startswith("ok"), text
    text, _ = run_agent_tool(ids["ws"], scope, "label_page", {"page_ids": [ids["page"]], "add": ["read-me"]})
    assert text.startswith("ok"), text
    text, action = run_agent_tool(ids["ws"], scope, "create_page", {"title": "inside it", "parent_id": ids["page"]})
    assert text.startswith("ok"), text
    assert _text(ids["ws"], ids["first"]) == "the first idea"
    text, action = run_agent_tool(ids["ws"], _scope(BOB), "edit_block",
                                  {"block_id": ids["first"], "mode": "append", "content": " (bob's AI)"})
    assert text.startswith("ok") and not action.get("reading"), text
    assert _text(ids["ws"], ids["first"]) == "the first idea\n (bob's AI)"


def test_a_new_mark_is_refused_on_a_page_in_reading(page):
    """A highlight, or a comment on a passage or lines, makes a block of the
    page (``hand.may_mark``): refused on a page the writer's account set to
    Reading, with the model's words; on another page it may."""
    from gamma.agents import of_stamp
    from gamma.annotations import hand

    clients, ids = page
    elsewhere = _block(clients[ANN], "root", "a page to mark")
    assert _reading(clients[ANN], ids["page"]).status_code == 200
    writer = hand.Writer(account_of(ANN), ANN, of_stamp({"id": "gamma", "name": "Gamma AI", "for": ANN}))
    with connect_pages_db(ids["ws"]) as conn:
        with pytest.raises(ValueError) as refused:
            hand.may_mark(writer, ids["ws"], conn=conn, page_id=ids["page"])
        assert f"error: {refused.value}".startswith(READING_PREFIX)
        hand.may_mark(writer, ids["ws"], conn=conn, page_id=elsewhere)
        bobs = hand.Writer(account_of(BOB), BOB, of_stamp({"id": "gamma", "name": "Gamma AI", "for": BOB}))
        hand.may_mark(bobs, ids["ws"], conn=conn, page_id=ids["page"])


def test_a_lock_set_during_a_reply_stops_its_next_write(page, monkeypatch):
    """Through the chat's own route: the reply's first edit is made; Ann
    sets the page to Reading before its second call, which is refused, with
    no card even though notes are on Ask."""
    import gamma.routers.ai as ai_mod

    clients, ids = page
    monkeypatch.setattr("gamma.ai_catalog.context_window", lambda *args: (0, ""))
    monkeypatch.setattr("gamma.ai_catalog.image_input", lambda *args: (None, ""))
    rounds = []

    def edit(call_id, content):
        args = {"block_id": ids["first"], "mode": "append", "content": content}
        return FakeResp([{"type": "content_block_start", "content_block": {"type": "tool_use", "id": call_id,
                                                                           "name": "edit_block"}},
                         {"type": "content_block_delta",
                          "delta": {"type": "input_json_delta", "partial_json": json.dumps(args)}},
                         {"type": "content_block_stop"}])

    def fake_open(messages, system, entry, rt, pdf_b64s=None, **kw):
        rounds.append(1)
        if len(rounds) == 1:
            return edit("e1", " (one)")
        if len(rounds) == 2:
            page_reading.set_reading(ids["ws"], account_of(ANN), ids["page"], True)
            return edit("e2", " (two)")
        return FakeResp([{"type": "content_block_delta", "delta": {"type": "text_delta", "text": "done"}}])

    monkeypatch.setattr(ai_mod, "_open_ai", fake_open)
    r = clients[ANN].post("/api/ai/chat", json={"prompt": "sharpen it twice", "agent_scope": "folder", "folder": "",
                                               "stream": True, "permissions": ALLOW_ALL})
    assert r.status_code == 200, r.text
    lines = [json.loads(line) for line in r.text.splitlines() if line.strip()]
    first, second = [line["action"] for line in lines if "action" in line]
    assert not first.get("error") and second["error"] and second["reading"], (first, second)
    assert _text(ids["ws"], ids["first"]) == "the first idea\n (one)"
    rounds.clear()
    asked = {**ALLOW_ALL, "block_edit": "ask"}
    r = clients[ANN].post("/api/ai/chat", json={"prompt": "and again", "agent_scope": "folder", "folder": "",
                                               "stream": True, "permissions": asked})
    lines = [json.loads(line) for line in r.text.splitlines() if line.strip()]
    assert not [line for line in lines if "approval" in line], "no card for a change that cannot be made"
    assert all(line["action"]["reading"] for line in lines if "action" in line)
    assert _text(ids["ws"], ids["first"]) == "the first idea\n (one)"


# --- MCP and Settings ---------------------------------------------------------

@pytest.fixture
def connection(lab):
    """Ann's MCP connection, editing, commenting and deleting in the lab and
    asking nobody: ``(token item)``."""
    clients, ws = lab
    ann = clients[ANN]
    item = ann.post("/api/integrations/tokens", json={"name": "Codex"}).json()
    r = ann.patch(f"/api/integrations/tokens/{item['id']}",
                  json={"workspaces": [ws], "edit_workspaces": [ws], "comment_workspaces": [ws], "deletes": True,
                        "asks": False})
    assert r.status_code == 200, r.text
    yield item
    ann.delete(f"/api/integrations/tokens/{item['id']}")


def _mcp(client, token, name, arguments):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                  "params": {"name": name, "arguments": arguments}},
                    headers={"Host": "localhost", "Authorization": f"Bearer {token}",
                             "Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25"})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def _ask(item, name, arguments):
    """``GammaMCP._ask`` for a client that can be asked: ``(result, the
    questions it was asked)``."""
    from types import SimpleNamespace

    import anyio
    from mcp.server.lowlevel.server import request_ctx

    from gamma.integrations import resolve_connection
    from gamma.mcp_server import GammaMCP

    asked = []

    class Session:
        client_params = SimpleNamespace(capabilities=SimpleNamespace(elicitation=SimpleNamespace(form={}, url=None)))

        async def elicit_form(self, question, schema, related_request_id=None):
            asked.append(question)
            return SimpleNamespace(action="accept", content={})

    request = SimpleNamespace(state=SimpleNamespace(gamma_base="http://localhost"), headers={"mcp-session-id": "s1"})
    reset = request_ctx.set(SimpleNamespace(session=Session(), request_id=1))
    try:
        result = anyio.run(GammaMCP()._ask, resolve_connection(item["token"]), request, name, arguments)
    finally:
        request_ctx.reset(reset)
    return result, asked


def test_over_mcp_a_page_writing_tool_is_refused_without_a_question(client, page, connection):
    from gamma.mcp_server import DELETE_TOOLS, EDIT_TOOLS, WRITING_TOOLS

    clients, ids = page
    assert _reading(clients[ANN], ids["page"]).status_code == 200
    before = _unchanged(ids)
    offered = [name for name in PAGE_WRITE if name in EDIT_TOOLS | DELETE_TOOLS | WRITING_TOOLS]
    assert {"edit_block", "delete_block", "highlight", "draw"} <= set(offered)
    for name in offered:
        out = _mcp(client, connection["token"], name, _args(name, ids))
        assert out["isError"] and out["content"][0]["text"].startswith(READING_PREFIX), (name, out)
    result, asked = _ask(connection, "edit_block", _args("edit_block", ids))
    assert result.isError and result.content[0].text.startswith(READING_PREFIX) and asked == []
    assert _unchanged(ids) == before


def test_a_connections_change_on_a_page_in_reading_is_not_undone(client, page, connection):
    """undo_change is refused before Gamma's question, and so is the
    person's Undo of it under the connection's row in Settings."""
    clients, ids = page
    ann = clients[ANN]
    made = _mcp(client, connection["token"], "edit_block",
                {"block_id": ids["first"], "mode": "append", "content": " (by Codex)"})
    assert not made["isError"], made
    change = made["structuredContent"]["change_id"]
    assert _reading(ann, ids["page"]).status_code == 200
    out = _mcp(client, connection["token"], "undo_change", {"change_id": change})
    assert out["isError"] and out["content"][0]["text"].startswith(READING_PREFIX), out
    result, asked = _ask(connection, "undo_change", {"change_id": change})
    assert result.isError and asked == []
    r = ann.post(f"/api/integrations/tokens/{connection['id']}/changes/{change}/undo", json={"workspace_id": ids["ws"]})
    assert r.status_code == 403 and r.json()["error"] == "page_reading", r.text
    assert r.headers[page_reading.HEADER] == ids["page"]
    assert _text(ids["ws"], ids["first"]) == "the first idea\n (by Codex)"
    assert _reading(ann, ids["page"], on=False).status_code == 200
    assert not _mcp(client, connection["token"], "undo_change", {"change_id": change})["isError"]
    assert _text(ids["ws"], ids["first"]) == "the first idea"


def test_a_connections_move_out_of_a_page_in_reading_is_not_undone(client, page, connection):
    """Undoing a move writes both pages: the one it left, where the note
    goes back, locks it as much as the one it went to."""
    clients, ids = page
    ann = clients[ANN]
    other = _block(ann, "root", "where it went")
    made = _mcp(client, connection["token"], "move_block", {"block_id": ids["second"], "parent_id": other})
    assert not made["isError"] and _parent(ids["ws"], ids["second"]) == other, made
    change = made["structuredContent"]["change_id"]
    assert _reading(ann, ids["page"]).status_code == 200
    out = _mcp(client, connection["token"], "undo_change", {"change_id": change})
    assert out["isError"] and out["content"][0]["text"].startswith(READING_PREFIX), out
    assert "“a page to read”" in out["content"][0]["text"]
    r = ann.post(f"/api/integrations/tokens/{connection['id']}/changes/{change}/undo",
                 json={"workspace_id": ids["ws"]})
    assert r.status_code == 403 and r.headers[page_reading.HEADER] == ids["page"], r.text
    assert _parent(ids["ws"], ids["second"]) == other


# --- the page's suggestions ---------------------------------------------------

def test_the_suggestions_on_a_page_in_reading_are_drawn_not_decided(page):
    """Bob's AI suggests on Ann's page; with the page in Reading Ann still
    reads the suggestion but neither accepts nor rejects it (403
    ``page_reading``, the page's id in the header), and her Accept all
    leaves it out; Bob decides it."""
    clients, ids = page
    ann, bob = clients[ANN], clients[BOB]
    _, action = run_agent_tool(ids["ws"], _scope(BOB, reviewing=True), "edit_block",
                               {"block_id": ids["first"], "mode": "append", "content": " (suggested)"})
    change = action["change_id"]
    assert _reading(ann, ids["page"]).status_code == 200
    [drawn] = ann.get("/api/ai/changes", params={"page_id": ids["page"]}).json()["changes"]
    assert (drawn["id"], drawn["author"]) == (change, BOB)
    for decision in ("keep", "undo", "redo"):
        r = ann.post(f"/api/ai/changes/{change}", json={"decision": decision})
        assert r.status_code == 403 and r.json() == {"detail": page_reading.DETAIL, "error": "page_reading",
                                                    "page_id": ids["page"]}, (decision, r.text)
        assert r.headers[page_reading.HEADER] == ids["page"]
    assert ann.post("/api/ai/changes/keep", json={"ids": [change]}).json() == {"kept": []}
    assert agent_changes.find(ids["ws"], change)["state"] == "open"
    assert _text(ids["ws"], ids["first"]) == "the first idea\n (suggested)"
    r = bob.post(f"/api/ai/changes/{change}", json={"decision": "undo"})
    assert r.status_code == 200 and r.json()["state"] == "undone", r.text
    assert _text(ids["ws"], ids["first"]) == "the first idea"


def test_an_undo_or_redo_that_would_write_a_page_in_reading_is_refused(page):
    """A move's Reject puts the note back on the page it left and its Redo
    takes it out of there again: a lock on that page refuses both, from the
    change's row and from a reply's revert record alike, though the change
    is drawn on the page it went to."""
    clients, ids = page
    ann = clients[ANN]
    other = _block(ann, "root", "where it went")
    _, action = run_agent_tool(ids["ws"], _scope(ANN), "move_block", {"block_id": ids["second"], "parent_id": other})
    change, record = action["change_id"], {"kind": "move", "block_id": ids["second"], "revert": action["revert"]}
    assert agent_changes.find(ids["ws"], change)["page_id"] == other
    assert _reading(ann, ids["page"]).status_code == 200
    for r in (ann.post(f"/api/ai/changes/{change}", json={"decision": "undo"}),
              ann.post("/api/ai/revert", json=record)):
        assert r.status_code == 403 and r.json()["error"] == "page_reading", r.text
        assert r.headers[page_reading.HEADER] == ids["page"]
    assert _parent(ids["ws"], ids["second"]) == other
    assert _reading(ann, ids["page"], on=False).status_code == 200
    assert ann.post(f"/api/ai/changes/{change}", json={"decision": "undo"}).json()["state"] == "undone"
    assert _parent(ids["ws"], ids["second"]) == ids["page"]
    assert _reading(ann, ids["page"]).status_code == 200
    r = ann.post(f"/api/ai/changes/{change}", json={"decision": "redo"})
    assert r.status_code == 403 and r.headers[page_reading.HEADER] == ids["page"], r.text
    assert _parent(ids["ws"], ids["second"]) == ids["page"]
    assert agent_changes.find(ids["ws"], change)["state"] == "undone"


# --- the Gamma Connector and the imports --------------------------------------

def test_the_connector_appends_nothing_to_a_page_in_reading(page):
    clients, ids = page
    ann = clients[ANN]
    assert ann.post("/api/clip/note", json={"text": "a quote", "page_id": ids["page"]}).status_code == 200
    web = ann.post("/api/clip", json={"source_url": "https://example.test/reading-a", "title": "A web page",
                                      "selection": "first words"})
    assert web.status_code == 200, web.text
    web_page = web.json()["block_id"]
    for page_id in (ids["page"], web_page):
        assert _reading(ann, page_id).status_code == 200
    kept = {page_id: _unchanged({**ids, "page": page_id}) for page_id in (ids["page"], web_page)}
    r = ann.post("/api/clip/note", json={"text": "another quote", "page_id": ids["page"]})
    assert r.status_code == 423 and r.json()["error"] == "page_reading", r.text
    r = ann.post("/api/clip", json={"source_url": "https://example.test/reading-a", "title": "A web page",
                                    "selection": "more words"})
    assert r.status_code == 423 and r.json()["page_id"] == web_page, r.text
    assert {page_id: _unchanged({**ids, "page": page_id}) for page_id in kept} == kept
    again = ann.post("/api/clip", json={"source_url": "https://example.test/reading-a", "title": "A web page"})
    assert again.status_code == 200 and again.json()["block_id"] == web_page, "filing it again still works"


def test_no_metadata_lookup_starts_for_a_page_in_reading(page, monkeypatch):
    """The clip ingest (the Connector's and save_paper's) starts no lookup
    of a page the writer set to Reading, which could retitle it."""
    from gamma.routers import clip as clip_router

    clients, ids = page
    started = []
    monkeypatch.setattr(clip_router, "web_names_a_work", lambda record: True)
    monkeypatch.setattr(clip_router, "_start_metadata", lambda ws, actor, page_id: started.append(page_id))
    payload = clip_router.ClipRequest(source_url="https://example.test/x")
    other = _block(clients[ANN], "root", "a page to look up")
    assert _reading(clients[ANN], ids["page"]).status_code == 200
    for page_id in (ids["page"], other):
        clip_router._maybe_start_metadata(ids["ws"], account_of(ANN), payload, {"id": page_id, "properties": {}})
    assert started == [other]


def test_an_import_adds_nothing_to_a_page_in_reading(page):
    """An import the person starts into a page they set to Reading writes
    nothing there: the PDF's own annotations (423), a Logseq import into
    the page holding its PDF (423), a Zotero item that merges into it
    (skipped, with the words); another page still takes them."""
    from test_import_transactions import _zotero_zip
    from test_writer_races import EDN, MD, _pdf

    clients, ids = page
    ann = clients[ANN]
    doc = "ab" * 32
    r = ann.post("/api/import/pdf-annotations", json={"block_id": ids["first"], "doc_id": doc})
    assert r.status_code == 404, "another page reads its PDF (none is stored here)"
    logseq = {"pdf": ("paper.pdf", _pdf("reading"), "application/pdf"),
              "edn": ("hls.edn", EDN.encode(), "application/octet-stream"),
              "md": ("hls.md", MD.encode(), "text/markdown")}
    paper = ann.post("/api/import/logseq", files=logseq).json()["block_id"]
    key = "https://example.org/reading-zotero"
    zotero = ann.post("/api/import/zotero", files={"file": (
        "lib.zip", _zotero_zip([(key, "A Zotero paper", None, [("n1", "a note")], [])]), "application/zip")})
    item = zotero.json()["pages"][0]["id"]
    for page_id in (ids["page"], paper, item):
        assert _reading(ann, page_id).status_code == 200
    kept = {page_id: _unchanged({**ids, "page": page_id}) for page_id in (ids["page"], paper, item)}
    r = ann.post("/api/import/pdf-annotations", json={"block_id": ids["first"], "doc_id": doc})
    assert r.status_code == 423 and r.json()["page_id"] == ids["page"], r.text
    r = ann.post("/api/import/logseq", files=logseq)
    assert r.status_code == 423 and r.json()["page_id"] == paper, r.text
    r = ann.post("/api/import/zotero", files={"file": (
        "lib.zip", _zotero_zip([(key, "A Zotero paper", None, [("n1", "a note"), ("n2", "more")], [])]),
        "application/zip")})
    assert r.status_code == 200, r.text
    assert r.json()["skipped"] == [{"title": "A Zotero paper", "reason": page_reading.DETAIL}]
    assert {page_id: _unchanged({**ids, "page": page_id}) for page_id in kept} == kept


# --- where the rows live ------------------------------------------------------

def test_reading_stays_through_recently_deleted_and_goes_with_the_membership(lab):
    clients, ws = lab
    bob = clients[BOB]
    page = _block(bob, "root", "bob's page")
    assert _reading(bob, page).status_code == 200
    assert bob.delete(f"/api/blocks/{page}").status_code == 200
    assert bob.post(f"/api/trash/{page}/restore").status_code == 200
    assert bob.get("/api/reading").json() == {"pages": [page]}
    text, _ = run_agent_tool(ws, _scope(BOB), "create_block", {"parent_id": page, "content": "x"})
    assert text.startswith(READING_PREFIX), text
    workspaces.remove_member(ws, account_of(BOB))
    try:
        assert page_reading.pages(ws, account_of(BOB)) == []
    finally:
        workspaces.set_member(ws, account_of(BOB), "editor", by=account_of(ANN))


def test_a_backup_carries_no_reading_and_a_restore_keeps_the_live_rows(tmp_path, monkeypatch):
    """A backup's pages.db has the table empty; a replace restore keeps the
    live rows, and keeps every suggestion still open, whose notes are the
    backup's now, telling their pages' tabs."""
    from gamma import ws_backup

    make_user("rd-restorer", "pw")
    c = login("rd-restorer", "pw")
    ws = workspaces.create("Reading restore", account_of("rd-restorer"), kind="shared")["id"]
    c.headers["X-Gamma-Workspace"] = ws
    try:
        page = _block(c, "root", "to be restored")
        note = _block(c, page, "as it was")
        _, action = run_agent_tool(ws, _scope("rd-restorer", reviewing=True), "edit_block",
                                   {"block_id": note, "mode": "append", "content": " (suggested)"})
        change = action["change_id"]
        assert _reading(c, page).status_code == 200
        zpath = tmp_path / "reading.zip"
        ws_backup.write_zip(ws, zpath, uploads=False)
        with zipfile.ZipFile(zpath) as z:
            (tmp_path / "pages.db").write_bytes(z.read("pages.db"))
        with sqlite3.connect(str(tmp_path / "pages.db")) as copy:
            assert copy.execute("SELECT COUNT(*) FROM page_reading").fetchone()[0] == 0
        told = []
        monkeypatch.setattr(collab, "publish_page",
                            lambda ws_, pages, message, accounts=(): told.append((list(pages), message)))
        ws_backup.restore_zip(ws, zpath, "replace")
        assert page_reading.pages(ws, account_of("rd-restorer")) == [page], "the live rows stay"
        assert agent_changes.find(ws, change)["state"] == "kept"
        assert ([page], {"t": "ai_changes", "ws": ws, "page_id": page}) in told
    finally:
        c.close()
