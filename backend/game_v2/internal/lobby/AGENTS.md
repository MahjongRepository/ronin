# Lobby (Go)

The lobby server: accounts and auth, rooms and the bot standby, tournaments, the lobby pages and the
API they draw from. `cmd/lobby` is its composition root and `cmd/lobby-admin` its admin CLI; the code
lives under `internal/lobby/`. It replaces the Python lobby under `backend/lobby/`, whose code on `main`
is the behaviour reference until the cut-over.

## Porting from Python

* Port behaviour, not structure. For each Python module, read its contract (routes, status codes, JSON
  keys, cookies, headers, close codes, timers, SQL) and implement the behaviour in idiomatic Go.
* A contract may change where that simplifies; keep it when changing it buys little. A change updates
  every client in the same change: `frontend/lobby`, `frontend/game_v2`, `frontend/shared` and their
  tests, `docs/architecture.md`, `docs/tournament-api.md`, the paths and rate limits in
  `deploy/config/traefik-dynamic.yml`, the `bin/` shell parsers and the Go tools. A bot-facing change
  also adapts `~/work/mahjong-bot` on a branch of the same name, checked with its `make check`.
* Drop Python-only layering: no repository interfaces or protocols, no model classes mirroring rows, no
  database worker thread or job queue, no structlog, templating, HTTP client or multipart libraries
  ported for their own sake.

## Schema

* The database file is shared with the game server. The lobby embeds its migrations
  (`db/migrations/*.sql`) and keeps the Python lobby's ledger, `schema_migrations(name, applied_at)`
  keyed by file stem, applying every pending file in name order in one `BEGIN IMMEDIATE` transaction.
  A failed migration stops the lobby from starting.
* The schema only moves forward. An applied migration file is never edited; a change appends the next
  numbered file, which converts the existing data, and extends
  `TestMigrate_WhenOpeningFreshOrPythonData_ShouldMigrateForwardAndKeepTheData` over the Python-written
  fixture in `db/testdata/` (`python_lobby.sql`, its raw credentials in `python_lobby_secrets.json`).
* The game server's tables (`played_games`, `player_stats`, `played_game_players` and its triggers) and
  the replay files stay as they are unless a change migrates them on purpose.

## Patterns

Follow the game server's (`backend/game_v2/AGENTS.md`):

* Stdlib `http.ServeMux` with method patterns. Configuration is read once, in `cmd/lobby/config.go`,
  from an injected `getenv`; each error names its variable, and the rest of the lobby only reads
  `app.Config`.
* `log/slog`, text or JSON by `LOG_FORMAT`, level by `LOG_LEVEL` in any letter case; `app.log` under
  `LOBBY_LOG_DIR`, reopened after rotation (`internal/logfile`, shared with the game server).
* `signal.NotifyContext` and a graceful stop that fits compose's 15 s grace: the HTTP server drains,
  then `app.Shutdown` closes the sockets (1012), stops the background loops and closes the database last,
  waiting for the sockets and loops only until the shutdown deadline.
* SQLite through `modernc.org/sqlite` and `database/sql`: WAL, a 5 s busy timeout, foreign keys, one
  connection, every write in an immediate transaction (`db.Write`), owner-only file modes.
* No per-request access log: the lobby logs failed requests and its own events.

## Packages

All under `internal/lobby/`. Merge two when a split forces a cycle or leaves a one-file package; add a
package only when one is needed.

* `db`: opening the file, the embedded migrations and ledger, the write-transaction helper, the
  `ronin_settings` read.
* `web`: JSON and error responses, middleware, templates, locale and server catalog, Vite assets,
  static mounts, game-client hosting, legal pages, the CSRF cookie and check (every rendered page
  carries the token, so the page renderer owns it), the token bucket behind the guest-login and
  per-socket rate limits.
* `account`: players, passwords, tokens, sessions, guests, cookie-then-key authentication, the route
  policy `Router`, the auth, session and settings handlers, the SPA shell, the credential-socket
  registry.
* `gameserver`: the game server's REST client.
* `games`: history, stats, replays, the game-server proxies, play pages and the seat redirect,
  game-session recovery.
