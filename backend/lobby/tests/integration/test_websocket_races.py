import asyncio
import json

from app.rooms.websocket import room_websocket
from tests.conftest import (
    AsgiPeer,
)
from tests.helpers.room_sockets import _room_socket, _seat


class TestRoomWebSocketRaces:
    async def test_room_websocket__when_room_joined_ack_fails__should_hold_the_seat_for_a_reconnect(self, app):
        app.state.room_manager.create_room("ack-fail-room")
        peer = AsgiPeer()
        peer.broken = True

        await room_websocket(_room_socket(app, peer, room_id="ack-fail-room", username="ghost"))
        assert app.state.room_manager.find_user_room("ghost-id") == "ack-fail-room"

    async def test_room_websocket__when_handler_raises_unexpectedly__should_log_and_free_the_seat(
        self, app, monkeypatch, caplog
    ):
        app.state.room_manager.create_room("bug-room")
        peer = AsgiPeer()
        peer.send_from_client(json.dumps({"type": "set_ready", "ready": True}))

        def failing_set_ready(*_args, **_kwargs):
            raise ValueError("room manager bug")

        monkeypatch.setattr(app.state.room_manager, "set_ready", failing_set_ready)

        await room_websocket(_room_socket(app, peer, room_id="bug-room", username="unlucky"))
        assert "unexpected error in room websocket" in caplog.text
        assert app.state.room_manager.get_room("bug-room") is None

    async def test_room_websocket__when_a_player_readies_during_a_join_ack__should_send_the_joiner_the_change(
        self, app
    ):
        room = app.state.room_manager.create_room("ready-during-ack")
        host_peer, host_handler = await _seat(app, room_id=room.room_id, username="alice")
        guest_peer, guest_handler = await _seat(app, room_id=room.room_id, username="bob")
        joiner_peer = AsgiPeer()
        joiner_peer.send_gate = asyncio.Event()
        joiner_handler = asyncio.create_task(
            room_websocket(_room_socket(app, joiner_peer, room_id=room.room_id, username="carol"))
        )
        await joiner_peer.send_waiting.wait()

        guest_peer.send_from_client(json.dumps({"type": "set_ready", "ready": True}))
        guest_peer.send_from_client(json.dumps({"type": "leave_room"}))
        await guest_handler
        joiner_peer.send_gate.set()
        joiner_peer.send_from_client(json.dumps({"type": "leave_room"}))
        await joiner_handler
        joiner_messages = joiner_peer.received_json()
        assert [message["type"] for message in joiner_messages] == [
            "room_joined",
            "player_ready_changed",
            "player_left",
        ]
        assert joiner_messages[1]["players"][1] == {"name": "bob", "ready": True, "is_bot": False, "is_owner": False}

        host_peer.disconnect()
        await host_handler

    async def test_room_chat__when_a_peer_is_held__should_not_block_the_sender(self, app):
        room = app.state.room_manager.create_room("held-peer-chat")
        held_peer, held_handler = await _seat(app, room_id=room.room_id, username="bob")
        sender_peer, sender_handler = await _seat(app, room_id=room.room_id, username="alice")
        held_peer.send_gate = asyncio.Event()

        sender_peer.send_from_client(json.dumps({"type": "chat", "text": "hello"}))
        sender_peer.send_from_client(json.dumps({"type": "set_ready", "ready": True}))
        sender_peer.send_from_client(json.dumps({"type": "leave_room"}))
        await sender_handler
        assert [message["type"] for message in sender_peer.received_json()] == [
            "room_joined",
            "chat",
            "player_ready_changed",
        ]
        assert sender_peer.close_codes() == [1000]

        held_peer.send_gate.set()
        held_peer.disconnect()
        await held_handler

    async def test_room_reaper__when_a_held_seats_grace_runs_out__should_pass_ownership_and_announce_the_departure(
        self, app, monkeypatch
    ):
        room = app.state.room_manager.create_room("grace-room")
        host_peer, host_handler = await _seat(app, room_id=room.room_id, username="alice")
        guest_peer, guest_handler = await _seat(app, room_id=room.room_id, username="bob")
        host_peer.disconnect(code=1005)
        await host_handler
        monkeypatch.setattr(app.state.room_manager, "_seat_grace_seconds", 0)

        app.state.room_manager._reap()
        assert app.state.room_manager.find_user_room("alice-id") is None
        guest_peer.disconnect()
        await guest_handler
        assert [message["type"] for message in guest_peer.received_json()[1:]] == ["owner_changed", "player_left"]

    async def test_room_reaper__when_a_joined_room_outlives_the_room_ttl__should_tell_its_players_and_close_with_4002(
        self, app, monkeypatch
    ):
        room = app.state.room_manager.create_room("old-room")
        host_peer, host_handler = await _seat(app, room_id=room.room_id, username="alice")
        guest_peer, guest_handler = await _seat(app, room_id=room.room_id, username="bob")
        monkeypatch.setattr(app.state.room_manager, "_room_ttl_seconds", 0)

        app.state.room_manager._reap()
        await host_handler
        await guest_handler
        assert app.state.room_manager.get_room(room.room_id) is None
        for peer in (host_peer, guest_peer):
            assert peer.received_json()[-1] == {"type": "error", "message": "room_expired"}
            assert peer.close_codes() == [4002]


