#!/usr/bin/env bash
# AutoDS - one-command Docker installer (AlmaLinux 9).
#
# Installs AutoDS with Docker Compose on a clean, dedicated AlmaLinux 9
# server (no other service on ports 80/443 or 3306):
#   - Docker CE + Compose plugin from the official Docker repo
#   - MySQL 9 in its own container (autods-db, internal network only,
#     NO published host port).
#   - Redis in its own container (autods-redis, internal only)
#   - Django backend (Daphne ASGI + Channels websockets + Celery worker
#     + Celery beat) as containers autods-api / autods-worker /
#     autods-beat, running as non-root UID 10001
#   - React frontend built multi-stage into the autods-nginx container
#   - One domain on port 443 with a Let's Encrypt certificate
#     (two-phase: HTTP-only bootstrap conf for the ACME challenge,
#     then the full HTTPS vhost)
#   - First admin account created automatically via manage.py shell
#   - systemd unit autods-docker.service starts the whole stack
#   - After every build, dangling images + build cache are pruned and
#     stale autods-backend/autods-frontend images no running container
#     uses are removed (volumes are never touched; the stack is never
#     stopped for cleanup)
#   - The script fetches the code itself (git clone of the GitHub repo)
#     when the project files are not already on this machine, so the
#     quick-install command works from ANY directory:
#         curl -fsSL https://raw.githubusercontent.com/rzatkv/AutoDS/main/installation/docker/install.sh -o /tmp/autods-docker-install.sh
#         sudo bash /tmp/autods-docker-install.sh --domain=autods.example.com --admin-email=admin@example.com
#
# --domain is REQUIRED (no sslip.io fallback): the domain must resolve
# to this server for certbot to succeed.
#
# Supported OS: AlmaLinux 9 / RHEL-family 9 only (dnf). Run as root
# (sudo). Supports --dry-run (prints what would happen; needs no root),
# --repair (re-run safe steps, keeps database/.env/admin), --help,
# --domain=, --admin-email=, --no-ssl, --skip-admin, --install-dir=,
# --branch=, and AUTODS_* environment variables (see --help).
# Every dependency is CHECKED first and installed only when missing.
# Re-runs are safe: each step is idempotent and --repair re-runs safe
# steps while keeping the database, .env and admin.
# ---------------------------------------------------------------------------
set -euo pipefail

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
    if [ -f "$0" ]; then
        awk 'NR==1{next} /^# ---/{exit} {print}' "$0"
    else
        printf 'AutoDS Docker installer (AlmaLinux 9). Run the downloaded file with --help to see the full header.\n'
    fi
    printf '\nUsage: sudo ./install.sh --domain=HOST --admin-email=ADR [options]\n'
    printf '       curl -fsSL https://raw.githubusercontent.com/rzatkv/AutoDS/main/installation/docker/install.sh -o /tmp/autods-docker-install.sh\n'
    printf '       sudo bash /tmp/autods-docker-install.sh --domain=HOST --admin-email=ADR\n'
    printf '\nOptions:\n'
    printf '  --help             Show this help.\n'
    printf '  --dry-run          Print what would happen; change nothing (needs no root).\n'
    printf '  --repair           Re-run safe steps on an existing install; keeps the\n'
    printf '                     database, .env and the admin account.\n'
    printf '  --no-ssl           Skip certbot (plain HTTP). Default is HTTPS.\n'
    printf '  --skip-admin       Do not create the first admin account.\n'
    printf '  --domain=HOST      Domain to serve the app on (REQUIRED), e.g. autods.example.com.\n'
    printf '  --admin-email=ADR  Admin login email.\n'
    printf '  --frame-ancestors=ORIGINS\n'
    printf '                     Space-separated origins allowed to embed the panel in an\n'
    printf '                     iframe (CSP frame-ancestors), e.g. https://crm.example.com.\n'
    printf '                     Empty (default) means the panel may only frame itself.\n'
    printf '                     Saved in .env (AUTODS_FRAME_ANCESTORS); a later --repair\n'
    printf '                     keeps the saved value unless the flag is given again.\n'
    printf '  --install-dir=DIR  Where the code lives (default /opt/autods).\n'
    printf '  --branch=NAME      Git branch to install (default main).\n'
    printf '\nEnvironment (same names with the AUTODS_ prefix): AUTODS_DOMAIN,\n'
    printf 'AUTODS_ADMIN_EMAIL, AUTODS_ADMIN_PASSWORD, AUTODS_DB_PASSWORD,\n'
    printf 'AUTODS_REDIS_PASSWORD, AUTODS_MYSQL_ROOT_PASSWORD, AUTODS_INSTALL_DIR,\n'
    printf 'AUTODS_BRANCH, AUTODS_REPO_URL, AUTODS_NO_SSL, AUTODS_FRAME_ANCESTORS, DRY_RUN.\n'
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
COMPOSE_PROJECT="autods"
APP_VERSION="1.1.0"

DB_NAME="autods"
DB_USER="autods_app"
DB_HOST="db"
DB_PORT="3306"
REDIS_PORT="6379"
BACKEND_PORT="8000"

DRY_RUN="${DRY_RUN:-0}"
REPAIR=0
NO_SSL="${AUTODS_NO_SSL:-0}"
SKIP_ADMIN=0

# Wizard answers (empty = ask interactively, unless --dry-run).
DOMAIN="${AUTODS_DOMAIN:-}"
ADMIN_EMAIL="${AUTODS_ADMIN_EMAIL:-}"
# Origins allowed to frame the panel (CSP frame-ancestors); empty means
# self-only. Overridable by --frame-ancestors; a saved .env value wins
# over the environment default on re-runs (step 3).
FRAME_ANCESTORS="${AUTODS_FRAME_ANCESTORS:-}"
ADMIN_PASSWORD="${AUTODS_ADMIN_PASSWORD:-}"
DB_PASSWORD="${AUTODS_DB_PASSWORD:-}"
REDIS_PASSWORD="${AUTODS_REDIS_PASSWORD:-}"
MYSQL_ROOT_PASSWORD="${AUTODS_MYSQL_ROOT_PASSWORD:-}"

# Filled in during the run; never printed.
SECRET_KEY=""
ENCRYPTION_KEY=""
SITE_URL=""
API_URL=""
HTTPS_OK=0

# ---------------------------------------------------------------------------
# Output helpers (LMP style)
# ---------------------------------------------------------------------------
step() { printf '\n==> %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die()  { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

# Run a command, or just print it in dry-run mode.
run() {
    if [ "$DRY_RUN" = "1" ]; then
        printf '    [dry-run] %s\n' "$*"
        return 0
    fi
    "$@"
}

# Ask a question on /dev/tty (the wizard must work when stdin is piped).
TTY_IN="/dev/tty"
ask() { # ask VAR "prompt" "default"
    local var="$1" prompt="$2" default="$3" answer=""
    if [ "$DRY_RUN" = "1" ]; then
        printf '    [dry-run] would ask: %s (default: %s)\n' "$prompt" "$default"
        return 0
    fi
    printf '%s [%s]: ' "$prompt" "$default" > "$TTY_IN"
    IFS= read -r answer < "$TTY_IN" || true
    [ -n "$answer" ] || answer="$default"
    printf -v "$var" '%s' "$answer"
}

# Ask for a secret twice (hidden input); both entries must match.
ask_secret_twice() { # ask_secret_twice VAR "prompt"
    local var="$1" prompt="$2" first="" second=""
    if [ "$DRY_RUN" = "1" ]; then
        printf '    [dry-run] would ask (hidden, twice): %s\n' "$prompt"
        return 0
    fi
    while :; do
        printf '%s (input hidden): ' "$prompt" > "$TTY_IN"
        IFS= read -rs first < "$TTY_IN" || true
        printf '\n' > "$TTY_IN"
        printf 'Repeat (input hidden): ' > "$TTY_IN"
        IFS= read -rs second < "$TTY_IN" || true
        printf '\n' > "$TTY_IN"
        if [ -z "$first" ]; then
            printf 'It cannot be empty.\n' > "$TTY_IN"
            continue
        fi
        if [ "$first" != "$second" ]; then
            printf 'The two entries do not match. Try again.\n' > "$TTY_IN"
            continue
        fi
        printf -v "$var" '%s' "$first"
        return 0
    done
}

valid_hostname() { # valid_hostname VALUE
    case "$1" in
        *[!A-Za-z0-9.-]*|"") return 1 ;;
        *..*) return 1 ;;
        .*|*.) return 1 ;;
        *) return 0 ;;
    esac
}

