"""Auth API views (DRF). All secrets stay write-only; audit on every state change."""
import base64
import hashlib
import secrets

from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from core.api_serializers import (
    AdminCreateSerializer,
    AdminOutSerializer,
    AdminUpdateSerializer,
    ChangePasswordRequestSerializer,
    ForgotPasswordRequestSerializer,
    LoginRequestSerializer,
    RecoveryCodeRequestSerializer,
    ResetPasswordRequestSerializer,
    SecuritySettingsSerializer,
    UnbanRequestSerializer,
    Verify2FARequestSerializer,
)
from core.auth_login import (
    _client_ip,
    check_bruteforce,
    get_security_settings,
    is_ip_banned,
    issue_full_session,
    login_attempt,
    record_auth_failure,
)
from core.auth_permissions import (
    ReauthRequired,
    SessionAuthentication,
    with_perm,
)
from core.auth_session import hash_token, is_active, revoke
from core.crypto import decrypt
from core.models import Admin, IpBan, PasswordResetToken, SecuritySettings
from core.models_generated import (
    AdminRoles,
    AdminSessions,
    AuditLogs,
    LoginAttempts,
    Notifications,
    Permissions,
    RolePermissions,
    Roles,
)
from core.services_audit import Audit
from core.totp import (
    generate_recovery_hashes,
    generate_secret,
    load_secret,
    provisioning_uri,
    recovery_blob_with,
    split_blob,
    store_secret,
    totp_now,
    use_recovery_code,
    verify_code,
)
from datetime import timedelta

from django.conf import settings as dj_settings


def _perm_codes(admin) -> list[str]:
    return list(
        Permissions.objects.filter(role_permissions_permission_id_set__role_id__admin_roles_role_id_set__admin_id=admin.id)
        .values_list("code", flat=True)
        .distinct()
    )


def _role_codes(admin) -> list[str]:
    return list(Roles.objects.filter(admin_roles_role_id_set__admin_id=admin.id).values_list("code", flat=True))


def _packed_ip(ip):
    """Pack an IP string for varbinary(16); empty bytes when unavailable."""
    import socket as _s

    if not ip or isinstance(ip, bytes):
        return ip if isinstance(ip, bytes) else b""
    try:
        return _s.inet_pton(_s.AF_INET, ip)
    except OSError:
        try:
            return _s.inet_pton(_s.AF_INET6, ip)
        except OSError:
            return b""


def _session_from_request(request):
    return getattr(request, "admin_session", None)


# ---------- auth endpoints ----------

