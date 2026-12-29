# Game server (Go)

The game server's side of the module (`backend/AGENTS.md` has the module's layout, boundaries, tests and
tooling): the rules engine under `internal/engine/`, the server side under `internal/` and one binary per
`cmd/*`. `internal/session/AGENTS.md` and `internal/tenhou/AGENTS.md` hold those packages' rules.
Paths here are relative to `backend/game/`; commands run from `backend/`.

## The seam

The game server is two sides, a server and an engine, and the engine is reachable only through `internal/engine/`.

* `internal/engine/` is the engine's only public API. The rules live under `internal/engine/internal/`, which the Go
  compiler lets nothing outside `internal/engine/` import, so the server side cannot reach past the facade.
  The facade holds no rule of its own. Every slice it returns is the caller's own: a new method
  copies what the layer below shares, and `TestGame_WhenACallerWritesIntoEverySliceItReturns_ShouldStayAsItsTwin`
  (`seam/engine_test.go`) must cover it.
* The compiler does not stop the opposite direction, so lint rules in `.golangci.yml`, run by
  `make lint-go`, hold it: see Engine purity.
* `internal/engine/tile` is the public vocabulary under the facade: tile kinds, hand tiles, tile ids, winds,
  seats, dice and mpsz notation. It imports nothing of the module, so every engine package can
  build on it. Its exported tables are functions returning arrays, never package `var`s, since any
  importer could write to a public `var`.
* `internal/engine/play` holds every type that crosses the facade (its package doc). gochecksumtype does not
  see through a type alias, so the sum types live here and the facade does not re-export them. An
  absent value is a `play.Option`, never a pointer, so state stays a plain value.
* `seam/` sits outside `internal/engine/` and holds tests only. A test package inside `internal/engine/`
  may legally import `internal/engine/internal/...`; `seam/` may not, so a test in `seam/` proves a
  behaviour is observable through the facade alone.

## Layers

Imports point one way:

```
cmd -> internal/server -> session -> messaging -> wire -> engine -> engine/internal
```

Inside the engine, `internal/engine/internal/*` packages import `internal/engine/tile`, `internal/engine/play` and each other,
never `engine`.

`internal/store`, `internal/auth`, `internal/pyjson` and the shared leaves under `backend/internal` are
leaves beside that line; `internal/replay`, `internal/tenhou` and `internal/stats` sit
beside `messaging` over the wire. `internal/bots` sits under the session, over the engine's seam types only. The live path never imports `replay`, and the counters type
lives in the shared `playerstats`, so the store imports only shared leaves. Lint does not keep a command off `store`:
keep `cmd/verify` off it by hand so it links no database driver.

Each server package's imports of the module are a depguard rule in `.golangci.yml`, whose `desc` gives the
reason; a new layer gets its own rule. Each
`cmd/*` is its own composition root: its `main` is the only place that reads that binary's flags,
environment and signals and wires the parts it uses, so a tool beside the server builds what it
needs without going through `cmd/gameserver`.
`cmd/gameserver` reads the settings environment the lobby shares (`bin/local-settings.sh` locally).

## The wire

`internal/wire` is the format the server, the replay tools and the clients read, so its bytes are
a contract.

* A message or replay record is a `wire.Map`, never a Go map, so its keys encode in the order it
  lists them. Decoders outside this module read these bytes (`frontend/game_v2/src/shared/protocol/wire-codec.ts`,
  the bots), so the forms `encode.go` writes and what `validate.go` admits change only together with them.
* Keys, event codes and result codes are only ever added: a retired one leaves its gap, never a
  reused number. The key sets and the replay schema are `key.go` and `replay_schema.go`. A new field takes its own
  key, never another's.
* The live protocol grows by addition: a client skips a key or a session message it does not know, and
  the browser's fails on an unknown game event (`frontend/game_v2/src/shared/protocol/AGENTS.md`), so
  what a client must not miss is a game event. This server reads what clients send strictly.
* `backend/internal/character` is the character catalogue: each character's integer id, the `CHARACTER` value, and its
  name, the key the clients name its voice files and texts by. Ids are stored on lobby accounts and in
  replays, so they too are only ever added, never renumbered. The live golden carries the catalogue, and
  the lobby's `Character` and `frontend/shared/src/characters.ts` are tested against it.
