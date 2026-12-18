import json
import sqlite3
from contextlib import closing
from datetime import UTC, datetime, timedelta
from functools import partial

import httpx
import pytest

from app.auth.csrf import CSRF_COOKIE_NAME, CSRF_HEADER_NAME
from app.dal.models import GameEndReason, PlayedGame, PlayedGameStanding
from app.views.history_handlers import HISTORY_PAGE_SIZE
from tests.integration.conftest import post_lobby_json, register_with_csrf, session_user_id


class TestLobbySessionRoute:
    def test_lobby_session_route__when_guest__should_report_a_guest_without_character(self, client):
        client.get("/login")
        client.post("/api/lobby/auth/guest", json={}, headers={CSRF_HEADER_NAME: client.cookies[CSRF_COOKIE_NAME]})

        response = client.get("/api/lobby/session")

        assert response.headers["cache-control"] == "no-store"
        payload = response.json()
        assert payload["user"]["username"].startswith("Nanashi-")
        assert payload["user"]["is_guest"] is True
        assert payload["user"]["character"] is None
        assert payload["limits"] == {
            "username_min_length": 3,
            "username_max_length": 16,
            "password_min_length": 8,
            "password_max_length": 72,
        }


class TestLobbyRoomsRoute:
    def test_lobby_rooms_route__when_user_is_seated__should_name_their_room(self, client):
        register_with_csrf(client, "alice")
        room = client.app.state.room_manager.create_room("my-room-id")
        with client.websocket_connect("/ws/rooms/my-room-id") as ws:
            ws.receive_json()
            response = client.get("/api/lobby/rooms")

        payload = response.json()
        assert payload["my_room"] == "my-room-id"
        assert [listed["name"] for listed in payload["rooms"]] == [room.name]
        assert payload["lobby_ws_url"] == "ws://testserver/ws/lobby"

    def test_lobby_create_room_route__when_csrf_header_stale__should_answer_a_token_that_succeeds_on_retry(
        self, client
    ):
        register_with_csrf(client, "alice")

        rejected = client.post("/api/lobby/rooms", json={}, headers={CSRF_HEADER_NAME: "stale-token"})
        retried = client.post("/api/lobby/rooms", json={}, headers={CSRF_HEADER_NAME: rejected.json()["csrf_token"]})

        assert rejected.status_code == 403
        assert rejected.json()["error"] == "csrf_invalid"
        assert rejected.headers["cache-control"] == "no-store"
        assert retried.status_code == 201
        assert [room["room_id"] for room in client.app.state.room_manager.get_rooms_info()] == [
            retried.json()["room_id"]
        ]

    def test_lobby_create_room_route__when_maintenance_mode__should_refuse_and_the_rooms_route_should_report_it(
        self, client
    ):
        register_with_csrf(client, "alice")
        client.portal.call(partial(client.app.state.ronin_settings_repo.set_maintenance_mode, enabled=True))

        refused = post_lobby_json(client, "/api/lobby/rooms")
        listed = client.get("/api/lobby/rooms").json()

        assert refused.status_code == 503
        assert refused.json() == {"error": "maintenance_mode"}
        assert listed["maintenance_mode"] is True
        assert listed["rooms"] == []

    def test_lobby_create_room_route__should_answer_the_new_room_with_the_config_the_room_route_serves(self, client):
        register_with_csrf(client, "alice")

        created = post_lobby_json(client, "/api/lobby/rooms").json()
        served = client.get(f"/api/lobby/rooms/{created['room_id']}").json()

        assert created == {"room_id": created["room_id"], **served}

    def test_lobby_create_room_route__when_unlisted__should_open_the_room_off_the_lobby_list(self, client):
        register_with_csrf(client, "alice")

        created = post_lobby_json(client, "/api/lobby/rooms", {"listed": False})
        listed = client.get("/api/lobby/rooms").json()["rooms"]

        assert created.status_code == 201
        assert client.get(f"/api/lobby/rooms/{created.json()['room_id']}").status_code == 200
        assert listed == []

    @pytest.mark.parametrize(
        ("fetch_site", "sets_cookie"), [("same-origin", True), ("cross-site", False)], ids=["same_origin", "cross_site"]
    )
    def test_lobby_create_room_route__when_csrf_cookie_gone__should_set_a_new_one_only_for_a_same_origin_post(
        self, client, fetch_site, sets_cookie
    ):
        register_with_csrf(client, "alice")
        client.cookies.delete(CSRF_COOKIE_NAME)

        rejected = client.post(
            "/api/lobby/rooms", json={}, headers={CSRF_HEADER_NAME: "stale-token", "sec-fetch-site": fetch_site}
        )

        assert rejected.status_code == 403
        assert rejected.json()["error"] == "csrf_invalid"
        new_cookie = rejected.cookies.get(CSRF_COOKIE_NAME)
        if not sets_cookie:
            assert new_cookie is None
            return

        assert new_cookie == rejected.json()["csrf_token"]
        retried = client.post(
            "/api/lobby/rooms", json={}, headers={CSRF_HEADER_NAME: new_cookie, "sec-fetch-site": fetch_site}
        )
        assert retried.status_code == 201


