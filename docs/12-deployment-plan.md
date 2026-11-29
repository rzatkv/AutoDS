# 12 - Deployment Plan (complete design)

Status: COMPLETE as design. No deployment, install, firewall, DNS, nginx or certificate change is performed in Phase 0. Every step below is Phase 6+ and requires owner approval.

## 1. Topology
```
Internet
   |
   |  HTTPS 443 (AutoDS)      HTTPS 443 (WHMCS, existing)
   v                          v
[AutoDS server: autods.mirrorservice.ir]     [WHMCS server: crm.mirrorservice.ir]
  nginx (TLS, HSTS)                             existing Apache/nginx + PHP
  -> frontend static (React build)               WHMCS 8.13.1 + autods_traffic module
  -> /api/v1, /ws -> autods-api (Daphne)         outbox queue (tblautods_outbox)
  autods-worker (Celery)                         calls AutoDS over HTTPS only
  autods-beat (Celery Beat)
  MariaDB 10.5.29 (host, port 127.0.0.1 only)
  Redis 7 (Docker internal)
       |
       | UDP 2055 (NetFlow v9/IPFIX)
       v
[Collector host: nfcapd]  <-- routers/switches export NetFlow
       |
       | read-only file access / constrained wrapper
       v
  AutoDS worker reads nfcapd files
```

Decision points:
- Same host vs. separate collector: owner decides (Q-05). Design is the same; only network path changes.
- WHMCS and AutoDS are on separate servers (owner requirement, and this matches the current topology: WHMCS already on crm.mirrorservice.ir).
- The AutoDS server currently has the Hermes dashboard (9119) and AbrPanel (8091, localhost) on the same host. Those services are not modified by this plan.

## 2. Host preparation (Phase 6, owner approval required)
| Item | Current state (read-only check 2026-11-22) | Action |
|---|---|---|
| OS | AlmaLinux 9.9 | keep; apply security updates only after owner approval |
| Docker | 29.10.0, Compose v5.8.0 present | keep |
| MariaDB | 10.5.29 running, port 3306 listening on all interfaces | **change required**: bind to 127.0.0.1 or a Docker bridge only (needs owner approval; other services may depend on it). AutoDS uses its own database and user |
| Redis | not installed | install Docker container only (no host package) |
| nfdump/nfcapd | not installed | install on collector host (package or built from source; version in Q-03) |
| firewalld | active (per memory note) | open 443/tcp for AutoDS nginx; 2055/udp only on collector host and only from router IPs; keep 22, 9119 unchanged |
| SELinux | to be checked (enforcing expected on AlmaLinux) | add context for Docker volumes if needed |

Owner rules (from memory): never close 9119, never change firewall/SSH/MariaDB without asking. This plan respects those rules: every firewall or MariaDB change is listed as an approval item in §11.

## 3. Containers (production Docker Compose)
Project name `autods`. Services:

| Service | Image | Restart | Network | Notes |
|---|---|---|---|---|
| `nginx` | `nginx:1.27-alpine` | always | `edge` + `app` | TLS, serves `/var/www/autods` (frontend build), proxies `/api/`, `/ws/` |
| `api` | `autods-backend:<tag>` | always | `app` | Daphne (ASGI), 2 workers (proposal) |
| `worker` | `autods-backend:<tag>` | always | `app` | Celery worker, concurrency 4 (proposal) |
| `beat` | `autods-backend:<tag>` | always | `app` | single instance only |
| `redis` | `redis:7-alpine` | always | `app` | AOF on, password required, no host port |
| `migrate` | `autods-backend:<tag>` | on-demand | `app` | runs Django migrations; not restarted automatically |

Volumes: `autods_redis` (AOF), `autods_secrets` (read-only mount of `/etc/autods/keys`), `autods_logs` (rotated json logs).
MariaDB is NOT in compose (host instance, see §2). AutoDS connects with a dedicated DB user `autods_app` (no SUPER, no GRANT). Audit table user `autods_app` has no UPDATE/DELETE on `audit_logs` (08 §11).

Compose hardening:
- `read_only: true` for `api`, `worker`, `beat` root filesystem; tmpfs for `/tmp`.
- `security_opt: ["no-new-privileges:true"]`, `cap_drop: ["ALL"]`.
- Non-root user (UID 10001).
- Health checks: api `GET /api/v1/health`; redis `redis-cli ping`.
- Resource limits: api 1 CPU / 1 GB; worker 2 CPU / 2 GB; redis 0.5 CPU / 512 MB (proposal, 6 vCPU / 5.5 GB host).

