#!/usr/bin/env bash
# AutoDS production database backup (mysqldump). NOT executed in Phase 8.
# Requires: mysqldump, gzip, openssl, sha256sum. Secrets are read from env only.
# Retention: KEEP_DAYS via 3rd argument or AUTODS_BACKUP_KEEP_DAYS (default 30).
# Retention tiers (see deploy/cron/autods-backup.cron.example): daily 30 days,
# weekly 90 days, monthly 365 days — each tier writes to its own OUT_DIR so a
# short-retention run never deletes a long-retention archive.
# Usage: backup_database.sh [env-name] [out-dir] [keep-days]
# Required env: MYSQL_PWD, AUTODS_DB_USER, AUTODS_DB_NAME, AUTODS_BACKUP_KEY_FILE.
set -euo pipefail

ENV_NAME="${1:-production}"
OUT_DIR="${2:-/var/backups/autods}"
KEEP_DAYS="${3:-${AUTODS_BACKUP_KEEP_DAYS:-30}}"
KEY_FILE="${AUTODS_BACKUP_KEY_FILE:?set AUTODS_BACKUP_KEY_FILE}"
[ -r "$KEY_FILE" ] || { echo "backup key file is not readable: $KEY_FILE" >&2; exit 2; }
TS="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="autods-${ENV_NAME}-db-${TS}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$OUT_DIR"
: "${AUTODS_DB_NAME:?}" "${AUTODS_DB_USER:?}" "${MYSQL_PWD:?}"

mysqldump --single-transaction --quick --routines --triggers \
  --default-character-set=utf8mb4 \
  -h "${AUTODS_DB_HOST:-127.0.0.1}" -P "${AUTODS_DB_PORT:-3306}" \
  -u "$AUTODS_DB_USER" "$AUTODS_DB_NAME" > "$TMP/$NAME.sql"

gzip -9 -c "$TMP/$NAME.sql" > "$TMP/$NAME.sql.gz"
openssl enc -aes-256-cbc -pbkdf2 -salt \
  -in "$TMP/$NAME.sql.gz" -out "$TMP/$NAME.sql.gz.enc" -pass file:"$KEY_FILE"
( cd "$TMP" && sha256sum "$NAME.sql.gz.enc" > "$NAME.sql.gz.enc.sha256" )
mv "$TMP/$NAME.sql.gz.enc" "$TMP/$NAME.sql.gz.enc.sha256" "$OUT_DIR/"

find "$OUT_DIR" -name "autods-${ENV_NAME}-db-*.sql.gz.enc" \
  -mtime "+${KEEP_DAYS}" -delete
find "$OUT_DIR" -name "autods-${ENV_NAME}-db-*.sha256" \
  -mtime "+${KEEP_DAYS}" -delete

echo "backup created: $OUT_DIR/$NAME.sql.gz.enc"
echo "no credential was printed"
