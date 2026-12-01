#!/usr/bin/env bash
# AutoDS - one-command native installer.
#
# Installs AutoDS on a server with a single command (no Docker):
#   - MariaDB 10.11, installed SEPARATELY alongside any existing MySQL
#     (binary tarball in /opt/autods-mariadb, own data dir
#     /var/lib/autods-mariadb, port 3307, bound to 127.0.0.1 only).
#     The existing MySQL (e.g. MySQL 9 on 3306 for LicenseManagerPro)
#     is NEVER touched.
#   - Django backend (Daphne ASGI + Celery worker + Celery beat) as
#     systemd units autods-api / autods-worker / autods-beat,
#     listening on 127.0.0.1:8000 only - never exposed directly.
#   - Redis (host package) on 127.0.0.1:6379 with a password, used as
#     the Celery broker and the Channels layer.
#   - React frontend, built (VITE_BASE=/, VITE_USE_MOCK=false) and
#     served by host Nginx with SPA fallback.
#   - One domain on port 443 with a Let's Encrypt certificate
#     (Nginx reverse-proxies /api/ and /ws/ to the backend).
#   - First admin account created automatically (skipped on --repair
#     and with --skip-admin).
#   - The script fetches the code itself (git clone of the GitHub repo)
#     when the project files are not already on this machine, so the
#     quick-install command works from ANY directory:
#         sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/rzatkv/AutoDS/main/installation/install.sh)"
#
# Supported OS: Ubuntu/Debian (apt) and RHEL/Rocky/Alma/CentOS/Fedora (dnf).
# Run as root (sudo). Every dependency is CHECKED first and installed
# only when missing. Re-runs are safe: each step is idempotent and
# --repair re-runs safe steps while keeping the database, .env and admin.
#
# Live integrations (real WHMCS, NfSen, router SSH) are NOT configured
# by this installer: there are no live credentials yet. The app runs in
# mock mode (nothing configured = nothing collected) until those are
# set up in the admin panel after install (WHMCS module settings,
# NfSen sources and router/device records are stored in the database,
# not in environment variables).
set -euo pipefail

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
    sed -n '2,40p' "$0"
    printf '\nUsage: sudo ./install.sh [options]\n'
    printf '       sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/rzatkv/AutoDS/main/installation/install.sh)"\n'
    printf '\nOptions:\n'
    printf '  --help             Show this help.\n'
    printf '  --dry-run          Print what would happen; change nothing (needs no root).\n'
    printf '  --repair           Re-run safe steps on an existing install; keeps the\n'
    printf '                     database, backend/.env and the admin account.\n'
    printf '  --no-ssl           Skip certbot (plain HTTP). Default is HTTPS when a\n'
    printf '                     domain is given.\n'
    printf '  --skip-admin       Do not create the first admin account.\n'
    printf '  --domain=HOST      Domain to serve the app on, e.g. autods.example.com.\n'
    printf '  --admin-email=ADR  Admin login email.\n'
    printf '  --install-dir=DIR  Where the code lives (default /opt/autods).\n'
    printf '  --branch=NAME      Git branch to install (default main).\n'
    printf '\nEnvironment (same names with the AUTODS_ prefix): AUTODS_DOMAIN,\n'
    printf 'AUTODS_ADMIN_EMAIL, AUTODS_ADMIN_PASSWORD, AUTODS_DB_PASSWORD,\n'
    printf 'AUTODS_REDIS_PASSWORD, AUTODS_INSTALL_DIR, AUTODS_BRANCH,\n'
    printf 'AUTODS_REPO_URL, AUTODS_NO_SSL, DRY_RUN.\n'
    printf 'Passwords must NOT be passed as flags (visible in ps/history).\n'
    printf 'Set them in the environment or let the wizard ask (hidden input).\n'
    exit 0
fi

# ---------------------------------------------------------------------------
# Defaults (overridable by flags / environment)
# ---------------------------------------------------------------------------
REPO_URL="${AUTODS_REPO_URL:-https://github.com/rzatkv/AutoDS.git}"
BRANCH="${AUTODS_BRANCH:-main}"
INSTALL_DIR="${AUTODS_INSTALL_DIR:-/opt/autods}"
SERVICE_USER="autods"
APP_VERSION="1.1.0"

# MariaDB (separate instance, alongside any existing MySQL on 3306).
MARIADB_VERSION="10.11.14"
MARIADB_URL="https://archive.mariadb.org/mariadb-${MARIADB_VERSION}/bintar-linux-systemd-x86_64/mariadb-${MARIADB_VERSION}-linux-systemd-x86_64.tar.gz"
MARIADB_PREFIX="/opt/autods-mariadb"
MARIADB_DATADIR="/var/lib/autods-mariadb"
MARIADB_CNF="/etc/autods/mariadb.cnf"
MARIADB_SOCKET="${MARIADB_DATADIR}/mysql.sock"
MARIADB_PORT="3307"

DB_NAME="autods"
DB_USER="autods_app"
DB_HOST="127.0.0.1"
DB_PORT="${MARIADB_PORT}"
REDIS_PORT="6379"
BACKEND_PORT="8000"
WEB_ROOT="/var/www/autods"

DRY_RUN="${DRY_RUN:-0}"
REPAIR=0
NO_SSL="${AUTODS_NO_SSL:-0}"
SKIP_ADMIN=0

# Wizard answers (empty = ask interactively, unless --dry-run).
DOMAIN="${AUTODS_DOMAIN:-}"
ADMIN_EMAIL="${AUTODS_ADMIN_EMAIL:-}"
ADMIN_PASSWORD="${AUTODS_ADMIN_PASSWORD:-}"
DB_PASSWORD="${AUTODS_DB_PASSWORD:-}"
REDIS_PASSWORD="${AUTODS_REDIS_PASSWORD:-}"

# ---------------------------------------------------------------------------
# Argument parsing
# ---------------------------------------------------------------------------
for arg in "$@"; do
    case "$arg" in
        --dry-run) DRY_RUN=1 ;;
        --repair) REPAIR=1 ;;
        --no-ssl) NO_SSL=1 ;;
        --skip-admin) SKIP_ADMIN=1 ;;
        --domain=*) DOMAIN="${arg#--domain=}" ;;
        --admin-email=*) ADMIN_EMAIL="${arg#--admin-email=}" ;;
        --install-dir=*) INSTALL_DIR="${arg#--install-dir=}" ;;
        --branch=*) BRANCH="${arg#--branch=}" ;;
        --help|-h) ;; # handled above
        *) printf 'Unknown option: %s (see --help)\n' "$arg" >&2; exit 2 ;;
    esac
