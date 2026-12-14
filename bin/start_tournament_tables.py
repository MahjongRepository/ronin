"""
Start a tournament's tables once their players are online.

Poll the tournament snapshot until every given player is online, then start the players as consecutive tables of four,
each seated East to North in the given order. Exits 1 when a player is not online within the wait, naming the missing
ones, or when the games request is refused or any table did not start, printing the response.

Usage: uv run --project backend/lobby python bin/start_tournament_tables.py --lobby-url URL --tournament ID
    --api-key KEY [--online-timeout SECONDS] <player>...
"""

from __future__ import annotations

import argparse
import logging
import sys
import time

import httpx

TABLE_SIZE = 4
DEFAULT_ONLINE_TIMEOUT_SECONDS = 60.0
POLL_INTERVAL_SECONDS = 0.5

logger = logging.getLogger("start_tournament_tables")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Start a tournament's tables once their players are online.")
    parser.add_argument("--lobby-url", required=True)
    parser.add_argument("--tournament", required=True, help="the tournament id")
    parser.add_argument("--api-key", required=True, help="the tournament owner's API token")
    parser.add_argument(
        "--online-timeout",
        type=float,
        default=DEFAULT_ONLINE_TIMEOUT_SECONDS,
        help="the seconds to wait for every player to be online",
    )
    parser.add_argument("players", nargs="+", help=f"the usernames, consecutive tables of {TABLE_SIZE}")
    args = parser.parse_args()
    if len(args.players) % TABLE_SIZE:
        parser.error(f"{len(args.players)} players do not fill tables of {TABLE_SIZE}")

    return args


def find_missing_players(http: httpx.Client, tournament_id: str, players: list[str]) -> list[str]:
    response = http.get(f"/api/tournaments/{tournament_id}")
    response.raise_for_status()
    online = set(response.json()["online"])
    return [player for player in players if player not in online]


def wait_until_online(http: httpx.Client, tournament_id: str, players: list[str], timeout_seconds: float) -> bool:
    deadline = time.monotonic() + timeout_seconds
    missing = find_missing_players(http=http, tournament_id=tournament_id, players=players)
    while missing:
        if time.monotonic() >= deadline:
            logger.error("not online after %.0fs: %s", timeout_seconds, ", ".join(missing))
            return False

        time.sleep(POLL_INTERVAL_SECONDS)
        missing = find_missing_players(http=http, tournament_id=tournament_id, players=players)

    return True


def all_tables_started(results: list[dict[str, object]], table_count: int) -> bool:
    if len(results) != table_count:
        return False

    return all(isinstance(result.get("game_id"), str) and result["game_id"] for result in results)


def start_tables(http: httpx.Client, tournament_id: str, tables: list[list[str]]) -> bool:
    response = http.post(f"/api/tournaments/{tournament_id}/games", json={"games": tables})
    if not response.is_success:
        logger.error("POST /api/tournaments/%s/games -> %s %s", tournament_id, response.status_code, response.text)
        return False

    if not all_tables_started(response.json()["results"], table_count=len(tables)):
        logger.error("a table did not start: %s", response.text)
        return False

    logger.info("started %d table(s) in tournament %s", len(tables), tournament_id)
    return True


def main() -> None:
    args = parse_args()
    logging.basicConfig(stream=sys.stdout, level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    tables = [args.players[start : start + TABLE_SIZE] for start in range(0, len(args.players), TABLE_SIZE)]
    headers = {"X-API-Key": args.api_key}
    with httpx.Client(base_url=args.lobby_url, headers=headers, timeout=30.0) as http:
        if not wait_until_online(
            http=http, tournament_id=args.tournament, players=args.players, timeout_seconds=args.online_timeout
        ):
            sys.exit(1)

        if not start_tables(http=http, tournament_id=args.tournament, tables=tables):
            sys.exit(1)


if __name__ == "__main__":
    main()
