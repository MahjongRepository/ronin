import json
from datetime import UTC, datetime

import pytest
from starlette.datastructures import QueryParams

from app.dal.models import GameHistoryFilter, HistoryGame, PlayedGame, PlayedGameStanding
from app.views.assets import load_vite_manifest, resolve_vite_asset_urls
from app.views.history_handlers import history_entries, history_filter

_VIEWER_USER_ID = "viewer-user-id"


class TestLoadViteManifest:
    def test_load_vite_manifest__when_manifest_missing__should_return_empty_dict(self, tmp_path):
        assert load_vite_manifest(str(tmp_path)) == {}

    def test_load_vite_manifest__when_json_malformed__should_raise_value_error(self, tmp_path):
        vite_dir = tmp_path / ".vite"
        vite_dir.mkdir()
        (vite_dir / "manifest.json").write_text("not valid json{{{")

        with pytest.raises(ValueError, match=r"Malformed manifest\.json"):
            load_vite_manifest(str(tmp_path))

    def test_load_vite_manifest__when_json_not_object__should_raise_type_error(self, tmp_path):
        vite_dir = tmp_path / ".vite"
        vite_dir.mkdir()
        (vite_dir / "manifest.json").write_text('["not", "a", "dict"]')

        with pytest.raises(TypeError, match=r"must be a JSON object"):
            load_vite_manifest(str(tmp_path))

    def test_load_vite_manifest__when_manifest_valid__should_return_dict(self, tmp_path):
        vite_dir = tmp_path / ".vite"
        vite_dir.mkdir()
        manifest = {"src/index.ts": {"file": "assets/game-abc.js", "isEntry": True}}
        (vite_dir / "manifest.json").write_text(json.dumps(manifest))

        assert load_vite_manifest(str(tmp_path)) == manifest


class TestResolveViteAssetUrls:
    def test_resolve_vite_asset_urls__when_manifest_empty__should_return_empty_dict(self):
        assert resolve_vite_asset_urls({}) == {}

    def test_resolve_vite_asset_urls__when_lobby_entry_built__should_resolve_lobby_js_and_css(self):
        manifest = {
            "src/index.ts": {
                "file": "assets/lobby-abc123.js",
                "css": ["assets/lobby-def456.css"],
                "isEntry": True,
            },
        }

        urls = resolve_vite_asset_urls(manifest)
        assert urls == {
            "lobby_js": "/lobby-assets/assets/lobby-abc123.js",
            "lobby_css": "/lobby-assets/assets/lobby-def456.css",
        }

    def test_resolve_vite_asset_urls__when_entry_has_no_file__should_omit_lobby_js(self):
        manifest = {
            "src/index.ts": {"isEntry": True},
        }

        urls = resolve_vite_asset_urls(manifest)
        assert "lobby_js" not in urls


def _make_standing(
    name: str,
    seat: int,
    score: int | None = None,
    final_score: int | None = None,
    user_id: str = "",
) -> PlayedGameStanding:
    return PlayedGameStanding(name=name, seat=seat, user_id=user_id, score=score, final_score=final_score)


class TestHistoryEntries:
    def test_history_entries__when_two_players_share_first_place__should_mark_both_winners(self):
        standings = [
            PlayedGameStanding(name="a", seat=0, score=40000, final_score=200, place=1),
            PlayedGameStanding(name="b", seat=2, score=40000, final_score=200, place=1),
            PlayedGameStanding(name="c", seat=3, score=24000, final_score=-110, place=3),
            PlayedGameStanding(name="d", seat=1, score=16000, final_score=-290, place=4),
        ]
        game = PlayedGame(game_id="g", started_at=datetime.now(UTC), standings=standings)

        [entry] = history_entries([HistoryGame(game=game)], user_id=_VIEWER_USER_ID)
        assert [p["is_winner"] for p in entry["players"]] == [True, True, False, False]

    def test_history_entries__when_viewer_did_not_play__should_link_without_seat(self):
        game = PlayedGame(
            game_id="game-1",
            started_at=datetime.now(UTC),
            standings=[
                _make_standing(name="Alice", seat=2, user_id="alice-user-id"),
                _make_standing(name="Bob", seat=0, user_id=_VIEWER_USER_ID),
            ],
        )

        [entry] = history_entries([HistoryGame(game=game)], user_id="onlooker-user-id")
        assert [player["is_viewer"] for player in entry["players"]] == [False, False]
        assert entry["viewer_replay_url"] == "/play/history/game-1"
        assert entry["ai_review_url"] == "/api/replays/game-1/tenhou.json"

    def test_history_entries__when_start_stored_without_offset__should_send_it_as_utc(self):
        game = PlayedGame(
            game_id="g",
            started_at=datetime(2026, 10, 24, 3, 9, tzinfo=UTC).replace(tzinfo=None),
            ended_at=datetime(2026, 10, 24, 3, 54, tzinfo=UTC),
        )

        [entry] = history_entries([HistoryGame(game=game)], user_id=_VIEWER_USER_ID)
        assert entry["started_at"] == "2026-10-24T03:09:00+00:00"
        assert entry["duration_seconds"] == 2700.0

    def test_history_entries__when_tonpusen__should_carry_the_east_wind(self):
        game = PlayedGame(game_id="g", started_at=datetime.now(UTC), game_type="tonpusen")

        [entry] = history_entries([HistoryGame(game=game)], user_id=_VIEWER_USER_ID)
        assert (entry["game_type"], entry["wind"]) == ("tonpusen", "東")

    def test_history_entries__when_game_type_unknown__should_have_no_wind(self):
        game = PlayedGame(game_id="g", started_at=datetime.now(UTC), game_type="")

        [entry] = history_entries([HistoryGame(game=game)], user_id=_VIEWER_USER_ID)
        assert entry["wind"] is None

    def test_history_entries__when_standings_empty__should_have_no_players(self):
        game = PlayedGame(game_id="g", started_at=datetime.now(UTC), standings=[])

        [entry] = history_entries([HistoryGame(game=game)], user_id=_VIEWER_USER_ID)
        assert entry["players"] == []


class TestHistoryFilter:
    def test_history_filter__when_query_unreadable__should_list_only_the_viewers_games_unfiltered(self):
        query = QueryParams({"scope": "everyone", "type": "sanma", "player": "   ", "tournament": "yes"})

        assert history_filter(query, _VIEWER_USER_ID) == GameHistoryFilter(player_user_id=_VIEWER_USER_ID)

    def test_history_filter__when_every_filter_given__should_list_everyones_matching_games(self):
        query = QueryParams({"scope": "all", "type": "tonpusen", "player": " bob ", "exact": "1", "tournament": "1"})

        assert history_filter(query, _VIEWER_USER_ID) == GameHistoryFilter(
            player_name="bob", player_name_exact=True, game_type="tonpusen", tournament_only=True
        )
