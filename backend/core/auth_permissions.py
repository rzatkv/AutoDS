"""DRF authentication + permission classes for AutoDS.

Authentication: Bearer token (the issued session token). The token hash is
looked up in admin_sessions; idle timeout is enforced by sliding expires_at.
Permissions: `HasPermission("perm.code")` maps to role_permissions.
"""
from datetime import timedelta

from rest_framework.authentication import BaseAuthentication
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied
from rest_framework.permissions import BasePermission

from core.auth_session import is_active, touch
from core.models import Admin
from core.models_generated import AdminSessions, RolePermissions

_idle_seconds = None


def _idle_seconds():
    from django.conf import settings

    return getattr(settings, "AUTODS_IDLE_TIMEOUT_SECONDS", 1800)


class SessionAuthentication(BaseAuthentication):
    """Bearer <token> → Admin with a live, non-revoked, non-expired session."""

    keyword = "Bearer"

    def authenticate(self, request):
        auth = request.META.get("HTTP_AUTHORIZATION", "")
        if not auth.startswith(self.keyword + " "):
            return None
        token = auth[len(self.keyword) + 1:].strip()
        if not token:
            return None
        import hashlib

        token_hash = hashlib.sha256(token.encode()).hexdigest()
        session = (
            AdminSessions.objects.select_related("admin_id")
            .filter(token_hash=token_hash)
            .first()
        )
        if session is None:
            raise AuthenticationFailed("invalid session token")
        if not is_active(session):
            raise AuthenticationFailed("session expired or revoked")
        admin = session.admin_id
        if admin is None or not admin.is_active or admin.deleted_at is not None:
            raise AuthenticationFailed("admin inactive")
        touch(session)
        request.admin_session = session
        return (admin, token)


class HasPermission(BasePermission):
    """Usage: permission_classes = [HasPermission.with_perm('admins.manage')]"""

    def has_permission(self, request, view):
        required = getattr(self, "required_permission", None)
        if required is None:
            return True
        admin = request.user
        if admin is None or not getattr(admin, "id", None):
            return False
        return RolePermissions.objects.filter(
            role_id__admin_roles_role_id_set__admin_id=admin.id,
            permission_id__code=required,
        ).exists()


def with_perm(code):
    """Factory returning a configured HasPermission subclass."""

    class _P(HasPermission):
        required_permission = code

    return _P


class ReauthRequired(BasePermission):
    """Require a fresh re-auth (password+TOTP within the reauth window) performed
    via POST /auth/reauthenticate, recorded on the session (attributes stored on
    request.admin_session.reauth_at)."""

    message = "re-authentication required for this sensitive operation"

    def has_permission(self, request, view):
        session = getattr(request, "admin_session", None)
        if session is None:
            return False
        reauth_at = getattr(session, "reauth_at", None)
        if reauth_at is None:
            return False
        from django.utils import timezone

        window = getattr(_settings(), "AUTODS_REAUTH_WINDOW_SECONDS", 300)
        return (timezone.now() - reauth_at).total_seconds() <= window


def _settings():
    from django.conf import settings

    return settings
