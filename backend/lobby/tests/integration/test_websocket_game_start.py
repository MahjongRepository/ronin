import asyncio
import json
from functools import partial
from unittest.mock import patch

import httpx
import pytest

from app.bot_pool import BotLevel
from tests.conftest import (
    make_player,
)
from tests.helpers.room_sockets import _seat
from tests.integration.conftest import (
    register_with_csrf,
)


class TestGameTransition:
    @pytest.fixture
    def client(self, client):
        register_with_csrf(client, "wsuser")
        return client

    def test_room_websocket__when_owner_starts_game__should_send_game_starting_and_remove_room(
        self, client, app, game_server
    ):
        room = app.state.room_manager.create_room("game-room")
        idle_bot = make_player(connection_id="bot-conn", user_id="ai-standby-id", username="ai-standby")
        app.state.bot_pool.add(idle_bot, BotLevel.MEDIUM)
        game_server_requests: list[httpx.Request] = []

        def create_game(request: httpx.Request) -> httpx.Response:
            game_server_requests.append(request)
            return httpx.Response(201)

        game_server.respond = create_game

        with client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws:
            ws.receive_json()
            ws.send_text(json.dumps({"type": "start_game", "tsumogiri": 3}))
            msg = ws.receive_json()

        [create_request] = game_server_requests
        create_body = json.loads(create_request.content)
        game_id = create_body["game_id"]
        assert (create_request.method, str(create_request.url)) == ("POST", "http://game-server.invalid/games")
        assert create_body["num_ai_players"] == 3
        assert app.state.bot_pool.is_standing_by(idle_bot.user_id)
        assert msg["type"] == "game_starting"
        assert msg["game_id"] == game_id
        assert msg["ws_url"] == f"wss://game-client.invalid/ws/{game_id}"
        assert "game_ticket" in msg
        assert msg["seat_version"] == 0
        assert app.state.room_manager.get_room("game-room") is None

    def test_room_websocket__when_maintenance_mode__should_refuse_the_start_and_keep_the_room(
        self, client, app, game_server
    ):
        room = app.state.room_manager.create_room("game-room")
        game_server_requests: list[httpx.Request] = []
        game_server.respond = lambda request: game_server_requests.append(request) or httpx.Response(201)
        client.portal.call(partial(app.state.ronin_settings_repo.set_maintenance_mode, enabled=True))

        with client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws:
            ws.receive_json()
            ws.send_text(json.dumps({"type": "start_game", "tsumogiri": 3}))
            msg = ws.receive_json()
            room_after = app.state.room_manager.get_room("game-room")

        assert msg == {"type": "error", "message": "maintenance_mode"}
        assert game_server_requests == []
        assert room_after is room
        assert not room.transitioning

    async def test_room_websocket__when_a_peer_is_held_at_game_start__should_deliver_to_the_rest_and_remove_room(
        self, app, game_server
    ):
        async with app.router.lifespan_context(app):
            game_server.respond = lambda _request: httpx.Response(201)
            room = app.state.room_manager.create_room("held-peer-start")
            host_peer, host_handler = await _seat(app, room_id=room.room_id, username="alice")
            held_peer, held_handler = await _seat(app, room_id=room.room_id, username="bob")
            late_peer, late_handler = await _seat(app, room_id=room.room_id, username="carol")
            for member in room.members:
                member.ready = True
            held_peer.send_gate = asyncio.Event()

            host_peer.send_from_client(json.dumps({"type": "start_game", "tsumogiri": 1}))
            await host_handler
            await late_handler
            assert late_peer.received_json()[-1]["type"] == "game_starting"
            assert late_peer.close_codes() == [1000]
            assert app.state.room_manager.get_room("held-peer-start") is None
            assert "game_starting" not in [message["type"] for message in held_peer.received_json()]

            held_peer.send_gate.set()
            await held_handler
            assert held_peer.received_json()[-1]["type"] == "game_starting"
            assert held_peer.close_codes() == [1000]

    def test_room_websocket__when_ticket_signing_raises__should_clear_transitioning_and_resync(self, client, app):
        room = app.state.room_manager.create_room("sign-fail-room")

        with (
            patch("app.game_transition.create_signed_ticket", side_effect=ValueError("bad ticket secret")),
            client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws,
        ):
            ws.receive_json()
            ws.send_text(json.dumps({"type": "start_game", "tsumogiri": 3}))
            assert ws.receive_json()["type"] == "player_ready_changed"
            assert ws.receive_json() == {"type": "error", "message": "internal_error"}
            assert room.transitioning is False

    def test_room_websocket__when_the_withdrawal_breaks_too__should_still_clear_transitioning_and_resync(
        self, client, app, game_server
    ):
        room = app.state.room_manager.create_room("broken-client-room")
        requested_methods: list[str] = []

        def break_every_request(request: httpx.Request) -> httpx.Response:
            requested_methods.append(request.method)
            raise RuntimeError("client broken")

        game_server.respond = break_every_request

        with client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws:
            ws.receive_json()
            ws.send_text(json.dumps({"type": "start_game", "tsumogiri": 3}))
            assert ws.receive_json()["type"] == "player_ready_changed"
            assert ws.receive_json() == {"type": "error", "message": "internal_error"}
            assert room.transitioning is False
        assert requested_methods == ["POST", "DELETE"]

    @pytest.mark.parametrize(
        ("status", "reason"),
        [(500, "game_server_error"), (503, "game_server_full"), (409, "player_in_game")],
    )
    def test_room_websocket__when_game_server_refuses_the_game__should_resync_and_send_a_fixed_reason(
        self, client, app, game_server, status, reason
    ):
        room = app.state.room_manager.create_room("fail-room")
        game_server.respond = lambda _request: httpx.Response(status, json={"error": "game server text"})

        with client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws:
            ws.receive_json()
            ws.send_text(json.dumps({"type": "start_game", "tsumogiri": 3}))
            resync = ws.receive_json()
            assert resync["type"] == "player_ready_changed"
            assert "players" in resync
            assert "can_start" in resync

            assert ws.receive_json() == {"type": "error", "message": reason}
            room_after_failure = app.state.room_manager.get_room("fail-room")
            assert room_after_failure is not None
            assert room_after_failure.transitioning is False

    def test_room_websocket__when_game_server_unreachable__should_resync_and_send_a_fixed_reason(self, client, app):
        room = app.state.room_manager.create_room("conn-err-room")

        with client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws:
            ws.receive_json()
            ws.send_text(json.dumps({"type": "start_game", "tsumogiri": 3}))
            assert ws.receive_json()["type"] == "player_ready_changed"
            assert ws.receive_json() == {"type": "error", "message": "game_server_unavailable"}

    def test_room_websocket__when_start_retried_after_ambiguous_failure__should_withdraw_the_orphan_and_start_anew(
        self, client, app, game_server
    ):
        room = app.state.room_manager.create_room("retry-room")
        created_game_ids: list[str] = []
        live_game_ids: set[str] = set()
        bearer = f"Bearer {app.state.settings.internal_api_secret}"

        def handle(request: httpx.Request) -> httpx.Response:
            if request.method == "DELETE":
                assert request.headers["authorization"] == bearer
                live_game_ids.discard(request.url.path.removeprefix("/games/"))
                return httpx.Response(204)

            if live_game_ids:
                return httpx.Response(409, text="Player already in a game")

            game_id = json.loads(request.content)["game_id"]
            created_game_ids.append(game_id)
            live_game_ids.add(game_id)
            if len(created_game_ids) == 1:
                raise httpx.ReadTimeout("timed out after the game server created the game")

            return httpx.Response(201)

        game_server.respond = handle

        with client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws:
            ws.receive_json()
            ws.send_text(json.dumps({"type": "start_game", "tsumogiri": 3}))
            assert ws.receive_json()["type"] == "player_ready_changed"
            assert ws.receive_json()["type"] == "error"

            ws.send_text(json.dumps({"type": "start_game", "tsumogiri": 3}))
            game_starting = ws.receive_json()
            assert game_starting["type"] == "game_starting"
            assert game_starting["game_id"] == created_game_ids[1]
            assert len(created_game_ids) == 2
