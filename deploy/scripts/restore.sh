#!/usr/bin/env bash
# Restore databases and replays from a restic snapshot.
set -euo pipefail

SNAPSHOT="${1:-latest}"
RONIN_DIR="/opt/ronin"
REPO="${RONIN_DIR}/backups"
STAGING="${RONIN_DIR}/data/restore-staging"

# restic needs RESTIC_PASSWORD and RESTIC_REPOSITORY
set -a
source "${RONIN_DIR}/.env.system"
set +a
export RESTIC_REPOSITORY="${REPO}"

exec 9>/run/ronin-backup.lock
flock 9

cleanup() { rm -rf "${STAGING}"; }
trap cleanup EXIT

echo "Restoring snapshot: ${SNAPSHOT}"

# Restore into staging directory
mkdir -p "${STAGING}"
restic restore "${SNAPSHOT}" --target "${STAGING}"

STAGED_DB="${STAGING}/opt/ronin/data/backup-staging/db/ronin.db"
STAGED_REPLAYS="${STAGING}/opt/ronin/data/replays"
if [ ! -f "${STAGED_DB}" ] || [ ! -d "${STAGED_REPLAYS}" ]; then
  echo "ERROR: Snapshot ${SNAPSHOT} lacks the database or the replays, nothing was changed"
  exit 1
fi

# Stop application containers
cd "${RONIN_DIR}"
docker compose stop lobby game
echo "Stopped lobby and game containers"

# Restore database (remove WAL/SHM to avoid stale state)
rm -f "${RONIN_DIR}/data/db/ronin.db-wal" "${RONIN_DIR}/data/db/ronin.db-shm"
cp "${STAGED_DB}" "${RONIN_DIR}/data/db/ronin.db"
echo "Restored ronin DB"

# Restore replays (clear first to remove files not in the snapshot)
rm -rf "${RONIN_DIR}/data/replays"
mkdir -p "${RONIN_DIR}/data/replays"
cp -a "${STAGED_REPLAYS}/." "${RONIN_DIR}/data/replays/"
echo "Restored replays"

# Fix ownership to match the app user in the Docker container
chown -R 1000:1000 "${RONIN_DIR}/data"

# Restart services
docker compose up -d
echo "Services restarted"
echo "Restore complete"
