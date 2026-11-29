# 01 - Requirements

Source: /root/skill-atods.md. IDs are for traceability.

## Functional
- FR-01 Import dedicated-server services from WHMCS (Create, Suspend, Unsuspend, Terminate, Renew, ChangePackage, dates, package, quota).
- FR-02 Generate per-server identifiers: internal UUIDv7 (or ULID) and public ID `ADS-SRV-YYYY-NNNNNN`. Public ID closed on terminate, never deleted; reactivation creates a new ID; history preserved.
- FR-03 Store hardware: model, CPU, RAM, disk, iLO IP, interfaces, VLAN, IP ranges.
- FR-04 Read traffic from NfSen/nfdump per NfSen source, filtered by interface/VLAN/IP range; Inbound+Outbound (configurable).
- FR-05 Monthly quota; reset at new billing period; keep history.
- FR-06 Enforce policy at 100% or on non-renewal: Throttle, Block Internet, Shutdown Interface, Custom Action. Priority: user > customer group > service profile > global default. Lift all restrictions after purchase/renewal.
- FR-07 Admin-managed Command Templates (versioned, dry-run, rollback, approval).
- FR-08 Alerts at 50/80/90/95/100% via email, SMS, in-panel, webhook (Telegram later).
- FR-09 Reports: real-time, daily/weekly/monthly, top/low consumers, near-quota, throttled/blocked list, Excel/CSV/PDF, peak analyzer.
- FR-10 Audit log, system log, command execution log.
- FR-11 Public documented REST API (v1).
- FR-12 WHMCS module (PHP) with Provisioning + Addon, admin and client widgets, hooks, sync queue, help and about pages.
- FR-13 Manual usage correction and manual import (with reason + audit).

## Non-functional
- NFR-01 No data loss on sudden shutdown, Redis/NfSen/WHMCS/SSH outage. Outbox + retry.
- NFR-02 Idempotent network actions; no duplicate execution.
- NFR-03 Timeouts, retries with backoff, circuit breaker on all external calls.
- NFR-04 Clock skew handled (HMAC timestamp window).
- NFR-05 Secrets encrypted at rest (SSH keys/passwords in vault or encrypted storage).
- NFR-06 Bilingual FA/EN, RTL/LTR, responsive, PWA, dark/light.
- NFR-07 Test environment is kept after testing.
- NFR-08 Migrations reversible; utf8mb4, InnoDB, UTC storage.

## Out of scope for phase 0
Any code, any installation, any change to live systems.
