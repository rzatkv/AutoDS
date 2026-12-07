# AutoDS — Docker install (AlmaLinux 9)

One-command production install of AutoDS with Docker Compose on a **clean,
dedicated AlmaLinux 9 server**. This is the Docker path. The native
(no-Docker) installer, `installation/install.sh` (MariaDB on port 3307),
is untouched and remains the alternative for the old path.

> **The one-liner below only works after these files are pushed to GitHub.**
> Until the push happens, the `raw.githubusercontent.com` URL 404s — run
> the installer from a local checkout instead
> (`sudo ./installation/docker/install.sh --domain=... --admin-email=...`).

## Quick install

Run exactly this (replace the domain and email with yours):

```bash
curl -fsSL https://raw.githubusercontent.com/rzatkv/AutoDS/main/installation/docker/install.sh -o /tmp/autods-docker-install.sh
sudo bash /tmp/autods-docker-install.sh --domain=autods.example.com --admin-email=admin@example.com
```

The script fetches the code itself (git clone of the GitHub repo) when the
project files are not already on the machine, so the command works from any
directory. It asks interactively (hidden input) for the admin password and
any password not supplied in the environment. It takes a few minutes and
prints a summary at the end: frontend URL, API URL, admin login email,
and the commands to check status and logs.

## Flags

| Flag | Meaning |
|---|---|
| `--domain=HOST` | **REQUIRED.** Domain to serve the app on, e.g. `--domain=autods.example.com`. No fallback: the installer fails fast with a clear message without it, because certbot needs a real domain that resolves to this server. |
| `--admin-email=ADR` | Email for the first admin account (login email). Asked interactively if omitted. |
| `--repair` | Re-run safe steps on an existing install. Keeps the database, `/opt/autods/.env` secrets, and the admin account. Also pulls the latest code from the branch and rebuilds. A plain re-run without `--repair` on an existing install refuses (marker `.installed` found). |
| `--dry-run` | Print what would happen; change nothing. Needs no root. |
| `--no-ssl` | Skip certbot (plain HTTP). Default is HTTPS via Let's Encrypt. With an existing certificate, `--no-ssl` on a repair keeps the HTTPS vhost — it never tears down working TLS. |
| `--skip-admin` | Do not create the first admin account. |
| `--install-dir=DIR` | Where the code lives (default `/opt/autods`). |
| `--branch=NAME` | Git branch to install (default `main`). |
| `--help` / `-h` | Show help (prints the installer header + usage). |

Passwords are **never** accepted as flags: `--admin-password=`,
`--db-password=` and `--redis-password=` are rejected with an error,
because a password on the command line is visible in `ps` output and
shell history.

### Environment variables (`AUTODS_*`)

Same names with the `AUTODS_` prefix, as an alternative to flags:

| Variable | Meaning |
|---|---|
| `AUTODS_DOMAIN` | Same as `--domain` (required if the flag is absent). |
| `AUTODS_ADMIN_EMAIL` | Same as `--admin-email`. |
| `AUTODS_ADMIN_PASSWORD` | Admin password (8–72 chars). Hidden-input wizard asks if unset. |
| `AUTODS_DB_PASSWORD` | App database password. Generated (hex) if unset. |
| `AUTODS_REDIS_PASSWORD` | Redis password. Generated (hex) if unset. |
| `AUTODS_MYSQL_ROOT_PASSWORD` | MySQL root password. Generated (hex) if unset. |
| `AUTODS_INSTALL_DIR` | Same as `--install-dir` (default `/opt/autods`). |
| `AUTODS_BRANCH` | Same as `--branch` (default `main`). |
| `AUTODS_REPO_URL` | Git repo to clone (default `https://github.com/rzatkv/AutoDS.git`). |
| `AUTODS_NO_SSL` | `1` = same as `--no-ssl`. |
| `DRY_RUN` | `1` = same as `--dry-run`. |

On a re-run, **saved secrets in `/opt/autods/.env` win over environment
variables**: if an env var held a different database password, writing it
into `.env` would desync the app from the MySQL data volume, which still
holds the old one. The installer reuses the saved value instead.

## Prerequisites

