from __future__ import annotations

import asyncio
import logging
import sqlite3
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING

import pytest

from app.dal.models import (
    DurationStats,
    GameEndReason,
    GameHistoryFilter,
    GamesSummary,
    PlayedGame,
    PlayedGameStanding,
    Tournament,
    TournamentGame,
)
from app.db.connection import Database
from app.db.game_repository import SqliteGameRepository
from app.db.tournament_repository import SqliteTournamentRepository

if TYPE_CHECKING:
    from collections.abc import AsyncIterator
    from pathlib import Path

_STARTED_AT = datetime(2025, 1, 15, 12, 0, 0, tzinfo=UTC)
_ENDED_AT = datetime(2025, 1, 15, 13, 0, 0, tzinfo=UTC)


def _start(game_id: str = "g1", started_at: datetime = _STARTED_AT) -> PlayedGame:
    return PlayedGame(
        game_id=game_id,
        started_at=started_at,
        game_type="hanchan",
        standings=[
            PlayedGameStanding(name="Alice", seat=0, user_id="u1"),
            PlayedGameStanding(name="AI", seat=1),
        ],
    )


def _finish(
    game_id: str = "g1",
    end_reason: GameEndReason = GameEndReason.COMPLETED,
    ended_at: datetime = _ENDED_AT,
    started_at: datetime = _STARTED_AT,
) -> PlayedGame:
    return _start(game_id, started_at).model_copy(
        update={
            "ended_at": ended_at,
            "end_reason": end_reason,
            "num_rounds_played": 8,
            "standings": [
                PlayedGameStanding(name="AI", seat=1, score=35000, final_score=30),
                PlayedGameStanding(name="Alice", seat=0, user_id="u1", score=25000, final_score=-30),
            ],
        },
    )


@pytest.fixture
def db_path(tmp_path: Path) -> Path:
    return tmp_path / "test.db"


@pytest.fixture
async def db(db_path: Path) -> AsyncIterator[Database]:
    database = Database(db_path)
    await database.open()
    yield database
    await database.close()


@pytest.fixture
def repo(db: Database) -> SqliteGameRepository:
    return SqliteGameRepository(db)


async def _completed_games(repo: SqliteGameRepository, history_filter: GameHistoryFilter | None = None) -> list[str]:
    page = await repo.get_completed_games(history_filter or GameHistoryFilter(), before_game_id=None, limit=50)
    return [entry.game.game_id for entry in page.games]


def _game_with_players(game_id: str, players: list[tuple[str, str]], game_type: str = "hanchan") -> PlayedGame:
    return _finish(game_id).model_copy(
        update={
            "game_type": game_type,
            "standings": [
                PlayedGameStanding(name=name, seat=seat, user_id=user_id, score=25000, final_score=0)
                for seat, (name, user_id) in enumerate(players)
            ],
        },
    )


def _select_all_games(conn: sqlite3.Connection) -> list[PlayedGame]:
    rows = conn.execute("SELECT data FROM played_games").fetchall()
    return [PlayedGame.model_validate_json(row[0]) for row in rows]


