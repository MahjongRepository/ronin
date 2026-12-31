# Architecture

How the lobby, its rooms and tournaments, the game server and the game client fit together. The `AGENTS.md`
files hold the rules of each package; this document is the map of what spans them. The code (route tables,
message types, config loaders) stays the reference for anything not drawn here.

## Components

The lobby and the game server, two Go processes from one module (`backend/`, `backend/AGENTS.md`), share one SQLite database and one internal API secret (the
lobby's bearer token on the game server's internal routes, game creation included); game tickets are opaque
tokens the lobby mints and hands the game server in the game's creation. The lobby is the only public HTTP surface; the game server exposes REST to
the lobby only and a WebSocket to players. In production Traefik fronts both services from one compose file
(`deploy/AGENTS.md`).

```mermaid
flowchart LR
    subgraph Client["Browser / bot"]
        LobbyPages["Lobby SPA<br/>(one shell + /api/lobby/* JSON)"]
        GameClient["Game client SPA<br/>(/play/{game_id})"]
    end

    subgraph Lobby["Lobby server"]
        Auth["Auth<br/>session cookie or X-API-Key"]
        Rooms["Rooms<br/>seating.Seating"]
        Ranked["Ranked queues<br/>/ws/ranked/{game_type}"]
        Standby["Bot standby<br/>/ws/bots/standby, the standby pool"]
        Tour["Tournaments<br/>tournament.Tournaments (online players, chat)"]
        Occ["Occupancy<br/>one place per user"]
        Start["seating.StartGame"]
        History["History & replay pages"]
        Monitoring["Admin monitoring page"]
        Live["Lobby feed<br/>(seating): open rooms, games being played"]
    end

    subgraph Game["Game server"]
        REST["REST for the lobby<br/>(routes in backend/game/internal/server/server.go)"]
        WS["WebSocket /ws/{game_id}<br/>and /ws/{game_id}/observe<br/>MessagePack"]
        SM["Manager<br/>live games, timers, AI players"]
        Engine["Engine facade<br/>rules engine"]
        Replay["Replay records"]
    end

    DB[("SQLite<br/>players, played_games, tournaments, tournament_games")]
    Files[("Replay files")]
    Collector["Host collector<br/>Telegraf --once, every minute"]
    Metrics[("metrics.db")]

    LobbyPages -- "HTTP + JSON WebSocket" --> Auth
    Auth --> Rooms & Ranked & Tour & Standby
    Tour --> DB
    Tour -. "poll played_games<br/>for game ends" .-> DB
    Rooms & Ranked & Standby --> Occ
    Rooms -- "claim idle bots at Start" --> Standby
    Rooms & Ranked & Tour --> Start
    Start -- "POST /games" --> REST
    Occ -- "GET /players/{user_id}" --> REST
    Live -. "poll GET /games while watched,<br/>a room is occupied or<br/>someone waits for a ranked game<br/>(bearer secret)" .-> REST
    Rooms & Ranked -. "every change of the rooms<br/>and of who waits" .-> Live
    Live -. "/ws/lobby: rooms, games, ranked waits<br/>and who is online, on each change" .-> LobbyPages
    Start -- "GET /players/{user_id}/game-session<br/>(recovery, bearer secret)" --> REST
    Start -. "game_starting:<br/>ws_url + game_ticket" .-> LobbyPages
    LobbyPages -. "navigate" .-> GameClient
    GameClient -- "JOIN_GAME / RECONNECT<br/>+ ticket" --> WS
    WS --> SM --> Engine
    SM --> Replay --> Files
    REST --> SM
    Auth --> DB
    History --> DB
    History --> Files
    SM -- "start / finish records" --> DB
    Collector -- "GET /status" --> REST
    Collector --> Metrics
    Monitoring -- "read-only" --> Metrics
    Monitoring --> DB
```

Key facts the diagram cannot show:

* **The lobby is a single-page app behind one shell**, drawn by the lobby app (`frontend/lobby/`) from
  `/api/lobby/*` JSON. It and the game client build separately and share source in `frontend/shared/`.
* **Each server serialises its state transitions.** In the lobby one mutex guards all seating state:
  every transition (seat, stand by, join, start, disconnect) is one step under it, and no step holds it
  across I/O (the tournament hub has its own mutex, never held while calling seating). The game server gives each game one goroutine, and sockets, timers, lobby calls and AI
  answers reach it only as steps on its channel, so game state takes no lock. Neither server waits on a
  slow client: sends and closes only enqueue onto a per-connection writer.
* **No shared in-memory state between the two servers.** The lobby learns "who is playing" by
  asking the game server over REST; the game server learns who may join from the tickets each game's creation carries.
