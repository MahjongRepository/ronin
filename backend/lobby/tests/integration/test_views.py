import json
from datetime import UTC, datetime, timedelta
from http import HTTPStatus
from typing import TYPE_CHECKING
from urllib.parse import urlencode

import httpx
import pytest
from starlette.applications import Starlette
from starlette.responses import HTMLResponse, PlainTextResponse
from starlette.routing import Route

from app.auth.csrf import CSRF_COOKIE_NAME
from app.dal.models import GameEndReason, PlayedGame, PlayedGameStanding
from tests.conftest import open_client
from tests.integration.conftest import grant_admin, register_with_csrf, session_user_id

if TYPE_CHECKING:
    from collections.abc import Callable

    from starlette.testclient import TestClient

_GAME_CLIENT_INDEX = (
    '<html lang="en"><div id="page-loader"></div>'
    '<script type="module" src="/game-assets/v2/assets/index-v2.js"></script>'
)
_GAME_CLIENT_PAGE_EN = (
    '<html lang="en"><div id="page-loader" data-loading="Loading…"></div>'
    '<script type="module" src="/game-assets/v2/assets/index-v2.js"></script>'
)


def _create_lobby_assets(assets_dir):
    built_dir = assets_dir / "assets"
    built_dir.mkdir(parents=True)
    (built_dir / "lobby-test.js").write_text("console.log('lobby');")
    (built_dir / "lobby-test.css").write_text("body { color: red; }")

    vite_dir = assets_dir / ".vite"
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


def _create_game_client_build(game_client_dir, *, index, script_name, script):
    built_dir = game_client_dir / "assets"
    built_dir.mkdir(parents=True)
    (built_dir / script_name).write_text(script)
    (game_client_dir / "index.html").write_text(index)


@pytest.fixture
def app(make_app, tmp_path, monkeypatch):
    monkeypatch.setattr("app.server.app.APP_VERSION", "dev")
    assets_dir = tmp_path / "lobby-dist"
    game_client_v2_dir = tmp_path / "game-v2-dist"
    _create_lobby_assets(assets_dir)
    _create_game_client_build(
        game_client_v2_dir, index=_GAME_CLIENT_INDEX, script_name="index-v2.js", script="console.log('game v2');"
    )
    return make_app(
        assets_dir=str(assets_dir),
        game_client_v2_dir=str(game_client_v2_dir),
    )


_SPA_SHELL_ROUTES = [
    *(
        (path, HTTPStatus.SEE_OTHER)
        for path in [
            "/",
            "/rooms/any-room",
            "/games",
            "/settings",
            "/tournaments",
            "/admin/monitoring",
        ]
    ),
    *((path, HTTPStatus.OK) for path in ["/login", "/register", "/storybook"]),
]


@pytest.mark.parametrize(("path", "signed_out_status"), _SPA_SHELL_ROUTES)
def test_spa_shell_route__when_requested__should_answer_the_shell_and_send_signed_out_users_of_protected_ones_to_login(
    client: TestClient,
    path: str,
    signed_out_status: HTTPStatus,
):
    signed_out = client.get(path, params={"notice": "x"}, follow_redirects=False)
    assert signed_out.status_code == signed_out_status
    if signed_out_status == HTTPStatus.SEE_OTHER:
        assert signed_out.headers["location"] == f"/login?{urlencode({'next': f'{path}?notice=x'})}"

    register_with_csrf(client, "shelluser")
    grant_admin(client, "shelluser")
    client.cookies.delete(CSRF_COOKIE_NAME)
    client.cookies.set("lang", "ja")
    response = client.get(path)
    assert response.status_code == 200
    assert '<html lang="ja"' in response.text
    assert '<main class="container" id="lobby-spa">' in response.text
    assert f'<meta name="csrf-token" content="{response.cookies[CSRF_COOKIE_NAME]}">' in response.text
    assert '<meta name="ronin-app-version" content="dev">' in response.text
    assert '<meta name="ronin-release-url" content="">' in response.text
    assert f'<meta name="ronin-current-year" content="{datetime.now(tz=UTC).year}">' in response.text
    assert '<meta name="ronin-dev-mode" content="true">' in response.text
    assert '<link rel="stylesheet" href="/lobby-assets/assets/lobby-test.css">' in response.text
    assert '<script type="module" src="/lobby-assets/assets/lobby-test.js"></script>' in response.text
    assert "lobby-nav-link" not in response.text


