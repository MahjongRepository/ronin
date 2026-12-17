"""
Report the ronin containers' errors from journald and the state of every game they name or that did not complete.

The containers log to the ronin journal namespace (Docker's syslog driver, named by SYSLOG_IDENTIFIER). Lines written
before that switch sit in the host journal under CONTAINER_TAG=ronin (Docker's journald driver, named by
CONTAINER_NAME) until its retention drops them, so both journals are read and their errors merged by time.

Runs on the production host under the system python3 with the standard library only, so it works while the lobby is
down. An error is a JSON log line at error or critical level (the lobby writes the level lower-case, the game server
upper-case), a plain-text Uvicorn ERROR or CRITICAL line, or a Python traceback or exception line. Syslog priority is
no guide: it says which stream a line came from (Uvicorn's own lines go to stderr, filed at err whatever their level),
not its level.

The window's start is resolved once by systemd-analyze, the grammar journalctl itself reads, and the same instant
bounds both the journal and the played_games rows. A game is reported when an error names its game_id or when its row
started inside the window without completing. Its state is the row's end reason; a row with none is a game the game
server lists as running, or one it does not list: still starting or ending, or lost.

Usage: python3 -I check_logs.py --since="1 day ago"
"""

from __future__ import annotations

import argparse
import http.client
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import urllib.request
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import URLError

RONIN_DIR = Path("/opt/ronin")
DATABASE_PATH = RONIN_DIR / "data" / "db" / "ronin.db"
REPLAY_DIR = RONIN_DIR / "data" / "replays"
APP_ENV_FILE = RONIN_DIR / ".env"
GAME_SERVER_URL = "http://127.0.0.1:8711"
INTERNAL_SECRET_KEY = "AUTH_INTERNAL_API_SECRET"  # noqa: S105
HTTP_TIMEOUT_SECONDS = 5
COMPLETED = "completed"
STATUS_COUNTERS = (
    ("timeouts_turn", "turn timeouts"),
    ("timeouts_meld", "meld timeouts"),
    ("timeouts_round_advance", "round advance timeouts"),
    ("ai_replacements", "AI replacements"),
    ("closes_1011", "1011 closes"),
)

ERROR_PATTERN = re.compile(
    r'"level":\s*"(?i:error|critical)"|ERROR:|CRITICAL:|Traceback |\w+Error:|\w+Exception:',
)
GAME_ID_PATTERN = re.compile(
    r"game_id['\"]?\s*[:=]\s*['\"]?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"
)
UNIX_SECONDS_PATTERN = re.compile(r"^\s*UNIX seconds:\s*@(\d+(?:\.\d+)?)\s*$", re.MULTILINE)
JOURNAL_SELECTORS = (("--namespace=ronin",), ("CONTAINER_TAG=ronin",))


@dataclass(frozen=True)
class Cutoff:
    journal_since: str
    utc_iso: str


@dataclass(frozen=True)
class LogError:
    at: datetime
    container: str
    message: str
    game_id: str | None


@dataclass(frozen=True)
class GameRow:
    game_id: str
    started_at: str
    ended_at: str | None
    end_reason: str | None
    players: tuple[str, ...] | None


@dataclass(frozen=True)
class GameServerView:
    status: dict[str, object] | None
    live_game_ids: frozenset[str] | None
    failure: str | None


def parse_cutoff(systemd_analyze_output: str) -> Cutoff:
    match = UNIX_SECONDS_PATTERN.search(systemd_analyze_output)
    if match is None:
        raise ValueError(f"no UNIX seconds line in systemd-analyze output: {systemd_analyze_output!r}")

    seconds = match.group(1)
    instant = datetime.fromtimestamp(float(seconds), tz=timezone.utc)
    return Cutoff(journal_since=f"@{seconds}", utc_iso=instant.isoformat())


def resolve_cutoff(since: str) -> Cutoff:
    resolved = subprocess.run(  # noqa: S603
        ["/usr/bin/systemd-analyze", "timestamp", "--", since],
        capture_output=True,
        text=True,
        check=True,
        env={**os.environ, "LC_ALL": "C"},
    )
    return parse_cutoff(resolved.stdout)


def is_error(message: str) -> bool:
    return ERROR_PATTERN.search(message) is not None


