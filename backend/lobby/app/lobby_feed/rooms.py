from __future__ import annotations

import asyncio
import json
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Callable

    from app.players import LobbyPlayer

OPEN_ROOMS = "rooms"


class OpenRoomsFeed:
    """
    The lobby's open rooms, with the room each watcher's user is seated in, pushed to every lobby page that watches
    them.

    The room manager reports each change of its rooms through ``mark_changed``. The changes of one event loop step make
    one push, sent on the next step, so a join that releases the user's held seat elsewhere in the same step never shows
    the user at two tables. A watcher gets the list with its own user's room, and only when either changed since its
    last message; a new watcher gets both at once. Every method is one synchronous step on the event loop, so no lock is
    needed.
    """

    def __init__(
        self,
        *,
        describe_rooms: Callable[[], list[dict]],
        find_user_room: Callable[[str], str | None],
    ) -> None:
        self._describe_rooms = describe_rooms
        self._find_user_room = find_user_room
        self._watchers: dict[str, LobbyPlayer] = {}
        self._last_sent: dict[str, str] = {}
        self._push_scheduled = False

    def watch(self, watcher: LobbyPlayer) -> None:
        """
        Send the watcher the open rooms and its user's room now, and every change of either from now on.
        """
        self._watchers[watcher.connection_id] = watcher
        payload = _encode(self._describe_rooms(), self._find_user_room(watcher.user_id))
        self._send(watcher, payload)

    def unwatch(self, watcher: LobbyPlayer) -> None:
        """
        Stop sending to the watcher.
        """
        self._watchers.pop(watcher.connection_id, None)
        self._last_sent.pop(watcher.connection_id, None)

    def mark_changed(self) -> None:
        """
        Schedule one push of the rooms for the next event loop step; nothing is scheduled while nobody watches.
        """
        if not self._watchers or self._push_scheduled:
            return

        self._push_scheduled = True
        asyncio.get_running_loop().call_soon(self._push)

    def _push(self) -> None:
        self._push_scheduled = False
        rooms = self._describe_rooms()
        payloads: dict[str | None, str] = {}
        for watcher in self._watchers.values():
            my_room = self._find_user_room(watcher.user_id)
            if my_room not in payloads:
                payloads[my_room] = _encode(rooms, my_room)

            self._send(watcher, payloads[my_room])

    def _send(self, watcher: LobbyPlayer, payload: str) -> None:
        if self._last_sent.get(watcher.connection_id) == payload:
            return

        self._last_sent[watcher.connection_id] = payload
        watcher.connection.send_text(payload)


def _encode(rooms: list[dict], my_room: str | None) -> str:
    return json.dumps({"type": OPEN_ROOMS, "rooms": rooms, "my_room": my_room})