- **A clean, dedicated AlmaLinux 9 server** (RHEL-family 9 only — AlmaLinux,
  Rocky, RHEL, CentOS, Fedora 9; `dnf` required). **Not** the LMP server:
  no host MySQL, no LMP on it. Ubuntu/Debian are refused by the OS gate —
  use the native installer there.
- **Root / sudo.** The installer writes to `/opt`, `/etc` and systemd.
- **A domain whose DNS points at this server** (A record to the server IP).
  `--domain` is required and the domain must resolve to the server, or
  certbot cannot issue a certificate.
- **Ports 80 and 443 free and reachable** from the internet (port 80 for
  the ACME challenge, 443 for the site). Nothing else may listen on them;
  on a re-run the installer's own `autods-nginx` container is exempted.
- Outbound access to GitHub, the Docker CE repo, EPEL, and Let's Encrypt.

## What the script does (steps 0–10)

1. **Step 0 — Pre-flight checks.** Root, AlmaLinux/RHEL 9 (`dnf`),
   `--domain` present and a valid hostname, ports 80/443 free, and the
   re-run guard (an existing install requires `--repair`). Then the setup
   wizard asks for the admin email/password (unless `--skip-admin`).
2. **Step 1 — Dependencies.** Checks each one and installs only what is
   missing: git, curl, Docker CE + Compose plugin (official Docker repo),
   certbot (via EPEL, skipped with `--no-ssl`), firewalld. Starts and
   enables the Docker daemon and proves it answers (`docker info`).
3. **Step 2 — Code.** Clones the repo (branch `main` by default) into
   `/opt/autods`, or refreshes an existing checkout to `origin/<branch>`
   (on `--repair`, or before the first install completes). Verifies
   `backend/manage.py`, `docker-compose.production.yml`, and the nginx
   template are present.
4. **Step 3 — Environment file.** Writes `/opt/autods/.env` (mode 600,
   root-owned) with generated secrets — `AUTODS_SECRET_KEY` (32 random
   bytes as hex), hex-only DB/Redis/root passwords, `AUTODS_ENCRYPTION_KEY`
   (base64 of 32 random bytes) — plus the non-secret settings
   (`AUTODS_DEBUG=0`, `AUTODS_ALLOWED_HOSTS=<domain>,localhost,127.0.0.1`,
   DB/Redis connection values, TLS flags, rate-limit settings). Two
   contract rules: `REDIS_PASSWORD` must be URL-safe (letters/digits/`-`/`_`
   only — it is embedded in `AUTODS_REDIS_URL`), and
   `AUTODS_ENCRYPTION_KEY` must be present in `.env` itself (base64 of 32
   bytes; the `_FILE` variant alone does not satisfy compose). The key is
   validated here — it must decode to exactly 32 bytes — so a bad key
   fails fast instead of breaking every encrypted read at runtime.
   On re-run, saved secrets are reused, never regenerated.
5. **Step 4 — Data plane.** Renders the nginx conf (full HTTPS vhost if a
   certificate already exists, otherwise an HTTP-only bootstrap conf that
   serves only the ACME challenge and answers 503 to everything else),
   builds the images, starts `db` + `redis`, and waits up to 120 s for
   each to become healthy.
6. **Step 5 — Django checks + migrations.** Runs `manage.py check`, then
   the one-shot `migrate` service (`docker compose --profile tools run
   --rm migrate`). Migrations never run on container start. **This is the
   fail-fast point for MySQL 9 compatibility** — see "MySQL 9" below.
7. **Step 6 — App.** Starts `api`, `worker`, `beat`, `nginx`; waits up to
   180 s for `autods-api` healthy; smoke-checks
   `http://127.0.0.1:8000/api/v1/health` from inside the api container
   (nginx still serves the bootstrap conf at this point, so a check
   through nginx would answer 503 by design).
8. **Step 7 — First admin account.** Creates the admin via
   `manage.py shell` (credentials passed via environment, never on the
   command line). Skipped with `--skip-admin`; on `--repair` the existing
   admin is kept as-is. Note: `createsuperuser` cannot be used — the Admin
   model needs an explicit UUID — so the script mirrors the API's create
   path.
