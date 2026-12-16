from __future__ import annotations

from typing import TYPE_CHECKING

import structlog

from app.websocket_utils import serve_lobby_socket

if TYPE_CHECKING:
    from starlette.websockets import WebSocket

    from app.lobby_feed.games import PlayingGamesFeed
    from app.lobby_feed.rooms import OpenRoomsFeed
    from app.players import LobbyPlayer

logger = structlog.get_logger()


async def lobby_feed_websocket(websocket: WebSocket) -> None:
    """
    Handle the lobby page's send-only socket of the open rooms and the games being played.
    """
    rooms_feed: OpenRoomsFeed = websocket.app.state.open_rooms_feed
    games_feed: PlayingGamesFeed = websocket.app.state.playing_games_feed
    await serve_lobby_socket(websocket, lambda watcher: _serve_watcher(watcher, rooms_feed, games_feed))


async def _serve_watcher(watcher: LobbyPlayer, rooms_feed: OpenRoomsFeed, games_feed: PlayingGamesFeed) -> None:
    """
    Send the watcher the open rooms, then the games being played, and every change of either until the socket ends;
    whatever the client sends is read and dropped.
    """
    rooms_feed.watch(watcher)
    games_feed.watch(watcher)
    try:
        while True:
            await watcher.connection.receive()
    except ConnectionError:
        pass
    except Exception:
        logger.exception("unexpected error in lobby feed websocket", username=watcher.username)
    finally:
        games_feed.unwatch(watcher)
        rooms_feed.unwatch(watcher)
