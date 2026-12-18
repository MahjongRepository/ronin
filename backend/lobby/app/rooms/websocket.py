from __future__ import annotations

import json
from typing import TYPE_CHECKING

import structlog
from pydantic import ValidationError

from app.auth.socket_registry import REVOKED_CLOSE_CODE
from app.game_transition import MAINTENANCE_MODE, GameStartError, hand_back_live_game, start_game
from app.occupancy import ALREADY_IN_GAME, REPLACED_BY_NEW_CONNECTION
from app.rate_limit import TokenBucket
from app.rooms.manager import KICKED_FROM_ROOM
from app.rooms.messages import (
    LobbyChatMessage,
    LobbyClientMessage,
    LobbyKickPlayerMessage,
    LobbyLeaveRoomMessage,
    LobbySetReadyMessage,
    LobbyStartGameMessage,
    parse_lobby_message,
)
from app.rooms.models import RoomSettings
from app.websocket_utils import serve_lobby_socket

if TYPE_CHECKING:
    from collections.abc import Mapping

    import httpx
    from starlette.types import Message
    from starlette.websockets import WebSocket

    from app.auth.service import AuthService
    from app.auth.settings import AuthSettings
    from app.bot_pool import BotLevel, BotPool
    from app.dal.ronin_settings_repository import RoninSettingsRepository
    from app.occupancy import Occupancy
    from app.players import LobbyPlayer
    from app.rooms.manager import LobbyRoomManager
    from app.rooms.models import LobbyRoom
    from app.settings import LobbyServerSettings

logger = structlog.get_logger()

_RATE_LIMIT_RATE = 5.0
_RATE_LIMIT_BURST = 10
_RATE_LIMITED = "rate_limited"
_BINARY_FRAME = "Binary frames are not supported"
_LEAVING_CLOSE_CODES = frozenset({1000, 1001, REVOKED_CLOSE_CODE})
_ROOM_EXPIRED = "room_expired"
_ROOM_EXPIRED_CLOSE_CODE = 4002
_BOTS_UNAVAILABLE = "bots_unavailable"
_SEATS_CHANGED = "seats_changed"


class _RoomContext:
    """
    Bundles per-connection state extracted from app.state.
    """

    __slots__ = (
        "auth_service",
        "auth_settings",
        "bot_pool",
        "game_server",
        "occupancy",
        "ronin_settings_repo",
        "room_id",
        "room_manager",
        "settings",
    )

    def __init__(self, websocket: WebSocket) -> None:
        self.room_id: str = websocket.path_params["room_id"]
        self.settings: LobbyServerSettings = websocket.app.state.settings
        self.auth_settings: AuthSettings = websocket.app.state.auth_settings
        self.auth_service: AuthService = websocket.app.state.auth_service
        self.game_server: httpx.AsyncClient = websocket.app.state.game_server
        self.room_manager: LobbyRoomManager = websocket.app.state.room_manager
        self.occupancy: Occupancy = websocket.app.state.occupancy
        self.bot_pool: BotPool = websocket.app.state.bot_pool
        self.ronin_settings_repo: RoninSettingsRepository = websocket.app.state.ronin_settings_repo


async def room_websocket(websocket: WebSocket) -> None:
    """
    Handle a WebSocket connection for a lobby room.
    """
    ctx = _RoomContext(websocket)
    await serve_lobby_socket(websocket, lambda player: _serve_player(player, ctx))


async def _serve_player(player: LobbyPlayer, ctx: _RoomContext) -> None:
    """
    Seat the player and serve their messages until the socket ends; then hold or release the seat, whatever happened.

    A socket the client closed with 1000 or 1001 (the page's own close, or the browser leaving the page) is a leave,
    like the leave message, and so is a socket cut off because its credential was revoked. Any other end (a lost
    transport, a ping timeout, a socket the writer dropped, the page replacing its socket to reconnect) holds the seat
    for the player's reconnect.
    """
    connection_lost = False
    try:
        if await _join(player, ctx):
            await _message_loop(player, ctx)
    except ConnectionError:
        connection_lost = player.connection.disconnect_code not in _LEAVING_CLOSE_CODES
    except Exception:
        logger.exception("unexpected error in room websocket", room_id=ctx.room_id, username=player.username)
    finally:
        _cleanup_connection(player, ctx, connection_lost=connection_lost)