def find_game_id(message: str) -> str | None:
    if message.startswith("{"):
        try:
            payload = json.loads(message)
        except json.JSONDecodeError:
            payload = None

        if isinstance(payload, dict) and isinstance(payload.get("game_id"), str):
            return payload["game_id"]

    match = GAME_ID_PATTERN.search(message)
    return match.group(1) if match else None


def read_log_errors(cutoff: Cutoff) -> list[LogError]:
    errors = [error for selector in JOURNAL_SELECTORS for error in read_journal_errors(selector, cutoff)]
    return sorted(errors, key=lambda error: error.at)


def read_journal_errors(selector: tuple[str, ...], cutoff: Cutoff) -> list[LogError]:
    command = ["/usr/bin/journalctl", *selector, "--since", cutoff.journal_since, "--no-pager", "--all"]
    with (
        tempfile.TemporaryFile(mode="w+") as stderr_file,
        subprocess.Popen(  # noqa: S603
            [*command, "-o", "json"],
            stdout=subprocess.PIPE,
            stderr=stderr_file,
            text=True,
        ) as journal,
    ):
        errors = [error for line in journal.stdout or () if (error := parse_journal_line(line)) is not None]
        journal.wait()
        stderr_file.seek(0)
        stderr = stderr_file.read()

    if journal.returncode != 0:
        raise RuntimeError(f"journalctl {' '.join(selector)} exited {journal.returncode}: {stderr.strip()}")

    return errors


def parse_journal_line(line: str) -> LogError | None:
    try:
        entry = json.loads(line)
    except json.JSONDecodeError:
        return None

    message = entry.get("MESSAGE")
    if not isinstance(message, str) or not is_error(message):
        return None

    return LogError(
        at=datetime.fromtimestamp(int(entry["__REALTIME_TIMESTAMP"]) / 1_000_000, tz=timezone.utc),
        container=str(entry.get("CONTAINER_NAME") or entry.get("SYSLOG_IDENTIFIER", "")),
        message=message,
        game_id=find_game_id(message),
    )


def standing_names(data: str) -> tuple[str, ...] | None:
    try:
        standings = json.loads(data).get("standings")
    except (json.JSONDecodeError, AttributeError, TypeError):
        return None

    if not isinstance(standings, list):
        return None

    return tuple(str(standing.get("name", "?")) if isinstance(standing, dict) else "?" for standing in standings)


def read_reported_games(database_path: Path, cutoff: Cutoff, named_ids: set[str]) -> dict[str, GameRow]:
    query = (
        "SELECT id, started_at, ended_at, end_reason, data FROM played_games "
        "WHERE (started_at >= ? AND (end_reason IS NULL OR end_reason <> ?)) "
        "OR id IN (SELECT value FROM json_each(?)) ORDER BY started_at"
    )
    with closing(sqlite3.connect(f"file:{database_path}?mode=ro", uri=True, timeout=10)) as conn:
        rows = conn.execute(query, (cutoff.utc_iso, COMPLETED, json.dumps(sorted(named_ids)))).fetchall()

    return {
        game_id: GameRow(
            game_id=game_id,
            started_at=started_at,
            ended_at=ended_at,
            end_reason=end_reason,
            players=standing_names(data),
        )
        for game_id, started_at, ended_at, end_reason, data in rows
    }


def read_internal_secret() -> str | None:
    for line in APP_ENV_FILE.read_text().splitlines():
        key, separator, value = line.partition("=")
        if separator and key.strip() == INTERNAL_SECRET_KEY:
            return value.strip().strip("'\"") or None

    return None


def fetch_json(path: str, headers: dict[str, str]) -> object:
    request = urllib.request.Request(GAME_SERVER_URL + path, headers=headers)  # noqa: S310
    with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT_SECONDS) as response:  # noqa: S310
        return json.load(response)


def live_ids_of(playing: object) -> frozenset[str] | None:
    games = playing.get("games") if isinstance(playing, dict) else None
    if not isinstance(games, list):
        return None

    ids = [game.get("game_id") for game in games if isinstance(game, dict)]
    if len(ids) != len(games) or not all(isinstance(game_id, str) for game_id in ids):
        return None

    return frozenset(ids)


