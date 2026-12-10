import httpx
import pytest

_ANALYSIS = b'{"hand":["1z"],"all":{"shanten":0},"regular":{"shanten":0}}'


def _refuse_connection(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("game server down", request=request)


def _fail_with_500(request: httpx.Request) -> httpx.Response:
    return httpx.Response(500)


def test_hand_analysis_route__when_game_server_analyses__should_serve_its_json_cached(client, game_server):
    asked: list[httpx.Request] = []

    def analyse_for_the_internal_caller(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        if request.headers.get("authorization") != f"Bearer {client.app.state.settings.internal_api_secret}":
            return httpx.Response(401)

        return httpx.Response(200, content=_ANALYSIS, headers={"Content-Type": "application/json"})

    game_server.respond = analyse_for_the_internal_caller

    response = client.get("/api/hand-analysis", params={"q": "19m0p+"})
    assert response.status_code == 200
    assert response.content == _ANALYSIS
    assert response.headers["content-type"] == "application/json"
    assert response.headers["cache-control"] == "public, max-age=3600"
    assert [(r.url.path, r.url.params["q"]) for r in asked] == [("/analysis/hand", "19m0p+")]


def test_hand_analysis_route__when_game_server_refuses_the_hand__should_pass_its_code_through(client, game_server):
    game_server.respond = lambda request: httpx.Response(400, json={"error": "too_many_copies"})

    response = client.get("/api/hand-analysis", params={"q": "11111m"})
    assert response.status_code == 400
    assert response.json() == {"error": "too_many_copies"}
    assert "cache-control" not in response.headers


@pytest.mark.parametrize("respond", [_fail_with_500, _refuse_connection])
def test_hand_analysis_route__when_game_server_fails__should_answer_502_unavailable(client, game_server, respond):
    game_server.respond = respond

    response = client.get("/api/hand-analysis", params={"q": "1z"})
    assert response.status_code == 502
    assert response.json() == {"error": "unavailable"}
