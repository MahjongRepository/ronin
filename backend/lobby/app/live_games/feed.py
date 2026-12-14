from __future__ import annotations

import asyncio
import contextlib
import json
from typing import TYPE_CHECKING

import structlog

from app.game_transition import GameListError
from app.tasks import cancel_and_wait

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable, Mapping

    from app.bot_pool import BotLevel
    from app.game_transition import PlayingGame
    from app.players import LobbyPlayer

logger = structlog.get_logger()

PLAYING_GAMES = "games"

type _Snapshot = tuple[tuple[PlayingGame, ...], dict[BotLevel, int]]


class PlayingGamesFeed:
    """
    The games the game server plays, with the standby pool's idle bots per level, pushed to every lobby page that
    watches them.

    The game server never calls the lobby, so one task polls its list every interval while anyone watches, reads the bot
    counts beside it, and sends every watcher the whole list with the counts, encoded once, whenever either changed. A
    new watcher gets the last list at once; with none kept (nobody watched since the last watcher left), it wakes the
    poll, which sends it. A failed poll keeps the last list and is logged once until a poll succeeds again; the counts
    wait for it. Every method but the poll is one synchronous step on the event loop, so no lock is needed.
    """

    def __init__(
        self,
        *,
        fetch: Callable[[], Awaitable[tuple[PlayingGame, ...]]],
        read_bot_counts: Callable[[], Mapping[BotLevel, int]],
        interval_seconds: float,
    ) -> None:
        self._fetch = fetch
        self._read_bot_counts = read_bot_counts
        self._interval_seconds = interval_seconds
        self._watchers: dict[str, LobbyPlayer] = {}
        self._watched = asyncio.Event()
        self._poll_now = asyncio.Event()
        self._snapshot: _Snapshot | None = None
        self._failing = False
        self._task: asyncio.Task[None] | None = None

    def watch(self, watcher: LobbyPlayer) -> None:
        """
        Send the watcher every change of the list from now on, starting with the list kept, if any.
        """
        self._watchers[watcher.connection_id] = watcher
        self._watched.set()
        if self._snapshot is None:
            self._poll_now.set()
            return

        watcher.connection.send_text(_encode(self._snapshot))

    def unwatch(self, watcher: LobbyPlayer) -> None:
        """
        Stop sending to the watcher; once nobody watches, stop polling and forget the list.
        """
        self._watchers.pop(watcher.connection_id, None)
        if not self._watchers:
            self._watched.clear()
            self._snapshot = None

    def start(self) -> None:
        """
        Start the polling task.
        """
        self._task = asyncio.create_task(self._poll_loop())

    async def stop(self) -> None:
        """
        Cancel the polling task.
        """
        if self._task is not None:
            await cancel_and_wait([self._task])
            self._task = None

    async def poll_once(self) -> None:
        """
        Fetch the list, read the bot counts, and send both to every watcher when either changed; a list fetched after
        the last watcher left is dropped.
        """
        try:
            games = await self._fetch()
        except GameListError as e:
            if not self._failing:
                logger.warning("playing games lookup failed, keeping the last list", error=str(e))

            self._failing = True
            return

        if self._failing:
            logger.info("playing games lookup recovered")

        self._failing = False
        snapshot = (games, dict(self._read_bot_counts()))
        if not self._watchers or snapshot == self._snapshot:
            return

        self._snapshot = snapshot
        payload = _encode(snapshot)
        for watcher in self._watchers.values():
            watcher.connection.send_text(payload)

    async def _poll_loop(self) -> None:
        """
        Run a poll every interval while anyone watches, or sooner when a watcher waits for a list; a failed poll is
        logged and the next one still runs.
        """
        while True:
            await self._watched.wait()
            self._poll_now.clear()
            try:
                await self.poll_once()
            except Exception:
                logger.exception("playing games poll failed")

            with contextlib.suppress(TimeoutError):
                async with asyncio.timeout(self._interval_seconds):
                    await self._poll_now.wait()


def _encode(snapshot: _Snapshot) -> str:
    games, bot_counts = snapshot
    return json.dumps(
        {
            "type": PLAYING_GAMES,
            "games": [game.model_dump(mode="json") for game in games],
            "bots_available": bot_counts,
        }
    )
