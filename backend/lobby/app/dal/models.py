from dataclasses import dataclass
from datetime import datetime
from enum import IntEnum, StrEnum
from statistics import fmean
from typing import TYPE_CHECKING, Self

from pydantic import BaseModel, Field, model_validator

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence


class PlayedGameStanding(BaseModel, frozen=True):
    """
    Per-player info, populated at game start and enriched with scores at game end.
    """

    name: str  # player name (human or AI)
    seat: int
    user_id: str = ""  # user UUID (empty for AI players)
    score: int | None = None  # raw score at game end (e.g. 35000); None while in progress
    final_score: int | None = None
    """
    Uma/oka-adjusted score in tenths (e.g. +304 for +30.4); None while in progress.
    """

    place: int | None = None
    """
    Place at game end from 1, shared by tied players where the rules split ties; None while in progress and for a game
    recorded before places were.
    """


class GameEndReason(StrEnum):
    """
    Why a played game ended: played to the end, abandoned, or failed on a server error.

    ABANDONED means nobody stayed to play, not that a player is at fault: the last connected participant left a game
    still playing (a reload in a solo game, or a graceful stop closing the sockets), a room game had no human connected
    for the game server's humanless timeout (5 minutes) while its bots played on, or the pending timeout found nobody
    connected (that game never started, so it records no finish).
    """

    COMPLETED = "completed"
    ABANDONED = "abandoned"
    ERROR = "error"


class PlayedGame(BaseModel, frozen=True):
    """
    Record of a played game persisted to storage.
    """

    game_id: str
    started_at: datetime
    ended_at: datetime | None = None
    end_reason: GameEndReason | None = None
    game_type: str = ""  # "hanchan" | "tonpusen" (from GameSettings.game_type)
    num_rounds_played: int | None = None  # total rounds played (only set at game end)
    # at start: seat order with names/seats/user_ids; at end: placement order with scores
    standings: list[PlayedGameStanding] = Field(default_factory=list)


type GameTiming = tuple[GameEndReason | None, datetime, datetime | None]


