"""Exercise the real SDK transport, scoped credentials, and shared dispatch;
the Comment level's writing tools (gamma/annotations/hand.py; their places
and their refusals are test_annotations_hand.py's)."""

import json
import re
import time

import pytest

from conftest import account_of, doc_props, login, make_folder, make_page, make_user, thread_on
from gamma import agent_changes
from gamma.ai_tools.registry import agent_tools, mcp_tools, run_agent_tool
from gamma.db import connect_pages_db, connect_users_db
from gamma.integrations import resolve_token


@pytest.fixture
def connection(client):
    ws = make_user("mcp-reader", "pw")
    c = login("mcp-reader", "pw")
    created = c.post("/api/integrations/tokens", json={"name": "Codex"})
    assert created.status_code == 201, created.text
    item = created.json()
    yield c, ws, item
    c.delete(f"/api/integrations/tokens/{item['id']}")
    c.close()


def rpc(client, token, method, params=None, *, host="localhost", notification=False):
    body = {"jsonrpc": "2.0", "method": method}
    if not notification:
        body["id"] = 1
    if params is not None:
        body["params"] = params
    return client.post("/mcp", json=body, headers={
        "Host": host, "Authorization": f"Bearer {token}",
        "Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25"})


def test_initialize_and_read_tools(client, connection):
    c, ws, item = connection
    page = make_page(c, "MCP integration paper")
    note = c.post("/api/blocks", json={"parent_id": page["id"], "content": "UniqueMcpEvidence observation"}).json()
    init = rpc(client, item["token"], "initialize", {
        "protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}})
    assert init.status_code == 200, init.text
    assert init.json()["result"]["serverInfo"]["name"] == "Gamma"
    assert init.json()["result"]["serverInfo"]["icons"][0]["src"].startswith("data:image/png;base64,")
    assert rpc(client, item["token"], "notifications/initialized", notification=True).status_code == 202
    tools = rpc(client, item["token"], "tools/list").json()["result"]["tools"]
    # The library's reading tools come from the registry by rule (ai_tools.mcp_tools:
    # a new one is offered without touching the adapter); the literal makes growth visible.
    assert {t["name"] for t in tools} == mcp_tools() | {"list_workspaces", "read_gamma_link", "export_page"}
    assert {t["name"] for t in tools} == {"list_pages", "list_folders", "read_page", "read_block", "read_chats",
                                          "list_annotations", "read_annotation", "view_pdf_page", "view_ink",
                                          "view_image", "cite", "search_library", "backlinks", "list_workspaces",
                                          "read_gamma_link", "export_page"}
    # every tool but the workspace list and a link (which names its own) can be pointed at a workspace
    assert all("workspace" in t["inputSchema"]["properties"] for t in tools
               if t["name"] not in ("list_workspaces", "read_gamma_link"))
    assert all(t["annotations"]["readOnlyHint"] for t in tools)
    assert all(t["icons"] == init.json()["result"]["serverInfo"]["icons"] for t in tools)
    for name, arguments, expected in [
        ("list_pages", {"title_contains": "MCP integration paper"}, page["id"]),
        ("read_page", {"page_id": page["id"]}, "UniqueMcpEvidence"),
        ("read_block", {"block_id": note["id"]}, "UniqueMcpEvidence"),
        ("search_library", {"query": "UniqueMcpEvidence"}, page["id"]),
    ]:
        response = rpc(client, item["token"], "tools/call", {"name": name, "arguments": arguments})
        assert response.status_code == 200, response.text
        result = response.json()["result"]
        assert not result["isError"], result
        text = result["content"][0]["text"]
        assert expected in text
        assert f"http://localhost/?ws={ws}&page=" in text


def call(client, token, name, arguments):
    response = rpc(client, token, "tools/call", {"name": name, "arguments": arguments})
    assert response.status_code == 200, response.text
    return response.json()["result"]


def _pdf_page(c, title):
    """A page carrying a stored two-page PDF, with one highlight (its note
    under it) and an image block; the highlight's id is ``<page id>-hl``."""
    import io
    from pypdf import PdfWriter

    w = PdfWriter()
    for _ in range(2):
        w.add_blank_page(width=612, height=792)
    buf = io.BytesIO()
    w.write(buf)
    up = c.post("/api/uploads", files={"file": ("p.pdf", buf.getvalue(), "application/pdf")})
    assert up.status_code == 200, up.text
    page = make_page(c, title, properties=doc_props(up.json()["doc_id"]))
    rect = {"x1": 100, "y1": 72, "x2": 300, "y2": 92}
    r = c.put(f"/api/blocks/{page['id']}/children", json={"blocks": [
        {"id": f"{page['id']}-hl", "content": "McpHighlightNote", "properties": {
            "quote": "McpQuotedPassage",
            "pdf_position": {"pageNumber": 1, "width": 612, "height": 792, "boundingRect": dict(rect), "rects": [rect]}},
         "children": []},
        {"id": f"{page['id']}-img", "content": "![figure](/api/uploads/abc123.png)", "properties": {}, "children": []},
    ]})
    assert r.status_code == 200, r.text
    return page


def test_folders_chats_and_pdf_pictures(client, connection):
    c, ws, item = connection
    paper = _pdf_page(c, "Folder tree paper")
    tree = make_folder(c, "mcp/tree")
    empty = make_folder(c, "mcp/empty")
    assert c.put(f"/api/blocks/{paper['id']}", json={"properties": {"folders": [tree]}}).status_code == 200
    result = call(client, item["token"], "list_folders", {})
    text = result["content"][0]["text"]
    assert not result["isError"] and f'[{tree}] "mcp / tree" (1 page)' in text
    assert f'[{empty}] "mcp / empty" (no pages)' in text  # the tree, ids and empty folders included
    assert c.put(f"/api/chats/{paper['id']}", json={"messages": [
        {"role": "user", "text": "UniqueMcpChatQuestion"}, {"role": "ai", "text": "An answer"}]}).status_code == 200
    result = call(client, item["token"], "read_chats", {"page_id": paper["id"]})
    text = result["content"][0]["text"]
    assert not result["isError"] and "[1] User: UniqueMcpChatQuestion" in text
    assert f"Page URL: http://localhost/?ws={ws}&page={paper['id']}" in text
    # The PDF page arrives as an image the client shows the model.
    result = call(client, item["token"], "view_pdf_page", {"page_id": paper["id"], "pdf_page": 2})
    assert not result["isError"] and "PDF page 2 of 2" in result["content"][0]["text"]
    (image,) = [part for part in result["content"] if part["type"] == "image"]
    assert image["mimeType"] in ("image/jpeg", "image/png") and len(image["data"]) > 100


def test_results_carry_links_and_structured_content(client, connection, monkeypatch):
    """Every located hit links to itself with an absolute URL — the page, the
    PDF page, the note block — so an external assistant copies links out of
    results instead of assembling them; the chat's results stay link-free."""
    from gamma.db import connect_data_db
    from gamma.search.index import store_doc
    from gamma.pdf_text import extract_text
    from gamma.textnorm import normalize_text

    c, ws, item = connection
    token = item["token"]
    paper = make_page(c, "Linked paper", properties=doc_props("l" * 24))
    note = c.post("/api/blocks", json={"parent_id": paper["id"], "content": "UniqueLinkedNote"}).json()
    # The search index holds the hit; a read extracts the text from the PDF itself.
    pages = ["(page 1) first-page-body " * 5, "(page 2) UniqueLinkedPassage on the second page " * 3]
    with connect_data_db(ws) as db:
        store_doc(db, "l" * 24, [(2, normalize_text(pages[1]))])
    monkeypatch.setattr("gamma.pdf_text.iter_page_texts",
                        lambda src, max_pages=None, start_page=1, **_: iter(pages[start_page - 1:]))
    monkeypatch.setattr("gamma.ai_context.extract_text", extract_text)
    monkeypatch.setattr("gamma.ai_context.pdf_path", lambda u, d: "fake.pdf")
    prefix = f"http://localhost/?ws={ws}"
    page_url = f"{prefix}&page={paper['id']}"
    # Search hits: the PDF page and the note block, each with its own URL.
    text = call(client, token, "search_library", {"query": "UniqueLinkedPassage"})["content"][0]["text"]
    assert f'p.2 (page_id {paper["id"]}; {page_url}&pdf_page=2):' in text
    text = call(client, token, "search_library", {"query": "UniqueLinkedNote"})["content"][0]["text"]
    assert f'(page_id {paper["id"]}; {prefix}&block={note["id"]}):' in text
    # A read names its links once: the page, and the citation form of its PDF pages.
    result = call(client, token, "read_page", {"page_id": paper["id"], "pdf_page": 2})
    text = result["content"][0]["text"]
    assert f"[Links: page {page_url}; PDF page 2: {page_url}&pdf_page=2, the other pages likewise" in text
    assert "Page URL:" not in text  # not repeated under a result that already links the page
    assert result["structuredContent"]["page_id"] == paper["id"]
    assert result["structuredContent"]["url"] == page_url and result["structuredContent"]["pdf_pages"][0] == 2
    # A note outline links its page; a block, itself.
    text = call(client, token, "read_block", {"block_id": note["id"]})["content"][0]["text"]
    assert text.split("\n\n", 1)[1].startswith(
        f'Block [{note["id"]}] in page "Linked paper" (page_id {paper["id"]}; {prefix}&block={note["id"]}):')
    # The chat's results carry no URLs: its model writes relative links itself.
    text, _ = run_agent_tool(ws, {"type": "folder", "folder": "", "can_write": False},
                             "search_library", {"query": "UniqueLinkedPassage"})
    assert "http://" not in text and f"(page_id {paper['id']}):" in text


def test_a_text_files_lines_carry_their_links(client, connection):
    """A text file reads by lines on MCP: the result names the lines read in
    its structured content and links the first one; a line link reads from
    its line, a range to its last line; every result's head names the line
    link's shape."""
    from gamma import storage
    from gamma.documents.model import stored_name

    c, ws, item = connection
    token = item["token"]
    data = "\\section{Method}\nWe fit a small network by gradient descent.\nThe step size is fixed.\nThe end.\n"
    stem = storage.content_digest(data.encode())
    storage.put_upload(ws, stored_name(stem, ".tex"), data.encode())
    page = make_page(c, "method.tex", properties=doc_props(stem, name="method.tex", format="text", ext=".tex"))
    page_url = f"http://localhost/?ws={ws}&page={page['id']}"
    result = call(client, token, "read_page", {"page_id": page["id"], "from_line": 2, "to_line": 2})
    text = result["content"][0]["text"]
    assert not result["isError"] and "     2\tWe fit a small network by gradient descent." in text
    assert "The step size" not in text and f"; line 2: {page_url}&line=2 (a range: &line=N-M" in text
    assert result["structuredContent"]["lines"] == [2, 2] and result["structuredContent"]["url"] == page_url
    assert f"file line http://localhost/?ws={ws}&page=<page_id>&line=<N>[-<M>]&quote=" in text
    result = call(client, token, "read_gamma_link", {"url": f"{page_url}&line=2-3"})
    text = result["content"][0]["text"]
    assert result["structuredContent"]["line"] == 2 and result["structuredContent"]["end"] == 3
    assert "     3\tThe step size is fixed." in text and "The end." not in text
    result = call(client, token, "read_gamma_link", {"url": f"{page_url}&line=3"})
    assert "     3\tThe step size is fixed." in result["content"][0]["text"]
    assert "     4\tThe end." in result["content"][0]["text"] and "gradient" not in result["content"][0]["text"]


def test_cite_and_view_ink(client, connection):
    """The two reading tools the derived allowlist adds: a page's citation
    record, and a handwriting picture through the same image path as a PDF page."""
    from gamma.ink import encode_points

    c, ws, item = connection
    paper = _pdf_page(c, "Cited paper")
    assert c.put(f"/api/blocks/{paper['id']}", json={"properties": {
        "meta": {"title": "Cited paper", "authors": ["A. Author"], "year": "2021"}}}).status_code == 200
    result = call(client, item["token"], "cite", {"page_ids": [paper["id"]]})
    text = result["content"][0]["text"]
    assert not result["isError"], result
    assert f'## "Cited paper" (page_id {paper["id"]}; http://localhost/?ws={ws}&page={paper["id"]})' in text
    assert "```bibtex" in text and "A. Author" in text
    # Handwriting on PDF page 1, stored the way the pen uploads it.
    ink = {"format": "gamma-ink", "version": 2,
           "space": {"kind": "pdf-page", "width": 612, "height": 792, "page": 1},
           "strokes": [{"id": "s1", "color": "#ff0000", "size": 6, "ch": "xy",
                        "pts": encode_points([{"x": 40, "y": 60}, {"x": 260, "y": 340}], "xy")}]}
    drawn = c.post("/api/upload-ink", json=ink)
    assert drawn.status_code == 200, drawn.text
    group = c.post("/api/blocks", json={"parent_id": paper["id"], "content": "circled the result", "properties": {
        "ink_url": drawn.json()["url"], "pdf_position": drawn.json()["pdf_position"], "ink_strokes": 1}}).json()
    result = call(client, item["token"], "view_ink", {"block_id": group["id"]})
    assert not result["isError"], result
    assert f'Handwriting block [{group["id"]}] on PDF page 1 of "Cited paper"' in result["content"][0]["text"]
    (image,) = [part for part in result["content"] if part["type"] == "image"]
    assert len(image["data"]) > 100
    assert result["structuredContent"]["block_id"] == group["id"] and result["structuredContent"]["pdf_page"] == 1


def test_export_page_formats(client, connection):
    import base64
    import io
    from pypdf import PdfReader

    c, ws, item = connection
    paper = _pdf_page(c, "Exported paper")
    token = item["token"]
    # Markdown is the text itself; upload links point at this server and workspace.
    result = call(client, token, "export_page", {"page_id": paper["id"], "format": "markdown"})
    text = result["content"][0]["text"]
    assert not result["isError"] and len(result["content"]) == 1
    assert "# Exported paper" in text and "> McpQuotedPassage" in text and "McpHighlightNote" in text
    assert f"(http://localhost/api/uploads/abc123.png?ws={ws})" in text
    no_notes = call(client, token, "export_page", {"page_id": paper["id"], "format": "markdown", "notes": False})
    assert "McpQuotedPassage" in no_notes["content"][0]["text"]
    assert "McpHighlightNote" not in no_notes["content"][0]["text"]
    # The annotated PDF is an embedded file, named like the Export dialog's download.
    result = call(client, token, "export_page", {"page_id": paper["id"], "format": "pdf"})
    assert not result["isError"], result
    text_part, file_part = result["content"]
    assert "-notes.pdf" in text_part["text"]
    resource = file_part["resource"]
    assert file_part["type"] == "resource" and resource["mimeType"] == "application/pdf"
    assert resource["uri"].startswith(f"http://localhost/api/pages/{paper['id']}/export-pdf?ws={ws}")
    annots = PdfReader(io.BytesIO(base64.b64decode(resource["blob"]))).pages[0]["/Annots"]
    assert any(a.get_object()["/Subtype"] == "/Highlight" for a in annots)
    # The notes typeset as a PDF work for any page, with or without a paper.
    note_page = make_page(c, "Notes only page")
    c.post("/api/blocks", json={"parent_id": note_page["id"], "content": "a typeset note"})
    result = call(client, token, "export_page", {"page_id": note_page["id"], "format": "notes_pdf"})
    assert not result["isError"], result
    assert base64.b64decode(result["content"][1]["resource"]["blob"]).startswith(b"%PDF")
    # Refusals are tool errors the model can act on.
    result = call(client, token, "export_page", {"page_id": note_page["id"], "format": "pdf"})
    assert result["isError"] and "page has no PDF" in result["content"][0]["text"]
    result = call(client, token, "export_page", {"page_id": f"{paper['id']}-hl", "format": "markdown"})  # a block
    assert result["isError"] and "No such page" in result["content"][0]["text"]
    assert call(client, token, "export_page", {"page_id": paper["id"], "format": "docx"})["isError"]


@pytest.mark.parametrize("name,args", [
    ("rename_page", {"page_id": "x", "title": "changed"}),
    ("fetch_paper", {"source": "https://example.com"}),
    ("search_pdfs", {"query": "x"}),  # alias must not expand the public surface
    ("read_page", {}),
    ("read_block", {"block_id": 123}),
    ("list_pages", {"workspace_id": "other"}),
])
def test_reject_disallowed_or_malformed_calls(client, connection, name, args):
    result = rpc(client, connection[2]["token"], "tools/call", {"name": name, "arguments": args}).json()["result"]
    assert result["isError"], result


def test_no_cross_workspace_reads(client, connection):
    other_ws = make_user("mcp-other", "pw")
    other = login("mcp-other", "pw")
    page = make_page(other, "Private other library")
    for name, args in [("read_page", {"page_id": page["id"]}), ("read_block", {"block_id": page["id"]})]:
        result = rpc(client, connection[2]["token"], "tools/call", {"name": name, "arguments": args}).json()["result"]
        assert result["isError"]
        assert "Private other library" not in str(result)
    # Headers/query cannot retarget a token either.
    r = client.post(f"/mcp?ws={other_ws}", headers={"Host": "localhost", "X-Gamma-Workspace": other_ws,
        "Authorization": "Bearer " + connection[2]["token"], "Accept": "application/json, text/event-stream"},
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "list_pages", "arguments": {}}})
    assert "Private other library" not in r.text
    other.close()