## 4. Nginx and SSL
- Vhost: `autods.mirrorservice.ir`.
- TLS: certificate from Let's Encrypt (HTTP-01 through nginx `/.well-known/acme-challenge/`), renewed by certbot systemd timer (`certbot-renew.timer`), reload nginx on success. Alert if cert expires within 14 days.
- Protocols: TLSv1.2, TLSv1.3. Ciphers: Mozilla intermediate. OCSP stapling on.
- Headers: `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Content-Security-Policy` (default-src 'self'; connect-src 'self' wss://autods.mirrorservice.ir).
- Rate limit at nginx: `limit_req_zone` 20 r/s per IP for `/api/`, burst 40 (proposal; app-level limits in 04 §5 still apply).
- Body size: 1 MB for `/api/`, 10 MB for export uploads if any.
- `/ws/`: upgrade headers, timeout 1 h.
- Admin panel and API on the same host; no separate subdomain in v1.
- IP allowlist for `/admin` paths is optional (OPEN-DEP-2).

Nginx config is stored in `deploy/nginx/autods.conf` (repository) and copied to `/etc/nginx/conf.d/autods.conf` only after approval. `nginx -t` must pass before reload.

## 5. Firewall (firewalld) — planned changes, all need approval
| Zone / rule | Change | Reason |
|---|---|---|
| public: 443/tcp | allow (already allowed for other vhosts) | AutoDS HTTPS |
| public: 80/tcp | allow only for ACME (already present) | cert renewal |
| public: 2055/udp | **not** opened on AutoDS server | collector receives NetFlow (on collector host) |
| public: 9119/tcp | unchanged | Hermes dashboard (owner rule) |
| public: 22/tcp | unchanged | SSH (owner rule) |
| public: 3306/tcp | **close** (requested by plan, needs approval) — MariaDB must listen on localhost | owner approval required, see §2 |

Collector host firewall: allow 2055/udp only from configured router management/export IPs (list from Q-05). Deny all else.

## 6. Backup and restore
- MariaDB: nightly `mariadb-dump --single-transaction` for `autods` DB, gzip, encrypted with `age` (public key from owner); retention 14 daily, 8 weekly, 12 monthly (proposal). Backup user has read-only grants.
- Redis: AOF persisted; not a source of truth (08 §14). Backed up optionally for convenience.
- Config and secrets: `/etc/autods/` tar, encrypted, stored offline by the owner. Master key backed up separately (08 §8).
- nfcapd raw files: kept per retention (OPEN-TRF-3); copy of last 7 days on backup target.
- Off-host copy: owner-provided storage (OPEN-DEP-1). Not configured in this design.
- Restore test: quarterly and before each major release. Steps: restore DB dump to a fresh MariaDB in the lab (`autods-lab`), start api with restored DB, run `GET /api/v1/health` and the integrity check (sum of raw = sum of hourly per service, sample 100 services). Result stored in `docs/test-reports/restore-YYYY-MM-DD.md`.
- RPO target: 24 h (nightly dump) and 5 min for traffic raw via nfcapd (files are the raw source). RTO target: 4 h (proposal).

## 7. Logging
- App logs: JSON lines to stdout (Docker json-file driver, max-size 50 MB, max-file 5).
- Access logs: nginx JSON format with `request_id`, status, upstream time.
- Audit: DB table (08 §11) plus a daily export file, encrypted, kept 2 years.
- Secret redaction filter in app (08 §8); grep tests in CI.
- Log shipping: off-host syslog or log collector — owner to choose (OPEN-DEP-3).

## 8. Monitoring
- Health: `GET /api/v1/health` (dependency status), `GET /api/v1/health/collector` (per source).
- Metrics: Prometheus exporters (optional, OPEN-DEP-4): nginx, api request durations, Celery queue depth, outbox backlog, breaker states, collector last-file age, buckets incomplete.
- Alerts (email/SMS via 10 §3.12 channels):
  - API 5xx rate > 2% for 5 min.
  - Outbox pending > 100 or oldest > 15 min.
  - Collector source down > 15 min.
  - Disk usage > 80%.
  - Certificate expires < 14 days.
  - Any execution in `needs_review`.
  - Backup job failed.
- Uptime check from an external probe (owner to provide, OPEN-DEP-5).

## 9. WHMCS side deployment
- Copy `modules/servers/autods_traffic/` and `modules/addons/autods_addon/` to `crm.mirrorservice.ir` after owner approval; no WHMCS core file is modified.
- WHMCS addon activation creates `tblautods_outbox` (05 §6.1). Rollback: deactivate module; table is kept (no data deletion).
- Cron: WHMCS cron already used by the install; ResetMonthlyQuota dispatch and queue flush are scheduled from WHMCS cron (OPEN-WHMCS-4).
- Test on `whmcs-test` (11) before production copy.
- Database changes to WHMCS (`tblautods_outbox`, `tblcustomfields` entries) are made only through the addon's activation routine, after owner approval.

## 10. Release procedure
1. Tag release, build images, push to local registry (owner-approved location).
2. Run tests (11 gates) in lab.
3. Backup DB (§6) and config.
4. Deploy: `docker compose pull && docker compose up -d` for api/worker/beat; run `migrate` once; verify health.
5. Rollback plan: previous image tag kept; migrations are backward-compatible for one version (expand/contract); if a migration is destructive, rollback = restore from backup (documented).
6. Smoke test: health, login, create test service in lab first, then production read-only checks.
7. Post-deploy: watch dashboards for 30 min.

## 11. Approval items (owner must approve before Phase 6)
- AP-1: MariaDB bind address change (127.0.0.1) and firewall port 3306 closure.
- AP-2: Install Redis in Docker and AutoDS containers on the host.
- AP-3: Install nfdump/nfcapd on collector host (which host: Q-05).
- AP-4: Firewall rule changes (§5).
- AP-5: Let's Encrypt certificate for `autods.mirrorservice.ir`.
- AP-6: Copy WHMCS module files and activate addon on `crm.mirrorservice.ir`.
- AP-7: Backup target and encryption key ownership (OPEN-DEP-1).

## 12. Open items
- OPEN-DEP-1: off-host backup storage and who holds the `age` private key.
- OPEN-DEP-2: admin IP allowlist (yes/no).
- OPEN-DEP-3: log shipping target.
- OPEN-DEP-4: Prometheus (yes/no).
- OPEN-DEP-5: external uptime probe provider.

## Phase 9 final status
Release `v1.0.0` is prepared in `release/RELEASE_TAG` and `RELEASE_NOTES.md`.
`docs/15-production-checklist.md` contains every deployment gate; none was
executed. Production compose/nginx examples were validated as YAML/syntax only.
No live host, DNS, Nginx, SSL, firewall, WHMCS install or network device was
changed. A Git tag was not created because `/root/autods` is not a Git repository.
