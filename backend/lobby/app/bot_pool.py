from __future__ import annotations

import secrets
from dataclasses import dataclass
from enum import StrEnum
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Mapping

    from app.players import LobbyPlayer


class BotLevel(StrEnum):
    MEDIUM = "medium"
    HARD = "hard"


@dataclass(frozen=True)
class _IdleBot:
    player: LobbyPlayer
    level: BotLevel


def _ignore_counts(_counts: dict[BotLevel, int]) -> None:
    pass


class BotPool:
    """
    Hold the bot accounts standing by for a room's open seats, each at its level: the idle ones, and the claimed ones in
    flight.

    Pure state management, like ``MatchmakingManager``: every method is synchronous, so each runs atomically on the
    event loop. ``find_conflict`` is the occupancy rule ``create_app()`` injects (``Occupancy.find_standby_conflict``),
    and ``on_counts_changed`` is called with the new ``idle_counts()`` whenever a step changed them. A claimed bot
    leaves idle for good; its id stays in flight until ``clear_in_flight``, once its game start settled.
    """

    def __init__(
        self,
        *,
        find_conflict: Callable[[str], str | None],
        on_counts_changed: Callable[[dict[BotLevel, int]], None] = _ignore_counts,
    ) -> None:
        self._find_conflict = find_conflict
        self._on_counts_changed = on_counts_changed
        self._idle: list[_IdleBot] = []
        self._in_flight: set[str] = set()

    def add(self, player: LobbyPlayer, level: BotLevel) -> LobbyPlayer | None:
        """
        Put the bot on standby at its level; return the user's older idle connection it took the entry over from, or
        None.

        Raise ValueError with the occupancy conflict when the user cannot stand by.
        """
        conflict = self._find_conflict(player.user_id)
        if conflict is not None:
            raise ValueError(conflict)

        before = self.idle_counts()
        displaced = None
        for i, idle in enumerate(self._idle):
            if idle.player.user_id == player.user_id:
                displaced = idle.player
                self._idle[i] = _IdleBot(player=player, level=level)
                break
        else:
            self._idle.append(_IdleBot(player=player, level=level))

        self._notify_if_changed(before)
        return displaced

    def remove(self, connection_id: str) -> bool:
        """
        Remove the idle entry this connection holds; return False when it holds none (claimed or taken over).
        """
        for i, idle in enumerate(self._idle):
            if idle.player.connection_id == connection_id:
                before = self.idle_counts()
                del self._idle[i]
                self._notify_if_changed(before)
                return True

        return False

    def claim(self, counts: Mapping[BotLevel, int]) -> list[LobbyPlayer]:
        """
        Take the asked number of idle bots of each level at random and hold them in flight; take none when any level is
        short.
        """
        rng = secrets.SystemRandom()
        claimed: list[_IdleBot] = []
        for level, count in counts.items():
            candidates = [idle for idle in self._idle if idle.level == level]
            if count > len(candidates):
                return []

            claimed.extend(rng.sample(candidates, count))

        if not claimed:
            return []

        before = self.idle_counts()
        claimed_ids = {idle.player.user_id for idle in claimed}
        self._idle = [idle for idle in self._idle if idle.player.user_id not in claimed_ids]
        self._in_flight |= claimed_ids
        self._notify_if_changed(before)
        return [idle.player for idle in claimed]

    def clear_in_flight(self, user_ids: Iterable[str]) -> None:
        """
        Release claimed bots once their game start settled, whether the game was created or not.
        """
        self._in_flight.difference_update(user_ids)

    def idle_counts(self) -> dict[BotLevel, int]:
        """
        Return the number of idle bots at each level, every level included.
        """
        counts = dict.fromkeys(BotLevel, 0)
        for idle in self._idle:
            counts[idle.level] += 1

        return counts

    def is_standing_by(self, user_id: str) -> bool:
        """
        Check if a user is an idle standby bot, not yet claimed.
        """
        return any(idle.player.user_id == user_id for idle in self._idle)

    def is_claimed(self, user_id: str) -> bool:
        """
        Check if a user was claimed for a game that is being created.
        """
        return user_id in self._in_flight

    def _notify_if_changed(self, before: dict[BotLevel, int]) -> None:
        after = self.idle_counts()
        if after != before:
            self._on_counts_changed(after)