async def _join(player: LobbyPlayer, ctx: _RoomContext) -> bool:
    """
    Seat the player, acknowledge it and announce it; return False when the join was rejected.

    The seat, the ack and the announcement are one synchronous step, so no broadcast can reach the player before its
    ``room_joined`` and none made after the seating misses it. It runs inside the handler's ``try/finally``, so the seat
    (and the host) is freed however the connection ends. The check that the user is not playing a game, which asks the
    game server, runs first, even for a room that is gone, so a join to a room whose game has started hands the user
    that game; ``join_room`` checks the rest of the occupancy rule, including a start that handed the user to a game
    while that lookup was in flight.
    """
    with ctx.occupancy.admitting(player.user_id):
        game_conflict = await ctx.occupancy.find_game_conflict(player.user_id)
        if game_conflict is not None:
            await _reject_join(player, ctx, reason=game_conflict)
            return False

        join_or_error = ctx.room_manager.join_room(room_id=ctx.room_id, player=player)
        if isinstance(join_or_error, str):
            await _reject_join(player, ctx, reason=join_or_error)
            return False

        ctx.occupancy.release_held_seat(player.user_id)
        room = join_or_error.room
        player.send(
            {
                "type": "room_joined",
                "room_id": room.room_id,
                "player_name": player.username,
                "is_owner": room.is_host(player.connection_id),
                **_room_state(room, ctx.bot_pool),
            },
        )
        if join_or_error.displaced is not None:
            _complete_takeover(player, ctx, room=room, displaced=join_or_error.displaced)
            return True

        logger.info("player joined room", room_id=ctx.room_id, username=player.username, player_count=room.player_count)
        _broadcast(
            room,
            {"type": "player_joined", "player_name": player.username, **_room_state(room, ctx.bot_pool)},
            exclude=player.connection_id,
        )

    return True


def _complete_takeover(player: LobbyPlayer, ctx: _RoomContext, *, room: LobbyRoom, displaced: LobbyPlayer) -> None:
    """
    Close the connection whose seat the player's new one took over, and resync the rest of the room.

    Nobody joined or left, so the room gets its state, not ``player_joined``. The old connection is no longer seated:
    its handler's buffered input and late cleanup miss.
    """
    displaced.send({"type": "error", "message": REPLACED_BY_NEW_CONNECTION})
    displaced.connection.close(code=4000, reason=REPLACED_BY_NEW_CONNECTION)
    logger.info("room seat taken over by a new connection", room_id=ctx.room_id, username=player.username)
    _broadcast(room, {"type": "player_ready_changed", **_room_state(room, ctx.bot_pool)}, exclude=player.connection_id)


async def _reject_join(player: LobbyPlayer, ctx: _RoomContext, *, reason: str) -> None:
    """
    Refuse the join with the reason and close; a user refused as already playing is handed back their game instead.
    """
    if reason == ALREADY_IN_GAME and await hand_back_live_game(
        player, settings=ctx.settings, game_server=ctx.game_server
    ):
        return

    logger.info("join rejected", room_id=ctx.room_id, username=player.username, reason=reason)
    player.send(ctx.occupancy.rejection_message(player.user_id, reason))
    player.connection.close(code=4000, reason=reason)


def _broadcast(room: LobbyRoom, message: dict, *, exclude: str | None = None) -> None:
    """
    Send a message to every player seated in the room, encoded once; ``exclude`` skips one connection.
    """
    payload = json.dumps(message)
    for member in room.members:
        if member.player.connection_id != exclude:
            member.player.connection.send_text(payload)


def _room_state(room: LobbyRoom, bot_pool: BotPool) -> dict:
    """
    Return the seat list, startability, the idle standby bots per level and a follow room's remembered settings (else
    None) every room state message carries.

    ``bots_available`` is the pool's count when the message is built; a change after it reaches the room as a
    ``bots_available`` message (``announce_bots_available``).
    """
    return {
        "can_start": room.can_start,
        "players": [p.model_dump() for p in room.get_player_info()],
        "bots_available": bot_pool.idle_counts(),
        "settings": None if room.settings is None else room.settings.model_dump(mode="json"),
    }


def _send_room_state(room: LobbyRoom, bot_pool: BotPool) -> None:
    _broadcast(room, {"type": "player_ready_changed", **_room_state(room, bot_pool)})


async def _message_loop(player: LobbyPlayer, ctx: _RoomContext) -> None:
    """
    Serve the player's messages in order until the socket ends or the player starts the game or leaves.

    Maintenance mode refuses a start before the room is touched, telling only the requester, like ``not_all_ready``.
    """
    bucket = TokenBucket(rate=_RATE_LIMIT_RATE, burst=_RATE_LIMIT_BURST)
    while True:
        message = _read_message(player, bucket=bucket, frame=await player.connection.receive())
        if isinstance(message, LobbySetReadyMessage):
            _handle_set_ready(player, ctx, message=message)
        elif isinstance(message, LobbyStartGameMessage):
            if await ctx.ronin_settings_repo.is_maintenance_mode():
                player.send({"type": "error", "message": MAINTENANCE_MODE})
            elif await _handle_start_game(player, ctx, message=message):
                return
        elif isinstance(message, LobbyChatMessage):
            _handle_chat(player, ctx, message=message)
        elif isinstance(message, LobbyKickPlayerMessage):
            _handle_kick_player(player, ctx, message=message)
        elif isinstance(message, LobbyLeaveRoomMessage):
            player.connection.close()
            return