* A change to the replay format bumps `wire.ReplayVersion`, except that a `-dev` version takes an additive
  change, one every replay already written at that version still passes, without a bump.
* `internal/wire/testdata/` holds the goldens a Go test owns and the replays a past migration rewrote from
  `0.4-dev` (`rewritten/`), like the ones production still stores. A release that bumps the version runs
  its own migration over them, as over the stored replays; otherwise they are never edited.
  `go test ./game/internal/wire -update` rewrites the goldens. An update accepts whatever the code
  writes, so its diff is the only check that the bytes changed as intended.

## Messaging

`internal/messaging` is the only place the engine's vocabulary meets the wire's.

* The engine emits facts only. Every field a message names beyond them comes from the session (the
  roster, wait ids, timers, the pause) or is derived from the engine's output (a win's points,
  honba bonus, collected sticks, per-yaku han and pao share; a game end's leftover sticks), never
  from engine state. A deal, a round end and a game end take their table context from a seat's
  record once the call's events are applied.
* `play.RoundStarted.SecretWall` is for the server only, although the event is addressed to a seat:
  messaging reads it for the wall hash and the replay, and no seat payload, `SeatView`, `SeatRecord` or
  agent may get it.
* A decision's opening is built from the `play.Decision` alone and the reconnect snapshot from a seat's
  `play.SeatRecord` beside what the session names (the roster, the stand-ins, `ReplayLog`'s wall hash),
  so a live wait and its re-send match and the wire never follows the engine's internals. Engine
  refusals map to the wire's own game error codes; a refusal no client builds has none.
* The wire tells an integer from a float. A time whose wire type follows its value (the bank, a
  pause's timeout) is a `messaging.Seconds`, whole or fractional; a time the wire always carries as
  a float (timer settings, the pending game timeout, elapsed times) is a `float64`.
* A round end's scores are those before its payments; its score changes take them to the scores
  after it.
* A hand shown at a round's end goes out sorted by id (`internal/session/AGENTS.md`, Hand order
  concealment). A decision's opening follows every event of its call, a seat's furiten change included.
* `ReplayLog` is the one collector of a game's replay records, kept by the session and used alike by
  the fixture generator and the replay and Tenhou tests, so what they record is what the server
  saves. It validates and encodes each record as it is collected and keeps only bytes, in two copies: the
  replay's content, saved as it is, and the records without the seed, walls and salts, which the observer
  timeline reads. A record that fails validation fails the game at that moment.

## Session

`internal/session` runs the live games the lobby creates. Its rules are in
`internal/session/AGENTS.md`: read it before changing anything a game's life depends on (connections,
waits, timers, the discard hold, AI seats, the end, the observer timeline). A change in any package
to what a seat is sent, or when, is checked against its hidden-information rules: a hand's order, a
wait the seat is not part of, whether another seat still owes an answer.

## Server-run bots

`internal/bots` runs the private bot worker, a child process that plays any number of seats over newline-delimited JSON.

* The worker's binary is private and optional: it is never in this repo, the image or a deploy. `GAME_BOT_BINARY` names
  it; unset, missing or failing its handshake, the server starts with no bot levels. The levels are decided once, at start:
  a crash later respawns the worker and withdraws nothing.
* `Host` owns the process: one goroutine spawns it, writes each request, reads its one reply and kills it when a reply is
  overdue. Requests carry no ids, so a written request's reply is always read, whether or not its caller still waits.
  `cmd/gameserver` closes the host after the session has shut down.
* The session sees it only as `session.Bots` (levels, decide, release), nil when there are no levels, and seats the bots a
  creation names (`internal/session/AGENTS.md`, AI seats). Whatever goes wrong with the worker is an error of that one
  decision, which then plays an offered win, else its default.
* A `Feed` holds the current hand's events one bot seat may see, already in the worker's form, and is used only on its
  game's goroutine. Its slice is only appended to within a hand, so a `Question` shares it with the host. Nothing hidden
  from the seat, `SecretWall` included, may enter a feed: the worker is sent whatever it holds.
* The worker keeps a bot per game and seat between requests and is sent only new events; after a crash, a refusal or a
  `resync` it is sent the hand from its start. It answers with an index into the legal actions it was sent, so it cannot
  name an illegal one.
