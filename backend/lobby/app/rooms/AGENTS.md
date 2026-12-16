# Lobby rooms

A room is a pre-game table of 4 fixed seats. The docstrings of `models.py`, `manager.py`
(`LobbyRoomManager`) and `websocket.py` hold the mechanics: seats, ownership, ready, kick, the start
order, seat holds and expiry. This file keeps the decisions and contracts they do not state. The wire
reference is the code: `messages.py` models the client → server messages, and the server → client
messages are plain dicts built in `websocket.py`, except `game_starting`, which the shared `start_game`
sends (`app/game_transition.py`, `GameHandoff.to_game_starting`).

* Players see a room by its name; the room id stays the identifier in URLs, sockets and logs, and pages
  never show it.
* Seat positions never shift, and the owner is the earliest arrival still seated, never a seat index,
  since a refilled low seat holds a later joiner.
* The server never starts a game on its own: only the owner's `start_game` does, which a browser's
  one-shot start intent may send for the owner. `min_human_players` is settable only through the bot API.
* The owner always shows as ready. A start checks readiness before the bot picks, so a guest joining
  just before Start fails it as `not_all_ready`: only the requester hears that error and the ready flags
  stay. `seats_changed`, `bots_unavailable` and a `GameStartError` come after the room turned
  transitioning, so they reopen it, reset every ready flag, resync the room and tell every member.
* An open seat is never filled with a bot nobody picked, and a level the pool cannot meet is never
  filled with tsumogiri bots instead: the start fails. The owner's bot picks live only on the owner's
  page, never in the room.
* A kick bans the user id for the room's lifetime, checked after the occupancy rule, so a kicked user
  with a game to hand back or a place held elsewhere hears that reason first. A guest who logs in again
  as a new guest gets past the ban (accepted).
* Every room step after a join's playing lookup is synchronous because a send is an enqueue, so
  nothing interleaves inside a step and rooms take no lock. An `await` added inside a step breaks this.
* Each connection has its own rate limit (`websocket.py`, `_read_message`), so one client's chat cannot
  overflow a slow honest peer's send queue. Chat echoes to its sender: the browser shows only the echo.
* A new manager step that changes the listed rooms or who sits in them calls `on_rooms_changed`
  (`app/lobby_feed/`), as every existing one does.
* The close codes are a contract with the room page (`frontend/lobby/src/lobby-socket.ts`); change them
  only together. A socket closed with 1000 or 1001, or cut off for a revoked credential (4001), is a
  leave. Any other end holds the seat for `seat_grace_seconds` without telling the room, because a page
  that lost its socket could not say it left; the user's reconnect takes it over (`docs/architecture.md`,
  Occupancy: one place per user), and a held seat gives way to its user's successful join anywhere else.
* An expired room's 4002 `room_expired` close is final for the page: it ends with that notice instead of
  reconnecting.