done

# ---------------------------------------------------------------------------
# Logging helpers
# ---------------------------------------------------------------------------
info()  { printf '[autods-install] %s\n' "$*"; }
warn()  { printf '[autods-install] WARNING: %s\n' "$*" >&2; }
die()   { printf '[autods-install] ERROR: %s\n' "$*" >&2; exit 1; }

# run: execute a command, or only print it in dry-run mode.
run() {
    if [ "$DRY_RUN" = "1" ]; then
        printf '[dry-run] %s\n' "$*"
    else
        "$@"
    fi
}

# run_quiet: like run, but suppresses stdout (keeps stderr) when executing.
run_quiet() {
    if [ "$DRY_RUN" = "1" ]; then
        printf '[dry-run] %s\n' "$*"
    else
        "$@" >/dev/null
    fi
}

# gen_password: alphanumeric-only password (safe in every config file:
# no comment markers, no quotes, no shell metacharacters).
gen_password() {
    local len="${1:-32}"
    openssl rand -base64 48 | tr -d '/+=\n' | head -c "$len"
    printf '\n'
}

# need_cmd: true when a command is NOT available.
need_cmd() { ! command -v "$1" >/dev/null 2>&1; }

# svc_active: true when a systemd service is active.
svc_active() { systemctl is-active --quiet "$1" 2>/dev/null; }

# ---------------------------------------------------------------------------
# Step 0 - Preflight: root, OS detection, wizard, port checks
# ---------------------------------------------------------------------------
if [ "$DRY_RUN" != "1" ] && [ "$(id -u)" -ne 0 ]; then
    die "Run as root (sudo). Try: sudo $0 $*"
fi

# OS detection: apt (Debian/Ubuntu) or dnf (RHEL family).
OS_FAMILY=""
PKG_INSTALL=""
if [ -f /etc/os-release ]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    case "${ID:-} ${ID_LIKE:-}" in
        *debian*|*ubuntu*) OS_FAMILY="debian" ;;
        *rhel*|*fedora*|*centos*|*rocky*|*alma*) OS_FAMILY="rhel" ;;
    esac
fi
if [ -z "$OS_FAMILY" ]; then
    if command -v apt-get >/dev/null 2>&1; then OS_FAMILY="debian";
    elif command -v dnf >/dev/null 2>&1; then OS_FAMILY="rhel";
    else die "Unsupported OS: need apt (Debian/Ubuntu) or dnf (RHEL family)."; fi
fi
info "OS family: $OS_FAMILY"

# Wizard: domain and admin email (interactive unless given or --dry-run).
if [ -z "$DOMAIN" ]; then
    if [ "$DRY_RUN" = "1" ]; then
        DOMAIN="autods.example.com"
        info "Dry-run: using placeholder domain $DOMAIN"
    elif [ -t 0 ]; then
        printf 'Domain for AutoDS (e.g. autods.example.com): '
        read -r DOMAIN
    else
        die "No domain given. Pass --domain=HOST (or AUTODS_DOMAIN) so Nginx and certbot know what to serve."
    fi
fi
if [ -z "$ADMIN_EMAIL" ] && [ "$SKIP_ADMIN" -eq 0 ]; then
    if [ "$DRY_RUN" = "1" ]; then
        ADMIN_EMAIL="admin@example.com"
        info "Dry-run: using placeholder admin $ADMIN_EMAIL"
    elif [ -t 0 ]; then
        printf 'Admin email: '
        read -r ADMIN_EMAIL
    else
        die "No admin email given. Pass --admin-email=ADR (or AUTODS_ADMIN_EMAIL), or --skip-admin."
    fi
fi
if [ -z "$ADMIN_PASSWORD" ] && [ "$SKIP_ADMIN" -eq 0 ] && [ "$DRY_RUN" != "1" ] && [ -t 0 ]; then
    printf 'Admin password (hidden input): '
    stty -echo 2>/dev/null || true
    read -r ADMIN_PASSWORD
    stty echo 2>/dev/null || true
    printf '\n'
    [ "${#ADMIN_PASSWORD}" -ge 8 ] || die "Admin password must be at least 8 characters."
fi

SITE_URL="https://$DOMAIN"
[ "$NO_SSL" = "1" ] && SITE_URL="http://$DOMAIN"
API_URL="$SITE_URL/api/v1"

# Port checks (fail fast). Our own services are exempt on re-run:
# if autods-mariadb already listens on 3307, or autods-api on 8000, that
# is our own earlier run, not a conflict.
port_in_use() { # $1 = port
    if command -v ss >/dev/null 2>&1; then ss -ltn 2>/dev/null | grep -q ":$1 ";
    elif command -v netstat >/dev/null 2>&1; then netstat -ltn 2>/dev/null | grep -q ":$1 ";
    else return 1; fi
}
if [ "$DRY_RUN" != "1" ]; then
    if port_in_use "$MARIADB_PORT" && ! svc_active autods-mariadb; then
        die "Port $MARIADB_PORT is already in use by something other than autods-mariadb. Free it or pick another port."
    fi
    if port_in_use "$BACKEND_PORT" && ! svc_active autods-api; then
        die "Port $BACKEND_PORT is already in use by something other than autods-api. Free it or stop the conflicting service."
    fi
    # MySQL on 3306 (e.g. LicenseManagerPro) must exist and be left alone.
    if port_in_use 3306; then
        info "Port 3306 is in use (existing MySQL, e.g. LicenseManagerPro) - leaving it untouched; AutoDS MariaDB uses $MARIADB_PORT."
    else
        info "No service on port 3306 (no existing MySQL found) - fine, AutoDS MariaDB still uses $MARIADB_PORT."
    fi
fi

# Re-run guard: refuse a fresh install over an existing one without --repair.
if [ -f "$INSTALL_DIR/.installed" ] && [ "$REPAIR" -eq 0 ] && [ "$DRY_RUN" != "1" ]; then
    die "An AutoDS install already exists at $INSTALL_DIR. Re-run with --repair to update it (keeps database/.env/admin)."
fi

# ---------------------------------------------------------------------------
# Step 1 - OS packages: CHECK each one, install only when missing
# ---------------------------------------------------------------------------
info "Step 1: checking OS packages (installing only what is missing)"

# RHEL: EPEL is required for redis and certbot. Install it only if missing.
if [ "$OS_FAMILY" = "rhel" ]; then
    if ! rpm -q epel-release >/dev/null 2>&1; then
        info "EPEL not present - installing epel-release (needed for redis + certbot)"
        run dnf install -y epel-release
    else
        info "EPEL already present - skipping"
    fi
