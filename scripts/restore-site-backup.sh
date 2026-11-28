#!/usr/bin/env bash
# Restore a "site backup" zip (the file the admin panel's Settings > Backup downloads) on the server.
#
#   scripts/restore-site-backup.sh /opt/dairy/backups/site-backup-20261201-0900.zip           # into an EMPTY database
#   scripts/restore-site-backup.sh /opt/dairy/backups/site-backup-20261201-0900.zip --replace # erase current data first
#
# Copy the zip to /opt/dairy/backups first. The file is checked before anything is changed.
set -euo pipefail

FILE="${1:?usage: restore-site-backup.sh <backup.zip> [--replace]}"
MODE="${2:-}"
ENV_FILE="${ENV_FILE:-/opt/dairy/.env}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FILES="-f $ROOT/infra/compose/single.yml"
if [ "$(grep -E '^SMALL_SERVER=' "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2-)" = "1" ]; then FILES="$FILES -f $ROOT/infra/compose/small-server.yml"; fi
COMPOSE="docker compose $FILES --env-file $ENV_FILE"
[ -f "$FILE" ] || { echo "No such file: $FILE"; exit 1; }
DIR="$(cd "$(dirname "$FILE")" && pwd)"

[ "$MODE" = "--replace" ] && $COMPOSE stop web api worker
# One-off container from the API image: same database login settings and the same photo volume as the live API.
$COMPOSE run --rm --no-deps -v "$DIR:/restore:ro" api node dist/scripts/restore-backup.js "/restore/$(basename "$FILE")" ${MODE:+"$MODE"}
$COMPOSE up -d
echo "Restored. Open the shop and the admin, and check the latest order."
