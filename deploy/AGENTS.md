# Deploy conventions

The production deploy layer: a [spot](https://github.com/umputun/spot) playbook (`spot.yml`) and a
production `docker-compose.yml` (Traefik + lobby + game) under `/opt/ronin/` on the server, run from
a workstation through `make -C deploy <target> TARGET=<env>`. `TARGET` picks the gitignored
`spot-env.<env>.yml`, which holds the host, SSH user and domain, so the repository holds none of them.
`README.md` is the runbook for a new server. The root `AGENTS.md` (Workflow) says which targets need
the user's request.

## Architecture

* `.github/workflows/release.yml` is the only path that builds the image (`Dockerfile`) and pushes it
  to GHCR as a public package, so the deploy never builds, pushes or runs `docker login`.
* `.github/workflows/create-release.yml` cuts a release of the version `main` is already at (the
  release skill sets it; the workflow never commits) and then calls `release.yml` itself: its pushes
  use `GITHUB_TOKEN`, which starts no workflow, so that call is the only thing that builds a release
  cut this way.

## Conventions

* **Image is hardcoded** in `docker-compose.yml`, no image or tag variables. `APP_VERSION` and
  `GIT_COMMIT` are baked in at build time; never set them in compose or `.env`.
* **Setup once, deploy many.** Bootstrap writes `/opt/ronin/.env` and `.env.system` only when they are
  missing, and deploy never touches them, so a key added to a `.env*.example` file reaches only a
  fresh server: add it to the server file by hand.
* **Deploy never goes through `down`.** `docker compose up -d --remove-orphans` recreates only the
  changed services; a change to service names or port bindings needs a manual `down` first. Every
  deploy also uploads `Makefile.server` as `/opt/ronin/Makefile`, the box's manual controls.
* **Deploy prunes unused images.** Once the new services are healthy, deploy removes every image no
  container, running or stopped, uses, so no local copy of the previous release survives: a rollback
  pulls its version tag from ghcr and tags it `:latest`, which both services run, before
  `docker compose up -d`. An image of 0.53.0 or older also needs that release's `config/traefik-dynamic.yml`: Traefik
  set the hashed assets' cache header then, and under today's config that lobby's assets go out without one. Rolling back past the Go lobby's first release also needs the backup the
  deploy took first restored (`restore.sh`): its migration `0006_players_flattened` rebuilds
  `players` without the `data` column, which the older image cannot read. So does rolling back past
  `0014_player_stats_slices`, which recreates `player_stats` empty with a wider key: the older game server
  cannot write it, and the finish of every completed game fails. The same holds for
  `0016_player_stats_by_opponents`, which changes that key again, and for `0017_achievement_days`, which replaces the
  achievements' `data` column.
* **Deploy refuses live games.** Recreating the game container drops every game on it, so
  `spot-deploy` refuses to run while the game server holds a started or pending game (`spot.yml`, the
  deploy's first command). It interrupts no game running when it starts; only one created during the
  deploy can fall to the recreate, so report a game as interrupted only with evidence from that deploy.
* **A release's deploy ends with maintenance mode off.** The release skill turns it on before the
  release; once `spot-deploy` succeeds and the new version answers, turn it off without asking (the
  skill's Step 9). After a failed deploy it stays on.
* **Bounded shutdown.** Each server bounds its own graceful stop inside compose's `stop_grace_period`
  of 15 s, before docker's SIGKILL: the lobby drains its HTTP server, closes its sockets with 1012 and
  closes the database last within 14 s (`backend/lobby/cmd/lobby`); `docs/architecture.md` gives the
  game server's bound and order.
* **The WebSocket settings carry behaviour** and live in each server's code, not in compose or a
  launcher: the lobby's in `backend/lobby/internal/socket`, the game server's in its own.
  * The lobby's ping every 20 s with a 20 s timeout is its only liveness check: without it dead sockets stay
    open.
  * The lobby's read limit of 8192 bytes caps a frame before buffering. The cap is twice the room
    message limit; keep it in step with that limit. An oversized frame closes the socket with 1009.
  * No per-message deflate: frames average about 13 bytes, so deflate costs CPU per frame and saves
    nothing, and with it off browsers get what the bot client (which never offers it) gets, so bot
    runs measure production's send path.
* **Traefik routes only known socket paths.** `game-ws` matches `/ws/` plus a lowercase UUID, the
  form of every game id the lobby creates, alone or with `/observe` after it, `lobby-ws` matches exactly the lobby's socket routes
  (the `router.Socket` routes under `backend/lobby/internal`), and the lobby catch-all excludes `/ws/`, so any other
  socket path gets Traefik's own 404 and reaches no service: a socket path an app drops stops at the
  proxy, not at the game server's auth timeout. A new socket path, or another game id form, needs
  its router changed with it.
* **HTTP compression is Traefik's.** The `compress-text` middleware (`config/traefik-dynamic.yml`)
  compresses an allowlist of static text types and sits only on the routers
  serving them, never the WebSocket ones; the apps add no GZip middleware. HTML and JSON stay out of
  the allowlist (BREACH): pages carry a CSRF token beside reflected input, bot API answers carry keys.
  A response the app already encodes (the gzip replay files) passes through as is. So do the hashed
  JS, CSS and SVG files of both apps: Traefik's Brotli level is fixed and low, so each build writes a
  maximum-level `<file>.br` beside them (`frontend/shared/build-plugins/brotli-copies.mts`) and the lobby sends
  that copy to a browser that takes Brotli (`backend/lobby/internal/web/assets.go`). Any other client, and a file
  without a copy, gets the plain file, which Traefik compresses.
* Immutable asset caching applies only to the Vite-generated `assets/` directories of the lobby
  and game client, whose filenames contain content hashes. Entry HTML, manifests and public files
  outside those directories must not receive that policy. The lobby sets it, on a file it found
  (`backend/lobby/internal/web/assets.go`), never Traefik: Traefik would put it on a 404 too, and a tab that
  asked for a file during another release would keep that 404 for a year.
* Per-service settings live in compose `environment:`, secrets only in `.env`. A deployment-specific
  setting has no default (`backend/lobby/cmd/lobby/config.go`,
  `backend/game/cmd/gameserver/config.go`), so a new one is added here or the service fails to
  start and the deploy's health gate stops. A release that adds, renames or removes a required
  setting needs the new image and the new compose together: ship it with `spot-deploy`, which uploads
  compose and pulls in one task, never `spot-update` or the box's `make update`, which pull the new
  image under the old compose. Rolling such a release back needs the old compose too.
* **The server-run bots' binary is private and copied by hand** to `/opt/ronin/bots/ronin-bots`
  (`README.md`, Server-run bots). Deploy only creates the directory: never add the file to the repo, the
  image or the playbook, and never write or delete anything in that directory from a task.
* **One cgroup slice per service.** Each compose service sets its own `cgroup_parent`
  (`ronin-<service>.slice`), so the host collector finds every container's CPU, memory and OOM
  numbers at `/sys/fs/cgroup/ronin.slice/ronin-<service>.slice/` (systemd reads `-` in a slice name
  as nesting). A new service gets its own slice.
* **Traefik's metrics port is loopback-only.** The Prometheus endpoint has its own `metrics`
  entrypoint, published on `127.0.0.1:8082` for the host collector; it must never get a router or a
  public binding.

## Metrics collector

* **A host timer, not a container** (`ronin-metrics.timer`, `scripts/collect-metrics.sh`, Telegraf
  `--once`). Provisioning installs the checksum-pinned release binary, never the `.deb`, which enables
  a daemon. `spot-deploy` never touches the collector: after a change to the config, the script or
  the units, `spot-monitoring` re-applies them. The script, not Telegraf, owns indexes and retention,
  and runs them even when collection fails.
* **Agents read metrics through two read-only tasks** (the `read-metrics` skill has the usage).
  `metrics-report` runs the monitoring page's own assembly in the lobby container; `metrics-sql` runs
  `sqlite3 -readonly` on the host, so it works when the lobby is down. A value passed with `-e` lands
  in a double-quoted remote `export`, so `spot-metrics-sql` refuses SQL holding a
  backtick, `$` or `"`, or starting with `.`, since `metrics-sql` runs as root and sqlite3 (in
  `-safe` mode as well) would run it as a dot-command.
* `metrics.db` is written only by the collector and is not backed up. The config and the script take
  their paths and URLs from the environment, so the same files run locally against
  `make run-local-server`.
* **The schema is a contract.** `config/metrics-schema.sql` is the captured `.schema` of a run that
  exercised every source, and the lobby reader and its tests rely on it. A change to the config, the
  inputs' field lists or the Telegraf version means repeating the local proof (the collector run against
  `make run-local-server`, a local Traefik with the compose metrics flags and containers started
  with `--cgroup-parent=ronin-<service>.slice`) and refreshing that file. Telegraf's `.schema` text
  order is not deterministic, so compare schemas semantically. This query is the tool for it: run it
  on the server's DB and on a DB built with `sqlite3 fixture.db < config/metrics-schema.sql`, then
  diff the two outputs.

  ```sql
  SELECT 'col', m.name, c.name, c.type FROM sqlite_master m, pragma_table_info(m.name) c
    WHERE m.type = 'table' UNION ALL
  SELECT 'idx', m.name, l.name, group_concat(i.name, ',' ORDER BY i.seqno) FROM sqlite_master m,
    pragma_index_list(m.name) l, pragma_index_info(l.name) i WHERE m.type = 'table'
    GROUP BY m.name, l.name ORDER BY 1, 2, 3;
  ```
* Why each workaround exists, since neither file carries comments:
  * `table_update_template`: Telegraf creates a table from the first row it writes, so a later row
    with a new column (`loop_lag_max_ms` is `null` until the first lag sample, a missing file has no
    size) would fail the write.
  * `batch_transactions` with `metric_batch_size` far above a run's rows (about 60): without them the
    output commits row by row, or in batches of 1000 rows, so a reader could see part of a Traefik
    scrape, and a failed write could leave one for good; the lobby reads a series missing from a
    scrape as an exporter restart and would count its whole total again on the next one.
  * `time_*` only for `cpu`: the `usage_*` row is a half-row over a 500 ms window; the reader
    computes usage from the cumulative times.
  * Every input lists exactly the fields the reader uses (`fieldinclude`, never `fieldpass`), so the
    schema does not follow the kernel or a plugin's additions; a filter that removes every field
    drops the metric, which is how `kernel` keeps only its `pressure` rows.
  * Integer timestamps (`_time_integer_format=unix`): SQLite's date functions return NULL for
    Telegraf's text timestamp form.
  * The `boot` tag on every row (the wrapper exports `BOOT`, the first 8 characters of the kernel
    boot id): a reset identity, because tables carry slightly different timestamps and cannot be
    joined by time. `omit_hostname` keeps a constant tag out; `boot` is in the Traefik `taginclude`
    because that filter would otherwise drop the global tag too.
  * `--strict-env-handling`: an unset `${VAR}` without a default stays literal, so every variable
    the config needs either has a `${VAR:-default}` or is exported by the wrapper (`BOOT`,
    `METRICS_DB`).
  * The journal-mode open before Telegraf (`PRAGMA journal_mode=DELETE`): rollback mode is what the
    lobby's read-only mount can read (WAL needs a writable `-shm`), and opening the database first
    recovers a half-written transaction.

## Logs and backups

* Containers log to **journald** only; there are no application log files on the server. They write to
  their own journal namespace, `ronin`, through Docker's `syslog` driver (Docker's `journald` driver has no
  namespace), so its size and age caps are the app's alone: host noise (sshd, UFW, systemd) never evicts app
  lines. Docker fails to start a container whose syslog socket is missing, and the namespace's socket unit
  stops itself when nothing needs it, so `setup-journald` pins it (`StopWhenUnneeded=no`), orders Docker after
  it, and `deploy` refuses while it is down. The namespace forwards nothing to rsyslog, so its 60 days
  are the app's one long-term store; Docker's own bounded cache behind `docker compose logs` (dual
  logging) is a short second copy outside that policy.
* **A command run in a container logs to that container's app log.** Docker's log driver sees only PID 1's output, so
  compose points `COMMAND_LOG_FILE` at `/proc/1/fd/1`, the server's own stdout, and `lobby-admin` and
  `stats-rebuild` write a `command started` and a `command finished` line there
  (`backend/internal/commandlog`; `README.md`, Querying logs). A failed run is an error line, so the log check
  reports it; one refused for wrong arguments (exit code 2) is only a warning, which it leaves out. It works for `docker compose exec`, as the containers' own user.
* The log check (`backend/cmd/check-logs`) reads both journals, the `ronin` namespace and the host
  journal's `CONTAINER_TAG=ronin` lines from before the switch, until those age out. JSON output from
  `journalctl` needs `--all`, or a line over 4 KiB reads as null.
* The lobby drops the access log lines of its own successful `/health` checks (the compose healthcheck,
  every 30 s); a failed check or one from another host is still logged.
* **The log check runs on the host, not in a container**, so it works while the lobby is down.
  `spot-check-logs-errors` cross-compiles it for linux/amd64 into the gitignored `deploy/build/` and
  uploads that binary before running it, so an uncommitted edit to its source reaches production on
  the next check, without a deploy. It runs as root, so it lives in root-owned `/opt/ronin/scripts`,
  never in `/tmp`.
* Host-side ops use no Python, and the host has no `jq`: a host-side script reads JSON with the `sqlite3` CLI's JSON
  functions (deploy's live-game gate), and refuses anything that is not the expected value.
* An hourly systemd timer backs up the database and replays with restic to a repository on the
  **same host**, so a backup made by this repo does not leave the box (`README.md`).
  Production also syncs that restic repository to Dropbox through a hand-made rclone unit and a
  systemd drop-in on the host, outside this repo and outside deploy: provisioning a new server does
  not recreate it. The drop-in hangs off `ronin-backup.service`, so keep that unit's name; a snapshot a
  deploy takes reaches Dropbox with the next hourly run.
* **Retention and the repository check are their own daily unit** (`ronin-backup-maintenance`), so a failed
  prune or check never stops a backup or its Dropbox copy.
* **Deploy backs up first.** The lobby migrates the database on start, so `deploy` (after its
  live-game gate) and `update` run `backup.sh` before touching the services and stop if it fails;
  retention keeps every snapshot of the last 7 days, so a second deploy on the same day does not
  prune the first one's. `data/backup-staging` belongs to `backup.sh`, which deletes the directory on
  exit, and `restore.sh` reads that path from a snapshot; anything else that stages files uses its own
  directory.
* **One lock for the repository** (`/run/ronin-backup.lock`): `backup.sh`, `backup-maintenance.sh`,
  `restore.sh` and the Dropbox sync hold it for their whole run, so no backup reads a half-restored
  database or replay directory. Anything else that touches the repository takes it too. restic's own lock
  file outlives a killed run and blocks every later one, so each script clears stale ones with
  `restic unlock` once it holds the lock.

## Stats rebuild

* The user runs `docker compose -f /opt/ronin/docker-compose.yml exec game /app/stats-rebuild` after a
  deploy that changes the stat counters, their slices or what an achievement slot counts (`backend/game/AGENTS.md`,
  Stats rebuild). It rewrites `player_stats`, `player_recent_places`, `tournament_player_stats` and `player_achievements`, and is safe while games run. Without flags, any missing or unreadable replay makes it list their ids and write nothing;
  `-skip-unreadable` skips exactly those games.
  Past `0014_player_stats_slices` every stats page is empty until it runs, so run it right after that deploy.
  Past `0016_player_stats_by_opponents` the totals stay, but every old game with a bot shows as mixed and the recent
  games chart is empty until it runs, so run it right after that deploy. The migration itself levels the bot accounts that
  had played by then, the retired ones included, so nothing has to reconnect first.
  Past `0017_achievement_days` every achievement earned in games is missing until it runs, so run it right after that deploy.
  After any later change to the achievement catalogue it brings back the days of the old unlocks.