def nearest_rank_percentile(sorted_values: Sequence[float], percent: int) -> float:
    """
    Return the nearest-rank percentile of ascending values: the ``ceil(percent / 100 * n)``-th smallest, at least the
    first.
    """
    rank = max(-(-percent * len(sorted_values) // 100), 1)
    return sorted_values[rank - 1]


@dataclass(frozen=True)
class GameHistoryFilter:
    """
    Which completed games a history page lists; a field left None does not filter.

    `player_user_id` keeps the games that user played, `player_name` those with a player whose name holds it in any case
    (is it, with `player_name_exact`), and `tournament_only` the games started for a tournament.
    """

    player_user_id: str | None = None
    player_name: str | None = None
    player_name_exact: bool = False
    game_type: str | None = None
    tournament_only: bool = False


class DurationStats(BaseModel, frozen=True):
    mean_seconds: float
    median_seconds: float
    p90_seconds: float


class GamesSummary(BaseModel, frozen=True):
    """
    Counts of a cohort of games by how each ended, a game with no end being unfinished, and the completed games'
    durations, None when the cohort has no completed game.
    """

    started: int
    completed: int
    abandoned: int
    error: int
    unfinished: int
    completed_durations: DurationStats | None

    @classmethod
    def from_timings(cls, timings: Iterable[GameTiming]) -> Self:
        """
        Summarize games given as (end reason, start, end); a game without an end never counts as completed.
        """
        started = 0
        unfinished = 0
        ended_by_reason: dict[GameEndReason, int] = dict.fromkeys(GameEndReason, 0)
        durations: list[float] = []
        for end_reason, started_at, ended_at in timings:
            started += 1
            if ended_at is None:
                unfinished += 1
                continue

            if end_reason is not None:
                ended_by_reason[end_reason] += 1

            if end_reason == GameEndReason.COMPLETED:
                durations.append((ended_at - started_at).total_seconds())

        durations.sort()
        completed_durations = None
        if durations:
            completed_durations = DurationStats(
                mean_seconds=fmean(durations),
                median_seconds=nearest_rank_percentile(durations, 50),
                p90_seconds=nearest_rank_percentile(durations, 90),
            )

        return cls(
            started=started,
            completed=ended_by_reason[GameEndReason.COMPLETED],
            abandoned=ended_by_reason[GameEndReason.ABANDONED],
            error=ended_by_reason[GameEndReason.ERROR],
            unfinished=unfinished,
            completed_durations=completed_durations,
        )


class AccountType(StrEnum):
    HUMAN = "human"
    BOT = "bot"


class Character(IntEnum):
    """
    The character an account plays as, which voices its calls; an account without one plays the default, YUKI.

    The ids are the game server's character catalogue (``CHARACTER`` on the wire), each member named for its catalogue
    name; they are stored on accounts, so an id is never reused.
    """

    YUKI = 1
    HIROSHI = 2


class Player(BaseModel, frozen=True):
    """
    Player account stored in the player repository.

    Humans carry a bcrypt `password_hash` and, once they issue an API token on the settings page, a SHA-256
    `api_key_hash`; bots carry the "!" sentinel as `password_hash` and always an `api_key_hash`.
    """

    user_id: str
    username: str
    password_hash: str
    account_type: AccountType = AccountType.HUMAN
    api_key_hash: str | None = None
    is_admin: bool = False
    character: Character | None = None

    @model_validator(mode="after")
    def _validate_account_fields(self) -> Self:
        if self.account_type == AccountType.HUMAN and not self.password_hash:
            raise ValueError("Human accounts must have a password hash")

        if self.account_type == AccountType.BOT and not self.api_key_hash:
            raise ValueError("Bot accounts must have an api_key_hash")

        return self


class AuthSession(BaseModel, frozen=True):
    """
    A lobby session stored in the session repository, keyed by the SHA-256 hash of its cookie token.

    The raw token lives only in the browser cookie. Times are epoch seconds.
    """

    token_hash: str
    user_id: str
    username: str
    is_guest: bool
    created_at: float
    expires_at: float


class Tournament(BaseModel, frozen=True):
    """
    A tournament stored in the tournament repository; its owner is the account that created it.

    `created_at` and `finished_at` are epoch seconds; `finished_at` is None until the owner finishes it.
    """

    id: str
    name: str
    owner_user_id: str
    created_at: float
    finished_at: float | None = None


class TournamentGameCounts(BaseModel, frozen=True):
    """
    How many of a tournament's games are still playing and how many have finished.
    """

    playing: int
    finished: int


class TournamentGame(BaseModel, frozen=True):
    """
    A game started for a tournament: its players East to North, and its finish once the game has one.

    `created_at` and `ended_at` are epoch seconds; `result` holds the final standings.
    """

    game_id: str
    tournament_id: str
    players: list[str]
    created_at: float
    ended_at: float | None = None
    end_reason: GameEndReason | None = None
    result: list[PlayedGameStanding] | None = None


class HistoryGame(BaseModel, frozen=True):
    """
    A completed game as the history lists it, with the tournament it was played for, if any.
    """

    game: PlayedGame
    tournament: Tournament | None = None


class HistoryPage(BaseModel, frozen=True):
    """
    One page of the history, newest first: `total` counts every game the filter matches, `has_more` says whether any is
    older than the page's last.
    """

    games: list[HistoryGame]
    total: int
    has_more: bool


class PlayerStats(BaseModel, frozen=True):
    """
    One account's stat counters over its completed games of one ``game_type``, as the game server stores them.

    The game server omits zero counters, so every counter defaults to zero.
    """

    game_type: str
    places: list[int] = Field(default_factory=lambda: [0, 0, 0, 0])
    final_score_tenths: int = 0
    negative: int = 0
    tobi: int = 0
    rounds: int = 0
    wins_riichi: int = 0
    wins_open: int = 0
    wins_dama: int = 0
    tsumo: int = 0
    deal_ins: int = 0
    riichi: int = 0
    called: int = 0
    win_points: int = 0
    win_turns: int = 0
    max_dealer_repeats: int = 0
    yaku: dict[int, int] = Field(default_factory=dict)
    exhaustive_draws: int = 0
    tenpai_at_draw: int = 0
    deal_in_points: int = 0
    riichi_deal_ins: int = 0
    called_deal_ins: int = 0
    score_delta: int = 0
    win_limits: dict[str, int] = Field(default_factory=dict)
    win_han: int = 0
    dealer_rounds: int = 0
    dealer_wins: int = 0
    riichi_chasing: int = 0
    riichi_chased: int = 0
    riichi_turns: int = 0
    wins_uradora: int = 0
    riichi_multi_wait: int = 0
    riichi_furiten: int = 0


class NamedPlayerStats(BaseModel, frozen=True):
    """
    One account's stat counters of one game type, with the account's username and whether it is a bot.
    """

    username: str
    is_bot: bool
    stats: PlayerStats


class PlayerStatsCard(BaseModel, frozen=True):
    """
    One account's stat counters, one per game type it completed a counted game of, under its username.
    """

    username: str
    is_bot: bool
    categories: list[PlayerStats]
