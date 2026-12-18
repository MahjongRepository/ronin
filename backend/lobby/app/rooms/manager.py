from __future__ import annotations

import asyncio
import dataclasses
import time
import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

import structlog

from app.rooms.models import LobbyRoom
from app.rooms.names import pick_room_name
from app.tasks import cancel_and_wait

if TYPE_CHECKING:
    from collections.abc import Callable

    from app.players import LobbyPlayer
    from app.rooms.models import RoomMember, RoomSettings

logger = structlog.get_logger()

KICKED_FROM_ROOM = "kicked_from_room"


def _no_conflict(_user_id: str, _room_id: str) -> str | None:
    return None


def _announce_nothing(_room: LobbyRoom, *, player: LobbyPlayer, was_host: bool) -> None:
    pass


def _announce_no_expiry(_room: LobbyRoom) -> None:
    pass


def _report_nothing() -> None:
    pass


@dataclass(frozen=True)
class RoomJoin:
    """
    A join that seated its player: ``displaced`` is the connection whose seat it took over, or None for a new seat.
    """

    room: LobbyRoom
    displaced: LobbyPlayer | None = None


@dataclass(frozen=True)
class RoomKick:
    """
    A kick that removed ``kicked`` from ``room``, which still holds its owner.
    """

    room: LobbyRoom
    kicked: LobbyPlayer


@dataclass(frozen=True)
class RoomGame:
    """
    A custom table's started game: its humans, the room's intended listing and settings, and its one follow room.

    ``follow_room_id`` is None until the first Confirm opens the follow room; ``created_at`` is monotonic seconds.
    """

    human_user_ids: frozenset[str]
    listed: bool
    settings: RoomSettings
    follow_room_id: str | None = None
    created_at: float = field(default_factory=time.monotonic)