* `socket`: the socket prologue, the queued writer, keepalive, and the inbound checks the room and
  tournament sockets share (frame problems, the per-connection rate limit's settings, chat text).
* `seating`: occupancy, the bot pool, rooms, game start and ticket minting, standby, the lobby feed,
  the follow room.
* `tournament`: tournament SQL, the lobby JSON, the external API, the hub, its sockets, the game-end
  poller, the `/games/{id}/exit` and `/continue` handlers. Tournament calls seating, never the reverse.
* `monitoring`: the `metrics.db` reader, its page data and report.
* `app`: wires the config, database, game-server client, routes and background loops (`New`,
  `Handler`, `Run`, `Shutdown`).
* `lobbytest`: the test harness (the app on a temporary database, an `httptest` game server, login and
  socket helpers), used from external `_test` packages.

## Layers

`internal/lobby/**` and `cmd/lobby*` import of the module only `internal/lobby/...`, `internal/auth`
(the bearer check), `internal/replayfile`, `internal/store`, `internal/logfile` and `internal/wire`
(the character catalogue), never the engine, `internal/server`, `internal/session` or
`internal/messaging`; no game server package and no other `cmd/*` imports the lobby. depguard holds
both directions (`lobby-layer`, `lobby-free-cmds` in `.golangci.yml`).

## Auth model

* Humans log in with a username and a bcrypt password and get a session cookie; bots (`ai-` names, a
  prefix no human can register) have no password and authenticate with an API key. A registered human
  may hold one API token, stored as a bot's key is; rotating it revokes the old one. A guest is a
  session without a `players` row: a fresh user id and a `Nanashi-NNNN` name unique among live guest
  sessions, picked and inserted in one write transaction because the game server rejects a table
  with duplicate names.
* Session tokens and API keys are stored only as the SHA-256 hex of the raw token. Stored digests
  cannot be rehashed into another verifier, so this stays as long as existing credentials must work.
* Authentication reads the session cookie first, then `X-API-Key`; a valid cookie wins. A session is
  read on every authenticated request and slides to the idle timeout from now, capped at its absolute
  age, written only once it fell a day behind; an expired row is never extended. Creating a session
  purges expired rows and deletes the session it replaces in the same transaction.
* The admin flag and the character live on the player row and are read on every request, so a grant
  or a change applies at once.
* Logout, a replaced session and a rotated key close the sockets that credential admitted
  (`account.Sockets`). A session that merely expires keeps its open sockets.
* Guest login is rate-limited per client IP in process memory. The client IP is the leftmost
  `X-Forwarded-For` entry (Traefik sets it), else the connection's address.

## Security

* Every lobby JSON POST reads its body (`web.ReadBody`), then checks the `X-CSRF-Token` header
  against the `csrf_token` cookie, then acts; a failed check answers 403 `csrf_invalid` with the
  token a single retry sends (`web.Site.RejectCSRF`). The logout form checks its `csrf_token` field
  and answers the `session_expired` page. `APIKeyJSON` routes need no CSRF check: a cookie never
  authenticates them. No answer sets a new CSRF cookie on a cross-site POST.
* Session and CSRF cookies are HttpOnly, SameSite=Lax, Path `/`, and Secure unless
  `AUTH_COOKIE_SECURE` turns it off for local HTTP.
* Every answer of a lobby auth, session or settings API, and every SPA shell, is
  `Cache-Control: no-store`: they name the user or carry a credential.
* A login `next` is followed only when it is a same-site path: it starts with `/` but not `//`, holds
  no backslash and only printable characters; anything else goes to `/`.
* Admin policies answer anyone without the flag, a guest included, with a 404, so the pages stay
  hidden.
* Passwords, API keys, session tokens and game tickets are never logged.

## Seating

* A user is in at most one place: a room seat, the bot standby pool (idle, or claimed for a start), or
  a game they play. Each room or standby join is an admission attempt: the game server's playing
  lookup runs outside the seating lock and fails open, and its answer is applied under the lock only
  if no game start claimed the user meanwhile. `seating.StartGame` invalidates every open attempt of
  its players whatever its outcome, before it returns, so before the caller frees seats or claims.
* A join refused as `already_in_game` is handed the user's live game: `game_starting` with the ticket
  `GET /players/{id}/game-session` answers, never a new one, and a 1000 close. A join to the place the
  user already holds takes it over; the old connection gets `replaced_by_new_connection` and a 4000
  close. A claimed bot is refused as `match_starting` until its start settles (`ReleaseBots`).
* `seating.StartGame` is the only way a game starts, for rooms and tournaments alike. Every attempt
  gets a fresh game id and a fresh random 256-bit ticket per player, which the game server binds to
  that game and user; the lobby keeps no ticket. Only a 201 delivers `game_starting` and a 1000 close.
  A creation that got no answer is withdrawn (`DELETE /games/{id}`) before the players are told
  `game_server_unavailable`, since the game may exist anyway; any answer, a refused secret included, is
  definite and withdraws nothing.
* `/ws/bots/standby` is the contract with the external bot (`backend/lobby/AGENTS.md`, Bot standby):
  bot accounts only, a declared level, `standby_joined`, frames read and discarded, and after it only
  `game_starting` with its close, a takeover's refusal, or the bare 1000 close of a failed start.

## Rooms

* A room is a pre-game table of four fixed seats; an open seat is a tsumogiri bot (`ai-tsumogiri-{n}`).
  Seat positions never shift, and the owner is the earliest arrival still seated, never a seat index.
  Players see a room by its name; the room id stays the identifier in URLs, sockets and logs.
* Only the owner's `start_game` starts a game, which a browser's one-shot start intent may send for the
  owner. The owner always shows as ready, and a start checks readiness before the bot picks. The picks
  (bots per level plus tsumogiri) must name every open seat, else the start fails as `seats_changed`;
  a level the standby pool cannot meet fails as `bots_unavailable`, never filled with tsumogiri bots.
  A failure after the room turned transitioning reopens it, resets every ready flag, resyncs the room
  and tells every member. A transitioning room refuses joins, takeovers, kicks and ready toggles, and
  a leave there only marks the seat departed for the game being created.
* A start not marked `quick` is remembered by game id for a day, in memory, with the room's humans,
  listing and settings. `Seating.FollowRoom` (the continue route's operation) finds or opens that game's
  one follow room in one locked step, so two Confirms never open two rooms; it is held off the lobby's
  list until every remembered human is seated at once or its `time.AfterFunc` hold runs out.
* A kick bans the user id for the room's lifetime, checked after the occupancy rule.
* A socket the client closed with 1000 or 1001, or cut off by a revoked credential (4001), is a leave
  (`socket.Conn.EndStatus`). Any other end holds the seat for its user's reconnect without telling the
  room; the reaper releases it after its grace, and the user's successful join anywhere else releases
  it at once. The close codes are a contract with the room page (`frontend/lobby/src/lobby-socket.ts`):
  4000 for a refused, kicked or replaced connection, 4002 `room_expired` for a room the reaper closed,
  which ends the page instead of reconnecting.
* Each room socket has its own rate limit, so one client's chat cannot overflow a slow peer's queue.
  Chat echoes to its sender: the page shows only the echo.
* Every step that changes the listed rooms or who sits in them calls `roomsChangedLocked`, which wakes
  the lobby feed. The feed sends each watcher the rooms with its own `my_room` only when that changed;
  the games half polls `GET /games` only while someone watches, a new watcher wakes it at once, and
  `playing_user_ids` never leaves the lobby (each watcher gets its own `playing`).

## Tournaments

* A tournament and its games are rows (`tournaments`, `tournament_games`, times in epoch seconds); who
  is online on its page, the owner's events sockets, the page's chat (a day, at most 1000 lines) and the
  games the poller watches live only in memory, behind the `tournament.Tournaments` mutex. That mutex
  is never held across I/O or a seating call: a table's start runs `seating.StartGame` unlocked, then
  takes the started players offline and publishes `game_started` and the presence in one locked step.
* The external API (`docs/tournament-api.md`) answers anyone but the owner's key as an unknown
  tournament, and validates the whole batch before any table starts; tables then start in order, each
  failing alone. A page holds one connection per user: a new one replaces the old with 4000.
* The game server never tells the lobby a game ended. The poller reads `played_games` for the watched
  games (those unfinished at startup and each one started since); the `tournament_games` update guarded
  by `ended_at IS NULL` is the dedup, so only the pass that finished the row publishes `game_ended`,
  whose result carries no `user_id`. Finishing or deleting a tournament closes its sockets with 4000;
  deleting also stops watching its games, which play on.
* `/games/{id}/exit` and `/continue` decide by the stored rows: a tournament's game goes to its page,
  continue even in maintenance mode; otherwise exit goes to the lobby and continue to
  `Seating.FollowRoom`'s room, or to the lobby in maintenance mode or when there is none.
* Creation from the lobby stays closed (`tournamentCreationClosed`); `tournament.Create` is the
  storage step the admin CLI calls.

## Monitoring and the admin CLI

* `metrics.db` belongs to the collector: the lobby opens it read-only (`mode=ro`, a 2 s busy timeout)
  once per page read, never through `db`. A missing file, table or column is `never_collected`, any
  other failure `unavailable`, and one chart's failure leaves the others intact. A missing value, an
  empty bucket or an unknown age is `null`, never 0. The JSON of `/api/lobby/monitoring` and of
  `lobby-admin monitoring-report` (what `spot-metrics` prints, without the plots) is one document,
  read by the monitoring page and the `read-metrics` skill.
* `lobby-admin` writes its results to stdout and its notes and errors to stderr; the `bin/` scripts
  parse stdout only, so a key never reaches a failure message.

## Rules

* Every route goes through a typed helper of its policy on `account.Router`: `Public`,
  `PublicMaybeSignedIn` (a public route that reads the signed-in user when there is one),
  `ProtectedHTML`, `ProtectedJSON`, `APIKeyJSON`, `AdminHTML`, `AdminJSON`, and `Socket` for WebSockets,
  authenticated in the socket prologue. The raw mux is not exposed, so no route exists without a policy.
* The game-server client (`gameserver.Client`) sends the internal bearer on every call. The playing
  lookup fails open (a failure counts as not playing, so an outage never locks users out); the seat,
  game-list and export lookups never do, so a caller tells "none" from "could not ask".
* A struct lives next to the SQL that reads and writes it. No interface unless a test needs a fake: the
  game server in tests is an `httptest.Server`, and a blocking lookup a test controls is an injected
  function field.
* Concurrency: one `sync.Mutex` guards all seating state. Admission is marked per attempt (one room or
  standby join across its awaited lookup), and a game start that claims users invalidates all their
  open attempts before it frees seats or claims. No lock is held across I/O (database, game server,
  the log): decide under the lock, act after it; a locked seating step queues its log lines
  (`logAfterUnlock`) and `unlock` writes them. A socket send or close only enqueues, so a seating step sends
  under the lock, which keeps every member's messages in the order the steps ran; the socket's own
  mutex is a leaf taken under it. No nested locks: the rooms feed has no mutex of its
  own, seating wakes it through a coalesced non-blocking signal (a `chan struct{}` of capacity 1), and
  the feed snapshots the rooms and each watcher's room under the one seating lock. The tournament hub
  has its own mutex and never calls seating while holding it; it sends under it too, the socket's
  mutex being a leaf under both.
* WebSockets use `github.com/coder/websocket`: read limit 8192, no compression, a ping every 20 s with a
  20 s timeout, `InsecureSkipVerify` on accept because the lobby checks `Origin` itself. Every socket
  runs a read loop and a writer goroutine with a bounded queue of 256 and a 10 s send deadline; the close
  frame is the last item, and an overflow or a stalled send terminates without one (`CloseNow`). A
  socket is registered in the credential registry before it is accepted, then its credential is read
  again (`account.Accounts.HoldSocket`), so a revocation that committed between the handshake's
  authentication and the registration still refuses it; a handshake refusal is an HTTP 403 without the
  upgrade: no credential, or a cookie whose `Origin` is not
  `LOBBY_WS_ALLOWED_ORIGIN` (a key skips the check, a browser never sends one on its own). A revoked
  credential drops its sockets' queued frames and closes them with 4001 `credential_revoked`; one
  revoked during its accept is never served. Shutdown closes every socket with 1012. Inbound frames
  are JSON text of at most 4096 bytes; `socket.Conn.Receive` refuses binary and longer ones.
* Templates are `html/template` over an `embed.FS`. The Vite manifest is read once at startup in
  production; `LOBBY_VITE_DEV_URL` switches to dev URLs. A rendered page must look the same as the
  Python lobby's. A page's catalog keys are Go constants checked when the catalogs load, so a missing
  key stops the lobby from starting; templates reach them only through `pageData` methods.
* `web.Site.Handler` wraps the router, outermost first: trusted hosts, security headers, panic
  recovery, the 4096-byte body cap, CORS. Every answer past the host check therefore carries the
  security headers, a panic's 500 and an error page included; only the 400 for an untrusted host
  goes out without them. An unrouted request goes through `web.Site.Error` (the error page for
  `Accept: text/html`, plain text otherwise) as a 405 for a wrong method and a 404 otherwise, a mux
  redirect included. A handler reads its body only through `web.ReadBody`, which answers 413 JSON
  past the cap and 400 JSON for an unreadable body, and stays silent once the client is gone.
  `web.JSON` encodes before it writes: a value it cannot encode panics into the recovery's logged
  500. A file mount never lists a directory, and the content types Go lacks for the files the
  mounts serve are registered at startup.
* `/play/storybook` is registered in every mode and answers 404 outside dev, so the protected
  `/play/{game_id}` never takes it as a game id.
* Background loops (room reaper, tournament poller, playing-games feed) are goroutines `app.Run` starts
  with the server's context and `app.Shutdown` stops before the database closes. One-shot timers use
  `time.AfterFunc`; a clock is injected only where a test needs one.
* No new code comments (a commit hook rejects them): hazards go in names, history in commit bodies.

## Tests

* Names follow `Test<Subject>_When<Condition>_Should<Expected>`; assertions use go-cmp, no testify.
  Tests run at the `httptest` layer on a real SQLite file in `t.TempDir()`.
* One test per contract or invariant. No test restates the implementation, and no Python test is ported
  line by line.
