# Tournament API

The API an external tournament manager uses to start a ronin tournament's games and follow how they end. Only the
tournament's owner can call it. Error values are English and stable; match on them, not on HTTP reason phrases.

## Authentication

The owner generates an API token with `POST /api/lobby/api-token` from their logged-in lobby session; the settings'
API token tab, which does it, is hidden for now. The token is shown once; generating again rotates it: the old token
stops working, and every events socket opened with it is closed with code 4001. Send it as the `X-API-Key` header on
both HTTP routes and on the events socket handshake. The token grants everything the account can do except reading or changing its email, so keep it secret. A password reset cancels it.

The two HTTP routes (`POST /api/tournaments/{id}/games` and `GET /api/tournaments/{id}`) accept only the key: a
request without a valid `X-API-Key` gets `401 {"error": "API key required"}`. Send no session cookie: a valid one
is used instead of the key, so the request gets the same 401. A tournament that does not exist, or that the key's
account does not own, gets `404 {"error": "tournament_not_found"}` on them. A deleted tournament is gone with its
games: it answers the same 404, and its open events sockets are closed. The owner can also finish a tournament on its
page: it then refuses `POST /api/tournaments/{id}/games` with `409 {"error": "tournament_finished"}`, while the
snapshot still answers. The events socket has its own rules (see Events).

## Players

Players take part by opening the tournament's page (`/tournaments/{id}`, the shareable link); while it is open they
are online. The API addresses them by username, matched against the online usernames ignoring case (usernames are
unique ignoring case); responses and events name every player in their account's own spelling, except that
`players_not_online` repeats the names as the request spelled them. A player whose game starts leaves the online
list at once. Until the game ends, a player who opens the page again, or whose page reconnects, is handed the game
back (`game_starting`, then a 1000 close) and leaves the online list again; a page closed with 1013 joins again.

## Start games: `POST /api/tournaments/{id}/games`

```json
{"games": [["east", "south", "west", "north"], ["alice", "bob", "carol", "dave"]]}
```

Each table is four distinct usernames, seated in list order: the first is East, then South, West and North. The
manager shuffles seats itself, or lets the lobby draw the tables (below). The owner can also start games on the tournament's page; those reach the snapshot and
the events like any other. One request holds 1 to 40 tables, and the body may be at most 4096 bytes; a larger body
gets `413 {"error": "Request body too large"}` and starts nothing.

A malformed body (wrong shape, a key other than `games`, a table not of four non-empty names, a name repeated in one
table in any case, more than 40 tables) starts nothing and gets
`400 {"error": "games must be 1 to 40 tables of 4 distinct non-empty usernames"}`. The checks run in the order 401,
404, 409, 400, so a malformed body sent to a finished tournament gets the 409.

### Let the lobby draw the tables

```json
{"seating": "swiss", "players": ["alice", "bob", "carol", "dave", "erin", "frank", "grace", "heidi"]}
```

In place of `games`, the request names who plays and how they are seated; `players` holds 4 to 160 distinct usernames,
a multiple of 4, in any order:

- `random` draws tables and winds by lot.
- `swiss` seats players with close results in this tournament together, with as few repeat opponents as it finds, and
  evens out the winds. It counts the tournament's completed games; a player without one has a result of 0, and equal
  results are ordered by lot. Start a round after the last one's `game_ended` events, or its games do not count.

With `"bots": "easy"` or `"bots": "medium"`, `players` may hold any 1 to 160 names, and bots of that level take the
seats left over: at most three in all, spread over the last tables, so every table has a player. Without `bots` no seat
goes to a bot. Exact tables (`games`) take no bots. A bot is named `ai-<level>-<number>`, numbered within its table, stands in every list of
players at its seat, and has an empty `user_id` in `result`. The page's results table lists bots too, one row per name.

A body with both `games` and a draw or `bots`, another `seating`, another level or a wrong `players` list gets
`400 {"error": "seating must be random or swiss, with players a list of 4 to 160 distinct usernames, a multiple of 4, or of 1 to 160 with bots, easy or medium"}`.

Unlike `games`, a draw starts nothing unless every player can play. It is refused as a whole with a 409:
`players_not_online` or `players_in_game`, with the names in `players`, `maintenance_mode`, or `bots_unavailable` when a
seat needs a bot of a level the game server does not run. A 503 `game_server_unavailable` (a seat needs a bot and the game
server does not answer) and a 500 `internal_error` also start nothing.