def _read_message(player: LobbyPlayer, *, bucket: TokenBucket, frame: Message) -> LobbyClientMessage | None:
    """
    Return the frame's room message, or None after answering the error that rejected it.

    Every frame counts against the player's rate limit before it is read, so invalid frames, which each get an error
    reply, count too; a frame over the limit is answered ``rate_limited`` and dropped, and the connection stays. A
    binary frame is answered with an error, since the room speaks JSON text.
    """
    if not bucket.consume():
        player.send({"type": "error", "message": _RATE_LIMITED})
        return None

    text = frame.get("text")
    if text is None:
        player.send({"type": "error", "message": _BINARY_FRAME})
        return None

    try:
        return parse_lobby_message(text)
    except json.JSONDecodeError:
        player.send({"type": "error", "message": "Invalid JSON"})
    except ValidationError:
        player.send({"type": "error", "message": "Invalid message"})
    except ValueError:
        player.send({"type": "error", "message": "Message too large"})

    return None


def _handle_set_ready(player: LobbyPlayer, ctx: _RoomContext, *, message: LobbySetReadyMessage) -> None:
    """
    Handle a set_ready message — broadcast state change, never auto-start.
    """
    room_or_error = ctx.room_manager.set_ready(ctx.room_id, player.connection_id, ready=message.ready)
    if isinstance(room_or_error, str):
        player.send({"type": "error", "message": room_or_error})
        return

    room = room_or_error

    logger.info(
        "player ready changed",
        room_id=ctx.room_id,
        username=player.username,
        ready=message.ready,
        can_start=room.can_start,
    )
    _send_room_state(room, ctx.bot_pool)


async def _handle_start_game(player: LobbyPlayer, ctx: _RoomContext, *, message: LobbyStartGameMessage) -> bool:
    """
    Start the game when the owner asks; return True when it was created.

    The manager marks the room transitioning in one synchronous step, so a join or a ready toggle arriving while the
    game is created gets ``room_transitioning``. A failed start reopens the room; after a successful one the room is
    removed: transitioning is never cleared, the state never rebroadcast and creation never retried.

    The owner's picks must name every open seat: bots per level plus tsumogiri bots. Picks that no longer match the
    open seats (a player left meanwhile) fail the start as ``seats_changed`` before any bot is claimed. The
    bots per level are claimed from the standby pool in the same step, all or none, and a level the pool cannot meet
    fails the start as ``bots_unavailable``; the tsumogiri picks become the game's AI seats. The claimed bots are
    closed and released from flight however the start ends: on success ``start_game`` already closed them after
    ``game_starting``, and after a failure the close ends their standby sockets, so they never return to idle and room
    messages reach only the members. A created game of a start not marked ``quick`` is remembered for its follow room.
    """
    room = ctx.room_manager.get_room(ctx.room_id)
    if room is None:
        player.send({"type": "error", "message": "not_in_room"})
        return False

    error = ctx.room_manager.start_game(ctx.room_id, player.connection_id)
    if error is not None:
        player.send({"type": "error", "message": error})
        return False

    asked = sum(message.bots.values())
    if asked + message.tsumogiri != room.num_ai_players:
        _recover_failed_start(room, ctx, reason=_SEATS_CHANGED)
        return False

    claimed = ctx.bot_pool.claim(message.bots)
    if len(claimed) < asked:
        _recover_failed_start(room, ctx, reason=_BOTS_UNAVAILABLE)
        return False

    try:
        game_id = await start_game(
            [*(member.player for member in room.members), *claimed],
            num_ai_players=message.tsumogiri,
            settings=ctx.settings,
            ticket_secret=ctx.auth_settings.game_ticket_secret,
            occupancy=ctx.occupancy,
            game_server=ctx.game_server,
            auth_service=ctx.auth_service,
        )
    except GameStartError as e:
        _recover_failed_start(room, ctx, reason=e.reason)
        return False
    finally:
        _release_claimed_bots(claimed, ctx)

    if not message.quick:
        ctx.room_manager.remember_game(
            game_id=game_id, room=room, settings=RoomSettings(bots=message.bots, tsumogiri=message.tsumogiri)
        )

    ctx.room_manager.remove_room(room.room_id)
    logger.info(
        "room handed to its game",
        room_id=room.room_id,
        game_id=game_id,
        bots=[bot.username for bot in claimed],
    )
    return True


def _release_claimed_bots(claimed: list[LobbyPlayer], ctx: _RoomContext) -> None:
    """
    Close the claimed bots' standby sockets and clear them from flight once the start settled.
    """
    for bot in claimed:
        bot.connection.close()

    ctx.bot_pool.clear_in_flight(bot.user_id for bot in claimed)