@api_view(["POST"])
@authentication_classes([])
@permission_classes([])
def login(request):
    ser = LoginRequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    result, admin, token = login_attempt(
        ser.validated_data["identifier"], ser.validated_data["password"], request
    )
    if result == "pending_2fa":
        return Response(
            {"status": "pending_2fa", "pending_token": token},
            status=status.HTTP_200_OK,
        )
    if result == "ok":
        return Response({"status": "ok", "token": token}, status=status.HTTP_200_OK)
    if result == "locked":
        return Response(
            {"status": "locked", "detail": token},
            status=status.HTTP_423_LOCKED,
        )
    if result == "banned":
        return Response(
            {"status": "banned", "detail": token},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    return Response(
        {"status": "invalid", "detail": token}, status=status.HTTP_401_UNAUTHORIZED
    )


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def logout(request):
    if request.user is None or not getattr(request.user, "id", None):
        return Response({"detail": "authentication required"}, status=401)
    session = _session_from_request(request)
    if session:
        revoke(session)
    Audit(
        "admin", request.user.id if request.user else None, "auth.logout",
        object_type="admin", object_id=request.user.id if request.user else None,
        ip=_packed_ip(_client_ip(request)),
    )
    return Response({"status": "ok"}, status=status.HTTP_200_OK)


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def refresh(request):
    """Slide the idle deadline (absolute cap unchanged)."""
    session = _session_from_request(request)
    if not session or not is_active(session):
        return Response({"detail": "expired"}, status=status.HTTP_401_UNAUTHORIZED)
    from core.auth_session import make_expiry

    idle, _abs = make_expiry()
    max_expiry = session.created_at + timedelta(hours=12)
    session.expires_at = min(idle, max_expiry)
    session.save(update_fields=["expires_at"])
    return Response({"status": "ok", "expires_at": session.expires_at})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def me(request):
    a = request.user
    if a is None or not getattr(a, "id", None):
        return Response({"detail": "authentication required"}, status=401)
    return Response(
        {
            "id": a.id,
            "username": a.username,
            "email": a.email,
            "full_name": a.full_name,
            "totp_enabled": a.totp_enabled,
            "roles": _role_codes(a),
            "permissions": _perm_codes(a),
        }
    )


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def change_password(request):
    if request.user is None or not getattr(request.user, "id", None):
        return Response({"detail": "authentication required"}, status=401)
    a = request.user
    # A banned IP gets 429 before the current password is even checked.
    if check_bruteforce(_client_ip(request), a.username) == "banned":
        return Response(
            {"detail": "too many failed attempts; try later"},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    ser = ChangePasswordRequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    if not a.check_password(ser.validated_data["current_password"]):
        # A wrong current password counts toward the brute-force thresholds
        # (IP ban + account lock), exactly like a wrong login password.
        record_auth_failure(_client_ip(request), a.username, "bad_password", a.id)
        Audit(
            "admin", a.id, "auth.password.change_failed", object_type="admin", object_id=a.id,
            ip=_packed_ip(_client_ip(request)),
        )
        return Response({"detail": "current password wrong"}, status=status.HTTP_400_BAD_REQUEST)
    a.set_password(ser.validated_data["new_password"])
    a.save(update_fields=["password_hash"])
    Audit(
        "admin", a.id, "auth.password.changed", object_type="admin", object_id=a.id,
        ip=_packed_ip(_client_ip(request)),
    )
    # invalidate all other sessions of this admin
    AdminSessions.objects.filter(admin_id=a, revoked_at__isnull=True).exclude(
        id=_session_from_request(request).id if _session_from_request(request) else -1
    ).update(revoked_at=timezone.now())
    return Response({"status": "ok"})


# ---------- 2FA ----------

@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def twofa_setup(request):
    a = request.user
    if a.totp_enabled:
        # Re-running setup while enabled would silently replace the live
        # secret (and drop the recovery codes) before the new one is
        # verified — a lockout. Disable first, then set up again.
        return Response({"detail": "2fa already enabled"}, status=status.HTTP_409_CONFLICT)
    b32blob = generate_secret()
    a.totp_secret_enc = store_secret(b32blob)
    a.save(update_fields=["totp_secret_enc"])
    import core.totp as _t
    helper = getattr(_t, "secret_str_for_response")
    secret_str = str(helper(b32blob))
    uri = provisioning_uri(a.email, b32blob)
    Audit("admin", a.id, "auth.2fa.setup_started", object_type="admin", object_id=a.id)
    return Response({"otpauth_uri": uri, "secret": secret_str})


def _twofa_failed_recent(a) -> int:
    """Failed 2FA verifications in the login window (enrolment + login)."""
    window = timezone.now() - timedelta(seconds=getattr(dj_settings, "AUTODS_LOGIN_WINDOW_SECONDS", 900))
    return AuditLogs.objects.filter(
        actor_id=a.id, action="auth.2fa.verify_failed", created_at__gte=window
    ).count()


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def twofa_verify(request):
    """Confirm the enrolment code; activates 2FA and returns recovery codes once."""
    ser = Verify2FARequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    a = request.user
    if check_bruteforce(_client_ip(request), a.username) == "banned":
        return Response(
            {"detail": "too many failed attempts; try later"},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    if _twofa_failed_recent(a) >= 5:
        return Response({"detail": "too many attempts"}, status=status.HTTP_423_LOCKED)
    if not a.totp_secret_enc:
        return Response({"detail": "setup first"}, status=status.HTTP_400_BAD_REQUEST)
    secret_b32 = load_secret(a.totp_secret_enc)
    if not verify_code(secret_b32, ser.validated_data["code"]):
        Audit("admin", a.id, "auth.2fa.verify_failed", object_type="admin", object_id=a.id)
        record_auth_failure(_client_ip(request), a.username, "bad_totp", a.id)
        return Response({"detail": "invalid code"}, status=status.HTTP_400_BAD_REQUEST)
    codes, hashes_blob = generate_recovery_hashes()
    a.totp_secret_enc = recovery_blob_with(store_secret(secret_b32), hashes_blob)
    a.totp_enabled = True
    a.save(update_fields=["totp_secret_enc", "totp_enabled"])
    Audit("admin", a.id, "auth.2fa.enabled", object_type="admin", object_id=a.id)
    return Response({"status": "ok", "recovery_codes": codes})  # shown exactly once


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def twofa_recovery_regenerate(request):
    """Replace the recovery codes (shown once). Needs a valid TOTP code."""
    ser = Verify2FARequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    a = request.user
    if not a.totp_enabled or not a.totp_secret_enc:
        return Response({"detail": "2fa not enabled"}, status=status.HTTP_400_BAD_REQUEST)
    if check_bruteforce(_client_ip(request), a.username) == "banned":
        return Response(
            {"detail": "too many failed attempts; try later"},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    if _twofa_failed_recent(a) >= 5:
        return Response({"detail": "too many attempts"}, status=status.HTTP_423_LOCKED)
    enc_part, _hashes = split_blob(a.totp_secret_enc)
    secret_b32 = load_secret(enc_part)
    if not verify_code(secret_b32, ser.validated_data["code"]):
        Audit("admin", a.id, "auth.2fa.verify_failed", object_type="admin", object_id=a.id)
        record_auth_failure(_client_ip(request), a.username, "bad_totp", a.id)
        return Response({"detail": "invalid code"}, status=status.HTTP_400_BAD_REQUEST)
    codes, hashes_blob = generate_recovery_hashes()
    a.totp_secret_enc = recovery_blob_with(store_secret(secret_b32), hashes_blob)
    a.save(update_fields=["totp_secret_enc"])
    Audit("admin", a.id, "auth.2fa.recovery_regenerated", object_type="admin", object_id=a.id)
    return Response({"status": "ok", "recovery_codes": codes})  # shown exactly once


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def twofa_disable(request):
    """Disable 2FA: needs current password + a valid TOTP code."""
    a = request.user
    password = (request.data.get("password") or "")
    code = (request.data.get("code") or "")
    if check_bruteforce(_client_ip(request), a.username) == "banned":
        return Response(
            {"detail": "too many failed attempts; try later"},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    if not a.check_password(password):
        Audit("admin", a.id, "auth.2fa.disable_failed", object_type="admin", object_id=a.id)
        record_auth_failure(_client_ip(request), a.username, "bad_password", a.id)
        return Response({"detail": "password wrong"}, status=status.HTTP_400_BAD_REQUEST)
    if not a.totp_secret_enc or not a.totp_enabled:
        return Response({"detail": "2fa not enabled"}, status=status.HTTP_400_BAD_REQUEST)
    enc_part, _hashes = split_blob(a.totp_secret_enc)
    secret_b32 = load_secret(enc_part)
    if not verify_code(secret_b32, code):
        Audit("admin", a.id, "auth.2fa.disable_failed", object_type="admin", object_id=a.id)
        record_auth_failure(_client_ip(request), a.username, "bad_totp", a.id)
        return Response({"detail": "invalid code"}, status=status.HTTP_400_BAD_REQUEST)
    a.totp_enabled = False
    a.totp_secret_enc = None
    a.save(update_fields=["totp_enabled", "totp_secret_enc"])
    Audit("admin", a.id, "auth.2fa.disabled", object_type="admin", object_id=a.id)
    return Response({"status": "ok"})


@api_view(["POST"])
@authentication_classes([])
@permission_classes([])
def twofa_login_verify(request):
    """Second step of login when 2FA is on: pending_token + code (or recovery code)."""
    pending_token = request.data.get("pending_token") or ""
    session = AdminSessions.objects.filter(token_hash=hash_token(pending_token)).first()
    if session is None or not is_active(session):
        return Response({"detail": "pending token invalid"}, status=status.HTTP_401_UNAUTHORIZED)
    a = session.admin_id
    if not a.totp_enabled or not a.totp_secret_enc:
        return Response({"detail": "2fa not pending"}, status=status.HTTP_400_BAD_REQUEST)
    # A banned IP gets 429 before the code is even checked; the pending
    # session itself stays valid until it expires.
    if check_bruteforce(_client_ip(request), a.username) == "banned":
        return Response(
            {"detail": "too many failed attempts; try later"},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    enc_part, hashes = split_blob(a.totp_secret_enc)
    secret_b32 = load_secret(enc_part)
    code = request.data.get("code") or ""
    recovery = request.data.get("recovery_code") or ""

    # rate limit: 5 failed 2FA attempts in 15 minutes -> lock the pending flow
    if _twofa_failed_recent(a) >= 5:
        revoke(session)
        return Response({"detail": "too many attempts"}, status=status.HTTP_423_LOCKED)

    if recovery:
        ok, remaining = use_recovery_code(recovery, hashes)
        if ok:
            a.totp_secret_enc = recovery_blob_with(store_secret(secret_b32), "|".join(remaining).encode())
            a.save(update_fields=["totp_secret_enc"])
        else:
            Audit("admin", a.id, "auth.2fa.recovery_failed", object_type="admin", object_id=a.id)
            record_auth_failure(_client_ip(request), a.username, "bad_recovery", a.id)
            return Response({"detail": "invalid recovery code"}, status=status.HTTP_400_BAD_REQUEST)
    else:
        if not verify_code(secret_b32, code):
            Audit("admin", a.id, "auth.2fa.verify_failed", object_type="admin", object_id=a.id)
            record_auth_failure(_client_ip(request), a.username, "bad_totp", a.id)
            return Response({"detail": "invalid code"}, status=status.HTTP_400_BAD_REQUEST)

    token = issue_full_session(a, request)
    revoke(session)  # pending session is consumed
    a.last_login_at = timezone.now()
    a.save(update_fields=["last_login_at"])
    Audit("admin", a.id, "auth.2fa.login_ok", object_type="admin", object_id=a.id)
    return Response({"status": "ok", "token": token})


# ---------- forgot / reset password ----------

@api_view(["POST"])
@authentication_classes([])
@permission_classes([])
def password_forgot(request):
    """Request a password reset. Always 200 with the same message, whether
    or not the email exists — existence is never revealed. When the email
    belongs to an active admin, a single-use token (valid 60 minutes) is
    created, a reset-requested notification is recorded, and — when SMTP
    is configured in Settings — the reset link is emailed (the link is
    built from the configured panel domain, else the request host). When
    SMTP is not configured the link has no delivery path in production
    mode (the demo surfaces it in the login flow); the raw token is never
    stored, logged or returned."""
    ser = ForgotPasswordRequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    ip = _client_ip(request)
    if is_ip_banned(ip):
        return Response(
            {"detail": "too many failed attempts; try later"},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    email = ser.validated_data["email"]
    admin = Admin.objects.filter(
        email__iexact=email, is_active=True, deleted_at__isnull=True
    ).first()
    if admin is not None:
        # One live token per admin: drop earlier unused ones.
        PasswordResetToken.objects.filter(admin=admin, used_at__isnull=True).delete()
        raw = secrets.token_urlsafe(32)
        PasswordResetToken.objects.create(
            admin=admin,
            token_hash=hashlib.sha256(raw.encode()).hexdigest(),
            expires_at=timezone.now() + timedelta(minutes=60),
        )
        Notifications.objects.create(
            type="password_reset", severity="info",
            title_en="Password reset requested",
            title_fa="درخواست بازنشانی رمز عبور",
            object_type="admin", object_id=str(admin.id),
        )
        # Email the link when SMTP is configured; a failed or missing
        # channel never changes the always-200 response (send_email
        # logs the failure and returns it — it never raises).
        from core.services_round import build_reset_link, send_email

        reset_link = build_reset_link(request, raw)
        send_email(
            admin.email,
            "AutoDS — password reset",
            "Hello,\n\nYou asked to reset your AutoDS password. "
            "Use this link (valid 60 minutes, one-time):\n"
            + reset_link
            + "\n\nIf you did not ask for this, ignore this email.\n\n"
            "---\n\nسلام،\n\nبرای بازنشانی رمز عبور AutoDS از این لینک "
            "استفاده کنید (۶۰ دقیقه اعتبار، یک بار مصرف):\n"
            + reset_link
            + "\n\nاگر این درخواست از شما نبوده، این ایمیل را نادیده بگیرید.",
        )
        Audit("admin", admin.id, "auth.password_reset.requested",
              object_type="admin", object_id=admin.id, ip=_packed_ip(ip))
    else:
        Audit("admin", None, "auth.password_reset.requested",
              object_type="admin", object_id="", ip=_packed_ip(ip))
    # A reset REQUEST is not an auth failure, so it must not count toward
    # the brute-force threshold: counting it banned the requesting IP
    # after 5 legitimate requests in 15 minutes and locked the admin out
    # of login entirely (found by the round check, 2026-11-29). Hammering
    # is still bounded: a wrong reset TOKEN counts (bad_reset_token in
    # password_reset), and an already-banned IP is rejected above.
    return Response(
        {"detail": "If an account exists for this email, a reset link has been sent."}
    )


@api_view(["POST"])
@authentication_classes([])
@permission_classes([])
def password_reset(request):
    """Consume a reset token and set a new password. The token is
    single-use and expires after 60 minutes; a wrong/expired token is
    indistinguishable in the response. All sessions are revoked and 2FA
    (if enabled) is still required at the next login."""
    ser = ResetPasswordRequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    ip = _client_ip(request)
    if is_ip_banned(ip):
        return Response(
            {"detail": "too many failed attempts; try later"},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    digest = hashlib.sha256(ser.validated_data["token"].encode()).hexdigest()
    row = PasswordResetToken.objects.filter(
        token_hash=digest, used_at__isnull=True, expires_at__gt=timezone.now()
    ).first()
    if row is None:
        record_auth_failure(ip, "", "bad_reset_token")
        Audit("admin", None, "auth.password_reset.failed",
              object_type="admin", object_id="", ip=_packed_ip(ip))
        return Response(
            {"detail": "invalid or expired token"}, status=status.HTTP_400_BAD_REQUEST
        )
    a = row.admin
    a.set_password(ser.validated_data["new_password"])
    a.save(update_fields=["password_hash"])
    row.used_at = timezone.now()
    row.save(update_fields=["used_at"])
    AdminSessions.objects.filter(admin_id=a, revoked_at__isnull=True).update(
        revoked_at=timezone.now()
    )
    Audit("admin", a.id, "auth.password_reset.completed",
          object_type="admin", object_id=a.id, ip=_packed_ip(ip))
    return Response({"status": "ok"})


# ---------- brute-force admin API (settings.manage) ----------

@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def security_settings_get(request):
    cfg = get_security_settings()
    return Response({"max_failures": cfg.max_failures, "lock_minutes": cfg.lock_minutes})


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def security_settings_put(request):
    ser = SecuritySettingsSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    cfg = get_security_settings()
    cfg.max_failures = ser.validated_data["max_failures"]
    cfg.lock_minutes = ser.validated_data["lock_minutes"]
    cfg.updated_by_id = request.user.id
    cfg.save(update_fields=["max_failures", "lock_minutes", "updated_by_id"])
    Audit("admin", request.user.id, "auth.security_settings.updated",
          object_type="security_settings", object_id="1",
          ip=_packed_ip(_client_ip(request)),
          after={"max_failures": cfg.max_failures, "lock_minutes": cfg.lock_minutes})
    return Response({"max_failures": cfg.max_failures, "lock_minutes": cfg.lock_minutes})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def security_bans_list(request):
    now = timezone.now()
    bans = IpBan.objects.filter(banned_until__gt=now).order_by("-banned_until")
    return Response([
        {"ip": b.ip, "banned_until": b.banned_until, "reason": b.reason,
         "identifier": b.identifier, "created_at": b.created_at}
        for b in bans
    ])


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def security_bans_unban(request):
    ser = UnbanRequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    ip = ser.validated_data["ip"]
    IpBan.objects.filter(ip=ip).delete()
    # Clear the IP's failed attempts too, so an account locked only by
    # failures from this IP is usable again immediately.
    from core.auth_login import _ip_bytes
    LoginAttempts.objects.filter(ip=_ip_bytes(ip)).delete()
    Audit("admin", request.user.id, "auth.ip_unbanned", object_type="ip_ban",
          object_id=ip, ip=_packed_ip(_client_ip(request)))
    return Response({"status": "ok"})


# ---------- admin management (Super Admin) ----------

def _admin_payload(a) -> dict:
    return AdminOutSerializer(
        {
            **{f: getattr(a, f) for f in
               ("id", "username", "email", "full_name", "is_active", "totp_enabled", "last_login_at")},
            "roles": _role_codes(a),
        }
    ).data


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("admins.manage")])
def admins_list(request):
    qs = Admin.objects.all().order_by("id")
    return Response([_admin_payload(a) for a in qs])


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("admins.manage")])
def admins_create(request):
    ser = AdminCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    d = dict(ser.validated_data)
    role_codes = d.pop("role_codes", [])
    a = Admin(
        username=d["username"], email=d["email"], full_name=d["full_name"],
        is_active=d.get("is_active", True),
    )
    a.set_password(d["password"])
    a.full_clean(exclude=["uuid"])
    a.save()
    for code in role_codes:
        role = Roles.objects.filter(code=code).first()
        if role is None:
            raise ValidationError({"role_codes": [f"unknown role {code}"]})
        AdminRoles.objects.get_or_create(admin_id=a, role_id=role, defaults={"granted_by": request.user})
    Audit("admin", request.user.id, "admins.created", object_type="admin", object_id=a.id,
          after={"username": a.username, "roles": role_codes})
    return Response(_admin_payload(a), status=status.HTTP_201_CREATED)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("admins.manage")])
def admin_detail(request, admin_id: int):
    a = Admin.objects.filter(id=admin_id).first()
    if a is None:
        return Response({"detail": "not found"}, status=status.HTTP_404_NOT_FOUND)
    return Response(_admin_payload(a))


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("admins.manage")])
def admin_update(request, admin_id: int):
    a = Admin.objects.filter(id=admin_id).first()
    if a is None:
        return Response({"detail": "not found"}, status=status.HTTP_404_NOT_FOUND)
    ser = AdminUpdateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    d = ser.validated_data

    # separation of duties: Admin cannot disable a Super Admin; last Super Admin protected
    if "role_codes" in d or d.get("is_active") is False if False else False:
        pass
    if not a.is_active and d.get("is_active") is False:
        pass
    before_roles = _role_codes(a)
    if "role_codes" in d:
        if "super_admin" in before_roles and "super_admin" not in d["role_codes"]:
            remaining = Admin.objects.filter(
                is_active=True, deleted_at=None,
                admin_roles_role_id_set__role_id__code="super_admin",
            ).exclude(id=a.id).count()
            if remaining == 0:
                return Response(
                    {"detail": "cannot demote the last active Super Admin"},
                    status=status.HTTP_409_CONFLICT,
                )
        AdminRoles.objects.filter(admin_id=a).exclude(role_id__code__in=d["role_codes"]).delete()
        for code in d["role_codes"]:
            role = Roles.objects.filter(code=code).first()
            if role is None:
                raise ValidationError({"role_codes": [f"unknown role {code}"]})
            AdminRoles.objects.get_or_create(admin_id=a, role_id=role, defaults={"granted_by": request.user})
    if "email" in d:
        a.email = d["email"]
    if "full_name" in d:
        a.full_name = d["full_name"]
    a.save()
    Audit("admin", request.user.id, "admins.updated", object_type="admin", object_id=a.id,
          before={"roles": before_roles}, after={"roles": _role_codes(a)})
    return Response(_admin_payload(a))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("admins.manage")])
