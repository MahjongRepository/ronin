import asyncio

from app.auth.models import AuthenticatedPlayer
from app.rooms.websocket import room_websocket
from tests.conftest import AsgiPeer, make_websocket


def _room_socket(app, peer, *, room_id, username):
    return make_websocket(
        peer,
        app=app,
        user=AuthenticatedPlayer(user_id=f"{username}-id", username=username, credential_hash=f"{username}-session"),
        path_params={"room_id": room_id},
    )


async def _hold_open(handler_coroutine, peer):
    peer.send_gate = asyncio.Event()
    handler = asyncio.create_task(handler_coroutine)
    await peer.send_waiting.wait()
    peer.send_gate.set()
    return handler


async def _seat(app, *, room_id, username):
    peer = AsgiPeer()
    handler = await _hold_open(room_websocket(_room_socket(app, peer, room_id=room_id, username=username)), peer)
    return peer, handler
