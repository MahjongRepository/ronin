# Lobby server

Accounts, rooms, tournaments, game history and the lobby pages (`:8710`); it also hosts
the game client and serves replay files, and hands players to a game server with signed game tickets.
The route table in `server/app.py` is the API reference; `rooms/AGENTS.md` covers room behaviour.

## Project

* The uv project is this directory: the package is `app/` (imports read `from app.settings import ...`),
  with `tests/` and the admin CLIs in `scripts/` beside it.
  Paths in this file are under `app/` unless they start with `tests/` or `scripts/`. The image ships
  only `app/` and `scripts/`.
* Run checks from here (`cd backend/lobby && uv run pytest ...`); run the servers and `bin/` scripts
  from the repo root with `uv run --project backend/lobby ...`, where their relative paths resolve.
* Each process opens the database once, as an `app.db.Database` (its docstrings hold the threading and
  drain model): the event loop never touches SQLite directly, and a lifespan closes the database last.

## Boundaries

`import-linter` (`[tool.importlinter]` in `pyproject.toml`, run by `make lint`) is the enforced
architecture; the contract names say the rule and list the packages of each layer. It checks runtime
imports only, so an `if TYPE_CHECKING:` import still names a real dependency and must respect the same
direction. A `|` layer's packages never import each other: they share what both need through the layers
below. A new package joins a layer in the contract, or gets its own contract, in the same change.

## Tooling

* `make test` reports line coverage of `app/` and gates nothing. Keep `branch` and `fail_under` out of
  `[tool.coverage]`: coverage is a report, and branch coverage is advisory (`make coverage-branches`).
* Besides the built-in `TYPE_CHECKING` and stub exclusions, only a tagged `# pragma: no cover (<tag>)`
  excludes code from coverage; a bare one excludes nothing. Tags: `exhaustive` (the fallthrough of a
  `match` or `isinstance` chain over a closed set, or an import-time consistency check between
  enums), `entrypoint` (a production-only default the tests replace), `platform` (a branch for
  another OS). A race, a defensive catch-all or a long-running loop gets no exclusion: reach it or
  restructure it away.
* The Makefile's `DOCFORMATTER_PATHS` lists the project's top-level packages (add a new one there),
  and docformatter rewraps a triple-quoted call argument as a docstring: assign it to a variable first.
* `make lint` and `make format` run ruff over `bin/` too, under `bin/ruff.toml`; relax it only for what
  a CLI script needs.

## Configuration

* One pydantic-settings class per concern; the classes are the only list of variables.
* Deployment-specific values are required fields: `deploy/docker-compose.yml` supplies them in
  production, `bin/local-settings.sh` locally, and `.env.tests` in tests, where the paths point at
  `/nonexistent/` so a test that touches them must pass its own `tmp_path`.
* The metrics database path is required as well, though the file may be missing: it is the host
  collector's `metrics.db`, read-only to the lobby (mounted `:ro` in production), and a missing file shows
  as "never collected" on the monitoring page rather than failing startup.
* The one game server is two settings never derived from each other: the internal URL the lobby
  calls and the public WebSocket origin it hands clients.

## Conventions

* Validated data (wire messages, persistence models) is a Pydantic model; extend an existing Pydantic
  family in kind, and use a `@dataclass` elsewhere unless the data needs validation.
* Docstrings are imperative ("Calculate...", not "Calculates..."): a one-line summary, then a blank
  line and parameter/return detail only when the function is not obvious.
* No module docstrings or file-header comments: what a module must convey goes on its classes and
  functions.

## Tests

* Test names follow `test_<subject>__when_<condition>__should_<expected>`: `<subject>` is the function,
  rule or component under test, in snake_case (`bot_pool_claim`, `login_api`, `replay_file_path`),
  `<condition>` the scenario or input state, `<expected>` the observable outcome. Drop the `when_`
  clause only for unconditional behaviour (`test_static_css_route__should_serve_stylesheet`). A method
  in a `Test*` class carries the full name too; the class only groups.