valid_email() { # valid_email VALUE
    case "$1" in
        *@*.*) return 0 ;;
        *) return 1 ;;
    esac
}

# Hex-only passwords: safe in MySQL 9, in URLs and in .env (no comment
# markers, no quotes, no shell metacharacters).
hex_password() { # hex_password BYTES
    openssl rand -hex "${1:-24}"
}

# env_get KEY FILE - value of KEY in a .env file, without surrounding quotes.
env_get() {
    local v=""
    v="$(grep -E "^$1=" "$2" 2>/dev/null | tail -n 1 | cut -d= -f2- || true)"
    v="${v%\"}"; v="${v#\"}"
    v="${v%\'}"; v="${v#\'}"
    printf '%s' "$v"
}

# set_env_var KEY VALUE FILE - update KEY in place, or append it if missing.
# Preserves every other line of the file (a re-run never drops unknown keys).
set_env_var() {
    local key="$1" value="$2" file="$3"
    if grep -q "^${key}=" "$file" 2>/dev/null; then
        sed -i "s|^${key}=.*|${key}=\"${value}\"|" "$file"
    else
        printf '%s="%s"\n' "$key" "$value" >> "$file"
    fi
}

# encryption_key_ok KEY - 0 when the key decodes (base64 or hex) to
# exactly 32 bytes, mirroring backend/core/crypto.py.
encryption_key_ok() {
    local key="$1"
    if command -v python3 >/dev/null 2>&1; then
        python3 -c 'import base64, sys
raw = sys.argv[1].strip()
key = None
try:
    key = base64.b64decode(raw, validate=True)
except Exception:
    key = None
if key is None or len(key) != 32:
    try:
        key = bytes.fromhex(raw)
    except Exception:
        key = None
sys.exit(0 if key is not None and len(key) == 32 else 1)' "$key" 2>/dev/null
    else
        [ "$(printf '%s' "$key" | openssl base64 -d -A 2>/dev/null | wc -c | tr -d ' ')" = "32" ]
    fi
}

# wait_healthy CONTAINER TIMEOUT_SECONDS STEP_LABEL - poll
# docker inspect for a "healthy" status; fail fast naming the container.
wait_healthy() {
    local container="$1" timeout="${2:-120}" label="$3" status="" waited=0
    if [ "$DRY_RUN" = "1" ]; then
        info "[dry-run] would wait up to ${timeout}s for $container to become healthy."
        return 0
    fi
    while [ "$waited" -lt "$timeout" ]; do
        status="$(docker inspect --format '{{.State.Health.Status}}' "$container" 2>/dev/null || true)"
        if [ "$status" = "healthy" ]; then
            info "$container is healthy."
            return 0
        fi
        sleep 5
        waited=$((waited + 5))
    done
    die "$label failed: container $container never became healthy within ${timeout}s (last status: '${status:-unknown}'). Check: docker compose -f $INSTALL_DIR/docker-compose.production.yml logs $container"
}

# container_running NAME - 0 when the container exists and is running.
container_running() {
    [ "$(docker inspect --format '{{.State.Running}}' "$1" 2>/dev/null || echo false)" = "true" ]
}

# docker_cleanup_step - reclaim disk from stale Docker images and build
# cache left by previous builds. Runs right after 'docker compose build'
# in step 4, in both fresh installs and --repair (step 4 is shared by
# both paths), so it can never run before the build.
#
# SAFETY (hard rules, do not relax):
#   - NEVER touches volumes: no 'docker volume prune', no
#     'docker system prune --volumes', nothing that deletes data.
#   - NEVER removes an image a running container uses: 'docker image
#     prune' only removes dangling images no container references, and
#     the explicit stale-image loop below skips every image ID a
#     running container references (docker ps + docker inspect) and
#     every image the fresh build just tagged. 'docker rmi' without
#     -f additionally refuses an image any container (even stopped)
#     still references.
#   - NEVER stops the stack for cleanup.
# Failure-tolerant: any prune/rmi failure only warns and the install
# continues (a full disk is the operator's problem to fix by hand, not
# a reason to fail an otherwise good install).
docker_cleanup_step() {
    step "Step 4b/10 - Docker cleanup (dangling images + build cache; volumes untouched)"
    if [ "$DRY_RUN" = "1" ]; then
        info "Would run: docker system df  (disk usage before cleanup)"
        info "Would run: docker image prune -f  (dangling images only, never images a container uses)"
        info "Would run: docker builder prune -f  (build cache only)"
        info "Would remove previous autods-backend / autods-frontend images that no running container references (checked via 'docker ps' + 'docker inspect'; the freshly built autods-backend:local / autods-frontend:local images are always kept)."
        info "Would run: docker system df  (disk usage after cleanup)"
        return 0
    fi
    info "Docker disk usage before cleanup:"
    docker system df 2>/dev/null || warn "Could not read 'docker system df' output (continuing)."
    local prune_out=""
    prune_out="$(docker image prune -f 2>&1)" || warn "docker image prune failed (continuing; stale images were not reclaimed)."
    [ -n "$prune_out" ] && printf '%s\n' "$prune_out" | sed 's/^/    /'
    prune_out="$(docker builder prune -f 2>&1)" || warn "docker builder prune failed (continuing; build cache was not reclaimed)."
    [ -n "$prune_out" ] && printf '%s\n' "$prune_out" | sed 's/^/    /'
    # Previous tagged images of THIS project only: the two images
    # docker-compose.production.yml builds, autods-backend:local (api /
    # worker / beat / migrate) and autods-frontend:local (nginx).
    # An image is removed only when no running container references it
    # AND it is not the image the fresh build just tagged. Image IDs
    # are compared as 12-char short IDs ('docker images' prints short
    # IDs; 'docker inspect' prints full sha256: IDs), so both sides
    # are normalised the same way before comparing.
    local in_use="" current="" img=""
    in_use="$(docker ps -q 2>/dev/null | xargs -r docker inspect --format '{{.Image}}' 2>/dev/null | sed 's/^sha256://' | cut -c1-12 | sort -u | tr '\n' ' ' || true)"
    current="$(docker images -q 'autods-backend:local' 'autods-frontend:local' 2>/dev/null | sed 's/^sha256://' | cut -c1-12 | sort -u | tr '\n' ' ' || true)"
    for img in $(docker images --format '{{.ID}} {{.Repository}}' 2>/dev/null | awk '$2 == "autods-backend" || $2 == "autods-frontend" { print $1 }' | sed 's/^sha256://' | cut -c1-12 | sort -u || true); do
        case " $in_use " in *" $img "*) info "Keeping image $img: a running container still uses it."; continue ;; esac
        case " $current " in *" $img "*) continue ;; esac
        info "Removing stale project image $img (not referenced by any running container)."
        docker rmi "$img" >/dev/null 2>&1 || warn "Could not remove image $img (continuing)."
    done
    info "Docker disk usage after cleanup:"
    docker system df 2>/dev/null || warn "Could not read 'docker system df' output (continuing)."
}

# ---------------------------------------------------------------------------
# Flags
# ---------------------------------------------------------------------------
for arg in "$@"; do
    case "$arg" in
        --dry-run) DRY_RUN=1 ;;
        --repair) REPAIR=1 ;;
        --no-ssl) NO_SSL=1 ;;
        --skip-admin) SKIP_ADMIN=1 ;;
        --domain=*) DOMAIN="${arg#--domain=}" ;;
        --admin-email=*) ADMIN_EMAIL="${arg#--admin-email=}" ;;
        --frame-ancestors=*) FRAME_ANCESTORS="${arg#--frame-ancestors=}" ;;
        --install-dir=*) INSTALL_DIR="${arg#--install-dir=}" ;;
        --branch=*) BRANCH="${arg#--branch=}" ;;
        --help|-h) ;; # handled above
        --admin-password=*|--db-password=*|--redis-password=*)
            die "Option '${arg%%=*}' is not accepted (security): a password on the command line is visible in 'ps' output and shell history. Set AUTODS_ADMIN_PASSWORD / AUTODS_DB_PASSWORD / AUTODS_REDIS_PASSWORD in the environment instead, or let the wizard ask for it with hidden input." ;;
        *) printf 'Unknown option: %s (see --help)\n' "$arg" >&2; exit 2 ;;
    esac
done

COMPOSE_FILE="$INSTALL_DIR/docker-compose.production.yml"
export COMPOSE_PROJECT_NAME="$COMPOSE_PROJECT"

# ---------------------------------------------------------------------------
# Step 0 - Pre-flight checks: root, OS, domain, ports, re-run guard
# ---------------------------------------------------------------------------
step "Step 0/10 - Pre-flight checks"

