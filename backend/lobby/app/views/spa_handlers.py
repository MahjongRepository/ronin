from __future__ import annotations

from typing import TYPE_CHECKING

from starlette.responses import RedirectResponse

from app.views.assets import render_page

if TYPE_CHECKING:
    from starlette.requests import Request
    from starlette.responses import Response


async def spa_shell(request: Request) -> Response:
    """
    GET a migrated lobby route - render the shell the lobby app mounts its chrome and the route's view into.
    """
    return render_page(request, template_name="shell.html", context={})


async def old_history_address_redirect(request: Request) -> Response:
    """
    GET /history - the games page's old address: send it on to /games, query kept.
    """
    query = request.url.query
    return RedirectResponse(f"/games?{query}" if query else "/games", status_code=301)
