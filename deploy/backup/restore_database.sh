#!/usr/bin/env bash
# AutoDS production database restore. NOT executed in Phase 8.
# Usage: restore_database.sh <archive.enc> --confirm <target-db>
# Required env (see README.md "Backup environment"): MYSQL_PWD (the mysql
# client reads the password from this variable — it is never passed on the
# command line), AUTODS_DB_USER, AUTODS_DB_HOST, AUTODS_DB_PORT,
# AUTODS_BACKUP_KEY_FILE. Missing credentials fail here, before any restore.
set -euo pipefail

ARCHIVE="${1:?archive required}"
CONFIRM="${2:?pass --confirm as second argument}"
TARGET_DB="${3:?target database required}"
KEY_FILE="${AUTODS_BACKUP_KEY_FILE:?set AUTODS_BACKUP_KEY_FILE}"
: "${MYSQL_PWD:?MYSQL_PWD must be set in the environment (source /etc/autods/backup.env or export it before running this script)}"
: "${AUTODS_DB_USER:?AUTODS_DB_USER must be set in the environment}"
[ -r "$KEY_FILE" ] || { echo "backup key file is not readable: $KEY_FILE" >&2; exit 2; }

[ "$CONFIRM" = "--confirm" ] || { echo "refusing: --confirm required"; exit 2; }
[ -f "$ARCHIVE" ] || { echo "archive not found"; exit 2; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

( cd "$(dirname "$ARCHIVE")" && sha256sum -c "$(basename "$ARCHIVE").sha256" )
openssl enc -d -aes-256-cbc -pbkdf2 -salt \
  -in "$ARCHIVE" -out "$TMP/restore.sql.gz" -pass file:"$KEY_FILE"
gzip -dc "$TMP/restore.sql.gz" > "$TMP/restore.sql"
mysql -h "${AUTODS_DB_HOST:-127.0.0.1}" -P "${AUTODS_DB_PORT:-3306}" \
  -u "${AUTODS_DB_USER:?}" "$TARGET_DB" < "$TMP/restore.sql"

echo "restore completed into $TARGET_DB"
echo "no credential was printed"
