import httpx
import pytest

_IMAGE = b'<svg xmlns="http://www.w3.org/2000/svg"></svg>'


def _refuse_connection(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("game server down", request=request)


def _fail_with_500(request: httpx.Request) -> httpx.Response:
    return httpx.Response(500)


def test_tile_image_route__when_game_server_draws__should_serve_its_svg_cached_drawing_each_once(client, game_server):
    asked: list[httpx.Request] = []

    def draw_for_the_internal_caller(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        if request.headers.get("authorization") != f"Bearer {client.app.state.settings.internal_api_secret}":
            return httpx.Response(401)

        return httpx.Response(200, content=_IMAGE, headers={"Content-Type": "image/svg+xml"})

    game_server.respond = draw_for_the_internal_caller

    response = client.get("/api/tiles/123m_33-3=3p.svg", params={"h": "32"})
    default_height = client.get("/api/tiles/1z.svg")
    repeated = client.get("/api/tiles/123m_33-3=3p.svg", params={"h": "32"})
    assert response.status_code == 200
    assert response.content == _IMAGE
    assert response.headers["content-type"] == "image/svg+xml"
    assert response.headers["cache-control"] == "public, max-age=86400"
    assert default_height.status_code == 200
    assert repeated.content == _IMAGE
    assert repeated.headers["cache-control"] == "public, max-age=86400"
    assert [(r.url.path, dict(r.url.params)) for r in asked] == [
        ("/tiles", {"q": "123m_33-3=3p", "h": "32"}),
        ("/tiles", {"q": "1z"}),
    ]


def test_tile_image_route__when_game_server_refuses_the_notation__should_pass_its_code_through(client, game_server):
    game_server.respond = lambda request: httpx.Response(400, json={"error": "invalid_notation"})

    response = client.get("/api/tiles/1x2m.svg")
    assert response.status_code == 400
    assert response.json() == {"error": "invalid_notation"}
    assert "cache-control" not in response.headers


@pytest.mark.parametrize(
    ("path", "code"),
    [(f"/api/tiles/{'1z' * 600}.svg", "too_many_tiles"), ("/api/tiles/1z.svg?h=" + "9" * 20, "invalid_height")],
    ids=["notation", "height"],
)
def test_tile_image_route__when_input_is_too_long_to_forward__should_answer_400_without_asking(
    client, game_server, path, code
):
    asked: list[httpx.Request] = []
    game_server.respond = lambda request: asked.append(request) or httpx.Response(500)

    response = client.get(path)
    assert response.status_code == 400
    assert response.json() == {"error": code}
    assert asked == []


@pytest.mark.parametrize("respond", [_fail_with_500, _refuse_connection])
def test_tile_image_route__when_game_server_fails__should_answer_502_unavailable(client, game_server, respond):
    game_server.respond = respond

    response = client.get("/api/tiles/1z.svg")
    assert response.status_code == 502
    assert response.json() == {"error": "unavailable"}
