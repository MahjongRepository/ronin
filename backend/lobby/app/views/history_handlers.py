from __future__ import annotations

from datetime import UTC
from enum import StrEnum
from typing import TYPE_CHECKING

from app.dal.models import GameHistoryFilter

if TYPE_CHECKING:
    from datetime import datetime

    from starlette.datastructures import QueryParams

    from app.dal.models import HistoryGame, HistoryPage, Tournament

HISTORY_PAGE_SIZE = 24


class HistoryScope(StrEnum):
    MINE = "mine"
    ALL = "all"


_GAME_TYPE_WINDS = {
    "hanchan": "南",
    "tonpusen": "東",
}


def _as_utc(moment: datetime) -> datetime:
    """
    Return ``moment`` with an explicit offset, reading a stored value without one as UTC.
    """
    if moment.tzinfo is None:
        return moment.replace(tzinfo=UTC)

    return moment


def _build_replay_url(game_id: str, seat: int | None = None) -> str:
    """
    Build the replay page link, opening from `seat` when one is given.
    """
    replay_url = f"/play/history/{game_id}"
    if seat is None:
        return replay_url

    return f"{replay_url}?seat={seat}"


def _build_ai_review_url(game_id: str) -> str:
    """
    Build the download link of the game's tenhou.net/6 JSON log, the format AI review tools read.
    """
    return f"/api/replays/{game_id}/tenhou.json"


def history_filter(query: QueryParams, user_id: str) -> GameHistoryFilter:
    """
    Read the history's filter from the query: ``scope=all`` lists everyone's games, any other scope only the viewer's;
    ``type`` keeps one game type the history can name, ``tournament=1`` only tournament games, and ``player`` the games
    with a player whose name holds it, or is it with ``exact=1``.

    A filter it cannot read filters nothing.
    """
    game_type = query.get("type")
    player_name = query.get("player", "").strip()
    return GameHistoryFilter(
        player_user_id=None if query.get("scope") == HistoryScope.ALL else user_id,
        player_name=player_name or None,
        player_name_exact=query.get("exact") == "1",
        game_type=game_type if game_type in _GAME_TYPE_WINDS else None,
        tournament_only=query.get("tournament") == "1",
    )


def _tournament_entry(tournament: Tournament | None) -> dict | None:
    if tournament is None:
        return None

    return {"name": tournament.name, "url": f"/tournaments/{tournament.id}"}


def history_page(page: HistoryPage, user_id: str) -> dict:
    """
    Turn a history page into the history view's JSON: its entries, the count of every game the filter matches, and the
    cursor of the next page, None on the last one.
    """
    return {
        "games": history_entries(page.games, user_id),
        "total": page.total,
        "next_before": page.games[-1].game.game_id if page.has_more else None,
    }


def history_entries(entries: list[HistoryGame], user_id: str) -> list[dict]:
    """
    Turn history games into the history view's JSON entries, standings in their stored order.

    Every standing in first place is a winner, so tied leaders both are; a game stored without places has its first
    standing win.

    A game the viewer played links its replay from their seat; the shareable link never carries one. The wind is the
    game type's glyph, or None for a type the history cannot name.
    """
    result = []
    for entry in entries:
        game = entry.game
        has_scores = game.standings and game.standings[0].final_score is not None
        viewer_seat = None
        players = []
        for i, s in enumerate(game.standings):
            is_viewer = s.user_id == user_id
            if is_viewer:
                viewer_seat = s.seat

            place = s.place if s.place is not None else i + 1

            players.append(
                {
                    "name": s.name,
                    "score": s.score,
                    "final_score": s.final_score,
                    "is_winner": has_scores and place == 1,
                    "is_viewer": is_viewer,
                },
            )

        started_at = _as_utc(game.started_at)
        duration_seconds = None
        if game.ended_at:
            duration_seconds = (_as_utc(game.ended_at) - started_at).total_seconds()

        result.append(
            {
                "game_id": game.game_id,
                "started_at": started_at.isoformat(),
                "num_rounds_played": game.num_rounds_played,
                "duration_seconds": duration_seconds,
                "game_type": game.game_type,
                "wind": _GAME_TYPE_WINDS.get(game.game_type),
                "players": players,
                "replay_url": _build_replay_url(game.game_id),
                "viewer_replay_url": _build_replay_url(game.game_id, viewer_seat),
                "ai_review_url": _build_ai_review_url(game.game_id),
                "tournament": _tournament_entry(entry.tournament),
            },
        )

    return result
