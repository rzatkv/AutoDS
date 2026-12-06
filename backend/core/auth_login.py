"""Login flow: verification, lockout, audit, rate limits.

Rules (08-security-design and 09):
  * login identifier: username OR email
  * Argon2id verify
  * brute force: AUTODS_LOGIN_MAX_FAILURES / AUTODS_LOGIN_LOCK_SECONDS are
    only the SEED defaults — the live policy is the SecuritySettings
    singleton (id=1), admin-configurable in Settings (max_failures,
    lock_minutes). N failures inside the window (lock_minutes) from one
    IP bans that IP for lock_minutes, and N failures for one account
    locks that account for the same window; a banned IP gets 429, a
    locked account 423.
  * every attempt (success/failure with reason) written to login_attempts and
    audit_logs (success/failure only; never the password, never the TOTP code)
  * if totp_enabled, login returns a short-lived "pending" session that ONLY
    accepts the 2FA verify call; full session is issued after TOTP passes
"""
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from core.auth_session import generate_token, hash_token, make_expiry
from core.models import Admin, IpBan, SecuritySettings
from core.models_generated import AdminSessions, AuditLogs, LoginAttempts


def get_security_settings():
    """Admin-configurable brute-force policy (singleton id=1), seeded from
    the AUTODS_LOGIN_* env defaults on first read."""
    defaults = {
        "max_failures": int(_cfg("AUTODS_LOGIN_MAX_FAILURES", 5)),
        "lock_minutes": max(1, int(_cfg("AUTODS_LOGIN_LOCK_SECONDS", 900)) // 60),
    }
    obj, _ = SecuritySettings.objects.get_or_create(id=1, defaults=defaults)
    return obj


def is_ip_banned(ip) -> bool:
    if not ip:
        return False
    return IpBan.objects.filter(ip=ip[:45], banned_until__gt=timezone.now()).exists()


def ban_ip(ip, identifier=None, reason="brute_force", actor_id=None, minutes=None):
    """Ban an IP for `minutes` (default: the configured lock duration).
    Refreshes an existing ban instead of duplicating it."""
    if not ip:
        return None
    cfg = get_security_settings()
    until = timezone.now() + timedelta(
        minutes=minutes if minutes is not None else cfg.lock_minutes
    )
    ban, _ = IpBan.objects.update_or_create(
        ip=ip[:45],
        defaults={
            "banned_until": until,
            "reason": reason[:40],
            "identifier": (identifier or "")[:64] or None,
            "created_by_id": actor_id,
        },
    )
    AuditLogs.objects.create(
        actor_type="admin", actor_id=actor_id, action="auth.ip_banned",
        object_type="ip_ban", object_id=ip[:45], ip=_ip_bytes(ip),
    )
    return ban


def _failures_in_window(ip=None, identifier=None, window_start=None):
    qs = LoginAttempts.objects.filter(created_at__gte=window_start, success=False)
    if ip is not None:
        qs = qs.filter(ip=_ip_bytes(ip))
    if identifier is not None:
        qs = qs.filter(username=(identifier or "")[:64])
    return qs.count()


def _maybe_ban(ip, identifier, actor_id=None):
    """After a recorded failure: ban the IP when its failure count in the
    window reaches the threshold; audit when the account itself does."""
    cfg = get_security_settings()
    window_start = timezone.now() - timedelta(minutes=cfg.lock_minutes)
    if ip and _failures_in_window(ip=ip, window_start=window_start) >= cfg.max_failures:
        ban_ip(ip, identifier=identifier, reason="brute_force", actor_id=actor_id,
               minutes=cfg.lock_minutes)
    if identifier and _failures_in_window(
        identifier=identifier, window_start=window_start
    ) >= cfg.max_failures:
        AuditLogs.objects.create(
            actor_type="admin", actor_id=actor_id, action="auth.account_locked",
            object_type="admin", object_id=str(actor_id) if actor_id else "",
            ip=_ip_bytes(ip),
        )


def record_auth_failure(ip, identifier, reason, actor_id=None):
    """Record one failed auth attempt (2FA code, reset token, password
    change, ...) in login_attempts and apply the brute-force thresholds.
    Callers audit their own specific action separately."""
    LoginAttempts.objects.create(
        username=(identifier or "")[:64], ip=_ip_bytes(ip), success=False,
        reason=reason[:40],
    )
    _maybe_ban(ip, identifier, actor_id)


def check_bruteforce(ip, identifier=None):
    """'banned' if the IP is banned, 'locked' if the account hit the
    threshold inside the window, else None. Used by every auth endpoint."""
    if is_ip_banned(ip):
        return "banned"
    if identifier:
        cfg = get_security_settings()
        window_start = timezone.now() - timedelta(minutes=cfg.lock_minutes)
        if _failures_in_window(identifier=identifier, window_start=window_start) >= cfg.max_failures:
            return "locked"
    return None


def _cfg(name, default):
    return getattr(settings, name, default)


def _client_ip(request):
    # Never trust a client-supplied X-Forwarded-For unless an explicit trusted
    # reverse proxy is configured (docs/08 §3, §10).
    if getattr(settings, "AUTODS_TRUST_X_FORWARDED_FOR", False):
        fwd = request.META.get("HTTP_X_FORWARDED_FOR", "")
        if fwd:
            return fwd.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR", "") or None


def _audit(actor, action, ip, request_id=None, object_type="admin", object_id=None):
    AuditLogs.objects.create(
        actor_type="admin",
        actor_id=None,  # set by caller when admin exists
        action=action,
        object_type=object_type,
        object_id=str(object_id) if object_id is not None else "",
        ip=_ip_bytes(ip),
        request_id=request_id,
    )


def login_attempt(identifier, password, request):
    """Attempt login. Returns (status, admin_or_None, detail).

    status: "ok" | "pending_2fa" | "invalid" | "locked" | "banned"
    """
    ip = _client_ip(request)
    now = timezone.now()
    ident = (identifier or "").strip()
    cfg = get_security_settings()
    window_start = now - timedelta(minutes=cfg.lock_minutes)

    # IP ban first: a banned IP gets 429, no credential check at all.
    if is_ip_banned(ip):
        _record(ident, ip, False, "banned", now)
        return "banned", None, "too many failed attempts; try later"

    # account lockout (username inside the window)
    recent_fail = LoginAttempts.objects.filter(
        created_at__gte=window_start, success=False, username=ident[:64],
    )
    if recent_fail.count() >= cfg.max_failures:
        _record(ident, ip, False, "locked", now)
        return "locked", None, "account temporarily locked; try later"

    admin = (
        Admin.objects.filter(username=ident).first()
        or Admin.objects.filter(email__iexact=ident).first()
    )
    if admin is None or not admin.is_active or admin.deleted_at is not None:
        _record(ident, ip, False, "no_such_user", now)
        _maybe_ban(ip, ident)
        return "invalid", None, "invalid credentials"

    if not admin.check_password(password):
        _record(ident, ip, False, "bad_password", now, actor_id=admin.id)
        _maybe_ban(ip, ident, actor_id=admin.id)
        # re-check lockout threshold right after this failure
        if LoginAttempts.objects.filter(created_at__gte=window_start, success=False, username=ident[:64]).count() >= cfg.max_failures:
            return "locked", None, "account temporarily locked; try later"
        return "invalid", None, "invalid credentials"

    # password ok
    if admin.totp_enabled:
        # pending session: short absolute life, NOT a full session
        token = generate_token()
        AdminSessions.objects.create(
            admin_id=admin,
            token_hash=hash_token(token),
            ip=_ip_bytes(ip),
            user_agent=(request.META.get("HTTP_USER_AGENT") or "")[:255],
            expires_at=now + timedelta(minutes=5),
        )
        _record(ident, ip, True, "password_ok_2fa_pending", now, actor_id=admin.id)
        return "pending_2fa", admin, token

    token = issue_full_session(admin, request)
    _record(ident, ip, True, "login_ok", now, actor_id=admin.id)
    admin.last_login_at = now
    admin.save(update_fields=["last_login_at"])
    return "ok", admin, token


def models_q_identifier(ident, ip):
    from django.db.models import Q

    return Q(username__iexact=ident) | Q(ip=_ip_bytes(ip))


def issue_full_session(admin, request) -> str:
    ip = _client_ip(request)
    token = generate_token()
    idle_deadline, absolute_deadline = make_expiry()
    now = timezone.now()
    AdminSessions.objects.create(
        admin_id=admin,
        token_hash=hash_token(token),
        ip=_ip_bytes(ip),
        user_agent=(request.META.get("HTTP_USER_AGENT") or "")[:255],
        expires_at=absolute_deadline,
        # Round 18: a full session is born active; the pending-2FA rows
        # created elsewhere deliberately leave this NULL, which is how
        # the sessions list tells full sessions apart from pending ones.
        last_active_at=now,
    )
    return token


def _ip_bytes(ip):
    if not ip:
        return b""
    import socket as _s

    try:
        return _s.inet_pton(_s.AF_INET, ip)
    except OSError:
        pass
    try:
        return _s.inet_pton(_s.AF_INET6, ip)
    except OSError:
        return b""


def _record(ident, ip, success, reason, now, actor_id=None):
    LoginAttempts.objects.create(
        username=ident[:64], ip=_ip_bytes(ip), success=success, reason=reason[:40],
    )
    action = "auth.login.success" if success else "auth.login.failure"
    a = AuditLogs(
        actor_type="admin", actor_id=actor_id, action=action,
        object_type="admin", object_id=str(actor_id) if actor_id else "",
        ip=_ip_bytes(ip), created_at=now,
    )
    a.save()
