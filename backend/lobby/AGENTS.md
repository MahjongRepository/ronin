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
  (`db/migrations/*.sql`) and records each applied file by its stem in `schema_migrations`, so a file is
  never renamed. All pending files run in one transaction, so a migration file holds no transaction
  control, and a failed one stops the lobby from starting.
* The schema only moves forward. An applied migration file is never edited; a change appends the next
  numbered file, which converts the existing data, and extends
  `TestMigrate_WhenOpeningFreshOrPythonData_ShouldMigrateForwardAndKeepTheData` over the Python-written
  fixture in `db/testdata/` (`python_lobby.sql`, its raw credentials in `python_lobby_secrets.json`).
* The game server's tables (`backend/AGENTS.md`, Shared database) and the replay files stay as they are
  unless a change migrates them on purpose. The game server may start first and create its tables itself, so
  `0000_initial`, `0003_player_stats`, `0010_player_achievements`, `0016_player_stats_by_opponents` and
  `0018_player_ranks` keep `IF NOT EXISTS`. `played_game_players`, the history's index of who played each game, is kept by triggers on
  `played_games`, so lobby code never writes it. A reader of `player_stats` merges a player's rows of a type,
  one per kind of opponents (`backend/game/AGENTS.md`, Persistence and credentials).
* `player_stats` also holds the ids of the bot levels (`playerstats.LevelID`: `ai-easy`, `ai-medium`, `ai-hard`),
  which have no `players` row, so a reader never inner joins the two. Bots have no achievements: their page answers 404
  and their card's medals are zero.
* `achievement_marks` is the lobby's own half of the achievements: each player's visit days (UTC), the unlocked ids
  their page has shown and the lessons they finished. The lessons are here and not in `player_achievements` because
  `stats-rebuild` erases that table. Unlocks are never stored: they are derived on read from both tables. Only the UTC
  day of each is, the game server's in `player_achievements` and those of visits and lessons in `unlock_days` here.
  No replay can rebuild `unlock_days`, so it carries its ids, and an unlock found without a day takes the day of the
  next visit or lesson.
  Any signed-in user may read a player's achievements, but a catalogue group marked `Private` (the visits) reaches only
  its owner, in the list, the totals and the medals alike, and another player's unlocked secret stays masked.
* The `registered_accounts(id, is_bot, bot_level)` and `tournament_of_game(game_id, tournament_id)` views are the game server's
  only reads of lobby data: the accounts whose stats it counts, and the tournament a game's stats also count in.
  Their columns and meaning change only with the game server's, and
  `internal/testdata/lobby_accounts.sql` must match the migrated schema, which the migration test holds.
  SQLite refuses to rename a table into `players` while the view exists, so a migration that rebuilds
  `players` drops the view first and creates it again after.

## Patterns

* Stdlib `http.ServeMux` with method patterns. Configuration is read once, in `cmd/lobby/config.go`,
  from an injected `getenv`; each error names its variable, and the rest of the lobby only reads
  `app.Config`. A deployment-specific value has no default: `deploy/docker-compose.yml` supplies it in
  production, `bin/local-settings.sh` locally. The one game server is two settings never derived from
  each other: the internal URL the lobby calls and the public WebSocket origin it hands clients.
* The graceful stop fits compose's 15 s grace: `shutdownTimeout` stays under it, and work that outlives its request
  gets a deadline that fits the drain. `app.Shutdown` closes the database last.
* Database reads and writes follow `backend/AGENTS.md`, Shared database.
* No per-request access log: the lobby logs failed requests and its own events.

## Packages

All under `internal/`. Merge two when a split forces a cycle or leaves a one-file package; add a
package only when one is needed.

* `db`: the embedded migrations and ledger, applied as it opens the shared `database.DB`, and `ronin_settings`.
* `web`: JSON and error responses, middleware, templates, locale and server catalog, Vite assets,
  static mounts, game-client hosting, legal pages, the CSRF cookie and check (every rendered page
  carries the token, so the page renderer owns it), the rate limiters (per socket, per client), the browsers' error
  reports.
