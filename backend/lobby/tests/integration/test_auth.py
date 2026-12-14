import hashlib
import json
import re
import secrets
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from http.cookies import SimpleCookie
from typing import TYPE_CHECKING
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from starlette.websockets import WebSocketDisconnect

from app.auth.csrf import CSRF_COOKIE_NAME, CSRF_HEADER_NAME
from app.dal.models import AccountType, Player
from app.views.auth_handlers import GUEST_LOGIN_BURST
from tests.integration.conftest import (
    issue_api_token,
    login_with_csrf,
    post_lobby_json,
    register_with_csrf,
)

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator

    from starlette.testclient import TestClient


@pytest.fixture
def app(make_app, tmp_path):
    lobby_assets_dir = tmp_path / "dist"
    lobby_assets_dir.mkdir()

    assets_dir = lobby_assets_dir / "assets"
    assets_dir.mkdir()
    (assets_dir / "lobby-test.js").write_text("console.log('lobby');")
    (assets_dir / "lobby-test.css").write_text("body{}")

    vite_dir = lobby_assets_dir / ".vite"
    vite_dir.mkdir()
    (vite_dir / "manifest.json").write_text(
        json.dumps(
            {
                "src/index.ts": {
                    "file": "assets/lobby-test.js",
                    "css": ["assets/lobby-test.css"],
                    "isEntry": True,
                },
            },
        ),
    )

    return make_app(assets_dir=str(lobby_assets_dir))


def _get_csrf_token(client: TestClient, path: str = "/login") -> str:
    response = client.get(path)
    token = response.cookies.get(CSRF_COOKIE_NAME) or client.cookies.get(CSRF_COOKIE_NAME)
    assert token, f"CSRF cookie not available after GET {path}"
    return token


def _game_session_status_by_key(client: TestClient, api_key: str) -> int:
    assert "session_id" not in client.cookies
    return client.get("/api/game-session", headers={"x-api-key": api_key}).status_code


def _chunked(*chunks: bytes) -> Iterator[bytes]:
    yield from chunks


def _insert_player(client, player: Player) -> None:
    with closing(sqlite3.connect(client.app.state.auth_settings.database_path)) as conn, conn:
        conn.execute(
            "INSERT INTO players (id, username, api_key_hash, data) VALUES (?, ?, ?, ?)",
            (player.user_id, player.username, player.api_key_hash, player.model_dump_json()),
        )


def _insert_bot(client, *, user_id: str, username: str) -> tuple[str, str]:
    raw_api_key = secrets.token_urlsafe(32)
    api_key_hash = hashlib.sha256(raw_api_key.encode()).hexdigest()

    player = Player(
        user_id=user_id,
        username=username,
        password_hash="!",
        account_type=AccountType.BOT,
        api_key_hash=api_key_hash,
    )
    _insert_player(client, player)
    return player.user_id, raw_api_key


def _set_admin_flag(client, *, username: str, is_admin: bool) -> None:
    with closing(sqlite3.connect(client.app.state.auth_settings.database_path)) as conn, conn:
        conn.execute(
            "UPDATE players SET data = json_set(data, '$.is_admin', json(?)) WHERE username = ?",
            (json.dumps(is_admin), username),
        )


def _csrf_headers(client: TestClient) -> dict[str, str]:
    return {CSRF_HEADER_NAME: _get_csrf_token(client)}


_GUEST_LOGIN = "/api/lobby/auth/guest"