class TestRecordGame:
    async def test_game_repository__when_game_created__should_store_it_unfinished(
        self, repo: SqliteGameRepository, db: Database
    ):
        repo.create_game(_start())

        assert await db.submit_read(_select_all_games) == [_start()]

    async def test_game_repository__when_game_created_twice__should_keep_the_first_and_warn(
        self, repo: SqliteGameRepository, db: Database, caplog: pytest.LogCaptureFixture
    ):
        repo.create_game(_start())
        with caplog.at_level(logging.WARNING):
            repo.create_game(_start().model_copy(update={"game_type": "tonpusen"}))
            games = await db.submit_read(_select_all_games)

        assert games == [_start()]
        assert [r.msg["event"] for r in caplog.records] == ["game already recorded, ignoring its start"]

    async def test_game_repository__when_finished__should_replace_the_start_record_whole(
        self, repo: SqliteGameRepository
    ):
        repo.create_game(_start())
        repo.finish_game(_finish())

        assert await _completed_games(repo) == ["g1"]
        assert await repo.get_game(_finish().game_id) == _finish()
        assert await repo.get_game("unrecorded-game") is None

    async def test_game_repository__when_finished_without_a_start_row__should_store_the_whole_record(
        self, repo: SqliteGameRepository
    ):
        repo.finish_game(_finish())

        assert await repo.get_game(_finish().game_id) == _finish()
        assert await _completed_games(repo) == ["g1"]

    async def test_game_repository__when_already_finished__should_keep_the_first_finish(
        self, repo: SqliteGameRepository, caplog: pytest.LogCaptureFixture
    ):
        repo.create_game(_start())
        repo.finish_game(_finish())
        with caplog.at_level(logging.WARNING):
            repo.finish_game(
                _finish(end_reason=GameEndReason.ABANDONED, ended_at=datetime(2025, 1, 15, 14, tzinfo=UTC))
            )
            repo.create_game(_start())
            game = await repo.get_game(_finish().game_id)

        assert game == _finish()
        assert [r.msg["event"] for r in caplog.records] == [
            "game already finished, keeping its first finish",
            "game already recorded, ignoring its start",
        ]

    async def test_game_repository__when_another_connection_holds_the_lock__should_land_start_then_finish_later(
        self, repo: SqliteGameRepository, db_path: Path
    ):
        other_server = sqlite3.connect(db_path, autocommit=True)
        other_server.execute("BEGIN IMMEDIATE")

        repo.create_game(_start())
        repo.finish_game(_finish())
        recent = asyncio.ensure_future(_completed_games(repo))
        for _ in range(5):
            await asyncio.sleep(0)
        assert not recent.done()
        other_server.execute("COMMIT")

        assert await recent == ["g1"]
        other_server.close()


class TestGetCompletedGames:
    async def test_completed_games__when_newer_games_not_completed__should_skip_them_and_count_only_completed(
        self, repo: SqliteGameRepository
    ):
        for i in range(4):
            repo.finish_game(_finish(f"done{i}", started_at=datetime(2025, 1, 15, i, 0, 0, tzinfo=UTC)))

        for i in range(2):
            repo.create_game(_start(f"live{i}", datetime(2025, 1, 15, 10 + i, 0, 0, tzinfo=UTC)))
            repo.finish_game(
                _finish(
                    f"left{i}",
                    end_reason=GameEndReason.ABANDONED,
                    started_at=datetime(2025, 1, 15, 12 + i, 0, 0, tzinfo=UTC),
                )
            )

        page = await repo.get_completed_games(GameHistoryFilter(), before_game_id=None, limit=3)
        assert [entry.game.game_id for entry in page.games] == ["done3", "done2", "done1"]
        assert (page.total, page.has_more) == (4, True)

    async def test_completed_games__when_paged_before_the_last_game__should_continue_through_tied_starts(
        self, repo: SqliteGameRepository
    ):
        tied_start = datetime(2025, 1, 15, 11, 0, 0, tzinfo=UTC)
        repo.finish_game(_finish("a-tied", started_at=tied_start))
        repo.finish_game(_finish("b-tied", started_at=tied_start))
        repo.finish_game(_finish("newest", started_at=tied_start + timedelta(hours=1)))
        repo.finish_game(_finish("oldest", started_at=tied_start - timedelta(hours=1)))

        first = await repo.get_completed_games(GameHistoryFilter(), before_game_id=None, limit=2)
        second = await repo.get_completed_games(GameHistoryFilter(), before_game_id="b-tied", limit=2)
        unknown = await repo.get_completed_games(GameHistoryFilter(), before_game_id="unrecorded-game", limit=2)
        assert [entry.game.game_id for entry in first.games] == ["newest", "b-tied"]
        assert first.has_more is True
        assert [entry.game.game_id for entry in second.games] == ["a-tied", "oldest"]
        assert (second.total, second.has_more) == (4, False)
        assert unknown.games == []

    async def test_completed_games__when_filtered_by_player__should_match_user_id_and_name_part_in_any_case(
        self, repo: SqliteGameRepository
    ):
        repo.create_game(_start("viewer-game"))
        repo.finish_game(_game_with_players("viewer-game", [("Alice", "u1"), ("Bob_1", "u2")]))
        repo.finish_game(_game_with_players("wildcard-game", [("Carol", "u3"), ("Bobx1", "u4")]))

        assert await _completed_games(repo, GameHistoryFilter(player_user_id="u1")) == ["viewer-game"]
        assert await _completed_games(repo, GameHistoryFilter(player_name="b_1")) == ["viewer-game"]
        assert await _completed_games(repo, GameHistoryFilter(player_user_id="u1", player_name="carol")) == []

    async def test_completed_games__when_filtered_by_exact_player_name__should_skip_names_that_only_hold_it(
        self, repo: SqliteGameRepository
    ):
        repo.finish_game(_game_with_players("dev-game", [("dev", "u1")]))
        repo.finish_game(_game_with_players("dev2-game", [("dev2", "u2")]))
        repo.finish_game(_game_with_players("adev-game", [("adev", "u3")]))

        assert await _completed_games(repo, GameHistoryFilter(player_name="DEV", player_name_exact=True)) == [
            "dev-game"
        ]

    async def test_completed_games__when_filtered_by_type_and_tournament__should_list_only_matching_games(
        self, repo: SqliteGameRepository, db: Database
    ):
        tournament = Tournament(id="t1", name="Spring Cup", owner_user_id="owner", created_at=1.0)
        tournaments = SqliteTournamentRepository(db)
        await tournaments.create_tournament(tournament)
        await tournaments.add_game(
            TournamentGame(game_id="cup-game", tournament_id="t1", players=["Alice", "AI"], created_at=1.0)
        )
        repo.finish_game(_game_with_players("cup-game", [("Alice", "u1")], game_type="tonpusen"))
        repo.finish_game(_game_with_players("casual-hanchan", [("Alice", "u1")]))
        repo.finish_game(_game_with_players("casual-tonpusen", [("Alice", "u1")], game_type="tonpusen"))

        page = await repo.get_completed_games(GameHistoryFilter(tournament_only=True), before_game_id=None, limit=5)
        assert [(entry.game.game_id, entry.tournament) for entry in page.games] == [("cup-game", tournament)]
        assert sorted(await _completed_games(repo, GameHistoryFilter(game_type="tonpusen"))) == [
            "casual-tonpusen",
            "cup-game",
        ]


