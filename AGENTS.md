# Ronin

Language rules (code, Python, Go, JavaScript/TypeScript) come from the shared user rules. This file and
the nested `AGENTS.md` files add only what is specific to ronin, and win where they conflict. Each
nested `AGENTS.md` holds the architecture and rules of its directory, down to subsystems; before
planning work, read every `AGENTS.md` on the path to the code it touches
(`git ls-files '*AGENTS.md'`).

## Repository layout

Ronin is a Riichi Mahjong game server and browser client.

* `backend/`: one Go module holding both servers, split into `game/`, `lobby/` and the leaves both share
  (`backend/AGENTS.md`); `docs/architecture.md` says what they share.
  * `backend/game/`: the game server (WebSocket, MessagePack): `game/cmd/gameserver`, its tools, the
    engine and the server side under `game/internal/`.
  * `backend/lobby/`: the lobby server (auth, rooms, tournaments, the API the lobby pages draw from):
    `lobby/cmd/lobby`, its admin CLI `lobby/cmd/lobby-admin` and its code under `lobby/internal/`.
  * `backend/internal/`: the leaves both servers use; `backend/cmd/`: the repo-wide tools.
* `frontend/`: Vite / npm on Node. Two apps, each its own package built separately, sharing source from
  `frontend/shared/`.
  * `frontend/lobby/`: the lobby's single-page app (TypeScript / lit-html).
  * `frontend/game_v2/`: the game client (TypeScript / lit-html).
  * `frontend/shared/`: TypeScript source both apps import (`@ronin/shared/*`), checked by the lobby's
    toolchain.
* `deploy/`: spot playbook, production compose and the Docker image.
* `docs/architecture.md`: the map of how the lobby, rooms, tournaments and the game server fit together.
* `docs/tournament-api.md`: the tournament API for external managers: starting games, the snapshot and the
  events socket.
* `docs/replay-format.md`: the stored replay file format; read before changing how replays are encoded or served.
* `docs/game-rules.md`: the Riichi ruleset the engine implements; read before rule work.
* `docs/rng.md`: how the seed becomes the walls, the first dealer and the seating, and what
  `make measure-wall` reports for it; update it with any change to the Go engine's
  `backend/game/internal/engine/internal/rng`.
* `docs/i18n.md`: the language contract and the ja/en/ru glossary.
* `docs/game-client-look.md`: the v2 game client's look. Before any v2 board work, read its core (the
  principles and the composition decisions) plus the section for the zone you touch, and change it where
  it contradicts common sense or the mobile references.
* `thoughts/`: plans and other planning artifacts; gitignored, never shipped, shared by every worktree (Worktrees).
* `var/`: the local runtime data of both servers (the dev database, replays, logs, profiles); gitignored,
  created by the scripts that write it.

## Commands

The `Makefile` lists the targets; the non-obvious ones:

* `make run-local-server [DOCKER=1]`: the Go game server, the lobby and a Vite dev server per frontend app
  together, on this checkout's ports (Worktrees) and killing whatever holds them, with `.env.local` sourced when
  present. `DOCKER=1` runs the game server as its container (`backend/AGENTS.md`, Tooling).
  Easy and medium bots are offered when `ronin-bots` is built in `BOT_ROOT` (`cargo build --release -p ronin-bots`
  in its `rust/`) or `GAME_BOT_BINARY` names it, never with `DOCKER=1`.
  To see the app in a browser, drive it with the `agent-browser` skill plus this project's
  `app-browser` skill (`.claude/skills/app-browser/`).
* `make test`: the Go tests of both servers, an alias of `make test-go`.
* `make profile [BENCH=game|lobby|<benchmark>]`: benchmark and profile both servers: the game server's full
  game (`engine`, `router`, `socket`) and the lobby's page requests and room starts (`pages`, `rooms`).
  `make profile-compare BASE=<checkout> [BENCH=...]` is the A/B against a baseline checkout. The
  `optimize-engine` skill drives both, for either server, and `make update-pgo` regenerates the profile
  the game server ships and its benchmarks build with; the lobby ships without one.