* `account`: players, passwords, tokens, sessions, guests, cookie-then-key authentication, the route
  policy `Router`, the auth, session and settings handlers, the SPA shell, the credential-socket
  registry, the email addresses with their confirmation and password reset links, the visits, the
  achievements and the Learn progress. Building the session answer for a registered player signed in by
  cookie records the day's visit; an API key never does.
* `mail`: sends an email, as HTML with a plain-text copy made from it, through the configured SMTP server; a development build without one logs the email
  instead, which is how to open a link locally.
* `gameserver`: the game server's REST client and `Mode` (`mode.go`), the game mode a creation names: its seat
  count and whether a bot account may join its rooms as a member. Code asks the mode for the property, never which mode it is.
* `games`: history, stats, the viewer's ranks, replays, the game-server proxies, play pages and the seat redirect,
  game-session recovery.
* `socket`: the socket prologue, the queued writer, keepalive, and the inbound checks the room and
  tournament sockets share (frame problems, the per-connection rate limit's settings, chat text).
* `seating`: occupancy, the bot pool, rooms, the ranked queues, game start and ticket minting, standby, the lobby
  feed, the follow room.
* `tournament`: tournament SQL, the lobby JSON, the external API, the hub, its sockets, the game-end
  poller, the `/games/{id}/continue` handler. Tournament calls seating, never the reverse.
* `pairing`: draws a tournament round's tables (random, Swiss) from ids and earlier tables alone; it knows no
  database, socket or name.
* `monitoring`: the `metrics.db` reader, its page data and report.
* `app`: wires the config, database, game-server client, routes and background loops (`New`,
  `Handler`, `Run`, `Shutdown`).
* `lobbytest`: the test harness (the app on a temporary database, an `httptest` game server, login and
  socket helpers), used from external `_test` packages.

## Auth model

* Humans log in with a username and a bcrypt password and get a session cookie; bots (`ai-` names, a
  prefix no human can register) have no password and authenticate with an API key. Every session is a
  human's, a guest's included; a bot never has one. A guest is a session without a `players` row, so it has no
  token and no character: a fresh user id and a `Nanashi-NNNN` name unique among live guest
  sessions, picked and inserted in one write transaction because the game server rejects a table
  with duplicate names. Accepted limit: a guest who logs out, logs in to an account or expires while
  still seated frees the name, and a new guest drawing it at that table breaks the game start.
* An account holds at most one API key. It is shown once and never stored raw, and issuing another rotates it: a
  bot's by `lobby-admin register-bot`, a registered human's API token by `POST /api/lobby/api-token` (the settings'
  tab for it is hidden for now) or `lobby-admin create-tournament`. The token grants everything the account can do
  except reading or changing its email and playing ranked. `lobby-admin grant-admin` sets the admin flag, the only
  admin concept.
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
* Two things refuse an API key: the email routes, because the address will recover the password, and the ranked queue,
  which is for people in a browser.
* Two user settings are stored server-side: the character, on the player row, and the email, in `player_emails`. Every
  other setting lives in the browser.
* Session tokens and API keys are stored only as the SHA-256 hex of the raw token. Stored digests
  cannot be rehashed into another verifier, so this stays as long as existing credentials must work.
* Authentication reads the session cookie first, then `X-API-Key`; a valid cookie wins. A session slides to its idle
  timeout but never past its absolute age, and an expired row is never extended. The slide is written only once it
  fell a day behind, so an ordinary request writes nothing.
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
* `POST /api/lobby/browser-errors` is the one JSON POST without the CSRF check, because the game page holds no token: it
  takes only our own `Origin`, writes one log line and changes nothing. Anyone may post, so it is rate-limited per
  client and in all, and the line is untrusted text.
* Session and CSRF cookies are HttpOnly, SameSite=Lax, Path `/`, and Secure unless
  `AUTH_COOKIE_SECURE` turns it off for local HTTP.
* Every answer a `/api/lobby/*` handler writes goes through `web.NoStoreJSON`, and every SPA shell
  is `Cache-Control: no-store`: they name the user or carry a credential.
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
  chrome's mounts and no navigation of its own. Each tab of the rules (`templates/man/`) is an address of its own, so that it
  can be linked. The rules tab keeps the sections `wall-check` and `fair-play` for old links, and the tournaments tab repeats the
  Tournament preset of `frontend/lobby/src/table-settings.ts`: change both together. The chrome's POST `/logout` is the one HTML form; a new
  one checks CSRF the same way.
* The game client's pages stay on the lobby's origin, which the `sessionStorage` handoff needs
  (`docs/architecture.md`, Game client contract).
* `docs/i18n.md` is the language contract. The server sends codes (auth errors, error codes, room
  errors), never English prose, and never writes the `lang` cookie.

## Seating

* A user is in at most one place: a room seat, the bot standby pool (idle, or claimed for a start), a ranked
  queue, or a game they play. Each room, standby or ranked join is an admission attempt: the game server's playing
  lookup runs outside the seating lock and fails open, and its answer is applied under the lock only
  if no game start claimed the user meanwhile. `seating.StartGame` invalidates every open attempt of
  its players whatever its outcome, before it returns, so before the caller frees seats or claims.
* A join refused as `already_in_game` is handed the user's live game, and a join to the place the user already
  holds takes it over, but a page coming back by itself takes nothing from a newer page
  (`docs/architecture.md`, Occupancy and Recovering a lost handoff). So whatever gives a user a table or a game calls
  `socket.Server.TakePlace`.
* A game starts only through `seating.StartGame` (rooms, ranked queues, tournaments) or its core `createGame` (bot games,
  whose human gets the handoff in the HTTP answer). `docs/architecture.md` (Game start) has the sequence and why
  every attempt gets a fresh game id. The lobby keeps no ticket and only a 201 delivers one. A creation that got no answer is withdrawn, while
  any answer, a refused secret included, is definite. A tournament records its game (`StartOptions.Record`) between
  the 201 and the handoffs, and a failure there withdraws it, so no player reaches a game nobody follows.

## Bot standby

`/ws/bots/standby` is the contract with the external bot, so a change to it is a change to that bot.

* The socket is for bot accounts only. A human's API token passes the same key check, so the handler
  refuses any other account itself: `error {message: bot_account_required}` and a 4000 close.
* A bot declares its level in the handshake (`?level=easy|medium|hard`), and the lobby trusts it; an unknown
  or missing level gets `error {message: bot_level_invalid}` and a 4000 close.
  An admitted level is saved on the bot's account (`players.bot_level`), for the stats and the history search: it tells the game
  server what kind of opponent the bot is, and picks the level whose stats the bot counts for, whose page its name opens and
  whose exact history search finds the bot's games under seat names that hold no level.
  Seating reads the pool, never the column.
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

* The game server names the levels it runs in `GET /games` and the lobby sends them on as `server_bots`
  (`seating/server_bots.go`). Only a successful answer changes them, so an unreachable game server withdraws no level.
  The bot counts sent beside them are the standby pool's alone.
* Every start splits its picks in `claimPicksLocked`: a level the game server runs never claims a standby bot of that
  level, however many are idle.
* `Seating.RunsServerBots`, a tournament round's check, always asks the game server, since the levels are polled only while somebody
  watches, and tells "none" from "could not ask".
* A bot game may be the first to need the levels, from a client that never opened the feed, so it asks once first
  (`learnServerBots`), outside the seating lock.

## Rooms

`docs/architecture.md` (Rooms) has what the rest of the system depends on: the mode, the owner, the start and its
refusals, the table settings and the follow room. The decisions inside `seating`:

* Seat positions never shift, and the owner is the earliest arrival still seated, never a seat index.
  Players see a room by its name; the room id stays the identifier in URLs, sockets and logs, and pages
  never show it.
* The room holds the bot picked for each open seat, and every room state message carries it, so guests see
  whom they will play. A pick keeps the ready flags, and one for a seat someone has just taken is dropped silently.
  A newcomer takes a seat nobody picked a bot for, and only when there is none replaces a bot. A change of owner
  keeps the picks. A follow room opens with the game's picks, in its last seats, and never starts by itself.
* A bot account joining a sanma room as a member is refused as `room_full`, whatever seats are open, because the room
  socket does not say which mode a bot plays; it enters through standby.
* A failure after the room turned transitioning reopens it and resets every ready flag. A leave while it is
  transitioning only marks the seat departed for the game being created, while a lost connection holds it as ever.
* `seating/table_settings.go` is the one model of the table settings (the closed choices, the standard set, what
  `POST /games` takes), a room's and a tournament's alike, so a new setting is added there and reaches both. The rules'
  choices are `gameserver.Rules`, sent only for a mode that `TakesRules`. `change_settings` names only the changed
  fields, so quick clicks never undo each other. A real change clears every ready flag, so nobody plays under settings
  they did not accept; a change to the values already set is silent.
* `roomSettings` is the one model for what a follow room carries, the mode, the bot picks and the table settings; a new
  game setting joins it. `Seating.FollowRoom` finds or opens a game's one follow room in one locked step, so two
  Confirms never open two rooms, and a late Confirm the room can no longer admit goes to the lobby instead of opening
  a second one. The hold off the lobby's list compares the whole remembered set with the members seated now, never
  subtracting arrivals, so a player who joined and left does not count as arrived.
* A kick bans the user id for the room's lifetime, checked after the occupancy rule, so a kicked user
  with a game to hand back or a place held elsewhere hears that reason first. A guest who logs in again
  as a new guest gets past the ban (accepted).
* A socket the client closed with 1000 or 1001, or cut off by a revoked credential (4001), is a leave
  (`socket.Conn.EndStatus`). Any other end holds the seat for its user's reconnect without telling the
  room; the reaper releases it after its grace, and the user's successful join anywhere else releases
  it at once. The close codes are a contract with the room page (`frontend/lobby/src/lobby-socket.ts`): it closes with
  1000 to leave and with 4100 to replace its own socket, which holds the seat. The server closes with 4000 a refused,
  kicked or replaced connection and with 4002 a room the reaper closed, but the page never reads that code: the `error`
  message sent before it (`kicked_from_room`, `replaced_by_new_connection`, `room_expired`) ends the page instead of
  reconnecting, so each of these closes sends one first.
* Each room socket has its own rate limit, so one client's chat cannot overflow a slow peer's queue.
  Chat echoes to its sender: the page shows only the echo.
* Every step that changes the listed rooms or who sits in them calls `roomsChangedLocked`, which wakes
  the lobby feed. `GET /games` is polled only while someone watches, sits in a room or waits for a ranked game. Its
  `playing_user_ids` never leaves the lobby: each watcher gets its own `playing`. The same poll counts who is online:
  the people with any lobby socket or a seat in a game, each once, no bots; someone who only reads a page without a
  socket is not counted. The page shows the count from 5 on.

## Bot games

* `POST /api/lobby/bot-games` (`seating/bot_game.go`) places the user as a room join would, then claims the
  asked bots (all or none) and the user in one locked step, so a join or a second request meanwhile is refused as
  `match_starting`.
* The start has its own deadline, short enough that a withdrawal still fits the shutdown drain, and ignores the
  request's cancellation: a user who closes the page mid-start finds the game under the
  lobby's Return, as after a room's start.

## Ranked queues

* `/ws/ranked/{game_type}` (`seating/ranked.go`) is the only way into a ranked game: one queue per game type, in memory,
  where being connected is waiting. No seat is held: any end of the socket leaves the queue, and the page comes back by
  itself. Browser sessions of registered players only: a guest is refused as `guest_account` before it is queued.
* The deadline is the first waiter's and stays while anyone waits. A full table starts at once; "start with bots now" and
  the deadline start only while the game server runs both easy and medium bots, else the queue goes on waiting for a full
  table and starts when they come back. Standby bots never play ranked, because `ranks.MixFor` counts on the game server's.
* A start takes its waiters out of the queue into `claimed` in one locked step, runs outside the lock in a goroutine of
  its own that `app.Shutdown` waits for, and ends every claim before it tells the waiters of a failure, so a page may
  come back at once. A failed start, maintenance included, ends the wait of everyone at that table.
* `POST /games` refuses a player whose last ranked game is not stored yet, though the playing lookup no longer names them,
  so a start in that moment fails as `player_in_game`.
* The tournament page holds no place, so a round may start the game of someone who waits: `createGame` takes them out of
  the queue as `already_in_game`, only once the start can no longer fail.
* The queue's messages say how many wait, never who: a name would let a player leave before a strong opponent and wait
  for another. Names and ranks are shown at the table.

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
* In the results table a server-run bot is its name, so `ai-easy-1` of every table shares one row.
* A tournament's settings are its name, its start time, its description, its chat switch and its table settings, one model for the page's JSON,
  its socket and the store (`tournamentSettings`). A change reaches everyone on the page as `settings_changed` with the
  whole set, and the events sockets not at all. Everyone reads the chat and its owner always writes in it; the switch,
  off in a new tournament, lets the players write too. The chat's history also holds notices (a game's start, failed
  start and end, a change of settings); the client words them.