class TestRoomSeatTakeover:
    async def test_room_websocket__when_seated_user_connects_again__should_hand_the_seat_to_the_new_socket(self, app):
        room = app.state.room_manager.create_room("takeover-room")
        host_peer, host_handler = await _seat(app, room_id=room.room_id, username="alice")
        old_peer, old_handler = await _seat(app, room_id=room.room_id, username="bob")
        room.members[1].ready = True
        old_peer.send_gate = asyncio.Event()

        new_peer, new_handler = await _seat(app, room_id=room.room_id, username="bob")
        old_peer.send_from_client(json.dumps({"type": "chat", "text": "buffered before the takeover"}))
        old_peer.send_gate.set()
        await old_handler
        new_joined = new_peer.received_json()[0]
        assert new_joined["type"] == "room_joined"
        assert new_joined["is_owner"] is False
        assert new_joined["players"][1] == {"name": "bob", "ready": True, "is_bot": False, "is_owner": False}
        assert old_peer.received_json()[-1] == {"type": "error", "message": "replaced_by_new_connection"}
        assert old_peer.close_codes() == [4000]
        assert [message["type"] for message in host_peer.received_json()] == [
            "room_joined",
            "player_joined",
            "player_ready_changed",
        ]
        assert room.player_count == 2

        new_peer.send_from_client(json.dumps({"type": "chat", "text": "hello"}))
        new_peer.send_from_client(json.dumps({"type": "leave_room"}))
        await new_handler
        assert [message["type"] for message in host_peer.received_json()[3:]] == ["chat", "player_left"]

        host_peer.disconnect()
        await host_handler

    async def test_room_websocket__when_connection_lost__should_hold_the_seat_quietly_until_the_user_reconnects(
        self, app
    ):
        room = app.state.room_manager.create_room("lost-room")
        host_peer, host_handler = await _seat(app, room_id=room.room_id, username="alice")
        old_peer, old_handler = await _seat(app, room_id=room.room_id, username="bob")
        room.members[1].ready = True

        old_peer.disconnect(code=1005)
        await old_handler
        assert [message["type"] for message in host_peer.received_json()] == ["room_joined", "player_joined"]

        new_peer, new_handler = await _seat(app, room_id=room.room_id, username="bob")
        new_peer.disconnect()
        host_peer.disconnect()
        await asyncio.gather(new_handler, host_handler)
        assert new_peer.received_json()[0]["players"][1] == {
            "name": "bob",
            "ready": True,
            "is_bot": False,
            "is_owner": False,
        }
        assert host_peer.received_json()[2]["type"] == "player_ready_changed"
        assert app.state.room_manager.get_room(room.room_id) is None