def test_read_links_use_canonical_origin(client, connection, monkeypatch):
    c, ws, item = connection
    page = make_page(c, "Canonical origin paper")
    monkeypatch.setenv("GAMMA_PUBLIC_URL", "https://localhost")
    # The incoming request is HTTP, as it can be behind a TLS proxy.
    for name, args in (("read_page", {"page_id": page["id"]}), ("list_pages", {})):
        result = rpc(client, item["token"], "tools/call", {"name": name, "arguments": args}).json()["result"]
        assert not result["isError"]
        assert f"https://localhost/?ws={ws}&page=" in result["content"][0]["text"]
        assert "http://localhost/" not in result["content"][0]["text"]


def test_tokens_are_hashed_private_and_revocable(client, connection):
    c, ws, item = connection
    assert resolve_token(item["token"]) == (account_of("mcp-reader"), ws)
    listed = c.get("/api/integrations/tokens")
    assert listed.headers["cache-control"] == "no-store"
    assert item["token"] not in listed.text and "token_hash" not in listed.text
    with connect_users_db() as db:
        stored = db.execute("SELECT token_hash FROM integration_tokens WHERE id = ?", (item["id"],)).fetchone()[0]
    assert item["token"] != stored and len(stored) == 64
    c.delete(f"/api/integrations/tokens/{item['id']}")
    assert rpc(client, item["token"], "tools/list").status_code == 401


def test_connection_listing_is_the_accounts(client, connection):
    from gamma import workspaces
    from gamma.integrations import create_token

    c, ws, item = connection
    second = workspaces.create("Second library", account_of("mcp-reader"))
    other = create_token(account_of("mcp-reader"), second["id"], "Codex second", 90)
    foreign_ws = make_user("another-reader", "pw")
    foreign = create_token(account_of("another-reader"), foreign_ws, "Private connection", 90)
    try:
        result = c.get("/api/integrations/tokens")
        data = result.json()
        assert data["workspace_id"] == ws
        # every connection of the account, whichever workspace is open, each naming what it reads
        listed = {t["id"]: t for t in data["tokens"]}
        assert set(listed) == {item["id"], other["id"]}
        assert listed[item["id"]]["workspaces"] == [ws] and not listed[item["id"]]["all_workspaces"]
        assert listed[other["id"]]["workspaces"] == [second["id"]]
        assert {w["id"] for w in data["workspaces"]} >= {ws, second["id"]}
        assert all(private not in result.text for private in (item["token"], other["token"], foreign["token"], foreign["id"]))
        assert {t["id"] for t in c.get(f"/api/integrations/tokens?ws={second['id']}").json()["tokens"]} == set(listed)
    finally:
        c.delete(f"/api/integrations/tokens/{other['id']}")
        workspaces.delete(second["id"])


