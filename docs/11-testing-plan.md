# 11 - Testing Plan (complete design)

Status: COMPLETE as design. Nothing here is built yet; environment setup is Phase 6, and only after owner approval. The test environment is permanent and must NOT be torn down at the end of testing (owner rule). Teardown commands are forbidden in every test script.

## 1. Test environment (Docker Compose, permanent)
Compose project name: `autods-lab`. Network: `autods_lab_net` (internal bridge). Ports published only on 127.0.0.1.

| Service | Image (proposal) | Purpose | Pinned |
|---|---|---|---|
| `db` | `mariadb:10.5.29` | Same engine as host (owner decision) | yes |
| `redis` | `redis:7-alpine` | Cache, Celery broker, nonce, breaker | yes |
| `api` | built from `backend/` | Django + DRF + Channels (Daphne) | yes |
| `worker` | same image | Celery worker | yes |
| `beat` | same image | Celery Beat | yes |
| `frontend-build` | built from `frontend/` | static build served by nginx | yes |
| `nginx-lab` | `nginx:1.27-alpine` | TLS termination with self-signed lab CA; serves frontend, proxies API | yes |
| `nfcapd-collector` | built from `lab/collector/` (nfdump/nfcapd package build, version = Q-03 outcome) | Receives NetFlow v9/IPFIX on UDP 2055 | yes |
| `netflow-gen` | built from `lab/netflow-gen/` (Python, `scapy`-based v9/IPFIX generator) | Synthetic flows for known services | yes |
| `router-mock` | built from `lab/router-mock/` (SSH server emulating generic IOS CLI) | Executor tests (no real device) | yes |
| `whmcs-test` | built from `lab/whmcs-test/` (WHMCS 8.13.1 release, separate DB) | WHMCS module tests | yes |
| `whmcs-db` | `mariadb:10.5.29` | WHMCS test DB | yes |
| `seed` | built from `lab/seed/` | Loads seed data; idempotent | yes |

Rules:
- Compose `stop` / `start` is allowed. `down -v` and volume deletion are forbidden in all scripts (owner rule).
- Data volumes are named (`autods_lab_db`, `autods_lab_whmcs`, `autods_lab_nfcapd`) and are backed up by 12 §6.
- Lab secrets are generated at first run and stored in `lab/.secrets/` (mode 0700), not committed.
- The lab must not reach real routers, real WHMCS, or the real DNS zone. Outbound network is blocked except the image registry during build.

## 2. Seed data (`lab/seed/`)
- 3 customer groups: `Standard`, `Premium`, `Test`.
- 2 service profiles: `DS-PRO-100` (quota 10 TB), `DS-BASIC-50` (quota 5 TB).
- 1 NfSen source per device: `lab-src-01` (v9), `lab-src-02` (IPFIX), `lab-src-03` (v5, disabled by default).
- 2 devices: `mock-r1` (router-mock, IOS generic), `mock-sw1` (router-mock).
- 20 services with: public ID, WHMCS id 90001–90020, interfaces (ifindex 10–29), VLAN 1200–1219, CIDR /29 from `10.200.0.0/16` (lab-only ranges, never public).
- Admin users: `lab-superadmin`, `lab-admin`, `lab-noc`, `lab-billing`, `lab-auditor` with fixed lab passwords generated at first run.
- Traffic: 30 days of 5-min buckets for every service (deterministic pseudo-random with seed `42`), with planted events: service 90003 reaches 80%, 90004 reaches 100%, 90005 has a 2-hour gap.

Seed is idempotent: re-running must not duplicate rows (natural keys checked).

## 3. Test layers
| Layer | Tool | Location | Gate |
|---|---|---|---|
| Unit (backend) | pytest, pytest-django | `tests/unit/` | 85% line coverage on core modules |
| Unit (frontend) | Vitest + Testing Library | `frontend/src/**/*.test.tsx` | 80% |
| Integration (API) | pytest + httpx against lab `api` | `tests/integration/` | all endpoints in 04 |
| Contract | OpenAPI validation (`openapi-spec-validator`, `schemathesis`) | `tests/contract/` | 0 errors |
| E2E (UI) | Playwright (Chromium) | `e2e/` | all flows in §5 |
| WHMCS module | PHPUnit + WHMCS test harness on `whmcs-test` | `tests/whmcs/` | all functions in 05 §3 |
| Security | see §7 | `tests/security/` | 0 high/critical findings |
| Performance | k6 + pytest-benchmark | `tests/perf/` | see §8 |
| Recovery | chaos scripts (docker stop/start) | `tests/chaos/` | see §6 |

