#!/usr/bin/env bash
# AutoDS backup checksum verification. NOT executed in Phase 8.
# Usage: verify_backup.sh <archive.enc>|latest <backup-dir> <env-name>
set -euo pipefail

MODE="${1:?archive path or latest}"
DIR="${2:-/var/backups/autods}"
ENV_NAME="${3:-production}"

if [ "$MODE" = "latest" ]; then
  ARCHIVE="$(ls -1t "$DIR"/autods-"${ENV_NAME}"-db-*.sql.gz.enc 2>/dev/null | head -1)"
  [ -n "$ARCHIVE" ] || { echo "no archive found"; exit 2; }
else
  ARCHIVE="$MODE"
fi

[ -f "$ARCHIVE.sha256" ] || { echo "checksum file missing"; exit 2; }
( cd "$(dirname "$ARCHIVE")" && sha256sum -c "$(basename "$ARCHIVE").sha256" )
echo "checksum verified: $ARCHIVE"
