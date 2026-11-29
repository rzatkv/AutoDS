# 13 - Open Questions (only those needed for later phases)

Rule: a question is listed only if it cannot be answered from verified facts and it blocks a later phase. Each has options, the effect of each option, and a safe default. Resolved items are recorded in DECISIONS.md and are not repeated here.

## Resolved in this phase (see DECISIONS)
- Q-08 Database: MariaDB 10.5.29 (D-03).
- Domain `autods.mirrorservice.ir` (D-01). NetFlow v9 + IPFIX primary, v5 optional (D-10). Cisco generic IOS only (D-08).
- WHMCS 8.13.1 (D-12).
- OPEN-WHMCS-1 Provisioning function names and return contract: CLOSED (D-31), from the official WHMCS sample module.
- OPEN-WHMCS-2 `AfterModuleRenew`: CLOSED (D-32). Not a WHMCS hook; renewal uses `PreModuleRenew` (before) and the `Renew` function.
- OPEN-WHMCS-3 `InvoicePaid`: CLOSED (D-33). Verified in the official invoices hook page with parameters `invoiceid` and `invoice`.
- OPEN-WHMCS-4 ResetMonthlyQuota scheduler: CLOSED (D-34). AutoDS Celery Beat owns the reset.
- OPEN-WHMCS-5 billing period source: CLOSED (D-35). Derived from `tblhosting.nextduedate` and `billingcycle`, per WHMCS calendar-period rules.
- OPEN-WHMCS-6 cron hook parameters: CLOSED (D-36). `DailyCronJob`, `AfterCronJob`, `PreCronJob` take no parameters (verified). AutoDS does not depend on them.

## Open questions (blocking later phases)

### Q-01 WHMCS product, custom fields and client groups (Phase 2)
- Verified: 0 products, 0 servers, 0 client groups, 0 custom fields, 0 services, 1 client (install is near empty).
- Options: (a) owner creates the first dedicated-server product now (13 §8 of docs/05 lists the config options); (b) product designed in Phase 2 and approved by owner; (c) a test product only in the lab.
- Effect: (a) real billing starts before the module is built; (b) reviewed first; (c) lab only.
- Safe default: (c) in the lab, (b) for production. Nothing is created in production without approval.
- Blocks: Phase 2 going live.

### Q-02 Cisco models and IOS/IOS-XE versions (Phase 4)
- Options: (a) owner gives model and version per device; (b) owner approves a sandbox device or emulator.
- Effect: (a) syntax can be checked against the real platform; (b) checked by test.
- Safe default: templates stay `draft`; no device is touched.
- Blocks: Phase 4 going live.

### Q-03 NetFlow exporter details and nfdump/NfSen version (Phase 3)
- Options: (a) owner gives the exporter type per router and the target version; (b) latest stable nfdump package from AlmaLinux 9 repositories, installed after approval.
- Safe default: v9 and IPFIX supported, v5 off, nothing installed without approval.
- Blocks: Phase 3.

### Q-05 Collector placement (Phase 3 and firewall)
- Options: (a) AutoDS server; (b) separate collector host; (c) separate container on AutoDS host (not recommended for UDP exposure).
- Safe default: (b). AutoDS reads files through a constrained wrapper only.
- Blocks: Phase 3 and firewall plan (docs/12 §5).

### Q-06 Quota direction per product (Phase 3)
- Options: in, out, total.
- Safe default: total, configured per product (`services.quota_direction`).
- Blocks: Phase 3 billing logic.

### Q-07 Default action on non-renewal (Phase 4 policy seed)
- Options: none, throttle, block_internet, shutdown_interface.
- Safe default: none; admin chooses per service.
- Blocks: policy seed only.

### Q-09 Approval model (Phase 4)
- Options: (a) Super Admin approves all template versions and destructive actions; (b) two Super Admins per approval.
- Safe default: (a), with OPEN-RBAC-2 noted (docs/09 §10).
- Blocks: Phase 4.

### Q-10 Public exposure of AutoDS (Phase 6)
- Options: (a) only HTTPS 443 (and 80 for ACME) through nginx; (b) admin panel also limited to an owner IP list.
- Safe default: (a). Port 9119 and other services are not touched.
- Blocks: Phase 6.

### Q-11 Backup storage and key custody (Phase 6)
- Options: (a) encrypted local backup plus owner-held copy (recommended); (b) off-host storage with owner-held key; (c) no off-host backup.
- Safe default: (a).
- Blocks: Phase 6.

### Q-12 Role names and 2FA for NOC Operator (Phase 1)
- Options: keep six roles (docs/09 §1); 2FA recommended or mandatory for NOC Operator.
- Safe default: names as in docs/09; 2FA recommended.
- Blocks: Phase 1 admin model.

### Q-13 Raw traffic retention (Phase 3)
- Options: 30, 90 (proposed), or 365 days of 5-minute raw buckets.
- Safe default: 90 days; aggregates kept longer.
- Blocks: Phase 3 maintenance job.

### Q-14 Customer identifiers collected from WHMCS (Phase 2)
- Verified: WHMCS 8.13.1 core `tblclients` has no column for national ID, economic code, company registration number or VAT/tax ID (checked against `information_schema.columns`, see docs/05 §1). These can only exist as WHMCS Custom Fields, and none exist yet.
- Options: (a) owner creates admin-only Custom Fields in WHMCS for each identifier (recommended, mapping in docs/05 §10); (b) identifiers are entered only in AutoDS and never synced; (c) identifiers are not collected at all.
- Effect: (a) full sync but requires owner to create fields; (b) no WHMCS change, but manual entry; (c) reduced functionality.
- Safe default: (b). Nothing is synced until the owner decides. Privacy rules in docs/03 §6 apply in every case.
- Blocks: legal-entity identifier sync (Phase 2 only).

### Q-15 Sensitive-data policy for national ID and mobile (Phase 1)
- Options: (a) store national ID encrypted with a blind index (current DDL); (b) store only a hash (no decryption ever); (c) do not store.
- Safe default: (a). Encryption key handling per docs/08 §8.
- Blocks: Phase 1 model sign-off.


## Required task before Phase 2 (owner decision, 2026-11-22)
- **TASK-RENEW-LIVE (mandatory before Phase 2):** verify that WHMCS 8.13.1 calls the module function `Renew` when a renewal invoice is paid, and that `PreModuleRenew` fires in the same flow. Evidence today is documentation only (S1, S2, S5); no code path was executed. Test on a separate sandbox WHMCS instance, not the production install. Do not run this test on `crm.mirrorservice.ir`. Phase 2 does not go live until this task passes.

## Summary (blocking by phase)
- Phase 1: Q-12, Q-15.
- Phase 2: Q-01, Q-14.
- Phase 3: Q-03, Q-05, Q-06, Q-13.
- Phase 4: Q-02, Q-07, Q-09.
- Phase 6: Q-10, Q-11, and approval items AP-1 to AP-7 (docs/12 §11).
