# 14 — Security review and hardening (Phase 7)

Status: VERIFIED in the Docker lab only. No production host, WHMCS install,
network device, DNS, Nginx, SSL or firewall was changed.

## 1. Scope and evidence

All findings below are from the local repository `/root/autods/` and the
`autods-lab` Docker project. Test evidence is `core/tests/test_phase7_security.py`
(22 tests, all green in this session).

## 2. Code scan (SQL injection, XSS, CSRF, IDOR)

| Area | Evidence | Result |
|---|---|---|
| Raw SQL / f-string queries | `grep -rn -E 'cursor.execute\(|\.raw\(|\.extra\(|execute\(f\"' backend --include='*.py'` → matches only in `core/tests/test_unit_models.py` (read-only schema tests) | No raw user-controlled SQL in application code |
| `eval` / `exec` / `os.system` / `shell=True` / `pickle.load` | Static test `test_static_scan_no_dangerous_patterns` over `core/*.py` | No occurrence |
| JS injection sinks | Frontend source contains no `innerHTML` or `dangerouslySetInnerHTML`; all data is rendered by React text nodes | No DOM XSS sink |
| Template variables | `phase3_engine.validate_variable` strict regex/range; `<script>alert(1)</script>` rejected by `test_xss_variable_rejected` | Injection text rejected |
| CSRF | `CsrfViewMiddleware` present; API authenticates with Bearer token only (test `test_cookie_only_request_is_denied`); `CSRF_COOKIE_SECURE` and `CSRF_COOKIE_HTTPONLY` True | Cookie-only state change denied |
| IDOR | `test_idor_summary_scoped_to_requested_service` and `test_idor_report_scoped_to_requested_service` — a request for service A returns only A's data | Scoped to requested service |
| Permissions | `test_permission_denied` — admin without `usage.read` gets 403 on usage endpoints | Enforced server-side |
| Logs | `test_audit_log_contains_no_password` — a wrong password is never written to audit rows; `mask_secrets`/`mask_structure` applied in phases 3–6 | No secret in logs |

## 3. SESSION_COOKIE_SAMESITE

- Before: a non-standard token-like string (not one of `Strict`, `Lax`, `None`).
  Django expects a valid SameSite value; this was incompatible with `docs/08 §5`.
- After: `SESSION_COOKIE_SAMESITE = "Strict"` in `backend/autods_project/settings.py`.
- Verified by `test_samesite_is_strict`.
- Change was made only in the repository settings used by the Docker lab. No
  production web server or cookie configuration was touched.

## 4. Django hardening

| Setting | Lab value | Production action (not applied) |
|---|---|---|
| `SESSION_COOKIE_HTTPONLY` | True | keep |
| `SESSION_COOKIE_SECURE` | True (`AUTODS_SECURE_COOKIES=1`) | keep behind HTTPS |
| `SESSION_COOKIE_SAMESITE` | `Strict` | keep |
| `CSRF_COOKIE_HTTPONLY` | True (new) | keep |
| `X_FRAME_OPTIONS` | `DENY` (new) | keep |
| `SECURE_CONTENT_TYPE_NOSNIFF` | True (new) | keep |
| `SECURE_SSL_REDIRECT` | False (env-gated, lab HTTP) | set `AUTODS_SECURE_SSL_REDIRECT=1` |
| `SECURE_HSTS_SECONDS` | 0 (env-gated) | set `AUTODS_HSTS_SECONDS=31536000` |
| `SECURE_HSTS_INCLUDE_SUBDOMAINS` | derived from HSTS | keep |
| `AUTH_PASSWORD_VALIDATORS` | min 12 + common + numeric (new) | keep |
| CORS | no `corsheaders` app; same-origin only | keep unless a documented cross-origin need appears |
| Rate limiting | global per-IP + per-user 60/min (D-98), login lockout, separate WHMCS HMAC limiter | keep enabled; add nginx `limit_req` per `docs/12 §4` |

Rate limiting: global DRF per-IP and per-user 60/min limiter implemented with
HTTP 429, `Retry-After` and hashed-identity logging (D-98). Login lockout and
the WHMCS HMAC limiter remain separate; WHMCS paths are exempt from the global
limiter. Production nginx `limit_req` from `docs/12 §4` is still an owner-gated
deployment step.

## 5. Docker hardening

- `backend/Dockerfile`: pinned `python:3.12-slim`, non-root `USER autods` (uid 10001),
  no cache in image, no secrets copied. Verified by `test_dockerfile_non_root_and_pinned`.
- `docker-compose.yml` (lab): single internal bridge `autods_lab_net`; db and redis
  publish no host ports; the only published port is `127.0.0.1:8080` for the lab nginx.
  Verified by three Docker tests.
- Lab services run as the image's non-root user `autods` (UID 10001); the lab
  compose sets no `user:` override. Production keeps UID 10001 as well — see
  `docs/15-production-checklist.md`.
- Lab healthchecks are configured for db (`mysqladmin ping`), redis
  (`redis-cli ping`) and api (`GET /api/v1/health`); `api`/`worker`/`beat`
  only start once db and redis are healthy.
- Secret management in lab: no secret file is mounted into any container.
  The encryption key is passed as the `AUTODS_ENCRYPTION_KEY` environment
  variable (the lab default is a placeholder, see `docker-compose.yml`); the
  database password and Django secret key come from the environment as well.
  No secret is baked into an image. Production uses `/etc/autods/keys` or
  Docker secrets per `docs/08 §8`.

## 6. Items intentionally NOT applied

- No change to WHMCS, its database, any router/switch/iLO/NfSen endpoint.
- No DNS, production Nginx, SSL certificate or firewall change.
- No production container was started, stopped or recreated.
- No new credential, API key or token was created.