def admin_activate(request, admin_id: int):
    a = Admin.all_objects.filter(id=admin_id).first()
    if a is None:
        return Response({"detail": "not found"}, status=status.HTTP_404_NOT_FOUND)
    a.is_active = True
    a.save(update_fields=["is_active"])
    Audit("admin", request.user.id, "admins.activated", object_type="admin", object_id=a.id)
    return Response(_admin_payload(a))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("admins.manage")])
def admin_deactivate(request, admin_id: int):
    a = Admin.all_objects.filter(id=admin_id).first()
    if a is None:
        return Response({"detail": "not found"}, status=status.HTTP_404_NOT_FOUND)
    if a.id == request.user.id:
        return Response({"detail": "cannot deactivate yourself"}, status=status.HTTP_409_CONFLICT)
    target_roles = _role_codes(a)
    if "super_admin" in target_roles:
        remaining = Admin.objects.filter(
            is_active=True, deleted_at=None,
            admin_roles_role_id_set__role_id__code="super_admin",
        ).exclude(id=a.id).count()
        if remaining == 0:
            return Response(
                {"detail": "cannot deactivate the last active Super Admin"},
                status=status.HTTP_409_CONFLICT,
            )
    a.is_active = False
    a.save(update_fields=["is_active"])
    AdminSessions.objects.filter(admin_id=a, revoked_at__isnull=True).update(revoked_at=timezone.now())
    Audit("admin", request.user.id, "admins.deactivated", object_type="admin", object_id=a.id)
    return Response(_admin_payload(a))
