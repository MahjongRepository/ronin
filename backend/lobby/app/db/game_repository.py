import json
from dataclasses import dataclass
from datetime import datetime
from functools import partial
from typing import TYPE_CHECKING

import structlog

from app.dal.game_repository import GameRepository
from app.dal.models import (
    AccountType,
    GameEndReason,
    GameHistoryFilter,
    GamesSummary,
    HistoryGame,
    HistoryPage,
    NamedPlayerStats,
    PlayedGame,
    PlayerStats,
    PlayerStatsCard,
    Tournament,
)

if TYPE_CHECKING:
    import sqlite3

    from app.db.connection import Database

logger = structlog.get_logger()


class SqliteGameRepository(GameRepository):
    """
    SQLite implementation of GameRepository.

    Stores full game snapshots as JSON with indexed columns for queries.
    """

    def __init__(self, db: Database) -> None:
        self._db = db

    def create_game(self, game: PlayedGame) -> None:
        self._db.post_write(partial(_insert_game_start, game=game), operation="create_game", game_id=game.game_id)

    def finish_game(self, game: PlayedGame) -> None:
        self._db.post_write(partial(_upsert_game_finish, game=game), operation="finish_game", game_id=game.game_id)

    async def get_completed_games(
        self, history_filter: GameHistoryFilter, *, before_game_id: str | None, limit: int
    ) -> HistoryPage:
        return await self._db.submit_read(
            partial(_select_completed_games, history_filter=history_filter, before_game_id=before_game_id, limit=limit)
        )

    async def get_game(self, game_id: str) -> PlayedGame | None:
        return await self._db.submit_read(partial(_select_game, game_id=game_id))

    async def get_games_summary(self, *, since: datetime) -> GamesSummary:
        return await self._db.submit_read(partial(_summarize_games_since, since=since))

    async def get_player_stats(self, user_id: str) -> list[PlayerStats]:
        return await self._db.submit_read(partial(_select_player_stats, user_id=user_id))

    async def get_player_stats_card(self, username: str) -> PlayerStatsCard | None:
        return await self._db.submit_read(partial(_select_player_stats_card, username=username))

    async def get_all_player_stats(self) -> list[NamedPlayerStats]:
        return await self._db.submit_read(_select_all_player_stats)


def _game_row(game: PlayedGame) -> tuple[str, str, str | None, str | None, str]:
    return (
        game.game_id,
        game.started_at.isoformat(),
        game.ended_at.isoformat() if game.ended_at else None,
        game.end_reason,
        game.model_dump_json(),
    )


def _insert_game_start(conn: sqlite3.Connection, *, game: PlayedGame) -> None:
    cursor = conn.execute(
        "INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES (?, ?, ?, ?, ?) "
        "ON CONFLICT (id) DO NOTHING",
        _game_row(game),
    )
    if cursor.rowcount == 0:
        logger.warning("game already recorded, ignoring its start", game_id=game.game_id)


def _upsert_game_finish(conn: sqlite3.Connection, *, game: PlayedGame) -> None:
    cursor = conn.execute(
        "INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES (?, ?, ?, ?, ?) "
        "ON CONFLICT (id) DO UPDATE SET "
        "ended_at = excluded.ended_at, end_reason = excluded.end_reason, data = excluded.data "
        "WHERE played_games.ended_at IS NULL",
        _game_row(game),
    )
    if cursor.rowcount == 0:
        logger.warning("game already finished, keeping its first finish", game_id=game.game_id)


_HISTORY_SOURCE = (
    "FROM played_games "
    "LEFT JOIN tournament_games ON tournament_games.game_id = played_games.id "
    "LEFT JOIN tournaments ON tournaments.id = tournament_games.tournament_id"
)
_PLAYED_BY_USER = "played_games.id IN (SELECT game_id FROM played_game_players WHERE user_id = ?)"
_PLAYED_BY_NAME = "played_games.id IN (SELECT game_id FROM played_game_players WHERE name = ? COLLATE NOCASE)"
_PLAYED_BY_NAME_LIKE = "played_games.id IN (SELECT game_id FROM played_game_players WHERE name LIKE ? ESCAPE '\\')"
_PLAYED_IN_TOURNAMENT = (
    "EXISTS (SELECT 1 FROM tournament_games JOIN tournaments ON tournaments.id = tournament_games.tournament_id "
    "WHERE tournament_games.game_id = played_games.id)"
)
_STARTED_BEFORE_GAME = (
    "(played_games.started_at, played_games.id) < (SELECT started_at, id FROM played_games WHERE id = ?)"
)
_LIKE_ESCAPE = str.maketrans({"\\": "\\\\", "%": "\\%", "_": "\\_"})


@dataclass(frozen=True)
class _SqlCondition:
    sql: str
    params: tuple[str, ...]


