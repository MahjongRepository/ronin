from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING

import pytest

from app.rooms import names
from app.rooms.manager import LobbyRoomManager
from tests.conftest import make_player

if TYPE_CHECKING:
    from app.rooms.models import LobbyRoom


def _join(mgr: LobbyRoomManager, *, room_id: str, connection_id: str, user_id: str, username: str) -> LobbyRoom | str:
    join = mgr.join_room(
        room_id=room_id, player=make_player(connection_id=connection_id, user_id=user_id, username=username)
    )
    return join if isinstance(join, str) else join.room


def _seated_connections(room: LobbyRoom) -> list[str | None]:
    return [None if member is None else member.player.connection_id for member in room.seats]


def _host_connection(room: LobbyRoom) -> str | None:
    host = room.host
    return None if host is None else host.player.connection_id


class TestCreateRoom:
    def test_room_manager_create_room__should_register_room_with_empty_seats(self):
        mgr = LobbyRoomManager()
        room = mgr.create_room("room-1")
        assert room is not None
        assert mgr.get_room("room-1") is room
        assert _seated_connections(room) == [None, None, None, None]
        assert room.num_ai_players == 4

    def test_room_manager_create_room__when_names_run_out__should_repeat_only_after_using_each(self, monkeypatch):
        pool = tuple(f"Name {i}" for i in range(8))
        monkeypatch.setattr(names, "ROOM_NAMES", pool)
        mgr = LobbyRoomManager()

        rooms = [mgr.create_room(f"room-{i}") for i in range(len(pool))]
        assert {room.name for room in rooms} == set(pool)

        overflow = mgr.create_room("room-overflow")
        assert overflow.name in pool