* The protocol is shared with the bot repo: `testdata/{4p,sanma}.jsonl` are transcripts its tests generate, copied here
  unchanged and never edited. A protocol change starts there.

## Server

`internal/server` serves the lobby's REST routes, `/health`, `/status`, `WS /ws/{game_id}` and the
spectators' `WS /ws/{game_id}/observe`.

* The server owns each socket: one goroutine reads it, rate-limits and decodes each frame and
  hands the message to the session, one writes its queue, and one pings it. The session sees it only
  as a `session.Connection`, so it holds no socket state.
* A spectator's socket has the same owner, queue, send deadline and ping, but takes no message: one it sends
  closes it. Spectators have a process-wide limit of their own (`SocketConfig.MaxObservers`), since they need no
  ticket. `session.Manager.Observe` runs on its goroutine and decides what it is shown and when.
* A decoded message past the rate limit and the answers before routing (ping, the resync budget)
  goes through the `Router`, which parses it and calls the session, where a join's or reconnect's
  ticket is checked. It takes any `session.Connection`, so a harness with no socket routes through the same
  code.
* The REST answers have the status codes, JSON keys and error texts the lobby reads, and the
  lobby's creation body is read strictly: exactly its keys, no field of another JSON type, lengths in
  characters. A socket whose path holds an invalid game id is refused with 403 before the handshake.
* `/status` is a contract: Telegraf's `fieldinclude` allow-list and its metrics schema store its
  keys, the lobby reads its game counts, and counter-reset detection keys on `started_at`, the
  process start in whole epoch seconds, so counters stay cumulative. A test holds the keys against
  `deploy/config/telegraf.conf`.
* The list of games playing (`GET /games`) names the players of the seats that play, in wind order from the first dealer as
  the lobby shows them, and the user ids seated in every game, pending ones included, so it answers
  only the internal secret. It also lists the levels of the server-run bots (`bot_levels`), empty when there are none: the only
  place the lobby learns them. A creation naming another level answers 422, a body that is not well formed 400.
* The hand analysis route reaches the engine through `Config.AnalyzeHand`, a function the composition
  root injects (`engine.AnalyzeHand`), so the server never imports `engine`; it spends CPU on every
  request, so it answers only the internal secret, and the lobby proxies it to the browser.
* The tile image route (`internal/tileimage`) draws from `kit.svg`, which `npm run kit` generates
  (`frontend/game_v2/AGENTS.md`, Conventions); never hand-edit it. It answers only the internal secret like the hand analysis, and the lobby proxies and caches it.
* A graceful stop runs on one deadline (`shutdownTimeout`, `cmd/gameserver/main.go`), which must fit
  compose's 15 s `stop_grace_period` (`deploy/docker-compose.yml`); `docs/architecture.md` gives its order.

## Replay

`internal/replay` plays a replay this server wrote again through the engine, for the replay check
and the fixture tools.

* A replay records events, not actions, so the loader derives the actions (`load.go`) and the runner
  answers every other call as a pass. A recorded event the engine refuses to reproduce fails the run;
  there is no lenient mode. A closed kan's record holds no copy its declarer named, which only a
  robbing ron's winning tile shows, so the loader names that copy for a robbed closed kan and the
  lowest one for any other.
* A replay loads only under a ruleset's rules profile (`wire.RulesetOf`): a replay rewritten from
  `0.4-dev` was scored under older rules and does not reproduce. The rerun deals from the seed, never
  from a recorded `WALL`, so a game staged on fixed walls runs again only from its own setup.
* `cmd/verify` checks a game's stored replay, not its row: it records a rerun under the requested game id
  and compares it with the stored records (`cmd/verify/verify.go`), so a wrong draw, discard or meld fails as much as a wrong score, and so does a replay copied under
  another id. `bin/run-bots-games.sh` runs it on the games whose row `lobby-admin verify-games` found
  completed, which is how `make run-games` verifies its games.

## Tenhou export

`internal/tenhou` writes a stored replay in Tenhou's two log formats for the lobby's downloads, from the
records alone. Its rules are in `internal/tenhou/AGENTS.md`: read it before changing the export.

## Seat transcripts

`cmd/fixtures` plays the seat scenarios through the real session and `Router` on virtual time and
writes what each named seat's client met, the game client's end-to-end pin of the session.

