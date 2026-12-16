# Deploy conventions

The production deploy layer: a [spot](https://github.com/umputun/spot) playbook (`spot.yml`) and a
production `docker-compose.yml` (Traefik + lobby + game) under `/opt/ronin/` on the server, run from
a workstation through `make -C deploy <target> TARGET=<env>`. `TARGET` picks the gitignored
`spot-env.<env>.yml` (copied from `spot-env.example.yml`), which holds the host, SSH user and domain, so the repository holds none of them. `README.md` is the
runbook for a new server and lists the targets.

## Architecture

* `.github/workflows/release.yml` is the **only** path that builds the image (`Dockerfile`) and
  pushes it to GHCR as a public package. One image serves both services, each compose service picking its command. The deploy Makefiles have no build or push target, and the
  deploy has no `docker login`.
* `.github/workflows/create-release.yml` cuts a release of the version `main` is already at (the
  release skill sets it; the workflow never commits) and then calls `release.yml` for the image:
  its pushes use `GITHUB_TOKEN`, which starts no workflow, so that call is the only thing that builds
  a release cut this way.
* `Makefile.server` is uploaded to `/opt/ronin/Makefile` on every deploy for manual control on the
  box; the spot service-control tasks call its targets.

## Conventions

* **Image is hardcoded** in `docker-compose.yml`, no image or tag variables. `APP_VERSION` and
  `GIT_COMMIT` are baked in at build time; never set them in compose or `.env`.
* **Setup once, deploy many.** Bootstrap creates `/opt/ronin/.env` (app secrets) and `.env.system`
  (backup secret) from the `.env*.example` files; deploy never touches them. A key added to an example
  reaches only a fresh server — add it to the server file by hand.
* **Deploy never goes through `down`.** `docker compose up -d --remove-orphans` recreates only the
  changed services; a change to service names or port bindings needs a manual `down` first. The
  deploy gates on both services' `/health` and a running Traefik.
* **Deploy refuses live games.** Recreating the game container drops every game on it, so the deploy's first
  command refuses while the game server's `/status` counts a started or pending game (`spot.yml`); a box with no
  game server still deploys. A game created after the check still falls to the recreate.
* **Bounded shutdown.** The lobby's uvicorn command passes a graceful-shutdown timeout (uvicorn
  otherwise waits forever for a client whose transport is stalled), and `stop_grace_period` leaves
  room after it for the lifespan shutdown and the database drain before docker's SIGKILL. The game
  server bounds its own stop to just under that grace period (`cmd/gameserver`).
* **Liveness is the WebSocket protocol ping.** The lobby's uvicorn command (and its local launchers in
  `bin/`) pins the `--ws` ping flags; the lobby runs no ping of its own, so removing the flags leaves
  dead sockets open. The game server pings from its own socket settings.
* **Frame size is capped before buffering.** The lobby's uvicorn command (and its local launchers in
  `bin/`) pins `--ws-max-size`: uvicorn otherwise buffers a 16 MiB frame before the app's own size
  checks run. The cap is twice the room message limit; keep it in step with that limit. An oversized
  frame closes the socket with 1009. TestClient bypasses uvicorn, so no test pins this. The game
  server sets its read limit in code, to the wire's message cap.
* **No WebSocket compression.** The lobby's uvicorn command (and its local launchers in `bin/`)
  passes `--ws-per-message-deflate false`, and the game server disables it in code: frames average
  about 13 bytes, so deflate costs CPU per frame and saves nothing, and with it off browsers get what
  the bot client (which never offers it) gets, so bot runs measure production's send path.
* **HTTP compression is Traefik's.** The `compress-text` middleware (`config/traefik-dynamic.yml`)
  compresses an allowlist of static text types (JS, CSS, SVG, XML) and sits only on the routers
  serving them, never the WebSocket ones; the apps add no GZip middleware. HTML and JSON stay out of
  the allowlist (BREACH): pages carry a CSRF token beside reflected input, bot API answers carry keys.
  A response the app already encodes (the gzip replay files) passes through as is.
* Immutable asset caching applies only to the Vite-generated `assets/` directories of the lobby
  and game client, whose filenames contain content hashes. Entry HTML, manifests and public files
  outside those directories must not receive that policy.
* Per-service settings live in compose `environment:`, secrets only in `.env`. A deployment-specific
  setting has no default (`backend/lobby/AGENTS.md`, Configuration; `backend/game_v2/cmd/gameserver/config.go`), so a new one must be added here or the service fails
  to start and the deploy's health gate stops. A release that adds, renames or removes a required
  setting needs the new image and the new compose together: ship it with `spot-deploy`, which uploads
  compose and pulls in one task, never `spot-update` or the box's `make update`, which pull the new
  image under the old compose. Rolling such a release back needs the old compose too.