Test reports go to `docs/test-reports/` (one file per run, dated).

## 4. Unit and integration cases (by design doc)

### 4.1 API (04)
- HMAC: valid signature accepted; body changed → 401; method changed → 401; path changed → 401; timestamp ±301 s → 401; nonce reused → 401; missing headers → 401.
- Idempotency: same key + same body → replay header; same key + different body → 409; concurrent duplicate → 409 `idempotency_in_progress`.
- Rate limit: 61st write in a minute → 429 with `Retry-After`.
- Scope: each endpoint with a key lacking the scope → 403.
- IP allowlist: request from outside → 403 before body parse.
- Validation: each field type/range → 400 with field error.
- Terminated service writes → 422 `service_terminated`.
- Pagination cursor stability under concurrent inserts.

### 4.2 WHMCS module (05)
- Each function in 05 §3 with: success, AutoDS down (queued), AutoDS 4xx (failed, not retried), AutoDS 5xx (retried), duplicate call (idempotent).
- Queue ordering: suspend then unsuspend keep order under retries.
- Secret never in logs (grep test on module log).
- Client Area: other client's service → 404.

### 4.3 Traffic (07)
- Filter builder: interface only, VLAN only, both, multiple CIDRs (1, 64, 65 → reject).
- Inbound/outbound split correct on fixture nfcapd files.
- Aggregation: raw → hourly → daily → monthly totals equal sum of raw.
- Period reset: twice in same period → one row; across period boundary → new row.
- Gap detection: 10-min gap → degraded, 15-min gap → down; incomplete buckets not counted as zero.
- Recovery: re-run recovery twice → no duplicate rows, totals unchanged.
- Manual correction: reason < 10 chars → 400; correction appears as adjustment row; raw unchanged.

### 4.4 Templates and executor (06)
- Render: every template in 06 with valid variables gives exact expected text (golden files).
- Validation: each variable with invalid value (see 06 §3) → rejected, nothing rendered.
- Forbidden keywords: body with `reload` → rejected at save time.
- Approval: self-approval → accepted (D-26 reversed 2026-12-02: creator may approve their own version); approval reused after variable change → 403.
- Dry run: `sent_to_device` false; no SSH connection opened (mock asserts zero connections).
- Idempotency: T-01 applied twice → second run `no_change`.
- Rollback: T-01 then T-02 → router-mock config returns to original (diff empty).
- Failure: router-mock returns `% Invalid input` → execution `failed`, further commands not sent.

## 5. End-to-end (UI) flows (Playwright)
E2E-01 Login with password + TOTP; wrong TOTP three times → lockout message.
E2E-02 Enrol TOTP on first login; recovery codes shown once.
E2E-03 Create service via API (as WHMCS would) → appears in list within 5 s (WebSocket).
E2E-04 Suspend service from UI → operation pending → succeeded; status chip updates.
E2E-05 Service 90003 at 80% → alert visible on dashboard; acknowledge.
E2E-06 Service 90004 at 100% → policy resolved; approval request appears for Super Admin.
E2E-07 Super Admin approves request with re-auth → execution succeeded on `mock-r1`.
E2E-08 Renew service 90004 → restriction lifted (template T-06) after approval.
E2E-09 Template editor: forbidden keyword shows warning; dry run shows `sent_to_device: false`.
E2E-10 Analyzer: pick 3 services, 7-day range, compare toggle; gaps hatched for service 90005.
E2E-11 Reports: export XLSX; file opens; row count equals on-screen count.
E2E-12 RTL/LTR: switch to fa → layout mirrored; numerals Persian; switch back to en.
E2E-13 Responsive: 375 px width → menu becomes bottom sheet; tables become cards.
E2E-14 PWA: manifest valid; service worker registers; app shell loads offline (read-only message).
E2E-15 Billing Viewer: no Devices menu, no template execute button; direct URL → 403 page.
E2E-16 Auditor: audit page visible; export works; no edit controls.
E2E-17 Settings: change alert threshold; audit entry shows before/after; secret fields never displayed after save.
E2E-18 WHMCS widget (against `whmcs-test`): client sees own service only; other client service id → not found page.

## 6. Failure and recovery tests (chaos)
Each test records: time of fault, time of detection, time of recovery, data loss (must be zero), duplicate actions (must be zero).

