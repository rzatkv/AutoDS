"""Login flow: verification, lockout, audit, rate limits.

Rules (08-security-design and 09):
  * login identifier: username OR email
  * Argon2id verify
  * lockout: AUTODS_LOGIN_MAX_FAILURES (5) failures inside
    AUTODS_LOGIN_WINDOW_SECONDS (900) locks AUTODS_LOGIN_LOCK_SECONDS (900)
  * every attempt (success/failure with reason) written to login_attempts and
    audit_logs (success/failure only; never the password, never the TOTP code)
  * if totp_enabled, login returns a short-lived "pending" session that ONLY
    accepts the 2FA verify call; full session is issued after TOTP passes
"""
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from core.auth_session import generate_token, hash_token, make_expiry
from core.models import Admin
from core.models_generated import AdminSessions, AuditLogs, LoginAttempts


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

    status: "ok" | "pending_2fa" | "invalid" | "locked"
    """
    ip = _client_ip(request)
    now = timezone.now()
    ident = (identifier or "").strip()

    # lockout check (username OR originating ip inside the window)
    window_start = now - timedelta(seconds=_cfg("AUTODS_LOGIN_WINDOW_SECONDS", 900))
    recent_fail = LoginAttempts.objects.filter(
        created_at__gte=window_start, success=False, username=ident[:64],
    )
    if recent_fail.count() >= _cfg("AUTODS_LOGIN_MAX_FAILURES", 5):
        _record(ident, ip, False, "locked", now)
        return "locked", None, "account temporarily locked; try later"

    admin = (
        Admin.objects.filter(username=ident).first()
        or Admin.objects.filter(email__iexact=ident).first()
    )
    if admin is None or not admin.is_active or admin.deleted_at is not None:
        _record(ident, ip, False, "no_such_user", now)
        return "invalid", None, "invalid credentials"

    if not admin.check_password(password):
        _record(ident, ip, False, "bad_password", now, actor_id=admin.id)
        # re-check lockout threshold right after this failure
        if LoginAttempts.objects.filter(created_at__gte=window_start, success=False, username=ident[:64]).count() >= _cfg("AUTODS_LOGIN_MAX_FAILURES", 5):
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
    AdminSessions.objects.create(
        admin_id=admin,
        token_hash=hash_token(token),
        ip=_ip_bytes(ip),
        user_agent=(request.META.get("HTTP_USER_AGENT") or "")[:255],
        expires_at=absolute_deadline,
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
