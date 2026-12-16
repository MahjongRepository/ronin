import asyncio
import json

import httpx

from app import game_transition as game_transition_module
from app.rooms.websocket import room_websocket
from tests.conftest import (
    AsgiPeer,
    HeldLookup,
)
from tests.helpers.room_sockets import _hold_open, _room_socket, _seat


async def _join_room_and_leave(app, *, room_id, username):
    peer = AsgiPeer()
    peer.disconnect()
    await room_websocket(_room_socket(app, peer, room_id=room_id, username=username))
    return peer


class TestRoomOccupancy:
    async def test_room_websocket__when_user_is_seated_in_another_room__should_reject_naming_that_room(self, app):
        first_room = app.state.room_manager.create_room("first-room")
        second_room = app.state.room_manager.create_room("second-room")
        seated_peer = AsgiPeer()
        seated_handler = await _hold_open(
            room_websocket(_room_socket(app, seated_peer, room_id=first_room.room_id, username="alice")), seated_peer
        )

        second_peer = await _join_room_and_leave(app, room_id=second_room.room_id, username="alice")
        assert second_peer.received_json() == [{"type": "error", "message": "already_in_room", "room_id": "first-room"}]
        assert second_peer.close_codes() == [4000]
        assert second_room.is_empty

        seated_peer.disconnect()
        await seated_handler

    async def test_room_websocket__when_user_holds_a_lost_seat_in_another_room__should_release_it_and_seat_the_user(
        self, app
    ):
        first_room = app.state.room_manager.create_room("first-room")
        second_room = app.state.room_manager.create_room("second-room")
        host_peer, host_handler = await _seat(app, room_id=first_room.room_id, username="bob")
        lost_peer, lost_handler = await _seat(app, room_id=first_room.room_id, username="alice")
        lost_peer.disconnect(code=1005)
        await lost_handler

        second_peer = await _join_room_and_leave(app, room_id=second_room.room_id, username="alice")
        assert second_peer.received_json()[0]["type"] == "room_joined"
        assert first_room.player_count == 1

        host_peer.disconnect()
        await host_handler
        assert [message["type"] for message in host_peer.received_json()] == [
            "room_joined",
            "player_joined",
            "player_left",
        ]

    async def test_room_websocket__when_a_join_elsewhere_is_refused__should_keep_the_users_lost_seat(self, app):
        room = app.state.room_manager.create_room("first-room")
        lost_peer, lost_handler = await _seat(app, room_id=room.room_id, username="alice")
        guest_peer, guest_handler = await _seat(app, room_id=room.room_id, username="bob")
        lost_peer.disconnect(code=1005)
        await lost_handler

        refused_peer = await _join_room_and_leave(app, room_id="missing-room", username="alice")
        assert refused_peer.received_json() == [{"type": "error", "message": "room_not_found"}]
        assert room.host is not None
        assert room.host.player.username == "alice"

        guest_peer.disconnect()
        await guest_handler
        assert [message["type"] for message in guest_peer.received_json()] == ["room_joined"]

    async def test_room_websocket__when_the_users_room_starts_during_the_lookup__should_reject_with_already_in_game(
        self, make_app, game_server
    ):
        held_lookup = HeldLookup()
        app = make_app(is_playing=held_lookup)
        async with app.router.lifespan_context(app):
            game_server.respond = lambda _request: httpx.Response(201)
            first_room = app.state.room_manager.create_room("first-room")
            second_room = app.state.room_manager.create_room("second-room")
            seated_peer = AsgiPeer()
            seated_handler = await _hold_open(
                room_websocket(_room_socket(app, seated_peer, room_id=first_room.room_id, username="alice")),
                seated_peer,
            )

            held_lookup.held_user_id = "alice-id"
            late_join = asyncio.create_task(_join_room_and_leave(app, room_id=second_room.room_id, username="alice"))
            await held_lookup.started.wait()
            seated_peer.send_from_client(json.dumps({"type": "start_game", "tsumogiri": 3}))
            await seated_handler
            assert seated_peer.received_json()[-1]["type"] == "game_starting"
            assert app.state.room_manager.get_room(first_room.room_id) is None

            held_lookup.release.set()
            late_peer = await late_join
            assert late_peer.received_json() == [{"type": "error", "message": "already_in_game"}]
            assert second_room.is_empty

    async def test_room_websocket__when_own_rooms_game_starts_during_the_lookup__should_hand_the_user_that_game(
        self, make_app, game_server
    ):
        held_lookup = HeldLookup()
        app = make_app(is_playing=held_lookup)
        async with app.router.lifespan_context(app):
            creation_requested = asyncio.Event()
            creation_released = asyncio.Event()

            async def held_creation_then_alice_plays_it(request: httpx.Request) -> httpx.Response:
                if request.url.path == "/players/alice-id/game-session":
                    return httpx.Response(
                        200, json={"game_id": "game-1", "game_ticket": "alice-game-1-ticket", "seat_version": 1}
                    )

                creation_requested.set()
                await creation_released.wait()
                return httpx.Response(201)

            game_server.respond = held_creation_then_alice_plays_it
            room = app.state.room_manager.create_room("starting-room")
            seated_peer, seated_handler = await _seat(app, room_id=room.room_id, username="alice")
            seated_peer.send_from_client(json.dumps({"type": "start_game", "tsumogiri": 3}))
            await creation_requested.wait()

            held_lookup.held_user_id = "alice-id"
            rejoin = asyncio.create_task(_join_room_and_leave(app, room_id=room.room_id, username="alice"))
            await held_lookup.started.wait()
            creation_released.set()
            await seated_handler
            assert app.state.room_manager.get_room(room.room_id) is None

            held_lookup.release.set()
            rejoining_peer = await rejoin
            assert [message["type"] for message in rejoining_peer.received_json()] == ["game_starting"]
            assert rejoining_peer.received_json()[0]["game_ticket"] == "alice-game-1-ticket"

    async def test_room_websocket__when_app_wires_the_game_server_lookup__should_hand_only_the_playing_user_their_game(
        self, make_app, game_server
    ):
        looked_up: list[str] = []

        def alice_plays_game_1(request: httpx.Request) -> httpx.Response:
            looked_up.append(request.url.path)
            if request.url.host != "game-server.invalid":
                return httpx.Response(404)

            if request.url.path == "/players/alice-id":
                return httpx.Response(200, json={"game_id": "game-1"})

            is_internal = request.headers.get("authorization") == f"Bearer {app.state.settings.internal_api_secret}"
            if request.url.path == "/players/alice-id/game-session" and is_internal:
                return httpx.Response(
                    200, json={"game_id": "game-1", "game_ticket": "alice-game-1-ticket", "seat_version": 1}
                )

            return httpx.Response(404)

        game_server.respond = alice_plays_game_1
        app = make_app(is_playing=None)
        room = app.state.room_manager.create_room("wired-room")

        alice_peer = await _join_room_and_leave(app, room_id="room-whose-game-started", username="alice")
        assert alice_peer.received_json() == [
            {
                "type": "game_starting",
                "game_id": "game-1",
                "ws_url": "wss://game-client.invalid/ws/game-1",
                "game_ticket": "alice-game-1-ticket",
                "seat_version": 1,
                "game_client_url": "/play",
            }
        ]
        assert alice_peer.close_codes() == [1000]
        bob_peer = await _join_room_and_leave(app, room_id=room.room_id, username="bob")
        assert bob_peer.received_json()[0]["type"] == "room_joined"
        assert looked_up == ["/players/alice-id", "/players/alice-id/game-session", "/players/bob-id"]

    async def test_room_websocket__when_game_server_unreachable__should_let_the_user_join_and_warn(
        self, make_app, caplog
    ):
        app = make_app(is_playing=None)
        room = app.state.room_manager.create_room("fail-open-room")

        alice_peer = await _join_room_and_leave(app, room_id=room.room_id, username="alice")
        assert alice_peer.received_json()[0]["type"] == "room_joined"
        assert caplog.text.count("playing lookup failed") == 1

    async def test_room_websocket__when_game_server_lookup_times_out__should_let_the_user_join_and_warn(
        self, make_app, game_server, monkeypatch, caplog
    ):
        async def stalled_game_server(_request):
            await asyncio.Event().wait()

        monkeypatch.setattr(game_transition_module, "_PLAYING_LOOKUP_TIMEOUT_SECONDS", 0.01)
        game_server.respond = stalled_game_server
        app = make_app(is_playing=None)
        room = app.state.room_manager.create_room("stalled-lookup-room")

        alice_peer = await _join_room_and_leave(app, room_id=room.room_id, username="alice")
        assert alice_peer.received_json()[0]["type"] == "room_joined"
        assert caplog.text.count("playing lookup failed") == 1
