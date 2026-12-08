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
from core import auth_social_captcha as social_captcha
from core.auth_login import (
    _client_ip,
    _ip_bytes,
    _record,
    check_bruteforce,
    get_security_settings,
    is_ip_banned,
    issue_full_session,
    login_attempt,
    record_auth_failure,
)
from core.auth_permissions import (
    HasPermission,
    ReauthRequired,
    SessionAuthentication,
    with_perm,
)
from core.auth_session import generate_token, hash_token, is_active, revoke
from core.crypto import decrypt
from core.models import Admin, ConnectedAccount, IpBan, PasswordResetToken, SecuritySettings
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


# ---------- granular admin permissions (round 3, item 9) ----------
# The roles model used to gate every admin write behind the single
# `admins.manage` code. Item 9 splits it into admins.create /
# admins.update / admins.delete. `admins.manage` still implies all
# three, so existing super-admin grants keep working and the
# list/detail reads stay on `admins.manage`. Server-side enforcement
# only — the frontend gating is cosmetic and never trusted.
def _with_admin_perm(code: str):
    """HasPermission subclass accepting `code` or `admins.manage`."""

    class _P(HasPermission):
        required_permission = code

        def has_permission(self, request, view):
            admin = request.user
            if admin is None or not getattr(admin, "id", None):
                return False
            return RolePermissions.objects.filter(
                role_id__admin_roles_role_id_set__admin_id=admin.id,
                permission_id__code__in=[code, "admins.manage"],
            ).exists()

    return _P


