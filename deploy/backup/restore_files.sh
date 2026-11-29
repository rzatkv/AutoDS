#!/usr/bin/env bash
# AutoDS production file restore. NOT executed in Phase 8.
# Usage: restore_files.sh <archive.enc> --confirm <target-dir>
# Required env: AUTODS_BACKUP_KEY_FILE (root-only key file). No database
# credentials are needed for a file restore.
set -euo pipefail

ARCHIVE="${1:?archive required}"
CONFIRM="${2:?pass --confirm as second argument}"
TARGET_DIR="${3:?target directory required}"
KEY_FILE="${AUTODS_BACKUP_KEY_FILE:?set AUTODS_BACKUP_KEY_FILE}"
[ -r "$KEY_FILE" ] || { echo "backup key file is not readable: $KEY_FILE" >&2; exit 2; }

[ "$CONFIRM" = "--confirm" ] || { echo "refusing: --confirm required"; exit 2; }
[ -f "$ARCHIVE" ] || { echo "archive not found"; exit 2; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

( cd "$(dirname "$ARCHIVE")" && sha256sum -c "$(basename "$ARCHIVE").sha256" )
openssl enc -d -aes-256-cbc -pbkdf2 -salt \
  -in "$ARCHIVE" -out "$TMP/restore.tar.gz" -pass file:"$KEY_FILE"
mkdir -p "$TARGET_DIR"
tar -xzf "$TMP/restore.tar.gz" -C "$TARGET_DIR"

echo "files restored into $TARGET_DIR"
echo "no secret file was written by this script"
