import asyncio
import json

import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.auth.models import AuthenticatedPlayer
from app.rooms import websocket as rooms_websocket_module
from app.websocket_utils import serve_lobby_socket
from tests.conftest import (
    AsgiPeer,
    make_websocket,
    open_client,
)
from tests.integration.conftest import (
    logout_with_csrf,
    register_with_csrf,
    session_user_id,
)


class _AcceptHoldingPeer(AsgiPeer):
    def __init__(self) -> None:
        super().__init__()
        self.accept_reached = asyncio.Event()
        self.accept_released = asyncio.Event()

    async def send(self, message) -> None:
        if message["type"] == "websocket.accept":
            self.accept_reached.set()
            await self.accept_released.wait()

        await super().send(message)


class TestRoomWebSocket:
    @pytest.fixture
    def client(self, client):
        register_with_csrf(client, "wsuser")
        return client

    @pytest.fixture
    def room_id(self, app):
        room = app.state.room_manager.create_room("test-room")
        return room.room_id

    def test_room_websocket__when_user_joins__should_send_room_joined_with_four_seats(self, client, room_id):
        with client.websocket_connect(f"/ws/rooms/{room_id}") as ws:
            msg = ws.receive_json()
            assert msg["type"] == "room_joined"
            assert msg["room_id"] == room_id
            assert msg["player_name"] == "wsuser"
            assert msg["is_owner"] is True
            assert len(msg["players"]) == 4

    def test_room_websocket__when_chat_sent__should_echo_chat_with_player_name(self, client, room_id):
        with client.websocket_connect(f"/ws/rooms/{room_id}") as ws:
            ws.receive_json()
            ws.send_text(json.dumps({"type": "chat", "text": "hello"}))
            msg = ws.receive_json()
            assert msg["type"] == "chat"
            assert msg["player_name"] == "wsuser"
            assert msg["text"] == "hello"

    def test_room_websocket__when_its_session_logs_out__should_close_with_credential_revoked_and_free_the_seat(
        self, app, client
    ):
        room = app.state.room_manager.create_room("revoked-room")
        user_id = session_user_id(client)
        with client.websocket_connect(f"/ws/rooms/{room.room_id}") as ws:
            ws.receive_json()

            logout_with_csrf(client)
            with pytest.raises(WebSocketDisconnect) as closed:
                ws.receive_json()

        assert closed.value.code == 4001
        assert app.state.room_manager.find_user_room(user_id) is None

    async def test_lobby_socket__when_revoked_during_its_accept__should_close_without_serving(self, app):
        peer = _AcceptHoldingPeer()
        alice = AuthenticatedPlayer(user_id="alice-id", username="alice", credential_hash="alice-session")
        served = []

        async def serve(player):
            served.append(player)

        admission = asyncio.create_task(serve_lobby_socket(make_websocket(peer, app=app, user=alice), serve))
        await peer.accept_reached.wait()
        app.state.credential_sockets.close_all("alice-session")
        peer.accept_released.set()
        await admission
        assert served == []
        assert peer.close_codes() == [4001]

    def test_room_websocket__when_non_owner_sets_ready__should_broadcast_ready_change(self, app):
        room = app.state.room_manager.create_room("ready-room")
        with open_client(app) as c:
            register_with_csrf(c, "owner")

            with c.websocket_connect(f"/ws/rooms/{room.room_id}") as ws_owner:
                ws_owner.receive_json()

                c.cookies.delete("session_id")
                register_with_csrf(c, "player2")
                with c.websocket_connect(f"/ws/rooms/{room.room_id}") as ws_p2:
                    ws_p2.receive_json()
                    ws_owner.receive_json()

                    ws_p2.send_text(json.dumps({"type": "set_ready", "ready": True}))
                    msg = ws_p2.receive_json()
                    assert msg["type"] == "player_ready_changed"
                    assert msg["can_start"] is True

    def test_room_websocket__when_owner_sets_ready__should_send_error(self, client, room_id):
        with client.websocket_connect(f"/ws/rooms/{room_id}") as ws:
            ws.receive_json()
            ws.send_text(json.dumps({"type": "set_ready", "ready": True}))
            msg = ws.receive_json()
            assert msg["type"] == "error"
            assert msg["message"] == "owner_cannot_ready"

    def test_room_websocket__when_room_not_found__should_send_error(self, client):
        with client.websocket_connect("/ws/rooms/nonexistent") as ws:
            msg = ws.receive_json()
            assert msg["type"] == "error"
            assert msg["message"] == "room_not_found"

    @pytest.mark.parametrize(
        "send_invalid_frame",
        [lambda ws: ws.send_text("not json"), lambda ws: ws.send_bytes(b"\x81")],
        ids=["text_not_json", "binary"],
    )
    def test_room_websocket__when_frame_is_not_json_text__should_send_error_and_keep_the_seat(
        self, client, app, room_id, send_invalid_frame
    ):
        with client.websocket_connect(f"/ws/rooms/{room_id}") as ws:
            ws.receive_json()
            send_invalid_frame(ws)
            msg = ws.receive_json()
            assert msg["type"] == "error"
            assert app.state.room_manager.get_room(room_id).player_count == 1

    def test_room_websocket__when_messages_exceed_the_burst__should_drop_them_with_rate_limited(
        self, client, room_id, monkeypatch
    ):
        monkeypatch.setattr(rooms_websocket_module, "_RATE_LIMIT_RATE", 0.0)
        with client.websocket_connect(f"/ws/rooms/{room_id}") as ws:
            ws.receive_json()
            for i in range(11):
                ws.send_text(json.dumps({"type": "chat", "text": str(i)}))
            replies = [ws.receive_json() for _ in range(11)]

        assert [reply["text"] for reply in replies[:10]] == [str(i) for i in range(10)]
        assert replies[10] == {"type": "error", "message": "rate_limited"}

    def test_room_websocket__when_message_oversized__should_send_error(self, client, room_id):
        with client.websocket_connect(f"/ws/rooms/{room_id}") as ws:
            ws.receive_json()
            big = json.dumps({"type": "chat", "text": "a" * 500, "x": "b" * 4000})
            ws.send_text(big)
            assert ws.receive_json() == {"type": "error", "message": "Message too large"}

    def test_room_websocket__when_message_type_unknown__should_send_error(self, client, room_id):
        with client.websocket_connect(f"/ws/rooms/{room_id}") as ws:
            ws.receive_json()
            ws.send_text(json.dumps({"type": "unknown_type"}))
            assert ws.receive_json() == {"type": "error", "message": "Invalid message"}

    def test_room_websocket__when_last_player_disconnects__should_remove_room(self, client, app, room_id):
        with client.websocket_connect(f"/ws/rooms/{room_id}") as ws:
            ws.receive_json()
            room = app.state.room_manager.get_room(room_id)
            assert room is not None
            assert room.player_count == 1
        assert app.state.room_manager.get_room(room_id) is None

    def test_room_websocket__when_start_game_while_transitioning__should_send_error(self, client, app, room_id):
        with client.websocket_connect(f"/ws/rooms/{room_id}") as ws:
            ws.receive_json()
            room = app.state.room_manager.get_room(room_id)
            room.transitioning = True

            ws.send_text(json.dumps({"type": "start_game"}))
            msg = ws.receive_json()
            assert msg["type"] == "error"
            assert msg["message"] == "room_transitioning"