def _history_conditions(history_filter: GameHistoryFilter) -> list[_SqlCondition]:
    conditions = [_SqlCondition("played_games.end_reason = ?", (GameEndReason.COMPLETED,))]
    if history_filter.player_user_id is not None:
        conditions.append(_SqlCondition(_PLAYED_BY_USER, (history_filter.player_user_id,)))

    if history_filter.player_name is not None and history_filter.player_name_exact:
        conditions.append(_SqlCondition(_PLAYED_BY_NAME, (history_filter.player_name,)))
    elif history_filter.player_name is not None:
        pattern = f"%{history_filter.player_name.translate(_LIKE_ESCAPE)}%"
        conditions.append(_SqlCondition(_PLAYED_BY_NAME_LIKE, (pattern,)))

    if history_filter.game_type is not None:
        conditions.append(
            _SqlCondition("json_extract(played_games.data, '$.game_type') = ?", (history_filter.game_type,))
        )

    if history_filter.tournament_only:
        conditions.append(_SqlCondition(_PLAYED_IN_TOURNAMENT, ()))

    return conditions


def _where(conditions: list[_SqlCondition]) -> tuple[str, list[str]]:
    sql = " AND ".join(condition.sql for condition in conditions)
    return sql, [param for condition in conditions for param in condition.params]


def _history_game(row: tuple[str, str | None, str | None, str | None, float | None, float | None]) -> HistoryGame:
    data, tournament_id, name, owner_user_id, created_at, finished_at = row
    game = PlayedGame.model_validate(json.loads(data))
    if tournament_id is None or name is None or owner_user_id is None or created_at is None:
        return HistoryGame(game=game)

    tournament = Tournament(
        id=tournament_id, name=name, owner_user_id=owner_user_id, created_at=created_at, finished_at=finished_at
    )
    return HistoryGame(game=game, tournament=tournament)


def _select_completed_games(
    conn: sqlite3.Connection, *, history_filter: GameHistoryFilter, before_game_id: str | None, limit: int
) -> HistoryPage:
    conn.execute("BEGIN")
    try:
        return _read_history_page(conn, history_filter=history_filter, before_game_id=before_game_id, limit=limit)
    finally:
        conn.execute("COMMIT")


def _read_history_page(
    conn: sqlite3.Connection, *, history_filter: GameHistoryFilter, before_game_id: str | None, limit: int
) -> HistoryPage:
    conditions = _history_conditions(history_filter)
    where, params = _where(conditions)
    total = conn.execute(f"SELECT count(*) FROM played_games WHERE {where}", params).fetchone()[0]  # noqa: S608

    if before_game_id is not None:
        conditions = [*conditions, _SqlCondition(_STARTED_BEFORE_GAME, (before_game_id,))]

    where, params = _where(conditions)
    rows = conn.execute(
        "SELECT played_games.data, tournaments.id, tournaments.name, tournaments.owner_user_id, "
        f"tournaments.created_at, tournaments.finished_at {_HISTORY_SOURCE} WHERE {where} "
        "ORDER BY played_games.started_at DESC, played_games.id DESC LIMIT ?",
        [*params, limit + 1],
    ).fetchall()
    return HistoryPage(games=[_history_game(row) for row in rows[:limit]], total=total, has_more=len(rows) > limit)


def _select_game(conn: sqlite3.Connection, *, game_id: str) -> PlayedGame | None:
    row = conn.execute("SELECT data FROM played_games WHERE id = ?", (game_id,)).fetchone()
    return None if row is None else PlayedGame.model_validate(json.loads(row[0]))


def _summarize_games_since(conn: sqlite3.Connection, *, since: datetime) -> GamesSummary:
    rows = conn.execute(
        "SELECT end_reason, started_at, ended_at FROM played_games WHERE started_at >= ?",
        (since.isoformat(),),
    ).fetchall()
    return GamesSummary.from_timings(
        (
            GameEndReason(end_reason) if end_reason else None,
            datetime.fromisoformat(started_at),
            datetime.fromisoformat(ended_at) if ended_at else None,
        )
        for end_reason, started_at, ended_at in rows
    )


def _select_player_stats(conn: sqlite3.Connection, *, user_id: str) -> list[PlayerStats]:
    rows = conn.execute("SELECT game_type, data FROM player_stats WHERE user_id = ?", (user_id,)).fetchall()
    return [PlayerStats.model_validate({**json.loads(data), "game_type": game_type}) for game_type, data in rows]


def _select_all_player_stats(conn: sqlite3.Connection) -> list[NamedPlayerStats]:
    rows = conn.execute(
        "SELECT p.username, json_extract(p.data, '$.account_type'), s.game_type, s.data"
        " FROM player_stats s JOIN players p ON p.id = s.user_id"
    ).fetchall()
    return [
        NamedPlayerStats(
            username=username,
            is_bot=account_type == AccountType.BOT,
            stats=PlayerStats.model_validate({**json.loads(data), "game_type": game_type}),
        )
        for username, account_type, game_type, data in rows
    ]


def _select_player_stats_card(conn: sqlite3.Connection, *, username: str) -> PlayerStatsCard | None:
    account = conn.execute(
        "SELECT id, username, json_extract(data, '$.account_type') FROM players WHERE username = ? COLLATE NOCASE",
        (username,),
    ).fetchone()
    if account is None:
        return None

    user_id, stored_username, account_type = account
    return PlayerStatsCard(
        username=stored_username,
        is_bot=account_type == AccountType.BOT,
        categories=_select_player_stats(conn, user_id=user_id),
    )
