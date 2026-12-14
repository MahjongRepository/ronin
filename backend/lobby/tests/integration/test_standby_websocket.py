import asyncio
import json

import httpx

from app.auth.models import AuthenticatedPlayer
from app.bot_pool import BotLevel
from app.dal.models import AccountType
from app.rooms.websocket import room_websocket
from app.standby.websocket import standby_websocket
from tests.conftest import AsgiPeer, make_websocket

_STANDBY_BOT = AuthenticatedPlayer(
    user_id="ai-standby-id", username="ai-standby", account_type=AccountType.BOT, credential_hash="ai-standby-key"
)
_MEDIUM_BOTS = [
    AuthenticatedPlayer(
        user_id=f"ai-medium-{n}-id", username=f"ai-medium-{n}", account_type=AccountType.BOT, credential_hash=f"key-{n}"
    )
    for n in (1, 2)
]
_HARD_BOT = AuthenticatedPlayer(
    user_id="ai-hard-id", username="ai-hard", account_type=AccountType.BOT, credential_hash="ai-hard-key"
)
_OWNER = AuthenticatedPlayer(user_id="alice-id", username="alice", credential_hash="alice-session")


async def _hold_open(handler_coroutine, peer):
    peer.send_gate = asyncio.Event()
    handler = asyncio.create_task(handler_coroutine)
    await peer.send_waiting.wait()
    peer.send_gate.set()
    return handler


async def _stand_by(app, user, level=BotLevel.MEDIUM):
    peer = AsgiPeer()
    socket = make_websocket(peer, app=app, user=user, query_string=f"level={level}".encode())
    handler = await _hold_open(standby_websocket(socket), peer)
    return peer, handler


async def _seat(app, *, room_id, user):
    peer = AsgiPeer()
    socket = make_websocket(peer, app=app, user=user, path_params={"room_id": room_id})
    handler = await _hold_open(room_websocket(socket), peer)
    return peer, handler


async def test_room_websocket__when_bot_stands_by__should_reject_with_already_in_standby(app):
    room = app.state.room_manager.create_room("standby-room")
    standby_peer, standby_handler = await _stand_by(app, _STANDBY_BOT)

    room_peer = AsgiPeer()
    room_peer.disconnect()
    await room_websocket(make_websocket(room_peer, app=app, user=_STANDBY_BOT, path_params={"room_id": room.room_id}))
    assert room_peer.received_json() == [{"type": "error", "message": "already_in_standby"}]
    assert room_peer.close_codes() == [4000]
    assert room.is_empty
    assert standby_peer.received_json() == [{"type": "standby_joined"}]

    standby_peer.disconnect()
    await standby_handler
    assert app.state.bot_pool.idle_counts() == {BotLevel.MEDIUM: 0, BotLevel.HARD: 0}


async def test_standby_websocket__when_the_level_is_missing__should_refuse_with_bot_level_invalid(app):
    peer = AsgiPeer()
    peer.disconnect()

    await standby_websocket(make_websocket(peer, app=app, user=_STANDBY_BOT))

    assert peer.received_json() == [{"type": "error", "message": "bot_level_invalid"}]
    assert peer.close_codes() == [4000]
    assert not app.state.bot_pool.is_standing_by(_STANDBY_BOT.user_id)


async def test_room_websocket__when_a_bot_stands_by__should_send_the_members_the_new_bots_available(app):
    room = app.state.room_manager.create_room("watching-room")
    owner_peer, owner_handler = await _seat(app, room_id=room.room_id, user=_OWNER)

    bot_peer, bot_handler = await _stand_by(app, _HARD_BOT, level=BotLevel.HARD)
    bot_peer.disconnect()
    await bot_handler
    owner_peer.disconnect()
    await owner_handler

    owner_messages = owner_peer.received_json()
    assert owner_messages[0]["bots_available"] == {"medium": 0, "hard": 0}
    assert owner_messages[1:] == [
        {"type": "bots_available", "bots_available": {"medium": 0, "hard": 1}},
        {"type": "bots_available", "bots_available": {"medium": 0, "hard": 0}},
    ]


async def test_room_websocket__when_owner_starts_with_medium_and_hard_bots__should_claim_those_levels(app, game_server):
    async with app.router.lifespan_context(app):
        bot_pool = app.state.bot_pool
        standby_levels = {**dict.fromkeys(_MEDIUM_BOTS, BotLevel.MEDIUM), _HARD_BOT: BotLevel.HARD}
        create_bodies: list[dict] = []
        claimed_during_create: list[str] = []
        claimed_rejoin_peer = AsgiPeer()

        async def create_game(request: httpx.Request) -> httpx.Response:
            create_bodies.append(json.loads(request.content))
            claimed_during_create.extend(bot.user_id for bot in standby_levels if bot_pool.is_claimed(bot.user_id))
            claimed_rejoin_peer.disconnect()
            await standby_websocket(
                make_websocket(claimed_rejoin_peer, app=app, user=_HARD_BOT, query_string=b"level=hard")
            )
            return httpx.Response(201)

        game_server.respond = create_game
        bots = {bot.user_id: await _stand_by(app, bot, level) for bot, level in standby_levels.items()}
        room = app.state.room_manager.create_room("bots-room")
        owner_peer, owner_handler = await _seat(app, room_id=room.room_id, user=_OWNER)

        owner_peer.send_from_client(
            json.dumps({"type": "start_game", "bots": {"medium": 1, "hard": 1}, "tsumogiri": 1})
        )
        await owner_handler

        [body] = create_bodies
        seated_bot_ids = sorted(player["user_id"] for player in body["players"] if player["user_id"] != _OWNER.user_id)
        [left_over_id] = [bot.user_id for bot in standby_levels if bot.user_id not in seated_bot_ids]
        assert owner_peer.received_json()[0]["bots_available"] == {"medium": 2, "hard": 1}
        assert sorted(claimed_during_create) == seated_bot_ids
        assert claimed_rejoin_peer.received_json() == [{"type": "error", "message": "match_starting"}]
        assert claimed_rejoin_peer.close_codes() == [4000]
        assert _HARD_BOT.user_id in seated_bot_ids
        assert left_over_id in {bot.user_id for bot in _MEDIUM_BOTS}
        assert len(seated_bot_ids) == 2
        assert body["num_ai_players"] == 1
        assert body["abandon_without_humans"] is True
        assert {player["user_id"]: player["bot"] for player in body["players"]} == {
            _OWNER.user_id: False,
            **dict.fromkeys(seated_bot_ids, True),
        }
        for bot_id in seated_bot_ids:
            peer, handler = bots[bot_id]
            await handler
            bot_messages = peer.received_json()
            assert [message["type"] for message in bot_messages] == ["standby_joined", "game_starting"]
            assert bot_messages[-1]["game_id"] == body["game_id"]
            assert peer.close_codes() == [1000]
        assert bot_pool.is_standing_by(left_over_id)
        assert not any(bot_pool.is_claimed(bot.user_id) for bot in standby_levels)

        left_over_peer, left_over_handler = bots[left_over_id]
        assert left_over_peer.received_json() == [{"type": "standby_joined"}]
        left_over_peer.disconnect()
        await left_over_handler


