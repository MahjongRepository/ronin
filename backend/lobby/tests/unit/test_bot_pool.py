from __future__ import annotations

from typing import TYPE_CHECKING

from app.bot_pool import BotLevel, BotPool
from tests.conftest import make_player

if TYPE_CHECKING:
    from app.players import LobbyPlayer


def _no_conflict(_user_id: str) -> str | None:
    return None


def _make_bot(user_id: str, connection_id: str) -> LobbyPlayer:
    return make_player(connection_id=connection_id, user_id=user_id, username=f"ai-{user_id}")


def _pool_with(levels: dict[str, BotLevel], *, reported_counts: list[dict[BotLevel, int]]) -> BotPool:
    pool = BotPool(find_conflict=_no_conflict, on_counts_changed=reported_counts.append)
    for bot_id, level in levels.items():
        pool.add(_make_bot(bot_id, connection_id=f"c-{bot_id}"), level)

    return pool


def test_bot_pool_claim__when_bots_are_idle__should_claim_the_asked_number_per_level_and_hold_them_in_flight():
    medium_ids = {"m1", "m2", "m3"}
    hard_ids = {"h1", "h2"}
    reported_counts: list[dict[BotLevel, int]] = []
    pool = _pool_with(
        {**dict.fromkeys(sorted(medium_ids), BotLevel.MEDIUM), **dict.fromkeys(sorted(hard_ids), BotLevel.HARD)},
        reported_counts=reported_counts,
    )

    claimed_bots = pool.claim({BotLevel.MEDIUM: 2, BotLevel.HARD: 1})

    claimed_ids = {bot.user_id for bot in claimed_bots}
    assert len(claimed_bots) == len(claimed_ids) == 3
    assert len(claimed_ids & medium_ids) == 2
    assert len(claimed_ids & hard_ids) == 1
    assert all(pool.is_claimed(bot_id) and not pool.is_standing_by(bot_id) for bot_id in claimed_ids)
    assert {bot_id for bot_id in medium_ids | hard_ids if pool.is_standing_by(bot_id)} == (
        medium_ids | hard_ids
    ) - claimed_ids
    assert pool.idle_counts() == {BotLevel.MEDIUM: 1, BotLevel.HARD: 1}
    assert reported_counts[-1] == pool.idle_counts()


def test_bot_pool_claim__when_a_level_is_short__should_claim_no_bot():
    reported_counts: list[dict[BotLevel, int]] = []
    pool = _pool_with(
        {"m1": BotLevel.MEDIUM, "m2": BotLevel.MEDIUM, "h1": BotLevel.HARD}, reported_counts=reported_counts
    )
    reported_before_claim = len(reported_counts)

    assert pool.claim({BotLevel.MEDIUM: 1, BotLevel.HARD: 2}) == []

    assert pool.idle_counts() == {BotLevel.MEDIUM: 2, BotLevel.HARD: 1}
    assert not any(pool.is_claimed(bot_id) for bot_id in ("m1", "m2", "h1"))
    assert len(reported_counts) == reported_before_claim


def test_bot_pool_add__when_the_user_is_already_idle__should_hand_the_entry_to_the_new_connection():
    pool = BotPool(find_conflict=_no_conflict)
    first = _make_bot("bot1", connection_id="c1")
    second = _make_bot("bot1", connection_id="c2")

    assert pool.add(first, BotLevel.MEDIUM) is None
    assert pool.add(second, BotLevel.MEDIUM) is first

    assert pool.remove("c1") is False
    assert pool.claim({BotLevel.MEDIUM: 2}) == []
    assert pool.claim({BotLevel.MEDIUM: 1}) == [second]
