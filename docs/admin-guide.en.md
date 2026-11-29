# Administrator Guide (English)

## Authentication and access

Accounts are created by a Super Admin. Passwords use argon2id with a minimum
of 12 characters, TOTP is supported and sensitive actions require
re-authentication. Permission codes are listed in
`docs/09-rbac-and-permissions.md`: `nfsen.*`, `templates.*`, `policies.*`,
`settings.manage`, `usage.*`, `reports.read` and `audit.read`.

## NfSen sources

Create, edit, disable and delete sources through `/api/v1/nfsen-sources`.
Disabling or deleting a source that has active services is blocked. Status and
history are read from the database only — no real NfSen connection is made.

## Command templates

Templates are versioned; version 1 is `draft`. Forbidden keywords and a strict
variable whitelist are enforced. A dry run renders text and sends nothing.
Approval requires a successful dry run and an approver different from the
creator. Execution is simulated in `sandbox` mode with
`sent_to_device=false`.

## Policies

A policy carries an action, quota trigger, alert thresholds and scope
assignments. Priority is user > customer group > service profile > global.
The policy-to-NfSen link is materialised through that source's services and
`scope=user` assignments (D-71).

## Notifications

Channels (email/sms/telegram/webhook) and fa/en templates are managed under
`/api/v1/notifications/*`. Secret-like fields are rejected. Sending, retry and
logs are mock-only in the lab.

## Security and limiting

`SESSION_COOKIE_SAMESITE=Strict`, `CSRF_COOKIE_HTTPONLY`,
`X_FRAME_OPTIONS=DENY` and password validators are active. Every DRF endpoint
is limited to 60 requests/minute per IP and per user; WHMCS HMAC paths use
their own limiter. `X-Forwarded-For` is not trusted by default.

## Backup and recovery

The strategy and scripts are in `docs/16-backup-recovery-design.md` and
`deploy/backup/`. AES-256, gzip and a `.sha256` sibling are mandatory.
Production restore requires explicit `--confirm` and owner approval.

## Deployment

Follow `docs/15-production-checklist.md` to the end. Every `[APPROVAL]` item
requires explicit owner confirmation. None of these operations were performed
by this project.
