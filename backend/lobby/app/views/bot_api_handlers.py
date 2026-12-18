from __future__ import annotations

import uuid
from http import HTTPStatus
from typing import TYPE_CHECKING

from starlette.responses import JSONResponse

from app.game_transition import MAINTENANCE_MODE
from app.rooms.models import TOTAL_SEATS
from app.views.json_body import parse_json_body

if TYPE_CHECKING:
    from starlette.requests import Request
    from starlette.responses import Response

    from app.dal.ronin_settings_repository import RoninSettingsRepository


async def bot_create_room(request: Request) -> Response:
    """
    POST /api/rooms - create a room (bot API key auth via header); maintenance mode answers 503 ``maintenance_mode``.
    """
    body = await parse_json_body(request)
    if body is None:
        return JSONResponse({"error": "Invalid JSON body"}, status_code=400)

    if "num_ai_players" in body:
        return JSONResponse(
            {"error": "num_ai_players is no longer supported; rooms always start with 4 bot seats"},
            status_code=400,
        )

    min_human_players = body.get("min_human_players", 1)
    if (
        isinstance(min_human_players, bool)
        or not isinstance(min_human_players, int)
        or not (1 <= min_human_players <= TOTAL_SEATS)
    ):
        return JSONResponse(
            {"error": "min_human_players must be an integer between 1 and 4"},
            status_code=400,
        )

    ronin_settings_repo: RoninSettingsRepository = request.app.state.ronin_settings_repo
    if await ronin_settings_repo.is_maintenance_mode():
        return JSONResponse({"error": MAINTENANCE_MODE}, status_code=HTTPStatus.SERVICE_UNAVAILABLE)

    room_manager = request.app.state.room_manager
    room_id = str(uuid.uuid4())
    room_manager.create_room(room_id, min_human_players=min_human_players)

    ws_scheme = "wss" if request.url.scheme == "https" else "ws"
    ws_url = f"{ws_scheme}://{request.url.netloc}/ws/rooms/{room_id}"
    return JSONResponse(
        {"room_id": room_id, "ws_url": ws_url},
        status_code=201,
    )
