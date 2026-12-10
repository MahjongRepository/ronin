from __future__ import annotations

from typing import TYPE_CHECKING

import structlog
from starlette.responses import JSONResponse, Response

from app.game_transition import InvalidTileNotationError, TileImageError, fetch_tile_image

if TYPE_CHECKING:
    import httpx
    from starlette.requests import Request

    from app.settings import LobbyServerSettings
    from app.tile_image_cache import TileImageCache

logger = structlog.get_logger()

_TILE_IMAGE_CACHE_SECONDS = 86400
_MAX_NOTATION_CHARS = 1024
_MAX_HEIGHT_CHARS = 8


async def tile_image(request: Request) -> Response:
    """
    GET /api/tiles/<notation>.svg?h=<pixels> — the tiles written in the notation, drawn by the game server as an SVG.

    The image is a pure function of the URL that changes only with a release, so it is cached for a day, and the lobby
    keeps recent ones to answer without the game server. The game server owns the notation's limits; the lobby refuses
    only input too long to forward.
    """
    notation: str = request.path_params["notation"]
    height = request.query_params.get("h")
    if len(notation) > _MAX_NOTATION_CHARS:
        return JSONResponse({"error": "too_many_tiles"}, status_code=400)

    if height is not None and len(height) > _MAX_HEIGHT_CHARS:
        return JSONResponse({"error": "invalid_height"}, status_code=400)

    cache: TileImageCache = request.app.state.tile_image_cache
    image = cache.get(notation, height)
    if image is None:
        settings: LobbyServerSettings = request.app.state.settings
        game_server: httpx.AsyncClient = request.app.state.game_server
        try:
            image = await fetch_tile_image(
                notation,
                height,
                settings=settings,
                game_server=game_server,
            )
        except InvalidTileNotationError as e:
            return JSONResponse({"error": e.code}, status_code=400)
        except TileImageError as e:
            logger.warning("tile image failed", error=str(e))
            return JSONResponse({"error": "unavailable"}, status_code=502)

        cache.put(notation, height, image)

    return Response(
        content=image,
        media_type="image/svg+xml",
        headers={"Cache-Control": f"public, max-age={_TILE_IMAGE_CACHE_SECONDS}"},
    )