9. **Step 8 — TLS (two-phase).** Host certbot with webroot
   (`/opt/autods/acme`): `certbot certonly --webroot -w /opt/autods/acme
   -d <domain>`. On success it renders the full HTTPS vhost from the
   template, flips `AUTODS_SECURE_SSL_REDIRECT=1` and
   `AUTODS_HSTS_SECONDS=31536000` in `.env`, recreates the api container
   (so the new flags take effect), reloads nginx, and installs a renewal
   deploy-hook (`/etc/letsencrypt/renewal-hooks/deploy/autods-nginx-reload.sh`)
   that reloads `autods-nginx` after renewals. On failure it does **not**
   fail the install: the app stays up over plain HTTP with a fallback
   vhost, and the summary prints the one-command certbot fix plus
   `./install.sh --repair` to switch to HTTPS once DNS is fixed.
10. **Step 9 — systemd + firewall + marker.** Writes
    `/etc/systemd/system/autods-docker.service` (oneshot,
    `RemainAfterExit=yes`; `ExecStart=docker compose -f
    /opt/autods/docker-compose.production.yml up -d`), enables and starts
    it, opens 80/tcp + 443/tcp in firewalld (permanent, only if firewalld
    is running), and writes the marker `/opt/autods/.installed`
    (version + date + branch + domain + `mode=docker`).
11. **Step 10 — Smoke checks + summary.** Verifies all 6 containers are
    running, `GET http://127.0.0.1/api/v1/health` answers through nginx,
    and the site root answers. Prints frontend URL, API URL, admin login
    email, and the status/logs/service commands. Passwords and the secret
    key are never printed.

## What gets built

- **Backend image** (`backend/Dockerfile`, base `python:3.12.16-slim-bookworm`):
  pip-installs `requirements.txt`, creates non-root user `autods`
  (UID 10001), runs as that user. Default command is Daphne
  (`daphne -b 0.0.0.0 -p 8000 autods_project.asgi:application`); compose
  overrides the command per service. Healthcheck hits
  `/api/v1/health` inside the container.
- **Frontend image** (`frontend/Dockerfile`, multi-stage): stage 1 builds
  the React/Vite SPA with base `node:20.20.2-alpine` — `npx tsc -b &&
  npx vite build` with `VITE_BASE=/` (production serves from the domain
  root; `/AutoDS/` is the GitHub Pages preview value only, and
  `VITE_CANNED_DATA` must be 'false'). It deliberately does **not** run
  `npm run build`: the build is invoked directly (the WHMCS module ZIP
  used to be rebuilt by a `postbuild` hook; the module now lives in its
  own repo https://github.com/rzatkv/AutoDS-WHMCS, so the frontend build
  has no postbuild step). Stage 2 (`nginx:1.27.5-alpine`)
  serves the built static files from `/usr/share/nginx/html`.
- **Services** (`docker-compose.production.yml`, project `autods`):
  `db` (MySQL 9, see below), `redis` (Redis 7 with password, append-only),
  `api` (Django + Daphne, ASGI + Channels websockets), `worker` (Celery),
  `beat` (Celery beat, DatabaseScheduler), `migrate` (one-shot, profile
  `tools`), `nginx` (frontend static + reverse proxy). **Only nginx
  publishes ports (80/443).** `db`/`redis`/`api`/`worker`/`beat` publish
  none; `db` and `redis` live on the internal-only `app` network.
  Data lives in named volumes `autods_db_data`, `autods_redis_data`,
  `autods_logs`. There is no `collectstatic` — Django settings have no
  `STATIC_ROOT`; the frontend is a separate static build served by nginx.
- **Nginx** (`installation/docker/nginx/autods.conf.template`, rendered to
  `/opt/autods/nginx/autods.conf` with `__DOMAIN__` replaced): serves the
  SPA from `/usr/share/nginx/html` with SPA fallback (`try_files $uri $uri/
  /index.html`), proxies `/api/` and `/ws/` (websocket upgrade, 3600 s
  read timeout) to the api container, serves ACME challenges from
  `/var/www/acme`, redirects HTTP to HTTPS, and sets TLS 1.2/1.3 with
  HSTS and security headers. No nginx-level rate limiting (a `limit_req_zone`
  must live in the http context and this file is mounted as a server conf);
  the app enforces its own limit (`AUTODS_API_RATE_LIMIT_PER_MIN`,
  default 60/min).

