# 16 — Backup and recovery strategy (Phase 8)

Status: implemented and verified in the Docker lab. Production scripts are
prepared but NOT executed, installed or scheduled on any live host.

## 1. Strategy

| Scope | Frequency | Retention | Storage | Encryption |
|---|---|---|---|---|
| Full logical DB dump | daily 02:00 UTC | 30 days local | `/var/backups/autods/daily` (root-only) | AES-256-CBC with PBKDF2, 32-byte key from root-only file |
| Full logical DB dump | monthly 1st 04:00 UTC | 365 days local | `/var/backups/autods/monthly` (root-only) | AES-256-CBC with PBKDF2, 32-byte key from root-only file |
| Config / static / frontend files | weekly Sunday 03:00 UTC | 90 days local | `/var/backups/autods/weekly` (root-only) | AES-256-CBC |
| Monthly checksum + decryptability verification | 1st 04:30 UTC | report appended to log | `/var/log/autods/backup.log` | none (read-only) |
| Off-host copy | owner-gated | 365 days | encrypted copy held by owner | same key, never stored with data |

Rationale: raw traffic retention is 90 days (docs/07, Q-13 safe default);
backup key custody is the owner-held option (Q-11 safe default). Nothing is
uploaded to a remote service in this phase.

## 2. Naming standard

```
autods-<env>-<kind>-<YYYYMMDDTHHMMSSZ>.<format>.enc
autods-<env>-<kind>-<YYYYMMDDTHHMMSSZ>.<format>.enc.sha256
```

Examples (structure only): `autods-lab-db-20261125T120000Z.sql.gz.enc`,
`autods-production-files-20261125T030000Z.tar.gz.enc`.

## 3. Implementation

- **Lab/executable:** `backend/core/backup.py` — logical SQL dump via Django DB
  cursor, gzip compression, AES-256-GCM encryption, SHA-256 checksum, restore
  into `autods_test`, file archive via tar.gz, retention, RTO/RPO metadata and
  mock failure alerts. Verified by `core/tests/test_phase8_backup.py` (12 tests).
- **Production/prepared (not run):** `deploy/backup/backup_database.sh`
  (mysqldump), `backup_files.sh`, `restore_database.sh`, `restore_files.sh`,
  `verify_backup.sh`, and `deploy/cron/autods-backup.cron.example`.
- The slim lab image has no `mysqldump`; therefore the lab uses the Python
  logical dump while the production script uses mysqldump. Both follow the same
  naming, compression, encryption and checksum contract.

## 4. Secret hygiene

- Keys/passwords are read from root-only env or key files; no script prints them.
- No `set -x`, no `echo` of credentials, no secret values in filenames or logs.
- File backup explicitly excludes `.secrets`, `*.key` and `*.pem`.
- Audit/system log context contains only archive name, SHA-256 and byte size.
- Mock alerts write `notifications(type=backup_failure)` and a `system_logs`
  row with `channel=mock`; no email/SMS/HTTP is performed.

## 5. RTO / RPO

- `rto_seconds` is measured from backup start to artifact completion.
- `rpo_seconds` is the gap between the requested snapshot time and the actual
  backup start. Both are recorded in the returned metadata and logged.
- Production target (owner gate): RPO ≤ 24 h (daily), RTO ≤ 2 h with a tested
  restore. A restore drill must be executed by the owner on the target host.

## 6. Recovery procedure (owner to execute)

1. Verify checksum with `verify_backup.sh`.
2. Stop writers (api/worker/beat) after owner approval.
3. Run `restore_database.sh <archive> --confirm <target-db>`.
4. Run `restore_files.sh <archive> --confirm <target-dir>` if needed.
5. Run `manage.py check`, `makemigrations --check` and smoke tests.
6. Restart writers; record RTO/RPO in `docs/test-reports/restore-YYYY-MM-DD.md`.

## 7. Explicitly not done

No production backup or restore command was executed. No cron entry was
installed. No WHMCS install/database, router, switch, iLO, NfSen, DNS, Nginx,
SSL or firewall was touched. No new credential was created.

## Phase 9 final status
The lab implementation passed 12 backup tests (creation, AES-256, checksum,
restore round-trip, secret exclusion, retention, scheduling, mock alert, RTO/RPO).
Production scripts were validated with `bash -n` only and never executed.