class TestGamesSummary:
    async def test_games_summary__when_games_before_and_in_range__should_count_only_those_started_since(
        self, repo: SqliteGameRepository
    ):
        since = _STARTED_AT - timedelta(hours=1)
        repo.finish_game(_finish("before-range", started_at=since - timedelta(seconds=1)))
        repo.finish_game(_finish("completed"))
        repo.finish_game(_finish("abandoned", end_reason=GameEndReason.ABANDONED))
        repo.finish_game(_finish("error", end_reason=GameEndReason.ERROR))
        repo.create_game(_start("still-playing"))

        summary = await repo.get_games_summary(since=since)
        assert summary.model_dump(exclude={"completed_durations"}) == {
            "started": 4,
            "completed": 1,
            "abandoned": 1,
            "error": 1,
            "unfinished": 1,
        }
        assert summary.completed_durations == DurationStats(mean_seconds=3600, median_seconds=3600, p90_seconds=3600)

    async def test_games_summary__when_completed_durations_known__should_take_nearest_rank_median_and_p90(
        self, repo: SqliteGameRepository
    ):
        for minutes in (4, 1, 3, 2):
            repo.finish_game(_finish(f"game-{minutes}", ended_at=_STARTED_AT + timedelta(minutes=minutes)))

        summary = await repo.get_games_summary(since=_STARTED_AT)
        assert summary.completed_durations == DurationStats(mean_seconds=150, median_seconds=120, p90_seconds=240)

    async def test_games_summary__when_no_game_in_range__should_have_no_durations(self, repo: SqliteGameRepository):
        repo.finish_game(_finish())

        summary = await repo.get_games_summary(since=_ENDED_AT)
        assert summary == GamesSummary(
            started=0, completed=0, abandoned=0, error=0, unfinished=0, completed_durations=None
        )
