#!/usr/bin/env bash
# Restore a downloaded server backup into the local development environment.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$(dirname "$SCRIPT_DIR")")"
VAR="$PROJECT_DIR/var"

ARCHIVE="/tmp/ronin-backup.tar.gz"

refuse_while_servers_run() {
  local settings port
  settings="$("$PROJECT_DIR/bin/worktree-settings.sh")"
  eval "$settings"
  for port in "$LOBBY_PORT" "$GAME_PORT"; do
    if (exec 3<>/dev/tcp/127.0.0.1/"$port") 2>/dev/null; then
      echo "ERROR: A local server runs on port $port, stop it first; nothing was changed"
      exit 1
    fi
  done
}

refuse_while_servers_run
if [ "${1:-}" = "--check" ]; then
  exit 0
fi

if [ ! -f "$ARCHIVE" ]; then
  echo "ERROR: No backup archive found at $ARCHIVE"
  exit 1
fi

mkdir -p "$VAR"
STAGING="$(mktemp -d "$VAR/restore.XXXXXX")"
cleanup() { rm -rf "$STAGING" "$ARCHIVE"; }
trap cleanup EXIT

tar xzf "$ARCHIVE" -C "$STAGING"
if [ ! -f "$STAGING/db/ronin.db" ] || [ ! -d "$STAGING/replays" ]; then
  echo "ERROR: The archive lacks the database or the replays, nothing was changed"
  exit 1
fi

for name in storage.db storage.db-wal storage.db-shm replays; do
  rm -rf "$VAR/previous-$name"
  if [ -e "$VAR/$name" ]; then
    mv "$VAR/$name" "$VAR/previous-$name"
  fi
done
mv "$STAGING/db/ronin.db" "$VAR/storage.db"
mv "$STAGING/replays" "$VAR/replays"

echo "Restored var/storage.db and var/replays/, the old ones are var/previous-*"