fi

# Package sets per OS family. Each package is checked individually so a
# re-run installs nothing that is already there.
if [ "$OS_FAMILY" = "debian" ]; then
    DEB_PKGS="sudo git curl ca-certificates tar gzip openssl iproute2 python3.11 python3.11-venv nginx redis-server certbot python3-certbot-nginx firewalld"
    # python3.11 may be named python3 on newer releases; fall back gracefully.
    if ! apt-cache show python3.11 >/dev/null 2>&1; then DEB_PKGS="${DEB_PKGS/python3.11 /python3 }"; DEB_PKGS="${DEB_PKGS/python3.11-venv/python3-venv}"; fi
    run apt-get update -qq
    for pkg in $DEB_PKGS; do
        if dpkg -s "$pkg" >/dev/null 2>&1; then info "  $pkg already installed - skipping";
        else info "  installing $pkg"; run apt-get install -y "$pkg"; fi
    done
    PYTHON_BIN="python3.11"
    command -v python3.11 >/dev/null 2>&1 || PYTHON_BIN="python3"
    NGINX_USER="www-data"
else
    RHEL_PKGS="sudo git curl ca-certificates tar gzip openssl iproute python3.11 python3.11-devel nginx redis certbot python3-certbot-nginx firewalld policycoreutils-python-utils"
    for pkg in $RHEL_PKGS; do
        if rpm -q "$pkg" >/dev/null 2>&1; then info "  $pkg already installed - skipping";
        else info "  installing $pkg"; run dnf install -y "$pkg"; fi
    done
    PYTHON_BIN="python3.11"
    NGINX_USER="nginx"
fi

# Node.js >= 18 (needed to build the React frontend). Check first; only
# install when missing or too old.
NODE_OK=0
if command -v node >/dev/null 2>&1; then
    NODE_MAJOR="$(node --version | sed 's/^v//; s/\..*//')"
    if [ "${NODE_MAJOR:-0}" -ge 18 ] 2>/dev/null; then NODE_OK=1; info "Node.js $(node --version) already present - skipping"; fi
fi
if [ "$NODE_OK" -eq 0 ]; then
    info "Installing Node.js 20 (missing or older than 18)"
    if [ "$OS_FAMILY" = "debian" ]; then
        run bash -c "curl -fsSL https://deb.nodesource.com/setup_20.x | bash -"
        run apt-get install -y nodejs
    else
        run bash -c "curl -fsSL https://rpm.nodesource.com/setup_20.x | bash -"
        run dnf install -y nodejs
    fi
    command -v node >/dev/null 2>&1 || die "Node.js install failed (node not found after install)."
    info "Node.js now: $(node --version)"
fi

# Fail fast: every tool the later steps need must exist now.
# (Skipped in dry-run: nothing was actually installed, so the check
# would always fail there.)
if [ "$DRY_RUN" != "1" ]; then
    for cmd in git curl "$PYTHON_BIN" nginx redis-server certbot node npm openssl tar; do
        need_cmd "$cmd" && die "Required command '$cmd' is still missing after Step 1. Install it manually and re-run with --repair."
    done
fi
info "Step 1 done: all required commands present."

# ---------------------------------------------------------------------------
# Step 2 - Code: clone once, refresh on re-run (never clone over existing)
# ---------------------------------------------------------------------------
info "Step 2: getting the AutoDS code"

if [ "$DRY_RUN" = "1" ]; then
    info "Dry-run: would clone $REPO_URL (branch $BRANCH) into $INSTALL_DIR, or refresh it if present."
