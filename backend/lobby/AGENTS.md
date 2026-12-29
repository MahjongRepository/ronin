# Lobby (Go)

The lobby server: accounts and auth, rooms and the bot standby, tournaments, the lobby pages and the
API they draw from. `cmd/lobby` is its composition root, `cmd/lobby-admin` its admin CLI and
`cmd/tournament-client` a client of its tournament API; the code lives under `internal/`.
`backend/AGENTS.md` has the module's layout, boundaries, tests and tooling.

## Contracts

* A contract change (a route, status code, JSON key, cookie, header, close code, timer or table)
  updates every client in the same change: `frontend/lobby`, `frontend/game_v2`, `frontend/shared` and
  their tests, `docs/architecture.md`, `docs/tournament-api.md`, the paths and rate limits in
  `deploy/config/traefik-dynamic.yml`, the `bin/` shell parsers and the Go tools. A bot-facing change
  also adapts `~/work/mahjong-bot` on a branch of the same name, checked with its `make check`.

## Schema

* The database file is shared with the game server. The lobby embeds its migrations
  (`db/migrations/*.sql`) and keeps the Python lobby's ledger, `schema_migrations(name, applied_at)`
  keyed by file stem, applying every pending file in name order in one `BEGIN IMMEDIATE` transaction.
  A failed migration stops the lobby from starting, and a migration file holds no transaction control.
* The schema only moves forward. An applied migration file is never edited; a change appends the next
  numbered file, which converts the existing data, and extends
  `TestMigrate_WhenOpeningFreshOrPythonData_ShouldMigrateForwardAndKeepTheData` over the Python-written
  fixture in `db/testdata/` (`python_lobby.sql`, its raw credentials in `python_lobby_secrets.json`).
* The game server's tables (`played_games`, `player_stats`, `player_recent_places`, `player_achievements`, `played_game_players` and its triggers) and
  the replay files stay as they are unless a change migrates them on purpose. The game server creates
  the first four on its own and may start first, so `0000_initial`, `0003_player_stats`,
  `0010_player_achievements` and `0016_player_stats_by_opponents` keep `IF NOT EXISTS`. `played_game_players`, the history's index of who played
  each game, is kept by triggers on `played_games`, and `player_stats`, `player_recent_places` and `player_achievements` are written only by the game
  server: lobby code writes none of them. A reader of `player_stats` merges a player's rows of a type, one per kind of opponents,
  (`backend/game/AGENTS.md`, Persistence and credentials).
* `tournament_player_stats` holds a player's stats within one tournament. The game server writes it too, but the lobby
  creates it and deletes a tournament's rows with the tournament.
* `achievement_marks` is the lobby's own half of the achievements: each player's visit days (UTC), the unlocked ids
  their page has shown and the lessons they finished (`learn_completed`: NULL until they open Learn, then a list, empty
  at first). The lessons are here and not in `player_achievements` because `stats-rebuild` erases that table.
  Unlocks are never stored: they are derived on read from it and `player_achievements`. Only the UTC day of each is, in two
  places: the game server's `days` beside its counters, and `unlock_days` here for visits and lessons. No replay can rebuild
  the second, so it carries its ids, and an unlock found without a day takes the day of the next visit or lesson. An
  achievement made of parts has no day of its own: it shows its last part's.
  Any signed-in user may read a player's achievements, but a catalogue group marked `Private` (the visits) reaches only
  its owner, in the list, the totals and the medals alike, and another player's unlocked secret stays masked.
* The `registered_accounts(id, is_bot, bot_level)` and `tournament_of_game(game_id, tournament_id)` views are the game server's
  only reads of lobby data: the accounts whose stats it counts, and the tournament a game's stats also count in.
  Their columns and meaning change only with the game server's, and
  `internal/testdata/lobby_accounts.sql` must match the migrated schema, which the migration test holds.
  SQLite refuses to rename a table into `players` while the view exists, so a migration that rebuilds
  `players` drops the view first and creates it again after.

