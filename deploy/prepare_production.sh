#!/usr/bin/env bash
# AutoDS production preparation helper — generates templates only.
# NEVER run against a live host without explicit owner approval.
# No credential value is generated, printed or stored by this script.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-$ROOT/deploy/generated}"
mkdir -p "$OUT"

echo "Preparing AutoDS production templates in: $OUT"

cat > "$OUT/autods.env.example" <<'EOF'
# Copy to a root-only file on the production host and fill values there.
# Never commit the filled file. Use placeholders only in the repository.
AUTODS_DEBUG=0
AUTODS_SECRET_KEY=<GENERATE_ON_HOST>
AUTODS_ALLOWED_HOSTS=autods.mirrorservice.ir
AUTODS_DB_NAME=<DB_NAME>
AUTODS_DB_USER=<DB_USER>
AUTODS_DB_PASSWORD=<DB_PASSWORD>
AUTODS_DB_HOST=127.0.0.1
AUTODS_DB_PORT=3306
AUTODS_REDIS_URL=redis://redis:6379/0
AUTODS_ENCRYPTION_KEY_FILE=/etc/autods/keys/master.key
AUTODS_SECURE_COOKIES=1
AUTODS_SECURE_SSL_REDIRECT=1
AUTODS_HSTS_SECONDS=31536000
AUTODS_TRUST_X_FORWARDED_FOR=1
AUTODS_API_RATE_LIMIT_PER_MIN=60
AUTODS_RATE_LIMIT_ENABLED=1
EOF

if [ -f "$ROOT/docs/15-production-checklist.md" ]; then
  echo "Checklist present: $ROOT/docs/15-production-checklist.md"
fi

echo "Done. Fill the generated env file on the host only after owner approval."
echo "No deployment, service reload, DNS, firewall or WHMCS action was performed."