* The start time only announces: until it comes, or the owner finishes the tournament, the lobby calls the tournament upcoming, while
  the page, the chat and every way to start games work as ever, so an owner can hold a test round. Nothing is
  stored when it passes; each client compares it with its own clock. A tournament without one is never upcoming.
  The page shows the description until the start time comes or the owner finishes the tournament, whichever is first.
* The description is one text per language. The page saves it one language per request, since the three at their full length
  outgrow the body cap, so a change of the description alone puts no notice in the chat.
* A tournament's games all play on its table settings, the room's own (`seating.TableSettings`), stored as one JSON
  column: a setting the row lacks, or a row without any, takes the standard value, so a new setting needs no
  migration, while removing a choice does. A batch of starts plays on the settings read with its request, and each
  `tournament_games` row keeps the set its game started with, so a live game stays marked live after the owner
  changes the delay.
* The external API's contract is `docs/tournament-api.md`; its `random` and `swiss` draws are the page's `playRound`.
* A page holds one connection per user: a new one replaces the old with 4000, unless
  it comes back by itself and another page of the user joined the tournament since (`newestPages`), when it is the one refused.
* A round's `bots` seats server-run bots only, never standby ones, which are accounts. Every
  table keeps a player, because the game server needs one. A named player who is offline still refuses the round: only the owner's
  request puts a bot in a seat, never a lost connection. Bots have no `user_id`, so the Swiss draw's history skips them.