@pytest.mark.parametrize(
    ("path", "location"), [("/history", "/games"), ("/history?scope=all&type=hanchan", "/games?scope=all&type=hanchan")]
)
def test_old_history_address__when_visited__should_redirect_permanently_to_games_keeping_query(
    client: TestClient, path: str, location: str
):
    response = client.get(path, follow_redirects=False)
    assert response.status_code == HTTPStatus.MOVED_PERMANENTLY
    assert response.headers["location"] == location


class TestLobbyViews:
    @pytest.fixture
    def client(self, client):
        register_with_csrf(client, "viewuser")
        return client

    def test_static_css_route__should_serve_stylesheet(self, client):
        response = client.get("/static/styles/lobby.css")
        assert response.status_code == 200
        assert "text/css" in response.headers["content-type"]

    @pytest.mark.parametrize("path", ["/play/test-game", "/play/history/test-game", "/play/storybook"])
    @pytest.mark.parametrize("query", ["", "?debug"])
    def test_play_page__when_visited__should_serve_game_client_index(self, client, path, query):
        response = client.get(f"{path}{query}")
        assert response.status_code == 200
        assert "text/html" in response.headers["content-type"]
        assert response.text == _GAME_CLIENT_PAGE_EN

    @pytest.mark.parametrize(
        "page", ["board", "discards", "hand", "melds", "rotate", "decisions", "replay", "sounds", "stickers"]
    )
    def test_storybook_page__when_visited__should_serve_game_client_index(self, client, page):
        response = client.get(f"/play/storybook/{page}")
        assert response.status_code == 200
        assert response.text == _GAME_CLIENT_PAGE_EN

    def test_play_page__when_lang_cookie_set__should_stamp_its_language_and_loading_line(self, client):
        client.cookies.set("lang", "ru")
        response = client.get("/play/test-game")
        assert response.text == (
            '<html lang="ru"><div id="page-loader" data-loading="Загрузка…"></div>'
            '<script type="module" src="/game-assets/v2/assets/index-v2.js"></script>'
        )

    def test_play_page__when_index_missing__should_render_the_503_error_page(self, make_app, tmp_path):
        game_client_dir = tmp_path / "empty-game-dist"
        game_client_dir.mkdir()

        app = make_app(game_client_v2_dir=str(game_client_dir))
        with open_client(app) as c:
            register_with_csrf(c, "testuser")

            response = c.get("/play/test-game", headers={"accept": "text/html"})
            assert response.status_code == 503
            assert response.headers["content-type"].startswith("text/html")
            assert '<meta name="ronin-error-code" content="server">' in response.text
            assert "Game client assets not available" not in response.text

    def test_game_assets_route__when_asset_requested__should_serve_it(self, client):
        response = client.get("/game-assets/v2/assets/index-v2.js")
        assert response.status_code == 200
        assert "javascript" in response.headers["content-type"]
        assert response.text == "console.log('game v2');"

    def test_game_assets_route__when_dir_missing__should_not_mount(self, make_app, tmp_path):
        app = make_app(game_client_v2_dir=str(tmp_path / "no-such-dir"))
        route_names = {r.name for r in app.routes}
        assert "game_assets" not in route_names

    def test_lobby_assets_route__when_asset_requested__should_serve_it(self, client):
        response = client.get("/lobby-assets/assets/lobby-test.js")
        assert response.status_code == 200
        assert response.text == "console.log('lobby');"