class TestAuthEndpoints:
    def test_register_api__when_passwords_differ__should_answer_the_mismatch_without_a_session(self, client):
        response = client.post(
            "/api/lobby/auth/register",
            json={"username": "newuser", "password": "securepass123", "confirm_password": "different"},
            headers=_csrf_headers(client),
        )
        assert response.status_code == 400
        assert response.json() == {"error": "passwords_mismatch", "field": "confirm_password"}
        assert "session_id" not in response.cookies

    def test_login_api__when_credentials_valid__should_set_a_session_cookie_capped_at_ninety_days(self, client):
        register_with_csrf(client, "loginuser")
        client.cookies.delete("session_id")

        response = client.post(
            "/api/lobby/auth/login",
            json={"username": "loginuser", "password": "securepass123"},
            headers=_csrf_headers(client),
        )
        assert response.status_code == 200
        session_cookie = SimpleCookie()
        for header in response.headers.get_list("set-cookie"):
            session_cookie.load(header)
        assert session_cookie["session_id"]["max-age"] == "7776000"

    def test_guest_login_api__when_posted__should_log_in_under_a_guest_name(self, client):
        response = client.post(_GUEST_LOGIN, json={}, headers=_csrf_headers(client))
        assert response.status_code == 200
        assert "session_id" in response.cookies

        user = client.get("/api/lobby/session").json()["user"]
        assert re.fullmatch(r"Nanashi-\d{4}", user["username"])
        assert user["is_guest"] is True

    def test_guest_login_api__when_one_client_exceeds_the_burst__should_refuse_with_429(self, client):
        statuses = []
        for _ in range(GUEST_LOGIN_BURST):
            statuses.append(client.post(_GUEST_LOGIN, json={}, headers=_csrf_headers(client)).status_code)
            client.cookies.delete("session_id")

        response = client.post(_GUEST_LOGIN, json={}, headers=_csrf_headers(client))
        assert statuses == [200] * GUEST_LOGIN_BURST
        assert response.status_code == 429
        assert response.json() == {"error": "guest_rate_limited"}
        assert "session_id" not in response.cookies

    def test_guest_login_api__when_already_logged_in__should_keep_the_current_session(self, client):
        register_with_csrf(client, "seateduser")

        response = client.post(_GUEST_LOGIN, json={}, headers=_csrf_headers(client))
        assert response.status_code == 200
        assert response.json() == {"next": "/"}
        assert "session_id" not in response.cookies

        user = client.get("/api/lobby/session").json()["user"]
        assert user["username"] == "seateduser"
        assert user["is_guest"] is False

    def test_logout_route__when_posted__should_clear_session_and_redirect_to_login(self, client):
        register_with_csrf(client, "logoutuser")
        csrf = client.cookies.get(CSRF_COOKIE_NAME)

        response = client.post("/logout", data={"csrf_token": csrf}, follow_redirects=False)
        assert response.status_code == 303
        assert response.headers["location"] == "/login"

        response = client.get("/", follow_redirects=False)
        assert response.status_code == 303
        location = urlparse(response.headers["location"])
        assert location.path == "/login"
        assert "next" in parse_qs(location.query)