* A scenario stages its first rounds' walls; a fixed wall source ends the game once its walls are
  dealt, so every later round is the seed's own wall for its round number and dealer, laid out as a
  fixed wall. A later round's dealer is known only once it is dealt, so a scenario runs again with
  the dealers it saw until they match. Fixed walls throw (1, 1), so a later round's dice are not the
  seed's.
* Sanma scenarios (`scenarios_sanma.go`) write to a folder of their own and stage every round they reach, since no seeded
  round follows them.
* The harness holds no discard. A scenario that shows what a client meets during the hold asks for a fixed one
  (`gameSetup.holding`).

## Replay fixtures

`cmd/fixtures` also writes the replay files the game client's replay tests and storybook read: the
four-player set and, in a folder of its own that the four-player client tests do not read, the sanma set. One
run writes or checks every set: `make generate-fixtures` and the `make fixtures-check` gate.

* A replay scenario plays the engine directly (`cmd/fixtures/replay_scenarios*.go`, `scripted.go`, `replays.go`) and
  records each call through `messaging.ReplayLog` as the session would.
* Each replay must end in the outcome its scenario names and reproduce its game through
  `internal/replay` from the same setup before it is written; a cut falls between engine calls, as
  the server saves only between steps, and must still load and run.
* A sanma scenario stages every round it reaches, since its fixed walls have no seeded rounds after them, and starts
  late (`play.StartPosition`) where it needs a game end. Only its first round's draws are checked against the staging.

## Wall measurement and profiles

`cmd/measurewall` is `make measure-wall`, the wall measurement over the facade's seed functions.

* `testdata/python_report.txt`
  holds the reference report, and a test holds the Go one to it.
* `make profile BENCH=game`'s benchmarks are `BenchmarkRun_FullGame` (`internal/replay`) and
  `BenchmarkRouter_FullGame` and `BenchmarkSocket_FullGame` (`internal/server`). Each driver's pin
  test requires the session to save the fixture's exact replay, so they cannot drift into another
  game. `cpu-ns/op` (process CPU per game, clients included) is the number a socket change moves.
  They play one table at a time, so contention between games shows only in `make profile-games`.
* Regenerate `cmd/gameserver/default.pgo` (`make update-pgo`) after a large change to the hot path. Test
  binaries ignore it unless built with `-pgo`, which is why the profile scripts pass it.
* The engine's counting helpers take their own slice type, never a type parameter or a func: with the
  profile, such a helper made a hand escape and every action copied the whole game to the heap. Only
  `make profile-compare` shows it, as bytes per game.

## Migration

No migration tool is kept: once every stored replay and row is in the current format, the tool that converted
them is deleted. A release that changes a stored format ships a command of its own that rewrites what is stored
(`docs/replay-format.md`, Migration), run by hand with both servers stopped, and a later change removes it.

* A rewrite is lossless or leaves the file untouched and fails the run, and a rerun converts nothing
  twice.

## Stats rebuild

`cmd/stats-rebuild` (`make rebuild-stats` locally, `deploy/AGENTS.md` on production) recomputes every
`player_stats`, `player_recent_places`, `tournament_player_stats` and `player_achievements` row from the completed games' replays with the live path's fold and
achievement reader, which take the number of seats from the replay's game start. Run it to backfill and after any
change of a counter's definition or of what an achievement slot counts, since rows merged under the old one look like
genuine data. It sorts old bot games by the level the bot's account has now, the one it last
declared on standby or, for the accounts older than the column, the one the lobby's `0016_player_stats_by_opponents` gave it.

* A player's achievement progress is one array read by position (`backend/internal/achievements`): a new slot is
  appended after the whole array, and none is ever moved or removed. It is stored as varints, a run of zeros as a zero and
  its length.
* `days` holds the UTC day of each unlock in as few bytes as it takes: a checksum of the catalogue, the distinct days, then for each
  unlock an index into them of just enough bits. It names no achievement: the order is the catalogue's, over the ones the
  row's own progress unlocks, so the two columns are only ever written together. After a change to an achievement's id,
  target, slots or place in the catalogue the checksum differs, and the days of old unlocks are unknown, and not shown,
  until `stats-rebuild` runs.