def test_expiration_and_membership_loss(client, connection):
    _, ws, item = connection
    with connect_users_db() as db:
        db.execute("UPDATE integration_tokens SET expires_at = ? WHERE id = ?", (int(time.time()) - 1, item["id"]))
    assert rpc(client, item["token"], "tools/list").status_code == 401
    with connect_users_db() as db:
        db.execute("UPDATE integration_tokens SET expires_at = ? WHERE id = ?", (int(time.time()) + 100, item["id"]))
        db.execute("DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
                   (ws, account_of("mcp-reader")))
    try:
        assert rpc(client, item["token"], "tools/list").status_code == 401
    finally:
        with connect_users_db() as db:
            db.execute("INSERT INTO workspace_members VALUES (?, ?, 'owner', '', '')",
                       (ws, account_of("mcp-reader")))


def test_no_cookie_fallback_and_transport_guards(client, connection):
    c, _, item = connection
    assert c.post("/mcp", json={}).status_code == 401
    assert rpc(client, "bad", "tools/list").status_code == 401
    assert rpc(client, item["token"], "tools/list", host="attacker.example").status_code == 421
    assert client.post("/mcp", headers={"Origin": "https://attacker.example", "Authorization": "Bearer " + item["token"]}).status_code == 403
    r = client.post("/mcp", headers={"Host": "localhost", "Authorization": "Bearer " + item["token"],
        "Content-Type": "application/json", "Accept": "application/json, text/event-stream"}, content=" " * (1024 * 1024 + 1))
    assert r.status_code == 413


def test_token_management_requires_owner_session(anon, connection):
    c, ws, item = connection
    assert anon.get("/api/integrations/tokens").status_code == 401
    assert anon.post("/api/integrations/tokens", json={}).status_code == 401
    # a token is an identity on the HTTP API (auth.py) but never a session that manages tokens
    assert anon.get("/api/integrations/tokens", headers={"Authorization": "Bearer " + item["token"]}).status_code == 403
    anon.post("/api/login-guest")
    assert anon.post("/api/integrations/tokens", json={}).status_code == 403
    assert c.post("/api/integrations/tokens", json={}, headers={"Origin": "https://attacker.example"}).status_code == 403
    assert c.post("/api/integrations/tokens", json={"expires_in_days": 0}).status_code == 422
    make_user("mcp-token-other", "pw")
    other = login("mcp-token-other", "pw")
    assert other.get(f"/api/integrations/tokens?ws={ws}").status_code == 403
    other.delete(f"/api/integrations/tokens/{item['id']}")
    assert resolve_token(item["token"]) is not None
    other.close()


def test_shared_dispatch_enforces_permissions(connection):
    _, ws, _ = connection
    result, action = run_agent_tool(ws, {"type": "folder"}, "list_pages", {}, allowed_tools=set())
    assert action["error"] and "not enabled" in result
    assert all(s["name"] not in {"rename_page", "move_page", "edit_block", "create_block", "move_block"}
               for s in agent_tools("folder", can_write=False))


def _page_with_note(c, ws, title, note):
    page = c.post(f"/api/blocks?ws={ws}", json={"parent_id": "root", "content": title})
    assert page.status_code == 200, page.text
    assert c.post(f"/api/blocks?ws={ws}", json={"parent_id": page.json()["id"], "content": note}).status_code == 200
    return page.json()


def test_one_connection_reads_several_workspaces(client, connection):
    from gamma import workspaces

    c, ws, _ = connection
    lab = workspaces.create("Lab notebook", account_of("mcp-reader"))["id"]
    hidden = workspaces.create("Hidden drafts", account_of("mcp-reader"))["id"]
    try:
        home_page = _page_with_note(c, ws, "Home spectra paper", "McpSpectraEvidence at home")
        lab_page = _page_with_note(c, lab, "Lab spectra paper", "McpSpectraEvidence in the lab")
        hidden_page = _page_with_note(c, hidden, "Hidden spectra paper", "McpSpectraEvidence kept hidden")
        made = c.post("/api/integrations/tokens", json={"name": "Two", "workspaces": [ws, lab]})
        assert made.status_code == 201, made.text
        assert made.json()["workspaces"] == [ws, lab]
        token = made.json()["token"]
        listed = call(client, token, "list_workspaces", {})
        assert [w["id"] for w in listed["structuredContent"]["workspaces"]] == [ws, lab]
        assert "Lab notebook" in listed["content"][0]["text"] and hidden not in listed["content"][0]["text"]
        # an id finds its own workspace
        read = call(client, token, "read_page", {"page_id": lab_page["id"]})
        assert not read["isError"], read
        assert "McpSpectraEvidence in the lab" in read["content"][0]["text"]
        assert f"?ws={lab}&page={lab_page['id']}" in read["content"][0]["text"]
        assert read["structuredContent"]["workspace_id"] == lab
        # a search covers every connected workspace, one section each, and no other
        found = call(client, token, "search_library", {"query": "McpSpectraEvidence"})["content"][0]["text"]
        assert home_page["id"] in found and lab_page["id"] in found and hidden_page["id"] not in found
        assert "Workspace Lab notebook" in found
        # a listing reads the default workspace, or the one named, by id or name
        assert lab_page["id"] not in call(client, token, "list_pages", {})["content"][0]["text"]
        for name in (lab, "lab NOTEBOOK"):
            text = call(client, token, "list_pages", {"workspace": name})["content"][0]["text"]
            assert lab_page["id"] in text and home_page["id"] not in text
        assert call(client, token, "list_pages", {"workspace": hidden})["isError"]
        refused = call(client, token, "read_page", {"page_id": hidden_page["id"]})
        assert refused["isError"] and "McpSpectraEvidence" not in str(refused)
        # a link reads in its own workspace, among the connection's only
        link = call(client, token, "read_gamma_link", {"url": f"http://localhost/?ws={lab}&page={lab_page['id']}"})
        assert not link["isError"] and link["structuredContent"]["workspace_id"] == lab
        # a folder link without ws= finds the workspace holding its folder
        lab_folder = make_folder(c, "Lab folder", {"ws": lab})
        link = call(client, token, "read_gamma_link", {"url": f"http://localhost/?folder={lab_folder}"})
        assert not link["isError"] and link["structuredContent"]["workspace_id"] == lab, link
        refused = call(client, token, "read_gamma_link",
                       {"url": f"http://localhost/?ws={hidden}&page={hidden_page['id']}"})
        assert refused["isError"] and "McpSpectraEvidence" not in str(refused)
        # the HTTP API keeps the token to its own workspace
        bearer = {"Authorization": f"Bearer {token}"}
        assert client.get(f"/api/blocks/{lab_page['id']}?ws={lab}", headers=bearer).status_code == 403
    finally:
        workspaces.delete(lab)
        workspaces.delete(hidden)


def test_access_changes_and_follows_the_workspaces(client, connection):
    from gamma import workspaces

    c, ws, item = connection
    lab = workspaces.create("Changing lab", account_of("mcp-reader"))["id"]
    later = None
    try:
        lab_page = _page_with_note(c, lab, "Changing lab paper", "McpChangingEvidence")
        assert call(client, item["token"], "read_page", {"page_id": lab_page["id"]})["isError"]
        changed = c.patch(f"/api/integrations/tokens/{item['id']}", json={"workspaces": [ws, lab]})
        assert changed.status_code == 200, changed.text
        assert not call(client, item["token"], "read_page", {"page_id": lab_page["id"]})["isError"]
        # every workspace, including one made afterwards
        assert c.patch(f"/api/integrations/tokens/{item['id']}", json={"all_workspaces": True}).json()["all_workspaces"]
        later = workspaces.create("Later lab", account_of("mcp-reader"))["id"]
        names = [w["id"] for w in call(client, item["token"], "list_workspaces", {})["structuredContent"]["workspaces"]]
        assert names[0] == ws and {lab, later} <= set(names)
        # only workspaces the account can open (none named: the current one), never a write token's second
        foreign_ws = make_user("mcp-foreign", "pw")
        assert c.patch(f"/api/integrations/tokens/{item['id']}", json={"workspaces": [foreign_ws]}).status_code == 403
        assert c.patch(f"/api/integrations/tokens/{item['id']}", json={"workspaces": []}).json()["workspaces"] == [ws]
        write = c.post("/api/integrations/tokens", json={"name": "Mirror", "scope": "write"}).json()
        assert write["workspaces"] == [ws]
        assert c.patch(f"/api/integrations/tokens/{write['id']}", json={"workspaces": [ws, lab]}).status_code == 400
        c.delete(f"/api/integrations/tokens/{write['id']}")
        # a deleted workspace leaves the grant; the connection keeps the rest
        assert c.patch(f"/api/integrations/tokens/{item['id']}", json={"workspaces": [lab, ws]}).status_code == 200
        workspaces.delete(lab)
        lab = None
        row = next(t for t in c.get("/api/integrations/tokens").json()["tokens"] if t["id"] == item["id"])
        assert row["workspaces"] == [ws] and row["workspace_id"] == ws
        assert rpc(client, item["token"], "tools/list").status_code == 200
    finally:
        for gone in (lab, later):
            if gone:
                workspaces.delete(gone)


def _device(anon):
    """A setup command's sign-in, as it starts it: ``(device_code, user_code)``."""
    started = anon.post("/api/integrations/device", json={"name": "DeepSeek Harness"})
    assert started.status_code == 201, started.text
    body = started.json()
    assert body["expires_in"] == 600 and body["interval"] == 2
    assert re.fullmatch(r"[A-Z]{4}-[A-Z]{4}", body["user_code"])
    return body["device_code"], body["user_code"]


def _allow(c, user_code, approve=True, **access):
    details = c.get("/api/integrations/device/request", params={"user_code": user_code})
    assert details.status_code == 200, details.text
    assert details.json()["client_name"] == "DeepSeek Harness"
    assert details.json()["user_code"] == user_code.upper()[:4] + "-" + user_code.upper().replace("-", "")[4:]
    return c.post("/api/integrations/device/consent", json={"user_code": user_code, "csrf": details.json()["csrf"],
                                                            "approve": approve, **access})