async def test_room_websocket__when_a_level_is_short__should_reopen_the_room_with_bots_unavailable(app):
    async with app.router.lifespan_context(app):
        bot_pool = app.state.bot_pool
        bots = [await _stand_by(app, bot) for bot in _MEDIUM_BOTS]
        room = app.state.room_manager.create_room("short-room")
        owner_peer, owner_handler = await _seat(app, room_id=room.room_id, user=_OWNER)

        owner_peer.send_from_client(
            json.dumps({"type": "start_game", "bots": {"medium": 1, "hard": 1}, "tsumogiri": 1})
        )
        owner_peer.disconnect()
        await owner_handler
        for peer, handler in bots:
            peer.disconnect()
            await handler

        for peer, _handler in bots:
            assert peer.received_json() == [{"type": "standby_joined"}]
        assert not any(bot_pool.is_claimed(bot.user_id) for bot in _MEDIUM_BOTS)
        owner_messages = owner_peer.received_json()
        assert [message["type"] for message in owner_messages] == ["room_joined", "player_ready_changed", "error"]
        assert owner_messages[1]["bots_available"] == {"medium": 2, "hard": 0}
        assert owner_messages[-1] == {"type": "error", "message": "bots_unavailable"}


async def test_room_websocket__when_the_picks_miss_an_open_seat__should_reopen_with_seats_changed_and_claim_no_bot(
    app, game_server
):
    async with app.router.lifespan_context(app):
        bot_pool = app.state.bot_pool
        game_server_requests: list[httpx.Request] = []

        def create_game(request: httpx.Request) -> httpx.Response:
            game_server_requests.append(request)
            return httpx.Response(201)

        game_server.respond = create_game
        bot_peer, bot_handler = await _stand_by(app, _HARD_BOT, level=BotLevel.HARD)
        room = app.state.room_manager.create_room("changed-room")
        owner_peer, owner_handler = await _seat(app, room_id=room.room_id, user=_OWNER)

        owner_peer.send_from_client(json.dumps({"type": "start_game", "bots": {"hard": 1}, "tsumogiri": 1}))
        owner_peer.disconnect()
        await owner_handler
        bot_peer.disconnect()
        await bot_handler

        assert game_server_requests == []
        assert room.transitioning is False
        assert bot_peer.received_json() == [{"type": "standby_joined"}]
        assert not bot_pool.is_claimed(_HARD_BOT.user_id)
        owner_messages = owner_peer.received_json()
        assert [message["type"] for message in owner_messages] == ["room_joined", "player_ready_changed", "error"]
        assert owner_messages[1]["bots_available"] == {"medium": 0, "hard": 1}
        assert owner_messages[-1] == {"type": "error", "message": "seats_changed"}


async def test_room_websocket__when_a_start_with_bots_fails__should_close_the_claimed_bots(app):
    async with app.router.lifespan_context(app):
        bot_pool = app.state.bot_pool
        bots = [await _stand_by(app, bot) for bot in _MEDIUM_BOTS]
        room = app.state.room_manager.create_room("failing-bots-room")
        owner_peer, owner_handler = await _seat(app, room_id=room.room_id, user=_OWNER)

        owner_peer.send_from_client(json.dumps({"type": "start_game", "bots": {"medium": 2}, "tsumogiri": 1}))
        for _peer, handler in bots:
            await handler
        owner_peer.disconnect()
        await owner_handler

        for peer, _handler in bots:
            assert peer.received_json() == [{"type": "standby_joined"}]
            assert peer.close_codes() == [1000]
        assert bot_pool.idle_counts() == {BotLevel.MEDIUM: 0, BotLevel.HARD: 0}
        assert not any(bot_pool.is_claimed(bot.user_id) for bot in _MEDIUM_BOTS)
        owner_messages = owner_peer.received_json()
        assert [message["type"] for message in owner_messages] == [
            "room_joined",
            "bots_available",
            "player_ready_changed",
            "error",
        ]
        assert owner_messages[2]["bots_available"] == {"medium": 0, "hard": 0}
        assert owner_messages[-1] == {"type": "error", "message": "game_server_unavailable"}
