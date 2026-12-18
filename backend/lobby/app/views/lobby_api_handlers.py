from __future__ import annotations

from http import HTTPStatus
from typing import TYPE_CHECKING

from starlette.responses import JSONResponse

from app.auth.csrf import is_csrf_valid
from app.chat_messages import CHAT_MAX_LENGTH
from app.game_transition import MAINTENANCE_MODE
from app.views.auth_handlers import ACCOUNT_RULES
from app.views.error_pages import NO_STORE_HEADERS, json_csrf_rejection
from app.views.handlers import find_live_game_page, lobby_websocket_url, open_new_room
from app.views.history_handlers import HISTORY_PAGE_SIZE, history_filter, history_page
from app.views.json_body import parse_json_body
from app.views.settings_handlers import find_account

if TYPE_CHECKING:
    from starlette.requests import Request
    from starlette.responses import Response

    from app.dal.game_repository import GameRepository
    from app.dal.models import PlayerStats, PlayerStatsCard
    from app.dal.ronin_settings_repository import RoninSettingsRepository
    from app.rooms.manager import LobbyRoomManager
    from app.rooms.models import LobbyRoom

_LEADING_GAME_TYPES = ("hanchan", "tonpusen")
_PLAYERS_TABLE_COUNTERS = {
    "game_type",
    "places",
    "rounds",
    "wins_riichi",
    "wins_open",
    "wins_dama",
    "deal_ins",
    "riichi",
    "called",
    "score_delta",
}


async def describe_session(request: Request) -> dict[str, object]:
    """
    Describe the signed-in user, if any, and the account limits the auth forms enforce; never a credential.

    The character is read from the account on every request, so a change applies at once; a guest has no account, so no
    character.
    """
    user = None
    if request.user.is_authenticated:
        account = await find_account(request)
        user = {
            "username": request.user.username,
            "is_guest": request.user.is_guest,
            "character": account.character if account is not None else None,
        }

    return {"user": user, "limits": ACCOUNT_RULES}


async def lobby_session(request: Request) -> JSONResponse:
    """
    GET /api/lobby/session - the session ``describe_session`` describes, for a page whose shell did not carry it.
    """
    return JSONResponse(await describe_session(request), headers=NO_STORE_HEADERS)


async def lobby_rooms(request: Request) -> JSONResponse:
    """
    GET /api/lobby/rooms - the locally managed rooms, the id of the one the user is seated in, if any, the socket
    that keeps both and the games being played live, and whether maintenance mode refuses new tables.
    """
    room_manager: LobbyRoomManager = request.app.state.room_manager
    ronin_settings_repo: RoninSettingsRepository = request.app.state.ronin_settings_repo
    return JSONResponse(
        {
            "rooms": room_manager.get_rooms_info(),
            "my_room": room_manager.find_user_room(request.user.user_id),
            "lobby_ws_url": lobby_websocket_url(request, "/ws/lobby"),
            "maintenance_mode": await ronin_settings_repo.is_maintenance_mode(),
        },
        headers=NO_STORE_HEADERS,
    )


def _room_view_config(request: Request, room: LobbyRoom) -> dict[str, object]:
    """
    Return what the room view opens the room's socket with: its name, socket and chat limit.
    """
    return {
        "room_name": room.name,
        "ws_url": lobby_websocket_url(request, f"/ws/rooms/{room.room_id}"),
        "chat_max_length": CHAT_MAX_LENGTH,
    }


async def lobby_create_room(request: Request) -> Response:
    """
    POST /api/lobby/rooms - create a local room and answer its id with what the room view opens it with, so the view
    needs no second request. ``"listed": false`` keeps the room off the lobby's list, for a table its creator starts
    at once. Maintenance mode answers 503 ``maintenance_mode``.
    """
    body = await parse_json_body(request)
    listed = None if body is None else body.get("listed", True)
    if not isinstance(listed, bool):
        return JSONResponse({"error": "invalid_body"}, status_code=HTTPStatus.BAD_REQUEST, headers=NO_STORE_HEADERS)

    if not is_csrf_valid(request):
        return json_csrf_rejection(request)

    ronin_settings_repo: RoninSettingsRepository = request.app.state.ronin_settings_repo
    if await ronin_settings_repo.is_maintenance_mode():
        return JSONResponse(
            {"error": MAINTENANCE_MODE}, status_code=HTTPStatus.SERVICE_UNAVAILABLE, headers=NO_STORE_HEADERS
        )

    room = open_new_room(request.app.state.room_manager, listed=listed)
    return JSONResponse(
        {"room_id": room.room_id, **_room_view_config(request, room)},
        status_code=HTTPStatus.CREATED,
        headers=NO_STORE_HEADERS,
    )