def test_setup_command_signs_in_through_the_browser(client, anon, connection):
    from gamma import workspaces

    c, ws, _ = connection
    lab = workspaces.create("Setup lab", account_of("mcp-reader"))["id"]
    poll = lambda code: anon.post("/api/integrations/device/token", json={"device_code": code})  # noqa: E731
    try:
        device_code, user_code = _device(anon)
        # waiting: nothing granted, and the page needs a session
        assert poll(device_code).status_code == 202
        assert anon.get("/api/integrations/device/request", params={"user_code": user_code}).status_code == 401
        assert all(t["name"] != "DeepSeek Harness" for t in c.get("/api/integrations/tokens").json()["tokens"])
        # a consent bound to another sign-in's csrf is refused
        other_device, other_code = _device(anon)
        csrf = c.get("/api/integrations/device/request", params={"user_code": other_code}).json()["csrf"]
        refused = c.post("/api/integrations/device/consent", json={"user_code": user_code, "csrf": csrf, "approve": True})
        assert refused.status_code == 403
        # the code is read in any case, with or without its dash
        allowed = _allow(c, user_code.lower().replace("-", ""), workspaces=[ws, lab])
        assert allowed.status_code == 200, allowed.text
        claimed = poll(device_code)
        assert claimed.status_code == 200, claimed.text
        assert claimed.headers["cache-control"] == "no-store"
        token = claimed.json()["token"]
        names = [w["id"] for w in call(client, token, "list_workspaces", {})["structuredContent"]["workspaces"]]
        assert names == [ws, lab]
        row = next(t for t in c.get("/api/integrations/tokens").json()["tokens"] if t["name"] == "DeepSeek Harness")
        assert row["scope"] == "read" and row["workspaces"] == [ws, lab]
        # once: the token, the consent and an unknown code are all spent
        assert poll(device_code).status_code == 400
        assert c.get("/api/integrations/device/request", params={"user_code": user_code}).status_code == 400
        assert poll("x" * 43).status_code == 400
        c.delete(f"/api/integrations/tokens/{row['id']}")
        # cancelled: the command hears so, and nothing is connected
        assert _allow(c, other_code, approve=False).status_code == 200
        assert poll(other_device).status_code == 403
        assert poll(other_device).status_code == 400
        assert all(t["name"] != "DeepSeek Harness" for t in c.get("/api/integrations/tokens").json()["tokens"])
        # signing out before the command collects ends the sign-in
        make_user("mcp-setup-out", "pw")
        leaving = login("mcp-setup-out", "pw")
        late_device, late_code = _device(anon)
        assert _allow(leaving, late_code).status_code == 200
        leaving.post("/api/logout")
        assert poll(late_device).status_code == 400
        leaving.close()
    finally:
        workspaces.delete(lab)


# --- editing notes --------------------------------------------------------------------

EDITING = {"edit_block", "create_block", "move_block", "clip_region", "draw", "add_text_box", "place_picture",
           "add_sheet"}


def _text(ws, block_id):
    with connect_pages_db(ws) as conn:
        row = conn.execute("SELECT content FROM unified_blocks WHERE id = ?", (block_id,)).fetchone()
    return row[0] if row else None


def _child(ws, parent_id, content):
    with connect_pages_db(ws) as conn:
        return conn.execute("SELECT id FROM unified_blocks WHERE parent_id = ? AND content = ?",
                            (parent_id, content)).fetchone()[0]


def test_a_connection_edits_notes_only_where_it_may(client, connection):
    from gamma import workspaces

    c, ws, item = connection
    lab = workspaces.create("Edit lab", account_of("mcp-reader"))["id"]
    make_user("mcp-edit-owner", "pw")
    owned = workspaces.create("Viewed lab", account_of("mcp-edit-owner"), kind="shared")["id"]
    workspaces.set_member(owned, account_of("mcp-reader"), "viewer", account_of("mcp-edit-owner"))
    patch = lambda **body: c.patch(f"/api/integrations/tokens/{item['id']}", json=body)  # noqa: E731
    try:
        home = _page_with_note(c, ws, "Home notes", "McpHomeNote")
        lab_page = _page_with_note(c, lab, "Lab notes", "McpLabNote")
        tools = {t["name"]: t for t in rpc(client, item["token"], "tools/list").json()["result"]["tools"]}
        assert not EDITING & set(tools)
        refused = call(client, item["token"], "create_block", {"parent_id": lab_page["id"], "content": "x"})
        assert refused["isError"] and "may only read" in refused["content"][0]["text"]
        # edits only what it reads, only where the account edits
        assert patch(workspaces=[ws, lab], edit_workspaces=[owned]).status_code == 400
        assert patch(workspaces=[ws, lab, owned], edit_workspaces=[owned]).status_code == 403
        changed = patch(workspaces=[ws, lab, owned], edit_workspaces=[lab])
        assert changed.status_code == 200, changed.text
        assert changed.json()["edit_workspaces"] == [lab] and not changed.json()["edit_all"]
        row = next(t for t in c.get("/api/integrations/tokens").json()["tokens"] if t["id"] == item["id"])
        assert row["edit_workspaces"] == [lab]
        tools = {t["name"]: t for t in rpc(client, item["token"], "tools/list").json()["result"]["tools"]}
        assert EDITING <= set(tools) and "delete_block" not in tools
        assert tools["edit_block"]["annotations"]["destructiveHint"] is True
        assert tools["create_block"]["annotations"]["readOnlyHint"] is False
        spaces = call(client, item["token"], "list_workspaces", {})["structuredContent"]["workspaces"]
        assert [w["editable"] for w in spaces] == [False, True, False]
        # it asks before each change, and a client on the stateless transport cannot be asked
        assert row["asks"] is True
        unasked = call(client, item["token"], "create_block", {"parent_id": lab_page["id"], "content": "McpAddedNote"})
        assert unasked["isError"] and "cannot show its question" in unasked["content"][0]["text"]
        assert patch(workspaces=[ws, lab, owned], edit_workspaces=[lab], asks=False).status_code == 200
        assert next(t for t in c.get("/api/integrations/tokens").json()["tokens"] if t["id"] == item["id"])["asks"] is False
        # a note added and appended to in the workspace it edits, as the account through the chat's tools
        made = call(client, item["token"], "create_block", {"parent_id": lab_page["id"], "content": "McpAddedNote"})
        assert not made["isError"], made
        added = _child(lab, lab_page["id"], "McpAddedNote")
        with connect_pages_db(lab) as conn:
            props = json.loads(conn.execute("SELECT properties FROM unified_blocks WHERE id = ?", (added,)).fetchone()[0])
        assert props["agent"] == {"id": item["id"], "name": "Codex", "for": "mcp-reader"}, "the block says who made it"
        lab_note = _child(lab, lab_page["id"], "McpLabNote")
        appended = call(client, item["token"], "edit_block",
                        {"block_id": lab_note, "content": " McpAppended", "mode": "append"})
        assert not appended["isError"], appended
        assert _text(lab, lab_note).endswith("McpAppended")
        # it adds a page of paper and draws on it, signed as itself; nothing it makes is reverted from a reply here
        sheet = call(client, item["token"], "add_sheet", {"page_id": lab_page["id"], "pattern": "grid"})
        assert not sheet["isError"], sheet
        sheet_id = sheet["structuredContent"]["block_id"]
        drawn = call(client, item["token"], "draw", {"sheet_id": sheet_id, "shapes": [
            {"kind": "rect", "box": [0.1, 0.1, 0.5, 0.3]}]})
        assert not drawn["isError"], drawn
        said = drawn["content"][0]["text"]
        assert "drew a rectangle on the page of paper of “Lab notes”" in said
        assert "from the reply" not in said and "delete_block" not in said and "undo_change takes it back" in said
        assert drawn["structuredContent"]["change_id"] in said
        assert any(part["type"] == "image" for part in drawn["content"]), "it sees what it drew"
        with connect_pages_db(lab) as conn:
            parent, raw = conn.execute("SELECT parent_id, properties FROM unified_blocks WHERE id = ?",
                                       (drawn["structuredContent"]["block_id"],)).fetchone()
        assert parent == sheet_id and json.loads(raw)["agent"] == {"id": item["id"], "name": "Codex", "for": "mcp-reader"}
        with connect_pages_db(lab) as conn:
            assert conn.execute("SELECT client FROM page_ops WHERE page_id = ? ORDER BY seq DESC LIMIT 1",
                                (lab_page["id"],)).fetchone()[0] == "ai"
        # a whole rewrite needs a read first, which an earlier call counts for
        rewrite = {"block_id": lab_note, "content": "McpRewritten", "mode": "replace"}
        unread = call(client, item["token"], "edit_block", rewrite)
        assert unread["isError"] and "read the block first" in unread["content"][0]["text"]
        assert not call(client, item["token"], "read_block", {"block_id": lab_note})["isError"]
        assert not call(client, item["token"], "edit_block", rewrite)["isError"]
        assert _text(lab, lab_note) == "McpRewritten"
        # never in a workspace it only reads, never a deletion
        home_note = _child(ws, home["id"], "McpHomeNote")
        elsewhere = call(client, item["token"], "edit_block", {"block_id": home_note, "content": " x", "mode": "append"})
        assert elsewhere["isError"] and "may only read the workspace" in elsewhere["content"][0]["text"]
        assert _text(ws, home_note) == "McpHomeNote"
        assert call(client, item["token"], "delete_block", {"block_id": lab_note})["isError"]
        # every workspace: those the account edits, never the one it views
        assert patch(all_workspaces=True, edit_all=True).json()["edit_all"]
        spaces = call(client, item["token"], "list_workspaces", {})["structuredContent"]["workspaces"]
        assert {w["id"]: w["editable"] for w in spaces} == {ws: True, lab: True, owned: False}
        assert patch(workspaces=[ws], edit_all=True).status_code == 400
        # a deleted workspace leaves the edits too
        assert patch(workspaces=[ws, lab], edit_workspaces=[ws, lab]).status_code == 200
        workspaces.delete(lab)
        lab = None
        row = next(t for t in c.get("/api/integrations/tokens").json()["tokens"] if t["id"] == item["id"])
        assert row["edit_workspaces"] == [ws]
    finally:
        for gone in (lab, owned):
            if gone:
                workspaces.delete(gone)


PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"


def _put(client, secret, body, **headers):
    return client.put("/api/agent-uploads", content=body, headers={"X-Gamma-Upload": secret, **headers})


def test_an_editing_connection_pastes_and_stores_files_for_its_notes(client, anon, connection, monkeypatch):
    """Where a connection edits, a Markdown passage is one create_block of
    several blocks (their ids as data), and a file gets in as a drop does:
    upload_file mints a one-time command that a shell sends the file with,
    answered with the line a note shows it by, which the paste then writes.
    The ticket is the command's only authority, works once, and not after
    the connection's Edit is taken away; the token itself still writes
    nothing on /api."""
    from gamma import mcp_upload, upload_parts

    c, ws, item = connection
    token = item["token"]
    patch = lambda **body: c.patch(f"/api/integrations/tokens/{item['id']}", json=body)  # noqa: E731
    page = _page_with_note(c, ws, "Paste target", "McpExisting")
    refused = call(client, token, "upload_file", {"name": "f.png"})
    assert refused["isError"] and "may only read" in refused["content"][0]["text"]
    assert patch(workspaces=[ws], edit_workspaces=[ws], asks=False).status_code == 200
    tools = {t["name"]: t for t in rpc(client, token, "tools/list").json()["result"]["tools"]}
    assert tools["upload_file"]["annotations"]["openWorldHint"] is True
    # a passage of several blocks, one call; a body past the old 64 KiB cap
    pasted = call(client, token, "create_block", {"parent_id": page["id"], "content": "## Results\nIt works.\n\n- a\n- b"})
    assert not pasted["isError"], pasted
    assert len(pasted["structuredContent"]["block_ids"]) == 4
    long = call(client, token, "create_block", {"parent_id": page["id"], "content": "长" * 60_000})
    assert not long["isError"], long
    # a file of this computer, sent with the command it answers
    minted = call(client, token, "upload_file", {"name": "./figures/fig2.png"})
    assert not minted["isError"], minted
    ticket = minted["structuredContent"]["ticket"]
    assert "curl" in minted["content"][0]["text"] and ticket in minted["content"][0]["text"]
    sent = _put(client, ticket, PNG)
    assert sent.status_code == 200, sent.text
    picture = sent.json()
    assert picture["name"] == "fig2.png" and picture["markdown"] == f"![]({picture['url']})"
    assert _put(client, ticket, PNG).status_code == 404, "a ticket works once"
    data = call(client, token, "upload_file", {"name": "data.csv"})["structuredContent"]["ticket"]
    chip = _put(client, data, b"x,y\n1,2\n").json()
    assert chip["markdown"] == f"[data.csv]({chip['url']})"
    shown = call(client, token, "create_block", {"parent_id": page["id"], "content": f"{picture['markdown']}\n\n{chip['markdown']}"})
    assert not shown["isError"], shown
    # refused: an executable, a wrong or expired ticket, more than the room, a connection no longer editing
    assert call(client, token, "upload_file", {"name": "setup.exe"})["isError"]
    assert _put(client, "not-a-ticket", PNG).status_code == 404
    monkeypatch.setattr(mcp_upload, "TICKET_TTL_S", -1)
    expired = call(client, token, "upload_file", {"name": "late.png"})["structuredContent"]["ticket"]
    assert _put(client, expired, PNG).status_code == 404
    monkeypatch.undo()
    monkeypatch.setattr(upload_parts, "PART_BYTES_MAX", 4)
    large = call(client, token, "upload_file", {"name": "big.png"})["structuredContent"]["ticket"]
    assert _put(client, large, PNG).status_code == 413
    monkeypatch.undo()
    revoked = call(client, token, "upload_file", {"name": "after.png"})["structuredContent"]["ticket"]
    assert patch(workspaces=[ws], edit_workspaces=[]).status_code == 200
    assert _put(client, revoked, PNG).status_code == 404
    assert upload_parts.open_count(ws) == 0
    up = anon.post("/api/upload-file", headers={"Authorization": f"Bearer {token}"},
                     files={"file": ("f.png", PNG, "image/png")})
    assert up.status_code == 403, "the token itself still writes nothing"


def test_upload_file_fetches_a_public_file(client, connection, monkeypatch):
    """With a url, Gamma fetches the file through the SSRF guard and stores
    it under the type its bytes say, without the person's publisher
    cookies; a private address and a web page are refused."""
    from gamma import mcp_upload, publisher_sessions, web_fetch

    c, ws, item = connection
    token = item["token"]
    assert c.patch(f"/api/integrations/tokens/{item['id']}", json={"workspaces": [ws], "edit_workspaces": [ws]}).status_code == 200
    private = call(client, token, "upload_file", {"url": "http://127.0.0.1/figure.png"})
    assert private["isError"] and "not public" in private["content"][0]["text"]
    seen = []

    def fake(url, headers, timeout=30):
        seen.append(publisher_sessions.current_user.get())
        if "page" in url:
            return web_fetch.Response(url, "text/html; charset=utf-8", b"<html></html>", {}, False)
        return web_fetch.Response(url, "application/octet-stream", PNG, {}, False)

    monkeypatch.setattr(mcp_upload.web_fetch, "read_bounded", fake)
    stored = call(client, token, "upload_file", {"url": "https://img.example/render?id=3"})
    assert not stored["isError"], stored
    assert stored["structuredContent"]["upload"].endswith(".png")
    assert stored["structuredContent"]["markdown"] == f"![]({stored['structuredContent']['upload']})"
    page = call(client, token, "upload_file", {"url": "https://example.org/page"})
    assert page["isError"] and "web page" in page["content"][0]["text"]
    assert seen == [None, None], "no publisher cookies"


def test_storing_asks_nobody_and_a_read_only_server_changes_nothing(client, connection, monkeypatch):
    """A connection that asks first stores a figure of a PDF without a
    question (the note that embeds it asks), and a hosted server its plan
    made read-only refuses every change before anyone is asked."""
    from gamma import hosted

    c, ws, item = connection
    token = item["token"]
    assert c.patch(f"/api/integrations/tokens/{item['id']}", json={"workspaces": [ws], "edit_workspaces": [ws]}).status_code == 200
    page = _pdf_page(c, "Asks paper")
    clipped = call(client, token, "clip_region", {"page_id": page["id"], "pdf_page": 1})
    assert not clipped["isError"], clipped
    line = f"![Fig]({clipped['structuredContent']['upload']})"
    unasked = call(client, token, "create_block", {"parent_id": page["id"], "content": line})
    assert unasked["isError"] and "cannot show its question" in unasked["content"][0]["text"]
    monkeypatch.setattr(hosted, "read_only", lambda: "This server is read-only.")
    for name, args in (("create_block", {"parent_id": page["id"], "content": "x"}),
                       ("clip_region", {"page_id": page["id"], "pdf_page": 1}),
                       ("upload_file", {"name": "f.png"})):
        refused = call(client, token, name, args)
        assert refused["isError"] and refused["content"][0]["text"] == "This server is read-only.", name


def test_a_connection_undoes_its_own_changes(client, connection):
    """Every change a connection makes is journaled under a change id its
    answer names: undo_change takes it back once, only that connection's,
    and stops, saying what would be lost, when someone changed it since;
    the person sees the same changes under its row in Settings and undoes
    them there. In Editing each is kept as it is made, and no page draws it.
    create_page makes a page, and its undo moves it away."""
    c, ws, item = connection
    token = item["token"]
    other = c.post("/api/integrations/tokens", json={"name": "Other"}).json()
    try:
        for t in (item, other):
            assert c.patch(f"/api/integrations/tokens/{t['id']}",
                           json={"workspaces": [ws], "edit_workspaces": [ws], "asks": False}).status_code == 200
        page = _page_with_note(c, ws, "Undo target", "McpUndoNote")
        note = _child(ws, page["id"], "McpUndoNote")
        made = call(client, token, "create_block", {"parent_id": page["id"], "content": "## Pasted\nunder it"})
        first = made["structuredContent"]["change_id"]
        assert f'undo_change(change_id="{first}")' in made["content"][0]["text"]
        edited = call(client, token, "edit_block", {"block_id": note, "content": "McpAppended", "mode": "append"})
        second = edited["structuredContent"]["change_id"]
        listed = call(client, token, "list_changes", {})["structuredContent"]["changes"]
        assert [x["change_id"] for x in listed] == [second, first] and not any(x["undone"] for x in listed)
        assert {x["state"] for x in listed} == {"kept"}
        assert edited["structuredContent"]["change_state"] == "kept" and "suggestion" not in edited["content"][0]["text"]
        assert c.get("/api/ai/changes", params={"page_id": page["id"]}).json()["changes"] == []
        theirs = call(client, other["token"], "undo_change", {"change_id": second})
        assert theirs["isError"] and "No change of this connection" in theirs["content"][0]["text"]
        undone = call(client, token, "undo_change", {"change_id": second})
        assert not undone["isError"], undone
        assert _text(ws, note) == "McpUndoNote"
        assert "undone already" in call(client, token, "undo_change", {"change_id": second})["content"][0]["text"]
        # someone typed in the paste since: it stops, and goes only when forced
        pasted = made["structuredContent"]["block_ids"]
        assert c.put(f"/api/blocks/{pasted[1]}", json={"content": "under it, and my words"}).status_code == 200
        stopped = call(client, token, "undo_change", {"change_id": first})
        assert stopped["isError"] and "force: true" in stopped["content"][0]["text"]
        assert _text(ws, pasted[0]) == "## Pasted"
        assert not call(client, token, "undo_change", {"change_id": first, "force": True})["isError"]
        assert _text(ws, pasted[0]) is None and _text(ws, pasted[1]) is None
        # a page made, which the person undoes from the connection's changes in Settings
        new = call(client, token, "create_page", {"title": "McpMadePage"})
        assert not new["isError"], new
        made_page = new["structuredContent"]["page_id"]
        changes = c.get(f"/api/integrations/tokens/{item['id']}/changes").json()["changes"]
        assert changes[0]["summary"] == "Made the page “McpMadePage”"
        assert [x["undone"] for x in changes] == [False, True, True]
        assert changes[0]["state"] == "kept"
        assert "Made the page “McpMadePage” (kept)" in call(client, token, "list_changes", {})["content"][0]["text"]
        r = c.post(f"/api/integrations/tokens/{item['id']}/changes/{changes[0]['id']}/undo", json={"workspace_id": ws})
        assert r.status_code == 200, r.text
        with connect_pages_db(ws) as conn:
            assert conn.execute("SELECT parent_id FROM unified_blocks WHERE id = ?", (made_page,)).fetchone()[0] != "root"
        assert c.post(f"/api/integrations/tokens/{other['id']}/changes/{changes[0]['id']}/undo",
                      json={"workspace_id": ws}).status_code == 404, "another connection's change is not its"
    finally:
        c.delete(f"/api/integrations/tokens/{other['id']}")


