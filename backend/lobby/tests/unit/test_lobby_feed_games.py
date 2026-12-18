import asyncio
import json
from types import SimpleNamespace

from app.bot_pool import BotLevel
from app.game_transition import GameListError, PlayingGame, PlayingGames
from app.lobby_feed.games import PlayingGamesFeed

_GAMES = PlayingGames(
    games=(PlayingGame(game_id="g1", started_at=1_700_000_000.0, game_type="hanchan", players=("A", "B", "C", "D")),),
    playing_user_ids=frozenset(),
)
_NO_BOTS = {BotLevel.MEDIUM: 0, BotLevel.HARD: 0}


async def _maintenance_off() -> bool:
    return False


class _Connection:
    def __init__(self) -> None:
        self.sent: list[str] = []
        self.received = asyncio.Event()

    def send_text(self, text: str) -> None:
        self.sent.append(text)
        self.received.set()

    async def first_message(self) -> None:
        await self.messages(1)

    async def messages(self, count: int) -> None:
        async with asyncio.timeout(1):
            while len(self.sent) < count:
                self.received.clear()
                await self.received.wait()


async def test_playing_games_feed_watch__when_last_watcher_left_mid_interval__should_send_a_new_one_the_list_at_once():
    async def fetch() -> PlayingGames:
        return _GAMES

    feed = PlayingGamesFeed(
        fetch=fetch, read_bot_counts=lambda: _NO_BOTS, read_maintenance_mode=_maintenance_off, interval_seconds=3600
    )
    feed.start()
    alice = SimpleNamespace(connection_id="alice", user_id="alice-id", connection=_Connection())
    bob = SimpleNamespace(connection_id="bob", user_id="bob-id", connection=_Connection())

    feed.watch(alice)
    await alice.connection.first_message()
    feed.unwatch(alice)
    feed.watch(bob)
    await bob.connection.first_message()
    await feed.stop()

    assert bob.connection.sent == alice.connection.sent
    assert len(bob.connection.sent) == 1


async def test_playing_games_feed_poll__when_only_the_bot_counts_changed__should_send_the_list():
    async def fetch() -> PlayingGames:
        return _GAMES

    counts = dict(_NO_BOTS)
    feed = PlayingGamesFeed(
        fetch=fetch, read_bot_counts=lambda: counts, read_maintenance_mode=_maintenance_off, interval_seconds=3600
    )
    alice = SimpleNamespace(connection_id="alice", user_id="alice-id", connection=_Connection())
    feed.watch(alice)

    await feed.poll_once()
    await feed.poll_once()
    counts[BotLevel.HARD] = 3
    await feed.poll_once()

    sent = [json.loads(text) for text in alice.connection.sent]
    assert [message["bots_available"] for message in sent] == [{"medium": 0, "hard": 0}, {"medium": 0, "hard": 3}]
    assert sent[1]["games"] == sent[0]["games"]


async def test_playing_games_feed_watch__when_the_kept_list_predates_the_watchers_game__should_correct_it_at_once():
    answer = _GAMES

    async def fetch() -> PlayingGames:
        return answer

    feed = PlayingGamesFeed(
        fetch=fetch, read_bot_counts=lambda: _NO_BOTS, read_maintenance_mode=_maintenance_off, interval_seconds=3600
    )
    feed.start()
    alice = SimpleNamespace(connection_id="alice", user_id="alice-id", connection=_Connection())
    bob = SimpleNamespace(connection_id="bob", user_id="bob-id", connection=_Connection())

    feed.watch(alice)
    await alice.connection.first_message()
    answer = _GAMES.model_copy(update={"playing_user_ids": frozenset({"bob-id"})})
    feed.watch(bob)
    await bob.connection.messages(2)
    await feed.stop()

    assert [json.loads(text)["playing"] for text in alice.connection.sent] == [False, False]
    assert [json.loads(text)["playing"] for text in bob.connection.sent] == [False, True]


async def test_playing_games_feed_poll__when_maintenance_turns_on_with_game_server_down__should_send_the_kept_list():
    game_server_down = False
    maintenance_mode = False

    async def fetch() -> PlayingGames:
        if game_server_down:
            raise GameListError("down")

        return _GAMES

    async def read_maintenance_mode() -> bool:
        return maintenance_mode

    feed = PlayingGamesFeed(
        fetch=fetch,
        read_bot_counts=lambda: _NO_BOTS,
        read_maintenance_mode=read_maintenance_mode,
        interval_seconds=3600,
    )
    alice = SimpleNamespace(connection_id="alice", user_id="alice-id", connection=_Connection())
    feed.watch(alice)

    await feed.poll_once()
    game_server_down = True
    await feed.poll_once()
    maintenance_mode = True
    await feed.poll_once()

    sent = [json.loads(text) for text in alice.connection.sent]
    assert [message["maintenance_mode"] for message in sent] == [False, True]
    assert sent[1]["games"] == sent[0]["games"]