# Piped runs (curl | bash) set $0 to "bash", so $0 is not a real file.
if [ "$DRY_RUN" != "1" ] && [ "$(id -u)" -ne 0 ] && [ ! -f "$0" ]; then
    die "This installer must run as root. Run it with sudo, or download it first and run 'sudo ./install.sh --domain=HOST --admin-email=ADR'."
fi
if [ "$DRY_RUN" != "1" ] && [ "$(id -u)" -ne 0 ]; then
    die "This installer must run as root (it writes to /opt, /etc and systemd). Re-run with sudo."
fi

# OS: AlmaLinux 9 / RHEL-family 9 only (dnf). Nothing else is supported:
# the Docker CE repo, EPEL and certbot steps below are dnf-based.
OS_ID=""
OS_VERSION=""
if [ -f /etc/os-release ]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    OS_ID="${ID:-}"
    OS_VERSION="${VERSION_ID:-}"
fi
case "$OS_ID" in
    almalinux|rocky|rhel|centos|fedora) ;;
    *)
        case "${ID_LIKE:-}" in
            *rhel*|*fedora*) ;;
            *) die "Unsupported OS: this installer supports AlmaLinux 9 / RHEL-family 9 only (dnf). Detected: '${OS_ID:-unknown} ${OS_VERSION:-}'. Use the native installer (installation/install.sh) on other systems." ;;
        esac
        ;;
esac
case "$OS_VERSION" in
    9*) ;;
    *) die "Unsupported OS version: AlmaLinux/RHEL 9 is required (detected: '${OS_ID:-unknown} ${OS_VERSION:-}')." ;;
esac
command -v dnf >/dev/null 2>&1 || die "Unsupported OS: dnf is not available (AlmaLinux/RHEL 9 is required)."
info "OS: $OS_ID $OS_VERSION."

# --domain is REQUIRED. There is no sslip.io fallback: certbot needs a
# real domain that resolves to this server.
if [ -z "$DOMAIN" ]; then
    die "--domain is required. Re-run with --domain=HOST (or set AUTODS_DOMAIN), e.g. --domain=autods.example.com."
fi
valid_hostname "$DOMAIN" || die "'$DOMAIN' is not a valid hostname (no scheme, no trailing slash, letters/digits/dots/hyphens only)."

# Ports 80/443 must be free (the nginx container will bind them). On a
# repair/re-run the listener is normally this installer's own nginx
# container, which is exempted (and only it) instead of failing.
for port in 80 443; do
    if command -v ss >/dev/null 2>&1 && ss -ltn "sport = :$port" 2>/dev/null | grep -q ":$port"; then
        if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx 'autods-nginx'; then
            info "Port $port is held by our own autods-nginx container (re-run; continuing)."
        else
            die "Port $port is already in use (something else is listening). Stop that service first, then re-run."
        fi
    fi
done

# A previous install exists: only --repair may touch it.
if [ "$REPAIR" -eq 0 ] && [ -f "$INSTALL_DIR/.installed" ] && [ "$DRY_RUN" != "1" ]; then
    die "An install already exists at $INSTALL_DIR (marker .installed found). To refresh it safely (keeps the database, .env and the admin account), re-run with --repair."
fi

# ---------------------------------------------------------------------------
# Setup wizard - admin account (domain is required, never asked for)
# ---------------------------------------------------------------------------
if [ "$REPAIR" -eq 0 ]; then
    if [ "$DRY_RUN" = "1" ]; then
        # Dry-run: use placeholders so the wizard loops pass without a tty.
        [ -n "$ADMIN_EMAIL" ] || ADMIN_EMAIL="admin@example.com"
        [ -n "$ADMIN_PASSWORD" ] || ADMIN_PASSWORD="dry-run-password-123"
        info "Dry-run: using placeholder admin values (nothing is installed)."
    fi
    if [ "$DRY_RUN" != "1" ]; then
        [ -c /dev/tty ] || die "No terminal available for the interactive wizard (/dev/tty is not accessible). Re-run from a terminal, or pass every value as flags (see --help) or AUTODS_* environment variables."
    fi
    step "Setup wizard - admin account"
    info "The admin email and password are for the first admin login."
    if [ "$SKIP_ADMIN" -eq 0 ]; then
        while :; do
            if [ -z "$ADMIN_EMAIL" ]; then ask ADMIN_EMAIL "Admin email" ""; fi
            if valid_email "$ADMIN_EMAIL"; then break; fi
            warn "'$ADMIN_EMAIL' does not look like an email address."
            ADMIN_EMAIL=""
        done
        if [ -z "$ADMIN_PASSWORD" ]; then
            ask_secret_twice ADMIN_PASSWORD "Admin password (8-72 chars, input hidden)"
        fi
        if [ "${#ADMIN_PASSWORD}" -lt 8 ]; then
            die "Admin password must be at least 8 characters."
        fi
        if [ "$(printf '%s' "$ADMIN_PASSWORD" | wc -c)" -gt 72 ]; then
            die "Admin password must be at most 72 bytes (the backend rejects longer ones)."
        fi
    fi
else
    info "Repair mode: admin account, domain and secrets are kept from the existing install."
fi

SITE_URL="https://$DOMAIN"
[ "$NO_SSL" = "1" ] && SITE_URL="http://$DOMAIN"
API_URL="$SITE_URL/api/v1"

# The script's own directory (empty when piped through bash -c).
SCRIPT_DIR=""
if [ -f "$0" ]; then
    SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
else
    SCRIPT_DIR="$PWD"
fi

# ---------------------------------------------------------------------------
# Step 1 - Dependencies: check each one, install only what is missing
# ---------------------------------------------------------------------------
step "Step 1/10 - Dependencies (Docker CE, git, curl, certbot, firewalld)"

# git + curl (needed by every later step).
for cmd in git curl; do
    if command -v "$cmd" >/dev/null 2>&1; then
        info "$cmd already present - skipping."
    else
        info "Installing $cmd (missing)."
        run dnf install -y "$cmd" || die "Step 1 failed: could not install $cmd."
    fi
done

# Docker CE + Compose plugin from the official Docker repo.
# Skip the install entirely when both are already present and working.
DOCKER_OK=0
if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    DOCKER_OK=1
    info "Docker $(docker --version 2>/dev/null | sed 's/Docker version //; s/,.*//') + Compose plugin already present - skipping."
fi
if [ "$DOCKER_OK" -eq 0 ]; then
    if [ "$DRY_RUN" = "1" ]; then
        info "Would install dnf-plugins-core, add the Docker CE repo, and install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin."
    else
        run dnf install -y dnf-plugins-core \
            || die "Step 1 failed: could not install dnf-plugins-core (needed to add the Docker repo)."
        if [ ! -f /etc/yum.repos.d/docker-ce.repo ]; then
            run dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo \
                || die "Step 1 failed: could not add the Docker CE repo (https://download.docker.com/linux/centos/docker-ce.repo)."
        else
            info "Docker CE repo already present - skipping."
        fi
        run dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin \
            || die "Step 1 failed: could not install Docker CE + Compose plugin."
    fi
fi
if [ "$DRY_RUN" != "1" ]; then
    docker --version >/dev/null 2>&1 || die "Step 1 failed: 'docker --version' did not succeed after install."
    docker compose version >/dev/null 2>&1 || die "Step 1 failed: 'docker compose version' did not succeed (the Compose plugin is missing). Re-run with --repair after installing docker-compose-plugin."
    info "Docker: $(docker --version 2>/dev/null | sed 's/,.*//'); Compose: $(docker compose version 2>/dev/null | sed 's/Docker Compose version //; s/,.*//')."
fi

# certbot (EPEL) for TLS. Installed only when missing.
if command -v certbot >/dev/null 2>&1; then
    info "certbot already present - skipping."
elif [ "$NO_SSL" = "1" ]; then
    info "certbot not present and --no-ssl was given - skipping (run 'dnf install -y certbot' later to enable HTTPS)."
else
    if [ "$DRY_RUN" = "1" ]; then
        info "Would install epel-release (if missing) and certbot."
    else
        if ! rpm -q epel-release >/dev/null 2>&1; then
            run dnf install -y epel-release \
                || die "Step 1 failed: could not install epel-release (needed for certbot)."
        fi
        run dnf install -y certbot \
            || die "Step 1 failed: could not install certbot."
    fi
fi

# firewalld: installed only when missing; opened only when running (step 9).
if rpm -q firewalld >/dev/null 2>&1; then
    info "firewalld already present - skipping."
else
    run dnf install -y firewalld || die "Step 1 failed: could not install firewalld."
