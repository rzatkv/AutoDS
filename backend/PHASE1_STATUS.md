# Phase 1 status (AutoDS backend) - 2026-11-22

Overall: **Partial**. Nothing in this phase touches WHMCS, routers, switches, NfSen, DNS, nginx, SSL, firewall or production.

| Part | Status | Evidence |
|---|---|---|
| Django project scaffold (settings, urls, asgi, wsgi, celery app) | Complete (scaffold) | files in backend/autods_project |
| PyMySQL as MySQL driver (pure Python, no system headers) | Complete | `autods_project/__init__.py` |
| Pinned Python requirements that resolve | Complete | `pip install --dry-run` on requirements.txt |
| Backend Docker image (python:3.12-slim, non-root uid 10001) | Complete | `autods-backend:dev` built |
| Redis 7 in Docker (127.0.0.1:6379 only) | Running | `redis-cli ping` returned PONG |
| Models for 46 tables matching the DDL | **Blocked / not started** | needs a verified mapping step (see below) |
| Migrations from models | Not started | depends on the models |
| Auth (Argon2id, TOTP 2FA, lockout, session expiry, re-auth, audit) | Not started | needs models |
| RBAC (roles, permissions, matrix from docs/09) | Not started | needs models |
| i18n (fa default, en, RTL/LTR, translation files) | Not started | |
| React + Vite + TS + Tailwind frontend, PWA, 13 pages | Not started | |
| Realtime (Channels + Redis layer, event bus, UI reconnect) | Scaffold only (routing, no consumer logic) | |
| Celery worker, Beat, outbox, retry/backoff, DLQ, circuit breaker | Not started | |
| Docker Compose for the full dev stack | Not started | |
| Tests (unit, integration, recovery, chaos, RTL, PWA, performance) | Not started | |

## Why the models are blocked
- The DDL has 46 tables and 429 columns, plus MariaDB features Django cannot express directly: monthly RANGE partitioning on `traffic_raw_usage` (no FK allowed), generated columns (`bytes_total`, `active_key`), `CHECK` constraints, `BINARY(16)` UUIDs and `JSON` columns.
- Hand-writing 46 models risks drift from the DDL. The correct method is to generate models from the live `autods_dev` schema, hand-correct the parts `inspectdb` cannot express, and verify with a column-by-column diff against `information_schema`.
- Django `migrate` alone will not reproduce the partitioning and generated columns. The DDL file remains the authority for those, and migrations must be checked against it.

## Proposed next step (needs owner approval)
1. Generate models from `autods_dev` with `inspectdb`, then correct them by hand.
2. Write a schema-diff test: Django models vs `information_schema` for all 46 tables.
3. Write the auth/RBAC core only after step 2 passes.