* Streaks depend on the games' order: the rebuild adds the games by end time, and those that completed since its
  snapshot on top of the snapshot's progress. Two progress sums never merge.
* `stats-rebuild` holds the write lock only for its final replace, so the game server's writes never wait past their
  busy timeout.

## Security requirements

* Every WebSocket frame is charged to the connection's rate limit after decoding and before
  processing, so malformed frames count too: an over-budget malformed frame gets no reply or log,
  and consecutive undecodable frames (non-binary included) close the connection. A resync, which
  costs a whole snapshot, draws on a far tighter budget of its own, and so does a freeze report, which costs a
  log line: one past its budget is dropped with no answer, since the client would read a refusal as its ping's.
* The server runs in production mode unless its environment names local mode
  (`GAME_ENVIRONMENT=local`), which only the bot runs (`bin/run-bots-games.sh`) set, and an unknown
  mode refuses to start: local mode raises the message budget so four bots at a table are never
  throttled, holds no discard (`internal/session/AGENTS.md`, The discard hold), and changes nothing
  else. `make run-local-server` runs production mode.
* A ticket's game must match the path's game id, and the path's game id is validated
  (`replayfile.IsValidGameID`) before the handshake. The socket has no Origin check: the ticket
  authenticates, and the dev hosts the client runs on would fail an origin pattern.
* A REST route that returns a credential (the participant ticket lookup), spends real CPU on a
  request (the Tenhou export, the hand analysis) or makes or ends a game on the lobby's word (the creation, the
  withdrawal) answers only the
  internal API secret as a bearer token, compared in constant time (`auth.IsInternalBearer`); a
  credential's answer is `Cache-Control: no-store`. In development the server's CORS lets the
  lobby origin's scripts read its GETs, so its bind address is no isolation.
* `/status` answers without auth, so it carries only process-wide totals since start and gauges,
  never per-user data.
* A REST body is read through a hard size cutoff (`http.MaxBytesReader`), never whole and unbounded.
* Every goroutine has an owner and an error boundary: one serving a game fails that game, any other
  logs and closes. The server owns each socket's writer goroutine, so the session holds no socket
  state: a bounded queue and send deadline, the socket terminated on overflow, the close
  frame the last item. Sends and closes never block or fail on a dead or slow socket; a dead socket
  surfaces only at receive, where the disconnect seats an AI player.
* No panic from handling a message leaves its handler: one that reaches a game fails that game,
  any other closes the socket as an internal error (1011).
* Liveness is the server's own WebSocket ping (`DefaultSocketConfig`). A client's PING is only
  the client's probe: it is answered with a pong, carrying the ping's id when it names one, once it passes the
  rate limit, before routing, authenticated or not, and touches no session.
* Every socket's read limit is the decoder's buffer limit (`wire.MaxMessageBytes`), set before the
  first read, since a socket takes frames before it authenticates; an oversized frame closes the
  connection with 1009.
* A message that fails validation is answered and logged with only its error type, never its input
  or the decoder's text, which can quote the input.

## Persistence and credentials

The lobby reads what the game server writes, so `store` and the shared `replayfile`, `playerstats` and `achievements` keep the
formats the lobby reads.

