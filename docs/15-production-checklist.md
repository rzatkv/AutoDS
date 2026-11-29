# 15 — Production deployment checklist (preparation only)

Status: PREPARATION. Nothing in this document has been executed. Every step
marked `[APPROVAL]` requires explicit owner approval before it is run.

## 1. Gates before any deployment

- [ ] [APPROVAL] All 187+ tests green in the lab; `manage.py check`,
      `makemigrations --check`, schema diff and OpenAPI validation pass.
- [ ] [APPROVAL] AP-1…AP-7 from `docs/12 §11` decided by the owner.
- [ ] [APPROVAL] Q-03 (NetFlow version), Q-05 (collector host), Q-06
      (quota direction), Q-02/Q-07/Q-09 (device/policy/approval) answered.
- [ ] [APPROVAL] Backup target and key custody (OPEN-DEP-1, OPEN-SEC-4) decided.
- [ ] [APPROVAL] WHMCS module copy and addon activation on `crm.mirrorservice.ir`
      explicitly approved; this task never copies or activates it.

## 2. Host preparation (not executed)

- [ ] AlmaLinux 9.9 security updates applied in a maintenance window.
- [ ] MariaDB 10.5.29 bound to `127.0.0.1` only (AP-1), port 3306 not public.
- [ ] Docker 29.10.0 / Compose v5.8.0 present; no host Redis package installed.
- [ ] Dedicated DB user `autods_app`, no SUPER/GRANT; audit table append-only grants.
- [ ] SELinux context for Docker volumes checked; enforcing kept.
- [ ] Port 9119 and SSH 22 untouched; firewall changes limited to AP-4.

## 3. Secrets (not created in this phase)

- [ ] `AUTODS_SECRET_KEY`, DB password, SMTP/SMS/Telegram/webhook secrets come from
      a root-only env file or Docker secrets, never from the image or repository.
- [ ] `AUTODS_ENCRYPTION_KEY_FILE` points to a 32-byte key file mode 0400 owned by
      uid 10001, backed up separately from DB dumps.
- [ ] No credential value is copied into docs, logs, templates or chat.

## 4. Containers (production compose example)

Use `deploy/docker-compose.production.yml.example` as the base. Confirm:

- [ ] `read_only: true` + `tmpfs: /tmp` for api/worker/beat.
- [ ] `security_opt: ["no-new-privileges:true"]`, `cap_drop: ["ALL"]`.
- [ ] Non-root `user: "10001:10001"` (never root).
- [ ] `healthcheck` for api (`/api/v1/health`) and redis (`redis-cli ping`).
- [ ] CPU/memory limits per `docs/12 §3`.
- [ ] Only nginx publishes 80/tcp (ACME) and 443/tcp; db/redis publish nothing.
- [ ] Internal networks `edge` and `app`; MariaDB remains host-local.

## 5. Nginx / TLS (not applied)

- [ ] `deploy/nginx/autods.conf.example` installed only after approval and `nginx -t`.
- [ ] TLSv1.2/1.3, Mozilla intermediate ciphers, OCSP stapling.
- [ ] HSTS `max-age=31536000; includeSubDomains` once HTTPS verified.
- [ ] Headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
      `Referrer-Policy: strict-origin-when-cross-origin`, CSP per `docs/12 §4`.
- [ ] `limit_req` 20 r/s burst 40 on `/api/`; body limit 1 MB.
- [ ] Let's Encrypt certificate for `autods.mirrorservice.ir`, renewal timer,
      alert at <14 days.

## 6. Release (not executed)

1. Tag release; build and push image to the approved registry.
2. Run the full lab gate (tests, check, migrations, schema diff, OpenAPI).
3. Take DB and config backup; verify restore in the lab first.
4. `docker compose pull && docker compose up -d` for api/worker/beat.
5. Run `migrate` once on-demand; never on every container start.
6. Smoke test: `/api/v1/health`, login, 2FA, read-only service list.
7. Watch dashboards 30 minutes; keep previous image tag for rollback.
8. Rollback: previous tag, or DB restore if the migration was destructive.

## 7. Verification after deployment (owner to run)

- [ ] `curl -I https://autods.mirrorservice.ir/api/v1/health` returns 200 and HSTS header.
- [ ] No container runs as root: `docker inspect --format '{{.Config.User}}'`.
- [ ] `ss -ltn` shows 3306/6379 not on public interfaces.
- [ ] Audit log query for the deployment action exists; no secret in logs.
- [ ] Backup restore test result stored in `docs/test-reports/restore-YYYY-MM-DD.md`.

## 8. Explicitly unchanged by this preparation

WHMCS `crm.mirrorservice.ir` and its database, routers, switches, iLO, real NfSen,
DNS, production Nginx, SSL certificates and firewalld rules.

## 9. Decisions needed from the owner before production (NOT decided here)

None of the items below was decided in this fix. They stay open until the
owner decides them; no deployment step that depends on them may run first.

- [ ] AP-1: MariaDB bind address change (127.0.0.1) and firewall port 3306 closure.
- [ ] AP-2: Install Redis in Docker and AutoDS containers on the host.
- [ ] AP-3: Install nfdump/nfcapd on collector host (which host: Q-05).
- [ ] AP-4: Firewall rule changes (`docs/12 §5`).
- [ ] AP-5: Let's Encrypt certificate for `autods.mirrorservice.ir`.
- [ ] AP-6: Copy WHMCS module files and activate addon on `crm.mirrorservice.ir`.
- [ ] AP-7: Backup target and encryption key ownership (OPEN-DEP-1).
- [ ] TASK-RENEW-LIVE: verify that WHMCS 8.13.1 calls the module function `Renew`
      when a renewal invoice is paid, and that `PreModuleRenew` fires in the same
      flow. Test on a separate sandbox WHMCS instance, never on
      `crm.mirrorservice.ir`. Phase 2 does not go live until this task passes.
- [ ] Open questions Q-02, Q-03, Q-05, Q-06, Q-07, Q-09 (see `docs/13` and
      `docs/12 §11`) answered by the owner.