* **A live game runs in memory and is saved step by step.** The session layer owns each game's goroutine and
  state; the engine is synchronous and stateless across games and knows nothing of sockets, accounts or time.
  Every step is written to a SQLite file of its own, and a restarted game server reruns the saved steps, so
  each game goes on from about the same move, a power cut taking back the last second at most (Game server: a game's life). Only the same build does that: another one could deal
  other tiles from the same steps, so a deploy that changes the game server's binary loses the live games. Pending and
  test games are never saved, and a game whose save failed plays on unsaved.
* **The engine sits behind one seam.** Everything else reaches the rules engine only through the `backend/game/internal/engine/`
  facade, and the engine never learns who answers a seat: the session owns who plays each seat, the timers,
  the seed and the roster (`backend/game/AGENTS.md`, The seam).
* **Both servers reach SQLite through one layer** (`backend/internal/database`): in each, reads never wait for
  a write, and writes run one at a time, each an immediate transaction. The game server's record writes are
  logged on failure (the finish row is retried).
* **Monitoring is a host-side collector, not a service.** A systemd timer runs Telegraf once a minute into
  `metrics.db`, which only the lobby's admin page reads (`deploy/AGENTS.md`, Metrics collector).

## Authentication

The lobby authenticates a request or a WebSocket handshake by its `session_id` cookie first and, when that is
absent or invalid, by the `X-API-Key` header of any account: a bot's key or a human account's API token
(`backend/lobby/internal/account`). A bot runs the human code path from there. Every route is registered through
exactly one policy helper of `account.Router`: an anonymous caller of a protected page gets a login redirect and of a protected
API a JSON 401, while a public route (the replay and observe pages among them) serves anyone. The rules are in `backend/lobby/AGENTS.md` (Auth model, Security); what spans components:

* A lobby WebSocket authenticates in one prologue (`backend/lobby/internal/socket`) before its handler runs: an
  unauthenticated socket, then a cookie-authenticated one with a foreign `Origin`, is refused before the
  accept, which a client sees as HTTP 403 either way. A key-authenticated handshake skips the `Origin`
  check, which defends only the cookie a browser attaches on its own.
* A logout, a session a login replaces, a rotated API key and a password reset, for every session and the API key of
  the account, close the accepted lobby sockets that credential admitted with 4001 `credential_revoked`.
* **Game tickets** are opaque random tokens (256 bits, base64url), one per seat, which the lobby mints
  for each start and sends in `POST /games`; the game server binds each to its game and user, accepts it
  only for that game, and only for 24 h from the game's creation. They are the only credential the game
  server knows from players; it never sees cookies or API keys.

## Occupancy: one place per user

A user is in at most one of: a room seat, the bot standby pool (idle or claimed, bot accounts only), a ranked
queue, or a live game. Rooms, the ranked queues and the standby socket apply the one rule through `seating`'s
admission step. The WebSocket joins are the only gates: room creation does not check. The tournament socket is
outside the rule: being online on a tournament page holds no place.

```mermaid
sequenceDiagram
    participant H as Room/ranked/standby WebSocket handler
    participant O as Occupancy
    participant G as Game server

    H->>O: admit(user_id) opens an admission
    O->>G: GET /players/{user_id} (2s timeout, fails open), outside the lock
    G-->>O: 200 playing / 404 not playing
    Note over H,O: one step under the seating lock
    O->>O: close the admission; playing or handed to a game → already_in_game
    H->>H: room, queue or standby conflict check
    H->>H: seat, queue or stand by the user, or take over their own place
```

The lookup can go stale: a game start may hand the user to a game while the request is in flight.
`seating.StartGame` therefore marks every open admission of its players, and every conflict check rejects
a marked one as `already_in_game` in the same locked step that would seat, queue or stand by.

A join to the place the user already holds (their seat in that room, full or not, or their idle standby
entry) is admitted and takes the place over: the new connection keeps the seat, readiness and arrival order
(so host succession), and the old connection gets `replaced_by_new_connection` and a close. This is how a
reload, a second tab or the room page's reconnect gets past a dead socket the server has not noticed, or
takes back a seat held for a lost connection. When two connections of one user join at once, the last one
admitted wins, which is the one whose playing lookup finished last, not necessarily the newest. Everything
keyed by connection (ready, start, leave, chat, cleanup) misses for a taken-over connection, so its buffered
input and late cleanup change nothing.

Only the player's own act takes a place from another page. A page that slept or lost its connection comes back by
itself, so it says so (`returning`, with the `page` id it keeps), and once another page of the user has taken the table
or the game since, it is refused with `replaced_by_new_connection` instead of taking the table back or being handed the
live game. The lobby remembers only each user's newest page (`backend/lobby/internal/socket/pages.go`), in memory. A
tournament page holds no place, so each tournament remembers the newest page of its own; one the user's game has left
for another page stays online there and is not handed that game. A page that never got to join is an exception: the
lobby cannot tell when it was opened, so its retries still count as the player's act.

A place is never traded for another, except a room seat held for a lost connection, which a successful join
elsewhere releases (`backend/lobby/AGENTS.md`, Rooms), and one ranked queue for another, which a newer page of the
user takes. A ranked queue holds no place for a lost connection. Once the place's game is being created nothing is
taken over: a transitioning room refuses the join as `room_transitioning` and a claimed bot gets
`match_starting`, from every socket; a standing-by bot's room join is refused as `already_in_standby`. A
later join finds the game and is handed it (below). The room page retries such a join on its own after a
short delay. The occupancy check runs first in the seating step, so a join whose lookup overlapped its own
room's start is answered `already_in_game` with the game, never `room_not_found`.

The game server is the backstop: `POST /games` refuses a player already in one of its games, or whose last ranked game
is not stored yet, with 409, and "playing" is answered only from its in-memory sessions (a disconnected participant
still counts until the game ends), never from `played_games`, whose `ended_at` stays NULL after a crash.

## Recovering a lost handoff

The ticket is minted once and delivered once, in `game_starting`, and the game client keeps it only
in its tab's `sessionStorage`. A player whose lobby socket closed during the start, who closed the
game tab, or whose game client ended its session and forgot the handoff (a 1008 kick, exhausted
retries) holds a seat but no ticket, and occupancy keeps them out of everything else until the game ends. Recovery hands
back the participant's own ticket, the same string the game server keys the seat by, so nothing is
re-minted, cached or rotated:

* The game server's `GET /players/{user_id}/game-session` returns the user's game id, exact
  ticket and the seat's current `seat_version` (Seat claims below). It answers only the internal API secret
  as a bearer token (the game server's CORS lets the lobby origin read its GETs in development, so network
  isolation alone is not enough), never through Traefik, and every credential-bearing answer is
  `Cache-Control: no-store`.
* The lobby asks it only for the authenticated user (`gameserver.Client.SeatOf`), never for a client-given
  id, and adds the `ws_url` and `game_client_url` a start would send (a start's own `game_starting`
  carries `seat_version` 0). A lookup failure is an error,
  not "not playing": unlike the occupancy lookup it never fails open.
* Three entry points: a room, ranked or bot standby join refused as `already_in_game` is answered
  with `game_starting` (the lobby pages and the standby bot already follow it; the room page of a room
  removed by its game's start redirects a playing user to that game's page); a tournament page join of a
  player of that tournament's live game gets its `game_starting` and a 1000 close (Tournaments); and the game
  page, finding no handoff in its tab, fetches `GET /api/game-session` (a same-origin JSON route under the
  login), stores the answer like the lobby does and plays on; a different live game sends it to that game's
  page. The home page only offers the way back, from the lobby feed's `playing`.
* The client then joins as after any start: JOIN_GAME while pending, RECONNECT after
  `join_game_already_started` once the game plays (it may start between the lookup and the join),
  taking the seat over from any socket still holding it. A game that ended meanwhile refuses the
  join, and the client ends on the page as after any refusal (Game client contract, Closes).

### Seat claims

Every handoff a client stores is a new claim, a random claim id (`claimId`) made with the `seat_version`
the lobby read, and the client sends both unchanged (`CLAIM_ID`, `SEAT_VERSION`) in every JOIN_GAME and RECONNECT of that handoff. The game server
binds a claim that already owns the seat, or one that names the seat's current version, which makes it the
owner and raises the version; any other claim is closed with 4002 without touching the seat. So a deliberate
entry (a lobby page's Return, a start, an `already_in_game` hand-back, a game page opened with no handoff)
takes the seat over for good, and an older tab or device whose retry arrives later is fenced off instead of
taking it back. Reading the version (opening a lobby page) changes nothing. A JOIN_GAME or RECONNECT with
neither field, a bot's, binds only while no claim owns the seat, so a client without claims cannot take a
claimed seat back. Two tabs sharing one stored claim (a duplicated tab copies session storage) are one claim
to the server. Of one claim's sockets the last opened to hold the seat outranks the older ones, even once it is gone: an
identity message that arrives late on an older one, which its client gave up on a dead network, is closed with 4002
without touching the seat.

## Game modes

Four players, or three (sanma, `docs/game-rules.md`). The mode is a value that travels with a game, and each area
turns it into behaviour in one place. Every message and answer omits it for four players.

```mermaid
flowchart LR
    Button["Lobby page<br/>game-modes.ts"] -->|"POST /api/lobby/rooms<br/>mode: sanma"| Room["Room<br/>gameserver.Mode"]
    Room -->|"POST /games<br/>mode: sanma"| Create["server/create.go<br/>play.Ruleset"]
    Create --> Engine["Engine<br/>rules.Ruleset and its table"]
    Engine -->|"live messages and replay<br/>GAME_MODE: 1"| Client["Game client<br/>GameMode"]
    Create -->|"game_type: sanma_hanchan"| Stored["played_games, player_stats,<br/>games being played"]
    Stored --> Pages["History, stats, current games<br/>game-modes.ts"]
```

| Area | Where the mode becomes behaviour |
|---|---|
| Lobby pages | `frontend/lobby/src/game-modes.ts`: what a room request sends, the seat count, the stored type of each length, the names |
| Lobby server | `gameserver.Mode` (`backend/lobby/internal/gameserver/mode.go`): the seat count and whether a bot account may join its rooms as a member. A room holds it from its creation, and its follow room keeps it; an idle standby bot holds the one it plays |
| Game creation | `backend/game/internal/server/create.go`: the body's `mode` becomes a `play.Ruleset` |
| Engine | the ruleset: `play.Ruleset.Table` says who sits and with which tiles, `rules.Ronin4P` and `rules.Ronin3P` the settings (`backend/game/AGENTS.md`, Rulesets) |
| Wire and replays | `GameModeOf`, and `RulesSettings` for the rules a replay is verified under (`backend/game/internal/wire/replay.go`) |
| Stored type | `gameTypeOf` in `backend/game/internal/session/start.go`, its names in `backend/game/internal/store/game_types.go`; the lobby lists the types it knows in `backend/lobby/internal/games/history.go` |
| Game client | the `GameMode` descriptor (`frontend/game_v2/src/shared/game-mode/`), read from `GAME_MODE` or, before an observed game's first record, from the stored type. `seating.ts` there maps seats to the four sides of the board, where the missing North's chair stays vacant |

The game's length, a hanchan or a tonpusen, is a table setting beside the mode (Rooms), so rooms, bot games with their own settings
and tournaments all have it, and every bot plays both. `POST /games` takes it as `length`, and an absent one is a
hanchan. With the mode it picks the `play.Ruleset`, whose `Length` says how many winds are played; on the wire it is
`GAME_TYPE` (`GameTypeOf`), and it gives the stored type its second half (`tonpusen`, `sanma_tonpusen`). The history's filter by
player count takes both lengths of a mode; `player_stats` keeps them apart, and
the history, the players list and a player's page show both or one (`length`), while the yakuman list always shows both.

A four-player table can also change single rules (`docs/game-rules.md`, Table rules). Each is a key of the table settings beside the
others and goes to `POST /games` in one `rules` object, whose absent keys are Ronin's own; a sanma room keeps the keys
but sends none, and the game server refuses `rules` with a mode. There they are `play.Variations` on top of the ruleset. A replay
records the changed ones as its profile's overrides, and a player gets them on the game start and the snapshot as
`RULE_CHANGES`, pairs of a rule and its value, absent when nothing is changed. The stored type stays the length's, so
these games count in the stats with the others.

Setting a North aside has files of its own, named `nuki` or `norths`, in the engine and in the client.

Tournaments play four players only. Sanma games have the
tenhou.net/6 JSON log, so an AI review too, but no tenhou.net XML log.

A new option is a new `rules.Ruleset` field, with a descriptor field where a page shows it; a new mode is a new ruleset
and a new entry at each place above. Code never asks whether a game is sanma: it asks the ruleset, the table, the lobby's
mode or the descriptor for the property it needs.

## Rooms

A room is a pre-game table of fixed seats, 4 or, for a sanma room, 3, open to the first joiners. Its mode is
set when it is created (`POST /api/lobby/rooms` with an optional `"mode": "sanma"`) and never changes; the
room's config, its state messages, its line in the rooms list and its game's creation carry it, and omit it
for four players. The owner, the earliest arrival still seated, is the only one who can start the room.
Nothing starts automatically, and a room stays open while anyone is seated in it.
What the rest of the system depends on:

* A room holds its table settings (length, timer, live delay, hints and the rules above, which only a four-player game uses): the standard set, or the one its creation names.
  The owner changes them with `change_settings`, which resets the ready flags; every room state message, the
  room's config and the lobby's list carry them.
* The owner picks a bot (easy, medium or hard) for each open seat with `pick_bot` (`remove_bot` opens it again); the room keeps the picks and every
  room state message shows them to all its members. `start_game` plays with the picks the room holds. A start with a
  member not ready is refused as `not_all_ready` to the owner alone and changes nothing. Otherwise the room
  turns `transitioning`, which refuses joins, ready toggles and settings changes as `room_transitioning`, then splits the picks: a
  level the game server runs itself goes to it as the game's `bots`, and for the rest the room claims exactly that many idle standby
  bots of its mode at each level, all or none. It then calls the shared `seating.StartGame` (Game start).
  The table settings become the game's length, timer, observe delay, hints and rules.
  A standby bot plays as `ai-<level>-<number>`, numbered at the table as the game server numbers its own, and as a character
  picked at random for the game, as the game server picks its own bots', while the game's row and
  playing state stay its account's. Its stats count for its level (`ai-<level>`), and its stats card
  and the games that card links to are the level's. A bot in a tournament or seated in the room as a member
  plays under its account's name.
  A bot account that joins a sanma room as a member is refused as `room_full`.
* `start_test_play` starts a test game instead (`test_play` of `POST /games`): the owner, the room's only member, against tsumogiri
  bots, whatever the picks, on the room's mode and table settings. A second member refuses it as `seats_changed`.
* On success every member gets `game_starting` and a 1000 close and the room is removed. On a
  failed start (`seating.StartError`), or picks that fail after the transition (`seats_changed`, `bots_unavailable`), the room
  reopens with its ready flags reset and the members get the error.
* A successful start leaves a record in the seating's memory for 24 h: the game's humans and the room's
  settings (the mode, the bot picks, as counts per level, and the table settings). The first of those humans to confirm the game's end (Game client contract,
  Continue) opens the game's one follow room with those settings and the bots already picked. The follow room stays off the lobby's list until all those humans
  are seated at once or 30 s pass. A lobby restart forgets the records, and Confirm then goes to the lobby.

The seat, ready, ownership, kick and seat-hold mechanics are in `backend/lobby/internal/seating`; the
lobby's `AGENTS.md` (Rooms) holds the decisions and the close-code contract with the room page. The home page's bot
choices open no room (Bot games).

## Bot games

`POST /api/lobby/bot-games` starts a game of the user and bots in every other seat in one request and answers the user's handoff,
the fields of `game_starting`; the lobby page goes straight from its home page to the game page. The body is either
`{level}`, bots of the level with no table settings sent, or `{table, bots}`, the complete
table settings and picks that add up to the other seats. Either takes the room's optional `mode`. A mix of the two is refused as `invalid_body`. The user is placed
by the same occupancy rules as a room join and claimed until the start settles. A user who already plays
gets their live game's handoff instead, and any other refusal is a JSON error that starts nothing. The game is
never remembered for a follow room.

## Ranked games

A ranked game counts for the rank of each registered person at the table, kept apart for four and three players. The rules
are one Go leaf both servers use, `backend/internal/ranks`: the browser gets points, ranks and stakes computed.

Each rank counts its own points from 0, and there is no total across ranks. A player whose points reach what the rank
needs goes up and loses the rest; a dan whose points go below 0 is lost. A player who goes up begins the new rank
at its own start: 0 in a kyu, half of what it needs in a dan, so 3 dan at 550 and a first place in a hanchan (200) is
4 dan at 400. A player who goes down begins at half of what the lower rank needs, 1 kyu included. 7 dan starts at 700,
needs nothing more and counts on.

* The home page links to `/ranked/{game_type}`, one address per stored game type. That page's socket,
  `/ws/ranked/{game_type}`, is the only way into a ranked game, for registered players'
  browser sessions only. Being connected is waiting: no seat is held, and who waits is in memory only.
* A game starts at once when the table is full or a waiter asks for bots, else 5 minutes after the first waiter came. The
  lobby fills the empty seats with medium and easy bots the game server runs, by the lowest rank at the table. While
  the game server does not run both levels, only a full table starts.
* It is played on the standard table settings and created with `ranked`. A failed start ends the wait of everyone at that
  table with the reason.
* A tournament's start may take someone who waits: once that start can no longer fail they leave the queue as
  `already_in_game`.
* The game server reads the players' ranks at the start, and again when it puts a saved game back in play; a game whose
  ranks it cannot read does not start, or is not put back. Each player gets the table's ranks and bot levels, and their
  own stakes, in `GAME_OPTIONS`.
* The transaction that stores a completed ranked game also settles it: its first finish changes each registered person's
  row in `player_ranks`, once. Until that write is done or has finally failed, the game server refuses the game's people
  a new game, though it no longer counts them as playing, so no game starts on a rank about to change. `ranked_settled`
  tells each connected registered player the result after the write, so after the game end, and may be lost: the lobby
  shows the stored rank.

## Bot standby

`/ws/bots/standby` is a bot-only lobby socket where a bot account declares its level and game mode and waits idle in
the standby pool, in memory only. It is the only source of a level the game server does not run (`GET /games`, `bot_levels`); a
level it runs has no limit and never claims a standby bot. A room's start claims idle bots of its mode and the asked levels at random for its open seats;
a claimed bot leaves idle for good and stays in flight until that start settles, refused everywhere as
`match_starting` meanwhile. The socket's messages and closes are the contract with the external bot, in
`backend/lobby/AGENTS.md` (Bot standby).

## Tournaments

A tournament is a stored row; the users online on its page (`/ws/tournaments/{id}`) and the page's recent
events are only in memory, in the lobby's `tournament.Tournaments`, and lost on a restart.

* An external manager starts the games over a JSON API only the tournament's owner can call, by API token
  (`docs/tournament-api.md`). Each table goes through the shared `seating.StartGame` with `fixed_seats`, after the
  same playing lookup a room join makes, and is recorded in `tournament_games`.
* The owner can also start games from the tournament's page, seated at random, by a Swiss draw or by ladder numbers
  they type (`POST /api/lobby/tournaments/{id}/games`). It takes the same path from there on.
* A round's request may name a level of server-run bots, easy or medium, for the seats without a player: those a draw leaves over, and
  those a typed table leaves empty, an absent player's included. Such a bot plays under its own name, never the absent player's.
* A tournament stores the same table settings a room holds, the standard set until its owner changes them, beside its
  name, an optional start time with a description in ja, en and ru, which its page announces until that time or the tournament's finish, whichever is first, and whether players may write in its page's chat. A change reaches everyone on the page as `settings_changed` (a join's `joined`
  carries the set too), and the games of the next start request play on it.
* The game server never calls the lobby about a game's end. A lobby background task polls the
  `played_games` record of each unfinished tournament game every few seconds; once the game server's
  finish row has `ended_at`, the lobby copies the end reason and standings into `tournament_games`
  and, only when that update finished the row, sends `game_ended` to the page and the owner's events
  sockets. A game with no finish row stays unfinished.
* A player of one of the tournament's live games who joins its page, a person or a bot, however they
  missed or left the game, is handed it back: the join checks the watched games in the same locked step that
  puts the socket online, then reads the seat's handoff and sends it only when the seat's game is a watched
  game of this tournament and the socket is still on the page. A player can be in several watched games (one
  nobody joined never ends), so the seat's game decides, and another game the user plays is not the page's
  business. A failed seat lookup closes the socket with 1013
  so the client joins again, and a start also closes with 1013 a player's page that replaced the one the
  start went to, whose join came before the game was watched. Being handed the game takes the page from
  the player, so a game's Leave goes to the lobby (Game client contract, Exit).
* The results table on the page adds up the completed games' standings in `tournament_games` on each request
  (`/api/lobby/tournaments/{id}/results`); players rank by their summed final scores, equal sums sharing a place.
* The page's My stats tab shows the viewer's stats over the tournament's completed games
  (`/api/lobby/tournaments/{id}/stats`), which the game server adds up at each finish.
* Finishing a tournament closes its sockets and refuses new starts; running games play on
  and the poller still records their ends.

## Game start (shared by rooms, ranked games, bot games and tournaments)

`seating.StartGame` (`backend/lobby/internal/seating/start.go`) is the one handoff;
a bot game uses its core, `createGame`, since its human has no socket and gets the handoff in the HTTP answer.

```mermaid
sequenceDiagram
    participant C as Room handler, ranked queue or tournament API
    participant T as seating.StartGame
    participant O as Occupancy
    participant GS as Game server REST
    participant SM as Manager
    actor P as Each player

    C->>T: StartGame(players, options: mode, bot levels, fixed seats, table settings)
    T->>T: game_id = a new UUID (fresh per attempt)
    T->>T: mint one random ticket per player
    T->>GS: POST /games (internal secret) {game_id, players[name,user_id,game_ticket,character?], bots?, bot_winds?, fixed_seats?, test_play?, ranked?, mode?, turbo? or turn_seconds? and bank_seconds?, observe_delay_seconds?, hints?, length?, rules?}
    GS->>GS: bind tickets, refuse user already playing or with an unstored ranked game (409), a bot level it does not run (422), capacity (503)
    alt 201
        GS->>SM: CreatePendingGame (pending timeout armed)
        GS-->>T: 201
        T->>O: handToGame(user_ids)
        T-->>P: game_starting {ws_url, game_ticket, seat_version: 0, game_id, game_client_url}
        T-->>P: close 1000
        Note over P: lobby page stores the handoff, navigates to /play/{game_id}
    else refused (409, 422, 503, any other status)
        GS-->>T: refusal
        T->>O: handToGame(user_ids)
        T-->>C: StartError
    else no answer (timeout, transport error)
        T->>GS: DELETE /games/{game_id} (internal secret, 2s, best effort)
        GS->>SM: WithdrawGame (abandon if nobody joined, refuse the id from then on)
        T->>O: handToGame(user_ids)
        T-->>C: StartError
    end
```

Every outcome hands the players to the game in occupancy; only a 201 delivers tickets and closes the
sockets. A refusal or no answer returns a `seating.StartError` and the caller recovers (the room reopens, the
ranked wait ends, the tournament table fails). A fresh id per attempt means a timed-out request that did create the game leaves an
orphan instead of colliding with a retry. The orphan would hold its players as playing until its pending
timeout (a room's retry refused as `player_in_game`),
so only a failure that got no answer withdraws the id: the game server abandons the game if it
exists and nobody joined it, and refuses a creation under that id that arrives later. A failed
withdrawal leaves the orphan to its pending timeout. A tournament's game is also withdrawn when its
`tournament_games` row cannot be saved, which happens before any player is sent to it.

After a 201 the room handler remembers the game for its follow room (Rooms), before it removes the room; a ranked
game's, a bot game's or a tournament's start remembers nothing.

## Game server: a game's life

```mermaid
stateDiagram-v2
    [*] --> PENDING: POST /games
    PENDING --> PLAYING: last expected JOIN_GAME
    PENDING --> PLAYING: pending timeout, someone connected (absent seats → AI)
    PENDING --> ENDING: pending timeout, nobody connected (abandoned)
    PENDING --> ENDING: server fault
    PLAYING --> PLAYING: action / timeout / disconnect (seat → AI; the last one too in a ranked game or one with server-run bots) / RECONNECT (seat back, or socket replaced) / RESYNC (state re-sent)
    PLAYING --> ENDING: game completed
    PLAYING --> ENDING: last connected participant leaves an unranked game with no server-run bots (abandoned)
    PLAYING --> PLAYING: an outage takes the last players of such a game or a ranked one (it waits for them)
    PLAYING --> PLAYING: restart of the same binary (saved game restored)
    PLAYING --> ENDING: graceful stop of a game that is not saved (abandoned)
    PLAYING --> ENDING: server fault
    ENDING --> CLOSED: finalizer
    CLOSED --> [*]
```

`backend/game/internal/session/AGENTS.md` is the reference for each of these; what the lobby and the
clients rely on:

* `POST /games` may name bots the game server runs itself in `bots`, a list of levels, one per seat they take. The players, at
  least one, and the bots must fill the table. `GET /games` lists
  the levels it runs in `bot_levels`, always a list, empty without the private bot binary, and a level outside it answers 422.
  Such a bot is named `ai-<level>-<number>` and has no account; the 201 answers the names in the levels' order (`bot_names`). With `fixed_seats`,
  `bot_winds` gives each bot its place counted from East, and the players take the others in order.
* `test_play` creates a game of one player and no `bots`: the server seats tsumogiri bots in the rest (`ai-tsumogiri-<number>`), needing no bot
  binary. It keeps no row, replay, stats or achievements, ends as soon as its player leaves or loses the connection, and tells
  the client so in `GAME_OPTIONS`, which then offers no replay at the end.
* The end is claimed once, for every reason: the claim drops the game and its tickets from the registry, so
  the lobby's "playing" answer flips at once, and the finalizer then saves the replay, posts the finish
  record and closes the sockets.
* A started game plays to its end and keeps its replay, row and stats while anyone stays connected, and a ranked one
  or one with server-run bots even with nobody connected: a seat that leaves is played by the tsumogiri AI, which
  declares any win offered to it (tsumo or ron), and its player counts as playing until the end. Once a game end is
  held no seat is handed over and the game ends completed, at once when the last participant leaves.
* Abandoned means that nobody was connected when the game was due to start (it leaves no row), that the last connected
  participant left an unranked game with no server-run bots, that nobody was connected to such a game when
  its wait after a restart or an outage ran out, or that the server was stopped, not crashed, during a game whose save had failed (these rows say
  `abandoned`, with no replay, scores or stats). A test game its player left is abandoned too, but has no row to say so.
* A participant is keyed by its ticket for the whole game and its seat never rotates, so a reconnect with
  the same ticket resumes the same seat and timer bank.
* A JOIN_GAME or RECONNECT for a participant whose socket the server still holds replaces that socket, which
  closes with 4002 `replaced_by_new_connection`; a stale seat claim is itself closed with 4002 (Seat
  claims). A structurally impossible action closes the seat's human with 1008. The client's side is under
  Game client contract, Closes.
* The game start waits for its players to confirm the first deal, up to `session.Timing.GameStartConfirm`.
* An easy or medium bot takes a human-like time over each move, which depends on the move and the table's timer
  (`session.Config.MoveDelay`). Tsumogiri, a test game's bots and the stand-in of an absent player, plays each turn after a flat
  `session.Timing.AITurnDelay`.
* Liveness is the game server's own WebSocket ping; the client judges the server by pings of its own (Game client
  contract, Reconnecting). The server's rules, with the rate limits and decode strikes, are
  in `backend/game/AGENTS.md` (Security requirements); the detailed life of a game, the auth timeout
  included, is in `backend/game/internal/session/AGENTS.md`.

A graceful stop (SIGTERM) runs inside compose's 15 s grace period, on one deadline: the HTTP server
stops taking connections, and `Server.Shutdown` first stops every saved playing game where it is, its rows kept for
the next start, unless its game end is only held. Then it closes every socket with 1012 and waits until each ran its
disconnect, `Manager.Shutdown` drains the finalizers and the store writes, and the database
closes last. In the games not stopped, timers and AI play keep running while the sockets drain. Such a game hands each
leaving seat to an AI player, and ends as abandoned (no replay), at its last leave or, when ranked or with server-run bots, in
`Manager.Shutdown`, or as completed when its game end was only held; a pending game vanishes with no row, since it never started. Past the
deadline the sockets still open are dropped and the store's context is cancelled.

All of the following needs `GAME_SAVE_RUNNING_GAMES=on`, off unless set. Without it no game is saved: a stop or an outage that takes every player abandons
the unranked games without server-run bots, and a start closes every unfinished game as `error`.

A game server that starts, after a graceful stop, a crash or a power cut alike, puts the playing games its own binary
saved, if it runs their bot levels, back in play before it answers anyone. Each stands still until the players who held their seats when the server
went down are all connected, or for 10 minutes from the start; then everyone goes on together, an AI player in
each missing seat, whose player may still come back. The lobby and the tournament API see one uninterrupted game.

A network outage gets the same wait. When the network, not the player, ends the connection of the last player of a ranked game or one with no server-run bots, and of
another one within the minute before, the table stands still for those it took, for 10
minutes at most. If nobody is there by then, a ranked game is played on by AI players and settles, and an unranked one ends as abandoned. After such a wait, or a restart, the game can no longer be watched live; its replay is whole.

## Persistence

| Store | Written by | Read by |
|---|---|---|
| `players` (SQLite) | Lobby: register, `lobby-admin register-bot` | Lobby auth; game server, through the lobby's `registered_accounts` view, to tell which seats are accounts, human or bot, and a bot's level (`bot_level`, saved when it joins the standby); lobby stats API, whose card of a bot with a level is the level's; lobby history page, whose exact search for a level's name also finds its bots' games by `bot_level` |
| `player_emails`, `password_resets` (SQLite) | Lobby: registration, the settings' Account tab, password recovery | Lobby: the settings' Account tab, password recovery |
| `tournaments`, `tournament_games` (SQLite) | Lobby: tournament creation, each started tournament game | Lobby tournament pages and API; game server, through the lobby's `tournament_of_game` view, to count a game's stats in its tournament |
| `played_games` (SQLite) | Game server: start record at engine start, finish record from the end finalizer | Lobby history page, tournament game-end poller |
| `live_games`, `live_game_steps` (SQLite, their own file, in no backup) | Game server: a playing game's start (its seed and tickets among it), then every step before it is shown; deleted after the game's finish | Game server, once, when it starts |
| `played_game_players` (SQLite) | Lobby's triggers on every `played_games` insert, data update and delete | Lobby history filters |
| `player_stats` (SQLite) | Game server: a completed game's finish, in its transaction; `backend/game/cmd/stats-rebuild`. One row per kind of opponents: people, hard, medium or easy bots, mixed. A bot of a known level counts under the level's id (`ai-easy`, `ai-medium`, `ai-hard`), which has no `players` row | Lobby stats API, which also merges them into the total |
| `player_ranks` (SQLite) | Game server: a completed ranked game's finish, in its transaction. One row per account and number of seats; no tool can rebuild it | Lobby home page, ranked starts (the lowest rank picks the bots), players list and profile; game server, at a ranked game's start, restore and finish |
| `player_recent_places` (SQLite) | Game server: with `player_stats`, in the same transactions. The places of a player's latest 50 games against each kind of opponents; none for a bot level | Lobby stats API, the recent games chart |
| `tournament_player_stats` (SQLite) | Game server: with `player_stats`, in the same transactions, none for a bot level; the lobby deletes a tournament's with it | Lobby tournament page, My stats |
| `player_achievements` (SQLite) | Game server: with `player_stats`, in the same transactions. The counters and the UTC day of each unlock, packed; humans only | Lobby session answer, achievements API and the medals of the stats card |
| `achievement_marks` (SQLite) | Lobby: the day's visit with the session answer, the ids the achievements page has shown, the finished lessons and the UTC days of the unlocks these give | Lobby session answer, achievements API, the medals of the stats card and the Learn progress answer |
| `metrics.db` (SQLite, its own file) | Host collector (`ronin-metrics.timer`), one sample per minute | Lobby admin monitoring page, read-only |
| Replay files | Game server finalizer, completed and failed games (abandoned ones are discarded) | Lobby `/api/replays/{game_id}` and `/play/history/{game_id}`; game server's internal Tenhou exports, behind the lobby's `/api/replays/{game_id}/tenhou.xml` and `tenhou.json` |

A replay file is the game's recorded events plus seat-control annotations (a seat's replacement with an AI
player and its human's return). Its encoding, versions, rules profiles and limits are `docs/replay-format.md`.

The finish record is built from the start record (`backend/game/internal/session/AGENTS.md`, The end,
the rows and the replay). A crash leaves `ended_at` NULL until the game server starts again, restores the games it
saved and ends every other such row as `error`, which is why "playing" is never derived from
this table and why only one game server may write a database (`backend/game/AGENTS.md`, Persistence and
credentials).

## Game client contract

The game client (`frontend/game_v2/`) is a separate app the lobby hosts on its own origin; any app that
honours this contract can replace it.

* **Hosting:** the lobby answers the game client's pages with the app's built `index.html`
  (`LOBBY_GAME_CLIENT_V2_DIR`) and serves that directory under `/game-assets/v2/`, so the app builds with
  that base path; the app routes the path itself. The pages are an explicit list of the lobby's
  `GET /play/…` routes (`backend/lobby/internal/web/site.go`, `backend/lobby/internal/games/games.go`), each with its login policy: `/play/{game_id}` requires a
  login, and the other `/play/` pages there (replay, observe, storybooks) do
  not. Any other path is a 404, so a new client route needs its path added there.
* **Preload:** at startup the lobby reads from that `index.html` the files under `/game-assets/v2/assets/` it links and
  names them in its own pages, which load them into the browser's cache ahead of the first game
  (`frontend/lobby/src/session/game-preload.ts`). A client that links its files elsewhere is only not preloaded.
* **Handoff:** before navigating to `{game_client_url}/{game_id}`, the lobby page writes
  `sessionStorage.setItem("game_session:{game_id}", JSON.stringify({wsUrl, gameTicket, seatVersion, claimId}))`,
  a new `claimId` for every handoff (`claimGameSession`, `frontend/shared/src/session-storage.ts`). Session
  storage is per origin, which is why the game client must be served by the lobby. A game page
  whose tab holds no entry recovers it from `GET /api/game-session` (`game_id`, `ws_url`,
  `game_ticket`, `seat_version`, `game_client_url`; 404 when the player plays no game, 503 when the lookup
  failed) and stores it under the same key. The client forgets it at the game end, since its ticket will
  never hold the seat again, and the lobby forgets every entry of the tab on logout and before any sign-in,
  so a ticket never seats the next account to use that tab.
* **Game server:** the client joins `wsUrl` with the ticket and its seat claim (`SEAT_VERSION`,
  `CLAIM_ID`) and speaks the MessagePack protocol, reusing the same ticket and claim to reconnect. Both
  directions use integer keys from one named registry, `wire.Key` in Go (`backend/game/internal/wire/key.go`) and
  `WIRE_KEY` in the browser; backend, browser and external bot codecs share golden frames and change
  together (`backend/game/AGENTS.md`, The wire; `frontend/game_v2/src/shared/protocol/AGENTS.md`). A
  client that lost step with the messages may send RESYNC on its open socket for the reconnect's snapshot
  and re-sent wait, keeping the seat; closing to reconnect would hand the seat to an AI for the gap.
* **Closes:** the client reconnects after any close but two terminal ones, after which it stops
  reconnecting and cancels any scheduled retry: 4002 `replaced_by_new_connection` (another socket
  of the seat took it over, or its own claim is stale), since two tabs would otherwise take the seat from
  each other forever, and 1008 `invalid_game_action` (the seat was kicked). A 1000
  `game_ended` close keeps reconnecting, so a client that missed the game end is refused on the
  reconnect. After a terminal close or a refusal, the client forgets the handoff and stays on the page,
  saying why, with a way back to the lobby and, where it may help, a reload (which recovers the handoff
  afresh). Only a page that finds the player in no game, and the player's own leave, go to the lobby.
* **Reconnecting:** the client gives up a connection whose ping goes unanswered for 8 s with nothing else heard, or for
  16 s whatever else is heard. It opens another at once after losing a seat it had held for 5 s, before the seat's AI
  plays, and retries at most 5 s apart; it also retries at once when
  the browser comes back online or the page into view. It leaves the dead socket open until the seat is held on the new one, which makes the server close the old with 4002: closing it first
  would reach the server as the player leaving, which hands the seat to an AI player, or abandons an unranked game with no server-run bots when nobody else is connected.
* **Tables that wait:** after a restart, or an outage that took every player, the reconnect snapshot carries `RETURN_WAIT`, the seconds the table still waits for
  its players at most, and no decision. The server may stay silent for that long, which is no lost connection, and
  answers a RESYNC with another such snapshot. The first snapshot without the key ends the wait; a seat control
  message may come just before it.
* **Freezes:** the client may send FREEZE for a time the game stood still for its player (`FREEZE_CAUSE` `network` or
  `page`, for a network one `FREEZE_LINK` `dead`, `one_way` or `slow`, `FREEZE_MS`, `FREEZE_OUTCOME` `recovered`
  or `reconnected`, `FREEZE_ENDED_AGO_MS`, `FREEZES_OMITTED`). The game server only logs it, as `client froze` with the game, seat, player, the connection that told it and when it began, and
  answers nothing.
* **Exit:** every way out of a game page (Leave, the failure panel's way back, the router fallback,
  the unsupported-browser notice) goes to the lobby at `/`, never a tournament's page, which would hand a
  live game straight back (Tournaments).
* **Continue:** the end screen's Confirm goes to `GET /games/{game_id}/continue`. A tournament's game
  goes to its tournament page. Any other game goes to its follow room (Rooms) when the user
  played it, maintenance mode is off and the room can still admit them, the first Confirm opening it, and
  to the lobby otherwise: a ranked game, a bot game, a forgotten one, or a follow room already started or gone. The
  route asks no game server whether the game ended. A ranked game's end screen also has Play again, a link to the
  lobby's `/ranked/{game_type}`, which opens once `ranked_settled` arrived or the socket closed.
* **Replays:** `GET /api/replays/{game_id}` returns `application/msgpack` with `Content-Encoding: gzip`,
  no login required, cached `immutable`. The client asks for `?v=<REPLAY_VERSION>&revision=<n>`, which the lobby
  ignores, so a client built for a new replay version, or for a new revision after the stored replays were rewritten
  within one version, misses the cache once. It refuses a file whose
  version record is not the `REPLAY_VERSION` it was built for.
  `GET /api/replays/{game_id}/tenhou.xml` downloads the same game as a tenhou.net XML log and
  `GET /api/replays/{game_id}/tenhou.json` as a tenhou.net/6 JSON log, the input AI review tools read.
  The lobby cannot import the engine's converters, so it asks the game server, which converts the stored
  replay and answers only the internal API secret; both routes map its answer alike: 404 when no replay
  is stored, 422 for a game with no such log (a failed one, which has no game end, or the XML of a
  three-player one), 502 when the conversion or the call failed. The replay page's address is `/play/history/{game_id}?seat=&round=&step=`, zero-based,
  with the recorded first dealer's seat at the bottom by default; its fallbacks and how the page keeps the
  address are in `frontend/game_v2/src/entities/replay/AGENTS.md` (Address). The lobby redirects a link
  without `seat` to the reader's own seat when a logged-in player of that game opens it, and the lobby
  history page's copy-link button copies the link without `seat`, so a shared link imposes no viewpoint.
  The game end reaches the players before the server has saved the replay, so the replay may answer
  404 for a moment after it.
* **Hand analysis:** `GET /api/hand-analysis?q=<mpsz>[&mode=sanma]`, public and rate-limited by Traefik per IP, asks
  the game server's internal `/analysis/hand` (the engine's hand efficiency analysis, over the mode's tiles only) with the internal API
  secret: its JSON is cached, its 400 error codes pass through, and a failed call is a 502. The page is the lobby's,
  `/tools/analysis?q=<mpsz>[&d=<discard>][&mode=sanma]`, open without a login; a replay opens it on the hand shown, with the
  discard that followed as `d`. `/play/analysis` redirects there with its query.
* **Learn progress:** `POST /api/lobby/learn/progress`, body `{completed: [lesson ids]}`, for registered players only (a
  guest gets 403 `guest_account`), answers `{completed, has_new_achievements}`. It is idempotent: ids the server does not know
  are dropped, the rest are added to the saved ones and the whole list comes back, so an empty list only reads the
  progress. The server takes the page's word that a lesson was finished. The pages, `/learn` and
  below, are the lobby's and open without a login; without an account the finished lessons stay in the browser.
* **Browser errors:** `POST /api/lobby/browser-errors`, body `{app: "lobby"|"game", code, page, error, stack}`, from both
  apps (`frontend/shared/src/browser-errors.ts`), signed in or not. It takes only the site's own `Origin` (403) and no
  CSRF token, is rate-limited by the lobby per client and in all (429), and answers 204 after writing one `browser error`
  line to the lobby's log
  with the server's release (`deploy/README.md`, Browser errors, says how to read it).
* **Tile images:** `GET /api/tiles/{notation}.svg?h=<pixels>`, public and rate-limited by Traefik per IP,
  draws a row of flat tiles as a standalone SVG for pages outside the game (articles, forums), asking the
  game server's internal `/tiles` with the internal API secret: cached for a day, the lobby keeping the last
  drawn images in memory until it restarts (`backend/lobby/internal/games/tiles.go`), its 400 error codes (`invalid_notation`,
  `too_many_tiles`, `invalid_height`) passed through, 502 when the call failed. The notation is mpsz (`0`
  the red five) plus `x` a face-down tile, `_` a gap, `-` after a tile laying it sideways as a called tile
  and `=` after a tile stacking it on the sideways tile before it as an added kan:
  `123m406p11z_x77zx_4-56s_33-3=3m`. `h` is an upright tile's height in pixels (16 to 256, default 64); a
  row is at most 40 tiles. The art is the game client's own, written into the kit the game server embeds by
  `npm run kit` (`frontend/game_v2/AGENTS.md`, Conventions).
* **Observing:** `/play/observe/{game_id}` watches a live game, no login required. The page asks the lobby's
  `GET /api/observe/{game_id}` for `{ws_url}`, `/ws/{game_id}/observe` on the game server, and listens there
  from `?from=N`; it sends nothing. The game server pushes each event as it gets older than the game's own
  observe delay (`observe_delay_seconds` of `POST /games`, 5 minutes when absent; at 0 at once, as the
  players see it), never the seed, a wall or its salt, and at least every 15 seconds an empty message,
  so a silent socket is a lost one. An event of a ranked game waits for the end of its round too, whatever the
  delay, so nothing shows of a round still being played. A message is one MessagePack map whose fields are the schema's
  (`frontend/game_v2/src/shared/protocol/schemas/observe.ts`), its records in the replay encoding
  (`docs/replay-format.md`). The `next` cursor counts records and stickers alike: a page that lost its
  socket opens it again from there. Close 1000 follows the game's end, 4010 says the game server observes no
  such game (it never started, it ended longer ago than the delay plus a minute, or it went through a restart or an outage's wait); after any other the
  page comes back. It plays each event on arrival in the replay viewer
  (`frontend/game_v2/src/entities/replay/AGENTS.md`, Observed game).
* **Language:** the game client follows the lobby's language contract and shares its `lang` cookie
  (`docs/i18n.md`). The game server sends codes, never text to show: errors carry a code beside an English
  diagnostic message the client does not display.
* **CSP:** game pages allow scripts, styles and fonts from `'self'` (inline styles too), images from
  `'self'` and any `https:` host (a player's own table image; `http:`, `data:` and `blob:` stay blocked, and
  game pages send `Referrer-Policy: no-referrer`, so that host learns no game id) and WebSocket connections
  to any host; no `eval`, so a library that compiles code at runtime must run without it. Lobby pages
  allow the same images, since their settings load and preview that table image (always fetched with
  `referrerpolicy="no-referrer"`), and connect only to `'self'`. A client needing
  more changes the lobby's security headers (`backend/lobby/internal/web/middleware.go`). The CSP goes by path, so a lobby error page
  answered on a game path (a 404 under `/play/` or `/game-assets/`, the 502/503 when the game client is
  unavailable, any 500) gets the game tier. Neither app loads fonts from a third-party service.