* The SQLite file is shared. The game server creates only `played_games`, its index, `player_stats`, `player_recent_places` and `player_achievements`, in the
  lobby's DDL; the lobby creates its own tables when it opens the file. A `played_games` row is the JSON the lobby's `games` and `tournament` packages read.
  Its `timer` is the one the game was played under; rows older than the key have none, so their timer is unknown.
  It reads the lobby's data for two things, through the lobby's views: which seats are accounts,
  human or bot and of which level (`registered_accounts`), whose stats and achievement progress it keeps, and which tournament a game
  belongs to (`tournament_of_game`) (none while the file lacks either view: a finish then warns that `stats-rebuild` must count it later, and
  `stats-rebuild` refuses to run;
  guests and server-run bots have no account). The finish that first completes a game's row adds those accounts' counters to their
  `player_stats`, `player_recent_places` and `player_achievements` rows in the same transaction, so a repeated finish counts nothing twice. A completed game whose stats or
  achievements cannot be read from its records is recorded without that one of the two, and one whose replay does not
  decode without both, for `stats-rebuild` to count.
  The lobby's triggers on `played_games` copy each row's standings (`name`, `user_id`) into its history index
  on every insert and data update, so a write that changes those keys changes what the history finds.
  A `player_stats` row is one slice of a player's games of a type, by the `opponents` they met (`playerstats.OpponentsOf`): all
  people, all bots of one level, or `mixed` for every other table. A game counts in exactly one slice, so the player's total is
  the merge of at most five rows and is never stored. A bot's level is the one in its seat's name (`ai-<level>-N`), else the
  one its account last declared; a bot with neither makes the table `mixed`. Guests are people.
  `player_recent_places` holds one letter per game, its opponents and place in one, for the latest 50 games of each kind
  (`playerstats.RecentPlaces`): at most 250 bytes per player and type, enough for the latest 50 of any kind and of all. Its
  codes are append-only like the counter slots. A tournament's game also counts in its `tournament_player_stats` row, one per player whatever the
  game type.
  Both tables hold a row's stats as an array by position (`playerstats.Stored`, `backend/internal/playerstats/stored.go`), a third of
  the size of named keys. Its counter slots are append-only: a new counter goes last and needs no migration, only `stats-rebuild` to
  count the past games, and a row with more slots than the reader knows is an error, not a silent loss.
  A row's game type (`store/game_types.go`) keeps each mode's and length's `player_stats` rows and history apart, so a new
  mode takes its own type there.
  `Places` is four long for every type, its last slot 0 where three play.
  `testdata/python_rows.json` holds rows Python wrote, and Go must write them byte for byte but for
  `final_score_unit`: every row Go writes ends with that key (`store.FinalScoreUnit`), its final scores
  in tenths.
* A game's row is its id's durable claim: the start insert keeps an existing row and returns
  `store.ErrGameRecorded`, so once a game's start row is written its id is never played again. A
  game that wrote none (abandoned or withdrawn while pending, refused by the engine, or whose start write failed) leaves no claim in the store.
* At startup, once its listener is bound, the server closes every row with no end as `error`, as
  `RecordFailed` would: no game survives a restart, so such a row is a game a crash or a stop past its deadline
  left unfinished. This holds only while exactly one game server writes a database
  (`AUTH_DATABASE_PATH`): a second server on another address would have its live games closed, and
  nothing guards that; the bind only stops a second launch on the same address before the sweep.
* Replay files keep their layout, gzip, owner-only modes and 1 MiB read cap; every path goes
  through an `os.Root`, so no id or link leaves the replay directory.
* A game ticket is an opaque token the lobby mints per seat and sends in the game's creation. The
  session binds it to that game and user: it seats nobody in another game, and nobody at all once
  24 h passed since the game's creation.

## Rulesets

* A game picks its ruleset at setup (`engine.Setup.Ruleset`, a `play.Ruleset`; the zero value is
  `RulesetRonin4P`, the default). Engine state holds that id, never the settings, and reads them with `rules.Of` where a
  rule needs one. A mechanic no ruleset varies is a constant in the package that uses it, never in
  `internal/engine/internal/rules`.
* A `rules.Ruleset` field exists only for a setting the engine reads. Ronin, Tenhou and RRC each have
  a file in `internal/engine/internal/rules` with a four-player and a three-player constructor (`Ronin4P`, `Ronin3P`), and each
  of the two is a `play.Ruleset` of its own. Every constructor lists all its settings, which lint
  holds (`exhaustruct_v5`), and derives none from another ruleset. A new ruleset
  gets both constructors, their cases in `rules.lookupBase`, their tables in `play.Ruleset.Table` and for each its
  own replay profile ID in `internal/wire` (`rulesProfileOf`, `rulesetOfProfile`), so its replays verify under it.
  `GameModeOf` beside them is the only mapping from a ruleset to the wire's `GAME_MODE`, which is absent for four players, and
  `GameTypeOf` the only one to its `GAME_TYPE`, the length.
* `play.Ruleset.Table` is the only statement of how many seats a ruleset plays. Engine code takes seats and
  seat arithmetic from that table, never from `tile.FourPlayer`; `tile.MaxSeats` is only the capacity of per-seat arrays.
  At a three-player table slot 3 of such an array is unused and stays zero, so a loop over a per-seat array goes
  through the table.
