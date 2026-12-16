import json

import pytest
from starlette.websockets import WebSocketDisconnect

from tests.integration.conftest import (
    login_with_csrf,
    logout_with_csrf,
    register_with_csrf,
    switch_user_with_csrf,
)


class TestOwnerChanged:
    @pytest.fixture
    def two_user_client(self, client):
        register_with_csrf(client, "alice")
        logout_with_csrf(client)
        register_with_csrf(client, "bob")
        return client

    def test_room_websocket__when_owner_leaves__should_send_owner_changed_then_player_left(self, app, two_user_client):
        room = app.state.room_manager.create_room("transfer-room")
        login_with_csrf(two_user_client, "alice")
        with two_user_client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws_alice:
            ws_alice.receive_json()

            switch_user_with_csrf(two_user_client, "bob")
            with two_user_client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws_bob:
                ws_bob.receive_json()
                ws_alice.receive_json()

                ws_alice.send_text(json.dumps({"type": "leave_room"}))
                msg1 = ws_bob.receive_json()
                assert msg1["type"] == "owner_changed"
                assert msg1["is_owner"] is True
                assert "can_start" in msg1
                assert len(msg1["players"]) == 4

                msg2 = ws_bob.receive_json()
                assert msg2["type"] == "player_left"
                assert msg2["player_name"] == "alice"


class TestMultiPlayerWebSocket:
    @pytest.fixture
    def two_user_client(self, client):
        register_with_csrf(client, "alice")
        logout_with_csrf(client)
        register_with_csrf(client, "bob")
        return client

    def test_room_websocket__when_second_player_joins__should_broadcast_four_seat_player_list(
        self, app, two_user_client
    ):
        room = app.state.room_manager.create_room("consistent-room")
        with two_user_client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws_bob:
            bob_joined = ws_bob.receive_json()
            assert bob_joined["type"] == "room_joined"
            assert len(bob_joined["players"]) == 4

            switch_user_with_csrf(two_user_client, "alice")
            with two_user_client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws_alice:
                alice_joined = ws_alice.receive_json()
                assert alice_joined["type"] == "room_joined"
                assert len(alice_joined["players"]) == 4

                player_joined = ws_bob.receive_json()
                assert player_joined["type"] == "player_joined"
                assert player_joined["player_name"] == "alice"
                assert len(player_joined["players"]) == 4

    def test_room_websocket__when_player_disconnects__should_broadcast_player_left(self, app, two_user_client):
        room = app.state.room_manager.create_room("dc-room")
        with two_user_client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws_bob:
            ws_bob.receive_json()
            switch_user_with_csrf(two_user_client, "alice")
            with two_user_client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws_alice:
                ws_alice.receive_json()
                ws_bob.receive_json()

            msg = ws_bob.receive_json()
            assert msg["type"] == "player_left"

    def test_room_websocket__when_owner_kicks_a_player__should_close_their_socket_and_refuse_their_rejoin(
        self, app, two_user_client
    ):
        room = app.state.room_manager.create_room("kick-room")
        switch_user_with_csrf(two_user_client, "alice")
        with two_user_client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws_alice:
            ws_alice.receive_json()
            switch_user_with_csrf(two_user_client, "bob")
            with two_user_client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws_bob:
                ws_bob.receive_json()
                ws_alice.receive_json()

                ws_alice.send_text(json.dumps({"type": "kick_player", "player_name": "bob"}))
                assert ws_bob.receive_json() == {"type": "error", "message": "kicked_from_room"}
                with pytest.raises(WebSocketDisconnect) as closed:
                    ws_bob.receive_json()
                assert closed.value.code == 4000

            kicked = ws_alice.receive_json()
            assert kicked["type"] == "player_kicked"
            assert kicked["player_name"] == "bob"
            assert [player["is_bot"] for player in kicked["players"]] == [False, True, True, True]

            with two_user_client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws_bob_again:
                assert ws_bob_again.receive_json() == {"type": "error", "message": "kicked_from_room"}