| ID | Fault | Method | Expected |
|---|---|---|---|
| CH-01 | Redis stop 10 min | `docker compose stop redis` during API writes | writes queued in MariaDB outbox; API nonce fail-closed (503 for signed requests) or fallback limits; after start, outbox drains, no duplicate network action |
| CH-02 | NfSen/collector stop 30 min | stop `nfcapd-collector`; restart after 30 min | source `down` after 15 min; buckets incomplete; on restart recovery fills gaps; totals equal reference fixture |
| CH-03 | SSH (router-mock) unreachable during execute | `docker compose pause router-mock` mid-execution | execution `failed` after retries; breaker opens; no partial apply without `needs_review`; after unpause, idempotency check decides |
| CH-04 | Server hard shutdown during template execution | `docker kill worker` after pre-snapshot, before commit | on restart, execution moved to `needs_review` or completed from device state; no duplicate command |
| CH-05 | MariaDB restart | `docker compose restart db` | API 503 during outage; no writes lost; recovery completes |
| CH-06 | Celery beat stop | stop beat for 1 h | quota reset and aggregation catch up with idempotent keys; no double reset |
| CH-07 | AutoDS unreachable from WHMCS | block port in `whmcs-test` network for 1 h | WHMCS queue grows; drains in order after restore |
| CH-08 | Full-stack power loss | `docker kill` all app containers; restart | nothing lost; outbox and recovery jobs resume |

Acceptance: zero data loss and zero duplicate network actions in all CH tests.

## 7. Security tests
- Command injection: variables with `;`, `|`, `&&`, backticks, `$()`, newline, `?`, Tab, Unicode lookalikes (e.g. fullwidth semicolon) → rejected, never rendered.
- Template body with forbidden keywords (06 §1) → rejected at save; attempted execution via API with crafted template version → rejected.
- HMAC forgery: altered body with original signature → 401; key without scope → 403.
- Replay: captured signed request replayed after 6 min → 401; within window with same nonce → 401.
- 2FA: replayed TOTP in same step → rejected; 5 wrong codes → lock.
- Session: cookie without `Secure`/`HttpOnly` flagged by test; CSRF token missing → 403.
- IDOR: client A requests service of client B via WHMCS widget and API → 404/403.
- Privilege escalation: Billing Viewer calls every write endpoint → 403.
- Secret leakage: grep logs and API responses for secret patterns → zero hits.
- Dependency scan: `pip-audit`, `npm audit --omit=dev`, `trivy image` → no high/critical without documented acceptance.
- TLS: `testssl.sh` against lab nginx → grade A (self-signed lab CA noted).
- Headers: HSTS, X-Content-Type-Options, frame-ancestors (CSP) present.

Reports: `docs/test-reports/security-YYYY-MM-DD.md`.

## 8. Performance tests
Targets (proposal, confirm in Phase 1):
- API read p95 < 300 ms at 20 concurrent users with 2,000 services.
- Usage ingestion: 2,000 services × 5-min buckets (≈ 576 k rows/day) processed within 60 s per cycle.
- Report generation (1 month, 2,000 services, XLSX) < 60 s.
- Dashboard WebSocket update lag < 2 s.
Scripts: k6 for API load; pytest-benchmark for aggregation. Results stored in `docs/test-reports/perf-YYYY-MM-DD.md` with dataset size and hardware.

## 9. Acceptance criteria (Phase 6 gate)
- All unit and integration gates in §3 met.
- All E2E in §5 pass in Chromium.
- All chaos tests in §6 pass with the acceptance rule.
- Security §7 has no open high/critical findings.
- Performance §8 meets targets or has an owner-approved exception.
- Lab environment remains running; status recorded in the report.

## 10. Execution order
1. Build images and seed (Phase 6 step 1).
2. Unit and contract tests (fast, every commit).
3. Integration and WHMCS module tests.
4. E2E.
5. Chaos and recovery.
6. Security and performance.
7. Reports written to `docs/test-reports/`; lab kept.

## 11. Open items
- OPEN-TEST-1: NetFlow generator library (scapy vs. custom encoder) — decide in Phase 6.
- OPEN-TEST-2: WHMCS 8.13.1 test install source (release tarball checksum) — owner to provide licence or approve use of the existing install's code only.
- OPEN-TEST-3: Cisco device emulation: `router-mock` is generic; real IOS/IOS-XE behaviour requires Sandbox hardware or owner-approved emulator (Q-02).
- OPEN-TEST-4: performance targets confirmation by owner.
