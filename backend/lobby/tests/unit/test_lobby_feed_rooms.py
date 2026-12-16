from __future__ import annotations

import asyncio
import json
from typing import TYPE_CHECKING

from app.lobby_feed.rooms import OpenRoomsFeed
from app.rooms.manager import LobbyRoomManager
from tests.conftest import make_player

if TYPE_CHECKING:
    from app.players import LobbyPlayer


def _seating() -> tuple[LobbyRoomManager, OpenRoomsFeed]:
    def mark_changed() -> None:
        feed.mark_changed()

    manager = LobbyRoomManager(on_rooms_changed=mark_changed)
    feed = OpenRoomsFeed(describe_rooms=manager.get_rooms_info, find_user_room=manager.find_user_room)
    return manager, feed


def _join(manager: LobbyRoomManager, *, room_id: str, connection_id: str, user_id: str) -> None:
    join = manager.join_room(
        room_id=room_id, player=make_player(connection_id=connection_id, user_id=user_id, username=user_id)
    )
    assert not isinstance(join, str), join


def _watch(feed: OpenRoomsFeed, user_id: str) -> LobbyPlayer:
    watcher = make_player(connection_id=f"lobby-{user_id}", user_id=user_id, username=user_id)
    feed.watch(watcher)
    return watcher


def _received(watcher: LobbyPlayer) -> list[tuple[dict[str, list[str]], str | None]]:
    messages = [json.loads(call.args[0]) for call in watcher.connection.send_text.call_args_list]
    assert {message["type"] for message in messages} == {"rooms"}
    return [
        (
            {room["room_id"]: [p["name"] for p in room["players"] if not p["is_bot"]] for room in message["rooms"]},
            message["my_room"],
        )
        for message in messages
    ]


async def test_open_rooms_feed__when_a_join_releases_a_held_seat_elsewhere__should_push_the_user_at_one_table():
    manager, feed = _seating()
    manager.create_room("room-a")
    manager.create_room("room-b")
    _join(manager, room_id="room-a", connection_id="a-1", user_id="alice")
    manager.hold_seat("room-a", "a-1")
    alice = _watch(feed, "alice")

    _join(manager, room_id="room-b", connection_id="b-1", user_id="alice")
    manager.release_held_seat("alice")
    await asyncio.sleep(0)

    assert _received(alice) == [
        ({"room-a": ["alice"], "room-b": []}, "room-a"),
        ({"room-b": ["alice"]}, "room-b"),
    ]


async def test_open_rooms_feed__when_a_start_fails_then_succeeds__should_push_each_watcher_only_its_own_changes():
    manager, feed = _seating()
    manager.create_room("room-1")
    _join(manager, room_id="room-1", connection_id="t-1", user_id="alice")
    alice = _watch(feed, "alice")
    carol = _watch(feed, "carol")

    for step in (
        lambda: manager.start_game("room-1", "t-1"),
        lambda: manager.clear_transitioning("room-1"),
        lambda: manager.start_game("room-1", "t-1"),
        lambda: manager.remove_room("room-1"),
    ):
        step()
        await asyncio.sleep(0)

    listed = {"room-1": ["alice"]}
    assert _received(alice) == [(listed, "room-1"), ({}, "room-1"), (listed, "room-1"), ({}, "room-1"), ({}, None)]
    assert _received(carol) == [(listed, None), ({}, None), (listed, None), ({}, None)]