* `make run-games [GAMES=n] [TABLES=t] [MODE=m] [NET=bad] [DOCKER=1]`: play bot games on fresh servers,
  `t` tables at a time, with the Rust `mahjong-bot` repo at `BOT_ROOT` (default `~/work/mahjong-bot`),
  which it builds. `MODE` is the bots' `--mode` (`chaos` misbehaves on purpose); `NET=bad`, meant for
  `MODE=chaos`, puts a faulty proxy chain between the bots and the servers. It stops on an incomplete
  game, a replay mismatch or an unexpected log finding (`bin/run-bots-games.sh`). Its side effects: it
  **wipes** `var/logs/{game,lobby,net}` and the bot repo's logs (so one run at a time per `BOT_ROOT`; a
  second one stops), kills whatever holds this checkout's lobby and game ports, and writes the dev database through a new tournament per run, so its games show
  on the dev lobby's history and its four bot accounts per table and the tournament's owner get fresh
  API keys.
* `make profile-games`: the `make run-games` run, with its side effects, at production's INFO logging
  with both servers' profiles: where real games spend the servers' CPU. `make profile` measures
  changes.
* `make run-tournament`: eight bots on a new tournament's page, fresh servers and the dev database,
  managed by `backend/lobby/cmd/tournament-client` through the tournament API (two shuffled tables, both followed
  to their end); every API response and event goes to `var/logs/tournament/manager.log`. It wipes only
  `var/logs/tournament` and kills whatever holds this checkout's lobby and game ports.
* `make measure-wall [MEASURE_ARGS=...]`: the statistics of the engine's seeds, dealers and walls
  (`docs/rng.md`). A statistical warning is printed, never a gate.
* `make generate-fixtures`: regenerate the v2 game client's replay fixtures and seat transcripts from
  the Go server's `backend/game/cmd/fixtures` (`backend/game/AGENTS.md`, Seat transcripts and Replay fixtures).
  `make fixtures-check` (a `run-all-checks` gate) fails when a committed file no longer matches what
  the Go server records or sends a seat.
* `make run-all-checks`: every gate in order, stopping at the first failure. It **rewrites files**
  (it runs every formatter) and **always exits 0**, so success is only the final
  `All checks are good` line; a failure prints `❌ CHECK FAILED` with the failing gate's output.

## Worktrees

Several checkouts run their stacks and checks at the same time.

* `bin/worktree-settings.sh` gives each checkout its own ports, container names, session cookie and
  `agent-browser` session; every script that starts something sources it. The main checkout keeps the
  well-known ports (lobby `:8710`, game server `:8712`, Vite `:5173` and `:5175`); a linked worktree
  takes the lowest free slot on first use, kept in its git directory and freed when git removes the
  worktree. Run it to see the values, or load them with `eval "$(bin/worktree-settings.sh)"`; never write
  a port into a script or a command. A variable already set in the environment wins.
* A new local port, container or cookie gets its value there, for the main checkout and for a slot.
* `var/` is per worktree, so its database starts empty.
* After `git worktree add`, `make setup-worktree` links `thoughts/` and installs the frontends (the
  ticket hub does both itself).
* `thoughts/` in a worktree is a link to the main checkout's folder, and git does not keep what is in it.
  Never delete, empty or move it as a whole; delete what your own work made, by its name.
  `bin/guard-thoughts.py`, a hook of Claude Code (`.claude/settings.json`) and Codex
  (`.codex/hooks.json`), refuses the shell commands that would. It reads the command's text, so a
  script that deletes the folder gets past it.

## Workflow

* While iterating, run only the tests your change touches (a frontend file:
  `cd frontend/<app> && npx vitest run <path>`), plus the lint and typecheck targets: `make lint` (`make lint-go` plus
  `make check-i18n`) is backend only and runs without `make install-frontend`, which
  `make lint-frontend` and `make typecheck-frontend` need.
  `make test` and `make run-all-checks` are slow, and the latter rewrites files, so they run once, at
  the end. A `go` command outside `make` goes through `mise exec --`, and a Go engine change has its
  own race run (`backend/AGENTS.md`, Tooling).