class TestJoinRoom:
    def test_room_manager_join_room__when_first_player__should_assign_seat_zero_and_ownership(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")

        result = _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        assert result is mgr.get_room("room-1")
        assert result.seat_of("conn-1") == 0
        assert result.is_host("conn-1") is True

    def test_room_manager_join_room__when_second_player__should_take_seat_one(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")

        room = _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        assert room.seat_of("conn-2") == 1
        assert room.is_host("conn-2") is False

    def test_room_manager_join_room__when_seat_freed__should_fill_first_open_seat(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-0", user_id="u0", username="P0")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="u1", username="P1")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="u2", username="P2")

        mgr.leave_room("room-1", "conn-1")
        _join(mgr, room_id="room-1", connection_id="conn-3", user_id="u3", username="P3")
        room = mgr.get_room("room-1")
        assert room.seat_of("conn-3") == 1

    def test_room_manager_join_room__when_room_missing__should_return_room_not_found(self):
        mgr = LobbyRoomManager()
        result = _join(mgr, room_id="no-room", connection_id="conn-1", user_id="user-1", username="Alice")
        assert result == "room_not_found"

    def test_room_manager_join_room__when_room_full__should_return_room_full(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        for i in range(4):
            _join(mgr, room_id="room-1", connection_id=f"conn-{i}", user_id=f"user-{i}", username=f"P{i}")

        result = _join(mgr, room_id="room-1", connection_id="conn-5", user_id="user-5", username="P5")
        assert result == "room_full"

    def test_room_manager_join_room__when_occupancy_reports_a_conflict__should_return_it_without_seating(self):
        mgr = LobbyRoomManager(
            find_conflict=lambda user_id, _room_id: "already_in_standby" if user_id == "standby-bot" else None
        )
        room = mgr.create_room("room-1")

        result = _join(mgr, room_id="room-1", connection_id="conn-1", user_id="standby-bot", username="ai-standby")
        assert result == "already_in_standby"
        assert room.is_empty

    def test_room_manager_join_room__when_room_transitioning__should_refuse_even_a_seated_users_takeover(self):
        mgr = LobbyRoomManager()
        room = mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        room.transitioning = True

        assert _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob") == (
            "room_transitioning"
        )
        assert _join(mgr, room_id="room-1", connection_id="conn-1b", user_id="user-1", username="Alice") == (
            "room_transitioning"
        )
        assert _seated_connections(room) == ["conn-1", None, None, None]

    def test_room_manager_join_room__when_user_rejoins_a_full_room__should_take_over_seat_readiness_and_host_order(
        self,
    ):
        mgr = LobbyRoomManager()
        room = mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="host", user_id="u0", username="P0")
        _join(mgr, room_id="room-1", connection_id="leaver", user_id="u1", username="P1")
        _join(mgr, room_id="room-1", connection_id="old", user_id="u2", username="P2")
        _join(mgr, room_id="room-1", connection_id="last", user_id="u3", username="P3")
        mgr.set_ready("room-1", "old", ready=True)
        mgr.leave_room("room-1", "leaver")
        _join(mgr, room_id="room-1", connection_id="later", user_id="u4", username="P4")
        new_player = make_player(connection_id="new", user_id="u2", username="P2")

        join = mgr.join_room(room_id="room-1", player=new_player)
        assert not isinstance(join, str)
        assert join.displaced is not None
        assert join.displaced.connection_id == "old"
        assert _seated_connections(room) == ["host", "later", "new", "last"]
        assert room.member("new").ready is True
        assert mgr.leave_room("room-1", "old") is False

        mgr.leave_room("room-1", "host")
        assert _host_connection(room) == "new"

    def test_room_manager_join_room__when_owner_alone__should_report_can_start(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")

        room = _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        assert room.can_start is True

    def test_room_manager_join_room__when_min_human_players_unmet__should_report_cannot_start(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1", min_human_players=4)

        room = _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        assert room.can_start is False


class TestMinHumanPlayers:
    def test_room_manager_can_start__when_min_human_players_reached__should_become_true(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1", min_human_players=4)

        # Join 3 players — can_start stays False
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        mgr.set_ready("room-1", "conn-2", ready=True)
        _join(mgr, room_id="room-1", connection_id="conn-3", user_id="user-3", username="Carol")
        mgr.set_ready("room-1", "conn-3", ready=True)
        room = mgr.get_room("room-1")
        assert room.can_start is False

        # 4th player joins and readies — can_start becomes True
        _join(mgr, room_id="room-1", connection_id="conn-4", user_id="user-4", username="Dave")
        mgr.set_ready("room-1", "conn-4", ready=True)
        assert room.can_start is True

    def test_room_manager_can_start__when_player_not_ready__should_stay_false(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1", min_human_players=2)

        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        # Bob is not ready
        room = mgr.get_room("room-1")
        assert room.can_start is False

    def test_room_manager_start_game__when_min_human_players_unmet__should_return_not_all_ready(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1", min_human_players=2)
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")

        # Only 1 of 2 required humans
        result = mgr.start_game("room-1", "conn-1")
        assert result == "not_all_ready"


class TestLeaveRoom:
    def test_room_manager_leave_room__should_free_only_leavers_seat(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")

        mgr.leave_room("room-1", "conn-1")
        room = mgr.get_room("room-1")
        assert room is not None
        assert _seated_connections(room) == [None, "conn-2", None, None]

    def test_room_manager_leave_room__when_last_player__should_remove_room(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")

        mgr.leave_room("room-1", "conn-1")
        assert mgr.get_room("room-1") is None

    def test_room_manager_leave_room__when_not_in_room__should_return_false(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")

        assert mgr.leave_room("room-1", "conn-none") is False

    def test_room_manager_leave_room__when_host_leaves__should_transfer_host(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        _join(mgr, room_id="room-1", connection_id="older", user_id="user-3", username="Carol")
        mgr.leave_room("room-1", "conn-2")
        _join(mgr, room_id="room-1", connection_id="later", user_id="user-4", username="Dave")
        room = mgr.get_room("room-1")
        assert _host_connection(room) == "conn-1"
        assert _seated_connections(room) == ["conn-1", "later", "older", None]

        mgr.leave_room("room-1", "conn-1")
        assert _host_connection(room) == "older"

    def test_room_manager_leave_room__when_transitioning__should_hold_seat_until_start_fails(self):
        mgr = LobbyRoomManager()
        room = mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        mgr.set_ready("room-1", "conn-2", ready=True)
        mgr.start_game("room-1", "conn-1")

        mgr.leave_room("room-1", "conn-2")
        assert _seated_connections(room) == ["conn-1", "conn-2", None, None]
        assert room.member("conn-2").departed is True

        mgr.clear_transitioning("room-1")
        assert _seated_connections(room) == ["conn-1", None, None, None]
        assert room.member_of_user("user-2") is None


class TestSetReady:
    def test_room_manager_set_ready__when_all_ready__should_return_can_start(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")

        result = mgr.set_ready("room-1", "conn-2", ready=True)
        assert result is mgr.get_room("room-1")
        assert result.can_start is True

    def test_room_manager_set_ready__when_another_player_not_ready__should_return_cannot_start(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        _join(mgr, room_id="room-1", connection_id="conn-3", user_id="user-3", username="Carol")

        result = mgr.set_ready("room-1", "conn-2", ready=True)
        assert result.can_start is False

    def test_room_manager_set_ready__should_not_set_transitioning(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")

        mgr.set_ready("room-1", "conn-2", ready=True)
        room = mgr.get_room("room-1")
        assert room.transitioning is False

    def test_room_manager_set_ready__when_owner__should_return_owner_cannot_ready(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")

        result = mgr.set_ready("room-1", "conn-1", ready=True)
        assert result == "owner_cannot_ready"

    def test_room_manager_set_ready__when_not_in_room__should_return_not_in_room(self):
        mgr = LobbyRoomManager()
        result = mgr.set_ready("room-1", "conn-none", ready=True)
        assert result == "not_in_room"

    def test_room_manager_set_ready__when_room_transitioning__should_return_room_transitioning(self):
        mgr = LobbyRoomManager()
        room = mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        room.transitioning = True

        result = mgr.set_ready("room-1", "conn-2", ready=True)
        assert result == "room_transitioning"

    def test_room_manager_set_ready__when_room_removed__should_return_not_in_room(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        mgr._rooms.pop("room-1")

        result = mgr.set_ready("room-1", "conn-2", ready=True)
        assert result == "not_in_room"

    def test_room_manager_set_ready__when_player_removed__should_return_not_in_room(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        mgr.leave_room("room-1", "conn-2")

        result = mgr.set_ready("room-1", "conn-2", ready=True)
        assert result == "not_in_room"


class TestStartGame:
    def test_room_manager_start_game__when_owner__should_start_and_set_transitioning(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")

        # Owner alone with default min_human_players=1 — can_start is True
        result = mgr.start_game("room-1", "conn-1")
        assert result is None
        room = mgr.get_room("room-1")
        assert room.transitioning is True

    def test_room_manager_start_game__when_not_owner__should_return_not_owner(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        mgr.set_ready("room-1", "conn-2", ready=True)

        result = mgr.start_game("room-1", "conn-2")
        assert result == "not_owner"

    def test_room_manager_start_game__when_player_not_ready__should_return_not_all_ready(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        # Bob is not ready

        result = mgr.start_game("room-1", "conn-1")
        assert result == "not_all_ready"

    def test_room_manager_start_game__when_not_in_room__should_return_not_in_room(self):
        mgr = LobbyRoomManager()
        result = mgr.start_game("room-1", "conn-none")
        assert result == "not_in_room"

    def test_room_manager_start_game__when_room_transitioning__should_return_room_transitioning(self):
        mgr = LobbyRoomManager()
        room = mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        room.transitioning = True

        result = mgr.start_game("room-1", "conn-1")
        assert result == "room_transitioning"

    def test_room_manager_start_game__when_all_humans_ready__should_fill_remaining_seats_with_bots(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        _join(mgr, room_id="room-1", connection_id="conn-3", user_id="user-3", username="Carol")
        mgr.set_ready("room-1", "conn-2", ready=True)
        mgr.set_ready("room-1", "conn-3", ready=True)

        result = mgr.start_game("room-1", "conn-1")
        assert result is None
        room = mgr.get_room("room-1")
        assert room.transitioning is True
        assert room.num_ai_players == 1  # 3 humans, 1 bot

    def test_room_manager_start_game__when_room_removed__should_return_not_in_room(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        mgr._rooms.pop("room-1")

        result = mgr.start_game("room-1", "conn-1")
        assert result == "not_in_room"


class TestKickPlayer:
    def test_room_manager_kick_player__when_owner_kicks_a_held_seat__should_free_it_and_refuse_the_users_rejoin(self):
        mgr = LobbyRoomManager()
        room = mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        assert mgr.hold_seat("room-1", "conn-2")

        kick = mgr.kick_player("room-1", "conn-1", username="Bob")
        assert not isinstance(kick, str)
        assert kick.kicked.connection_id == "conn-2"
        assert _seated_connections(room) == ["conn-1", None, None, None]

        rejoin = _join(mgr, room_id="room-1", connection_id="conn-3", user_id="user-2", username="Robert")
        assert rejoin == "kicked_from_room"
        assert _join(mgr, room_id="room-1", connection_id="conn-4", user_id="user-3", username="Carol") is room
        assert _seated_connections(room) == ["conn-1", "conn-4", None, None]

    def test_room_manager_kick_player__when_not_owner__should_return_not_owner_and_keep_everyone(self):
        mgr = LobbyRoomManager()
        room = mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")

        assert mgr.kick_player("room-1", "conn-2", username="Owner") == "not_owner"
        assert _seated_connections(room) == ["conn-1", "conn-2", None, None]

    def test_room_manager_kick_player__when_owner_names_themself__should_return_invalid_kick_target(self):
        mgr = LobbyRoomManager()
        room = mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")

        assert mgr.kick_player("room-1", "conn-1", username="Owner") == "invalid_kick_target"
        assert _seated_connections(room) == ["conn-1", None, None, None]

    def test_room_manager_kick_player__when_room_transitioning__should_kick_nobody(self):
        mgr = LobbyRoomManager()
        room = mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        mgr.set_ready("room-1", "conn-2", ready=True)
        mgr.start_game("room-1", "conn-1")

        assert mgr.kick_player("room-1", "conn-1", username="Bob") == "room_transitioning"
        assert _seated_connections(room) == ["conn-1", "conn-2", None, None]


class TestClearTransitioning:
    def test_room_manager_clear_transitioning__should_reset_transitioning_and_ready(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Owner")
        _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-2", username="Bob")
        mgr.set_ready("room-1", "conn-2", ready=True)

        mgr.start_game("room-1", "conn-1")
        room = mgr.get_room("room-1")
        assert room.transitioning is True

        mgr.clear_transitioning("room-1")
        assert room.transitioning is False
        assert room.member("conn-2").ready is False

    def test_room_manager_clear_transitioning__when_host_and_guest_left_through_the_manager__should_drop_room(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="host", user_id="user-1", username="Alice")
        _join(mgr, room_id="room-1", connection_id="guest", user_id="user-2", username="Bob")
        mgr.set_ready("room-1", "guest", ready=True)
        mgr.start_game("room-1", "host")
        mgr.leave_room("room-1", "guest")
        mgr.leave_room("room-1", "host")
        assert mgr.get_room("room-1") is not None

        mgr.clear_transitioning("room-1")
        assert mgr.get_room("room-1") is None

    def test_room_manager_clear_transitioning__when_room_missing__should_not_raise(self):
        mgr = LobbyRoomManager()
        mgr.clear_transitioning("nonexistent")


class TestGetRoomsInfo:
    def test_room_manager_get_rooms_info__should_describe_room(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")

        info = mgr.get_rooms_info()
        assert len(info) == 1
        assert info[0]["room_id"] == "room-1"
        assert info[0]["player_count"] == 1
        assert info[0]["num_ai_players"] == 3
        assert len(info[0]["players"]) == 4  # always 4 seat entries

    def test_room_manager_get_rooms_info__when_room_transitioning__should_exclude_it(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        mgr.create_room("room-2")
        room1 = mgr.get_room("room-1")
        assert room1 is not None
        room1.transitioning = True

        info = mgr.get_rooms_info()
        assert len(info) == 1
        assert info[0]["room_id"] == "room-2"


class TestRemoveRoom:
    def test_room_manager_remove_room__should_delete_room(self):
        mgr = LobbyRoomManager()
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")

        mgr.remove_room("room-1")
        assert mgr.get_room("room-1") is None


class TestRoomReaper:
    def test_room_manager_reaper__when_rooms_outlive_the_ttl__should_remove_only_the_unjoined_ones(self):
        mgr = LobbyRoomManager(unclaimed_room_ttl_seconds=0)
        mgr.create_room("unjoined")
        mgr.create_room("waiting")
        player = make_player(connection_id="conn-1", user_id="user-1", username="Alice")
        mgr.join_room(room_id="waiting", player=player)

        mgr._reap()
        assert mgr.get_room("unjoined") is None
        assert mgr.get_room("waiting") is not None
        player.connection.close.assert_not_called()

    def test_room_manager_reaper__when_joined_rooms_were_created_over_an_hour_ago__should_expire_all_but_the_starting(
        self,
    ):
        expired: list[str] = []
        mgr = LobbyRoomManager(announce_expiry=lambda room: expired.append(room.room_id))
        rooms = {room_id: mgr.create_room(room_id) for room_id in ("old", "starting", "fresh")}
        for index, room_id in enumerate(rooms):
            _join(mgr, room_id=room_id, connection_id=f"conn-{index}", user_id=f"user-{index}", username=f"P{index}")
        rooms["old"].created_at -= 3601
        rooms["starting"].created_at -= 3601
        rooms["starting"].transitioning = True
        rooms["fresh"].created_at -= 3599

        mgr._reap()
        assert [room_id for room_id in rooms if mgr.get_room(room_id) is not None] == ["starting", "fresh"]
        assert expired == ["old"]

    def test_room_manager_hold_seat__when_user_reconnects__should_keep_the_seat_past_the_grace(self):
        mgr = LobbyRoomManager(seat_grace_seconds=0)
        mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        assert mgr.hold_seat("room-1", "conn-1")

        room = _join(mgr, room_id="room-1", connection_id="conn-2", user_id="user-1", username="Alice")
        mgr._reap()
        assert _seated_connections(room) == ["conn-2", None, None, None]

    def test_room_manager_hold_seat__when_room_transitioning__should_hold_nothing(self):
        mgr = LobbyRoomManager()
        room = mgr.create_room("room-1")
        _join(mgr, room_id="room-1", connection_id="conn-1", user_id="user-1", username="Alice")
        room.transitioning = True

        assert not mgr.hold_seat("room-1", "conn-1")
        assert room.members[0].disconnected_at is None

    @pytest.mark.asyncio
    async def test_room_manager_reaper__when_started_and_stopped__should_manage_task(self):
        mgr = LobbyRoomManager()
        mgr.start_reaper()
        assert mgr._reaper_task is not None

        await mgr.stop_reaper()
        assert mgr._reaper_task is None

    @pytest.mark.asyncio
    async def test_room_manager_reaper__when_started_twice__should_keep_first_task(self):
        mgr = LobbyRoomManager()
        mgr.start_reaper()
        first_task = mgr._reaper_task

        mgr.start_reaper()
        assert mgr._reaper_task is first_task

        await mgr.stop_reaper()

    async def test_room_manager_reaper__when_a_tick_raises__should_log_and_keep_reaping(self, monkeypatch, caplog):
        mgr = LobbyRoomManager(reaper_interval_seconds=0)
        second_tick = asyncio.Event()
        tick_count = 0

        def failing_first_tick():
            nonlocal tick_count
            tick_count += 1
            if tick_count == 1:
                raise RuntimeError("tick failed")

            second_tick.set()

        monkeypatch.setattr(mgr, "_reap", failing_first_tick)
        mgr.start_reaper()
        await asyncio.wait_for(second_tick.wait(), timeout=1)
        await mgr.stop_reaper()

        assert "room reaper tick failed" in caplog.text
