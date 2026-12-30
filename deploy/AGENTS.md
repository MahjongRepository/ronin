# Deploy conventions

The production deploy layer: a [spot](https://github.com/umputun/spot) playbook (`spot.yml`) and a
production `docker-compose.yml` (Traefik + lobby + game) under `/opt/ronin/` on the server, run from
a workstation through `make -C deploy <target> TARGET=<env>`. `TARGET` picks the gitignored
`spot-env.<env>.yml`, which holds the host, SSH user and domain, so the repository holds none of them.
`README.md` is the runbook for a new server. The root `AGENTS.md` (Workflow) says which targets need
the user's request.

## Architecture

* `.github/workflows/release.yml` is the only path that builds the image (`Dockerfile`) and pushes it
  to GHCR as a public package, so the deploy never builds, pushes or runs `docker login`. It refuses a
  commit other than the one tagged with its `VERSION`, or a manual run on `main` between releases would replace
  the released image. `latest` moves only for the tip of the `release` branch, so rebuilding an older release
  leaves it alone.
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
  `docker compose up -d`. An older image can need more than its tag:
  * 0.53.0 or older: that release's `config/traefik-dynamic.yml` too, which sets the hashed assets'
    cache header; under today's config those images serve them without one.
  * Past a migration that rebuilds a table the older image reads or writes
    (`0006_players_flattened`, `0014_player_stats_slices`, `0016_player_stats_by_opponents`,
    `0017_achievement_days`): the backup taken before that migration, restored first (`restore.sh`).
* **Deploy refuses live games.** A restart of the `game` service alone keeps the running games, but only with
  `GAME_SAVE_RUNNING_GAMES=on` in `/opt/ronin/.env` (`README.md`, Saving running games) and for the same binary: one that changed ends them all as `error`, and pending games are lost either way. `make stop`, `restart` and
  `down` act on the whole stack: the proxy can go down before the game server, which drops every player, and their
  tables then wait as after a network outage. So
  `spot-deploy` refuses to run while the game server holds a started or pending game (`spot.yml`,
  `refuse while games are live`); `spot-update`, `spot-restart` and the box's `make` targets have no
  such gate. The deploy interrupts no game running when it starts; only one created during the
  deploy can fall to the recreate, so report a game as interrupted only with evidence from that deploy.
* **A release's deploy ends with maintenance mode off.** The release skill turns it on before the
  release; once `spot-deploy` succeeds and the new version answers, turn it off without asking (the
  skill's Step 9). After a failed deploy it stays on.
* **Bounded shutdown.** Each server's own graceful stop (`shutdownTimeout`, 14 s, in
  `backend/lobby/cmd/lobby` and `backend/game/cmd/gameserver`) must end inside compose's
  `stop_grace_period` of 15 s, before docker's SIGKILL: change them together.
* **The WebSocket settings carry behaviour** and live in each server's code, not in compose or a
  launcher: the lobby's in `backend/lobby/internal/socket`, the game server's in its own.
  * The lobby's ping is its only liveness check: without it dead sockets stay open.
  * The lobby's read limit caps a frame before buffering and is twice the room message limit; keep it
    in step with that limit.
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
  compresses an allowlist of static text types and never sits on a WebSocket router; the apps add no
  compression middleware. HTML and JSON stay out of the allowlist (BREACH): pages carry a CSRF token
  beside reflected input, bot API answers carry keys. A response the app already encodes passes
  through as is: the gzip replay files, and the maximum-level `<file>.br` copies of both apps' hashed
  text files, JSON included, which each build writes
  (`frontend/shared/build-plugins/brotli-copies.mts`) because Traefik's Brotli level is fixed and low,
  and which the lobby sends to a browser that takes Brotli (`backend/lobby/internal/web/assets.go`).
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
* **Containers run locked down**: a read-only root file system, no capabilities, no privilege gain. An app
  writes only to its mounts, so a new writable path needs one. `/tmp` is a volume on disk, not a tmpfs: SQLite
  sorts there, and the 30-day monitoring report spills hundreds of MB, which a tmpfs would charge to the
  memory limit. Traefik runs as root and keeps two capabilities; without `DAC_OVERRIDE` it cannot create
  `acme.json` on a new server, whose data directory belongs to uid 1000. `backend/docker-compose.local.yml`
  repeats the game's lockdown, so change the two together.
* **Memory limits**: `mem_limit` caps a container with everything run in it: the bots' worker, a
  `docker compose exec` command such as `stats-rebuild`. Go does not read that cap, so `GOMEMLIMIT` sits
  below it: change them together.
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
  exercised every source, and the lobby reader and the `read-metrics` skill rely on it. A change to the config, the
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
  * `batch_transactions` (Telegraf's default since 1.41, set so that no later default undoes it) with
    `metric_batch_size` far above a run's rows (about 60): without them the output commits row by row,
    or in batches of 1000 rows, so a reader could see part of a Traefik scrape, and a failed write
    could leave one for good; the lobby reads a series missing from a scrape as an exporter restart
    and would count its whole total again on the next one.
  * `time_*` only for `cpu`: the `usage_*` row is a half-row over a 500 ms window; the reader
    computes usage from the cumulative times.
  * Every input lists its fields one by one (`fieldinclude`, never `fieldpass`), so the schema does
    not follow the kernel or a plugin's additions; a filter that removes every field drops the
    metric, which is how `kernel` keeps only its `pressure` rows. `game_status` also holds counters the
    page does not chart, for ad-hoc SQL (the `read-metrics` skill): unread by the lobby is not unused.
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
  compose points `COMMAND_LOG_FILE` at `/proc/1/fd/1`, the server's own stdout, and `lobby-admin`,
  `stats-rebuild` and `rename-bots` write a `command started` and a `command finished` line there
  (`backend/internal/commandlog`; `README.md`, Querying logs). A failed run is an error line, so the log check
  reports it; one refused for wrong arguments (exit code 2) is only a warning, which it leaves out. It works for `docker compose exec`, as the containers' own user.
* The log check (`backend/cmd/check-logs`) reads both journals, the `ronin` namespace and the host
  journal's `CONTAINER_TAG=ronin` lines from before the switch, until those age out. JSON output from
  `journalctl` needs `--all`, or a line over 4 KiB reads as null.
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
* **Deploy backs up first.** The lobby migrates the database on start, so the `deploy` (after its
  live-game gate) and `update` tasks run `backup.sh` before touching the services and stop if it fails
  (the box's own `make update` takes no backup);
  retention keeps every snapshot of the last 7 days, so a second deploy on the same day does not
  prune the first one's. `data/backup-staging` belongs to `backup.sh`, which deletes the directory on
  exit, and `restore.sh` reads that path from a snapshot; anything else that stages files uses its own
  directory.
* **One lock for the repository** (`/run/ronin-backup.lock`): `backup.sh`, `backup-maintenance.sh`,
  `restore.sh`, the staging of a backup download and the Dropbox sync hold it for their whole run, so no backup reads a half-restored
  database or replay directory. Anything else that touches the repository takes it too. restic's own lock
  file outlives a killed run and blocks every later one, so each script clears stale ones with
  `restic unlock` once it holds the lock.

## Stats rebuild

* The user runs `docker compose -f /opt/ronin/docker-compose.yml exec game /app/stats-rebuild` after a
  deploy that changes the stat counters, their slices, what an achievement slot counts or the
  achievement catalogue (`backend/game/AGENTS.md`, Stats rebuild). It is safe while games run. Without
  flags, any missing or unreadable replay makes it list their ids and write nothing;
  `-skip-unreadable` skips exactly those games.
* When a migration empties or re-keys a stats table (`0014_player_stats_slices`,
  `0016_player_stats_by_opponents`, `0017_achievement_days`), stats or achievements are missing or
  wrong until it runs, so run it right after the deploy that ships the migration, and after restoring
  a snapshot from before it, which the lobby migrates again on start.
* After the deploy that counts bot games for their level (`ai-easy`, `ai-medium`, `ai-hard`) run it right away too: until then
  a level holds only the games played since the deploy, and the old bot accounts still show as rows of their own in All
  players and keep their achievements.

## Bot names in old games

The user runs `/app/rename-bots` once, right after the deploy that ships it: a browser that opens an old replay in between keeps
its old names. It renames the bots of old games outside tournaments (`ai-tolstoy` to `ai-medium-1`) in the `played_games` rows and in
the stored replays, so nothing else may write them meanwhile. The games of a tournament deleted since count as ordinary
ones and are renamed. Only a restored backup undoes it, and that loses every game played after that backup.

1. A saved game would go on after the stop with its old names: with maintenance mode on, wait until `curl -s localhost:8711/status` shows
   no active or pending game.
2. `cd /opt/ronin && docker compose exec game /app/rename-bots -dry-run` lists the renames and the games that would
   fail, and writes nothing.
3. `docker compose stop lobby game`
4. `/opt/ronin/scripts/backup.sh` as root, since the deploy's backup misses the games played after it. Note the snapshot id it
   prints: the hourly backup may add a later snapshot, of half-renamed games.
5. `docker compose run --rm game /app/rename-bots`: a container of its own with the `game` service's user, volumes and settings.
   On a non-zero exit code keep both servers stopped, fix the cause and rerun until it exits 0: a rerun does only what is left and
   finishes a game whose replay was saved but whose row was not. Or go back with
   `/opt/ronin/scripts/restore.sh <snapshot id>`, which also starts the servers. Once every listed error is about a game's own replay
   or row (damaged, missing), those games may be accepted under their old names: go on.
6. `docker compose start game lobby`
7. `docker compose exec game /app/stats-rebuild` (Stats rebuild), then turn maintenance mode off.

Afterwards the command is deleted from the repository.