class TestWebSocketOriginCheck:
    def test_room_websocket__when_origin_forbidden__should_close_with_4003(self, client, app):
        register_with_csrf(client, "wsuser")
        room = app.state.room_manager.create_room("bad-origin")
        with (
            pytest.raises(WebSocketDisconnect) as rejection,
            client.websocket_connect(f"/ws/rooms/{room.room_id}", headers={"origin": "http://evil.com"}),
        ):
            pass
        assert rejection.value.code == 4003

    def test_room_websocket__when_origin_header_missing__should_close_with_4003(self, app):
        room = app.state.room_manager.create_room("no-origin")
        with TestClient(app) as client_without_origin:
            register_with_csrf(client_without_origin, "wsuser")
            with (
                pytest.raises(WebSocketDisconnect) as rejection,
                client_without_origin.websocket_connect(f"/ws/rooms/{room.room_id}"),
            ):
                pass
        assert rejection.value.code == 4003


class TestWebSocketUnauthenticated:
    def test_room_websocket__when_unauthenticated__should_close_with_4001(self, client, app):
        app.state.room_manager.create_room("auth-test")
        with pytest.raises(WebSocketDisconnect) as rejection, client.websocket_connect("/ws/rooms/auth-test"):
            pass
        assert rejection.value.code == 4001
