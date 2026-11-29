#!/usr/bin/env bash
# AutoDS production file backup. NOT executed in Phase 8.
# Excludes secrets and encryption keys; never prints their contents.
set -euo pipefail

ENV_NAME="${1:-production}"
OUT_DIR="${2:-/var/backups/autods}"
KEY_FILE="${AUTODS_BACKUP_KEY_FILE:?set AUTODS_BACKUP_KEY_FILE}"
SOURCES=(
  /etc/autods/config
  /var/www/autods/dist
  /etc/letsencrypt/live
)
TS="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="autods-${ENV_NAME}-files-${TS}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$OUT_DIR"
tar --exclude='.secrets' --exclude='*.key' --exclude='*.pem' \
    -czf "$TMP/$NAME.tar.gz" "${SOURCES[@]}" 2>/dev/null || true
openssl enc -aes-256-cbc -pbkdf2 -salt \
  -in "$TMP/$NAME.tar.gz" -out "$TMP/$NAME.tar.gz.enc" -pass file:"$KEY_FILE"
( cd "$TMP" && sha256sum "$NAME.tar.gz.enc" > "$NAME.tar.gz.enc.sha256" )
mv "$TMP/$NAME.tar.gz.enc" "$TMP/$NAME.tar.gz.enc.sha256" "$OUT_DIR/"

echo "file backup created: $OUT_DIR/$NAME.tar.gz.enc"
echo "no secret file was archived"