else
    if [ -d "$INSTALL_DIR/.git" ]; then
        info "Existing checkout at $INSTALL_DIR - refreshing to origin/$BRANCH"
        git -C "$INSTALL_DIR" fetch --quiet origin "$BRANCH"
        git -C "$INSTALL_DIR" checkout --quiet "$BRANCH"
        git -C "$INSTALL_DIR" reset --quiet --hard "origin/$BRANCH"
    elif [ -d "$INSTALL_DIR" ] && [ -n "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]; then
        die "$INSTALL_DIR exists and is not a git checkout. Move it aside or pass --install-dir=DIR."
    else
        info "Cloning $REPO_URL (branch $BRANCH) into $INSTALL_DIR"
        mkdir -p "$(dirname "$INSTALL_DIR")"
        git clone --quiet --branch "$BRANCH" --depth 1 "$REPO_URL" "$INSTALL_DIR"
    fi
    [ -f "$INSTALL_DIR/backend/manage.py" ] || die "Clone looks wrong: $INSTALL_DIR/backend/manage.py not found."
fi

# Service user (created once, reused on re-run).
if ! id "$SERVICE_USER" >/dev/null 2>&1; then
    info "Creating service user $SERVICE_USER"
    run useradd --system --home-dir "$INSTALL_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
else
    info "Service user $SERVICE_USER already exists - skipping"
fi
run chown -R "$SERVICE_USER:$SERVICE_USER" "$INSTALL_DIR" 2>/dev/null || true

# ---------------------------------------------------------------------------
# Step 3 - MariaDB (separate instance): tarball, own data dir, port 3307
#   The MariaDB server package CONFLICTS with the MySQL server package,
#   so a second server cannot be installed via dnf/apt alongside MySQL 9.
#   Instead we use the official generic binary tarball, which lives in
#   its own prefix and never touches the MySQL 9 installation.
# ---------------------------------------------------------------------------
info "Step 3: MariaDB ${MARIADB_VERSION} on port ${MARIADB_PORT} (separate from MySQL 9 on 3306)"

MARIADB_TARBALL="/tmp/mariadb-${MARIADB_VERSION}-linux-systemd-x86_64.tar.gz"
if [ -x "${MARIADB_PREFIX}/bin/mariadbd" ]; then
    INSTALLED_VER="$("${MARIADB_PREFIX}/bin/mariadbd" --version 2>/dev/null | grep -o '[0-9]\+\.[0-9]\+\.[0-9]\+' | head -1 || true)"
    if [ "$INSTALLED_VER" = "$MARIADB_VERSION" ]; then
        info "MariaDB $MARIADB_VERSION already installed at $MARIADB_PREFIX - skipping download"
    else
        info "MariaDB at $MARIADB_PREFIX is version ${INSTALLED_VER:-unknown}, wanted $MARIADB_VERSION - re-downloading"
        run rm -rf "$MARIADB_PREFIX"
    fi
fi
if [ ! -x "${MARIADB_PREFIX}/bin/mariadbd" ]; then
    if [ -f "$MARIADB_TARBALL" ] && tar -tzf "$MARIADB_TARBALL" >/dev/null 2>&1; then
        info "Reusing already-downloaded tarball $MARIADB_TARBALL"
    else
        info "Downloading MariaDB $MARIADB_VERSION tarball (~357 MB) from archive.mariadb.org"
        run curl -fsSL -o "$MARIADB_TARBALL" "$MARIADB_URL"
        # Validate the download (skipped in dry-run: nothing was downloaded).
        if [ "$DRY_RUN" != "1" ]; then
            tar -tzf "$MARIADB_TARBALL" >/dev/null 2>&1 || die "Downloaded MariaDB tarball is not a valid gzip tar. Delete $MARIADB_TARBALL and re-run."
        fi
    fi
    info "Extracting to $MARIADB_PREFIX"
    run mkdir -p "$(dirname "$MARIADB_PREFIX")"
    run tar -xzf "$MARIADB_TARBALL" -C "$(dirname "$MARIADB_PREFIX")"
    run mv "$(dirname "$MARIADB_PREFIX")/mariadb-${MARIADB_VERSION}-linux-systemd-x86_64" "$MARIADB_PREFIX"
    run chown -R mysql:mysql "$MARIADB_PREFIX" 2>/dev/null || run chown -R root:root "$MARIADB_PREFIX"
fi

# The MariaDB instance runs as the `mysql` OS user (the standard user
# for MySQL-family servers; MySQL 9 already creates it, but a fresh
# server may not have it). Create it if missing, before anything
# references it.
if ! id mysql >/dev/null 2>&1; then
    info "Creating system user mysql (for the AutoDS MariaDB instance)"
    run useradd --system --home-dir "$MARIADB_DATADIR" --shell /usr/sbin/nologin mysql
else
    info "System user mysql already exists - skipping"
fi

# Data directory: initialise once, never re-initialise on re-run.
if [ ! -d "$MARIADB_DATADIR/mysql" ]; then
    info "Initialising MariaDB data directory $MARIADB_DATADIR"
    run mkdir -p "$MARIADB_DATADIR"
    run chown mysql:mysql "$MARIADB_DATADIR"
    run chmod 750 "$MARIADB_DATADIR"
    # Root authenticates via the unix socket (no root password to store);
    # the installer (running as root) administers the DB through it.
    run "${MARIADB_PREFIX}/bin/mariadb-install-db" --datadir="$MARIADB_DATADIR" --user=mysql --auth-root-authentication-method=socket --skip-test-db --quiet
else
    info "MariaDB data directory already initialised - skipping"
fi

# Config file (only this file is read: --defaults-file isolates this
# instance from the MySQL 9 config completely).
run mkdir -p "$(dirname "$MARIADB_CNF")"
if [ "$DRY_RUN" = "1" ]; then
    info "Dry-run: would write $MARIADB_CNF (port $MARIADB_PORT, bind 127.0.0.1, socket $MARIADB_SOCKET)"
else
    cat > "$MARIADB_CNF" <<EOF
# AutoDS MariaDB - separate instance, alongside MySQL 9 (port 3306).
# Managed by the AutoDS installer. Do not edit by hand.
[mysqld]
user = mysql
datadir = $MARIADB_DATADIR
socket = $MARIADB_SOCKET
pid-file = $MARIADB_DATADIR/mariadb.pid
port = $MARIADB_PORT
bind-address = 127.0.0.1
log-error = $MARIADB_DATADIR/mariadb.err
character-set-server = utf8mb4
collation-server = utf8mb4_unicode_ci
innodb_buffer_pool_size = 256M
skip-name-resolve
[client]
socket = $MARIADB_SOCKET
port = $MARIADB_PORT
EOF
    chmod 644 "$MARIADB_CNF"
fi

# SELinux: label the data dir for mysqld (only when enforcing).
if command -v getenforce >/dev/null 2>&1 && [ "$(getenforce 2>/dev/null)" = "Enforcing" ]; then
    if [ "$DRY_RUN" = "1" ]; then
        info "Dry-run: would set SELinux context mysqld_db_t on $MARIADB_DATADIR"
    else
        if command -v semanage >/dev/null 2>&1; then
            semanage fcontext -a -t mysqld_db_t "$MARIADB_DATADIR(/.*)?" 2>/dev/null || true
            restorecon -R "$MARIADB_DATADIR" 2>/dev/null || true
            info "SELinux context set on $MARIADB_DATADIR"
        else
            warn "SELinux is enforcing but semanage is missing - MariaDB may fail to start. Install policycoreutils-python-utils and re-run with --repair."
        fi
    fi
fi

# systemd unit for this MariaDB instance (never touches mysql/mariadb units).
if [ "$DRY_RUN" = "1" ]; then
    info "Dry-run: would write /etc/systemd/system/autods-mariadb.service"
else
    cat > /etc/systemd/system/autods-mariadb.service <<EOF
[Unit]
Description=AutoDS MariaDB (separate instance, port $MARIADB_PORT)
After=network.target
Before=autods-api.service

[Service]
Type=notify
User=mysql
Group=mysql
ExecStart=${MARIADB_PREFIX}/bin/mariadbd --defaults-file=${MARIADB_CNF}
ExecReload=/bin/kill -HUP \$MAINPID
Restart=always
RestartSec=5
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF
    run systemctl daemon-reload
fi
run systemctl enable --quiet autods-mariadb 2>/dev/null || true
run systemctl restart autods-mariadb 2>/dev/null || run systemctl start autods-mariadb

# Fail fast: the socket must answer before we go on.
if [ "$DRY_RUN" != "1" ]; then
    for _ in $(seq 1 30); do
        if [ -S "$MARIADB_SOCKET" ] && "${MARIADB_PREFIX}/bin/mysql" --socket="$MARIADB_SOCKET" -u root -e "SELECT 1" >/dev/null 2>&1; then
            break
        fi
        sleep 1
    done
    "${MARIADB_PREFIX}/bin/mysql" --socket="$MARIADB_SOCKET" -u root -e "SELECT 1" >/dev/null 2>&1 \
        || die "MariaDB on port $MARIADB_PORT did not come up. Check: sudo journalctl -u autods-mariadb -n 100"
    info "MariaDB is up on 127.0.0.1:$MARIADB_PORT (socket $MARIADB_SOCKET)"
fi

# ---------------------------------------------------------------------------
# Step 4 - Database + user: create once, reuse the saved password on re-run
# ---------------------------------------------------------------------------
info "Step 4: AutoDS database and user on MariaDB :$MARIADB_PORT"

# The DB password lives in the backend .env (created in Step 7). If the
# .env already has one, reuse it; otherwise generate (or use the env var).
ENV_FILE="$INSTALL_DIR/backend/.env"
if [ -f "$ENV_FILE" ]; then
    SAVED_DB_PASSWORD="$(grep -E '^AUTODS_DB_PASSWORD=' "$ENV_FILE" 2>/dev/null | cut -d= -f2- | tr -d '"' || true)"
    [ -n "${SAVED_DB_PASSWORD:-}" ] && DB_PASSWORD="$SAVED_DB_PASSWORD"
fi
if [ -z "$DB_PASSWORD" ]; then
    if [ "$DRY_RUN" = "1" ]; then DB_PASSWORD="<generated-on-install>";
    else DB_PASSWORD="$(gen_password 32)"; fi
fi

MDB="${MARIADB_PREFIX}/bin/mysql --socket=$MARIADB_SOCKET -u root"
if [ "$DRY_RUN" = "1" ]; then
    info "Dry-run: would create database $DB_NAME and user $DB_USER (if missing) and grant it full rights on $DB_NAME."
else
    # CREATE ... IF NOT EXISTS keeps the existing DB; ALTER always sets the
    # current password so a re-run syncs the stored password with the DB.
    $MDB -e "CREATE DATABASE IF NOT EXISTS \`$DB_NAME\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" \
        || die "Could not create database $DB_NAME on MariaDB :$MARIADB_PORT."
    $MDB -e "CREATE USER IF NOT EXISTS '$DB_USER'@'127.0.0.1' IDENTIFIED BY '$DB_PASSWORD';" \
        || die "Could not create user $DB_USER on MariaDB :$MARIADB_PORT."
    $MDB -e "ALTER USER '$DB_USER'@'127.0.0.1' IDENTIFIED BY '$DB_PASSWORD'; GRANT ALL PRIVILEGES ON \`$DB_NAME\`.* TO '$DB_USER'@'127.0.0.1'; FLUSH PRIVILEGES;" \
        || die "Could not grant $DB_USER rights on $DB_NAME."
    # Fail fast: log in as the app user over TCP, exactly like the app will.
    MYSQL_PWD="$DB_PASSWORD" "${MARIADB_PREFIX}/bin/mysql" -h 127.0.0.1 -P "$MARIADB_PORT" -u "$DB_USER" -e "SELECT 1" "$DB_NAME" >/dev/null 2>&1 \
        || die "Login check failed for $DB_USER on 127.0.0.1:$MARIADB_PORT. The app would fail the same way."
    info "Database $DB_NAME and user $DB_USER ready (login check passed)."
fi

# ---------------------------------------------------------------------------
# Step 5 - Redis (host package): bind localhost, password, fail-fast ping
# ---------------------------------------------------------------------------
info "Step 5: Redis on 127.0.0.1:$REDIS_PORT"

# Reuse the saved Redis password from the .env when present.
if [ -f "$ENV_FILE" ]; then
    SAVED_REDIS_URL="$(grep -E '^AUTODS_REDIS_URL=' "$ENV_FILE" 2>/dev/null | cut -d= -f2- | tr -d '"' || true)"
    SAVED_REDIS_PASSWORD="$(printf '%s' "${SAVED_REDIS_URL:-}" | sed -n 's|.*://[^:]*:\([^@]*\)@.*|\1|p' || true)"
    [ -n "${SAVED_REDIS_PASSWORD:-}" ] && REDIS_PASSWORD="$SAVED_REDIS_PASSWORD"
fi
if [ -z "$REDIS_PASSWORD" ]; then
    if [ "$DRY_RUN" = "1" ]; then REDIS_PASSWORD="<generated-on-install>";
    else REDIS_PASSWORD="$(gen_password 32)"; fi
fi

if [ "$OS_FAMILY" = "debian" ]; then REDIS_CONF="/etc/redis/redis.conf"; else REDIS_CONF="/etc/redis.conf"; fi
if [ "$DRY_RUN" != "1" ] && [ -f "$REDIS_CONF" ]; then
    # Idempotent config: set (or add) the three lines we need, in place.
    for kv in "bind 127.0.0.1" "port $REDIS_PORT" "requirepass $REDIS_PASSWORD" "protected-mode yes"; do
        key="$(printf '%s' "$kv" | cut -d' ' -f1)"
        if grep -qE "^[# ]*$key[[:space:]]" "$REDIS_CONF"; then
            sed -i "s|^[# ]*$key[[:space:]].*|$kv|" "$REDIS_CONF"
        else
            printf '%s\n' "$kv" >> "$REDIS_CONF"
        fi
    done
    info "Redis configured (bind 127.0.0.1, port $REDIS_PORT, password set)"
fi
run systemctl enable --quiet redis-server 2>/dev/null || run systemctl enable --quiet redis 2>/dev/null || true
run systemctl restart redis-server 2>/dev/null || run systemctl restart redis 2>/dev/null || run systemctl start redis-server 2>/dev/null || run systemctl start redis 2>/dev/null || true
if [ "$DRY_RUN" != "1" ]; then
    redis-cli -h 127.0.0.1 -p "$REDIS_PORT" -a "$REDIS_PASSWORD" ping 2>/dev/null | grep -q PONG \
        || die "Redis did not answer PING with the configured password. Check: sudo systemctl status redis"
    info "Redis is up and answering (authenticated ping OK)."
fi

# ---------------------------------------------------------------------------
# Step 6 - Python virtualenv + backend dependencies
# ---------------------------------------------------------------------------
info "Step 6: Python virtualenv and backend dependencies"

VENV="$INSTALL_DIR/backend/.venv"
if [ ! -x "$VENV/bin/python" ]; then
    info "Creating virtualenv at $VENV ($PYTHON_BIN)"
    run "$PYTHON_BIN" -m venv "$VENV"
else
    info "Virtualenv already exists - reusing"
fi
run "$VENV/bin/python" -m pip install --quiet --upgrade pip
# pip install is idempotent: already-satisfied requirements are skipped.
run "$VENV/bin/pip" install --quiet -r "$INSTALL_DIR/backend/requirements.txt"
if [ "$DRY_RUN" != "1" ]; then
    "$VENV/bin/python" -c "import django, daphne, celery, pymysql" >/dev/null 2>&1 \
        || die "Backend imports failed after pip install (django/daphne/celery/pymysql). Check pip output above."
    info "Backend imports OK."
fi

# ---------------------------------------------------------------------------
# Step 7 - Environment file + encryption key (generated once, reused after)
# ---------------------------------------------------------------------------
info "Step 7: backend .env and encryption key"

if [ -f "$ENV_FILE" ]; then
    info "Existing .env found - reusing saved secrets (repair-safe)"
    # shellcheck disable=SC1090
    set -a; . "$ENV_FILE" 2>/dev/null || true; set +a
    SECRET_KEY="${AUTODS_SECRET_KEY:-}"
    ENCRYPTION_KEY_FILE="${AUTODS_ENCRYPTION_KEY_FILE:-/etc/autods/keys/master.key}"
else
    SECRET_KEY=""
    ENCRYPTION_KEY_FILE="/etc/autods/keys/master.key"
fi
if [ -z "${SECRET_KEY:-}" ]; then
    if [ "$DRY_RUN" = "1" ]; then SECRET_KEY="<generated-on-install>";
    else SECRET_KEY="$(openssl rand -base64 48 | tr -d '\n')"; fi
fi
if [ "$DRY_RUN" != "1" ]; then
    run mkdir -p "$(dirname "$ENCRYPTION_KEY_FILE")"
    if [ ! -f "$ENCRYPTION_KEY_FILE" ]; then
        openssl rand -base64 32 | tr -d '\n' > "$ENCRYPTION_KEY_FILE"
        chmod 400 "$ENCRYPTION_KEY_FILE"
        chown "$SERVICE_USER:$SERVICE_USER" "$ENCRYPTION_KEY_FILE"
        info "Encryption key created at $ENCRYPTION_KEY_FILE"
    else
        info "Encryption key already exists - reusing"
    fi
fi

# Write the .env (only the file the app reads; never print its values).
# Values are quoted so a special character cannot truncate them.
if [ "$DRY_RUN" = "1" ]; then
    info "Dry-run: would write $ENV_FILE (SECRET_KEY, DB 127.0.0.1:$DB_PORT, Redis URL, security flags)"
else
    cat > "$ENV_FILE" <<EOF
# AutoDS production environment. Managed by the installer.
# NEVER commit this file. Secrets are generated on the host only.
AUTODS_DEBUG=0
AUTODS_SECRET_KEY="$SECRET_KEY"
AUTODS_ALLOWED_HOSTS="$DOMAIN,localhost,127.0.0.1"
AUTODS_DB_NAME="$DB_NAME"
AUTODS_DB_USER="$DB_USER"
AUTODS_DB_PASSWORD="$DB_PASSWORD"
AUTODS_DB_HOST="$DB_HOST"
AUTODS_DB_PORT="$DB_PORT"
AUTODS_REDIS_URL="redis://:$REDIS_PASSWORD@127.0.0.1:$REDIS_PORT/0"
AUTODS_ENCRYPTION_KEY_FILE="$ENCRYPTION_KEY_FILE"
AUTODS_SECURE_COOKIES=1
AUTODS_SECURE_SSL_REDIRECT=1
AUTODS_HSTS_SECONDS=31536000
AUTODS_TRUST_X_FORWARDED_FOR=1
AUTODS_API_RATE_LIMIT_PER_MIN=60
AUTODS_RATE_LIMIT_ENABLED=1
EOF
    chmod 600 "$ENV_FILE"
    chown "$SERVICE_USER:$SERVICE_USER" "$ENV_FILE"
    info ".env written (mode 600, owned by $SERVICE_USER)"
fi

# ---------------------------------------------------------------------------
# Step 8 - Django checks + migrations (run once per install/repair)
# ---------------------------------------------------------------------------
info "Step 8: Django checks and migrations"
if [ "$DRY_RUN" = "1" ]; then
    info "Dry-run: would run manage.py check and manage.py migrate"
else
    run chown -R "$SERVICE_USER:$SERVICE_USER" "$INSTALL_DIR/backend"
    sudo -u "$SERVICE_USER" env "PATH=$VENV/bin:$PATH" "$VENV/bin/python" "$INSTALL_DIR/backend/manage.py" check \
        || die "manage.py check failed - fix the reported problem and re-run with --repair."
    sudo -u "$SERVICE_USER" env "PATH=$VENV/bin:$PATH" "$VENV/bin/python" "$INSTALL_DIR/backend/manage.py" migrate --noinput \
        || die "manage.py migrate failed. The database schema is not ready; see the error above."
    info "Migrations applied."
fi

# ---------------------------------------------------------------------------
# Step 9 - Frontend build (production: real API, no mock data)
# ---------------------------------------------------------------------------
info "Step 9: building the React frontend (VITE_BASE=/, VITE_USE_MOCK=false)"
if [ "$DRY_RUN" = "1" ]; then
    info "Dry-run: would run npm ci + vite build in $INSTALL_DIR/frontend and sync dist/ to $WEB_ROOT"
else
    cd "$INSTALL_DIR/frontend"
    # npm ci is idempotent and reproducible from package-lock.json.
    if [ ! -d node_modules ] || [ package-lock.json -nt node_modules ]; then
        run npm ci --no-audit --no-fund
    else
        info "node_modules already present and up to date - skipping npm ci"
    fi
    VITE_BASE=/ VITE_USE_MOCK=false run npm run build
    [ -f "$INSTALL_DIR/frontend/dist/index.html" ] || die "Frontend build produced no dist/index.html."
    run mkdir -p "$WEB_ROOT"
    # rsync (fallback: cp) keeps the web root in sync and deletes stale bundles.
    if command -v rsync >/dev/null 2>&1; then
        run rsync -a --delete "$INSTALL_DIR/frontend/dist/" "$WEB_ROOT/"
    else
        run rm -rf "$WEB_ROOT"
        run mkdir -p "$WEB_ROOT"
        run cp -a "$INSTALL_DIR/frontend/dist/." "$WEB_ROOT/"
    fi
    run chown -R "$NGINX_USER:$NGINX_USER" "$WEB_ROOT" 2>/dev/null || run chown -R "$SERVICE_USER:$SERVICE_USER" "$WEB_ROOT"
    info "Frontend built and published to $WEB_ROOT"
fi

# ---------------------------------------------------------------------------
# Step 10 - systemd services: api (Daphne) + worker + beat
#   Units are rewritten on every run (same content = no-op) and the
#   services are restarted so a re-run picks up the fresh config.
# ---------------------------------------------------------------------------
info "Step 10: systemd services autods-api / autods-worker / autods-beat"

write_unit() { # $1 = name, $2 = description, $3 = ExecStart, $4 = extra After
    local name="$1" desc="$2" exec="$3" after="${4:-}"
    if [ "$DRY_RUN" = "1" ]; then
        info "Dry-run: would write /etc/systemd/system/$name.service"
        return 0
    fi
    cat > "/etc/systemd/system/$name.service" <<EOF
[Unit]
Description=$desc
After=network.target autods-mariadb.service redis.service $after
Wants=autods-mariadb.service redis.service

[Service]
User=$SERVICE_USER
Group=$SERVICE_USER
WorkingDirectory=$INSTALL_DIR/backend
EnvironmentFile=$ENV_FILE
ExecStart=$exec
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
}

write_unit autods-api "AutoDS API (Daphne ASGI, 127.0.0.1:$BACKEND_PORT)" \
    "$VENV/bin/daphne -b 127.0.0.1 -p $BACKEND_PORT autods_project.asgi:application"
write_unit autods-worker "AutoDS Celery worker" \
    "$VENV/bin/celery -A autods_project worker -l info --concurrency=4" \
    "autods-api.service"
write_unit autods-beat "AutoDS Celery beat (django scheduler)" \
    "$VENV/bin/celery -A autods_project beat -l info -S django" \
    "autods-api.service"

run systemctl daemon-reload
for svc in autods-api autods-worker autods-beat; do
    run systemctl enable --quiet "$svc"
    # Restart (not just start) so a re-run picks up fresh code/config.
    run systemctl restart "$svc"
done
if [ "$DRY_RUN" != "1" ]; then
    for svc in autods-api autods-worker autods-beat; do
        svc_active "$svc" || die "Service $svc is not active after start. Check: sudo journalctl -u $svc -n 100"
    done
    info "All three backend services are active."
fi

# ---------------------------------------------------------------------------
# Step 11 - Nginx vhost (from the deployment plan's values, domain swapped
#   in) + rate-limit zone + firewall
# ---------------------------------------------------------------------------
info "Step 11: Nginx vhost for $DOMAIN"

NGINX_CONF="/etc/nginx/conf.d/autods.conf"
RATELIMIT_CONF="/etc/nginx/conf.d/autods-ratelimit.conf"
if [ "$DRY_RUN" = "1" ]; then
    info "Dry-run: would write $NGINX_CONF and $RATELIMIT_CONF, run nginx -t, reload nginx, open 80/443 in firewalld if active"
else
    # Rate-limit zone lives in the http context (conf.d is included there).
    cat > "$RATELIMIT_CONF" <<EOF
# AutoDS API rate limit (deployment plan 12 section 4): 20 r/s per IP.
limit_req_zone \$binary_remote_addr zone=autods_api:10m rate=20r/s;
EOF
    if [ "$NO_SSL" = "1" ]; then
        cat > "$NGINX_CONF" <<EOF
# AutoDS vhost (HTTP only; --no-ssl). Re-run without --no-ssl + certbot to enable HTTPS.
server {
    listen 80;
    server_name $DOMAIN;
    root $WEB_ROOT;
    index index.html;
    client_max_body_size 1m;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    location /api/ {
        limit_req zone=autods_api burst=40 nodelay;
        proxy_pass http://127.0.0.1:$BACKEND_PORT;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 60s;
    }
    location /ws/ {
        proxy_pass http://127.0.0.1:$BACKEND_PORT;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
    }
    location / {
        try_files \$uri \$uri/ /index.html;
    }
}
EOF
    else
        cat > "$NGINX_CONF" <<EOF
# AutoDS vhost (deployment plan 12 section 4 values, domain = $DOMAIN).
server {
    listen 80;
    server_name $DOMAIN;
    location /.well-known/acme-challenge/ { root /var/www/acme; }
    location / { return 301 https://\$host\$request_uri; }
}

server {
    listen 443 ssl;
    http2 on;
    server_name $DOMAIN;

    ssl_certificate /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384;
    ssl_prefer_server_ciphers off;
    ssl_stapling on;
    ssl_stapling_verify on;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Content-Security-Policy "default-src 'self'; connect-src 'self' wss://$DOMAIN; img-src 'self' data:; style-src 'self' 'unsafe-inline'" always;

    client_max_body_size 1m;

    root $WEB_ROOT;
    index index.html;

    location /api/ {
        limit_req zone=autods_api burst=40 nodelay;
        proxy_pass http://127.0.0.1:$BACKEND_PORT;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 60s;
    }

    location /ws/ {
        proxy_pass http://127.0.0.1:$BACKEND_PORT;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
    }

    location / {
        try_files \$uri \$uri/ /index.html;
    }
}
EOF
    fi
    # On first install there is no certificate yet, so nginx -t fails on
    # the ssl_certificate lines. Test with a temporary self-signed pair
    # only to validate the config syntax, then remove it before certbot.
    if [ "$NO_SSL" != "1" ] && [ ! -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
        run mkdir -p "/etc/letsencrypt/live/$DOMAIN"
        if [ ! -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
            openssl req -x509 -nodes -days 1 -newkey rsa:2048 \
                -keyout "/etc/letsencrypt/live/$DOMAIN/privkey.pem" \
                -out "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" \
                -subj "/CN=$DOMAIN" 2>/dev/null
        fi
    fi
    nginx -t || die "nginx -t failed. Fix the vhost at $NGINX_CONF and re-run with --repair."
    run systemctl enable --quiet nginx
    run systemctl reload nginx 2>/dev/null || run systemctl restart nginx
    info "Nginx vhost installed and reloaded."
fi

# Firewall: open 80/443 only when firewalld is actually running.
if [ "$DRY_RUN" != "1" ] && command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
    if firewall-cmd --list-services 2>/dev/null | grep -qw http; then
        info "firewalld already allows http - skipping"
    else
        run firewall-cmd --permanent --add-service=http
        run firewall-cmd --permanent --add-service=https
        run firewall-cmd --reload
        info "firewalld: opened http/https"
    fi
else
    info "firewalld not running - skipping firewall changes (open 80/443 yourself if you use another firewall)"
fi

# ---------------------------------------------------------------------------
# Step 12 - Let's Encrypt certificate (certbot)
# ---------------------------------------------------------------------------
HTTPS_OK=0
if [ "$NO_SSL" = "1" ]; then
    info "Step 12 skipped (--no-ssl): plain HTTP. Run certbot later: sudo certbot --nginx -d $DOMAIN"
elif [ "$DRY_RUN" = "1" ]; then
    info "Dry-run: would run certbot --nginx -d $DOMAIN"
else
    info "Step 12: requesting a Let's Encrypt certificate for $DOMAIN"
    run mkdir -p /var/www/acme
    if certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$ADMIN_EMAIL" --redirect 2>&1 | tee /tmp/autods-certbot.log; then
        HTTPS_OK=1
        info "Certificate obtained for $DOMAIN"
    else
        # Certbot failure is usually DNS/NAT (the domain must resolve to
        # this server and port 80 must reach it). Do NOT fail the whole
        # install: the app works over HTTP, and HTTPS can be enabled with
        # one command once DNS/NAT is fixed. Remove the temp self-signed
        # pair so a later certbot run starts clean.
        warn "certbot failed (see /tmp/autods-certbot.log). The app is up over HTTP; fix DNS/NAT so $DOMAIN resolves to this server, then run: sudo certbot --nginx -d $DOMAIN"
        rm -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" "/etc/letsencrypt/live/$DOMAIN/privkey.pem"
        run systemctl reload nginx
    fi
fi

# ---------------------------------------------------------------------------
# Step 13 - First admin account (created once; repair keeps it)
# ---------------------------------------------------------------------------
if [ "$SKIP_ADMIN" -eq 1 ]; then
    info "Step 13 skipped (--skip-admin): create an admin in the panel or via the shell."
elif [ "$DRY_RUN" = "1" ]; then
    info "Dry-run: would create the first admin ($ADMIN_EMAIL) if none exists with that email"
else
    info "Step 13: first admin account ($ADMIN_EMAIL)"
    # The Admin model needs an explicit uuid (BINARY(16) NOT NULL, no DB
    # default), so createsuperuser cannot be used; mirror the API's
    # create path instead, with the uuid generated here. Credentials are
    # passed via environment variables, never interpolated into code.
    ADMIN_USER="$(printf '%s' "$ADMIN_EMAIL" | cut -d@ -f1 | tr -c 'a-zA-Z0-9_' '_' | cut -c1-64)"
    [ -n "$ADMIN_USER" ] || ADMIN_USER="admin"
    sudo -u "$SERVICE_USER" env "PATH=$VENV/bin:$PATH" \
        AUTODS_INSTALL_ADMIN_EMAIL="$ADMIN_EMAIL" AUTODS_INSTALL_ADMIN_USER="$ADMIN_USER" AUTODS_INSTALL_ADMIN_PASSWORD="$ADMIN_PASSWORD" \
        "$VENV/bin/python" "$INSTALL_DIR/backend/manage.py" shell <<'PYEOF'
import os, uuid
from core.models import Admin
email = os.environ["AUTODS_INSTALL_ADMIN_EMAIL"]
username = os.environ["AUTODS_INSTALL_ADMIN_USER"]
password = os.environ["AUTODS_INSTALL_ADMIN_PASSWORD"]
if Admin.objects.filter(email=email).exists():
    print("admin already exists - kept")
else:
    a = Admin(username=username, email=email, full_name="AutoDS Admin", is_active=True)
    a.uuid = uuid.uuid4().bytes
    a.set_password(password)
    a.save()
    print("admin created:", email)
PYEOF
    info "Admin step done (existing admin kept, new admin created only when missing)."
fi

# ---------------------------------------------------------------------------
# Step 14 - Smoke checks (fail fast with the cause named)
# ---------------------------------------------------------------------------
info "Step 14: smoke checks"
if [ "$DRY_RUN" = "1" ]; then
    info "Dry-run: would check the 4 services, GET $SITE_URL/api/v1/health and GET $SITE_URL/"
else
    for svc in autods-mariadb autods-api autods-worker autods-beat; do
        svc_active "$svc" || die "Service $svc is not active. Check: sudo journalctl -u $svc -n 100"
    done
    sleep 2
    curl -fsS "http://127.0.0.1:$BACKEND_PORT/api/v1/health" >/dev/null 2>&1 \
        || die "Backend health check failed at http://127.0.0.1:$BACKEND_PORT/api/v1/health. Check: sudo journalctl -u autods-api -n 100"
    info "Backend health OK (127.0.0.1:$BACKEND_PORT/api/v1/health)."
    curl -fsS "$SITE_URL/" -o /dev/null 2>&1 \
        || warn "The site root $SITE_URL/ did not answer 200 (backend is up; check Nginx/DNS). Try: curl -I $SITE_URL/"
    info "Smoke checks passed."
fi

# Marker file: proves an install exists (used by the re-run guard).
if [ "$DRY_RUN" = "1" ]; then
    info "Would write marker file $INSTALL_DIR/.installed (version + date)."
else
    {
        printf 'version=%s\n' "$APP_VERSION"
        printf 'installed=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
        printf 'branch=%s\n' "$BRANCH"
        printf 'domain=%s\n' "$DOMAIN"
        printf 'db_port=%s\n' "$DB_PORT"
    } > "$INSTALL_DIR/.installed"
    chown "$SERVICE_USER:$SERVICE_USER" "$INSTALL_DIR/.installed"
fi

# ---------------------------------------------------------------------------
# Summary - URLs and the admin email only. NEVER a password or SECRET_KEY.
# ---------------------------------------------------------------------------
printf '\n========================================\n'
printf ' AutoDS installed successfully\n'
printf '========================================\n'
printf ' Frontend:  %s\n' "$SITE_URL"
printf ' API:       %s\n' "$API_URL"
if [ "$REPAIR" -eq 1 ]; then
    printf ' Admin login: unchanged (repair kept the existing admin account).\n'
elif [ "$SKIP_ADMIN" -eq 1 ]; then
    printf ' Admin login: not created (--skip-admin). Create it via the shell (see Step 13).\n'
else
    printf ' Admin login email: %s\n' "$ADMIN_EMAIL"
    printf ' (Use the admin password you chose during setup. Passwords are never printed.)\n'
fi
printf ' Backend services: sudo systemctl status autods-api autods-worker autods-beat autods-mariadb\n'
printf ' Backend logs:     sudo journalctl -u autods-api -f\n'
printf ' MariaDB (AutoDS, port %s): /opt/autods-mariadb/bin/mysql --socket=%s -u root\n' "$DB_PORT" "$MARIADB_SOCKET"
if { [ "$NO_SSL" = "1" ] || [ "$HTTPS_OK" -eq 0 ]; } && [ "$DRY_RUN" != "1" ]; then
    printf ' Note: plain HTTP is in use. Add a domain and run: sudo certbot --nginx -d %s\n' "$DOMAIN"
fi
printf ' To refresh this install later (keeps database + secrets): ./install.sh --repair\n'
printf ' Live integrations (WHMCS / NfSen / router SSH) are configured in the admin panel after install; the app runs in mock mode until then.\n'