* In the Swiss draw (`pairing.Swiss`) a pair costs the square of its past meetings, so a third meeting is worse than
  two second ones. The search stops at a fixed amount of work and keeps the best seating found, so a big or late round
  may repeat a meeting an endless search would avoid.
* The game server never tells the lobby a game ended: the poller watches `played_games`. The `tournament_games` update
  guarded by `ended_at IS NULL` is the dedup, so only the pass that finished the row publishes `game_ended`.
* `/games/{id}/continue` decides by the game id, the user and the stored rows (`docs/architecture.md`, Game client
  contract, Continue). Nothing about the return rides in the handoff, which is cleared at the game end, so a reload
  on the end screen still finds it.
* A tournament's page, the shareable link, opens for anyone signed in, guests included. Being online
  on it holds no occupancy place. `tournament_games` lists the players East to North.
* Every registered account creates tournaments from the lobby; a guest never does, since its session is all it has;
  `tournament.Create` is the storage step the admin CLI calls.

## Maintenance mode

* The flag is the `ronin_settings` row's, switched only from the shell (`lobby-admin maintenance`,
  `make maintenance-on|off|status`, on the server `make -C /opt/ronin maintenance-on`). While it is on,
  every way to a new game refuses with `maintenance_mode`: room creation, a room's start, a bot game, a ranked join and
  its start, the tournament's starts (the API's and the page's) and Confirm's follow room (the continue route sends the
  player to the lobby instead). Running games and open rooms are left alone.
