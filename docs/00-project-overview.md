# AutoDS - Project Overview (Phase 0)

- Official domain: `autods.mirrorservice.ir` (two r's, confirmed by owner; subdomain `autods` is in DNS)
- Source spec: `/root/skill-atods.md` (read in full, 1135 lines)
- Purpose: sell, monitor, calculate and control dedicated-server traffic. Sync with WHMCS, read traffic from NfSen/nfdump, and enforce quota policies (Throttle / Block Internet / Shutdown Interface) on Cisco IOS/IOS-XE devices only through admin-approved Command Templates.
- Status: DESIGN ONLY. No production code, no changes to server, WHMCS, network devices, DNS, NfSen or live services.

## Server findings (read-only, 2026-11-22)
| Item | Finding |
|---|---|
| OS | AlmaLinux 9.9 |
| Docker / Compose | Docker 29.10.0, Compose v5.8.0 (available) |
| Python | 3.14.9 on host (spec requires 3.12+; OK, but use a pinned 3.12 image for AutoDS) |
| Database on host | MariaDB 10.5.29, listening on `*:3306`. **Spec requires MySQL 8.x + InnoDB.** Not the same product. See DECISIONS D-03 |
| Redis | NOT installed |
| nfdump / nfcapd | NOT installed |
| NfSen | Not verified (not found in read-only checks so far) |
| Web | nginx on 80/443; `crm.mirrorservice.ir` directory exists under /var/www |
| Other listeners | 9119 (Hermes dashboard, do not touch), 8091 (AbrPanel v2, localhost), 22 (SSH) |

## Key constraints from spec
- MySQL = source of truth; Redis = cache/queue/pubsub; Celery = jobs; WebSocket = live UI only.
- Every job idempotent and retryable; outbox pattern for pending network actions; sync recovery after restart.
- Commands only from Command Templates; no command built in code.
- Bilingual FA/EN, RTL/LTR, PWA, OpenAPI 3.
- WHMCS and AutoDS may run on separate servers; HTTPS only.

See 01-requirements.md onward. Open items are in 13-open-questions.md.
