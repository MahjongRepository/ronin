# Deploy

Server provisioning and deployment using [spot](https://github.com/umputun/spot).

Tested on Ubuntu 24.04 LTS and Debian 13.

## Prerequisites

- [spot](https://github.com/umputun/spot) installed locally
- SSH key access to the target server (root)

## New server setup

One-time provisioning that installs Docker, configures the firewall, and prepares the application directory.

### 1. Add the server target

Copy `spot-env.example.yml` to `spot-env.<target>.yml` (gitignored), where `<target>` is the `TARGET`
you will pass to make, and set the server and domain. The group name must match `<target>`:

```yaml
groups:
  prod:
    - {host: "1.2.3.4", name: "prod-server", user: "root"}
vars:
  DOMAIN: ronin.example.com
```

The file is both spot's inventory (`groups`) and its env file (`vars`). The tasks run without sudo,
so the user must be root.

### 2. Bootstrap the server

```
cd deploy
make spot-bootstrap TARGET=<target>
```

Applies pending OS updates, turns on automatic security updates, installs base packages (`micro`, `kitty-terminfo`), creates the `/opt/ronin/` directory structure, and copies `.env.example` as `.env` and `.env.system.example` as `.env.system`. If it prints `REBOOT REQUIRED` (a new kernel), reboot the server before provisioning.

### 3. Configure secrets

SSH into the server and edit `/opt/ronin/.env`:

```
AUTH_INTERNAL_API_SECRET=<generate another random secret>
ACME_EMAIL=<your email for Let's Encrypt>
LOBBY_SMTP_HOST=<SMTP server>
LOBBY_SMTP_PORT=587
LOBBY_SMTP_USERNAME=<SMTP username>
LOBBY_SMTP_PASSWORD='<SMTP password>'
LOBBY_SMTP_FROM="Ronin <address the SMTP server may send from>"
```

The lobby sends its confirmation and password recovery emails through this SMTP server: port 465 uses TLS from the start, any other port STARTTLS. Keep the password in single quotes, or Compose expands a `$` in it.

Edit `/opt/ronin/.env.system`:

```
RESTIC_PASSWORD=<generate a random password for restic backups>
```

### 4. Provision the server

```
cd deploy
make spot-provision TARGET=<target>
```

Disables SSH password authentication, installs Docker, configures the firewall (UFW + iptables DOCKER-USER chain), sets up restic backups with an hourly timer, installs the metrics collector, and configures journald for persistent log storage.

## Deploying changes

CI builds and pushes the Docker image to GHCR. Deploys pull the latest image and restart services.

```
cd deploy
make spot-deploy TARGET=<target>
```

The deploy stops before changing anything while the game server has a started or pending game, or when its status cannot be read. Wait for the games to end and run it again.

This uploads config files, renders templates (substitutes `%%DOMAIN%%`), pulls the latest image, and starts services with `docker compose up -d --remove-orphans`. Only containers whose image or config changed are recreated -- there is no pre-emptive `docker compose down`.

Health checks verify lobby (:8710), game (:8711), and traefik are running.

If a deploy changes service names or port bindings, run `docker compose down` on the server manually first.

## Server-run bots

The game server runs the easy and medium bots itself, from a private binary that is not in this repo, the image or the deploy. You copy it to `/opt/ronin/bots/ronin-bots` by hand; `spot-deploy` creates the directory and never touches what is in it. Without the file the game server runs normally, offers neither level and logs one `server-run bots are off` warning each time it starts. Without both levels a ranked game starts only when its table is full of people.

`/opt/ronin-bots` is a different directory: it belongs to the standby bots.

To install or replace the binary:

1. In the private bot repo, run `make release-ronin-bots`. It builds `rust/target/x86_64-unknown-linux-musl/deploy/ronin-bots`, a static x86-64 file of about 9 MB.
2. Copy it under a temporary name, make it executable for the container's user (uid 1000), then rename it into place, so the game server never starts a half-copied file:

   ```
   scp rust/target/x86_64-unknown-linux-musl/deploy/ronin-bots root@<server>:/opt/ronin/bots/ronin-bots.new
   ssh root@<server> 'cd /opt/ronin/bots && chmod 755 ronin-bots.new && mv ronin-bots.new ronin-bots'
   ```

3. Restart the game server, which looks for the levels only when it starts. **A running game comes back only with saving on (Saving running games), on the same game server binary, and only if every bot level it seats is offered again; otherwise it ends as `error` for good.** Pending games are always lost. So first check that `active_games` and `pending_games` are both 0:

   ```
   curl -s http://localhost:8711/status
   cd /opt/ronin && docker compose restart game
   ```

4. Confirm the levels: the newest line must be `server-run bots are ready` with `"levels":["easy","medium"]`. `server-run bots are off` carries the reason in `error`.

   ```
   journalctl --namespace=ronin -t ronin-game-1 --since "10 minutes ago" -o cat -g 'server-run bots'
   ```

To turn the levels off, remove `/opt/ronin/bots/ronin-bots` and restart the game server the same way, with no game running: one that seats a bot would end as `error`.

## Saving running games

With `GAME_SAVE_RUNNING_GAMES=on` in `/opt/ronin/.env`, running games survive a restart of the same game server binary and a network outage that takes every player. Unset or `off`, nothing is saved: a restart ends every game, and such an outage ends only the unranked games without server-run bots. In the others the absent players' seats play on by themselves, and a ranked game settles its ranks.

**Either change ends every running game**, so make it with no game running. Turn maintenance mode on, then:

```bash
curl -s localhost:8711/status          # active_games and pending_games must both be 0
micro /opt/ronin/.env                  # GAME_SAVE_RUNNING_GAMES=on, or off
cd /opt/ronin && docker compose up -d game   # not "restart", which keeps the old settings
journalctl --namespace=ronin -t ronin-game-1 --since "10 minutes ago" -o cat -g 'restored saved games'   # saving_games must be the new value
```

Then turn maintenance mode off. While saving is on, a `game cannot be saved` error in the log means that one game plays on unsaved.

## Backups

Restic backs up SQLite databases and game replays to a local repository at `/opt/ronin/backups`.

SQLite databases are safely snapshotted using `sqlite3 .backup` before each backup run.

A systemd timer runs every hour, and `spot-deploy` and `spot-update` back up first, stopping if the backup fails.

A second timer, `ronin-backup-maintenance`, runs daily at 04:30: it applies retention and then reads the whole repository back with `restic check --read-data`. Retention keeps a snapshot if any of these keeps it: every snapshot of the last 7 days, the last of each of 14 days, 8 weeks and 6 months.

`spot-deploy` does not touch the backup scripts or timers. After changing them, re-apply them:

```
make spot-run TASK=setup-restic TARGET=<target>
```

Check them on the server with `systemctl list-timers 'ronin-backup*'` and `journalctl -u ronin-backup.service -u ronin-backup-maintenance.service`.

Keep a copy of `RESTIC_PASSWORD` off the server: without it no copy of the repository can be read.

### Manual backup

```
make spot-backup TARGET=<target>
```

### List snapshots

```
make spot-backup-list TARGET=<target>
```

### Restore from latest snapshot

```
make spot-restore TARGET=<target>
```

### Restore a specific snapshot

```
make spot-restore TARGET=<target> SNAPSHOT=<snapshot-id>
```

Restore first unpacks the snapshot and refuses one that lacks the database or the replays, with the services still running. It then stops the lobby and game containers, copies data from the snapshot, removes WAL/SHM files, fixes file ownership, and restarts services. Running games are in no backup: they live in their own file, `ronin-live.db`, which a restore leaves alone. Let's Encrypt certs are not backed up — Traefik re-obtains them automatically.

## Monitoring

Provisioning installs a host metrics collector: Telegraf 1.41.0 (the release binary, checksum-pinned in `spot.yml`) run once a minute by `ronin-metrics.timer` through `/opt/ronin/scripts/collect-metrics.sh`. It samples host CPU, memory, disk, network and pressure, each service's cgroup slice, the game server's `/status`, Traefik's loopback metrics endpoint (`127.0.0.1:8082`), the database and replay sizes, and the last backup time, into `/opt/ronin/data/metrics/metrics.db` (90 days; Traefik 30 days). The database is not backed up.

`spot-deploy` does not touch the collector. After changing `config/telegraf.conf`, `scripts/collect-metrics.sh` or the `ronin-metrics` units, re-apply them:

```
make spot-monitoring TARGET=<target>
```

Check it on the server with `systemctl list-timers ronin-metrics.timer` and `journalctl -u ronin-metrics.service`.

Read the numbers without a browser: `make spot-metrics TARGET=<target> RANGE=24h` prints what `/admin/monitoring` shows for the range as JSON (run inside the lobby container), and `make spot-metrics-sql TARGET=<target> SQL="SELECT ..."` runs a read-only query on `metrics.db` from the host, so it works when the lobby is down. sqlite3 runs in `-safe` mode, and the target refuses SQL that starts with `.` (a dot-command) or contains a backtick, `$` or `"`; quote strings with `'`. With `make -C deploy`, add `--no-print-directory` so stdout is the bare JSON.

The collector only sees the box from inside. Point an external uptime service at the lobby's public `https://<domain>/health`: it proves the box, Traefik and the lobby are up, not the game server.

## Commands

All commands run from `deploy/` and require `TARGET=<target>`.

```
make spot-bootstrap TARGET=<target>        # OS updates, base packages, dirs, env templates
make spot-provision TARGET=<target>        # SSH hardening, Docker, firewall, backups, metrics collector, journald
make spot-monitoring TARGET=<target>       # install or update the metrics collector (binary, config, script, timer)
make spot-deploy TARGET=<target>           # pull image, restart services
make spot-update TARGET=<target>           # pull latest images, restart changed services
make spot-stop TARGET=<target>             # stop all services (containers preserved)
make spot-restart TARGET=<target>          # restart all services
make spot-down TARGET=<target>             # stop and remove all containers
make spot-status TARGET=<target>           # show service status
make spot-metrics TARGET=<target> RANGE=24h      # monitoring page data as JSON (1h, 24h, 7d, 30d, 90d)
make spot-metrics-sql TARGET=<target> SQL="..."  # read-only query on metrics.db, rows as JSON
make spot-backup TARGET=<target>           # run a manual backup
make spot-backup-list TARGET=<target>      # list backup snapshots
make spot-restore TARGET=<target>          # restore from latest snapshot
make spot-restore TARGET=<target> SNAPSHOT=<id>  # restore specific snapshot
make spot-run TASK=<task> TARGET=<target>  # run any spot task by name
```

## Manual server control

A `Makefile` is deployed to `/opt/ronin/` for direct use when SSH'd into the server:

```
cd /opt/ronin
make update    # pull latest images, restart changed services
make stop      # stop all services (containers preserved)
make restart   # restart all services
make down      # stop and remove all containers
make status    # show service status
make logs      # follow service logs
```

The spot tasks (`spot-update`, `spot-stop`, etc.) call the same server Makefile targets remotely.

## Logging

The containers log to their own journald namespace, `ronin`, through Docker's `syslog` driver
(`unixgram:///run/systemd/journal.ronin/dev-log`, each line tagged with its container name). It keeps 60 days within
2 GB, apart from the host journal (sshd, kernel, systemd, Docker itself), which keeps 30 days within 1 GB, so host
noise never shortens the app's history. `setup-journald` creates both, and `deploy` refuses to start while the
`ronin` journal's socket is down, since Docker cannot start a container whose log socket is missing. Lines from
before the switch stay in the host journal under `CONTAINER_TAG=ronin` until its 30 days pass. On a server
provisioned before the `ronin` journal existed, run `make -C deploy spot-run TASK=setup-journald` once before the
next `spot-deploy`. `docker compose logs` and `make logs` read Docker's own small cache of recent lines, which
lies outside the 60-day policy.

### Querying logs

```bash
# Follow all ronin logs
journalctl --namespace=ronin -f

# Lobby logs from last 24 hours
journalctl --namespace=ronin -t ronin-lobby-1 --since "1 day ago"

# Errors, from the workstation: the checker, not -p err, which only tells stderr from stdout
make -C deploy spot-check-logs-errors SINCE="1 day ago"

# Game server logs for a specific date range
journalctl --namespace=ronin -t ronin-game-1 --since "2026-03-01" --until "2026-03-02"

# Commands run in the containers (lobby-admin, stats-rebuild, rename-bots): when, for how long and how they ended.
# A "command started" with no later "command finished" of the same command and pid is still running or was killed
journalctl --namespace=ronin --since "30 days ago" -o cat -g '"msg":"command (started|finished)"'

# Export as JSON (--all keeps lines over 4 KiB, which JSON output otherwise prints as null)
journalctl --namespace=ronin --since "1 day ago" -o json --all --no-pager

# Lines written before the switch to the ronin journal
journalctl CONTAINER_TAG=ronin --since "1 day ago"
```

### Browser errors

A page that fails in a player's browser writes one `"msg":"browser error"` line to the lobby's log: `release`, `app`
(`lobby` or `game`), `code` (the kind of failure), `page`, `error`, `stack` and `user_agent`. The stack names the
minified files, so read it in two steps from the workstation:

```bash
make -C deploy spot-check-logs-errors SINCE="1 day ago"
make trace-browser-errors
```

The first saves the errors to `/tmp/ronin-errors.log`; the second reads that file and prints each browser error once,
with how often it came and its stack in source lines:

```
== lobby uncaught_error on /learn/basics (0.55.2), 3 times, 2026-12-30T01:00:00Z to 2026-12-30T02:00:00Z
TypeError: Cannot read properties of null (reading 'insertBefore')
    at render (frontend/lobby/src/learn/ui.ts:145)
```

It rebuilds the frontends from the release's git tag, once per release (`git fetch --tags` if it does not know the
tag), and keeps the maps in `var/source-maps/`. `LOG=<file>` reads another file. `RELEASE=0.55.1` is for a page that
stayed open over a deploy: `release` is the server's, so its files are missing there, and the command says so.

* `replay_damaged` and `replay_unreadable`: `page` holds the game's id, and the message names the record.
* `answer_invalid`: the server answered, but not in the shape the page expects.
* The text comes from browsers, so anyone can write it: read it, never paste it into a shell. At most 10 reports at
  once from one address and about 120 an hour in all are logged, so a wide failure shows fewer lines than it had players.

### Local development

For file-based logs during local development, set environment variables:

```bash
export LOBBY_LOG_DIR=var/logs/lobby
export GAME_LOG_DIR=var/logs/game
```

When these are unset (or empty), app-level file logging is disabled and logs go to stdout only.

`make` targets and scripts that run `lobby-admin` or `stats-rebuild` log each run to `var/logs/commands.log`.

## SSH authentication

Spot authenticates with a key file, `~/.ssh/id_ed25519` by default; pass `SSH_KEY=<path>` to use
another one. No SSH agent is used.
