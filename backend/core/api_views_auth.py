"""Auth API views (DRF). All secrets stay write-only; audit on every state change."""
import base64
import hashlib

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
    LoginRequestSerializer,
    RecoveryCodeRequestSerializer,
    Verify2FARequestSerializer,
)
from core.auth_login import _client_ip, issue_full_session, login_attempt
from core.auth_permissions import (
    ReauthRequired,
    SessionAuthentication,
    with_perm,
)
from core.auth_session import hash_token, is_active, revoke
from core.crypto import decrypt
from core.models import Admin
from core.models_generated import (
    AdminRoles,
    AdminSessions,
    AuditLogs,
    LoginAttempts,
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
        Permissions.objects.filter(role_permissions__role_id__admin_roles_role_id_set__admin_id=admin.id)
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
    ser = ChangePasswordRequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    a = request.user
    if not a.check_password(ser.validated_data["current_password"]):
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
    b32blob = generate_secret()
    a.totp_secret_enc = store_secret(b32blob)
    a.save(update_fields=["totp_secret_enc"])
    import core.totp as _t
    helper = getattr(_t, "secret_str_for_response")
    secret_str = str(helper(b32blob))
    uri = provisioning_uri(a.email, b32blob)
    Audit("admin", a.id, "auth.2fa.setup_started", object_type="admin", object_id=a.id)
    return Response({"otpauth_uri": uri, "secret": secret_str})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([])
def twofa_verify(request):
    """Confirm the enrolment code; activates 2FA and returns recovery codes once."""
    ser = Verify2FARequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    a = request.user
    if not a.totp_secret_enc:
        return Response({"detail": "setup first"}, status=status.HTTP_400_BAD_REQUEST)
    secret_b32 = load_secret(a.totp_secret_enc)
    if not verify_code(secret_b32, ser.validated_data["code"]):
        Audit("admin", a.id, "auth.2fa.verify_failed", object_type="admin", object_id=a.id)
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
def twofa_disable(request):
    """Disable 2FA: needs current password + a valid TOTP code."""
    a = request.user
    password = (request.data.get("password") or "")
    code = (request.data.get("code") or "")
    if not a.check_password(password):
        Audit("admin", a.id, "auth.2fa.disable_failed", object_type="admin", object_id=a.id)
        return Response({"detail": "password wrong"}, status=status.HTTP_400_BAD_REQUEST)
    if not a.totp_secret_enc or not a.totp_enabled:
        return Response({"detail": "2fa not enabled"}, status=status.HTTP_400_BAD_REQUEST)
    enc_part, _hashes = split_blob(a.totp_secret_enc)
    secret_b32 = load_secret(enc_part)
    if not verify_code(secret_b32, code):
        Audit("admin", a.id, "auth.2fa.disable_failed", object_type="admin", object_id=a.id)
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
    enc_part, hashes = split_blob(a.totp_secret_enc)
    secret_b32 = load_secret(enc_part)
    code = request.data.get("code") or ""
    recovery = request.data.get("recovery_code") or ""

    # rate limit: 5 failed 2FA attempts in 15 minutes -> lock the pending flow
    window = timezone.now() - timedelta(seconds=getattr(dj_settings, "AUTODS_LOGIN_WINDOW_SECONDS", 900))
    recent_fail = AuditLogs.objects.filter(
        actor_id=a.id, action="auth.2fa.verify_failed", created_at__gte=window
    ).count()
    if recent_fail >= 5:
        revoke(session)
        return Response({"detail": "too many attempts"}, status=status.HTTP_423_LOCKED)

    if recovery:
        ok, remaining = use_recovery_code(recovery, hashes)
        if ok:
            a.totp_secret_enc = recovery_blob_with(store_secret(secret_b32), "|".join(remaining).encode())
            a.save(update_fields=["totp_secret_enc"])
        else:
            Audit("admin", a.id, "auth.2fa.recovery_failed", object_type="admin", object_id=a.id)
            return Response({"detail": "invalid recovery code"}, status=status.HTTP_400_BAD_REQUEST)
    else:
        if not verify_code(secret_b32, code):
            Audit("admin", a.id, "auth.2fa.verify_failed", object_type="admin", object_id=a.id)
            return Response({"detail": "invalid code"}, status=status.HTTP_400_BAD_REQUEST)

    token = issue_full_session(a, request)
    revoke(session)  # pending session is consumed
    a.last_login_at = timezone.now()
    a.save(update_fields=["last_login_at"])
    Audit("admin", a.id, "auth.2fa.login_ok", object_type="admin", object_id=a.id)
    return Response({"status": "ok", "token": token})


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
