# 02 - Architecture (proposed)

```
WHMCS server (PHP module autods_traffic)
   | HTTPS REST + HMAC + Idempotency-Key + IP whitelist
   v
AutoDS (autods.mirrorservice.ir)
  nginx (TLS) -> Django API (DRF) + Channels (ASGI/Daphne or Uvicorn)
  MySQL 8.x (InnoDB)  = source of truth
  Redis 7.x           = cache, Celery broker, pub/sub, channel layer
  Celery worker + Beat = jobs, scheduler, retries
  NfSen/nfdump collector host (read-only flow access)
  SSH executor (Paramiko/AsyncSSH) -> Cisco IOS/IOS-XE routers/switches
  Email / SMS providers, Webhooks
  React 18 + Vite + TS + Tailwind (admin SPA + PWA), served by nginx
```

## Data flow rules
1. Every write: DB transaction first, then enqueue job via outbox row.
2. Celery consumes outbox; a job records result in `command_executions` / `traffic_sync_jobs`.
3. Redis outage: outbox keeps pending work; Beat re-dispatches after recovery.
4. WebSocket pushes only what is already committed in MySQL.
5. Recovery on boot: reconcile service status against last committed history and pending outbox.

## Deployment topology (proposed, to be confirmed)
- AutoDS in Docker Compose (api, worker, beat, channels, mysql, redis, frontend build served by nginx).
- WHMCS separate server; calls AutoDS over HTTPS only.
- Collector: nfcapd on a host that receives NetFlow from Cisco routers; AutoDS reads nfdump files or via a read-only mount/API.
- Test environment: see 11-testing-plan.md.

## Open decisions
See DECISIONS.md (D-01 to D-07) and 13-open-questions.md.

## Phase 9 final status
Architecture is unchanged in the final release: Django/DRF backend, Redis/Celery,
MariaDB 10.5.29, React 18 frontend and the WHMCS PHP module (not copied live).
All integration tests run against the isolated `autods_test` database and Docker
mocks; no production component is wired in this repository.