def read_game_server() -> GameServerView:
    try:
        status = fetch_json("/status", {})
    except (URLError, OSError, ValueError, http.client.HTTPException) as err:
        return GameServerView(status=None, live_game_ids=None, failure=f"game server unreachable: {err}")

    status_view = status if isinstance(status, dict) else None
    try:
        secret = read_internal_secret()
    except OSError as err:
        return GameServerView(status=status_view, live_game_ids=None, failure=f"cannot read {APP_ENV_FILE}: {err}")

    if secret is None:
        failure = f"no {INTERNAL_SECRET_KEY} in {APP_ENV_FILE}"
        return GameServerView(status=status_view, live_game_ids=None, failure=failure)

    try:
        playing = fetch_json("/games", {"Authorization": f"Bearer {secret}"})
    except (URLError, OSError, ValueError, http.client.HTTPException) as err:
        return GameServerView(status=status_view, live_game_ids=None, failure=f"game server /games failed: {err}")

    live_ids = live_ids_of(playing)
    failure = None if live_ids is not None else "game server /games answered without a games list"
    return GameServerView(status=status_view, live_game_ids=live_ids, failure=failure)


def describe_state(row: GameRow | None, live_game_ids: frozenset[str] | None) -> str:
    if row is None:
        return "no played_games row (never started, withdrawn, or a solo game)"

    if row.end_reason is not None:
        return row.end_reason

    if live_game_ids is None:
        return "unfinished in the database, live state unknown"

    if row.game_id in live_game_ids:
        return "live"

    return "unfinished in the database, absent from the game server's games (starting, ending, or lost)"


def replay_exists(game_id: str) -> bool:
    return (REPLAY_DIR / game_id[0:2] / game_id[2:4] / f"{game_id}.msgpack.gz").is_file()


def print_errors(errors: list[LogError]) -> None:
    print(f"== Errors: {len(errors)}")
    if not errors:
        print("No application errors found.")

    for error in errors:
        print(f"{error.at.isoformat(timespec='seconds')} [{error.container}] {error.message}")


def print_game_server(view: GameServerView) -> None:
    print("== Game server")
    if view.failure is not None:
        print(view.failure)

    status = view.status
    if status is None:
        return

    counters = ", ".join(f"{label} {status.get(key)}" for key, label in STATUS_COUNTERS)
    print(
        f"version {status.get('version')}, {status.get('active_games')} active, {status.get('pending_games')} pending; "
        f"since its start: {counters}",
    )


def print_games(errors: list[LogError], rows: dict[str, GameRow], live_game_ids: frozenset[str] | None) -> None:
    error_counts: dict[str, int] = {}
    for error in errors:
        if error.game_id is not None:
            error_counts[error.game_id] = error_counts.get(error.game_id, 0) + 1

    unrecorded_ids = sorted(set(error_counts) - set(rows))
    game_ids = [*rows, *unrecorded_ids]
    print(f"== Games named in errors or not completed in the window: {len(game_ids)}")
    if not game_ids:
        print("No games to report.")

    for game_id in game_ids:
        row = rows.get(game_id)
        replay = "replay saved" if replay_exists(game_id) else "no replay"
        print(f"{game_id}: {describe_state(row, live_game_ids)}; {error_counts.get(game_id, 0)} errors; {replay}")
        if row is not None:
            players = ", ".join(row.players) if row.players is not None else "unreadable data"
            print(f"started {row.started_at}, ended {row.ended_at or '-'}; players: {players}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--since", default="1 day ago", help="a journalctl --since value; pass it as --since=VALUE")
    args = parser.parse_args()

    cutoff = resolve_cutoff(args.since)
    print(f"Checking ronin logs since: {args.since} ({cutoff.utc_iso})")
    errors = read_log_errors(cutoff)
    print_errors(errors)

    game_server = read_game_server()
    print_game_server(game_server)

    named_ids = {error.game_id for error in errors if error.game_id is not None}
    try:
        rows = read_reported_games(DATABASE_PATH, cutoff, named_ids)
    except sqlite3.Error as err:
        print(f"== Games: database unreadable: {err}")
        return 1

    print_games(errors, rows, game_server.live_game_ids)
    return 0


if __name__ == "__main__":
    sys.exit(main())