* It is read from the database on each of those requests, never cached, because the CLI writes it
  from another process.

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

* Every route is registered through the typed helper of its policy on `account.Router`. The raw mux is not exposed, so
  no route exists without a policy.
* The game-server client (`gameserver.Client`) sends the internal bearer on every call. The playing
  lookup fails open (a failure counts as not playing, so an outage never locks users out); the seat,
  game-list and export lookups never do, so a caller tells "none" from "could not ask".
* A struct lives next to the SQL that reads and writes it. No interface unless a test needs a fake: the
  game server in tests is an `httptest.Server`, and a blocking lookup a test controls is an injected
  function field.
* Concurrency: one `sync.Mutex` guards all seating state, and the tournament hub has its own. No lock is held across
  I/O (database, game server, the log): decide under the lock, act after it; a locked seating step queues its log lines
  (`logAfterUnlock`) and `unlock` writes them. A socket send or close only enqueues, so a step sends
  under the lock, which keeps every member's messages in the order the steps ran; the socket's own
  mutex and the newest-page one (`socket/pages.go`) are leaves taken under both. No other nested locks: the rooms feed
  has no mutex of its own, seating wakes it through a coalesced non-blocking signal, and
  the feed snapshots the rooms and each watcher's room under the one seating lock.
* The lobby checks a socket's `Origin` itself (hence `InsecureSkipVerify` on accept), for a cookie only: a browser
  never sends an API key on its own. A handshake refusal is an HTTP 403 without the upgrade.