fi

# Docker daemon: start + enable, then prove it answers.
run systemctl enable --now docker \
    || die "Step 1 failed: could not start the docker service. Check: sudo systemctl status docker"
if [ "$DRY_RUN" != "1" ]; then
    docker info >/dev/null 2>&1 \
        || die "Step 1 failed: 'docker info' did not succeed. Check: sudo systemctl status docker; sudo journalctl -u docker -n 50"
    info "Docker daemon is up ('docker info' answered)."
fi

# ---------------------------------------------------------------------------
# Step 2 - Code: clone once, refresh on re-run (never clone over existing)
# ---------------------------------------------------------------------------
step "Step 2/10 - Getting the code into $INSTALL_DIR"

if [ "$DRY_RUN" = "1" ]; then
    info "Would clone $REPO_URL (branch $BRANCH) into $INSTALL_DIR, or refresh the existing checkout to origin/$BRANCH."
else
    if [ -d "$INSTALL_DIR/.git" ]; then
        # Refresh to the latest code on the branch, so a re-run picks up
        # fixes pushed to GitHub. Untracked files (.env, nginx conf,
        # acme) are left alone by design; only tracked files are reset.
        # A fresh clone is already up to date; a completed install is
        # refreshed only on --repair, so a plain re-run never surprises
        # a running system with new code.
        if [ "$REPAIR" -eq 1 ] || [ ! -f "$INSTALL_DIR/.installed" ]; then
            info "Refreshing the checkout to the latest $BRANCH from GitHub..."
            git config --global --add safe.directory "$INSTALL_DIR" 2>/dev/null || true
            git -C "$INSTALL_DIR" fetch origin "$BRANCH" \
                || die "Step 2 failed: could not fetch the latest code from GitHub (check the URL and network access to github.com)."
            git -C "$INSTALL_DIR" checkout "$BRANCH" \
                || die "Step 2 failed: could not check out branch $BRANCH."
            git -C "$INSTALL_DIR" reset --hard "origin/$BRANCH" \
                || die "Step 2 failed: could not update the checkout to origin/$BRANCH."
        else
            info "Existing checkout left as-is (re-run with --repair to refresh it to origin/$BRANCH)."
        fi
    elif [ -d "$INSTALL_DIR" ] && [ -n "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]; then
        die "Step 2 failed: $INSTALL_DIR exists and is not a git checkout. Move it aside by hand or set AUTODS_INSTALL_DIR to another directory."
    else
        info "Cloning $REPO_URL (branch $BRANCH) into $INSTALL_DIR..."
        mkdir -p "$(dirname "$INSTALL_DIR")"
        git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR" \
            || die "Step 2 failed: 'git clone $REPO_URL' did not succeed. Check the URL and network access to github.com."
    fi
    [ -f "$INSTALL_DIR/backend/manage.py" ] \
        || die "Step 2 failed: $INSTALL_DIR/backend/manage.py not found after the code step."
    [ -f "$COMPOSE_FILE" ] \
        || die "Step 2 failed: $COMPOSE_FILE not found after the code step (the repo branch '$BRANCH' has no docker-compose.production.yml at its root)."
    [ -f "$INSTALL_DIR/installation/docker/nginx/autods.conf.template" ] \
        || die "Step 2 failed: installation/docker/nginx/autods.conf.template not found after the code step (the repo branch '$BRANCH' is missing the nginx template)."
    cd "$INSTALL_DIR" || die "Step 2 failed: could not enter $INSTALL_DIR."
fi
info "Project directory: $INSTALL_DIR"

# ---------------------------------------------------------------------------
# Step 3 - .env: reuse saved secrets on re-run, never regenerate them
# ---------------------------------------------------------------------------
step "Step 3/10 - Environment file ($INSTALL_DIR/.env)"

ENV_FILE="$INSTALL_DIR/.env"
NGINX_DIR="$INSTALL_DIR/nginx"
ACME_DIR="$INSTALL_DIR/acme"
TEMPLATE_FILE="$INSTALL_DIR/installation/docker/nginx/autods.conf.template"
RENDERED_CONF="$NGINX_DIR/autods.conf"

# Reuse every saved secret from an existing .env (the rerun rule: a
# re-run must never rotate a credential the database already holds).
# The saved value wins over an environment variable: if the env var
# held a different password, writing it into .env would desync the
# app from the MySQL 9 data volume, which still holds the old one.
if [ -f "$ENV_FILE" ]; then
    info "Existing .env found - reusing saved secrets (repair-safe)."
    SAVED_DB_PASSWORD="$(env_get AUTODS_DB_PASSWORD "$ENV_FILE")"
    SAVED_REDIS_PASSWORD="$(env_get REDIS_PASSWORD "$ENV_FILE")"
    SAVED_ROOT_PASSWORD="$(env_get MYSQL_ROOT_PASSWORD "$ENV_FILE")"
    [ -n "$SAVED_DB_PASSWORD" ] && DB_PASSWORD="$SAVED_DB_PASSWORD"
    [ -n "$SAVED_REDIS_PASSWORD" ] && REDIS_PASSWORD="$SAVED_REDIS_PASSWORD"
    [ -n "$SAVED_ROOT_PASSWORD" ] && MYSQL_ROOT_PASSWORD="$SAVED_ROOT_PASSWORD"
    SECRET_KEY="$(env_get AUTODS_SECRET_KEY "$ENV_FILE")"
    ENCRYPTION_KEY="$(env_get AUTODS_ENCRYPTION_KEY "$ENV_FILE")"
    # Keep the TLS flags a previous successful certbot run set; a repair
    # must not silently drop a site back to plain HTTP.
    SSL_REDIRECT="$(env_get AUTODS_SECURE_SSL_REDIRECT "$ENV_FILE")"
    HSTS_SECONDS="$(env_get AUTODS_HSTS_SECONDS "$ENV_FILE")"
    [ -n "$SSL_REDIRECT" ] || SSL_REDIRECT="0"
    [ -n "$HSTS_SECONDS" ] || HSTS_SECONDS="0"
    # Keep the saved framing origins: a repair without the flag must not
    # silently re-block the WHMCS iframe. An explicit flag (or the
    # AUTODS_FRAME_ANCESTORS environment variable) wins when set.
    SAVED_FRAME_ANCESTORS="$(env_get AUTODS_FRAME_ANCESTORS "$ENV_FILE")"
    [ -n "$FRAME_ANCESTORS" ] || FRAME_ANCESTORS="$SAVED_FRAME_ANCESTORS"
else
    SSL_REDIRECT="0"
    HSTS_SECONDS="0"
fi

# Generate whatever is still missing. Passwords are hex-only (safe for
# MySQL 9, URLs and .env); SECRET_KEY is 32 random bytes as hex.
if [ -z "$DB_PASSWORD" ]; then
    if [ "$DRY_RUN" = "1" ]; then DB_PASSWORD="<generated-on-install>"; else DB_PASSWORD="$(hex_password 24)"; fi
fi
if [ -z "$REDIS_PASSWORD" ]; then
    if [ "$DRY_RUN" = "1" ]; then REDIS_PASSWORD="<generated-on-install>"; else REDIS_PASSWORD="$(hex_password 24)"; fi
fi
if [ -z "$MYSQL_ROOT_PASSWORD" ]; then
    if [ "$DRY_RUN" = "1" ]; then MYSQL_ROOT_PASSWORD="<generated-on-install>"; else MYSQL_ROOT_PASSWORD="$(hex_password 24)"; fi
fi
if [ -z "$SECRET_KEY" ]; then
    if [ "$DRY_RUN" = "1" ]; then SECRET_KEY="<generated-on-install>"; else SECRET_KEY="$(hex_password 32)"; fi
fi
if [ -z "$ENCRYPTION_KEY" ]; then
    if [ "$DRY_RUN" = "1" ]; then
        ENCRYPTION_KEY="<generated-on-install>"
    else
        ENCRYPTION_KEY="$(openssl rand -base64 32 | tr -d '\n')" \
            || die "Step 3 failed: could not generate AUTODS_ENCRYPTION_KEY."
    fi
fi

# Fail fast where the cause lives: the backend's crypto.py requires the
# encryption key to decode (base64 or hex) to exactly 32 bytes. A bad
# key fails every encrypted read at runtime; catch it here instead.
if [ "$DRY_RUN" != "1" ] && ! encryption_key_ok "$ENCRYPTION_KEY"; then
    die "Step 3 failed: AUTODS_ENCRYPTION_KEY does not decode to exactly 32 bytes (base64 or hex). Delete the bad value from $ENV_FILE (or unset AUTODS_ENCRYPTION_KEY) and re-run so a fresh key is generated."
fi

REDIS_URL="redis://:${REDIS_PASSWORD}@redis:${REDIS_PORT}/0"

if [ "$DRY_RUN" = "1" ]; then
    info "Would write $ENV_FILE (mode 600, root-owned) with quoted values:"
    info "  AUTODS_SECRET_KEY=<random 64 hex chars, never shown>"
    info "  AUTODS_DEBUG=0, AUTODS_ALLOWED_HOSTS=$DOMAIN,localhost,127.0.0.1"
    info "  AUTODS_DB_NAME=$DB_NAME, AUTODS_DB_USER=$DB_USER, AUTODS_DB_PASSWORD=<hidden>"
    info "  AUTODS_DB_HOST=$DB_HOST, AUTODS_DB_PORT=$DB_PORT"
    info "  AUTODS_REDIS_URL=redis://:<hidden>@redis:$REDIS_PORT/0"
    info "  AUTODS_ENCRYPTION_KEY=<base64 of 32 random bytes, never shown>"
    info "  AUTODS_SECURE_COOKIES=1, AUTODS_SECURE_SSL_REDIRECT=$SSL_REDIRECT, AUTODS_HSTS_SECONDS=$HSTS_SECONDS"
    info "  AUTODS_FRAME_ANCESTORS=${FRAME_ANCESTORS:-<empty: self-only framing>}"
    info "  AUTODS_TRUST_X_FORWARDED_FOR=1, AUTODS_API_RATE_LIMIT_PER_MIN=60, AUTODS_RATE_LIMIT_ENABLED=1"
    info "  MYSQL_ROOT_PASSWORD=<hidden>, MYSQL_DATABASE=$DB_NAME, MYSQL_USER=$DB_USER, REDIS_PASSWORD=<hidden>"
    info "Would create directories: $NGINX_DIR, $ACME_DIR."
else
    run mkdir -p "$NGINX_DIR" "$ACME_DIR" \
        || die "Step 3 failed: could not create $NGINX_DIR / $ACME_DIR."
    if [ ! -f "$ENV_FILE" ]; then
        umask 077
        {
            printf '# AutoDS production environment. Managed by the installer.\n'
            printf '# NEVER commit this file. Secrets are generated on the host only.\n'
            printf 'AUTODS_SECRET_KEY="%s"\n' "$SECRET_KEY"
            printf 'AUTODS_DEBUG="0"\n'
            printf 'AUTODS_ALLOWED_HOSTS="%s,localhost,127.0.0.1"\n' "$DOMAIN"
            printf 'AUTODS_DB_NAME="%s"\n' "$DB_NAME"
            printf 'AUTODS_DB_USER="%s"\n' "$DB_USER"
            printf 'AUTODS_DB_PASSWORD="%s"\n' "$DB_PASSWORD"
            printf 'AUTODS_DB_HOST="%s"\n' "$DB_HOST"
            printf 'AUTODS_DB_PORT="%s"\n' "$DB_PORT"
            printf 'AUTODS_REDIS_URL="%s"\n' "$REDIS_URL"
            printf 'AUTODS_ENCRYPTION_KEY="%s"\n' "$ENCRYPTION_KEY"
            printf 'AUTODS_SECURE_COOKIES="1"\n'
            printf 'AUTODS_SECURE_SSL_REDIRECT="%s"\n' "$SSL_REDIRECT"
            printf 'AUTODS_HSTS_SECONDS="%s"\n' "$HSTS_SECONDS"
            printf 'AUTODS_FRAME_ANCESTORS="%s"\n' "$FRAME_ANCESTORS"
            printf 'AUTODS_TRUST_X_FORWARDED_FOR="1"\n'
            printf 'AUTODS_API_RATE_LIMIT_PER_MIN="60"\n'
            printf 'AUTODS_RATE_LIMIT_ENABLED="1"\n'
            printf 'MYSQL_ROOT_PASSWORD="%s"\n' "$MYSQL_ROOT_PASSWORD"
            printf 'MYSQL_DATABASE="%s"\n' "$DB_NAME"
            printf 'MYSQL_USER="%s"\n' "$DB_USER"
            printf 'REDIS_PASSWORD="%s"\n' "$REDIS_PASSWORD"
        } > "$ENV_FILE" || die "Step 3 failed: could not write $ENV_FILE."
        chmod 600 "$ENV_FILE" || die "Step 3 failed: could not chmod 600 $ENV_FILE."
    else
        # Existing .env: upsert only the keys this installer owns, so a
        # re-run refreshes the domain/hosts and fills any missing key
        # without dropping keys another tool added.
        set_env_var AUTODS_SECRET_KEY "$SECRET_KEY" "$ENV_FILE"
        set_env_var AUTODS_DEBUG "0" "$ENV_FILE"
        set_env_var AUTODS_ALLOWED_HOSTS "$DOMAIN,localhost,127.0.0.1" "$ENV_FILE"
        set_env_var AUTODS_DB_NAME "$DB_NAME" "$ENV_FILE"
        set_env_var AUTODS_DB_USER "$DB_USER" "$ENV_FILE"
        set_env_var AUTODS_DB_PASSWORD "$DB_PASSWORD" "$ENV_FILE"
        set_env_var AUTODS_DB_HOST "$DB_HOST" "$ENV_FILE"
        set_env_var AUTODS_DB_PORT "$DB_PORT" "$ENV_FILE"
        set_env_var AUTODS_REDIS_URL "$REDIS_URL" "$ENV_FILE"
        set_env_var AUTODS_ENCRYPTION_KEY "$ENCRYPTION_KEY" "$ENV_FILE"
        set_env_var AUTODS_SECURE_COOKIES "1" "$ENV_FILE"
        set_env_var AUTODS_SECURE_SSL_REDIRECT "$SSL_REDIRECT" "$ENV_FILE"
        set_env_var AUTODS_HSTS_SECONDS "$HSTS_SECONDS" "$ENV_FILE"
        set_env_var AUTODS_FRAME_ANCESTORS "$FRAME_ANCESTORS" "$ENV_FILE"
        set_env_var AUTODS_TRUST_X_FORWARDED_FOR "1" "$ENV_FILE"
        set_env_var AUTODS_API_RATE_LIMIT_PER_MIN "60" "$ENV_FILE"
        set_env_var AUTODS_RATE_LIMIT_ENABLED "1" "$ENV_FILE"
        set_env_var MYSQL_ROOT_PASSWORD "$MYSQL_ROOT_PASSWORD" "$ENV_FILE"
        set_env_var MYSQL_DATABASE "$DB_NAME" "$ENV_FILE"
        set_env_var MYSQL_USER "$DB_USER" "$ENV_FILE"
        set_env_var REDIS_PASSWORD "$REDIS_PASSWORD" "$ENV_FILE"
        chmod 600 "$ENV_FILE" || die "Step 3 failed: could not chmod 600 $ENV_FILE."
    fi
    info "Wrote $ENV_FILE (mode 600, root-owned). Secrets are never printed."
fi

# ---------------------------------------------------------------------------
# Step 4 - Build images, clean up stale images/cache (step 4b), start the
# data plane (db + redis), wait healthy
# ---------------------------------------------------------------------------
step "Step 4/10 - Build images, start db + redis"

# Nginx conf for this run: the full HTTPS vhost when a certificate already
# exists (repair), otherwise the HTTP-only bootstrap conf that serves the
# ACME challenge and nothing else. The full template references
# /etc/letsencrypt files that do not exist yet, so nginx would refuse to
# start with it before certbot runs (step 8 replaces it on success).
render_nginx_conf() { # render_nginx_conf - full vhost from the template
    # The frame-ancestors value is a space-separated origin list
    # (e.g. https://crm.example.com) — it contains slashes, so the
    # substitution uses | as the delimiter, and & is escaped so a
    # literal & in the value cannot corrupt the replacement.
    sed -e "s/__DOMAIN__/${DOMAIN}/g" \
        -e "s|__FRAME_ANCESTORS__|${FRAME_ANCESTORS//&/\\&}|g" \
        "$TEMPLATE_FILE" > "$RENDERED_CONF" \
        || die "Step 4 failed: could not render $RENDERED_CONF from $TEMPLATE_FILE."
}
write_bootstrap_nginx_conf() {
    cat > "$RENDERED_CONF" <<'EOF'
# AutoDS bootstrap vhost - written by install.sh, replaced by the full
# HTTPS vhost once certbot has a certificate. Serves the ACME challenge
# on port 80 and nothing else.
server {
    listen 80 default_server;
    server_name _;

    location /.well-known/acme-challenge/ {
        root /var/www/acme;
    }

    location / {
        return 503 "AutoDS is installing - please try again shortly.\n";
    }
}
EOF
}

if [ "$DRY_RUN" = "1" ]; then
    info "Would write the bootstrap nginx conf to $RENDERED_CONF (HTTP-only: ACME challenge only, everything else 503)."
    info "Would run: docker compose -f docker-compose.production.yml build"
    docker_cleanup_step
    info "Would run: docker compose -f docker-compose.production.yml up -d db redis"
    info "Would wait up to 120s for autods-db and autods-redis to become healthy (docker inspect)."
else
    if [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
        info "Certificate already exists for $DOMAIN - rendering the full HTTPS vhost."
        render_nginx_conf
    else
        write_bootstrap_nginx_conf
    fi
    run docker compose -f docker-compose.production.yml build \
        || die "Step 4 failed: 'docker compose build' did not succeed. Check the build output above."
    # Reclaim disk from the previous build's images/cache right after
    # the fresh build (step 4b). Never before the build, never by
    # stopping the stack.
    docker_cleanup_step
    run docker compose -f docker-compose.production.yml up -d db redis \
        || die "Step 4 failed: 'docker compose up -d db redis' did not succeed."
    wait_healthy autods-db 120 "Step 4 (db)"
    wait_healthy autods-redis 120 "Step 4 (redis)"
    info "Data plane is up (db + redis healthy)."
fi

# ---------------------------------------------------------------------------
# Step 5 - Django checks + migrations (one-shot service, never on start)
# ---------------------------------------------------------------------------
step "Step 5/10 - Django checks and migrations"

if [ "$DRY_RUN" = "1" ]; then
    info "Would run: docker compose -f docker-compose.production.yml run --rm api python manage.py check"
    info "Would run: docker compose -f docker-compose.production.yml run --rm migrate  (one-shot service; migrations never run on container start)"
else
    run docker compose -f docker-compose.production.yml run --rm api python manage.py check \
        || die "Step 5 failed: 'manage.py check' did not succeed. Fix the reported problem and re-run with --repair."
    run docker compose -f docker-compose.production.yml run --rm migrate \
        || die "Step 5 failed: 'migrate' did not succeed. The database schema is not ready; see the error above."
    info "Migrations applied."
fi

# ---------------------------------------------------------------------------
# Step 6 - Start the app (api, worker, beat, nginx), wait, smoke-check
# ---------------------------------------------------------------------------
step "Step 6/10 - Start api, worker, beat, nginx"

if [ "$DRY_RUN" = "1" ]; then
    info "Would run: docker compose -f docker-compose.production.yml up -d api worker beat nginx"
    info "Would wait up to 180s for autods-api to become healthy."
    info "Would smoke-check GET http://127.0.0.1:8000/api/v1/health inside the api container (docker compose exec api python -c urllib... with X-Forwarded-Proto: https, so the probe is not 301-redirected once SSL redirect is on)."
    info "On --repair only: would then restart api, worker, beat and re-check health, so the backend processes load the refreshed checkout (a change confined to the bind-mounted whmcs-module/ never changes the backend image, so 'up -d' alone does not recreate them)."
else
    run docker compose -f docker-compose.production.yml up -d api worker beat nginx \
        || die "Step 6 failed: 'docker compose up -d api worker beat nginx' did not succeed."
    wait_healthy autods-api 180 "Step 6 (api)"
    # Check the health endpoint from INSIDE the api container: nginx is
    # still serving the bootstrap conf at this point (step 8 replaces
    # it), so a check through nginx would answer 503 by design.
    docker compose -f docker-compose.production.yml exec -T api python -c "import urllib.request; req=urllib.request.Request('http://127.0.0.1:8000/api/v1/health', headers={'X-Forwarded-Proto': 'https'}); urllib.request.urlopen(req, timeout=5)" >/dev/null 2>&1 \
        || die "Step 6 failed: the backend health check did not answer at http://127.0.0.1:8000/api/v1/health inside the api container. Check: docker compose -f $COMPOSE_FILE logs api"
    info "Backend health OK (http://127.0.0.1:8000/api/v1/health inside autods-api)."
    # Repair only: restart the backend processes so they load the
    # refreshed checkout. Daphne and Celery load Python code ONCE at
    # process start, and 'docker compose up -d' above does NOT
    # recreate a container whose image did not change — and the
    # backend image build context is ./backend, so a change confined
    # to the bind-mounted whmcs-module/ (./whmcs-module:/app/whmcs-module:ro
    # in docker-compose.production.yml) never changes the image.
    # Without this restart the old Daphne keeps serving the old code
    # after --repair (seen live 2026-12-08: api "CREATED 3 hours
    # ago" while nginx was recreated, and the WHMCS IP-removal fix
    # had not taken effect). A restart is enough here: the processes
    # re-import the bind-mounted package at start. It is NOT a
    # recreate: no environment changes at this point (Step 8 recreates
    # api via 'up -d' when it flips the TLS flags), and no data plane
    # is touched — db/redis are never restarted and no volume is
    # touched. Fresh installs skip this: their containers were just
    # created from the fresh code.
    if [ "$REPAIR" -eq 1 ]; then
        info "Repair mode: restarting api, worker, beat so the backend processes load the refreshed checkout..."
        run docker compose -f docker-compose.production.yml restart api worker beat \
            || die "Step 6 failed: 'docker compose restart api worker beat' did not succeed. Check: docker compose -f $COMPOSE_FILE logs api worker beat"
        wait_healthy autods-api 180 "Step 6 (api after backend restart)"
        docker compose -f docker-compose.production.yml exec -T api python -c "import urllib.request; req=urllib.request.Request('http://127.0.0.1:8000/api/v1/health', headers={'X-Forwarded-Proto': 'https'}); urllib.request.urlopen(req, timeout=5)" >/dev/null 2>&1 \
            || die "Step 6 failed: the backend health check did not answer at http://127.0.0.1:8000/api/v1/health inside autods-api after the repair restart. Check: docker compose -f $COMPOSE_FILE logs api"
        info "Backend restarted on the refreshed checkout (api, worker, beat reloaded)."
    fi
fi

# ---------------------------------------------------------------------------
# Step 7 - First admin account (created once; repair keeps it)
# ---------------------------------------------------------------------------
step "Step 7/10 - First admin account"

if [ "$SKIP_ADMIN" -eq 1 ]; then
    info "Admin creation skipped (--skip-admin). Create it in the panel or via the shell (see the summary)."
elif [ "$REPAIR" -eq 1 ]; then
    info "Repair mode: admin account is kept as-is (not recreated)."
elif [ "$DRY_RUN" = "1" ]; then
    info "Would create the first admin ($ADMIN_EMAIL) via 'docker compose run --rm -T api python manage.py shell' if no admin with that email exists (credentials passed via environment, never on the command line)."
else
    info "First admin account ($ADMIN_EMAIL)."
    # The Admin model needs an explicit uuid (BINARY(16) NOT NULL, no DB
    # default), so createsuperuser cannot be used; mirror the API's
    # create path instead, with the uuid generated here. Credentials are
    # passed via environment variables, never interpolated into code and
    # never on the command line (where 'ps' would show them).
    ADMIN_USER="$(printf '%s' "$ADMIN_EMAIL" | cut -d@ -f1 | tr -c 'a-zA-Z0-9_' '_' | cut -c1-64)"
    [ -n "$ADMIN_USER" ] || ADMIN_USER="admin"
    AUTODS_INSTALL_ADMIN_EMAIL="$ADMIN_EMAIL" AUTODS_INSTALL_ADMIN_USER="$ADMIN_USER" AUTODS_INSTALL_ADMIN_PASSWORD="$ADMIN_PASSWORD" \
        docker compose -f docker-compose.production.yml run --rm -T \
        -e AUTODS_INSTALL_ADMIN_EMAIL -e AUTODS_INSTALL_ADMIN_USER -e AUTODS_INSTALL_ADMIN_PASSWORD \
        api python manage.py shell <<'PYEOF' \
        || die "Step 7 failed: the admin-creation shell did not succeed. Check: docker compose -f $COMPOSE_FILE logs api"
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
# The first admin must be a FULL super admin. Without a role the account
# has no permissions at all (settings.manage included), so in the default
# global animation scope nobody could ever edit the shared settings.
# Idempotent: safe when the admin already existed or the role exists.
# (Existing installs are healed by migration 0030 instead — Step 7 is
# skipped on --repair, so this snippet only covers fresh installs.)
from core.models_generated import AdminRoles, Permissions, RolePermissions, Roles
role, _ = Roles.objects.get_or_create(code="super_admin", defaults={"name_en": "Super Admin", "name_fa": "مدیر ارشد"})
for code in ("settings.manage", "services.read", "services.write",
             "policies.read", "policies.write",
             "usage.read", "usage.write", "usage.push",
             "nfsen.read", "nfsen.write",
             "templates.read", "templates.write", "templates.execute",
             "templates.dry_run", "templates.approve",
             "admins.manage", "admins.create", "admins.update", "admins.delete",
             "roles.read", "roles.write",
             "audit.read", "reports.read", "sessions.manage"):
    perm, _ = Permissions.objects.get_or_create(code=code, defaults={"description": code})
    RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)
for perm in Permissions.objects.all():
    RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)
