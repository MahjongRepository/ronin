from __future__ import annotations

from abc import ABC, abstractmethod
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from datetime import datetime

    from app.dal.models import (
        GameHistoryFilter,
        GamesSummary,
        HistoryPage,
        NamedPlayerStats,
        PlayedGame,
        PlayerStats,
        PlayerStatsCard,
    )


class GameRepository(ABC):
    """
    Abstract interface for played game persistence.

    The two writes are posted: they return at once, run in call order, and a failure is logged, never raised, so a
    game never waits on its own record.
    """

    @abstractmethod
    def create_game(self, game: PlayedGame) -> None:
        """
        Record a game's start; a game already recorded keeps its row.
        """

    @abstractmethod
    def finish_game(self, game: PlayedGame) -> None:
        """
        Record a finished game whole, with or without its start row; a game already finished keeps its first finish.
        """

    @abstractmethod
    async def get_completed_games(
        self, history_filter: GameHistoryFilter, *, before_game_id: str | None, limit: int
    ) -> HistoryPage:
        """
        Return up to ``limit`` completed games the filter matches, newest first, started before ``before_game_id`` when
        one is given; a game id that names no recorded game leaves the page empty.
        """

    @abstractmethod
    async def get_game(self, game_id: str) -> PlayedGame | None:
        """
        Return the recorded game with this id, or None when none is recorded.
        """

    @abstractmethod
    async def get_games_summary(self, *, since: datetime) -> GamesSummary:
        """
        Summarize the games started at or after ``since``, a UTC-aware datetime.
        """

    @abstractmethod
    async def get_player_stats(self, user_id: str) -> list[PlayerStats]:
        """
        Return the user's stat counters, one per game type they completed a counted game of, in no set order.
        """

    @abstractmethod
    async def get_player_stats_card(self, username: str) -> PlayerStatsCard | None:
        """
        Return the stat counters of the account named username (case-insensitive), or None when no account has it.
        """

    @abstractmethod
    async def get_all_player_stats(self) -> list[NamedPlayerStats]:
        """
        Return every account's stat counters, one per account and game type, in no set order.
        """