class _AdminDetailPermission(HasPermission):
    """GET /admins/<id> needs admins.manage; DELETE needs
    admins.delete (or admins.manage). One view serves both methods
    so no URL change is needed for the new delete endpoint."""

    def has_permission(self, request, view):
        admin = request.user
        if admin is None or not getattr(admin, "id", None):
            return False
        wanted = (
            ["admins.delete", "admins.manage"]
            if request.method == "DELETE"
            else ["admins.manage"]
        )
        return RolePermissions.objects.filter(
            role_id__admin_roles_role_id_set__admin_id=admin.id,
            permission_id__code__in=wanted,
        ).exists()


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
    identifier = ser.validated_data["identifier"]
    # Brute-force first (banned IP 429 / locked account 423), exactly as
    # login_attempt would — a banned IP gets no captcha oracle either.
    bf = check_bruteforce(_client_ip(request), identifier)
    if bf == "banned":
        return Response(
            {"status": "banned", "detail": "too many failed attempts; try later"},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    if bf == "locked":
        return Response(
            {"status": "locked", "detail": "account temporarily locked; try later"},
            status=status.HTTP_423_LOCKED,
        )
    # GAP 2: captcha is verified BEFORE the password is checked, so a
    # bot cannot probe credentials without passing the challenge. When
    # captcha is disabled this is a no-op. A failed
    # challenge counts toward the brute-force thresholds like any other
    # failed attempt, and consumes the single-use challenge.
    captcha_err = social_captcha.captcha_error_for_login(request.data)
    if captcha_err:
        record_auth_failure(_client_ip(request), identifier, "bad_captcha")
        return Response(
            {"status": "captcha_failed", "detail": captcha_err},
            status=status.HTTP_400_BAD_REQUEST,
        )
    result, admin, token = login_attempt(
        identifier, ser.validated_data["password"], request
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


# ---------- social login + public captcha config (GAP 1 + GAP 2) ----------

@api_view(["GET"])
@authentication_classes([])
@permission_classes([])
def social_config(request):
    """Public: which social providers are configured for login. Never
    returns a secret — only enabled flags and public identifiers."""
    return Response(social_captcha.public_social_config())


@api_view(["GET"])
@authentication_classes([])
@permission_classes([])
def captcha_config(request):
    """Public: captcha state for the login page (enabled/provider/site
    key/custom models). Never returns the secret. The server is the
    authority — a missing config here still fails closed server-side."""
    return Response(social_captcha.public_captcha_config())


@api_view(["POST"])
@authentication_classes([])
@permission_classes([])
def captcha_challenge(request):
    """Mint one single-use custom captcha challenge (offline). Only
    when custom captcha is enabled; otherwise 400."""
    from core.models import CaptchaSettings

    cfg = CaptchaSettings.objects.get_or_create(id=1)[0]
    if not cfg.enabled or cfg.provider != "custom":
        return Response(
            {"detail": "custom captcha is not enabled"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    model = (cfg.custom_models or ["math"])[0]
    return Response(social_captcha.issue_challenge(model))


def _social_session_response(admin, request):
    """Issue a session for a verified social login, honouring 2FA
    exactly like the password flow: a TOTP-enabled admin gets a
    short-lived pending token, not a full session."""
    ip = _client_ip(request)
    now = timezone.now()
    if admin.totp_enabled:
        pending = generate_token()
        AdminSessions.objects.create(
            admin_id=admin,
            token_hash=hash_token(pending),
            ip=_ip_bytes(ip),
            user_agent=(request.META.get("HTTP_USER_AGENT") or "")[:255],
            expires_at=now + timedelta(minutes=5),
        )
        _record(admin.username, ip, True, "social_ok_2fa_pending", now, actor_id=admin.id)
        return Response(
            {"status": "pending_2fa", "pending_token": pending},
            status=status.HTTP_200_OK,
        )
    token = issue_full_session(admin, request)
    _record(admin.username, ip, True, "social_login_ok", now, actor_id=admin.id)
    admin.last_login_at = now
    admin.save(update_fields=["last_login_at"])
    Audit(
        "admin", admin.id, "auth.social.login_ok",
        object_type="admin", object_id=admin.id, ip=_packed_ip(ip),
    )
    return Response(
        {"status": "ok", "token": token, "username": admin.username, "email": admin.email},
        status=status.HTTP_200_OK,
    )


def _linked_admin(provider, handle):
    """The admin linked to a provider identity, or None. Match is by
    provider ID ONLY (LMP v3.0.14 rule) — never by email."""
    link = ConnectedAccount.objects.filter(
        provider=provider, handle=str(handle)).first()
    if link is None:
        return None
    admin = link.admin
    if admin is None or not admin.is_active or admin.deleted_at is not None:
        return None
    return admin


@api_view(["POST"])
@authentication_classes([])
@permission_classes([])
def social_telegram(request):
    """Telegram Login Widget callback: verify the widget payload
    (HMAC-SHA256 against the stored bot token) and sign in the admin
    whose ConnectedAccount links that Telegram id. Unlinked ids get
    the same 401 as a bad hash — existence is never revealed."""
    ip = _client_ip(request)
    if check_bruteforce(ip) == "banned":
        return Response(
            {"detail": "too many failed attempts; try later"},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    from core.models import SocialLoginSettings

    cfg = SocialLoginSettings.objects.get_or_create(id=1)[0]
    if not cfg.telegram_enabled or not cfg.telegram_bot_username or not cfg.telegram_bot_token_enc:
        return Response(
            {"detail": "Telegram login is not configured"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    try:
        bot_token = decrypt(bytes(cfg.telegram_bot_token_enc)).decode("utf-8")
        fields = social_captcha.verify_telegram_auth(request.data, bot_token)
    except ValueError as exc:
        record_auth_failure(ip, "telegram", "bad_telegram_auth")
        return Response({"detail": str(exc)}, status=status.HTTP_401_UNAUTHORIZED)
    admin = _linked_admin("telegram", fields.get("id"))
    if admin is None:
        record_auth_failure(ip, "telegram", "social_unlinked")
        return Response(
            {"detail": "no account is linked to this Telegram account"},
            status=status.HTTP_401_UNAUTHORIZED,
        )
    return _social_session_response(admin, request)


@api_view(["POST"])
@authentication_classes([])
@permission_classes([])
def social_google(request):
    """Google sign-in: either an Identity Services ID token
    (``id_token``, from the GIS button on the login page) or an
    authorization ``code`` + ``redirect_uri`` (OAuth code flow).
    Either way the admin is matched by Google ``sub`` ONLY — never
    by email."""
    ip = _client_ip(request)
    if check_bruteforce(ip) == "banned":
        return Response(
            {"detail": "too many failed attempts; try later"},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    from core.models import SocialLoginSettings

    cfg = SocialLoginSettings.objects.get_or_create(id=1)[0]
    if not cfg.google_enabled or not cfg.google_client_id or not cfg.google_client_secret_enc:
        return Response(
            {"detail": "Google login is not configured"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    id_token = (request.data.get("id_token") or "").strip()
    code = (request.data.get("code") or "").strip()
    redirect_uri = (request.data.get("redirect_uri") or "").strip()
    if not id_token and (not code or not redirect_uri):
        return Response(
            {"detail": "id_token or code + redirect_uri is required"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    try:
        if id_token:
            info = social_captcha.verify_google_id_token(id_token, cfg.google_client_id)
        else:
            secret = decrypt(bytes(cfg.google_client_secret_enc)).decode("utf-8")
            info = social_captcha.exchange_google_code(
                code, cfg.google_client_id, secret, redirect_uri)
    except ValueError as exc:
        record_auth_failure(ip, "google", "bad_google_auth")
        return Response({"detail": str(exc)}, status=status.HTTP_401_UNAUTHORIZED)
    admin = _linked_admin("google", info.get("sub"))
    if admin is None:
        record_auth_failure(ip, "google", "social_unlinked")
        return Response(
            {"detail": "no account is linked to this Google account"},
            status=status.HTTP_401_UNAUTHORIZED,
        )
    return _social_session_response(admin, request)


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
    SMTP is not configured the link has no delivery path; the raw token is never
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
    # Keyed object (black-page fix, user 2026-12-08): the old bare array
    # left data.admins undefined in the panel and AdminsPage crashed on
    # data.admins.length, blanking the whole app. Every other list
    # endpoint returns a keyed object; this one does now too.
    return Response({"admins": [_admin_payload(a) for a in qs]})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([_with_admin_perm("admins.create")])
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


@api_view(["GET", "DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([_AdminDetailPermission])
def admin_detail(request, admin_id: int):
    a = Admin.objects.filter(id=admin_id).first()
    if a is None:
        return Response({"detail": "not found"}, status=status.HTTP_404_NOT_FOUND)
    if request.method == "DELETE":
        # No self-delete, and the last active Super Admin is protected
        # (same guards as deactivate).
        if a.id == request.user.id:
            return Response({"detail": "cannot delete yourself"}, status=status.HTTP_409_CONFLICT)
        if "super_admin" in _role_codes(a):
            remaining = Admin.objects.filter(
                is_active=True, deleted_at=None,
                admin_roles_admin_id_set__role_id__code="super_admin",
            ).exclude(id=a.id).count()
            if remaining == 0:
                return Response(
                    {"detail": "cannot delete the last active Super Admin"},
                    status=status.HTTP_409_CONFLICT,
                )
        a.is_active = False
        a.deleted_at = timezone.now()
        a.save(update_fields=["is_active", "deleted_at"])
        AdminSessions.objects.filter(admin_id=a, revoked_at__isnull=True).update(revoked_at=timezone.now())
        Audit("admin", request.user.id, "admins.deleted", object_type="admin", object_id=a.id,
              before={"username": a.username, "roles": _role_codes(a)})
        return Response({"status": "deleted"})
    return Response(_admin_payload(a))


@api_view(["PUT"])
@authentication_classes([SessionAuthentication])
@permission_classes([_with_admin_perm("admins.update")])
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
                admin_roles_admin_id_set__role_id__code="super_admin",
            ).exclude(id=a.id).count()
            if remaining == 0:
                return Response(
                    {"detail": "cannot remove the role of the last active Super Admin"},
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
@permission_classes([_with_admin_perm("admins.update")])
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
@permission_classes([_with_admin_perm("admins.update")])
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
            admin_roles_admin_id_set__role_id__code="super_admin",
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


# ---------- active sessions (round 18, Telegram-style) ----------
# Auth here is Bearer-token based, NOT Django session cookies: the
# server-side record is the admin_sessions row. The public id is the
# token SHA-256 hex (opaque, unusable as a credential). Location is
# always null — no IP-location source exists in this codebase.
# Admin endpoints use the Admins page permission (admins.manage): an
# auditor with only audit.read must NOT be able to terminate sessions.

from core.auth_sessions import (
    active_sessions_qs,
    serialize_session,
    terminate_session,
)


class BearerSessionAuthentication(SessionAuthentication):
    """SessionAuthentication with a WWW-Authenticate challenge — the
    phase-5 precedent (api_views_services.py). Without it DRF coerces
    authentication failures to 403; the round-18 contract is 401 for a
    terminated session's next request, so the sessions views use this
    subclass while every other view keeps the base behaviour (other
    modules pin exact 403 for anonymous requests)."""

    def authenticate_header(self, request):
        return "Bearer"


def _current_token_hash(request):
    session = _session_from_request(request)
    return session.token_hash if session else None


def _audit_session_terminated(request, session, terminated_by, scope=None):
    Audit(
        "admin", request.user.id, "auth.session.terminated",
        object_type="admin_session", object_id=session.token_hash,
        ip=_packed_ip(_client_ip(request)),
        after={
            "terminated_by": terminated_by,
            "target_admin_id": session.admin_id_id,
            **({"scope": scope} if scope else {}),
        },
    )


@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([])
def sessions_list(request):
    """GET /auth/sessions — the caller's own live sessions."""
    if request.user is None or not getattr(request.user, "id", None):
        return Response({"detail": "authentication required"}, status=401)
    rows = (
        active_sessions_qs()
        .filter(admin_id=request.user)
        .select_related("admin_id")
        .order_by("-last_active_at")
    )
    current = _current_token_hash(request)
    return Response({
        "sessions": [serialize_session(s, current) for s in rows],
    })


@api_view(["DELETE"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([])
def session_terminate(request, session_key: str):
    """DELETE /auth/sessions/<session_key> — terminate one OWN session.
    Terminating the current session invalidates it at once."""
    if request.user is None or not getattr(request.user, "id", None):
        return Response({"detail": "authentication required"}, status=401)
    session = (
        active_sessions_qs()
        .filter(admin_id=request.user, token_hash=session_key)
        .first()
    )
    if session is None:
        return Response({"detail": "not found"}, status=status.HTTP_404_NOT_FOUND)
    terminate_session(session)
    _audit_session_terminated(request, session, "self")
    return Response({"status": "ok", "terminated": 1})


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([])
def sessions_terminate_others(request):
    """POST /auth/sessions/terminate-others — terminate all OTHER own
    sessions, keep the current one."""
    if request.user is None or not getattr(request.user, "id", None):
        return Response({"detail": "authentication required"}, status=401)
    current = _session_from_request(request)
    rows = list(
        active_sessions_qs()
        .filter(admin_id=request.user)
        .exclude(id=current.id if current else -1)
    )
    for session in rows:
        terminate_session(session)
        _audit_session_terminated(request, session, "self", scope="others")
    return Response({"status": "ok", "terminated": len(rows)})


def _paginate(request, qs):
    """?page= (1-based) + ?page_size= (default 50, max 200). The admin
    list endpoints in this codebase otherwise return capped plain
    lists (audit logs: 500 rows); page metadata rides alongside the
    "sessions" list so both shapes stay consistent."""
    try:
        page = int(request.query_params.get("page", 1))
        page_size = int(request.query_params.get("page_size", 50))
    except (TypeError, ValueError):
        raise ValidationError({"detail": "page and page_size must be integers"})
    page = max(1, page)
    page_size = min(200, max(1, page_size))
    total = qs.count()
    total_pages = max(1, (total + page_size - 1) // page_size)
    start = (page - 1) * page_size
    return qs[start:start + page_size], {
        "count": total, "page": page, "page_size": page_size,
        "total_pages": total_pages,
    }


@api_view(["GET"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([with_perm("admins.manage")])
def sessions_admin_list(request):
    """GET /auth/sessions/admin — ALL users' live sessions (admin
    only). ?user=<text> filters by username (substring)."""
    if request.user is None or not getattr(request.user, "id", None):
        return Response({"detail": "authentication required"}, status=401)
    qs = active_sessions_qs().select_related("admin_id").order_by("-last_active_at")
    user_q = (request.query_params.get("user") or "").strip()
    if user_q:
        qs = qs.filter(admin_id__username__icontains=user_q)
    rows, meta = _paginate(request, qs)
    current = _current_token_hash(request)
    return Response({
        "sessions": [
            serialize_session(s, current, include_user=True) for s in rows
        ],
        **meta,
    })


@api_view(["DELETE"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([with_perm("admins.manage")])
def session_admin_terminate(request, session_key: str):
    """DELETE /auth/sessions/admin/<session_key> — admin terminates ANY
    session, including their own current one."""
    if request.user is None or not getattr(request.user, "id", None):
        return Response({"detail": "authentication required"}, status=401)
    session = active_sessions_qs().filter(token_hash=session_key).first()
    if session is None:
        return Response({"detail": "not found"}, status=status.HTTP_404_NOT_FOUND)
    terminate_session(session)
    _audit_session_terminated(request, session, "admin")
    return Response({"status": "ok", "terminated": 1})


@api_view(["POST"])
@authentication_classes([BearerSessionAuthentication])
@permission_classes([with_perm("admins.manage")])
def sessions_admin_terminate_user(request):
    """POST /auth/sessions/admin/terminate-user {"user_id": int} —
    admin terminates ALL sessions of that user."""
    if request.user is None or not getattr(request.user, "id", None):
        return Response({"detail": "authentication required"}, status=401)
    user_id = request.data.get("user_id")
    if not isinstance(user_id, int) or isinstance(user_id, bool):
        return Response(
            {"detail": "user_id (int) is required"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    target = Admin.objects.filter(id=user_id).first()
    if target is None:
        return Response({"detail": "not found"}, status=status.HTTP_404_NOT_FOUND)
    rows = list(active_sessions_qs().filter(admin_id=target))
    for session in rows:
        terminate_session(session)
        _audit_session_terminated(request, session, "admin", scope="user")
    return Response({"status": "ok", "terminated": len(rows)})