* Every checkout and agent shares one VM, and heavy runs on top of each other hang it. Heavy is what
  drives browsers, encodes video or plays many games: a recording (the `flow-video` skill, any ffmpeg
  encode), `npm run visual-check`, a scripted screenshot run over several pages, `make run-games`,
  `make run-tournament`, any `make profile*`, `make update-pgo`, a Docker build. Lint, typecheck, tests
  and `make run-all-checks` are not, and never wait. Before each heavy command, wait until the 1-minute
  load average is under half the cores:
  `timeout 15m sh -c 'until awk -v n="$(nproc)" "{ exit !(\$1 < n / 2) }" /proc/loadavg; do sleep 20; done'`.
  Run the wait in the background if your shell tool's timeout is shorter, and start the command only once
  it succeeds. Run one heavy command at a time, subagents included. If the wait times out (exit 124),
  find what holds the load with `ps -eo pid,pcpu,etime,args --sort=-pcpu | head` and tell the user; never
  kill a process you did not start.
* When wrapping up work that changed files, run `make run-all-checks` and report which checks ran.
* A visual change is checked in the browser (`frontend/AGENTS.md`, UI changes).
* When a step needs no input from the user, keep going. The local stack is disposable: restart
  `make run-local-server` and free its ports without asking. Stop and ask only when you cannot continue
  without the user, or before a step reserved for them:
  * `make run-games`, `make profile-games` and `make run-tournament`, for their side effects; tests and
    `make run-all-checks` are the verification.
  * every `make -C deploy` target, because each acts on the production server (`TARGET` defaults to
    `prod`), except the read-only `spot-status`, `spot-check-logs-errors`, `spot-metrics`,
    `spot-metrics-sql` and `spot-backup-list`. `spot-check-logs-errors` builds the working tree's
    `backend/cmd/check-logs`, uploads it and runs it on the server, so it is read-only only while that
    tool is.
  * anything destructive outside the disposable local stack.
* After a structural change, update the nearest `AGENTS.md` it invalidates; after a rule change,
  update `docs/game-rules.md` and the players' rules page at `/man`
  (`backend/lobby/internal/web/templates/man.*.html`). Keep `AGENTS.md` to architecture, invariants and rules the code
  cannot show: no route or message tables, enum value lists, env var lists or exhaustive file
  inventories, because the code is their reference.
* Commit subjects use `feat:` / `bug:` / `chore:` prefixes (`bin/release-notes.sh` groups by them); a
  performance change also carries a trailing `!perf` (`optimize-engine` searches for it).

## Project rules

* Before adding a test, name the plausible failure for a player, operator or API consumer, or the
  domain, security or data invariant it would violate, and cover it at the cheapest layer that reliably
  detects it. When existing checks catch it or no distinct risk remains, adding no test is a normal
  answer. A bug fix gets a regression test.
* Never test an implementation detail for its own sake: wording, labels, DOM structure, a default or
  exact number read back, a call to a mock, every field or flag in turn. The same thing is worth a test
  when it is a contract (a credential policy, a minimum tap target, riichi with a kan, a message sent
  twice). For layout, assert the invariant (no overlap, a size that never shrinks as the window grows,
  a neighbour step bound), not the pixels of one viewport. A same-build encode and decode proves no
  compatibility: that takes a committed or cross-language fixture.
* When changing a scenario, remove the assertions in it that have become redundant.
* A test earns its place by pinning behaviour that could plausibly break: a subtle domain rule
  (goshashonyu rounding of an exact 500 remainder), a layered decision (pon over chi, then seat
  distance) or a counting edge. Test outcomes, not internal mechanics, and do not restate the
  framework or the implementation (constructor fields read back, `isinstance` checks, a constant's value).
* Keep committed suites lean: essential flows and fixed bugs, one scenario per test, no scenario
  twice. Before adding a test, extend the scenario's existing test with an assertion. To probe a
  nuance, write a throwaway test or script in the scratchpad and delete it once answered.
* Test names follow each area's pattern: `backend/AGENTS.md` (Tests) for Go,
  `frontend/AGENTS.md` for the apps.
* Never wait out a real timer or delay in a test; shorten it through configuration or an injected
  value, and cover the deadline itself once.