### MySQL 9

The database is **MySQL 9 in its own container** (`mysql:9.7.4` — verified
via the Docker Hub API 2026-12-07; newest 9.x patch, digest-shared with
9.7.4.1/9.7), internal network only, **no published host port**. Django 5.2
docs say MySQL "8.0.11 and higher". All RawField `sql_type` values used by
the app (ENUM, `bigint(20) unsigned`, `int(10) unsigned`, `BINARY(16)`,
`CURRENT_TIMESTAMP(6)`, etc.) are accepted on MySQL 9 — display widths are
deprecated only, not rejected — and migrations are pure ORM (zero RunSQL).

**One honest caveat:** PyMySQL states no explicit MySQL 9 support (its
README claims LTS versions only; MySQL 9.x are Innovation releases).
Protocol + `caching_sha2_password` support + the already-pinned
`cryptography` package make it expected to work, but the live migration
run against MySQL 9 is **unverified** pending the real AlmaLinux run. If
anything is incompatible, the installer fails fast at Step 5
(`manage.py migrate`) with a named error instead of silently deploying a
broken database.

## Re-run, repair, status, update

**Re-run / repair** (keeps the database, secrets, and admin):

```bash
cd /opt/autods
sudo ./installation/docker/install.sh --repair --domain=<your-domain> --admin-email=<admin-email>
```

`--repair` refreshes the checkout to the latest code on the branch,
rebuilds the images, reuses `/opt/autods/.env`, keeps the admin account,
and re-renders the nginx vhost (full HTTPS if a certificate exists).
A plain re-run without `--repair` on an existing install is refused.

**Status:**

```bash
cd /opt/autods
docker compose -f docker-compose.production.yml ps
docker compose -f docker-compose.production.yml logs -f api     # api logs
docker compose -f docker-compose.production.yml logs db redis   # data-plane logs
sudo systemctl status autods-docker
curl -fsS http://127.0.0.1/api/v1/health                        # health via nginx
curl -fsS https://<your-domain>/                                 # site root
```

**Update** to the latest code: re-run with `--repair` (same command as
above). It pulls the latest `main`, rebuilds, and restarts the stack;
the database and secrets are untouched. Migrations run as part of the
repair (`migrate` one-shot service).

## Uninstall

> **WARNING: `docker compose down -v` DESTROYS the database.** The `-v`
> flag deletes the named volumes, including `autods_db_data` — all
> application data is gone with no undo. Take a backup first if the data
> matters. `down` without `-v` stops the containers but keeps the volumes.

```bash
cd /opt/autods
docker compose -f docker-compose.production.yml down -v   # containers AND data volumes
sudo systemctl disable --now autods-docker
sudo rm /etc/systemd/system/autods-docker.service
sudo systemctl daemon-reload
sudo rm -rf /opt/autods
# Firewall (only if the installer opened the ports):
sudo firewall-cmd --permanent --remove-port=80/tcp --remove-port=443/tcp
sudo firewall-cmd --reload
# Certbot certificates are left in /etc/letsencrypt; remove with
# `sudo certbot delete --cert-name <your-domain>` if they are not wanted.
```

## Not yet verified live

No Docker exists on the build VM, so **no live build, compose run, or
certbot run has happened**. The real proof is the user's AlmaLinux run.
Do not claim this installer works live until that run succeeds.

**Statically verified (2026-12-07, build VM):**

- `bash -n installation/docker/install.sh` — clean (no syntax errors).
- `shellcheck` — not installed on the build VM; not run (not installed for
  this check).
- `python3 -c yaml.safe_load` — `docker-compose.production.yml` parses
  (services: api, beat, db, migrate, nginx, redis, worker) and the lab
  `docker-compose.yml` still parses (services: api, beat, db, nginx-lab,
  redis, worker) — the backend/Dockerfile edit did not break it.
- Dockerfile sanity — base images pinned to exact tags:
  `python:3.12.16-slim-bookworm`, `node:20.20.2-alpine`,
  `nginx:1.27.5-alpine`, `mysql:9.7.4`, `redis:7-alpine`; no secret /
  password / token literal in either Dockerfile; `frontend/Dockerfile`
  has no `npm run build` invocation (the only mention is the comment
  explaining why it must never run).