* `play.Ruleset.Length` is the only statement of how many winds a ruleset plays. Ronin's two rulesets have a tonpusen
  form (`RulesetRonin4PTonpusen`, `RulesetRonin3PTonpusen`), a ruleset with its own replay profile that shares its hanchan's
  settings in `rules.lookupBase`, so the two cannot drift apart.
* A `play.Ruleset` is a base ruleset and the `play.Variations` on top of it, single rules a table changed
  (`Ruleset.With`); a switch over rulesets goes through `Base`. Only Ronin's four-player rulesets take any
  (`TakesVariations`), and `rules.lookup` applies them. A new one is a `Variations` bit, its case in `rules.varied`
  and its row in `variableRules` (`internal/wire/rules.go`), the one list of the names and values the creation body, the
  replay's overrides and the live `RULE_CHANGES` share. The starting score is the one that takes a number:
  `play.VaryStartingScore` holds its limits, which the lobby (`gameserver/rules.go`) and its frontend
  (`table-rules.ts`) repeat, and packs it into the `Variations` above the flags.
* The table also picks the tiles (`tile.Table.Kinds`: 136, or 108 without 2m to 8m for `tile.ThreePlayer`), the
  wall's shape, the domains of the seed's randomness (`docs/rng.md`) and the step from an indicator to its dora. Each is one switch over the table
  in the package that owns it, and everything else about a mode is a `rules.Ruleset` field. Code asks the ruleset or the
  table for the property it needs, never which mode it is. Tile kinds and ids keep their numbers at every table.
* An explicit wall fits one table: `play.Fixed` four players, `play.SanmaFixed` three. testkit stages both from the
  same `StartWall`, by the ruleset it is given.
* Messages and replays list only the seats of the ruleset's table. The replay loader refuses a seat outside it, a deal or
  final standings that do not list each of its seats once, and a game mode named past the game start.
* A `play.StartPosition` replaces East 1 with even scores. Its `RoundNumber` counts the hands played before it,
  repeats included, and picks the round's wall from a seed. `game.New` refuses a wind the ruleset never plays, a dealer or a nonzero score on
  a seat outside the table, a score that is not in whole hundreds or that busts under the ruleset, a negative count of honba or
  riichi sticks, and scores and sticks that do not add up to one starting score per seat that plays. It does not
  compare `RoundNumber` with the wind and dealer.
* `play.Standings` holds `Points` in tenths of a point, and `Scores` that already include the leftover riichi sticks.
  `Ranked` lists the seats that play by place; seats sharing one go by score, then by distance in turn order from the first dealer.
* `CheckInvariants` holds at every step: each tile of the table's set is in exactly one place and no other tile is in play,
  and the scores and riichi sticks add up to one starting score per seat that plays. Once the game is over, the final scores
  add up to the same total, the points sum to 0 and the places run from 1 without a gap, except that tied seats share a place where the ruleset splits ties.
* A North set aside (`rules.Ruleset.Nuki`, `internal/engine/internal/round/nuki.go`) is its own action, event and call source,
  neither a meld nor a kan: as a meld it would open the hand, as a kan it would score chankan and count toward four kans. Every rule
  that asks whether the first go-around is unbroken counts it, in the round and in the fold of a seat's record alike.
* A live game's ruleset comes from its creation body: an absent `mode` is `RulesetRonin4P`, `"sanma"` is `RulesetRonin3P`, `length` picks the tonpusen form of either, `rules` the variations of a four-player one, and
  `server/create.go` is the only place that reads it (`internal/session/AGENTS.md`, Seed, roster and options). The lobby sends
  `mode` for a sanma room only, and no body selects a Tenhou or an RRC ruleset.

## Engine purity

The engine is synchronous and deterministic: it does no transport and no I/O, reads no clock, starts
no goroutine and draws randomness only from the seed it is given. The caller holds each `Game`; the
engine keeps no registry and no mutable package-level state. `make lint-go` holds this for non-test
code under `internal/engine/`:

* Imports are an allow-list (`engine-purity`, depguard in strict mode): the engine's own packages and
  a short set of pure standard-library packages. When the engine needs
  another pure package, add it to the list; an allow entry is a prefix, so end it with `$` to keep
  `math` from admitting `math/rand`.
* `time` is allowed for its types only: time crosses the facade as values the caller passes in
  (forbidigo holds the rest).
