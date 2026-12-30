# Backend (Go)

One Go module (`backend/`) holds both servers. They share one SQLite database and the game server's REST
routes (`docs/architecture.md`), and are kept as untied in code as the compiler allows.

## Layout and boundaries

* `game/` is the game server: the engine, the server side and its tools (`game/AGENTS.md`).
* `lobby/` is the lobby: accounts, rooms, tournaments, the pages' API, its admin CLI and the tournament
  client (`lobby/AGENTS.md`).
* `internal/` holds only the leaves both servers use: formats the game server writes and the lobby reads
  (replay files, the persisted player stats, achievement progress and its catalogue, the character
  catalogue, the text of a stored game's times), the rules of ranked play (`ranks`) and helpers both servers share
  (the database access, CORS, the log file, the `-profiledir` run profiles, the log of command runs).
* `cmd/` holds the repo-wide tools that belong to neither server (the i18n check, the production log check).
* Go's `internal` rule is the main boundary: `game/internal` is reachable only from `game/`,
  `lobby/internal` only from `lobby/`, and `internal/` from both, so neither server can import the
  other and the lobby binary links no engine. Depguard rules in `.golangci.yml`, whose `desc` gives each
  reason, hold the rest: `internal/` imports nothing of the module, not even another leaf (its tests may
  import leaves), and the directional rules between `game/`, `lobby/` and `cmd/`, redundant with Go's
  rule, guard against a server package outside `internal/`.
* A package moves to `internal/` only when both servers need it and it needs neither server; what the
  lobby needs of a game server package is extracted into such a leaf, never imported.
* Package import paths start with `github.com/MahjongRepository/ronin/backend/`. The `go` commands below
  run from `backend/`, the `make` targets from the repo root.

## Shared database

Both servers open one SQLite file through `internal/database`, and nothing else opens it but tests and the
host's `sqlite3`:

* `database.DB` holds two pools. Reads go to query-only connections and see the last commit, so none waits for a
  write, not even one that is itself waiting for the other server's. A write goes through `Write` alone: one
  connection, in a transaction that takes the file's write lock at its start.
* So inside `Write` read through its `tx`: `db` sees the data from before the transaction, and a nested `Write`
  waits forever. Keep network calls and password hashing out of it, since the other server's writes wait too.
* `synchronous=FULL` is on purpose: a commit survives a power cut, for half a millisecond at our write rate.
* A tool that must not change a file opens it with `database.OpenReadOnly`.

Each table has one writer:

* The lobby runs every migration (`lobby/internal/db`) and owns every table not named below. The game
  server reads the lobby's data only through its `registered_accounts` and `tournament_of_game` views
  (`game/AGENTS.md`, `lobby/AGENTS.md`).
* `tournament_player_stats` is the one table both write: the lobby's migrations create it and the lobby
  deletes a tournament's rows with the tournament; the game server reads and writes the rows' stats.
* The game server owns the writes of `played_games`, `player_stats`, `player_recent_places`,
  `player_achievements` and `player_ranks` (`game/internal/store`), and creates all five itself, so it may start on a file the lobby has not migrated. The lobby only reads them;
  its migrations keep them as the game server writes them.

With `GAME_SAVE_RUNNING_GAMES=on`, the local default, the game server alone keeps the running games in a second file beside it, named after it with `-live` (`ronin-live.db`). A commit there does not wait for the
disk; `LiveGames.FlushEvery` flushes the file every second, so a power cut may take back about the last second of a game, and a killed process nothing. No
backup holds it. `drop_saved_games` (`bin/local-settings.sh`) deletes it before a local bot or tournament run starts its game server.
* A time in `played_games` is written and read through `internal/gametime` alone: the columns are compared as
  text, so another spelling of the same instant sorts wrong.
* Fixtures in `internal/testdata`, read by tests on both sides, pin these seams.

## Tests

* Test names follow `Test<Subject>_When<Condition>_Should<Expected>`; drop `When<Condition>` only for
  unconditional behaviour (`TestYakuID_ShouldGiveEveryYakuItsTenhouID`).
* A check too slow for every run sits in a `_test.go` file behind a build tag, outside `make test-go`,
  and so does one over data kept only on a developer's machine. Add a new tag to `run.build-tags`
  in `.golangci.yml`, so that `make lint-go` still type-checks and lints the file on every run.

## Tooling

* Go and golangci-lint are pinned in the repo-root `mise.toml`, and `go.mod`'s `go` line matches the
  pinned Go: raise the two together.
* `make format-go` rewrites files. There is no Go typecheck target: `make lint-go` stands in.
  `make test-go`'s race pass leaves out the engine (`game/internal/engine`) and `game/seam`, which start
  no goroutine and are slowest under `-race`, so an engine change runs
  `mise exec -- go test -race ./game/internal/engine/... ./game/seam/...` itself: the engine's facade tests
  live in `game/seam`. Its shuffled pass is never cached, so a test that reads a file outside the module
  (`telegraf.conf`) still runs every time.
* Go has no release-age setting like the 7-day cooldown npm applies here, so it is a convention.
  Add or upgrade a dependency only at an explicit version published at least 7 days ago:
  `mise exec -- go list -m -json <module>@vX.Y.Z` prints its `Time`, then
  `mise exec -- go get <module>@vX.Y.Z`, one module at a time. Never `go get <module>@latest` or
  `go get -u`, which take a version published minutes ago. A security fix younger than 7 days is the
  one exception, and the commit body says so.
* `make vuln-go` runs govulncheck over the module. It needs the network, so it is not part of
  `make run-all-checks`: run it after adding or upgrading a dependency.
* Production runs both servers from the release image `deploy/Dockerfile` builds (`deploy/AGENTS.md`);
  its `game` target is the game server alone, which `make run-game-docker` starts as the local
  `game` service (`docker-compose.local.yml`). That compose runs it as the host user, because the
  dev database and the replays are owner-only and the host's lobby reads both, and mounts the whole
  `var/` directory, not the database file, so SQLite's WAL and SHM siblings are the ones the host's
  lobby uses. The container holds the checkout's game port, and the targets that
  free that port by killing its listener (`make run-local-server`, `make run-games`,
  `make run-tournament`) cannot kill it: stop it first (`make stop-game-docker`), except for a run with
  `DOCKER=1`, which takes the container over.