* **One cgroup slice per service.** Each compose service sets its own `cgroup_parent`
  (`ronin-<service>.slice`), so the host collector finds every container's CPU, memory and OOM
  numbers at `/sys/fs/cgroup/ronin.slice/ronin-<service>.slice/` (systemd reads `-` in a slice name
  as nesting). A new service gets its own slice.
* **Traefik's metrics port is loopback-only.** The Prometheus endpoint has its own `metrics`
  entrypoint, published on `127.0.0.1:8082` for the host collector; it must never get a router or a
  public binding.

## Metrics collector

* **A host timer, not a container.** `ronin-metrics.timer` runs `scripts/collect-metrics.sh` every
  minute, which runs Telegraf `--once` with `config/telegraf.conf`. Provisioning installs it
  (`setup-monitoring`: the checksum-pinned release binary, never the `.deb`, which enables a daemon);
  `spot-monitoring` re-applies binary, config, script and units. `spot-deploy` never touches it.
* **Agents read metrics through two read-only tasks.** `metrics-report` runs
  `backend/lobby/scripts/monitoring_report.py` in the lobby container, the page's own assembly, so its JSON
  is the monitoring page's report without the plot geometry; `metrics-sql` runs `sqlite3 -readonly` on the host, so it works when
  the lobby is down. A value passed with `-e` lands in a double-quoted remote `export`, so `spot-metrics-sql` refuses SQL holding a
  backtick, `$` or `"`, or starting with `.`, since `metrics-sql` runs as root and sqlite3 (in
  `-safe` mode as well) would run it as a dot-command.
* `metrics.db` lives in `/opt/ronin/data/metrics/`, is written only by the collector, and is not
  backed up. Every path and URL in the config and script is an environment variable with the
  production default, so the same files run locally against `make run-local-server`.
* **The schema is a contract.** `config/metrics-schema.sql` is the captured `.schema` of a run that
  exercised every source, and the lobby reader relies on it. A change to the config, the inputs'
  field lists or the Telegraf version means repeating the local proof (the collector run against
  `make run-local-server`, a local Traefik with the compose metrics flags and containers started
  with `--cgroup-parent=ronin-<service>.slice`) and refreshing that file. Telegraf's `.schema` text order is not deterministic, so compare it semantically: run
  this on the server's DB and on a DB built with `sqlite3 fixture.db < config/metrics-schema.sql`,
  then diff the two outputs.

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
  * The script, not Telegraf, owns indexes and retention (`scripts/collect-metrics.sh`), and runs them
    even when collection fails.

## Logs and backups

* Containers log to **journald** only; there are no application log files on the server. The
  Makefile's log-check target pulls errors to the workstation, with the state of every game an error
  names or that did not complete in the window (its row, live on the game server or lost, replay).
* **The log check runs on the host, not in a container.** `scripts/check_logs.py` uses the host's
  system python3 and the standard library only, so it works while the lobby is down; its `ruff.toml`
  pins the host's Python version so `make lint` rejects newer syntax, and the lobby's unit tests load
  it by path. It runs as root, so it lives in root-owned `/opt/ronin/scripts` and runs under
  `python3 -I`, never from `/tmp`. `systemd-analyze` resolves `SINCE` once, in journalctl's own
  grammar, and that instant bounds both the journal and the `played_games` rows.
* A daily systemd timer backs up the database and replays with restic to a repository on the
  **same host**, so a backup does not survive the loss of the box (`README.md`).
* **Deploy backs up first.** The lobby migrates the database on start, so `deploy` (after its
  live-game gate) and `update` run `backup.sh` before touching the services and stop if it fails;
  retention keeps every snapshot of the last 7 days, so a second deploy on the same day does not
  prune the first one's. `backup.sh` holds a lock for its run and owns `data/backup-staging`, the path
  `restore.sh` reads from a snapshot; anything else that stages files uses its own directory.

## Stats rebuild

* The user runs `docker compose -f /opt/ronin/docker-compose.yml exec game /app/stats-rebuild` after a deploy that
  changes the stat counters (`backend/game_v2/AGENTS.md`, Stats rebuild); it is safe while games run. Without flags,
  any missing or unreadable replay makes it list their ids and write nothing; otherwise it replaces every row.
  Adding `-skip-unreadable` skips exactly those games.
* `/app/prune-solo-games` in the same container lists the stored solo games (one player, three AI seats); with
  `-apply` it removes their replays, deletes their rows and rebuilds `player_stats` (`-skip-unreadable` as above).
  The user runs it once, after the deploy that stops recording them, and reruns `-apply` after any failure. Not
  alongside `stats-rebuild`, which then fails with nothing written.