## Patterns

Follow the game server's (`backend/game/AGENTS.md`):

* Stdlib `http.ServeMux` with method patterns. Configuration is read once, in `cmd/lobby/config.go`,
  from an injected `getenv`; each error names its variable, and the rest of the lobby only reads
  `app.Config`. A deployment-specific value has no default: `deploy/docker-compose.yml` supplies it in
  production, `bin/local-settings.sh` locally. The one game server is two settings never derived from
  each other: the internal URL the lobby calls and the public WebSocket origin it hands clients.
* `log/slog`, text or JSON by `LOG_FORMAT`, level by `LOG_LEVEL` in any letter case; `app.log` under
  `LOBBY_LOG_DIR`, reopened after rotation (`backend/internal/logfile`, shared with the game server).
* `signal.NotifyContext` and a graceful stop that fits compose's 15 s grace: the HTTP server drains,
  then `app.Shutdown` closes the sockets (1012), stops the background loops and closes the database last,
  waiting for the sockets and loops only until the shutdown deadline.
* SQLite through `modernc.org/sqlite` and `database/sql`: WAL, a 5 s busy timeout, foreign keys, one
  connection, every write in an immediate transaction (`db.Write`), owner-only file modes.
* No per-request access log: the lobby logs failed requests and its own events.

## Packages

All under `internal/`. Merge two when a split forces a cycle or leaves a one-file package; add a
package only when one is needed.

* `db`: opening the file, the embedded migrations and ledger, the write-transaction helper, the
  `ronin_settings` read.
* `web`: JSON and error responses, middleware, templates, locale and server catalog, Vite assets,
  static mounts, game-client hosting, legal pages, the CSRF cookie and check (every rendered page
  carries the token, so the page renderer owns it), the token bucket behind the guest-login and
  per-socket rate limits.
* `account`: players, passwords, tokens, sessions, guests, cookie-then-key authentication, the route
  policy `Router`, the auth, session and settings handlers, the SPA shell, the credential-socket
  registry, the email addresses with their confirmation and password reset links, the visits, the
  achievements and the Learn progress. Building the session answer for a registered player signed in by
  cookie records the day's visit; an API key never does.
* `mail`: sends an email, as HTML with a plain-text copy made from it, through the configured SMTP server; a development build without one logs the email
  instead, which is how to open a link locally.
* `gameserver`: the game server's REST client and `Mode` (`mode.go`), the game mode a creation names: its seat
  count and whether a bot account may join its rooms as a member. Code asks the mode for the property, never which mode it is.
* `games`: history, stats, replays, the game-server proxies, play pages and the seat redirect,
  game-session recovery.