def _recover_failed_start(room: LobbyRoom, ctx: _RoomContext, *, reason: str) -> None:
    """
    Reopen the room after a start that failed before the game was created, and resync every client.

    ``clear_transitioning`` resets the ready flags and releases the seats of players who left meanwhile. The host runs
    the transition in its own handler and so cannot leave during it, so the room always survives here.
    """
    ctx.room_manager.clear_transitioning(room.room_id)
    _send_room_state(room, ctx.bot_pool)
    _broadcast(room, {"type": "error", "message": reason})


def _handle_kick_player(player: LobbyPlayer, ctx: _RoomContext, *, message: LobbyKickPlayerMessage) -> None:
    """
    Remove the player the owner named, close their socket and tell the rest of the room.

    The kicked connection is told ``kicked_from_room`` before its close, so its page ends instead of reconnecting; it is
    no longer seated, so its handler's cleanup misses. A held seat's dead connection ignores the send and the close.
    """
    kick_or_error = ctx.room_manager.kick_player(ctx.room_id, player.connection_id, username=message.player_name)
    if isinstance(kick_or_error, str):
        player.send({"type": "error", "message": kick_or_error})
        return

    room, kicked = kick_or_error.room, kick_or_error.kicked
    kicked.send({"type": "error", "message": KICKED_FROM_ROOM})
    kicked.connection.close(code=4000, reason=KICKED_FROM_ROOM)
    logger.info("player kicked from room", room_id=ctx.room_id, username=kicked.username, owner=player.username)
    _broadcast(room, {"type": "player_kicked", "player_name": kicked.username, **_room_state(room, ctx.bot_pool)})


def _handle_chat(player: LobbyPlayer, ctx: _RoomContext, *, message: LobbyChatMessage) -> None:
    """
    Broadcast a chat message to the room, its sender included: the client shows only the echo.

    Only a seated connection speaks, so a message still buffered on a connection whose seat was taken over is dropped.
    """
    room = ctx.room_manager.get_room(ctx.room_id)
    if room is not None and room.member(player.connection_id) is not None:
        _broadcast(room, {"type": "chat", "player_name": player.username, "text": message.text})


def _cleanup_connection(player: LobbyPlayer, ctx: _RoomContext, *, connection_lost: bool) -> None:
    """
    Hold the seat of a lost connection, or release the seat once the socket ends and tell the rest of the room.

    A held seat changes nothing the room sees, so nothing is announced. A lost connection in a transitioning room takes
    the leave path, whose rule keeps the seat for the game. One synchronous step, so nothing interleaves.
    """
    close_code = player.connection.disconnect_code
    if connection_lost and ctx.room_manager.hold_seat(ctx.room_id, player.connection_id):
        logger.info(
            "room seat held for reconnect", room_id=ctx.room_id, username=player.username, close_code=close_code
        )
        return

    room = ctx.room_manager.get_room(ctx.room_id)
    if room is None:
        return

    was_host = room.is_host(player.connection_id)
    if not ctx.room_manager.leave_room(ctx.room_id, player.connection_id):
        return

    logger.info("player left room", room_id=ctx.room_id, username=player.username, close_code=close_code)
    announce_departure(room, player=player, was_host=was_host, bot_pool=ctx.bot_pool)


def announce_departure(room: LobbyRoom, *, player: LobbyPlayer, was_host: bool, bot_pool: BotPool) -> None:
    """
    Tell the rest of the room that the player's seat went back to a bot.

    The new owner gets ``owner_changed`` before ``player_left``. Nothing is announced in a transitioning room, whose
    leaver keeps the seat, or in a room the leave emptied, which nobody is left to hear.
    """
    if room.transitioning:
        return

    new_host = room.host
    if was_host and new_host is not None:
        new_host.player.send({"type": "owner_changed", "is_owner": True, **_room_state(room, bot_pool)})

    _broadcast(room, {"type": "player_left", "player_name": player.username, **_room_state(room, bot_pool)})


def announce_bots_available(counts: Mapping[BotLevel, int], *, room_manager: LobbyRoomManager) -> None:
    """
    Tell every member of every open room the standby pool's new idle count per level.
    """
    message = {"type": "bots_available", "bots_available": dict(counts)}
    for room in room_manager.open_rooms():
        _broadcast(room, message)


def announce_expiry(room: LobbyRoom) -> None:
    """
    Tell every player of an expired room that it closed, then close their sockets with 4002.

    A held seat's dead connection takes the send and the close as no-ops; its reconnect finds no room.
    """
    _broadcast(room, {"type": "error", "message": _ROOM_EXPIRED})
    for member in room.members:
        member.player.connection.close(code=_ROOM_EXPIRED_CLOSE_CODE, reason=_ROOM_EXPIRED)
