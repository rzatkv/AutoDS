"""Social login + captcha helpers (2026-11-30 fix round, GAP 1 + GAP 2).

Mirrors LicenseManagerPro v3.0.14 (services/social_auth.py) and v3.0
(services/captcha.py) where it fits, adapted to AutoDS/Django:

* Telegram Login Widget: HMAC-SHA256 check per
  https://core.telegram.org/widgets/login#checking-authorization,
  auth_date older than 24h rejected. Login matches by provider ID ONLY
  (the Telegram user id stored as the ConnectedAccount handle) — no
  email/username fallback, exactly like LMP.
* Google: authorization-code exchange via urllib (stdlib only — AutoDS
  has no httpx dependency), then userinfo; login matches by the Google
  ``sub`` stored as the ConnectedAccount handle. ``exchange_google_code``
  is the monkeypatch point for tests (like LMP's create_google_client).
* Custom captcha: math / text / reverse challenges, generated and
  verified SERVER-SIDE, fully offline. Single-use, 5-minute TTL, kept
  in-memory like LMP (per-process; a challenge is cheap to re-issue).
* reCAPTCHA v2/v3: verified against Google's siteverify API; a network
  failure fails CLOSED (no login). ``verify_recaptcha`` is the
  monkeypatch point for tests.

Secrets are never returned: the public-config helpers expose only
enabled flags, bot username / client id / site key and *_configured
booleans. All credential reads go through the existing
SocialLoginSettings / CaptchaSettings singletons (encrypted at rest via
core.crypto); nothing is hardcoded here.
"""
import hashlib
import hmac
import json
import secrets
import string
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

TELEGRAM_AUTH_MAX_AGE_SECONDS = 24 * 60 * 60
CHALLENGE_TTL_SECONDS = 300
RECAPTCHA_VERIFY_URL = "https://www.google.com/recaptcha/api/siteverify"
RECAPTCHA_TIMEOUT_SECONDS = 10
RECAPTCHA_V3_THRESHOLD = 0.5

CUSTOM_MODELS = ("math", "text", "reverse")
_TEXT_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no 0/O/1/I/l

_challenges = {}
_challenges_lock = threading.Lock()


# ---------------------------------------------------------------------------
# Telegram
# ---------------------------------------------------------------------------