def test_legal_page__when_production__should_hand_the_chrome_the_release_and_no_dev_links(
    make_app: Callable[..., Starlette],
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr("app.server.app.APP_VERSION", "1.0.0")
    with open_client(make_app()) as client:
        response = client.get("/terms")
        assert response.status_code == 200
        assert '<meta name="ronin-app-version" content="1.0.0">' in response.text
        assert (
            '<meta name="ronin-release-url" content="https://github.com/MahjongRepository/ronin/releases/tag/1.0.0">'
            in response.text
        )
        assert '<meta name="ronin-dev-mode" content="false">' in response.text


@pytest.mark.parametrize("path", ["/play/analysis", "/play/board"])
def test_public_play_page__when_signed_out__should_serve_game_client_index(client: TestClient, path: str):
    response = client.get(path, follow_redirects=False)
    assert response.status_code == 200
    assert response.text == _GAME_CLIENT_PAGE_EN


@pytest.mark.parametrize("path", ["/storybook", "/play/storybook", "/play/storybook/board"])
def test_storybook_page__when_production__should_return_not_found(
    make_app: Callable[..., Starlette],
    monkeypatch: pytest.MonkeyPatch,
    path: str,
):
    monkeypatch.setattr("app.server.app.APP_VERSION", "1.0.0")
    with open_client(make_app()) as client:
        response = client.get(path)
        assert response.status_code == 404


_DEV_GAME_CLIENT_PAGE = (
    '<html lang="en"><div id="page-loader"></div><script type="module" src="/game-assets/v2/@vite/client"></script>'
)


async def _dev_game_client_page(request):
    if "text/html" not in request.headers.get("accept", ""):
        return PlainTextResponse("not html", status_code=406)

    return HTMLResponse(_DEV_GAME_CLIENT_PAGE)


async def _dev_game_client_file(request):
    return PlainTextResponse(
        f"{request.path_params['path']}?{request.scope['query_string'].decode()}",
        media_type="text/javascript",
        headers={"etag": '"asset-etag"', "x-dev-only": "1"},
    )


_DEV_GAME_CLIENT_SERVER = Starlette(
    routes=[
        Route("/game-assets/v2/", _dev_game_client_page),
        Route("/game-assets/v2/{path:path}", _dev_game_client_file),
    ],
)


def _refuse_connection(request):
    raise httpx.ConnectError("connection refused", request=request)


class TestViteDevMode:
    @pytest.fixture
    def app(self, make_app, monkeypatch):
        monkeypatch.setattr("app.server.app.APP_VERSION", "dev")
        return make_app(
            vite_dev_url="http://localhost:5173",
            game_client_v2_dev_url="http://localhost:5175",
            game_client_dev_transport=httpx.ASGITransport(app=_DEV_GAME_CLIENT_SERVER),
        )

    @pytest.fixture
    def client(self, client):
        register_with_csrf(client, "viteuser")
        return client

    def test_lobby_page__when_vite_dev_url_set__should_use_vite_dev_urls(self, client):
        response = client.get("/")
        assert "http://localhost:5173/src/styles/lobby-app.scss" in response.text
        assert "http://localhost:5173/src/index.ts" in response.text
        assert "http://localhost:5173/@vite/client" in response.text

    def test_play_page__when_dev_url_set__should_proxy_dev_server_stamping_the_readers_language(self, client):
        page = client.get("/play/test-game", headers={"accept-language": "ja"})
        assert page.status_code == 200
        assert page.text == (
            '<html lang="ja"><div id="page-loader" data-loading="読み込み中…"></div>'
            '<script type="module" src="/game-assets/v2/@vite/client"></script>'
        )

        asset = client.get("/game-assets/v2/src/index.ts")
        assert asset.status_code == 200
        assert asset.text == "src/index.ts?"

    def test_game_assets_route__when_game_client_v2_dev_url_set__should_proxy_encoded_path_and_query(self, client):
        response = client.get("/game-assets/v2/src/tile%23back.svg?import&t=1")
        assert response.status_code == 200
        assert response.text == "src/tile#back.svg?import&t=1"
        assert "javascript" in response.headers["content-type"]
        assert response.headers["etag"] == '"asset-etag"'
        assert "x-dev-only" not in response.headers

    def test_game_assets_route__when_dev_server_unreachable__should_return_a_plain_text_502(self, make_app):
        app = make_app(
            game_client_v2_dev_url="http://localhost:5175",
            game_client_dev_transport=httpx.MockTransport(_refuse_connection),
        )
        with open_client(app) as c:
            response = c.get("/game-assets/v2/src/index.ts", headers={"accept": "*/*"})
            assert (response.status_code, response.text) == (502, "Game client dev server not reachable")


class TestReplayPage:
    @pytest.fixture
    def client(self, client):
        register_with_csrf(client, "gamesuser")
        return client

    def test_replay_page__when_a_player_opens_a_link_without_a_seat__should_redirect_to_their_seat(self, client):
        now = datetime.now(UTC)
        client.app.state.game_repo.create_game(
            PlayedGame(
                game_id="seatless-link-game",
                started_at=now - timedelta(minutes=30),
                ended_at=now,
                end_reason=GameEndReason.COMPLETED,
                game_type="hanchan",
                standings=[
                    PlayedGameStanding(name="Tsumogiri 1", seat=0, score=41000, final_score=51),
                    PlayedGameStanding(
                        name="gamesuser", seat=2, user_id=session_user_id(client), score=27000, final_score=7
                    ),
                ],
            ),
        )

        seatless = client.get("/play/history/seatless-link-game?round=1&step=4", follow_redirects=False)
        seated = client.get("/play/history/seatless-link-game?seat=1", follow_redirects=False)
        other_game = client.get("/play/history/unknown-game", follow_redirects=False)

        assert seatless.status_code == 302
        assert seatless.headers["location"] == "/play/history/seatless-link-game?round=1&step=4&seat=2"
        assert seated.status_code == 200
        assert other_game.status_code == 200


class TestMonitoringData:
    @pytest.fixture
    def client(self, client):
        register_with_csrf(client, "opsuser")
        grant_admin(client, "opsuser")
        return client

    def test_monitoring_data__when_range_unknown__should_report_live_counts_and_the_default_ranges_games(
        self, client, game_server
    ):
        game_server.respond = lambda _request: httpx.Response(
            200, json={"status": "ok", "active_games": 1234, "pending_games": 2, "capacity_used": 1236}
        )
        now = datetime.now(UTC)
        game_repo = client.app.state.game_repo
        game_repo.finish_game(
            PlayedGame(
                game_id="two-days-ago",
                started_at=now - timedelta(days=2),
                ended_at=now - timedelta(days=2) + timedelta(minutes=10),
                end_reason=GameEndReason.COMPLETED,
            )
        )
        game_repo.finish_game(
            PlayedGame(
                game_id="today",
                started_at=now - timedelta(hours=2),
                ended_at=now - timedelta(hours=2) + timedelta(minutes=25, seconds=30),
                end_reason=GameEndReason.COMPLETED,
            )
        )
        game_repo.create_game(PlayedGame(game_id="playing", started_at=now - timedelta(minutes=5)))

        response = client.get("/api/lobby/monitoring?range=forever")
        assert response.status_code == 200
        report = response.json()
        assert report["live_status"] == {"active_games": 1234, "pending_games": 2}
        assert report["games"] == {
            "started": 2,
            "completed": 1,
            "abandoned": 0,
            "error": 0,
            "unfinished": 1,
            "completed_durations": {"mean_seconds": 1530.0, "median_seconds": 1530.0, "p90_seconds": 1530.0},
        }
        assert (report["range"], report["ranges"]) == ("24h", ["1h", "24h", "7d", "30d", "90d"])

    def test_monitoring_data__when_game_server_fails__should_report_live_counts_unavailable(self, client, game_server):
        game_server.respond = lambda _request: httpx.Response(500)

        response = client.get("/api/lobby/monitoring?range=7d")
        assert response.status_code == 200
        report = response.json()
        assert report["live_status"] == "unavailable"
        assert report["games"]["completed_durations"] is None
        assert report["range"] == "7d"


class TestGameSessionRoute:
    @pytest.fixture
    def client(self, client):
        register_with_csrf(client, "alice")
        return client

    @pytest.fixture
    def user_id(self, client):
        return session_user_id(client)

    def test_game_session_route__when_user_is_playing__should_return_their_own_handoff_uncached(
        self, client, game_server, user_id
    ):
        looked_up: list[str] = []

        def answer_the_internal_caller(request: httpx.Request) -> httpx.Response:
            looked_up.append(request.url.path)
            if request.headers.get("authorization") != f"Bearer {client.app.state.settings.internal_api_secret}":
                return httpx.Response(401)

            return httpx.Response(
                200, json={"game_id": "game-1", "game_ticket": f"ticket-of-{request.url.path}", "seat_version": 3}
            )

        game_server.respond = answer_the_internal_caller

        response = client.get("/api/game-session")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json() == {
            "game_id": "game-1",
            "ws_url": "wss://game-client.invalid/ws/game-1",
            "game_ticket": f"ticket-of-/players/{user_id}/game-session",
            "seat_version": 3,
            "game_client_url": "/play",
        }
        assert looked_up == [f"/players/{user_id}/game-session"]

    def test_game_session_route__when_no_game_or_lookup_fails__should_tell_them_apart(self, client, game_server):
        game_server.respond = lambda _request: httpx.Response(404)
        missing = client.get("/api/game-session")
        assert (missing.status_code, missing.json()) == (404, {"error": "not_playing"})

        game_server.respond = lambda _request: httpx.Response(500)
        failed = client.get("/api/game-session")
        assert (failed.status_code, failed.json()) == (503, {"error": "game_lookup_failed"})
