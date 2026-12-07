"""Reading a page, for oneself (gamma/page_reading.py, docs/dev/ai.md
"Reading a page"): the pages the account set to Reading in the request's
workspace (``GET /reading``), and one page set to Reading or back
(``PUT /pages/{id}/reading``). A signed-in member's own, never through a
share link or an integration token: an agent never lifts the lock it is
held to."""

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from .. import page_reading
from ..auth import TOKEN_REFUSAL, is_token, require_ws
from ..db import connect_pages_db

router = APIRouter(prefix="/api", tags=["reading"])


def _reader(request: Request, write: bool = False) -> tuple[str, str]:
    """The workspace and the account whose Reading a request reads or, with
    ``write``, sets: a member's signed-in session (one who edits, to set
    it); 403 through a share link and to an integration token."""
    if request.query_params.get("share"):
        raise HTTPException(403, "a page is set to Reading by a member, not through a share link")
    if is_token(request):
        raise HTTPException(403, TOKEN_REFUSAL)
    return require_ws(request, write=write), request.state.user_id


@router.get("/reading")
def get_reading(request: Request):
    """``{pages}``: the ids of the pages the account set to Reading in the
    workspace."""
    ws, user_id = _reader(request)
    return {"pages": page_reading.pages(ws, user_id)}


class ReadingSwitch(BaseModel):
    on: bool


@router.put("/pages/{page_id}/reading")
def set_reading(page_id: str, payload: ReadingSwitch, request: Request):
    """Set the page to Reading for the account (``on``) or back → ``{page_id,
    on}``; the account's open tabs hear of it (``{t: "reading"}``). 404
    for a page in Recently deleted or gone, or a block that is no page."""
    ws, user_id = _reader(request, write=True)
    with connect_pages_db(ws) as conn:
        if not conn.execute("SELECT 1 FROM unified_blocks WHERE id = ? AND parent_id = 'root'", (page_id,)).fetchone():
            raise HTTPException(404, "page not found")
    page_reading.set_reading(ws, user_id, page_id, payload.on)
    return {"page_id": page_id, "on": payload.on}