def test_in_reviewing_a_tracked_change_is_made_unasked_as_a_suggestion(client, connection, monkeypatch):
    """With the account in Reviewing, a connection that asks first makes a
    change Gamma draws where it lands without asking (a client on the
    stateless transport, which cannot be asked, makes it too): its answer
    says it is a suggestion, the person's page draws it by the connection's
    name, list_changes says it waits, and once the person accepts it in
    Gamma it is kept. A change no page draws (a page made) still asks, and a
    paste too large for Reject to delete again is an error, unwritten."""
    from gamma.ai_tools import notes

    c, ws, item = connection
    token = item["token"]
    assert c.patch(f"/api/integrations/tokens/{item['id']}",
                   json={"workspaces": [ws], "edit_workspaces": [ws]}).status_code == 200
    page = _page_with_note(c, ws, "Suggested target", "McpSuggestedNote")
    note = _child(ws, page["id"], "McpSuggestedNote")
    edit = {"block_id": note, "content": " McpSuggested", "mode": "append"}
    unasked = call(client, token, "edit_block", edit)
    assert unasked["isError"] and "cannot show its question" in unasked["content"][0]["text"], "Editing asks"
    assert c.put("/api/prefs/ai-review", json={"value": True}).status_code == 200
    try:
        made = call(client, token, "edit_block", edit)
        assert not made["isError"], made
        said = made["content"][0]["text"]
        change = made["structuredContent"]["change_id"]
        assert made["structuredContent"]["change_state"] == "open"
        assert agent_changes.SUGGESTED in said
        assert said.endswith(f'Change {change}: undo_change(change_id="{change}") takes it back.')
        assert _text(ws, note).endswith("McpSuggested")
        [drawn] = c.get("/api/ai/changes", params={"page_id": page["id"]}).json()["changes"]
        assert (drawn["id"], drawn["source"], drawn["state"]) == (change, "mcp", "open")
        assert drawn["agent"]["name"] == "Codex" and drawn["revert"]["after"].endswith("McpSuggested")
        listed = call(client, token, "list_changes", {})
        assert "(a suggestion the user has yet to accept or reject in Gamma)" in listed["content"][0]["text"]
        assert listed["structuredContent"]["changes"][0]["state"] == "open"
        made_page = call(client, token, "create_page", {"title": "McpAskedPage"})
        assert made_page["isError"] and "cannot show its question" in made_page["content"][0]["text"]
        monkeypatch.setattr(notes, "_DELETE_REVERT_MAX", 20)
        big = call(client, token, "create_block", {"parent_id": page["id"], "content": "## McpBig\n\nits paragraph"})
        assert big["isError"] and big["content"][0]["text"].startswith("error: not pasted"), big
        with connect_pages_db(ws) as conn:
            assert not conn.execute("SELECT 1 FROM unified_blocks WHERE content = '## McpBig'").fetchone()
        # the person accepts it in Gamma (for the change's workspace); the connection hears it was kept
        kept = c.post(f"/api/ai/changes/{change}", params={"ws": ws}, json={"decision": "keep"})
        assert kept.status_code == 200 and kept.json()["state"] == "kept", kept.text
        assert c.get(f"/api/integrations/tokens/{item['id']}/changes").json()["changes"][0]["state"] == "kept"
        assert "(kept)" in call(client, token, "list_changes", {})["content"][0]["text"]
        assert c.get("/api/ai/changes", params={"page_id": page["id"]}).json()["changes"] == []
    finally:
        assert c.put("/api/prefs/ai-review", json={"value": False}).status_code == 200


def test_in_editing_a_change_asks_the_client_and_is_kept(client, connection):
    """In Editing, a connection that asks first puts Gamma's question to its
    client (elicitation, ``GammaMCP._ask``), and the change the person
    allows there is kept as it is written: no page draws it."""
    from types import SimpleNamespace

    import anyio
    from mcp.server.lowlevel.server import request_ctx

    from gamma.integrations import resolve_connection
    from gamma.mcp_server import GammaMCP

    c, ws, item = connection
    assert c.patch(f"/api/integrations/tokens/{item['id']}",
                   json={"workspaces": [ws], "edit_workspaces": [ws]}).status_code == 200
    page = _page_with_note(c, ws, "Asked target", "McpAskedNote")
    asked = []

    class Session:
        client_params = SimpleNamespace(capabilities=SimpleNamespace(elicitation=SimpleNamespace(form={}, url=None)))

        async def elicit_form(self, question, schema, related_request_id=None):
            asked.append(question)
            return SimpleNamespace(action="accept", content={})

    request = SimpleNamespace(state=SimpleNamespace(gamma_base="http://localhost"), headers={"mcp-session-id": "s1"})
    reset = request_ctx.set(SimpleNamespace(session=Session(), request_id=1))
    try:
        result = anyio.run(GammaMCP()._ask, resolve_connection(item["token"]), request, "create_block",
                           {"parent_id": page["id"], "content": "McpAskedAdd"})
    finally:
        request_ctx.reset(reset)
    assert not result.isError, result
    assert len(asked) == 1 and "wants to add a note to “Asked target”" in asked[0]
    assert result.structuredContent["change_state"] == "kept" and "suggestion" not in result.content[0].text
    assert _child(ws, page["id"], "McpAskedAdd")
    assert c.get("/api/ai/changes", params={"page_id": page["id"]}).json()["changes"] == []
    assert call(client, item["token"], "list_changes", {})["structuredContent"]["changes"][0]["state"] == "kept"


def test_deleting_notes_is_allowed_on_its_own(client, connection):
    """A connection that edits deletes nothing until the person allows that
    on its row; then delete_block is offered, and the deletion is undone
    like any change. The permission rides on editing."""
    c, ws, item = connection
    token = item["token"]
    patch = lambda **body: c.patch(f"/api/integrations/tokens/{item['id']}", json=body)  # noqa: E731
    assert patch(workspaces=[ws], edit_workspaces=[ws], asks=False).status_code == 200
    page = _page_with_note(c, ws, "Delete target", "McpDoomedNote")
    note = _child(ws, page["id"], "McpDoomedNote")
    tools = {t["name"] for t in rpc(client, token, "tools/list").json()["result"]["tools"]}
    assert "delete_block" not in tools and {"undo_change", "list_changes", "create_page"} <= tools
    refused = call(client, token, "delete_block", {"block_id": note})
    assert refused["isError"] and "May delete notes" in refused["content"][0]["text"]
    assert patch(workspaces=[ws], edit_workspaces=[ws], deletes=True).status_code == 200
    row = next(t for t in c.get("/api/integrations/tokens").json()["tokens"] if t["id"] == item["id"])
    assert row["deletes"] is True
    tools = {t["name"]: t for t in rpc(client, token, "tools/list").json()["result"]["tools"]}
    assert tools["delete_block"]["annotations"]["destructiveHint"] is True
    gone = call(client, token, "delete_block", {"block_id": note})
    assert not gone["isError"], gone
    assert _text(ws, note) is None
    assert not call(client, token, "undo_change", {"change_id": gone["structuredContent"]["change_id"]})["isError"]
    assert _text(ws, note) == "McpDoomedNote"
    assert patch(workspaces=[ws], edit_workspaces=[]).status_code == 200
    assert "delete_block" not in {t["name"] for t in rpc(client, token, "tools/list").json()["result"]["tools"]}


def test_the_question_names_a_page_made_and_a_deletion():
    from gamma.integrations import Connection
    from gamma.mcp_server import _question

    codex = Connection("u", ["ws"], "read", "t", "Codex (OAuth)", "tim", ("ws",))
    assert _question(codex, "create_page", {"title": "Reading list", "to": "Physics"}, "") == \
        "Codex wants to make the page “Reading list” in Physics."
    deleted = _question(codex, "delete_block", {"title": "Paper", "what": "note", "children": 2,
                                                "diff": [["del", "Old idea"]]}, "")
    assert deleted.splitlines()[0] == ("Codex wants to delete a note in “Paper” with the 2 notes under it. "
                                       "undo_change can bring it back.")
    assert "− Old idea" in deleted


def test_a_release_build_names_its_plugin_version():
    """A release's server says which plugin its release ships and how each
    assistant updates, which an older skill tells the user; a development
    build says nothing of it."""
    from gamma.mcp_server import plugin_hint

    said = plugin_hint("1.14.0")
    assert said.startswith(" This server is Gamma 1.14.0, and the Gamma plugin of its release is version 1.14.0.")
    assert "claude plugin update gamma@gamma-local" in said and "setup command again" in said
    assert plugin_hint("1.14.0-dev.7") == plugin_hint("") == ""