class TestBotCreateRoom:
    def test_bot_create_room_route__when_key_valid__should_create_room_with_four_ai_seats(self, client):
        _, raw_key = _insert_bot(client, user_id="bot-room-id", username="RoomBot")

        response = client.post(
            "/api/rooms",
            json={},
            headers={"x-api-key": raw_key},
        )
        assert response.status_code == 201
        data = response.json()
        assert set(data) == {"room_id", "ws_url"}
        assert data["ws_url"].endswith(f"/ws/rooms/{data['room_id']}")
        room = client.app.state.room_manager.get_room(data["room_id"])
        assert room is not None
        # Empty room: no humans joined yet, all 4 seats are bots
        assert room.num_ai_players == 4

    def test_bot_create_room_route__when_num_ai_players_given__should_return_400(self, client):
        _, raw_key = _insert_bot(client, user_id="bot-room-id", username="RoomBot")

        response = client.post(
            "/api/rooms",
            json={"num_ai_players": 2},
            headers={"x-api-key": raw_key},
        )
        assert response.status_code == 400
        assert "num_ai_players" in response.json()["error"]

    def test_bot_create_room_route__when_min_human_players_given__should_apply_it(self, client):
        _, raw_key = _insert_bot(client, user_id="bot-room-id", username="RoomBot")

        response = client.post(
            "/api/rooms",
            json={"min_human_players": 4},
            headers={"x-api-key": raw_key},
        )
        assert response.status_code == 201
        data = response.json()
        room = client.app.state.room_manager.get_room(data["room_id"])
        assert room is not None
        assert room.min_human_players == 4

    def test_bot_create_room_route__when_min_human_players_out_of_range__should_return_400(self, client):
        _, raw_key = _insert_bot(client, user_id="bot-room-id", username="RoomBot")

        response = client.post(
            "/api/rooms",
            json={"min_human_players": 5},
            headers={"x-api-key": raw_key},
        )
        assert response.status_code == 400
        assert "min_human_players" in response.json()["error"]

    def test_bot_create_room_route__when_min_human_players_not_int__should_return_400(self, client):
        _, raw_key = _insert_bot(client, user_id="bot-room-id", username="RoomBot")

        response = client.post(
            "/api/rooms",
            json={"min_human_players": "four"},
            headers={"x-api-key": raw_key},
        )
        assert response.status_code == 400
        assert "min_human_players" in response.json()["error"]

    def test_bot_create_room_route__when_min_human_players_boolean__should_return_400(self, client):
        _, raw_key = _insert_bot(client, user_id="bot-room-id", username="RoomBot")

        response = client.post(
            "/api/rooms",
            json={"min_human_players": True},
            headers={"x-api-key": raw_key},
        )
        assert response.status_code == 400
        assert "min_human_players" in response.json()["error"]

    def test_bot_create_room_route__when_chunked_body_oversized__should_return_413_without_creating_room(self, client):
        _, raw_key = _insert_bot(client, user_id="bot-room-id", username="RoomBot")

        response = client.post(
            "/api/rooms",
            content=_chunked(b'{"min_human_players": 1, "padding": "', b"x" * 5000, b'"}'),
            headers={"content-type": "application/json", "x-api-key": raw_key},
        )
        assert "content-length" not in response.request.headers
        assert response.status_code == 413
        assert response.json() == {"error": "Request body too large"}
        assert response.headers["x-frame-options"] == "DENY"
        assert client.app.state.room_manager.get_rooms_info() == []

    @pytest.mark.parametrize("body", ["not json", '[{"min_human_players": 1}]'], ids=["not_json", "json_array"])
    def test_bot_create_room_route__when_body_not_a_json_object__should_return_400(self, client, body):
        _, raw_key = _insert_bot(client, user_id="bot-room-id", username="RoomBot")

        response = client.post(
            "/api/rooms",
            content=body,
            headers={"content-type": "application/json", "x-api-key": raw_key},
        )
        assert response.status_code == 400
        assert "Invalid JSON" in response.json()["error"]


def _bot_room_socket_path(client: TestClient, raw_key: str) -> str:
    response = client.post("/api/rooms", json={}, headers={"x-api-key": raw_key})
    assert response.status_code == 201
    return urlparse(response.json()["ws_url"]).path


def _matchmaking_socket_path(_client: TestClient, _raw_key: str) -> str:
    return "/ws/matchmaking"


def _standby_socket_path(_client: TestClient, _raw_key: str) -> str:
    return "/ws/bots/standby?level=medium"


