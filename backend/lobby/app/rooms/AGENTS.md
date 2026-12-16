# Lobby rooms

A room is a pre-game table of 4 fixed seats: `models.py` holds the room and its members,
`manager.py` (`LobbyRoomManager`) the rules, `websocket.py` the per-connection handler, and
`messages.py` the client → server message models. Server → client messages are plain dicts built in
`websocket.py`; they are the wire reference.

* Players see a room by its name, a random word pair picked apart from every open room's; the room
  id stays the identifier in URLs, sockets and logs, and pages never show it.
* Every seat of a new room is open; a joining human takes the first open seat and a leaver hands that
  exact seat back, so seat positions never shift. Every `players` array the server sends lists all 4
  seats in seat order, an open seat as an always-ready bot entry.
* The first player to join owns the room and is the only one who can start it; the owner cannot
  toggle ready and always shows as ready. The room can start once at least `min_human_players`
  humans (chosen at creation, bot API only) are seated and every non-owner human is ready. Nothing
  starts automatically. When the owner leaves, ownership passes to the earliest remaining joiner.
  The seats are the room's one record of its members; the owner is derived from arrival order, never
  from seat index, since a refilled low seat holds a later joiner. A user rejoining their own seat
  takes it over (`backend/lobby/AGENTS.md`, Occupancy), and the room gets a state resync, not
  `player_joined`/`player_left`.
* The owner can kick another seated member, a held seat included, but not in a transitioning room: the seat goes back
  to a bot, the kicked socket is told `kicked_from_room` and closed, and the room hears `player_kicked`. The room
  never seats that user again: a join is refused as `kicked_from_room` unless the occupancy rule refuses it first (a
  game to hand back, a place held elsewhere). The refusal is by user id, so a guest who logs in again as a new guest
  gets past it (accepted).
* Every room step after a join's playing lookup is synchronous because a send is an enqueue, so
  nothing interleaves inside a step and rooms take no lock.
* The owner's start marks the room transitioning, so joins and ready toggles arriving during the
  game server call are refused as transitioning; the start itself is the shared `start_game`
  (`app/game_transition.py`). A failed start reopens the room with every ready flag reset and the reason
  broadcast; a successful one removes it, never retried. The owner's start names a bot for every open seat: a
  number of bots per level (medium, hard) and of tsumogiri bots, picked per seat on the owner's page (a pick lives
  only there, never in the room). A total that is not the room's open seats at Start fails the start as
  `seats_changed` before any bot is claimed (readiness is checked first, so a guest joining just before Start fails
  it as `not_all_ready` instead); an open seat is never filled with a bot nobody picked. Then exactly the
  level bots are claimed from the standby pool (`app/bot_pool.py`), all or none, and the tsumogiri picks become the
  game's AI seats. A level over the pool's idle bots fails the start as `bots_unavailable`, never filled with
  tsumogiri bots instead. However the start ends, the claimed bots' standby sockets are closed and they never
  return to idle; a failed start's room messages go only to the members.
  Every room state message carries the pool's idle count per level, and every change of those counts is pushed to
  every member of every open room, so availability is never stale. A player who leaves a transitioning room
  keeps the seat, because the ticket is already issued and the game server seats AI for a no-show;
  nothing is announced to the room.
* Each connection has its own rate limit (`websocket.py`, `_read_message`), so one client's chat cannot overflow
  a slow honest peer's send queue; a frame over it is dropped and the connection stays. Chat echoes to its
  sender: the browser shows only the echo.
* The last leave removes a room. A room nobody joined expires `unclaimed_room_ttl_seconds` after
  creation, a joined one `room_ttl_seconds` after it: the reaper removes it, sends its players the
  `room_expired` error and closes their sockets with 4002, so the page ends with that notice instead
  of reconnecting. A transitioning room never expires.
* Every manager step that changes the listed rooms or who sits in them calls `on_rooms_changed`, which feeds the lobby
  page's live list (`app/lobby_feed/`); a new mutation of rooms or seats calls it too.
* A socket the client closes with 1000 or 1001, or one a revoked credential cut off (4001), is a leave. Any other
  end holds the seat as it was for `seat_grace_seconds` without telling the room, because a page that lost its
  socket could not say it left; the user's reconnect takes it over like any rejoin. A held seat gives way to its
  user's join anywhere else (a user is in one place: a room, standby or a game), released in the same step once
  that join has seated or stood by the user, so a refused join keeps it.
