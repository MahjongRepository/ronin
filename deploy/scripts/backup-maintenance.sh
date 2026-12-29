#!/usr/bin/env bash
set -euo pipefail

RONIN_DIR="/opt/ronin"

set -a
source "${RONIN_DIR}/.env.system"
set +a
export RESTIC_REPOSITORY="${RONIN_DIR}/backups"

exec 9>/run/ronin-backup.lock
flock 9
restic unlock

restic forget \
  --keep-within 7d \
  --keep-daily 14 \
  --keep-weekly 8 \
  --keep-monthly 6 \
  --prune

echo "Retention policy applied"

restic check --read-data

echo "Repository check passed"
