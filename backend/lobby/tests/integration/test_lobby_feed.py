import logging

import httpx
import pytest

from app.rooms.models import BOT_NAME_PREFIX
from tests.integration.conftest import login_with_csrf, post_lobby_json, register_with_csrf

_NO_BOTS = {"medium": 0, "hard": 0}


def _rooms_message(rooms, my_room=None):
    return {"type": "rooms", "rooms": rooms, "my_room": my_room}


def _listed_room(room_id, name, humans):
    bots = [{"name": f"{BOT_NAME_PREFIX}-{seat}", "is_bot": True} for seat in range(len(humans) + 1, 5)]
    return {
        "room_id": room_id,
        "name": name,
        "player_count": len(humans),
        "num_ai_players": 4 - len(humans),
        "players": [{"name": human, "is_bot": False} for human in humans] + bots,
    }


def _games_message(*games):
    return {
        "type": "games",
        "games": list(games),
        "bots_available": _NO_BOTS,
        "playing": False,
        "maintenance_mode": False,
    }


def _game(game_id, players):
    return {"game_id": game_id, "started_at": 1_700_000_000.0, "game_type": "hanchan", "players": players}


@pytest.fixture
def app(make_app):
    return make_app(playing_games_poll_interval=3600)


def test_lobby_feed_socket__when_games_start_end_and_lookup_fails__should_push_each_changed_list_once(
    client, game_server, caplog
):
    first = _game("g1", ["A", "B", "C", "D"])
    second = _game("g2", ["E", "F", "G", "H"])
    games = [first]

    def answer(request):
        if games is None:
            raise httpx.ConnectError("game server down", request=request)

        assert request.headers["authorization"] == f"Bearer {client.app.state.settings.internal_api_secret}"
        return httpx.Response(200, json={"games": games, "playing_user_ids": []})

    game_server.respond = answer
    feed = client.app.state.playing_games_feed
    register_with_csrf(client, "alice")

    with client.websocket_connect("/ws/lobby") as alice:
        assert alice.receive_json() == _rooms_message([])
        assert alice.receive_json() == _games_message(first)

        games = [first, second]
        client.portal.call(feed.poll_once)
        client.portal.call(feed.poll_once)
        assert alice.receive_json() == _games_message(first, second)

        login_with_csrf(client, "bob")
        with client.websocket_connect("/ws/lobby") as bob:
            assert bob.receive_json() == _rooms_message([])
            assert bob.receive_json() == _games_message(first, second)

        games = None
        with caplog.at_level(logging.WARNING):
            client.portal.call(feed.poll_once)
            client.portal.call(feed.poll_once)
        games = [second]
        client.portal.call(feed.poll_once)
        assert alice.receive_json() == _games_message(second)

    lookup_warnings = [record for record in caplog.records if "playing games lookup failed" in record.getMessage()]
    assert len(lookup_warnings) == 1


def test_lobby_feed_socket__when_a_player_joins_and_leaves_a_room__should_push_the_rooms_while_the_games_lookup_fails(
    client,
):
    register_with_csrf(client, "alice")
    room_id = post_lobby_json(client, "/api/lobby/rooms").json()["room_id"]
    name = client.app.state.room_manager.get_room(room_id).name

    with client.websocket_connect("/ws/lobby") as alice:
        assert alice.receive_json() == _rooms_message([_listed_room(room_id, name, [])])

        client.cookies.delete("session_id")
        register_with_csrf(client, "bob")
        with client.websocket_connect(f"/ws/rooms/{room_id}") as bob_seat:
            bob_seat.receive_json()
            assert alice.receive_json() == _rooms_message([_listed_room(room_id, name, ["bob"])])

            with client.websocket_connect("/ws/lobby") as bob:
                assert bob.receive_json() == _rooms_message([_listed_room(room_id, name, ["bob"])], room_id)

        assert alice.receive_json() == _rooms_message([])