class LobbyRoomManager:
    """
    Manages pre-game rooms on the lobby server.

    State management: the WebSocket handler calls the manager and sends the responses. ``create_app()`` injects the
    links to the rest of the lobby. ``find_conflict`` is the occupancy rule (``app.occupancy``): given a user and a
    room, it returns why the user cannot be seated there (seated in another room, or standing by), or None, which also
    admits a user already seated in that room to take their seat over.
    ``announce_departure`` is the rooms handler's announcement of a released seat, which the reaper makes when a held
    seat's grace runs out, and ``announce_expiry`` its notice to the players of a room the reaper closed.
    ``on_rooms_changed`` hears every change of the listed rooms or of who is seated in them (``app.lobby_feed``); it
    must not call back into the manager, since it runs inside the manager's step.

    A custom table's started game is remembered for ``room_game_ttl_seconds``, so its humans' Confirm on the end screen
    finds one follow room with the same settings (``find_or_open_follow_room``). The follow room stays off the lobby's
    list until every remembered human is seated at once or ``follow_room_hold_seconds`` pass, whichever comes first.
    """

    def __init__(  # noqa: PLR0913
        self,
        *,
        unclaimed_room_ttl_seconds: float = 300,
        room_ttl_seconds: float = 3600,
        seat_grace_seconds: float = 300,
        reaper_interval_seconds: float = 30,
        follow_room_hold_seconds: float = 30.0,
        room_game_ttl_seconds: float = 86400,
        find_conflict: Callable[[str, str], str | None] = _no_conflict,
        announce_departure: Callable[..., None] = _announce_nothing,
        announce_expiry: Callable[[LobbyRoom], None] = _announce_no_expiry,
        on_rooms_changed: Callable[[], None] = _report_nothing,
    ) -> None:
        self._find_conflict = find_conflict
        self._on_rooms_changed = on_rooms_changed
        self._announce_departure = announce_departure
        self._announce_expiry = announce_expiry
        self._rooms: dict[str, LobbyRoom] = {}
        self._unclaimed_room_ttl_seconds = unclaimed_room_ttl_seconds
        self._room_ttl_seconds = room_ttl_seconds
        self._seat_grace_seconds = seat_grace_seconds
        self._reaper_interval_seconds = reaper_interval_seconds
        self._reaper_task: asyncio.Task[None] | None = None
        self._follow_room_hold_seconds = follow_room_hold_seconds
        self._room_game_ttl_seconds = room_game_ttl_seconds
        self._games: dict[str, RoomGame] = {}
        self._hold_timers: dict[str, asyncio.TimerHandle] = {}

    def create_room(
        self,
        room_id: str,
        *,
        min_human_players: int = 1,
        listed: bool = True,
        settings: RoomSettings | None = None,
        hold_for: frozenset[str] = frozenset(),
    ) -> LobbyRoom:
        """
        Create a new room with 4 bot seats, named apart from every open room.
        """
        name = pick_room_name({room.name for room in self._rooms.values()})
        room = LobbyRoom(
            room_id=room_id,
            name=name,
            min_human_players=min_human_players,
            listed=listed,
            settings=settings,
            hold_for=hold_for,
        )
        self._rooms[room_id] = room
        logger.info("room created", room_id=room_id, room_name=name, min_human_players=min_human_players, listed=listed)
        self._on_rooms_changed()
        return room

    def join_room(self, *, room_id: str, player: LobbyPlayer) -> RoomJoin | str:
        """
        Seat the player in the first bot seat of the room, or hand them the seat their user already holds there; return
        the join, or the error string.

        The occupancy rule runs first, so a join that a start handed to its game while the join's playing lookup was in
        flight is refused as ``already_in_game`` (and handed that game) even though the start has since removed or
        reopened the room. A takeover swaps only the member's connection, so the seat, the ready flag and the arrival
        (and with it the ownership order) stay, and it needs no open seat; it ends a hold on the seat. A transitioning
        room refuses every other join, takeovers included: the start has already listed its players, and their tickets
        go to the connections it listed. A user the owner kicked is refused as ``kicked_from_room``. A new seat that
        completes a follow room's held set ends its hold.
        """
        room = self._admit(room_id, player.user_id)
        if isinstance(room, str):
            return room

        member = room.member_of_user(player.user_id)
        if member is not None:
            displaced, member.player = member.player, player
            member.disconnected_at = None
            return RoomJoin(room=room, displaced=displaced)

        seat = room.first_open_seat()
        if seat is None:
            return "room_full"

        room.seat_player(seat, player)
        if room.hold_for and room.hold_for <= {seated.player.user_id for seated in room.members}:
            self._end_hold(room_id)

        self._on_rooms_changed()
        return RoomJoin(room=room)

    def _admit(self, room_id: str, user_id: str) -> LobbyRoom | str:
        """
        Return the room when the occupancy rule, a kick and a start leave the user a way in, else the error string.
        """
        conflict = self._find_conflict(user_id, room_id)
        if conflict is not None:
            return conflict

        room = self._rooms.get(room_id)
        if room is None:
            return "room_not_found"

        if user_id in room.kicked_user_ids:
            return KICKED_FROM_ROOM

        if room.transitioning:
            return "room_transitioning"

        return room

    def remember_game(self, game_id: str, room: LobbyRoom, settings: RoomSettings) -> None:
        """
        Remember a custom table's started game: the humans the game got, the room's intended listing and the settings.
        """
        self._games[game_id] = RoomGame(
            human_user_ids=frozenset(member.player.user_id for member in room.members),
            listed=room.listed,
            settings=settings,
        )

    def find_or_open_follow_room(self, game_id: str, user_id: str) -> str | None:
        """
        Return the id of the remembered game's follow room for one of its humans, opening it on the first call.

        Return None for a game not remembered, a user who did not play it, a user the occupancy rule places elsewhere,
        or a follow room that is gone or cannot admit the user, so a game never gets a second follow room. The new room
        takes the game's listing and settings and is held for its humans; the hold ends when ``join_room`` seats them
        all at once or when its timer fires, which needs the running loop.
        """
        game = self._games.get(game_id)
        if game is None or user_id not in game.human_user_ids:
            return None

        if game.follow_room_id is not None:
            room = self._admit(game.follow_room_id, user_id)
            if isinstance(room, str) or not room.has_seat_for(user_id):
                return None

            return room.room_id

        room_id = str(uuid.uuid4())
        if self._find_conflict(user_id, room_id) is not None:
            return None

        self.create_room(room_id, listed=game.listed, settings=game.settings, hold_for=game.human_user_ids)
        self._games[game_id] = dataclasses.replace(game, follow_room_id=room_id)
        self._hold_timers[room_id] = asyncio.get_running_loop().call_later(
            self._follow_room_hold_seconds, self._end_hold, room_id
        )
        logger.info("follow room opened", room_id=room_id, game_id=game_id)
        return room_id

    def _end_hold(self, room_id: str) -> None:
        """
        End a follow room's hold, so its intended listing applies; a gone room or an ended hold changes nothing.
        """
        timer = self._hold_timers.pop(room_id, None)
        if timer is not None:
            timer.cancel()

        room = self._rooms.get(room_id)
        if room is None or not room.hold_for:
            return

        room.hold_for = frozenset()
        self._on_rooms_changed()

    def leave_room(self, room_id: str, connection_id: str) -> bool:
        """
        Remove a player from the room, restoring their seat to a bot; return False when they were not seated there.

        While the room is transitioning the seat is held instead (the player's ticket is already signed, and the game
        server replaces a human who never connects with AI): no host transfer, and the room stays even when every player
        has left. The transition settles it: ``clear_transitioning`` on failure, ``remove_room`` on success.
        """
        room = self._rooms.get(room_id)
        if room is None:
            return False

        member = room.member(connection_id)
        if member is None:
            return False

        if room.transitioning:
            member.departed = True
            return True

        room.vacate_seat(member)
        if room.is_empty:
            self._rooms.pop(room_id, None)

        self._on_rooms_changed()
        return True

    def hold_seat(self, room_id: str, connection_id: str) -> bool:
        """
        Keep the seat of a player whose connection was lost for ``seat_grace_seconds``; return False when there is none.

        The held member stays seated as it was (ready flag, ownership), so the room waits for its reconnect, which takes
        the seat over, and the reaper releases it once the grace runs out. A transitioning room holds nothing: its leave
        rule already keeps the seat for the game.
        """
        room = self._rooms.get(room_id)
        if room is None or room.transitioning:
            return False

        member = room.member(connection_id)
        if member is None:
            return False

        member.disconnected_at = time.monotonic()
        return True

    def is_seat_held(self, user_id: str) -> bool:
        """
        Check if the user's seat is held for a lost connection, which a join elsewhere may release.
        """
        return self._find_held_seat(user_id) is not None

    def release_held_seat(self, user_id: str) -> None:
        """
        Release the user's seat when it is held for a lost connection, announcing it like a leave.

        A handler calls it right after seating or standing by the user elsewhere: a page that lost its socket could not
        tell the server it left.
        """
        held = self._find_held_seat(user_id)
        if held is not None:
            self._release_seat(*held)

    def set_ready(self, room_id: str, connection_id: str, *, ready: bool) -> LobbyRoom | str:
        """
        Set a player's ready state; return the room, or the error string.

        The owner cannot set ready: they use start_game instead.
        """
        room = self._rooms.get(room_id)
        if room is None:
            return "not_in_room"

        if room.transitioning:
            return "room_transitioning"

        member = room.member(connection_id)
        if member is None:
            return "not_in_room"

        if member is room.host:
            return "owner_cannot_ready"

        member.ready = ready
        return room

    def kick_player(self, room_id: str, connection_id: str, *, username: str) -> RoomKick | str:
        """
        Remove the named player when the room's owner asks, and refuse their user for the room's lifetime; return the
        kick, or the error string.

        The target must be another seated member, a held seat included; a transitioning room kicks nobody, since its
        players' tickets are already signed.
        """
        room = self._rooms.get(room_id)
        if room is None or room.member(connection_id) is None:
            return "not_in_room"

        if room.transitioning:
            return "room_transitioning"

        if not room.is_host(connection_id):
            return "not_owner"

        target = room.member_named(username)
        if target is None or target.player.connection_id == connection_id:
            return "invalid_kick_target"

        room.kicked_user_ids.add(target.player.user_id)
        room.vacate_seat(target)
        self._on_rooms_changed()
        return RoomKick(room=room, kicked=target.player)

    def start_game(self, room_id: str, connection_id: str) -> str | None:
        """
        Mark the room as transitioning when its owner may start it; return the error string, or None on success.

        The caller reads ``num_ai_players`` from the room.
        """
        room = self._rooms.get(room_id)
        if room is None or room.member(connection_id) is None:
            return "not_in_room"

        if room.transitioning:
            return "room_transitioning"

        if not room.is_host(connection_id):
            return "not_owner"

        if not room.can_start:
            return "not_all_ready"

        room.transitioning = True
        self._on_rooms_changed()
        return None

    def clear_transitioning(self, room_id: str) -> None:
        """
        Undo a game start that failed before the game was created.

        Reset the transitioning flag and every ready state, release the seats of players who left during the transition,
        list the room, since it now waits for players like any other, and drop it if none is left. The rooms handler
        never empties a room this way (its host runs the transition and cannot leave during it), so the drop is the
        manager's own rule.
        """
        room = self._rooms.get(room_id)
        if room is None:
            return

        room.transitioning = False
        room.listed = True
        for member in room.members:
            if member.departed:
                room.vacate_seat(member)
            else:
                member.ready = False

        if room.is_empty:
            self._rooms.pop(room_id, None)

        self._on_rooms_changed()

    def get_room(self, room_id: str) -> LobbyRoom | None:
        return self._rooms.get(room_id)

    def open_rooms(self) -> list[LobbyRoom]:
        """
        Return every room not yet removed, transitioning ones included.
        """
        return list(self._rooms.values())

    def get_rooms_info(self) -> list[dict]:
        """
        Return the rooms the lobby page lists, the listed ones neither starting nor held, each seat by its name and
        whether a bot takes it, so a ready toggle changes nothing here.
        """
        return [
            {
                "room_id": room.room_id,
                "name": room.name,
                "player_count": room.player_count,
                "num_ai_players": room.num_ai_players,
                "players": [{"name": p.name, "is_bot": p.is_bot} for p in room.get_player_info()],
            }
            for room in self._rooms.values()
            if room.listed and not room.transitioning and not room.hold_for
        ]

    def find_user_room(self, user_id: str) -> str | None:
        """
        Return the id of the room the user is seated in, or None.
        """
        return next((room.room_id for room in self._rooms.values() if room.member_of_user(user_id) is not None), None)

    def remove_room(self, room_id: str) -> None:
        """
        Remove a room after game starts successfully.
        """
        if self._rooms.pop(room_id, None) is not None:
            self._on_rooms_changed()

    def start_reaper(self) -> None:
        """
        Start the periodic room reaper task.
        """
        if self._reaper_task is not None:
            return

        self._reaper_task = asyncio.create_task(self._reaper_loop())

    async def stop_reaper(self) -> None:
        """
        Cancel the reaper task.
        """
        if self._reaper_task is not None:
            await cancel_and_wait([self._reaper_task])
            self._reaper_task = None

    async def _reaper_loop(self) -> None:
        """
        Periodically reap rooms and held seats; a failed tick is logged and the next one still runs.
        """
        while True:
            await asyncio.sleep(self._reaper_interval_seconds)
            try:
                self._reap()
            except Exception:
                logger.exception("room reaper tick failed")

    def _reap(self) -> None:
        """
        Remove expired rooms, release the held seats whose grace ran out, and forget remembered games past their TTL.

        A room nobody joined expires ``unclaimed_room_ttl_seconds`` after creation, a joined one ``room_ttl_seconds``
        after it, its players told and their sockets closed; a transitioning room never expires. One synchronous pass:
        an announcement is an enqueue on each connection, so no room waits on another room's slow socket, and no join or
        start can interleave with the tick.
        """
        now = time.monotonic()
        self._games = {
            game_id: game
            for game_id, game in self._games.items()
            if now - game.created_at <= self._room_game_ttl_seconds
        }
        for room in list(self._rooms.values()):
            age = now - room.created_at
            if room.is_empty:
                if age > self._unclaimed_room_ttl_seconds:
                    self.remove_room(room.room_id)
                    logger.info("unclaimed room expired", room_id=room.room_id)
            elif room.transitioning:
                continue
            elif age > self._room_ttl_seconds:
                self.remove_room(room.room_id)
                logger.info("room expired", room_id=room.room_id)
                self._announce_expiry(room)
            else:
                for member in room.members:
                    if self._is_hold_expired(member, now):
                        self._release_seat(room, member)

    def _find_held_seat(self, user_id: str) -> tuple[LobbyRoom, RoomMember] | None:
        for room in self._rooms.values():
            member = room.member_of_user(user_id)
            if member is not None and member.disconnected_at is not None and not room.transitioning:
                return room, member

        return None

    def _is_hold_expired(self, member: RoomMember, now: float) -> bool:
        return member.disconnected_at is not None and now - member.disconnected_at > self._seat_grace_seconds

    def _release_seat(self, room: LobbyRoom, member: RoomMember) -> None:
        was_host = room.host is member
        self.leave_room(room.room_id, member.player.connection_id)
        logger.info("held room seat released", room_id=room.room_id, username=member.player.username)
        self._announce_departure(room, player=member.player, was_host=was_host)
