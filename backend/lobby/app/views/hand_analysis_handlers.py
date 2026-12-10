from __future__ import annotations

from typing import TYPE_CHECKING

import structlog
from starlette.responses import JSONResponse, Response

from app.game_transition import HandAnalysisError, InvalidHandError, fetch_hand_analysis

if TYPE_CHECKING:
    import httpx
    from starlette.requests import Request

    from app.settings import LobbyServerSettings

logger = structlog.get_logger()

_HAND_ANALYSIS_CACHE_SECONDS = 3600


async def hand_analysis(request: Request) -> Response:
    """
    GET /api/hand-analysis?q=<mpsz> — the hand's efficiency analysis, computed by the game server.

    The answer is a pure function of ``q`` but is cached for a limited time only, since an engine fix changes it.
    """
    settings: LobbyServerSettings = request.app.state.settings
    game_server: httpx.AsyncClient = request.app.state.game_server
    try:
        analysis = await fetch_hand_analysis(
            request.query_params.get("q", ""), settings=settings, game_server=game_server
        )
    except InvalidHandError as e:
        return JSONResponse({"error": e.code}, status_code=400)
    except HandAnalysisError as e:
        logger.warning("hand analysis failed", error=str(e))
        return JSONResponse({"error": "unavailable"}, status_code=502)

    return Response(
        content=analysis,
        media_type="application/json",
        headers={"Cache-Control": f"public, max-age={_HAND_ANALYSIS_CACHE_SECONDS}"},
    )