class TestLobbyRoomRoute:
    def test_lobby_room_route__when_room_exists__should_answer_its_name_socket_and_chat_limit_uncached(self, client):
        register_with_csrf(client, "alice")
        room = client.app.state.room_manager.create_room("room-42")

        response = client.get("/api/lobby/rooms/room-42")

        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json() == {
            "room_name": room.name,
            "ws_url": "ws://testserver/ws/rooms/room-42",
            "chat_max_length": 1000,
        }

    @pytest.mark.parametrize(
        ("game_session_status", "game_url"),
        [(200, "/play/game%201"), (404, None), (500, None)],
        ids=["playing", "not_playing", "lookup_failed"],
    )
    def test_lobby_room_route__when_room_not_found__should_answer_404_with_the_users_live_game_page(
        self, client, game_server, game_session_status, game_url
    ):
        register_with_csrf(client, "alice")
        game_server.respond = lambda _request: httpx.Response(
            game_session_status, json={"game_id": "game 1", "game_ticket": "ticket", "seat_version": 0}
        )

        response = client.get("/api/lobby/rooms/gone-room")

        assert response.status_code == 404
        assert response.json() == {"error": "room_not_found", "game_url": game_url}


class TestLobbyHistoryRoute:
    def test_lobby_history_route__when_another_user_held_the_viewers_name__should_mark_only_the_viewers_standing(
        self, client
    ):
        register_with_csrf(client, "gamesuser")
        viewer_id = session_user_id(client)
        started_at = datetime(2026, 10, 24, 3, 9, tzinfo=UTC)
        client.app.state.game_repo.create_game(
            PlayedGame(
                game_id="name-reuse-game",
                started_at=started_at,
                ended_at=started_at + timedelta(minutes=45),
                end_reason=GameEndReason.COMPLETED,
                game_type="hanchan",
                num_rounds_played=8,
                standings=[
                    PlayedGameStanding(name="gamesuser", seat=0, user_id="earlier-holder", score=41000, final_score=51),
                    PlayedGameStanding(name="gamesuser", seat=2, user_id=viewer_id, score=27000, final_score=7),
                    PlayedGameStanding(name="Tsumogiri 1", seat=1, score=19000, final_score=-21),
                    PlayedGameStanding(name="Tsumogiri 2", seat=3, score=13000, final_score=-37),
                ],
            ),
        )

        response = client.get("/api/lobby/history")

        assert response.headers["cache-control"] == "no-store"
        assert response.json() == {
            "games": [
                {
                    "game_id": "name-reuse-game",
                    "started_at": "2026-10-24T03:09:00+00:00",
                    "num_rounds_played": 8,
                    "duration_seconds": 2700.0,
                    "game_type": "hanchan",
                    "wind": "南",
                    "players": [
                        {"name": "gamesuser", "score": 41000, "final_score": 51, "is_winner": True, "is_viewer": False},
                        {"name": "gamesuser", "score": 27000, "final_score": 7, "is_winner": False, "is_viewer": True},
                        {
                            "name": "Tsumogiri 1",
                            "score": 19000,
                            "final_score": -21,
                            "is_winner": False,
                            "is_viewer": False,
                        },
                        {
                            "name": "Tsumogiri 2",
                            "score": 13000,
                            "final_score": -37,
                            "is_winner": False,
                            "is_viewer": False,
                        },
                    ],
                    "replay_url": "/play/history/name-reuse-game",
                    "viewer_replay_url": "/play/history/name-reuse-game?seat=2",
                    "ai_review_url": "/api/replays/name-reuse-game/tenhou.json",
                    "tournament": None,
                }
            ],
            "total": 1,
            "next_before": None,
        }

    def test_lobby_history_route__when_others_played_more_than_a_page__should_page_them_only_for_scope_all(
        self, client
    ):
        register_with_csrf(client, "gamesuser")
        now = datetime.now(UTC)
        game_ids = [f"ordered-game-{index:02}" for index in range(HISTORY_PAGE_SIZE + 1)]
        for index, game_id in enumerate(game_ids):
            client.app.state.game_repo.create_game(
                PlayedGame(
                    game_id=game_id,
                    started_at=now - timedelta(hours=len(game_ids) - index),
                    end_reason=GameEndReason.COMPLETED,
                    game_type="hanchan",
                    standings=[PlayedGameStanding(name="other", seat=0, user_id="other-user-id")],
                ),
            )

        own = client.get("/api/lobby/history").json()
        first = client.get("/api/lobby/history", params={"scope": "all"}).json()
        rest = client.get("/api/lobby/history", params={"scope": "all", "before": first["next_before"]}).json()

        assert (own["games"], own["total"]) == ([], 0)
        assert [game["game_id"] for game in first["games"]] == game_ids[:0:-1]
        assert (first["total"], first["next_before"]) == (HISTORY_PAGE_SIZE + 1, game_ids[1])
        assert ([game["game_id"] for game in rest["games"]], rest["next_before"]) == ([game_ids[0]], None)


