#!/usr/bin/env bash
# AutoDS production database backup (mysqldump). NOT executed in Phase 8.
# Requires: mysqldump, gzip, openssl, sha256sum. Secrets are read from env only.
set -euo pipefail

ENV_NAME="${1:-production}"
OUT_DIR="${2:-/var/backups/autods}"
KEEP_DAYS="${AUTODS_BACKUP_KEEP_DAYS:-30}"
KEY_FILE="${AUTODS_BACKUP_KEY_FILE:?set AUTODS_BACKUP_KEY_FILE}"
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