Otherwise the answer is the one below, a result per drawn table. A failed one also carries `table`, its four players from
East to North (an empty string is a bot's seat), since the request did not say who they were. The whole draw has 10 seconds; the tables left after that
fail with `start_timed_out`. It runs to its end even if the caller disconnects, so read the snapshot before retrying a
request that got no answer.

### Settings and answer

A start time the owner set on the page is only an announcement: the API starts games before it too, and the snapshot leaves it out.

The games play on the tournament's table settings (length, timer, live delay, hints, rules), which the owner changes on its page; a
change reaches the games of the next request. The API takes none of them and reports only the length, as the
`game_type` of `game_started`.

Otherwise the answer is `200` with one result per table, in request order. The tables start one after another and
each fails alone, so the other tables still start:

```json
{
  "results": [
    {"game_id": "5c0e...", "players": ["east", "south", "west", "north"]},
    {"error": "players_not_online", "players": ["carol"]}
  ]
}
```

| `error` | Meaning |
| --- | --- |
| `maintenance_mode` | The server is in maintenance mode and starts no new game; retry once it is over. Checked per table, so tables before a switch turned on mid-request still start. |
| `players_not_online` | `players` lists the names not online on the tournament page, including a player a previous table of the same request just started. |
| `players_in_game` | `players` lists the names already in a pending or playing game. |
| `player_in_game` | The game server refused the table because a player is in a game (a race the check above missed), or a player's last ranked game is still being stored; retry in a moment. No names. |
| `bots_unavailable` | Drawn tables only: the game server no longer runs bots of the asked level. |
| `game_server_full` | The game server holds its capacity of games (100 pending plus playing); retry later. |
| `start_timed_out` | Drawn tables only: the draw's 10 seconds ran out before this table's turn; retry it. |
| `tournament_not_found`, `tournament_finished` | The owner deleted or finished the tournament while the table was starting; no game was started. |
| `game_server_unavailable`, `game_server_error`, `internal_error` | The game could not be created or saved, and nobody was sent to it; retry later. |

`game_id` is also the game's log (replay) id.

## Snapshot: `GET /api/tournaments/{id}`

```json
{
  "id": "...",
  "name": "Spring Cup",
  "finished_at": null,
  "online": ["alice", "bob"],
  "games": [
    {
      "game_id": "5c0e...",
      "players": ["east", "south", "west", "north"],
      "created_at": 1794393000.0,
      "ended_at": 1794395400.0,
      "end_reason": "completed",
      "result": [
        {"name": "west", "seat": 0, "user_id": "...", "score": 41000, "final_score": 510, "place": 1},
        {"name": "east", "seat": 2, "user_id": "...", "score": 28000, "final_score": 80, "place": 2},
        {"name": "north", "seat": 1, "user_id": "...", "score": 19000, "final_score": -210, "place": 3},
        {"name": "south", "seat": 3, "user_id": "...", "score": 12000, "final_score": -380, "place": 4}
      ]
    }
  ]
}
```

`finished_at` is the epoch seconds the owner finished the tournament, or `null`. `online` is in the order the players
came online. `games` is oldest first, `players` East to North. `created_at` and
`ended_at` are epoch seconds. `ended_at`, `end_reason` and `result` are `null` until the game has ended.

- `end_reason` is `completed`, `abandoned` (nobody was left in a game without bots, nobody was connected to it when its wait after a
  server restart or a network outage ran out, or the server was stopped during a game it had failed to save) or `error` (the
  game failed on a server error, or could not be continued after a restart or a crash). A started game with bots plays on without its players to a normal end, and its result counts.
- For a completed game, `result` is the final standings in placement order: `score` is the raw score, `final_score`
  the uma/oka-adjusted one in tenths of a point, unrounded (`510` is +51.0, `-215` is -21.5), and `place` the
  place from 1, which tied players share under a ruleset that splits ties (`1, 1, 3, 4`); it is `null` for a game
  recorded before places were. For any other end it lists the four players with `null` scores and places.
- `seat` in `result` is the game engine's seat index (0 to 3), not a wind: the first dealer's seat is drawn by the
  game, so East may sit at any index (seat 2 in the example). The indexes follow the turn order from there: South is
  East's index plus 1, West plus 2 and North plus 3, modulo 4. Only `players` runs East to North.
- `user_id` is the player's lobby account id (empty for an AI seat).
- A completed game has a full replay, a game that ended in `error` may have a partial one, and an abandoned game has
  none.

## Events: `/ws/tournaments/{id}/events`

A WebSocket for the owner, opened with the `X-API-Key` header (no `Origin` header is needed with a key); a signed-in
owner's session cookie also works when the handshake carries the lobby's own `Origin`. It only sends; anything the
client sends is ignored, except that the exact text frame `{"type":"ping"}` is answered `{"type":"pong"}`. Several may
be open at once. Every other message is a JSON object with a `type`, one of these four; the page's chat never reaches
it:

- `{"type": "presence", "players": [...], "count": n}`: who is online. Sent first on connect, then on
  every change.
- `{"type": "game_started", "game_id": "...", "game_type": "hanchan", "players": [east, south, west, north]}`.
  `game_type` is `hanchan` or `tonpusen`, by the tournament's table settings.
- `{"type": "game_ended", "game_id": "...", "players": [east, south, west, north], "ended_at": ...,
  "end_reason": "...", "result": [...]}`, with `ended_at`, `end_reason` and `result` as in the snapshot, except that
  `result` entries carry no `user_id`. It arrives within a few seconds of the game's end.
- `{"type": "error", "message": "..."}`, then the socket closes with code 4000. `message` is
  `tournament_not_found` (the tournament does not exist or the socket's account does not own it), `tournament_deleted`
  (the owner deleted it on its page) or `tournament_finished` (the owner finished it on its page, or it was already
  finished when the socket opened).

A handshake with neither a valid key nor a session, or a cookie handshake with a foreign `Origin`, is refused with
HTTP 403 before the socket opens; the two cases look the same on the wire.

## Reconciliation and limits

Events are not stored or replayed: a socket only sees what happens while it is open. To follow a tournament without
gaps, connect the events socket first, then read the snapshot, and on a reconnect read the snapshot again.

A game that never started (nobody joined it within the game server's pending timeout) never gets an end: it stays
with a `null` `ended_at` in the snapshot and no `game_ended` is sent for it. A game server that saves its games (`GAME_SAVE_RUNNING_GAMES`) continues the running
games after a restart: `ended_at` stays `null`, no event is sent, and the table waits up to 10 minutes for its players. A game without bots that loses all its players to a network
outage waits in the same way. A game that
could not be continued is ended as `error` once the game server starts again, or as `abandoned` already at a clean stop
when its save had failed; its `game_ended` follows then.
Deleting a tournament does not stop its running games: they play on, and no `game_ended` is sent for them. Finishing
one does not stop them either: they play on and their ends still reach the snapshot, but no socket is left to send
their `game_ended`.
