# Backend (Go)

One Go module (`backend/`) holds both servers. They share one SQLite database and the game server's REST
routes (`docs/architecture.md`), and are kept as untied in code as the compiler allows.

## Layout and boundaries

* `game/` is the game server: the engine, the server side and its tools (`game/AGENTS.md`).
* `lobby/` is the lobby: accounts, rooms, tournaments, the pages' API, its admin CLI and the tournament
  client (`lobby/AGENTS.md`).
* `internal/` holds only the leaves both servers use: formats the game server writes and the lobby reads
  (replay files, the persisted player stats, the character catalogue) and helpers both composition roots
  share (the database file's permissions, the log file).
* `cmd/` holds the repo-wide tools that belong to neither server (the i18n check, the production log check).
* Go's `internal` rule is the main boundary: `game/internal` is reachable only from `game/`,
  `lobby/internal` only from `lobby/`, and `internal/` from both, so neither server can import the
  other. Lint holds the rest in `.golangci.yml` (`lobby-off-game`, `game-off-lobby`, `shared-leaves`,
  `repo-tools-off-servers`): no package under `lobby/` imports `game/`, none under `game/` imports
  `lobby/`, `cmd/` imports neither server, and `internal/`, its tests included, imports nothing of the
  module. So `go list -deps ./lobby/cmd/lobby` holds no `game/` package, and the lobby binary links no
  engine. Today Go's `internal` rule already blocks what the directional rules deny; they guard against
  a future server package outside `internal/`.
* A package moves to `internal/` only when both servers need it and it needs neither server; what the
  lobby needs of a game server package is extracted into such a leaf, never imported.
* Each module path is `github.com/MahjongRepository/ronin/backend/...`, and every command below runs
  from `backend/`.

## Shared database

Both servers open one SQLite file, and each table has one writer:

* The lobby runs every migration (`lobby/internal/db`) and owns the accounts (`players`), sessions,
  rooms' and tournaments' tables. The game server never reads a lobby table: it learns which user ids
  are accounts from the `registered_accounts` view, the lobby's contract for it, and counts no stats
  while the file has no such view.
* The game server owns the writes of `played_games` and `player_stats` (`game/internal/store`), and
  creates both itself, so it may start on a file the lobby has not migrated. The lobby only reads them;
  its migrations keep them as the game server writes them.
* `internal/testdata` pins the seams in both directions, each file checked by a test on each side:
  `lobby_accounts.sql` is the lobby's migrated accounts schema the game tests build,
  `game_server_rows.sql` the rows the game server writes, which the lobby migrates and reads
  (`go test ./game/internal/store -update` rewrites it), and `create_game.json` the game creation's
  request and answer and the seat lookup's answer that follows it.

## Tests

* Test names follow `Test<Subject>_When<Condition>_Should<Expected>`; drop `When<Condition>` only for
  unconditional behaviour (`TestYakuID_ShouldGiveEveryYakuItsTenhouID`).
* A check too slow for every run sits in a `_test.go` file behind a build tag, outside `make test-go`,
  and so does one over data kept only on a developer's machine. `make lint-go` builds with every tag
  (`run.build-tags`), so the file is type-checked and linted on every run.

## Tooling

* Go and golangci-lint are pinned in the repo-root `mise.toml`, and `go.mod`'s `go` line matches the
  pinned Go. The Makefile puts both on `PATH` for its own targets only, so a `go` command typed
  outside `make` goes through `mise exec --`.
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
  its `game` target is the game server alone, which `make run-game-v2-docker` starts as the local
  `game-v2` service (`docker-compose.local.yml`). That compose runs it as the host user, because the
  dev database and the replays are owner-only and the host's lobby reads both, and mounts the whole
  `var/` directory, not the database file, so SQLite's WAL and SHM siblings are the ones the host's
  lobby uses. The container holds `:8712`, and `make run-local-server` and `make run-games` cannot
  kill it: stop it first (`make stop-game-v2-docker`) unless they run in their `DOCKER=1` mode.