* Tests carry no docstrings (module, class, test or helper): the test name, and the names of its
  variables, say what it pins; a rename is the way to carry a non-obvious setup.
* Test logic once, at the lowest layer that owns it: unit tests in `tests/unit/` load no app. Integration
  tests in `tests/integration/` cover only the wiring (routing, serialization, auth, error mapping) and
  never re-check manager or model logic through a socket or HTTP.
* One error test per mechanism, not per field or route: Pydantic's built-in constraints need none; a
  custom validator or a raised domain exception gets one.
* Prefer real I/O against ephemeral resources (`tmp_path`, a temporary SQLite database) over mocks, and
  mock only at process boundaries (sockets, the network); the
  app, the fake game server and the sockets come from `tests/conftest.py` and `tests/helpers/`.

## Invariants by area

* Pages: every lobby page route answers `shell.html` (`views/spa_handlers.py`) under its own policy decorator,
  and the lobby app (`frontend/lobby/`) draws the page from `/api/lobby/*`. The shell carries the session
  (`describe_session`, the session API's answer, never a credential) in a meta tag, so the app draws its first frame
  without asking, and every shell is `Cache-Control: no-store`. Only terms, privacy and error pages
  render server content, through `base.html`, which holds the chrome's mounts and no navigation of its own. The
  chrome's POST `/logout` is the one HTML form; a new one validates CSRF (Security requirements).
  `views/error_pages.py` produces every error answer, the failed CSRF check included.
* Game client: `views/game_client.py` hosts it (`frontend/game_v2/`); the game page must keep the lobby's origin
  for the `sessionStorage` handoff (`docs/architecture.md`, Game client contract).
* Language: `docs/i18n.md` is the contract. The server sends codes (`AuthErrorCode`, error codes, room errors),
  never English prose, and never writes the `lang` cookie.
* Sockets: `websocket_utils.py` is the prologue every lobby socket shares (auth, `Origin` check, accept, the
  writer's lifetime); each handler decides what an unexpected error does. `CredentialSockets`
  (`auth/socket_registry.py`) cuts off the lobby sockets of a credential the service revokes.
* Game start: `game_transition.py` holds the one game start for rooms and tournaments and every game server
  call. `bot_pool.py` sits in the same layer because `rooms/` claims from it.
* Monitoring: `monitoring/` reads the host collector's `metrics.db`, and `scripts/monitoring_report.py` prints
  the same report for agents. The reader never goes through `app.db`, which would force WAL and create a schema
  on the collector's file, and reductions run in SQL, so a long range never loads raw samples.
* Tournaments: a tournament's page, the shareable link, opens for anyone signed in, guests included. Nobody creates one through the lobby while
  `TOURNAMENT_CREATION_CLOSED` (`views/tournament_handlers.py`) is set, and a guest never does. `tournament_games` lists players East to North. Being online on a tournament page is no
  occupancy place. A rename reaches no other open page: no event carries it. The external manager's API
  (`views/tournament_api_handlers.py`) has `docs/tournament-api.md` as its contract.
* Maintenance mode is the `ronin_settings` row's flag, switched only from the shell (`scripts/maintenance_mode.py`,
  `make maintenance-on|off|status`, on the server `make -C /opt/ronin maintenance-on`). While it is on, every way to a
  new game refuses with `maintenance_mode`: room creation (lobby and bot API), a room's start and the tournament API's
  start, and Confirm's follow room (the continue route sends the player to the lobby instead). It is read from the
  database on each of those requests, never cached, because the CLI writes it from another process. Running games and
  open rooms are left alone. The lobby page reads the flag from `/api/lobby/rooms` (or
  a refused creation) and shows the notice.
* A game's exit route (`/games/{game_id}/exit`, outside `/play/`) decides where leaving a game leads by its game
  id alone. Nothing about the return rides in the handoff, which is cleared at the game end, so a reload on the
  end screen still finds it. Its continue route beside it (`/games/{game_id}/continue`, the end screen's Confirm)
  decides the same way, by the game id and the user, and also leads to a custom table's follow room
  (`rooms/AGENTS.md`).
* Schema: the files of `db/migrations/NNNN_<name>.sql`, applied in one transaction (`db/schema.py`), so a
  migration holds no transaction control. An applied migration is never edited; a fix is a new one. `0000_initial`
  keeps `IF NOT EXISTS`: the game server creates `played_games` in the same file on its own and may start first.
* `played_game_players` is the history's index of who played each game. Triggers on `played_games` keep it, because
  the game server writes those rows: lobby code never writes it.
* `player_stats` is written only by the game server (a completed game's finish and its stats rebuild); the lobby
  only reads it. Its migration keeps `IF NOT EXISTS` for the same reason as `0000_initial`.
* Lobby feed: `lobby_feed/` is the lobby page's one socket (`/ws/lobby`); the docstrings of `lobby_feed/games.py`
  and `lobby_feed/rooms.py` hold the poll and push model. The game server's `playing_user_ids` never reaches a
  browser: a watcher learns only whether its own user has a seat.

## Occupancy

A user is in at most one place: one room seat, the bot standby pool, or one game they are playing. The rule,
the join flow, the takeover of a place the user already holds and the recovery of a lost handoff are in
`docs/architecture.md` (Occupancy: one place per user; Recovering a lost handoff). In this package
`occupancy.py` is the rule's one owner, `game_transition.is_user_playing` is the playing lookup, the only one
that fails open, and `game_transition.find_game_handoff` is the recovery, which never caches or re-signs a
ticket.

## Bot standby

`/ws/bots/standby` is the contract with the external bot, so a change to it is a change to that bot.

* The socket is for bot accounts only. A human's API token passes the same key check, so the handler refuses
  any other account itself: `error {message: bot_account_required}` and a 4000 close.
* A bot declares its level in the handshake (`?level=medium|hard`), and the lobby trusts it; an unknown or
  missing level gets `error {message: bot_level_invalid}` and a 4000 close.
* An admitted bot is answered `standby_joined` and waits idle in `BotPool` at its level, in memory only. It
  sends nothing and its frames are discarded; uvicorn's pings keep the idle socket alive.
* After `standby_joined` the socket is sent only `game_starting` and its close, or
  `replaced_by_new_connection` and a 4000 close when a newer connection of the account takes its entry over.
  Room errors never reach it, because the bot ends its wait on any `error`.
* A bot claimed for a start that fails gets only the 1000 close, which the bot treats as a retryable lobby
  close.
* A join refused as `already_in_game` whose live game the lobby finds is handed that game: `game_starting`
  and a 1000 close, never `standby_joined`. Any other refused join gets an `error` frame and a 4000 close.
* A claimed bot stays in flight until its start settles, refused everywhere as `match_starting`, so a
  second socket of the account cannot re-enter idle during the game server call.

## Auth model

* Humans register and log in with username and password and get a session cookie. Every session is
  a human's; bots have none.
* Sessions persist in the shared SQLite database as SHA-256 hashes of the cookie token; the raw token
  lives only in the cookie. The write, purge and sliding-expiry rules are in the docstrings of
  `db/session_repository.py` and `auth/service.py`, whose top constants are the lifetimes.
* A guest is a session without an account: a fresh user id, a generated `Nanashi-NNNN` name and no
  `players` row, gone at logout or expiry. Several places still treat the name as identity (the game
  server rejects a table with duplicate names), so the name is unique among live guest sessions,
  chosen and inserted in one write transaction so two concurrent guest logins cannot share it; the
  hyphen keeps it out of the account namespace. Accepted limit: a guest who logs out, logs in to an
  account, or expires while still seated frees the name, and a new guest drawing it at that table
  breaks the game start.
* Guest login is rate-limited per client IP (a token bucket in process memory, reset by a restart),
  because each guest holds one of the 9000 names for up to 7 idle days; an exhausted pool fails
  every guest login. The IP is uvicorn's proxy-header client address, which Traefik sets.
* Bots register through `scripts/register_bot.py` under an `ai-` name, a prefix no human can register, and
  get an API key, printed once and never stored; run for an existing bot, the script rotates its key, which
  invalidates the old one. Bots send the key as `X-API-Key` on the bot API and the WebSocket handshakes;
  from the handshake on, a bot runs the human code path.
* An account becomes an admin through `scripts/grant_admin.py` (`--revoke` takes the flag back); the
  flag lives on the player record and is the only admin concept.
* A registered human gets an API token on the settings page: one per account, shown once, stored
  only as the same SHA-256 hash in the same field as a bot's key; generating again rotates it. A guest
  has no account and so no token. The token grants everything the account can do.
* The character an account plays as is the one user setting stored server-side, on the player record; every
  other setting lives in the browser. A guest has no account and so no character.

## Security requirements

* Every HTML form POST validates the CSRF token (`validate_csrf`, `views/error_pages.py`); bot API routes and the
  key-only `api_key_json` routes are exempt.
* Every lobby JSON POST (`/api/lobby/*`) reads its body through `parse_json_body` and checks the `X-CSRF-Token`
  header against the cookie (`is_csrf_valid`) before any side effect. A failed check answers through
  `json_csrf_rejection` (`views/error_pages.py`), which the client retries once. Every answer a lobby API handler
  produces is `Cache-Control: no-store`.
* Every request body is capped by `RequestBodyLimitMiddleware` (`server/middleware.py`; its docstring says why
  Starlette's own does not fit). A handler reads its body before any side effect, so a rejected body changes nothing.
  Never raise the cap for one route: it also keeps bot JSON far below the parser's recursion depth.
* Every HTTP route gets exactly one policy decorator from `auth/policy.py`; startup fails for a `Route` without one. WebSocket routes
  authenticate inside the handler. `protected_json` and `admin_json` are for JSON a page script fetches: a
  JSON 401, never a login redirect.
* `admin_html` and `admin_json` read the account's admin flag on every request, never from the session, so a
  grant or revoke applies at the next request. Any session without the flag, a guest's included, gets a 404
  (`admin_json`: JSON `not_found`). No
  page links an admin route: an admin opens `/admin/monitoring` by address; the lobby bundle's monitoring
  chunk is discoverable, but its data is not.
* Unknown `Host` headers are rejected; a new deployment host goes in the allowed-hosts setting.
* Session and CSRF cookies are HttpOnly, SameSite=Lax and Secure by default; only the tests and local HTTP
  development (`.env.tests`, `.env.local`) turn Secure off. The `lang` cookie is the one exception to HttpOnly: it carries no
  credential and the game client reads it at page load; every reader validates it against
  the supported locales.
* A redirect to a client-supplied target (the login `next`) follows only a same-site path: no
  scheme, no host, no `//` or backslash, nothing unprintable; anything else goes to the lobby.
* Credentials never travel in a URL: uvicorn and Traefik log every path with its query string. A
  response carrying a credential (a game ticket) is `Cache-Control: no-store`.
* The internal API secret is sent only to the game server, as a bearer header; no page or browser
  response ever holds it.
* Every lobby WebSocket (`websocket_utils.py`) refuses an unauthenticated socket with 4001, then a
  cookie-authenticated one with 4003 when its `Origin` is not exactly the configured one, a setting every
  deployment must supply. A key-authenticated handshake is exempt from the `Origin` check: it
  defends the cookie a browser attaches to a cross-site socket, and no browser sends an `X-API-Key` on its own.
* A new route fits one of the two CSP tiers (`server/middleware.py`) or gets an explicit policy.
* Replay serving reads files only through `replay_storage.read_replay`, which keeps the id checks,
  path traversal protection and size limit.
* Passwords, API keys, session ids and game tickets are never logged at INFO or above.
