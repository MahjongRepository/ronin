from __future__ import annotations

import json
from typing import TYPE_CHECKING

from starlette.responses import RedirectResponse

from app.views.assets import render_page
from app.views.error_pages import NO_STORE_HEADERS
from app.views.lobby_api_handlers import describe_session

if TYPE_CHECKING:
    from starlette.requests import Request
    from starlette.responses import Response


async def spa_shell(request: Request) -> Response:
    """
    GET a migrated lobby route - render the shell the lobby app mounts its chrome and the route's view into.

    The shell carries the session the app draws its first frame from, so it is never cached: it names the user.
    """
    session = await describe_session(request)
    return render_page(
        request,
        template_name="shell.html",
        context={"session_seed": json.dumps(session)},
        headers=NO_STORE_HEADERS,
    )


async def old_history_address_redirect(request: Request) -> Response:
    """
    GET /history - the games page's old address: send it on to /games, query kept.
    """
    query = request.url.query
    return RedirectResponse(f"/games?{query}" if query else "/games", status_code=301)