class TestBotLobbySocket:
    @pytest.mark.parametrize(
        ("socket_path", "expected_first_message"),
        [
            pytest.param(
                _bot_room_socket_path,
                {"type": "room_joined", "player_name": "SocketBot", "is_owner": True},
                id="room",
            ),
            pytest.param(
                _matchmaking_socket_path,
                {"type": "queue_joined", "queue_size": 1, "position": 1},
                id="matchmaking",
            ),
            pytest.param(_standby_socket_path, {"type": "standby_joined"}, id="standby"),
        ],
    )
    def test_bot_lobby_socket__when_api_key_header_sent__should_admit_the_bot(
        self, client, socket_path, expected_first_message
    ):
        _, raw_key = _insert_bot(client, user_id="bot-socket-id", username="SocketBot")
        path = socket_path(client, raw_key)
        assert not client.cookies

        with client.websocket_connect(path, headers={"x-api-key": raw_key}) as ws:
            message = ws.receive_json()
        assert {key: message[key] for key in expected_first_message} == expected_first_message

    def test_bot_standby_socket__when_human_api_token_sent__should_refuse_with_bot_account_required(self, client):
        register_with_csrf(client, "humanbot")
        raw_token = issue_api_token(client)
        client.cookies.delete("session_id")

        with client.websocket_connect("/ws/bots/standby", headers={"x-api-key": raw_token}) as ws:
            assert ws.receive_json() == {"type": "error", "message": "bot_account_required"}
            with pytest.raises(WebSocketDisconnect) as rejection:
                ws.receive_json()
        assert rejection.value.code == 4000


def _no_credential(_client: TestClient) -> dict[str, str]:
    return {}


def _unknown_api_key(_client: TestClient) -> dict[str, str]:
    return {"x-api-key": "bogus-key"}


def _human_session(client: TestClient) -> dict[str, str]:
    register_with_csrf(client, "humanuser")
    return {}


AUTH_REQUIRED_BODY = b'{"error":"Authentication required"}'
AUTH_REQUIRED_HEADERS = {"content-type": "application/json", "content-length": "35"}
BOT_REQUIRED_BODY = b'{"error":"Bot account required"}'
BOT_REQUIRED_HEADERS = {"content-type": "application/json", "content-length": "32"}


@dataclass(frozen=True)
class _RejectedRequest:
    credential: Callable[[TestClient], dict[str, str]]
    method: str
    path: str
    status: int
    body: bytes
    headers: dict[str, str]


class TestAuthPolicyWiring:
    @pytest.mark.parametrize(
        "case",
        [
            pytest.param(
                _RejectedRequest(_no_credential, "POST", "/api/rooms", 401, AUTH_REQUIRED_BODY, AUTH_REQUIRED_HEADERS),
                id="no_credential-/api/rooms",
            ),
            pytest.param(
                _RejectedRequest(
                    _unknown_api_key, "POST", "/api/rooms", 401, AUTH_REQUIRED_BODY, AUTH_REQUIRED_HEADERS
                ),
                id="unknown_api_key-/api/rooms",
            ),
            pytest.param(
                _RejectedRequest(_human_session, "POST", "/api/rooms", 403, BOT_REQUIRED_BODY, BOT_REQUIRED_HEADERS),
                id="human_session-/api/rooms",
            ),
            pytest.param(
                _RejectedRequest(
                    _no_credential, "GET", "/", 303, b"", {"location": "/login?next=%2F", "content-length": "0"}
                ),
                id="no_credential-/",
            ),
        ],
    )
    def test_auth_policy__when_credential_not_accepted__should_reject_with_policy_status_and_body(self, client, case):
        headers = case.credential(client)

        response = client.request(case.method, case.path, headers=headers, follow_redirects=False)
        assert response.status_code == case.status
        assert response.content == case.body
        assert {name: response.headers.get(name) for name in case.headers} == case.headers


