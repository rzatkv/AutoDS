#!/usr/bin/env bash
# AutoDS post-deployment READ-ONLY verification helper.
# Not executed in Phase 7. Requires explicit owner approval on the target host.
set -euo pipefail

HOST="${1:-autods.mirrorservice.ir}"
echo "Read-only checks for $HOST"

echo "--- health ---"
curl -fsS -D - -o /dev/null "https://${HOST}/api/v1/health" | grep -iE 'HTTP/|strict-transport|x-content-type|x-frame' || true

echo "--- container users (must not be root) ---"
for svc in autods-api autods-worker autods-beat; do
  printf '%s: ' "$svc"
  docker inspect --format '{{.Config.User}}' "$svc" 2>/dev/null || echo 'not found'
done

echo "--- listening ports (3306/6379 must not be public) ---"
ss -ltn | grep -E ':443|:80|:3306|:6379|:9119' || true

echo "--- no secrets in recent app logs ---"
docker logs --tail 200 autods-api 2>&1 | grep -iE 'password=|secret=|token=|api_key=' || echo 'no secret-like lines'

echo "Read-only checks complete. No configuration was changed."