* A socket is registered in the credential registry before it is accepted, then its credential is read
  again (`account.Accounts.HoldSocket`), so a revocation that committed between the handshake's
  authentication and the registration still refuses it, and one revoked during its accept is never served. A revoked
  credential drops its sockets' queued frames and closes them with 4001 `credential_revoked`.
* The close frame is the last item of a socket's bounded send queue; an overflow or a stalled send terminates the
  socket without one (`CloseNow`), so a slow client never holds up a step.
* A page's own `ping` (`frontend/lobby/src/heartbeat.ts`) is answered `pong` in the socket's read loop, on every lobby
  socket, and never reaches `Receive`, so it is matched byte for byte and spends a rate limit of its own, not the page's requests'.
* A page's catalog keys are Go constants checked when the catalogs load, so a missing
  key stops the lobby from starting; templates reach them only through `pageData` methods.
* `web.Site.Handler`'s order matters: every answer past the host check carries the security headers, a panic's 500 and
  an error page included. A handler reads its body only through `web.ReadBody`, which answers a refused body itself and
  stays silent once the client is gone. `web.JSON` encodes before it writes, so a value it cannot encode becomes a
  logged 500, not a half-written answer.
* `/play/storybook` is registered in every mode and answers 404 outside dev, so the protected
  `/play/{game_id}` never takes it as a game id.
* Background loops (room reaper, tournament poller, playing-games feed, queued emails) are goroutines `app.Run` starts
  with the server's context and `app.Shutdown` stops before the database closes. One-shot timers use
  `time.AfterFunc`; a clock is injected only where a test needs one.

## Tests

* Assertions use go-cmp, no testify. Tests run at the `httptest` layer on a real SQLite file in `t.TempDir()`.
* `make profile BENCH=lobby` runs the benchmarks in `internal/app` (`bench_test.go`): the pages' requests and a room
  from its creation to `game_starting`. `cmd/lobby -profiledir` profiles a running lobby.