- Arg parsing — `--help` exits 0; `--bogus` exits 2 with
  `Unknown option: --bogus (see --help)`; `--dry-run` on this Ubuntu VM
  is refused by the OS gate with `ERROR: Unsupported OS: this installer
  supports AlmaLinux 9 / RHEL-family 9 only (dnf). Detected: 'ubuntu 24.04'.
  Use the native installer (installation/install.sh) on other systems.`
  (exit 1) — that refusal is the correct behavior.
- Secret grep — no hardcoded password/token/secret value in
  `installation/docker/`, `docker-compose.production.yml`,
  `frontend/Dockerfile`, `frontend/.dockerignore`, `backend/Dockerfile`;
  only `${VAR:?}` references and placeholders.
- `.gitignore` — the repo `.env` pattern ignores a filled `.env` but does
  NOT ignore `installation/docker/.env.example` (verified with
  `git check-ignore` against a copy of the repo `.gitignore`).

**Still pending (needs the real AlmaLinux 9 server):**

- Docker CE install, image builds, `docker compose up`, db/redis/api
  healthchecks.
- Live `manage.py migrate` against MySQL 9 (the PyMySQL/MySQL 9 caveat
  above) and the admin-creation step.
- certbot webroot issuance, HTTPS vhost render, renewal hook.
- systemd unit start on boot, firewalld rules, smoke checks.
- The frontend build inside Docker (`npx tsc -b && npx vite build`).

## Troubleshooting

- **`--domain` missing:** the installer dies in Step 0:
  `--domain is required. Re-run with --domain=HOST (or set AUTODS_DOMAIN),
  e.g. --domain=autods.example.com.` There is no default domain.
- **Unsupported OS:** `ERROR: Unsupported OS: this installer supports
  AlmaLinux 9 / RHEL-family 9 only (dnf). Detected: '...'`. Run it on
  AlmaLinux 9, or use the native installer (`installation/install.sh`)
  on other systems.
- **Certbot failure:** the install does NOT fail — the app stays up over
  HTTP and the summary prints the fix. Usual cause is DNS or port 80:
  the domain must resolve to this server (`dig +short <domain>` should
  return the server IP) and port 80 must reach it from the internet.
  Check `/tmp/autods-certbot.log`, fix DNS/firewall, then run the printed
  command:
  `sudo certbot certonly --webroot -w /opt/autods/acme -d <domain>
  --non-interactive --agree-tos -m <admin-email>`
  followed by `./install.sh --repair` to switch the vhost to HTTPS.
- **Port 80/443 already in use:** Step 0 dies with `Port 80 is already in
  use (something else is listening). Stop that service first, then
  re-run.` (The installer's own `autods-nginx` container is exempted on
  re-runs.)
- **An install already exists:** a plain re-run dies with `An install
  already exists at /opt/autods (marker .installed found).` Re-run with
  `--repair`.
- **Unhealthy `db` / `api`:** the installer names the container and the
  step, e.g. `Step 4 (db) failed: container autods-db never became
  healthy within 120s`. Read that container's logs:
  `docker compose -f docker-compose.production.yml logs db` (or `api`,
  `redis`, `worker`, `beat`, `nginx`). For the database, also check
  `docker compose -f docker-compose.production.yml logs db` for MySQL
  startup errors and confirm `/opt/autods/.env` has all five required
  secrets (`AUTODS_DB_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `REDIS_PASSWORD`,
  `AUTODS_SECRET_KEY`, `AUTODS_ENCRYPTION_KEY`) — compose fails visibly
  at parse time if one is unset.
- **Migrations fail (Step 5):** `Step 5 failed: 'migrate' did not
  succeed.` Read the error above it — this is also the fail-fast point
  for any MySQL 9 / PyMySQL incompatibility. Fix the reported problem
  and re-run with `--repair`.
- **Site root does not answer:** the installer warns but does not fail
  (`The site root ... did not answer 200 (backend is up; check
  Nginx/DNS)`). Check `docker compose logs nginx api` and DNS.
- **Admin password rejected:** 8–72 chars (backend limit); the wizard
  asks twice and both entries must match.