* `socket`: the socket prologue, the queued writer, keepalive, and the inbound checks the room and
  tournament sockets share (frame problems, the per-connection rate limit's settings, chat text).
* `seating`: occupancy, the bot pool, rooms, game start and ticket minting, standby, the lobby feed,
  the follow room.
* `tournament`: tournament SQL, the lobby JSON, the external API, the hub, its sockets, the game-end
  poller, the `/games/{id}/continue` handler. Tournament calls seating, never the reverse.
* `pairing`: draws a tournament round's tables (random, Swiss) from ids and earlier tables alone; it knows no
  database, socket or name.
* `monitoring`: the `metrics.db` reader, its page data and report.
* `app`: wires the config, database, game-server client, routes and background loops (`New`,
  `Handler`, `Run`, `Shutdown`).
* `lobbytest`: the test harness (the app on a temporary database, an `httptest` game server, login and
  socket helpers), used from external `_test` packages.

## Layers

The lobby imports of the module only its own packages and the shared leaves under `backend/internal`
(replay files, the persisted player stats, achievement progress and its catalogue, the character catalogue, the database file's permissions,
the log file, the run profiles), never a game server package; nothing outside `backend/lobby` imports it
(`backend/AGENTS.md`, Layout and boundaries). What it needs of the game server's code is extracted into
such a leaf.

## Auth model

* Humans log in with a username and a bcrypt password and get a session cookie; bots (`ai-` names, a
  prefix no human can register) have no password and authenticate with an API key. Every session is a
  human's, a guest's included; a bot never has one. A registered human may hold one API token, stored
  as a bot's key is; rotating it revokes the old one. A guest is a
  session without a `players` row: a fresh user id and a `Nanashi-NNNN` name unique among live guest
  sessions, picked and inserted in one write transaction because the game server rejects a table
  with duplicate names. Accepted limit: a guest who logs out, logs in to an account or expires while
  still seated frees the name, and a new guest drawing it at that table breaks the game start.
* Bots register through `lobby-admin register-bot` under an `ai-` name and get an API key, printed
  once and never stored; run again for an existing bot, it rotates the key. `lobby-admin grant-admin`
  (`-revoke` takes it back) sets the admin flag, the only admin concept.
* A registered human gets one API token on the settings page, shown once; generating again rotates it.
  The token grants everything the account can do except reading or changing its email. A guest has no account, so no token and no
  character.
* An email address is optional, kept in `player_emails` apart from `players`, and only for password recovery; the
  privacy page promises no other use. It is confirmed by a link that works for a day without a
  session, because a mail app often opens it in another browser, and only the latest link sent works.
  Registration saves the address and mails its link from the background loops, so a slow or failing mail server never
  holds up or fails it. The settings send first and save after, so a failed send keeps the saved address.
* Changing or removing a confirmed address takes the password, tried a few times a minute at most, and tells the old
  address: a session alone could otherwise take the account over through recovery. A first or unconfirmed address takes none.
* A write that follows slow work (an email sent, a password checked) reads the request's credential, or the password
  hash, again in its transaction, so nothing a password reset ended still takes effect.
* Password recovery mails one email with a one-time link for every account that confirmed the address. The request answers the same for
  any address and looks it up only in the background loops, several of which send at once, so neither the answer nor
  its time tells who has an account.
  The link works for an hour and only while the account keeps that confirmed address. A new password uses up the
  account's links, ends all its sessions, cancels its API token and signs the player in.
* An address may belong to several accounts, and no answer says that another account has it.
* Emails are rate-limited per client IP and per mailbox (a `+tag` counts as the same one), in process memory, because
  anyone may type anyone's address. Recovery has its own limit per exact address, the one it looks up, so neither
  confirmation emails nor recoveries of another spelling that a stranger asks for can block it.
* A change of the email names the account the page shows, and is refused as `account_changed` when another one is signed in
  by then.
* The email routes refuse an API key, the one exception to a token's reach: the address will recover the password.
* Two user settings are stored server-side: the character, on the player row, and the email, in `player_emails`. Every
  other setting lives in the browser.
* Session tokens and API keys are stored only as the SHA-256 hex of the raw token. Stored digests
  cannot be rehashed into another verifier, so this stays as long as existing credentials must work.
* Authentication reads the session cookie first, then `X-API-Key`; a valid cookie wins. A session is
  read on every authenticated request and slides to the idle timeout from now, capped at its absolute
  age, written only once it fell a day behind; an expired row is never extended. Creating a session
  purges expired rows and deletes the session it replaces in the same transaction.
* The admin flag and the character live on the player row and are read on every request, so a grant
  or a change applies at once.
* Logout, a replaced session, a rotated key and a password reset close the sockets that credential admitted
  (`account.Sockets`). A session that merely expires keeps its open sockets.
* Guest login is rate-limited per client IP in process memory, because each guest holds one of the
  9000 names for up to 7 idle days and an exhausted pool fails every guest login. The client IP is the
  leftmost `X-Forwarded-For` entry (Traefik sets it), else the connection's address.

## Security

* Every lobby JSON POST reads its body (`web.ReadBody`), then checks the `X-CSRF-Token` header
  against the `csrf_token` cookie, then acts; a failed check answers 403 `csrf_invalid` with the
  token a single retry sends (`web.Site.RejectCSRF`). The logout form checks its `csrf_token` field
  and answers the `session_expired` page. `APIKeyJSON` routes need no CSRF check: a cookie never
  authenticates them. No answer sets a new CSRF cookie on a cross-site POST.
* Session and CSRF cookies are HttpOnly, SameSite=Lax, Path `/`, and Secure unless
  `AUTH_COOKIE_SECURE` turns it off for local HTTP.
* Every answer a `/api/lobby/*` handler produces goes through `web.NoStoreJSON`, and every SPA shell
  is `Cache-Control: no-store`: they name the user or carry a credential. Only refusals that carry
  neither, the router's 401 and `web.ReadBody`'s 413 and 400, leave it out.
* A login `next` is followed only when it is a same-site path: it starts with `/` but not `//`, holds
  no backslash and only printable characters; anything else goes to `/`.
* Admin policies answer anyone without the flag, a guest included, with a 404, so the pages stay
  hidden. No page links an admin route: an admin opens `/admin/monitoring` by address.
* `ProtectedJSON` and `AdminJSON` serve JSON a page script fetches: an anonymous caller gets a JSON 401,
  never a login redirect.
* Unknown `Host` headers are refused; a new deployment host goes in `LOBBY_ALLOWED_HOSTS`.
* Never raise the body cap for one route: it also keeps bot JSON far below the parser's depth. A
  handler reads its body before any side effect, so a refused body changes nothing.
* Credentials never travel in a URL's path or query: Traefik logs both. An emailed link carries its token in the fragment,
  which browsers never send. An answer carrying
  a credential (a game ticket) is `Cache-Control: no-store`. The internal API secret goes only to the
  game server, as a bearer header; no page or browser answer holds it.
* A new route fits one of the two CSP tiers (lobby and game paths, `web/middleware.go`) or gets an
  explicit policy.
* Replay files are read only through `backend/internal/replayfile`, which keeps the id checks, the path
  confinement and the size limit.
* The `lang` cookie is the one cookie that is not HttpOnly: it carries no credential and the game
  client reads it at page load; every reader validates it against the supported locales.
* Passwords, API keys, session tokens and game tickets are never logged.

## Pages and language

* Every lobby page route answers the SPA shell (`shell.html`) under its own policy, and the lobby app
  (`frontend/lobby/`) draws the page from `/api/lobby/*`. The shell carries the session (the session
  API's answer, never a credential) in a meta tag, so the app draws its first frame without asking.
  Only the terms, privacy, rules (`/man`) and error pages render server content, through `base.html`, which holds the
  chrome's mounts and no navigation of its own. The chrome's POST `/logout` is the one HTML form; a new
  one checks CSRF the same way.
* The game client's pages stay on the lobby's origin, which the `sessionStorage` handoff needs
  (`docs/architecture.md`, Game client contract).
* `docs/i18n.md` is the language contract. The server sends codes (auth errors, error codes, room
  errors), never English prose, and never writes the `lang` cookie.

## Seating

* A user is in at most one place: a room seat, the bot standby pool (idle, or claimed for a start), or
  a game they play. Each room or standby join is an admission attempt: the game server's playing
  lookup runs outside the seating lock and fails open, and its answer is applied under the lock only
  if no game start claimed the user meanwhile. `seating.StartGame` invalidates every open attempt of
  its players whatever its outcome, before it returns, so before the caller frees seats or claims.
* A join refused as `already_in_game` is handed the user's live game: `game_starting` with the ticket
  `GET /players/{id}/game-session` answers, never a new one, and a 1000 close. A join to the place the
  user already holds takes it over; the old connection gets `replaced_by_new_connection` and a 4000
  close. A page coming back by itself takes nothing from a newer page (`docs/architecture.md`, Occupancy): whatever gives a
  user a table or a game calls `socket.Server.TakePlace`. A claimed bot is refused as `match_starting` until its start settles (`ReleaseBots`).
* A game starts only through `seating.StartGame` (rooms, tournaments) or its core `createGame` (bot games,
  whose human gets the handoff in the HTTP answer). Every attempt
  gets a fresh game id and a fresh random 256-bit ticket per player, which the game server binds to
  that game and user; the lobby keeps no ticket. Only a 201 delivers `game_starting` and a 1000 close.
  A creation that got no answer is withdrawn (`DELETE /games/{id}`) before the players are told
  `game_server_unavailable`, since the game may exist anyway; any answer, a refused secret included, is
  definite and withdraws nothing.

## Bot standby

`/ws/bots/standby` is the contract with the external bot, so a change to it is a change to that bot.

* The socket is for bot accounts only. A human's API token passes the same key check, so the handler
  refuses any other account itself: `error {message: bot_account_required}` and a 4000 close.
* A bot declares its level in the handshake (`?level=easy|medium|hard`), and the lobby trusts it; an unknown
  or missing level gets `error {message: bot_level_invalid}` and a 4000 close.
  An admitted level is saved on the bot's account (`players.bot_level`), only so the game server can tell what kind of
  opponent the bot is in the stats; seating reads the pool, never the column.
* A bot plays one mode per connection: `&mode=sanma` enters the sanma pool, no `mode` the four-player one, and any
  other value gets `error {message: bot_mode_invalid}` and a 4000 close. `standby_joined` names the mode back, so a
  sanma bot leaves a lobby that ignored it. A room counts and claims idle bots of its own mode only.
* An admitted bot is answered `standby_joined` and waits idle in the pool at its level, in memory only.
  It sends nothing and its frames, a `ping` aside (Rules), are read and discarded; the socket's pings keep it alive.
* After `standby_joined` the socket is sent only `game_starting` and its close, or
  `replaced_by_new_connection` and a 4000 close when a newer connection of the account takes its entry
  over. Room errors never reach it, because the bot ends its wait on any `error`.
* A bot claimed for a start that fails gets only the 1000 close, which the bot treats as a retryable
  lobby close.
* A join refused as `already_in_game` whose live game the lobby finds is handed that game:
  `game_starting` and a 1000 close, never `standby_joined`. Any other refused join gets an `error`
  frame and a 4000 close.
* A claimed bot stays in flight until its start settles, refused everywhere as `match_starting`, so a
  second socket of the account cannot re-enter idle during the game server call.

## Server-run bots

* The game server names the levels it runs in `GET /games`; the lobby keeps them (`seating/server_bots.go`) and sends them as `server_bots`
  in every room state, `bots_available` and games feed message, for both modes, beside the counts, which stay the
  standby pool's alone. Only a successful answer changes them, so an unreachable game server withdraws no level, and a change reaches the
  rooms even with nobody on the feed.
* `claimPicksLocked` splits every start's picks: a level the game server runs goes into `bots` of `POST /games` and never
  claims a standby bot of that level, however many are idle; the rest claim standby bots. A level the game server refuses (422) fails the
  start as `bots_unavailable` and wakes the poll.
* `Seating.RunsServerBots`, a tournament round's check, always asks the game server, since the levels are polled only while somebody
  watches, and tells "none" from "could not ask".
* A bot game asked before any answer has come, or after a 422 and before the next one (a client that never opened the feed), asks `GET /games` once first, outside the
  seating lock.

## Rooms

* A room is a pre-game table of its mode's fixed seats, four or sanma's three; an open seat is sent as a bot named
  `open-seat-{n}`. The mode is set at creation, because it sets the seat count before anyone joins, and never
  changes; every answer and message omits it for four players.
  Seat positions never shift, and the owner is the earliest arrival still seated, never a seat index.
  Players see a room by its name; the room id stays the identifier in URLs, sockets and logs, and pages
  never show it.
* Only the owner's `start_game` starts a room's game. The owner always shows as ready, and a start checks readiness before the bot picks: a start
  with a member not ready is refused as `not_all_ready` to the owner alone, and the ready flags stay.
* The room holds the bot picked for each open seat, and every room state message carries it, so guests see
  whom they will play. Only the owner changes a pick (`pick_bot`, `remove_bot`), which keeps the ready flags; a pick for a
  seat someone has just taken is dropped silently. A newcomer takes a seat nobody picked a bot for, and only
  when there is none replaces a bot. A change of owner keeps the picks. A follow room opens with the game's picks, in its last
  seats, and never starts by itself. A start with an open seat left unpicked fails as `seats_changed`;
  a level that neither the game server runs nor the standby pool can meet fails as `bots_unavailable`.
  `start_test_play`, the owner's too, takes the same steps with no bots claimed: the picks, or their absence, never refuse it and stay for the follow
  room, but a second member does (`seats_changed`).
  A claimed standby bot goes into the game under its level's name (`levelNames`), never its account's, and skips a name a player at
  the table has.
  A pick for a seat the mode does not have is refused to the owner alone as an invalid message.
  A bot account joining a sanma room as a member is refused as `room_full`, whatever seats are open, because the room
  socket does not say which mode a bot plays; it enters through standby.
  A failure after the room turned transitioning reopens it, resets every ready flag, resyncs the room
  and tells every member. A transitioning room refuses joins, takeovers, kicks and ready toggles, and
  a leave there only marks the seat departed for the game being created, while a lost connection holds it as ever.
* The table settings (length, timer, live delay, hints, the rules) belong to the room, set at its creation and sent in every room
  state message. `seating/table_settings.go` holds the closed choices and the standard set, and turns them into
  the seconds `POST /games` takes, or its `turbo` flag, whose timing the game server owns; a bot game asked by level alone sends none. The rules' choices are `gameserver.Rules`
  (`gameserver/rules.go`), sent as `rules` only for a mode that `TakesRules`. It is also the one model of a
  tournament's table settings (Tournaments), so a new setting is added there and reaches both. Only the owner changes them
  (`change_settings`), and the message names only the changed fields, so quick clicks never undo each other.
  A real change clears every ready flag, so nobody plays under settings they did not accept; a change to the
  values already set is silent. A transitioning room refuses it, so the game plays on what the start read.
* A room's start is remembered by game id for a day, in memory, with the room's humans and settings. `roomSettings`
  is the one model for what a follow room carries, the mode, the bot picks and the table settings; a new game setting
  joins it. `Seating.FollowRoom` (the continue route's operation) finds or opens that game's one follow room in one locked step, so two Confirms never open two rooms, and a late Confirm the room
  can no longer admit goes to the lobby instead of opening a second one. The room is held off the lobby's
  list until every remembered human is seated at once or its `time.AfterFunc` hold runs out. The hold
  compares the whole remembered set with the members seated now, never subtracting arrivals, so a
  player who joined and left does not count as arrived.
* A kick bans the user id for the room's lifetime, checked after the occupancy rule, so a kicked user
  with a game to hand back or a place held elsewhere hears that reason first. A guest who logs in again
  as a new guest gets past the ban (accepted).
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
  the games half polls `GET /games` only while someone watches or sits in a room, a new watcher or a room's first
  player wakes it at once, and
  `playing_user_ids` never leaves the lobby (each watcher gets its own `playing`).

## Bot games

* A bot game names its mode as a room does, claims only standby bots of that mode, and its picks fill every seat but the user's.
* `POST /api/lobby/bot-games` (`seating/bot_game.go`) places the user as a room join would, then claims the
  asked bots (all or none) and the user in one locked step, so a join or a second request meanwhile is refused as
  `match_starting`. A refusal for want of bots keeps the user's held seat; a claim releases it.
* The start has its own deadline, short enough that a withdrawal still fits the shutdown drain, and ignores the
  request's cancellation: a user who closes the page mid-start finds the game under the
  lobby's Return, as after a room's start.

## Tournaments

* A tournament and its games are rows (`tournaments`, `tournament_games`, times in epoch seconds); who
  is online on its page, the owner's events sockets, the page's chat (a day, at most 1000 lines) and the
  games the poller watches live only in memory, behind the `tournament.Tournaments` mutex. That mutex
  is never held across I/O or a seating call: a table's start runs `seating.StartGame` unlocked, then
  takes the started players offline and publishes `game_started` and the presence in one locked step.
* The page's current games are the watched ones, read in the step that registers its socket, so no end is
  missed. Its past games are the games history filtered by `tournament_id` (`games`), the one history answer
  that also lists games that were abandoned or failed. It takes a game as ended from `tournament_games`, not
  `played_games`, so a game leaves the page's current games and enters its past ones at the same
  `game_ended`.
* The results table is added up from `tournament_games` on every request, never stored: a player is their `user_id`
  under the name of their latest game, a server-run bot is its name, flagged `is_bot`, so `ai-easy-1` of every table shares one row, and a game without scores (abandoned, failed) counts for nobody.
* The page's own stats (`.../stats`) are the viewer's `tournament_player_stats` row; a guest has none and is refused
  as `guest_account`.
* A tournament's settings are its name, its chat switch and its table settings, one model for the page's JSON,
  its socket and the store (`tournamentSettings`). The owner changes any subset in one request (`.../settings`), and
  everyone on the page gets `settings_changed` with the whole set, the events sockets nothing. Everyone
  reads the chat and its owner always writes in it; with the switch off, as in a new tournament, a player's line is
  refused as `chat_owner_only`. Tournaments older than the switch have it on. The chat's history also holds notices
  (a game's start, failed start and end, a change of settings), sent to the page as they happen; the client words them.
* A tournament's games all play on its table settings, the room's own (`seating.TableSettings`), stored as one JSON
  column: a setting the row lacks, or a row without any, takes the standard value, so a new setting needs no
  migration, while removing a choice does. A batch of starts plays on the settings read with its request, and each
  `tournament_games` row keeps the set its game started with, so a live game stays marked live after the owner
  changes the delay.
* The external API takes exact tables, or a `random` or `swiss` draw, which is the page's `playRound` with its rules.
* The external API (`docs/tournament-api.md`) answers anyone but the owner's key as an unknown
  tournament, and validates the whole batch before any table starts; tables then start in order, each
  failing alone. A page holds one connection per user: a new one replaces the old with 4000, unless
  it comes back by itself and another page of the user joined the tournament since (`newestPages`), when it is the one refused.
* The owner also starts games from the page (`.../games`, `round.go`): the request names who plays and a seating
  (`random`, `swiss`, or `manual`, the players listed table by table, East to North). Unlike the external API's exact tables it starts
  nothing unless every named player is online and free; then each table starts through the same `startTable` and fails
  alone, which a `game_not_started` notice tells its players. It ignores the request's cancellation, since an owner who
  plays leaves the page at their own table's start, but keeps its own deadline within the shutdown drain.
* A round's `bots` (easy or medium) seats server-run bots only, never standby ones, which are accounts. A draw leaves at most three
  seats over, dealt one at a time from the last table up (`pairing`), so a small round's table may get two or three, and a manual seating marks a bot's seat with an empty name; every
  table keeps a player, because the game server needs one. A named player who is offline still refuses the round: only the owner's
  request puts a bot in a seat, never a lost connection. The game server names the bots, and `tournament_games` lists them at their
  winds. They have no `user_id`, so the Swiss draw's history skips them.
* The Swiss draw (`pairing.Swiss`) orders the players by total result, ties by lot, seats neighbours who have met least
  over the tournament's completed games, and gives each the winds they had least. A pair costs the square of its past
  meetings, so a third meeting is worse than two second ones. Its search stops at a fixed amount of
  work and keeps the best seating found, so a big or late round may repeat a meeting an endless search would avoid.
* The game server never tells the lobby a game ended. The poller reads `played_games` for the watched
  games (those unfinished at startup and each one started since); the `tournament_games` update guarded
  by `ended_at IS NULL` is the dedup, so only the pass that finished the row publishes `game_ended`,
  whose result carries no `user_id`. Finishing or deleting a tournament closes its sockets with 4000;
  deleting also stops watching its games, which play on.
* `/games/{id}/continue` decides by the game id, the user and the stored rows: a tournament's game goes
  to its page, even in maintenance mode; any other game to `Seating.FollowRoom`'s room, or to the lobby in
  maintenance mode or when there is none. Nothing about the return rides in the handoff, which is cleared at the game end, so a reload
  on the end screen still finds it.
* A tournament's page, the shareable link, opens for anyone signed in, guests included. Being online
  on it holds no occupancy place. `tournament_games` lists the players East to North.
* Every registered account creates tournaments from the lobby; a guest never does, since its session is all it has;
  `tournament.Create` is the storage step the admin CLI calls.

## Maintenance mode

* The flag is the `ronin_settings` row's, switched only from the shell (`lobby-admin maintenance`,
  `make maintenance-on|off|status`, on the server `make -C /opt/ronin maintenance-on`). While it is on,
  every way to a new game refuses with `maintenance_mode`: room creation, a room's start, a bot game, the
  tournament's starts (the API's and the page's) and Confirm's follow room (the continue route sends the player to the lobby
  instead). Running games and open rooms are left alone.
* It is read from the database on each of those requests, never cached, because the CLI writes it
  from another process. The lobby page reads it from `/api/lobby/rooms` (or a refused creation) and
  shows the notice.

## Monitoring and the admin CLI

* `metrics.db` belongs to the collector: the lobby opens it read-only (`mode=ro`, a 2 s busy timeout)
  once per page read, never through `db`. A missing file, table or column is `never_collected`, any
  other failure `unavailable`, and one chart's failure leaves the others intact. Reductions run in
  SQL, so a long range never loads raw samples. A missing value, an
  empty bucket or an unknown age is `null`, never 0. The JSON of `/api/lobby/monitoring` and of
  `lobby-admin monitoring-report` (what `spot-metrics` prints, without the plots) is one document,
  read by the monitoring page and the `read-metrics` skill.
* `lobby-admin` writes its results to stdout and its notes and errors to stderr; the `bin/` scripts
  parse stdout only, so a key never reaches a failure message. Every run is logged with its arguments and, when it
  fails, its stderr, but never its stdout (`backend/internal/commandlog`), so no argument or error may hold a secret.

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
* A page's own `ping` (`frontend/lobby/src/heartbeat.ts`) is answered `pong` in the socket's read loop, on every lobby
  socket, and never reaches `Receive`, so it is matched byte for byte and spends a rate limit of its own, not the page's requests'.
* Templates are `html/template` over an `embed.FS`. The Vite manifest is read once at startup in
  production; `LOBBY_VITE_DEV_URL` switches to dev URLs. A page's catalog keys are Go constants checked when the catalogs load, so a missing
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
* Background loops (room reaper, tournament poller, playing-games feed, queued emails) are goroutines `app.Run` starts
  with the server's context and `app.Shutdown` stops before the database closes. One-shot timers use
  `time.AfterFunc`; a clock is injected only where a test needs one.
* No new code comments (a commit hook rejects them): hazards go in names, history in commit bodies.

## Tests

* Names follow `Test<Subject>_When<Condition>_Should<Expected>`; assertions use go-cmp, no testify.
  Tests run at the `httptest` layer on a real SQLite file in `t.TempDir()`.
* One test per contract or invariant. No test restates the implementation.
* `make profile BENCH=lobby` runs the benchmarks in `internal/app`: `BenchmarkHandler_Pages` times each page's
  request through the whole handler over a seeded database, without a network, and
  `BenchmarkSocket_RoomToGameStart` takes four browsers from room creation to `game_starting` over real
  sockets while others watch the lobby feed, against a stub game server. `cmd/lobby -profiledir` profiles a
  running lobby.