class TestApiToken:
    def test_api_key_auth__when_human_rotates_token__should_accept_new_key_and_reject_old(self, client, game_server):
        game_server.respond = lambda _request: httpx.Response(404)
        register_with_csrf(client, "owner")
        old_key = issue_api_token(client)
        client.cookies.delete("session_id")

        assert _game_session_status_by_key(client, old_key) == 404

        login_with_csrf(client, "owner")
        new_key = issue_api_token(client)
        client.cookies.delete("session_id")

        assert _game_session_status_by_key(client, old_key) == 401
        assert _game_session_status_by_key(client, new_key) == 404

    def test_api_token_route__when_human_generates__should_answer_token_once_uncached(self, client):
        register_with_csrf(client, "owner")

        before = client.get("/api/lobby/api-token")
        issued = post_lobby_json(client, "/api/lobby/api-token")
        after = client.get("/api/lobby/api-token")

        assert before.json() == {"has_account": True, "has_token": False, "header": "X-API-Key"}
        assert issued.headers["cache-control"] == "no-store"
        assert after.json()["has_token"] is True
        assert issued.json()["token"] not in after.text

    def test_api_token_route__when_guest_posts__should_refuse_with_403(self, client):
        client.get("/login")
        client.post("/api/lobby/auth/guest", json={}, headers={CSRF_HEADER_NAME: client.cookies[CSRF_COOKIE_NAME]})

        refused = post_lobby_json(client, "/api/lobby/api-token")

        assert (refused.status_code, refused.json()) == (403, {"error": "guest_account"})
        assert client.get("/api/lobby/api-token").json()["has_account"] is False


class TestCharacter:
    def test_character_route__when_account_posts__should_save_it_for_the_session(self, client):
        register_with_csrf(client, "owner")

        before = client.get("/api/lobby/session").json()["user"]
        saved = post_lobby_json(client, "/api/lobby/character", {"character": 2})
        after = client.get("/api/lobby/session").json()["user"]

        assert before["character"] is None
        assert (saved.status_code, saved.json()) == (200, {"character": 2})
        assert saved.headers["cache-control"] == "no-store"
        assert after["character"] == 2

    def test_character_route__when_guest_posts__should_refuse_with_403(self, client):
        client.get("/login")
        client.post("/api/lobby/auth/guest", json={}, headers={CSRF_HEADER_NAME: client.cookies[CSRF_COOKIE_NAME]})

        refused = post_lobby_json(client, "/api/lobby/character", {"character": 2})

        assert (refused.status_code, refused.json()) == (403, {"error": "guest_account"})

    def test_character_route__when_id_unknown_or_not_an_integer__should_refuse_with_400(self, client):
        register_with_csrf(client, "owner")

        unknown = post_lobby_json(client, "/api/lobby/character", {"character": 3})
        named = post_lobby_json(client, "/api/lobby/character", {"character": "hiroshi"})

        assert (unknown.status_code, unknown.json()) == (400, {"error": "unknown_character"})
        assert (named.status_code, named.json()) == (400, {"error": "unknown_character"})
        assert client.get("/api/lobby/session").json()["user"]["character"] is None


class TestAdminMonitoringPage:
    def test_monitoring_page__when_admin_flag_granted_then_revoked__should_answer_only_while_granted(self, client):
        register_with_csrf(client, "opsuser")

        before_grant = client.get("/admin/monitoring")
        _set_admin_flag(client, username="opsuser", is_admin=True)
        granted = client.get("/admin/monitoring")
        _set_admin_flag(client, username="opsuser", is_admin=False)
        revoked = client.get("/admin/monitoring")

        assert before_grant.status_code == 404
        assert granted.status_code == 200
        assert 'id="lobby-spa"' in granted.text
        assert revoked.status_code == 404

    def test_monitoring_page__when_guest__should_answer_404(self, client):
        client.post(_GUEST_LOGIN, json={}, headers=_csrf_headers(client))

        assert client.get("/admin/monitoring").status_code == 404


class TestCsrfProtection:
    def test_csrf_protection__when_logout_post_has_no_cookie__should_return_403(self, client):
        register_with_csrf(client, "csrfuser")
        client.cookies.delete(CSRF_COOKIE_NAME)

        response = client.post("/logout", follow_redirects=False)
        assert response.status_code == 403

    def test_csrf_protection__when_login_page_first_visited__should_set_cookie(self, client):
        response = client.get("/login")
        assert CSRF_COOKIE_NAME in response.cookies