def test_the_question_shows_a_change_line_by_line():
    """Gamma's question is plain text, as a client shows it: what kind of
    change and how much, the lines removed and added, a kept line beside
    them with its links as their text, and where the page is."""
    from gamma.ai_tools.base import text_diff
    from gamma.integrations import Connection
    from gamma.mcp_server import QUESTION_LINES, _question

    codex = Connection("u", ["ws"], "read", "t", "Codex (OAuth)", "tim", ("ws",))
    before = ("Experiments have observed this suppression. [Experimental study](https://arxiv.org/abs/physics/0402113)\n\n"
              "## From interactions to entanglement\nBlockade lets one atom depend on another.\n\n"
              "## Atoms as radio-frequency sensors\nRydberg atoms can act as probes.")
    after = before.replace("## From interactions to entanglement\nBlockade lets one atom depend on another.\n\n", "")
    removal = _question(codex, "edit_block", {"title": "test", "diff": text_diff(before, after)}, "https://g/?page=p")
    assert removal.splitlines()[0] == "Codex wants to remove text from a note in “test”. It removes 2 lines."
    assert "− ## From interactions to entanglement\n− Blockade lets one atom depend on another." in removal
    assert "  Experiments have observed this suppression. Experimental study\n− " in removal  # the link as its text
    assert "\n  ## Atoms as radio-frequency sensors" in removal and "[-" not in removal and "{+" not in removal
    assert removal.endswith("\n\nOpen in Gamma: https://g/?page=p")
    rewrite = _question(codex, "edit_block", {"title": "test", "diff": text_diff("old line", "new line")}, "")
    assert rewrite.splitlines()[0] == "Codex wants to change a note in “test”. It removes 1 line and adds 1 line."
    assert "− old line\n+ new line" in rewrite
    # a drawing says what it draws and on which surface; a text box what it says and beside which passage
    drawn = _question(codex, "draw", {"title": "Paper", "pdf_page": 3, "what": "a rectangle around “the fit”"}, "")
    assert drawn == "Codex wants to draw a rectangle around “the fit” on page 3 of “Paper”."
    boxed = _question(codex, "add_text_box", {"title": "Paper", "pdf_page": 1, "place": {"kind": "passage", "page": 1,
                      "quote": "the fit"}, "diff": text_diff("", "Which error?")}, "")
    assert boxed.splitlines()[0] == "Codex wants to add a text box to page 1 of “Paper” beside “the fit”."
    assert "+ Which error?" in boxed
    sheet = _question(codex, "add_sheet", {"title": "Sketches", "what": "a grid page of paper (a4)"}, "")
    assert sheet == "Codex wants to add a grid page of paper (a4) to “Sketches”."
    added = _question(codex, "create_block", {"title": "Paper", "parent": "Methods", "diff": text_diff("", "A note")}, "")
    assert added == "Codex wants to add a note to “Paper”, under “Methods”. It adds 1 line.\n\n+ A note"
    long = _question(codex, "create_block", {"title": "P", "diff": text_diff("", "\n".join(f"line {i}" for i in range(60)))}, "")
    assert long.count("\n+ ") == QUESTION_LINES and long.endswith("… and 36 more lines")
    # a paste of several blocks: how many, where, what it shows, its pictures and files by name
    pasted = _question(codex, "create_block", {"title": "Paper", "parent": "Methods", "count": 3, "after": "We measured…",
                       "picture_count": 1, "file_count": 1, "diff": text_diff(
                           "", "## Setup\n  ![Fig. 2|300](/api/uploads/ab.png)\n  - [data.csv](/api/uploads/cd.csv)")}, "")
    assert pasted.splitlines()[0] == ("Codex wants to add 3 notes to “Paper”, under “Methods”, after “We measured…”. "
                                      "It adds 3 lines, 1 picture and 1 file.")
    assert "\n+   [picture: Fig. 2]\n+   - [file: data.csv]" in pasted
    first = _question(codex, "create_block", {"title": "Paper", "count": 2, "first": True,
                                              "diff": text_diff("", "a\nb")}, "")
    assert first.splitlines()[0] == "Codex wants to add 2 notes to “Paper”, at the top. It adds 2 lines."


def _events(response):
    """The JSON-RPC messages of an SSE answer."""
    return [json.loads(line[5:]) for line in response.text.splitlines() if line.startswith("data:") and line[5:].strip()]


def _initialize(client, token, capabilities):
    return client.post("/mcp", headers={"Host": "localhost", "Authorization": f"Bearer {token}",
                                        "Accept": "application/json, text/event-stream"},
                       json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                           "protocolVersion": "2025-11-25", "capabilities": capabilities,
                           "clientInfo": {"name": "asked", "version": "0"}}})


