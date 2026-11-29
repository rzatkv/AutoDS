#!/usr/bin/env bash
# AutoDS backup verification: checksum AND decryptability. NOT executed in Phase 8.
# Usage: verify_backup.sh <archive.enc>|latest <backup-dir> <env-name>
# The archive is decrypted into a temporary directory (never left on disk)
# and then integrity-checked: `gzip -t` for database archives, `tar -tzf`
# for file archives. A checksum match alone is NOT enough — an archive whose
# key is lost or whose ciphertext is corrupt must fail here.
# Required env: AUTODS_BACKUP_KEY_FILE (root-only key file).
set -euo pipefail

MODE="${1:?archive path or latest}"
DIR="${2:-/var/backups/autods}"
ENV_NAME="${3:-production}"
KEY_FILE="${AUTODS_BACKUP_KEY_FILE:?set AUTODS_BACKUP_KEY_FILE}"
[ -r "$KEY_FILE" ] || { echo "backup key file is not readable: $KEY_FILE" >&2; exit 2; }

if [ "$MODE" = "latest" ]; then
  ARCHIVE="$(ls -1t "$DIR"/autods-"${ENV_NAME}"-db-*.sql.gz.enc 2>/dev/null | head -1)"
  [ -n "$ARCHIVE" ] || { echo "no archive found" >&2; exit 2; }
else
  ARCHIVE="$MODE"
fi

[ -f "$ARCHIVE" ] || { echo "archive not found: $ARCHIVE" >&2; exit 2; }
[ -f "$ARCHIVE.sha256" ] || { echo "checksum file missing" >&2; exit 2; }
( cd "$(dirname "$ARCHIVE")" && sha256sum -c "$(basename "$ARCHIVE").sha256" )
echo "checksum verified: $ARCHIVE"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
openssl enc -d -aes-256-cbc -pbkdf2 -salt \
  -in "$ARCHIVE" -out "$TMP/plain.gz" -pass file:"$KEY_FILE"
case "$(basename "$ARCHIVE")" in
  *-db-*.sql.gz.enc)
    gzip -t "$TMP/plain.gz"
    echo "decryptability verified (gzip integrity): $ARCHIVE"
    ;;
  *-files-*.tar.gz.enc)
    tar -tzf "$TMP/plain.gz" > /dev/null
    echo "decryptability verified (tar listing): $ARCHIVE"
    ;;
  *)
    echo "unknown archive type, cannot verify content: $ARCHIVE" >&2
    exit 2
    ;;
esac
