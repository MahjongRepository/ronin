import importlib.util
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from typing import TYPE_CHECKING

import pytest

if TYPE_CHECKING:
    from collections.abc import Callable
    from types import ModuleType

CHECK_LOGS_PATH = Path(__file__).resolve().parents[4] / "deploy" / "scripts" / "check_logs.py"
GAME_ID = "d1ca5155-cf2a-467c-bcea-7c2d9253fb79"
SYSTEMD_ANALYZE_OUTPUT = """  Original form: 2h ago
Normalized form: Wed 2026-12-16 02:38:55 GMT
       (in UTC): Wed 2026-12-16 02:38:55 UTC
   UNIX seconds: @1797388735.459795
       From now: 2h 0min ago
"""


def load_check_logs() -> ModuleType:
    spec = importlib.util.spec_from_file_location("check_logs", CHECK_LOGS_PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


check_logs = load_check_logs()


REALTIME_MICROSECONDS = "1797391816720000"


def journald_driver_entry(message: str) -> str:
    return json.dumps(
        {"MESSAGE": message, "__REALTIME_TIMESTAMP": REALTIME_MICROSECONDS, "CONTAINER_NAME": "ronin-game-1"},
    )


def syslog_driver_entry(message: str) -> str:
    return json.dumps(
        {"MESSAGE": message, "__REALTIME_TIMESTAMP": REALTIME_MICROSECONDS, "SYSLOG_IDENTIFIER": "ronin-game-1"},
    )


@pytest.mark.parametrize("entry", [journald_driver_entry, syslog_driver_entry])
def test_journal_line__when_game_server_logs_upper_case_levels__should_report_only_the_error_with_its_game_id(
    entry: Callable[[str], str],
):
    error_line = json.dumps({"level": "ERROR", "msg": "game failed", "game_id": GAME_ID, "error": "boom"})
    warning_line = json.dumps(
        {"level": "WARN", "msg": "session error sent to client", "game_id": GAME_ID, "error_code": "x"},
    )

    error = check_logs.parse_journal_line(entry(error_line))
    assert error is not None
    assert (error.at.isoformat(), error.container, error.game_id) == (
        "2026-12-16T03:30:16.720000+00:00",
        "ronin-game-1",
        GAME_ID,
    )
    assert check_logs.parse_journal_line(entry(warning_line)) is None


def test_cutoff__when_systemd_analyze_resolves_since__should_bound_journal_and_rows_at_the_same_instant():
    cutoff = check_logs.parse_cutoff(SYSTEMD_ANALYZE_OUTPUT)

    assert cutoff.journal_since == "@1797388735.459795"
    assert cutoff.utc_iso == "2026-12-16T02:38:55.459795+00:00"
    assert check_logs.parse_cutoff("   UNIX seconds: @1772323200\n").utc_iso == "2026-03-01T00:00:00+00:00"


@pytest.mark.parametrize(
    ("live_game_ids", "expected"),
    [
        (frozenset({GAME_ID}), "live"),
        (frozenset(), "unfinished in the database, absent from the game server's games (starting, ending, or lost)"),
        (None, "unfinished in the database, live state unknown"),
    ],
)
def test_game_state__when_row_has_no_end_reason__should_follow_the_game_servers_list(live_game_ids, expected):
    row = check_logs.GameRow(game_id=GAME_ID, started_at="s", ended_at=None, end_reason=None, players=())

    assert check_logs.describe_state(row, live_game_ids) == expected


def test_game_server_games__when_answer_has_no_games_list__should_leave_live_state_unknown():
    assert check_logs.live_ids_of({"playing_user_ids": []}) is None
    assert check_logs.live_ids_of({"games": [{"game_id": GAME_ID}]}) == frozenset({GAME_ID})


def test_reported_games__when_rows_span_the_cutoff__should_report_unfinished_and_named_rows_with_unreadable_data(
    tmp_path,
):
    database_path = tmp_path / "ronin.db"
    standings = json.dumps({"standings": [{"name": "MZQ"}, {"name": "ai-tolstoy"}]})
    rows = [
        ("old-error", "2026-12-16T02:38:55+00:00", "t", "error", standings),
        ("old-named", "2026-11-22T23:06:14.317228+00:00", "t", "completed", standings),
        ("new-completed", "2026-12-16T03:00:00+00:00", "t", "completed", standings),
        ("new-unfinished", "2026-12-16T03:10:00.000001+00:00", None, None, "not json"),
        ("new-abandoned", "2026-12-16T02:38:56+00:00", "t", "abandoned", standings),
        ("at-cutoff", "2026-12-16T02:38:55.459795+00:00", "t", "error", standings),
    ]
    with closing(sqlite3.connect(database_path)) as conn:
        conn.execute("CREATE TABLE played_games (id TEXT, started_at TEXT, ended_at TEXT, end_reason TEXT, data TEXT)")
        conn.executemany("INSERT INTO played_games VALUES (?, ?, ?, ?, ?)", rows)
        conn.commit()

    cutoff = check_logs.parse_cutoff(SYSTEMD_ANALYZE_OUTPUT)
    reported = check_logs.read_reported_games(database_path, cutoff, {"old-named"})

    assert list(reported) == ["old-named", "at-cutoff", "new-abandoned", "new-unfinished"]
    assert reported["new-abandoned"].players == ("MZQ", "ai-tolstoy")
    assert reported["new-unfinished"].players is None