* Package-level variables and `init` functions are rejected (gochecknoglobals, gochecknoinits),
  except read-only tables. Go has no constant arrays, so a small lookup table is a package-level
  `var` array in a file named `lookup_*.go`, the only engine files gochecknoglobals skips; the
  prefix is one no domain file takes, as `table` would (a table record). No lint rule
  holds them read-only, so such a file holds only `var` arrays of values, and no code assigns
  to them. A table too large to write out is a `//go:embed` string, never a `[]byte`, which would be
  mutable state. A table's generator sits beside its package behind `//go:build ignore`.

* No interface abstracts the engine: an interface over it is defined by the server-side package that
  consumes it, when one needs it. The only interfaces the engine declares are sealed sum types,
  since Go has no enum with payloads: an unexported marker method, one struct per variant, and
  `//sumtype:decl` in the interface's doc comment, the only place that directive works.
* A switch over a sum type or an enum lists every variant, which lint holds; a `default:` does not
  cover a missing one. A package that switches over a sum type imports the package that declares it,
  since gochecksumtype does not see through a type alias.
* `Refusal` is a domain outcome, deliberately not an `error`: a player's refused action is an
  expected result. `error` stays for failures that are not one. A state the rules say cannot
  happen, such as the scorer rejecting an offered hand for anything but no yaku, a settled win for
  any reason, or a payment that does not fit its win, panics with `play.EngineFaultError` and is
  never returned; the session's step guard turns it into a failed game.
* `wall.Wall` and `round.CallPrompt` mix receiver kinds on purpose: their readers take the value,
  since callers chain them on non-addressable returns (`g.round.Wall().DoraIndicators()`,
  `g.round.Prompt().Value.Offers(seat)`), and their mutators take a pointer on a held copy.

## Tests

* Rule unit tests sit beside the code they test, in the `internal/engine/internal/` packages. `seam/` covers
  only behaviour observable through the facade, and does not repeat a rule already pinned below it.
  Server tests sit beside the server code and drive it through `net/http/httptest`, with a real
  WebSocket client for a socket route; a test of a ping, a budget or a strike limit shortens the
  `SocketConfig` rather than waiting.
* `seam/testdata/traces.jsonl.gz` is a fixed set of recorded games (`seam/testdata/README.md`) whose
  actions the replay tests play through the engine. A wanted rule change that stops one of them
  playing through raises a question about that data; it is never a reason to leave the change undone.
* The four-player digests (`seam/testdata/four_player_digests.txt`) never move unless a rule change is wanted
  (`seam/testdata/README.md`, Four-player digests).
* A game's scenario tests play it through `internal/engine/internal/testkit`, which stages walls and scripts
  actions. testkit is engine code: it never imports `testing` and never
  asserts, returning values or errors, and it has its own tests. It imports `game`, so only external
  test packages (`package game_test`) use it. A test compares engine states with go-cmp, every
  field exported (`cmp.Exporter`) and empty slices equal to nil.
* Engine state is a value: a slice in it is replaced, never written in place, so a state a caller
  kept stays as it was. A branch test plays two actions from one state and checks the state and
  both branches against fresh replays; one is written for each kind of change that touches a slice.
* The slow checks behind a build tag (`backend/AGENTS.md`, Tests) run by hand:
  `mise exec -- go test -tags exhaustive ./game/internal/engine/internal/hand ./game/internal/engine/internal/shanten`, and for
  the Tenhou corpus
  `TENHOU_AGARI_DIR=<dir of agari-*.jsonl shards> mise exec -- go test -tags tenhou ./game/internal/tenhou/tenhoulog`
  (`TENHOU_MAX_LOGS` caps the logs read).
* `internal/wire` (`FuzzDecode_`, `FuzzDecodeReplay_`) and `internal/messaging`
  (`FuzzParseClientMessage_`) have fuzz targets: whatever a decoder accepts must re-encode to stable
  bytes, and the parser parses or refuses with an `InvalidMessageError`. `go test` replays only
  their seeds (the goldens, the rewritten replays and encoded client messages). Mutation runs take
  every core, so they are by hand only, after a codec or parser change, capped, and their corpus is
  never committed: `mise exec -- go test -run '^$' -fuzz '^<prefix>' -fuzztime=30s -parallel=2 ./game/internal/<pkg>`.