admin = Admin.objects.get(email=email)
AdminRoles.objects.get_or_create(admin_id=admin, role_id=role)
print("admin is super_admin:", email)
PYEOF
    info "Admin step done (existing admin kept, new admin created only when missing)."
fi

# ---------------------------------------------------------------------------
# Step 8 - TLS, two-phase: bootstrap conf -> certbot -> full HTTPS vhost
# ---------------------------------------------------------------------------
step "Step 8/10 - TLS (Let's Encrypt)"

# HTTP-only fallback vhost: used when certbot fails, so the app still
# works over plain HTTP instead of answering 503 from the bootstrap
# conf. The static root is read from the template (same files the nginx
# image serves); the API/websocket proxies point at the api service.
write_http_fallback_nginx_conf() {
    local static_root=""
    # The template has two `root` lines: the ACME-challenge root
    # (/var/www/acme, inside a location block) and the SPA root
    # (/usr/share/nginx/html, server level). Exclude the ACME one so the
    # fallback vhost serves the frontend, not the challenge dir.
    static_root="$(grep -E '^[[:space:]]*root[[:space:]]+' "$TEMPLATE_FILE" 2>/dev/null | grep -v '/var/www/acme' | head -n 1 | sed 's/^[[:space:]]*root[[:space:]]*//; s/;[[:space:]]*$//' || true)"
    [ -n "$static_root" ] && [ "$static_root" != "/var/www/acme" ] || static_root="/usr/share/nginx/html"
    cat > "$RENDERED_CONF" <<EOF
# AutoDS HTTP-only vhost - written by install.sh because certbot failed.
# Re-run ./install.sh --repair once DNS is fixed to switch to HTTPS.
server {
    listen 80;
    server_name $DOMAIN;

    root $static_root;
    index index.html;
    client_max_body_size 1m;

    location /.well-known/acme-challenge/ {
        root /var/www/acme;
    }

    location /api/ {
        proxy_pass http://api:8000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 60s;
    }

    location /ws/ {
        proxy_pass http://api:8000;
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
}

if [ "$NO_SSL" = "1" ]; then
    if [ "$DRY_RUN" = "1" ]; then
        info "Would skip certbot (--no-ssl). With no certificate: write the HTTP-only fallback vhost and reload nginx. With an existing certificate: keep the HTTPS vhost."
    elif [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
        # --no-ssl means "do not run certbot"; it must not tear down a
        # working HTTPS vhost on a repair run.
        info "TLS skipped (--no-ssl), but a certificate already exists for $DOMAIN - keeping the HTTPS vhost."
        SITE_URL="https://$DOMAIN"
        API_URL="$SITE_URL/api/v1"
        HTTPS_OK=1
        set_env_var AUTODS_SECURE_SSL_REDIRECT "1" "$ENV_FILE"
        set_env_var AUTODS_HSTS_SECONDS "31536000" "$ENV_FILE"
        run docker compose -f docker-compose.production.yml up -d api \
            || die "Step 8 failed: could not recreate the api container with the TLS flags."
        wait_healthy autods-api 120 "Step 8 (api after TLS)"
    else
        info "TLS skipped (--no-ssl): plain HTTP. Replacing the bootstrap conf with the HTTP-only app vhost."
        write_http_fallback_nginx_conf
        docker exec autods-nginx nginx -t \
            || die "Step 8 failed: 'nginx -t' rejected the HTTP fallback vhost. The file is $RENDERED_CONF."
        docker exec autods-nginx nginx -s reload \
            || die "Step 8 failed: 'docker exec autods-nginx nginx -s reload' did not succeed."
        info "HTTP-only vhost is live."
    fi
elif [ "$DRY_RUN" = "1" ]; then
    info "Would write the certbot renewal deploy-hook /etc/letsencrypt/renewal-hooks/deploy/autods-nginx-reload.sh (reloads autods-nginx after renewal)."
    info "Would run: certbot certonly --webroot -w $ACME_DIR -d $DOMAIN --non-interactive --agree-tos -m $ADMIN_EMAIL"
    info "On success: render the full vhost from $TEMPLATE_FILE, flip AUTODS_SECURE_SSL_REDIRECT=1 and AUTODS_HSTS_SECONDS=31536000 in .env, recreate the api container, reload nginx."
    info "On failure: keep HTTP-only (fallback vhost), warn, and print the one-command fix."
    HTTPS_OK=1
else
    # Renewal deploy-hook: reload the nginx container after certbot
    # renews a certificate. Guarded: does nothing when the container
    # is not running (e.g. the stack is down during renewal).
    run mkdir -p /etc/letsencrypt/renewal-hooks/deploy \
        || die "Step 8 failed: could not create /etc/letsencrypt/renewal-hooks/deploy."
    cat > /etc/letsencrypt/renewal-hooks/deploy/autods-nginx-reload.sh <<'EOF'
#!/usr/bin/env bash
# AutoDS: reload the nginx container after certbot renews a certificate.
if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx 'autods-nginx'; then
    docker exec autods-nginx nginx -s reload
fi
EOF
    chmod +x /etc/letsencrypt/renewal-hooks/deploy/autods-nginx-reload.sh \
        || die "Step 8 failed: could not chmod +x the renewal deploy-hook."
    info "Requesting a Let's Encrypt certificate for $DOMAIN (webroot: $ACME_DIR)..."
    if certbot certonly --webroot -w "$ACME_DIR" -d "$DOMAIN" --non-interactive --agree-tos -m "$ADMIN_EMAIL" 2>&1 | tee /tmp/autods-certbot.log; then
        HTTPS_OK=1
        info "Certificate obtained for $DOMAIN."
        # render_nginx_conf was defined in step 4 (real runs only).
        render_nginx_conf
        docker exec autods-nginx nginx -t \
            || die "Step 8 failed: 'nginx -t' rejected the rendered HTTPS vhost. The file is $RENDERED_CONF."
        set_env_var AUTODS_SECURE_SSL_REDIRECT "1" "$ENV_FILE"
        set_env_var AUTODS_HSTS_SECONDS "31536000" "$ENV_FILE"
        docker exec autods-nginx nginx -s reload \
            || die "Step 8 failed: 'docker exec autods-nginx nginx -s reload' did not succeed."
        # Recreate (not just restart) the api container: 'docker compose
        # restart' keeps the old container and its stale environment,
        # so only a recreate picks up the flipped SSL/HSTS flags.
        run docker compose -f docker-compose.production.yml up -d api \
            || die "Step 8 failed: could not recreate the api container with the new TLS flags."
        wait_healthy autods-api 120 "Step 8 (api after TLS)"
        info "HTTPS enabled for $DOMAIN."
    else
        # Certbot failure is usually DNS/NAT (the domain must resolve to
        # this server and port 80 must reach it). Do NOT fail the whole
        # install: the app works over HTTP, and HTTPS can be enabled with
        # one command once DNS/NAT is fixed.
        warn "certbot failed (see /tmp/autods-certbot.log). The app stays up over HTTP for now."
        warn "Check that $DOMAIN resolves to this server and port 80 reaches it, then run: sudo certbot certonly --webroot -w $ACME_DIR -d $DOMAIN --non-interactive --agree-tos -m $ADMIN_EMAIL"
        warn "Then re-run ./install.sh --repair to switch the vhost to HTTPS."
        if [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
            warn "A previous certificate for $DOMAIN still exists; keeping the HTTPS vhost as-is."
        else
            write_http_fallback_nginx_conf
            if docker exec autods-nginx nginx -t && docker exec autods-nginx nginx -s reload; then
                info "HTTP-only fallback vhost is live."
            else
                warn "Could not reload nginx with the HTTP fallback vhost; the bootstrap conf (503 'installing') is still serving. Check: docker compose -f $COMPOSE_FILE logs nginx"
            fi
        fi
    fi
fi

# ---------------------------------------------------------------------------
# Step 9 - systemd unit, firewall, marker file
# ---------------------------------------------------------------------------
step "Step 9/10 - systemd unit, firewall, marker file"

DOCKER_BIN="$(command -v docker 2>/dev/null || echo /usr/bin/docker)"
if [ "$DRY_RUN" = "1" ]; then
    info "Would write /etc/systemd/system/autods-docker.service (Type=oneshot, RemainAfterExit=yes; ExecStart=$DOCKER_BIN compose -f $COMPOSE_FILE up -d)."
    info "Would run: systemctl daemon-reload && systemctl enable autods-docker && systemctl start autods-docker"
    info "Would open 80/tcp + 443/tcp in firewalld (permanent, only if firewalld is running)."
    info "Would write marker file $INSTALL_DIR/.installed (version + date + branch + domain + mode=docker)."
else
    cat > /etc/systemd/system/autods-docker.service <<EOF
# AutoDS (Docker) - generated by install.sh. Do not edit by hand;
# re-run ./install.sh --repair to regenerate.
[Unit]
Description=AutoDS (Docker Compose stack)
After=docker.service network-online.target
Wants=network-online.target
Requires=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=$INSTALL_DIR
ExecStart=$DOCKER_BIN compose -f $COMPOSE_FILE up -d
ExecStop=$DOCKER_BIN compose -f $COMPOSE_FILE down

[Install]
WantedBy=multi-user.target
EOF
    run systemctl daemon-reload \
        || die "Step 9 failed: 'systemctl daemon-reload' did not succeed."
    run systemctl enable autods-docker \
        || die "Step 9 failed: 'systemctl enable autods-docker' did not succeed."
    # Start it now: ExecStart is an idempotent 'up -d', and starting
    # proves the unit works instead of failing at the next boot.
    run systemctl start autods-docker \
        || die "Step 9 failed: 'systemctl start autods-docker' did not succeed. Check: sudo systemctl status autods-docker"
    info "systemd unit autods-docker installed, enabled and started."
fi

# Firewall: open 80/443 only when firewalld is actually running.
if [ "$DRY_RUN" = "1" ]; then
    info "Would open 80/tcp + 443/tcp in firewalld (permanent, only if firewalld is running)."
elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
    FW_RELOAD=0
    for port in 80 443; do
        if firewall-cmd --permanent --query-port="${port}/tcp" >/dev/null 2>&1; then
            info "firewalld already allows ${port}/tcp - skipping."
        else
            firewall-cmd --permanent --add-port="${port}/tcp" >/dev/null 2>&1 \
                || warn "Could not open ${port}/tcp in firewalld (continuing; open it by hand if the site is unreachable)."
            FW_RELOAD=1
        fi
    done
    if [ "$FW_RELOAD" -eq 1 ]; then
        firewall-cmd --reload >/dev/null 2>&1 || warn "firewalld reload failed; the new ports may not be active until the next reload."
        info "firewalld: opened 80/tcp + 443/tcp."
    fi
else
    info "firewalld not running - skipping firewall changes (open 80/443 yourself if you use another firewall)."
fi

# Marker file: proves an install exists (used by the re-run guard).
if [ "$DRY_RUN" = "1" ]; then
    info "Would write marker file $INSTALL_DIR/.installed (version + date + branch + domain + mode=docker)."
else
    {
        printf 'version=%s\n' "$APP_VERSION"
        printf 'installed=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
        printf 'branch=%s\n' "$BRANCH"
        printf 'domain=%s\n' "$DOMAIN"
        printf 'mode=docker\n'
    } > "$INSTALL_DIR/.installed" \
        || die "Step 9 failed: could not write $INSTALL_DIR/.installed."
    info "Marker file written: $INSTALL_DIR/.installed"
fi

# ---------------------------------------------------------------------------
# Demo-data scrub (user, 2026-12-07): the installed checkout must contain
# NO demo data and NO mention of it. The canned-data layer
# (frontend/src/cannedData.ts) and its dedicated test exist only so the
# gh-pages demo can run without a backend; the Docker images never
# contain them (the frontend image ships only the built dist, the
# backend image excludes core/tests), but the /opt/autods checkout
# would still hold the files. Remove them here, AFTER the only build
# in this script (Step 4) — nothing after this point reads them.
# Safe on re-run: every later build is preceded by Step 2's
# `git reset --hard origin/$BRANCH`, which restores the files before
# the next build; a plain re-run without --repair dies at the
# .installed guard before reaching any build.
# ---------------------------------------------------------------------------
if [ "$DRY_RUN" = "1" ]; then
    info "Would remove demo-only files from the installed checkout: frontend/src/cannedData.ts frontend/src/__tests__/lang-demo-data.test.tsx"
else
    rm -f "$INSTALL_DIR/frontend/src/cannedData.ts" \
          "$INSTALL_DIR/frontend/src/__tests__/lang-demo-data.test.tsx"
    info "Demo-only files removed from the installed checkout (the gh-pages demo still builds from the GitHub repo, which keeps them)."
fi

# ---------------------------------------------------------------------------
# Step 10 - Smoke checks + summary
# ---------------------------------------------------------------------------
step "Step 10/10 - Smoke checks + summary"

if [ "$DRY_RUN" = "1" ]; then
    info "Would check all 6 containers (autods-db, autods-redis, autods-api, autods-worker, autods-beat, autods-nginx) are running."
    info "Would check GET http://127.0.0.1/api/v1/health and GET $SITE_URL/ ."
else
    for svc in db redis api worker beat nginx; do
        container_running "autods-$svc" \
            || die "Step 10 failed: container autods-$svc is not running. Check: docker compose -f $COMPOSE_FILE logs $svc"
    done
    info "All 6 containers are running."
    sleep 2
    curl -fsS "http://127.0.0.1/api/v1/health" -o /dev/null 2>/dev/null \
        || die "Step 10 failed: the backend health check did not answer at http://127.0.0.1/api/v1/health. Check: docker compose -f $COMPOSE_FILE logs api nginx"
    info "Backend health OK (http://127.0.0.1/api/v1/health via nginx)."
    curl -fsS "$SITE_URL/" -o /dev/null 2>&1 \
        || warn "The site root $SITE_URL/ did not answer 200 (backend is up; check Nginx/DNS). Try: curl -I $SITE_URL/"
    info "Smoke checks passed."
fi

# ---------------------------------------------------------------------------
# Summary - URLs and the admin email only. NEVER a password or SECRET_KEY.
# ---------------------------------------------------------------------------
printf '\n========================================\n'
printf ' AutoDS (Docker) installed successfully\n'
printf '========================================\n'
printf ' Frontend:  %s\n' "$SITE_URL"
printf ' API:       %s\n' "$API_URL"
if [ "$REPAIR" -eq 1 ]; then
    printf ' Admin login: unchanged (repair kept the existing admin account).\n'
elif [ "$SKIP_ADMIN" -eq 1 ]; then
    printf ' Admin login: not created (--skip-admin). Create it via the shell (see Step 7).\n'
else
    printf ' Admin login email: %s\n' "$ADMIN_EMAIL"
    printf ' (Use the admin password you chose during setup. Passwords are never printed.)\n'
fi
printf ' Stack status:  docker compose -f %s ps\n' "$COMPOSE_FILE"
printf ' Stack logs:    docker compose -f %s logs -f api\n' "$COMPOSE_FILE"
printf ' Service:       sudo systemctl status autods-docker\n'
printf ' Database: MySQL 9 runs inside autods-db (internal network only, no published host port).\n'
if { [ "$NO_SSL" = "1" ] || [ "$HTTPS_OK" -eq 0 ]; } && [ "$DRY_RUN" != "1" ]; then
    printf ' Note: plain HTTP is in use. Once %s resolves to this server, run:\n' "$DOMAIN"
    printf '   sudo certbot certonly --webroot -w %s -d %s --non-interactive --agree-tos -m %s\n' "$ACME_DIR" "$DOMAIN" "$ADMIN_EMAIL"
    printf '   then re-run ./install.sh --repair to switch the vhost to HTTPS.\n'
fi
printf ' To refresh this install later (keeps database + secrets): ./install.sh --repair\n'
printf ' To uninstall (removes containers AND data volumes): docker compose -f %s down -v\n' "$COMPOSE_FILE"
printf '   (then remove %s and /etc/systemd/system/autods-docker.service; see README.md for details.)\n' "$INSTALL_DIR"
printf ' Live integrations (WHMCS / NfSen / router SSH) are configured in the admin panel after install; the app shows empty data until then.\n'