def _insert_player_stats(client, *, user_id: str, game_type: str, data: dict) -> None:
    with closing(sqlite3.connect(client.app.state.auth_settings.database_path)) as conn, conn:
        conn.execute(
            "INSERT INTO player_stats (user_id, game_type, data) VALUES (?, ?, ?)",
            (user_id, game_type, json.dumps(data)),
        )


class TestLobbyStatsRoute:
    def test_lobby_stats__when_user_has_a_sparse_row__should_answer_only_their_category_with_absent_counters_as_zero(
        self, client
    ):
        register_with_csrf(client, "statsuser")
        _insert_player_stats(
            client,
            user_id=session_user_id(client),
            game_type="hanchan",
            data={
                "places": [1, 0, 0, 0],
                "rounds": 8,
                "yaku": {"1": 1},
                "score_delta": -12300,
                "win_limits": {"mangan": 1},
            },
        )
        _insert_player_stats(client, user_id="other-user-id", game_type="tonpusen", data={"rounds": 4})

        response = client.get("/api/lobby/stats")

        assert response.headers["cache-control"] == "no-store"
        assert response.json() == {
            "username": "statsuser",
            "is_bot": False,
            "categories": [
                {
                    "game_type": "hanchan",
                    "places": [1, 0, 0, 0],
                    "final_score_tenths": 0,
                    "negative": 0,
                    "tobi": 0,
                    "rounds": 8,
                    "wins_riichi": 0,
                    "wins_open": 0,
                    "wins_dama": 0,
                    "tsumo": 0,
                    "deal_ins": 0,
                    "riichi": 0,
                    "called": 0,
                    "win_points": 0,
                    "win_turns": 0,
                    "max_dealer_repeats": 0,
                    "yaku": {"1": 1},
                    "exhaustive_draws": 0,
                    "tenpai_at_draw": 0,
                    "deal_in_points": 0,
                    "riichi_deal_ins": 0,
                    "called_deal_ins": 0,
                    "score_delta": -12300,
                    "win_limits": {"mangan": 1},
                    "win_han": 0,
                    "dealer_rounds": 0,
                    "dealer_wins": 0,
                    "riichi_chasing": 0,
                    "riichi_chased": 0,
                    "riichi_turns": 0,
                    "wins_uradora": 0,
                    "riichi_multi_wait": 0,
                    "riichi_furiten": 0,
                }
            ],
        }

    def test_lobby_stats_players__when_accounts_have_stats__should_list_every_account_by_name_with_bots_marked(
        self, client
    ):
        register_with_csrf(client, "zed")
        zed_id = session_user_id(client)
        with closing(sqlite3.connect(client.app.state.auth_settings.database_path)) as conn, conn:
            conn.execute(
                "INSERT INTO players (id, username, data) VALUES (?, ?, ?)",
                ("bot-id", "ai-amy", json.dumps({"account_type": "bot"})),
            )
        one_game = [0, 1, 0, 0]
        _insert_player_stats(client, user_id=zed_id, game_type="hanchan", data={"places": one_game, "riichi": 2})
        _insert_player_stats(
            client, user_id="bot-id", game_type="tonpusen", data={"places": one_game, "yaku": {"1": 2}}
        )
        _insert_player_stats(client, user_id="gone-user-id", game_type="hanchan", data={"places": one_game})

        response = client.get("/api/lobby/stats/players")

        assert response.headers["cache-control"] == "no-store"
        table_zeros = {
            "rounds": 0,
            "wins_riichi": 0,
            "wins_open": 0,
            "wins_dama": 0,
            "deal_ins": 0,
            "called": 0,
            "score_delta": 0,
        }
        assert response.json() == {
            "players": [
                {
                    "username": "ai-amy",
                    "is_bot": True,
                    "game_type": "tonpusen",
                    "places": one_game,
                    "riichi": 0,
                    **table_zeros,
                },
                {
                    "username": "zed",
                    "is_bot": False,
                    "game_type": "hanchan",
                    "places": one_game,
                    "riichi": 2,
                    **table_zeros,
                },
            ],
        }

    def test_lobby_player_stats__when_name_differs_in_case__should_answer_that_accounts_categories_only(self, client):
        register_with_csrf(client, "Zed")
        _insert_player_stats(client, user_id=session_user_id(client), game_type="hanchan", data={"riichi": 3})
        _insert_player_stats(client, user_id="other-user-id", game_type="hanchan", data={"riichi": 9})

        response = client.get("/api/lobby/stats/players/zed")

        assert response.headers["cache-control"] == "no-store"
        body = response.json()
        assert (body["username"], body["is_bot"]) == ("Zed", False)
        assert [(category["game_type"], category["riichi"]) for category in body["categories"]] == [("hanchan", 3)]

    def test_lobby_player_stats__when_no_account_has_the_name__should_answer_404_player_not_found(self, client):
        register_with_csrf(client, "Zed")

        response = client.get("/api/lobby/stats/players/nobody")

        assert response.status_code == 404
        assert response.json() == {"error": "player_not_found"}

    def test_lobby_stats__when_guest__should_refuse_own_stats_and_serve_other_players(self, client):
        register_with_csrf(client, "Zed")
        _insert_player_stats(client, user_id=session_user_id(client), game_type="hanchan", data={"riichi": 3})
        client.cookies.clear()
        client.get("/login")
        client.post("/api/lobby/auth/guest", json={}, headers={CSRF_HEADER_NAME: client.cookies[CSRF_COOKIE_NAME]})

        response = client.get("/api/lobby/stats")

        assert response.status_code == 403
        assert response.json() == {"error": "guest_account"}
        assert response.headers["cache-control"] == "no-store"
        assert [player["username"] for player in client.get("/api/lobby/stats/players").json()["players"]] == ["Zed"]
        assert client.get("/api/lobby/stats/players/Zed").json()["username"] == "Zed"