def test_a_client_that_can_be_asked_gets_a_session_of_its_own(client, connection):
    """A connection that edits and whose client can show a question
    (elicitation) gets a stateful session at initialize, answering over SSE,
    which only its own token may use; every other client stays on the
    stateless JSON transport. The question itself goes out and comes back in
    the browser suite's MCP group (a real server streams it)."""
    c, ws, item = connection
    other = c.post("/api/integrations/tokens", json={"name": "Other"}).json()
    try:
        # reading only: no session, whatever the client can show
        plain = _initialize(client, item["token"], {"elicitation": {"form": {}}})
        assert plain.status_code == 200 and "mcp-session-id" not in plain.headers
        assert plain.headers["content-type"].startswith("application/json")
        assert c.patch(f"/api/integrations/tokens/{item['id']}", json={"workspaces": [ws], "edit_workspaces": [ws]}).status_code == 200
        # editing, but a client that cannot be asked: no session either
        for capabilities in ({}, {"elicitation": {"url": {}}}):
            unasked = _initialize(client, item["token"], capabilities)
            assert unasked.status_code == 200 and "mcp-session-id" not in unasked.headers
        opened = _initialize(client, item["token"], {"elicitation": {}})
        assert opened.status_code == 200, opened.text
        session = opened.headers["mcp-session-id"]
        assert opened.headers["content-type"].startswith("text/event-stream")
        assert _events(opened)[0]["result"]["serverInfo"]["name"] == "Gamma"
        headers = {"Host": "localhost", "Accept": "application/json, text/event-stream", "Mcp-Session-Id": session,
                   "MCP-Protocol-Version": "2025-11-25"}
        mine = {**headers, "Authorization": f"Bearer {item['token']}"}
        ready = client.post("/mcp", headers=mine, json={"jsonrpc": "2.0", "method": "notifications/initialized"})
        assert ready.status_code == 202, ready.text
        listed = client.post("/mcp", headers=mine, json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        assert listed.status_code == 200
        assert "edit_block" in {t["name"] for t in _events(listed)[0]["result"]["tools"]}
        # another token, or a session no token opened, finds none
        theirs = {**headers, "Authorization": f"Bearer {other['token']}"}
        assert client.post("/mcp", headers=theirs, json={"jsonrpc": "2.0", "id": 3, "method": "tools/list"}).status_code == 404
        assert client.post("/mcp", headers={**mine, "Mcp-Session-Id": "f" * 32},
                           json={"jsonrpc": "2.0", "id": 4, "method": "tools/list"}).status_code == 404
        assert client.delete("/mcp", headers=mine).status_code == 200
        assert client.post("/mcp", headers=mine, json={"jsonrpc": "2.0", "id": 5, "method": "tools/list"}).status_code == 404
    finally:
        c.delete(f"/api/integrations/tokens/{other['id']}")


# --- the Comment level ----------------------------------------------------------------

WRITING = {"comment", "resolve", "highlight"}


@pytest.fixture
def commenting(connection):
    """A read token of the connection's account at the Comment level in its
    workspace, made by hand and named as an agent's would be, beside the
    connection's own."""
    c, ws, _item = connection
    made = c.post("/api/integrations/tokens", json={"name": "Claude Code", "comment_workspaces": [ws]})
    assert made.status_code == 201, made.text
    assert made.json()["scope"] == "read" and made.json()["comment_workspaces"] == [ws]
    yield made.json()
    c.delete(f"/api/integrations/tokens/{made.json()['id']}")


def _commented_file(c, name):
    """A work folder ``name`` of the client's workspace with ``main.pdf``
    and one thread on a passage of it: ``(work, thread)``."""
    from test_annotations_tools import commented, work_folder

    work = work_folder(c, "mcp-reader", name)
    return work, commented(c, work.files["main.pdf"], "lambda is never introduced.")


def test_a_commenting_connection_replies_and_resolves(client, connection, commenting, monkeypatch):
    c, ws, item = connection
    token = commenting["token"]
    work, thread = _commented_file(c, "Answered paper")
    file = work.files["main.pdf"]
    # Its list has the three writing tools beside the reading ones, from the registry, in its workspace
    tools = {t["name"]: t for t in rpc(client, token, "tools/list").json()["result"]["tools"]}
    assert set(tools) == mcp_tools() | {"list_workspaces", "read_gamma_link", "export_page"} | WRITING
    assert all(t["annotations"]["readOnlyHint"] is (name not in WRITING) for name, t in tools.items())
    assert tools["comment"]["annotations"]["idempotentHint"] is False
    assert tools["resolve"]["annotations"]["idempotentHint"] is True
    assert tools["comment"]["inputSchema"]["required"] == ["body"]
    assert set(tools["resolve"]["inputSchema"]["properties"]) == {"thread_id", "workspace"}
    spaces = call(client, token, "list_workspaces", {})
    assert spaces["structuredContent"]["workspaces"][0]["comments"] is True
    assert "this connection may comment there" in spaces["content"][0]["text"]
    # A read connection is refused them, even right after a commenting one listed them (one tool list for all).
    for listed_by in (token, item["token"]):
        rpc(client, listed_by, "tools/list")
        refused = call(client, item["token"], "comment", {"thread_id": thread["id"], "body": "sneaky"})
        assert refused["isError"] and "give it the Comment level" in refused["content"][0]["text"]
    assert not WRITING & {t["name"] for t in rpc(client, item["token"], "tools/list").json()["result"]["tools"]}

    published = []
    monkeypatch.setattr("gamma.collab.publish", lambda *args, **kw: published.append(args))
    follows = _follows(ws, file)
    replied = call(client, token, "comment", {"thread_id": thread["id"],
                                              "body": "Defined in 3.1 (sections/method.tex:112)."})
    assert not replied["isError"], replied
    url = f"http://localhost/?ws={ws}&page={file}&block={thread['block_id']}&thread={thread['id']}"
    comment_id = replied["structuredContent"]["comment_id"]
    assert replied["content"][0]["text"].endswith(
        f"ok — replied on main.pdf, page 1, “the loss is defined as”: thread {thread['id']}, comment {comment_id}. "
        f"Link: {url}")
    assert replied["structuredContent"]["thread_id"] == thread["id"] and replied["structuredContent"]["link"] == url
    # signed with the connection's name, the page's room told, the person's Inbox too
    (shown,) = [t for t in c.get(f"/api/pages/{file}/comments").json()["threads"] if t["id"] == thread["id"]]
    assert [(m["author"], m["agent"]) for m in shown["comments"]] == [("mcp-reader", ""), ("mcp-reader", "Claude Code")]
    with connect_pages_db(ws) as conn:
        assert conn.execute("SELECT agent_id FROM comments WHERE id = ?", (comment_id,)).fetchone()[0] == commenting["id"]
    assert (ws, file, {"t": "comments", "block_id": thread["block_id"], "thread_id": thread["id"]}) in published
    items = c.get("/api/inbox", params={"filter": "all"}).json()["items"]
    assert any(i["thread_id"] == thread["id"] and i["kind"] == "reply" and i["agent"]["name"] == "Claude Code" for i in items)
    # the same words again moments later write nothing twice
    again = call(client, token, "comment", {"thread_id": thread["id"],
                                            "body": "Defined in 3.1 (sections/method.tex:112)."})
    assert again["isError"] and "moments ago" in again["content"][0]["text"]
    assert len(c.get(f"/api/pages/{file}/comments").json()["threads"][0]["comments"]) == 2

    # A thread of a library page is answered as one of a file's; what is no thread, and a server that takes no writes
    library = make_page(c, "A library paper with a thread")
    on_library = thread_on(c, library["id"], library["id"], "on the library")
    assert not call(client, token, "comment", {"thread_id": on_library["id"], "body": "Answered."})["isError"]
    for thread_id in (comment_id, "nosuchthread"):
        refused = call(client, token, "comment", {"thread_id": thread_id, "body": "x"})
        assert refused["isError"] and "No comment thread has that id" in refused["content"][0]["text"], refused
    with monkeypatch.context() as m:
        m.setattr("gamma.hosted.read_only", lambda: "This server is read-only: its plan has lapsed.")
        refused = call(client, token, "resolve", {"thread_id": thread["id"]})
        assert refused["isError"] and "read-only" in refused["content"][0]["text"]
    assert not c.get(f"/api/pages/{file}/comments").json()["threads"][0]["resolved_at"]

    # Resolving: once, by the connection's name; again changes nothing; never a reopen
    resolved = call(client, token, "resolve", {"thread_id": thread["id"]})
    assert not resolved["isError"], resolved
    assert resolved["content"][0]["text"].endswith(
        f"ok — resolved thread {thread['id']} on main.pdf, page 1, “the loss is defined as”. Link: {url}")
    stored = c.get(f"/api/pages/{file}/comments").json()["threads"][0]
    assert (stored["resolved_by"], stored["resolved_agent"]["name"]) == ("mcp-reader", "Claude Code")
    again = call(client, token, "resolve", {"thread_id": thread["id"]})
    assert not again["isError"] and "was resolved already" in again["content"][0]["text"]
    assert c.get(f"/api/pages/{file}/comments").json()["threads"][0]["resolved_at"] == stored["resolved_at"]
    assert call(client, token, "resolve", {"thread_id": thread["id"], "resolved": False})["isError"]
    assert c.get(f"/api/pages/{file}/comments").json()["threads"][0]["resolved_at"] == stored["resolved_at"]
    assert _follows(ws, file) == follows  # what a token writes makes no one follow the page


def _follows(ws, page_id):
    with connect_pages_db(ws) as conn:
        return conn.execute("SELECT * FROM page_follows WHERE page_id = ? ORDER BY 1, 2", (page_id,)).fetchall()


def test_the_comment_level_is_granted_per_workspace(client, connection):
    from gamma import workspaces

    c, ws, item = connection
    lab = workspaces.create("Comment lab", account_of("mcp-reader"))["id"]
    make_user("mcp-comment-owner", "pw")
    viewed = workspaces.create("Viewed comment lab", account_of("mcp-comment-owner"), kind="shared")["id"]
    workspaces.set_member(viewed, account_of("mcp-reader"), "viewer", account_of("mcp-comment-owner"))
    patch = lambda **body: c.patch(f"/api/integrations/tokens/{item['id']}", json=body)  # noqa: E731
    try:
        lab_page = _page_with_note(c, lab, "Lab notes", "McpLabNote")
        # only what it reads; a workspace the account only views comments too
        assert patch(workspaces=[ws], comment_workspaces=[lab]).status_code == 400
        changed = patch(workspaces=[ws, lab, viewed], comment_workspaces=[lab, viewed])
        assert changed.status_code == 200, changed.text
        assert changed.json()["comment_workspaces"] == [lab, viewed] and not changed.json()["comment_all"]
        spaces = call(client, item["token"], "list_workspaces", {})["structuredContent"]["workspaces"]
        assert [(w["comments"], w["editable"]) for w in spaces] == [(False, False), (True, False), (True, False)]
        made = call(client, item["token"], "comment", {"page_id": lab_page["id"], "body": "In the lab."})
        assert not made["isError"] and made["structuredContent"]["workspace_id"] == lab
        home = _page_with_note(c, ws, "Home notes", "McpHomeNote")
        elsewhere = call(client, item["token"], "comment", {"page_id": home["id"], "body": "x", "workspace": ws})
        assert elsewhere["isError"] and "may only read the workspace" in elsewhere["content"][0]["text"]
        assert "It may comment in Comment lab, Viewed comment lab." in elsewhere["content"][0]["text"]
        # the edit level comments as well
        assert patch(workspaces=[ws, lab], edit_workspaces=[ws]).status_code == 200
        spaces = call(client, item["token"], "list_workspaces", {})["structuredContent"]["workspaces"]
        assert [(w["comments"], w["editable"]) for w in spaces] == [(True, True), (False, False)]
        # every workspace, now and later, only with every workspace read
        assert patch(workspaces=[ws], comment_all=True).status_code == 400
        assert patch(all_workspaces=True, comment_all=True).json()["comment_all"]
        spaces = call(client, item["token"], "list_workspaces", {})["structuredContent"]["workspaces"]
        assert all(w["comments"] for w in spaces)
        # a deleted workspace leaves the grant
        assert patch(workspaces=[ws, lab], comment_workspaces=[ws, lab]).status_code == 200
        workspaces.delete(lab)
        lab = None
        row = next(t for t in c.get("/api/integrations/tokens").json()["tokens"] if t["id"] == item["id"])
        assert row["comment_workspaces"] == [ws]
    finally:
        for gone in (lab, viewed):
            if gone:
                workspaces.delete(gone)


def test_annotations_ids_find_their_workspace(client, connection):
    from gamma import workspaces

    c, ws, _ = connection
    lab = workspaces.create("Feedback lab", account_of("mcp-reader"))["id"]
    in_lab = login("mcp-reader", "pw")
    in_lab.headers["X-Gamma-Workspace"] = lab
    made = None
    try:
        home, home_thread = _commented_file(c, "Home paper")
        away, lab_thread = _commented_file(in_lab, "Lab paper")
        made = c.post("/api/integrations/tokens", json={"name": "Claude Code", "workspaces": [ws, lab],
                                                        "comment_workspaces": [ws, lab]}).json()
        token = made["token"]
        # the library of every connected workspace, a section each
        text = call(client, token, "list_annotations", {})["content"][0]["text"]
        assert f"## Workspace Feedback lab (workspace={lab})" in text
        assert home_thread["id"] in text and lab_thread["id"] in text and "# Annotations on the library" in text
        # a thread's id reads and answers in its own workspace
        read = call(client, token, "read_annotation", {"id": lab_thread["id"]})
        assert not read["isError"], read
        assert read["structuredContent"]["workspace_id"] == lab and read["structuredContent"]["pdf_page"] == 1
        assert f"http://localhost/?ws={lab}&page={away.files['main.pdf']}&block=" in read["content"][0]["text"]
        (image,) = [part for part in read["content"] if part["type"] == "image"]
        assert image["mimeType"] == "image/jpeg" and len(image["data"]) > 100
        replied = call(client, token, "comment", {"thread_id": lab_thread["id"], "body": "Done."})
        assert not replied["isError"] and replied["structuredContent"]["workspace_id"] == lab
        # a work folder's directory by id finds it too; by name, the default workspace's
        assert lab_thread["id"] in call(client, token, "list_annotations", {"scope": away.w})["content"][0]["text"]
        named = call(client, token, "list_annotations", {"scope": "Lab paper"})
        assert named["isError"] or lab_thread["id"] not in named["content"][0]["text"]
        named = call(client, token, "list_annotations", {"scope": "Lab paper", "workspace": lab})
        assert lab_thread["id"] in named["content"][0]["text"]
        # a bare highlight's id finds its workspace as a thread's does, on a library page as on a file
        from test_annotations_tools import passage

        shelf = make_folder(in_lab, "Lab shelf")
        book = make_page(in_lab, "Lab book", properties={"folders": [shelf]})["id"]
        bare = passage(in_lab, book, quote="marked, not commented")
        read = call(client, token, "read_annotation", {"id": bare})
        assert not read["isError"], read
        assert read["structuredContent"]["workspace_id"] == lab and "· highlight · passage" in read["content"][0]["text"]
        for scope in (book, shelf):
            listed = call(client, token, "list_annotations", {"scope": scope})["content"][0]["text"]
            assert bare in listed and "## Lab book" in listed and lab_thread["id"] not in listed, scope
        # one id in two of them is refused, naming both, until workspace chooses
        for owner, work in ((c, home), (in_lab, away)):
            file = work.files["main.pdf"]
            thread_on(owner, file, file, "the whole file", id="twinthread01")
        refused = call(client, token, "resolve", {"thread_id": "twinthread01"})
        assert refused["isError"] and "more than one connected workspace" in refused["content"][0]["text"]
        assert "Feedback lab" in refused["content"][0]["text"]
        chosen = call(client, token, "resolve", {"thread_id": "twinthread01", "workspace": lab})
        assert not chosen["isError"] and chosen["structuredContent"]["workspace_id"] == lab
        assert "main.pdf, the whole file" in chosen["content"][0]["text"]
    finally:
        in_lab.close()
        if made:
            c.delete(f"/api/integrations/tokens/{made['id']}")
        workspaces.delete(lab)