def verify_telegram_auth(data, bot_token):
    """Verify Telegram Login Widget data. Returns the verified fields
    (without ``hash``). Raises ValueError with a clear message on any
    failure."""
    if not bot_token:
        raise ValueError("Telegram login is not configured")
    fields = dict(data or {})
    received_hash = fields.pop("hash", None)
    if not received_hash:
        raise ValueError("Missing Telegram auth hash")
    auth_date = fields.get("auth_date")
    if auth_date is None:
        raise ValueError("Missing Telegram auth date")
    try:
        auth_date = int(auth_date)
    except (TypeError, ValueError):
        raise ValueError("Invalid Telegram auth date") from None
    if time.time() - auth_date > TELEGRAM_AUTH_MAX_AGE_SECONDS:
        raise ValueError("Telegram auth data is too old")
    check_string = "\n".join(f"{key}={fields[key]}" for key in sorted(fields))
    secret_key = hashlib.sha256(bot_token.encode("utf-8")).digest()
    expected = hmac.new(
        secret_key, check_string.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    if not hmac.compare_digest(expected, str(received_hash).lower()):
        raise ValueError("Invalid Telegram auth hash")
    return fields


# ---------------------------------------------------------------------------
# Google
# ---------------------------------------------------------------------------

def exchange_google_code(code, client_id, client_secret, redirect_uri):
    """Exchange a Google authorization code for the userinfo dict (with
    the ``sub`` claim). Transport failure raises ValueError saying
    Google is unreachable; a non-200 response raises ValueError with
    the provider's message."""
    token_body = urllib.parse.urlencode({
        "grant_type": "authorization_code",
        "code": code,
        "client_id": client_id,
        "client_secret": client_secret,
        "redirect_uri": redirect_uri,
    }).encode("utf-8")
    try:
        req = urllib.request.Request(
            "https://oauth2.googleapis.com/token", data=token_body,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            token_resp = json.loads(resp.read().decode("utf-8") or "{}")
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise ValueError("Google is unreachable from this server") from exc
    access_token = token_resp.get("access_token") if isinstance(token_resp, dict) else None
    if not access_token:
        detail = ""
        if isinstance(token_resp, dict):
            detail = token_resp.get("error_description") or token_resp.get("error") or ""
        raise ValueError(
            f"Google login failed: {detail}" if detail else "Google did not return an access token"
        )
    try:
        req = urllib.request.Request(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            info = json.loads(resp.read().decode("utf-8") or "{}")
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise ValueError("Google is unreachable from this server") from exc
    if not isinstance(info, dict) or not info.get("sub"):
        raise ValueError("Google did not return a user id")
    return info


def verify_google_id_token(id_token, client_id):
    """Verify a Google Identity Services ID token via tokeninfo:
    the token must be valid, issued for this client (``aud``) and
    carry a ``sub``. Transport failure raises ValueError (fail
    closed). The monkeypatch point for tests."""
    url = "https://oauth2.googleapis.com/tokeninfo?id_token=" + urllib.parse.quote(id_token)
    try:
        req = urllib.request.Request(url)
        with urllib.request.urlopen(req, timeout=10) as resp:
            info = json.loads(resp.read().decode("utf-8") or "{}")
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise ValueError("Google is unreachable from this server") from exc
    if not isinstance(info, dict) or info.get("aud") != client_id or not info.get("sub"):
        raise ValueError("Google login failed: invalid ID token")
    return info


# ---------------------------------------------------------------------------
# GitHub
# ---------------------------------------------------------------------------

GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token"
GITHUB_USER_URL = "https://api.github.com/user"
GITHUB_EMAILS_URL = "https://api.github.com/user/emails"


def exchange_github_code(code, client_id, client_secret, redirect_uri):
    """Exchange a GitHub authorization code for (user dict, primary
    verified email | None) — LMP's social_auth.exchange_github_code,
    re-implemented on urllib like exchange_google_code above. The email
    is fetched but NEVER used for matching — login matches by GitHub
    user id only. Transport failure raises ValueError saying GitHub is
    unreachable; a non-200 response raises ValueError with the
    provider's message. The monkeypatch point for tests."""
    token_body = urllib.parse.urlencode({
        "client_id": client_id,
        "client_secret": client_secret,
        "code": code,
        "redirect_uri": redirect_uri,
    }).encode("utf-8")
    try:
        req = urllib.request.Request(
            GITHUB_TOKEN_URL, data=token_body,
            headers={
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
            },
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            token_resp = json.loads(resp.read().decode("utf-8") or "{}")
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise ValueError("GitHub is unreachable from this server") from exc
    access_token = token_resp.get("access_token") if isinstance(token_resp, dict) else None
    if not access_token:
        detail = ""
        if isinstance(token_resp, dict):
            detail = token_resp.get("error_description") or token_resp.get("error") or ""
        raise ValueError(
            f"GitHub login failed: {detail}" if detail else "GitHub did not return an access token"
        )
    headers = {"Authorization": f"Bearer {access_token}", "Accept": "application/vnd.github+json"}
    try:
        req = urllib.request.Request(GITHUB_USER_URL, headers=headers)
        with urllib.request.urlopen(req, timeout=10) as resp:
            user = json.loads(resp.read().decode("utf-8") or "{}")
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise ValueError("GitHub is unreachable from this server") from exc
    if not isinstance(user, dict) or user.get("id") is None:
        raise ValueError("GitHub did not return a user id")
    email = None
    try:
        req = urllib.request.Request(GITHUB_EMAILS_URL, headers=headers)
        with urllib.request.urlopen(req, timeout=10) as resp:
            emails = json.loads(resp.read().decode("utf-8") or "[]")
    except (urllib.error.URLError, OSError, ValueError):
        emails = None
    if isinstance(emails, list):
        for entry in emails:
            if isinstance(entry, dict) and entry.get("primary") and entry.get("verified"):
                email = entry.get("email")
                break
    return user, email


# ---------------------------------------------------------------------------
# Custom captcha (offline)
# ---------------------------------------------------------------------------

def _new_challenge(model):
    if model == "text":
        answer = "".join(secrets.choice(_TEXT_ALPHABET) for _ in range(5))
        question = f"Type this code: {answer}"
    elif model == "reverse":
        digits = "".join(secrets.choice(string.digits) for _ in range(4))
        answer = digits[::-1]
        question = f"Type this number in reverse: {digits}"
    else:  # math (default)
        a, b = secrets.randbelow(9) + 1, secrets.randbelow(9) + 1
        if secrets.randbelow(2):
            answer, question = str(a + b), f"{a} + {b} = ?"
        else:
            hi, lo = max(a, b), min(a, b)
            answer, question = str(hi - lo), f"{hi} - {lo} = ?"
    return question, answer


def issue_challenge(model="math"):
    """Mint one single-use custom challenge. Returns the public dict
    (challenge_id + question + model); the answer never leaves the
    server."""
    if model not in CUSTOM_MODELS:
        model = "math"
    question, answer = _new_challenge(model)
    challenge_id = secrets.token_urlsafe(24)
    with _challenges_lock:
        _challenges[challenge_id] = (answer, time.time() + CHALLENGE_TTL_SECONDS)
    return {"challenge_id": challenge_id, "question": question, "model": model}


def verify_custom_challenge(challenge_id, answer):
    """Consume one challenge. Returns True only for the exact stored
    answer inside the TTL; missing/expired/wrong answers are False
    (and the challenge is consumed either way)."""
    if not challenge_id:
        return False
    with _challenges_lock:
        entry = _challenges.pop(challenge_id, None)
    if entry is None:
        return False
    expected, expires_at = entry
    if time.time() > expires_at:
        return False
    return hmac.compare_digest(str(answer or "").strip(), expected)


def reset_challenges():
    """Tests only: drop all outstanding challenges."""
    with _challenges_lock:
        _challenges.clear()


# ---------------------------------------------------------------------------
# reCAPTCHA
# ---------------------------------------------------------------------------

def verify_recaptcha(secret, token, remote_ip=None):
    """Verify a reCAPTCHA token against siteverify. Returns the parsed
    response dict. Any transport failure raises ValueError (fail closed
    — the caller must refuse the login)."""
    body = urllib.parse.urlencode({
        "secret": secret,
        "response": token,
        **({"remoteip": remote_ip} if remote_ip else {}),
    }).encode("utf-8")
    try:
        req = urllib.request.Request(
            RECAPTCHA_VERIFY_URL, data=body,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        with urllib.request.urlopen(req, timeout=RECAPTCHA_TIMEOUT_SECONDS) as resp:
            return json.loads(resp.read().decode("utf-8") or "{}")
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise ValueError("reCAPTCHA verification is unavailable") from exc


# ---------------------------------------------------------------------------
# Public config + login-time enforcement (server is the authority)
# ---------------------------------------------------------------------------

def _singleton(model):
    return model.objects.get_or_create(id=1)[0]


def public_social_config():
    """What the login page may know: which providers are enabled and
    the public identifiers — never any secret."""
    from core.models import SocialLoginSettings

    cfg = _singleton(SocialLoginSettings)
    return {
        "telegram_enabled": bool(cfg.telegram_enabled) and bool(cfg.telegram_bot_username),
        "telegram_bot_username": cfg.telegram_bot_username or "",
        "telegram_configured": bool(cfg.telegram_enabled)
        and bool(cfg.telegram_bot_username) and bool(cfg.telegram_bot_token_enc),
        "google_enabled": bool(cfg.google_enabled) and bool(cfg.google_client_id),
        "google_client_id": cfg.google_client_id or "",
        "google_configured": bool(cfg.google_enabled)
        and bool(cfg.google_client_id) and bool(cfg.google_client_secret_enc),
        "github_enabled": bool(cfg.github_enabled) and bool(cfg.github_client_id),
        "github_client_id": cfg.github_client_id or "",
        "github_configured": bool(cfg.github_enabled)
        and bool(cfg.github_client_id) and bool(cfg.github_client_secret_enc),
    }


def public_captcha_config():
    """What the login page may know: enabled/provider/site key/custom
    models — never the secret."""
    from core.models import CaptchaSettings

    cfg = _singleton(CaptchaSettings)
    enabled = bool(cfg.enabled) and cfg.provider != "off"
    return {
        "enabled": enabled,
        "provider": cfg.provider if enabled else "off",
        "site_key": cfg.recaptcha_site_key or "",
        "secret_configured": bool(cfg.recaptcha_secret_enc),
        "custom_models": list(cfg.custom_models or []),
    }


def captcha_error_for_login(data):
    """Return an error string when the login must be refused for a
    missing/failed captcha, else None. The login view calls this
    BEFORE checking the password, so a bot cannot probe credentials
    without passing the challenge. When captcha is disabled this
    always returns None."""
    from core.crypto import decrypt
    from core.models import CaptchaSettings

    cfg = _singleton(CaptchaSettings)
    if not cfg.enabled or cfg.provider == "off":
        return None
    data = data or {}
    if cfg.provider == "custom":
        model = (cfg.custom_models or ["math"])[0]
        if model not in CUSTOM_MODELS:
            model = "math"
        if not data.get("captcha_challenge_id") or data.get("captcha_answer") in (None, ""):
            return "captcha required"
        if not verify_custom_challenge(data.get("captcha_challenge_id"), data.get("captcha_answer")):
            return "captcha failed"
        return None
    if cfg.provider in ("recaptcha_v2", "recaptcha_v3"):
        token = (data.get("captcha_token") or "").strip()
        if not token:
            return "captcha required"
        if not cfg.recaptcha_secret_enc:
            return "captcha is not configured"
        try:
            secret = decrypt(bytes(cfg.recaptcha_secret_enc)).decode("utf-8")
            result = verify_recaptcha(secret, token)
        except ValueError:
            return "captcha verification failed"
        if not result.get("success"):
            return "captcha failed"
        if cfg.provider == "recaptcha_v3":
            try:
                score = float(result.get("score", 0))
            except (TypeError, ValueError):
                score = 0
            if score < RECAPTCHA_V3_THRESHOLD:
                return "captcha failed"
        return None
    return "captcha is not configured"