async def lobby_room(request: Request) -> JSONResponse:
    """
    GET /api/lobby/rooms/{room_id} - what the room view opens the room's socket with.

    A room that is gone answers 404 with the game page of the game the user plays, if any: a room is removed once its
    game starts, and the game page recovers a lost handoff on its own.
    """
    room_manager: LobbyRoomManager = request.app.state.room_manager
    room_id = request.path_params["room_id"]

    room = room_manager.get_room(room_id)
    if room is None:
        return JSONResponse(
            {"error": "room_not_found", "game_url": await find_live_game_page(request)},
            status_code=HTTPStatus.NOT_FOUND,
            headers=NO_STORE_HEADERS,
        )

    return JSONResponse(_room_view_config(request, room), headers=NO_STORE_HEADERS)


async def lobby_history(request: Request) -> JSONResponse:
    """
    GET /api/lobby/history - a page of the completed games the query's filter matches, newest first, as the user sees
    them; ``before`` is the previous page's ``next_before``.
    """
    game_repo: GameRepository = request.app.state.game_repo
    user_id = request.user.user_id
    page = await game_repo.get_completed_games(
        history_filter(request.query_params, user_id),
        before_game_id=request.query_params.get("before"),
        limit=HISTORY_PAGE_SIZE,
    )
    return JSONResponse(history_page(page, user_id), headers=NO_STORE_HEADERS)


def _category_order(stats: PlayerStats) -> tuple[int, str]:
    if stats.game_type in _LEADING_GAME_TYPES:
        return _LEADING_GAME_TYPES.index(stats.game_type), ""
    return len(_LEADING_GAME_TYPES), stats.game_type


async def lobby_stats(request: Request) -> JSONResponse:
    """
    GET /api/lobby/stats - the user's own card, as ``/api/lobby/stats/players/{username}`` serves it for their name.

    A guest has no account to collect stats for and gets a 403 ``guest_account``.
    """
    account = await find_account(request)
    if account is None:
        return JSONResponse({"error": "guest_account"}, status_code=HTTPStatus.FORBIDDEN, headers=NO_STORE_HEADERS)

    game_repo: GameRepository = request.app.state.game_repo
    return _player_card_response(await game_repo.get_player_stats_card(account.username))


async def lobby_player_stats(request: Request) -> JSONResponse:
    """
    GET /api/lobby/stats/players/{username} - one account's stat counters per game type.

    The categories run hanchan, then tonpusen, then the rest by name. Open to guests too. An unknown username gets
    a 404 ``player_not_found``.
    """
    game_repo: GameRepository = request.app.state.game_repo
    return _player_card_response(await game_repo.get_player_stats_card(request.path_params["username"]))


def _player_card_response(card: PlayerStatsCard | None) -> JSONResponse:
    if card is None:
        return JSONResponse({"error": "player_not_found"}, status_code=HTTPStatus.NOT_FOUND, headers=NO_STORE_HEADERS)

    categories = sorted(card.categories, key=_category_order)
    return JSONResponse(
        {
            "username": card.username,
            "is_bot": card.is_bot,
            "categories": [stats.model_dump(mode="json") for stats in categories],
        },
        headers=NO_STORE_HEADERS,
    )


async def lobby_stats_players(request: Request) -> JSONResponse:
    """
    GET /api/lobby/stats/players - the players table: every account's main counters per game type, bots marked.

    Open to guests too.
    """
    game_repo: GameRepository = request.app.state.game_repo
    rows = sorted(await game_repo.get_all_player_stats(), key=lambda row: row.username)
    players = [
        {
            "username": row.username,
            "is_bot": row.is_bot,
            **row.stats.model_dump(mode="json", include=_PLAYERS_TABLE_COUNTERS),
        }
        for row in rows
    ]
    return JSONResponse({"players": players}, headers=NO_STORE_HEADERS)
