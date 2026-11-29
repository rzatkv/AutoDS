#!/usr/bin/env bash
# AutoDS production file backup. NOT executed in Phase 8.
# Backs up ONLY safe, non-secret paths. TLS private keys are NEVER archived:
# /etc/letsencrypt is excluded entirely — certificates are re-issued with
# certbot and private keys must never leave the host inside a backup.
# Key-like files are also excluded as defense in depth.
# Requires: tar, gzip, openssl, sha256sum.
# Required env: AUTODS_BACKUP_KEY_FILE (root-only key file).
# Retention: KEEP_DAYS via 3rd argument or AUTODS_BACKUP_KEEP_DAYS (default 30).
# Usage: backup_files.sh [env-name] [out-dir] [keep-days]
set -euo pipefail

ENV_NAME="${1:-production}"
OUT_DIR="${2:-/var/backups/autods}"
KEEP_DAYS="${3:-${AUTODS_BACKUP_KEEP_DAYS:-30}}"
KEY_FILE="${AUTODS_BACKUP_KEY_FILE:?set AUTODS_BACKUP_KEY_FILE}"
# Safe sources only — no secrets, no TLS private keys, no key material.
SOURCES=(
  /etc/autods/config
  /var/www/autods/dist
)
TS="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="autods-${ENV_NAME}-files-${TS}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$OUT_DIR"
[ -r "$KEY_FILE" ] || { echo "backup key file is not readable: $KEY_FILE" >&2; exit 2; }

# Any tar failure (e.g. a missing source) fails this script — it is NOT hidden.
tar --exclude='.secrets' --exclude='*.key' --exclude='*.pem' \
    -czf "$TMP/$NAME.tar.gz" "${SOURCES[@]}"
openssl enc -aes-256-cbc -pbkdf2 -salt \
  -in "$TMP/$NAME.tar.gz" -out "$TMP/$NAME.tar.gz.enc" -pass file:"$KEY_FILE"
( cd "$TMP" && sha256sum "$NAME.tar.gz.enc" > "$NAME.tar.gz.enc.sha256" )
mv "$TMP/$NAME.tar.gz.enc" "$TMP/$NAME.tar.gz.enc.sha256" "$OUT_DIR/"

find "$OUT_DIR" -name "autods-${ENV_NAME}-files-*.tar.gz.enc" \
  -mtime "+${KEEP_DAYS}" -delete
find "$OUT_DIR" -name "autods-${ENV_NAME}-files-*.sha256" \
  -mtime "+${KEEP_DAYS}" -delete

echo "file backup created: $OUT_DIR/$NAME.tar.gz.enc (retention: ${KEEP_DAYS} days)"
echo "no secret file was archived; TLS private keys are never backed up"
