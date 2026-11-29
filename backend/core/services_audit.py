"""Audit log helper — one call, consistent shape, never logs secrets."""
import socket
from django.utils import timezone

from core.models_generated import AuditLogs


def _ipb(ip):
    if not ip or isinstance(ip, bytes):
        return ip or b""
    try:
        return socket.inet_pton(socket.AF_INET, ip)
    except OSError:
        try:
            return socket.inet_pton(socket.AF_INET6, ip)
        except OSError:
            return b""


def Audit(actor_type, actor_id, action, object_type=None, object_id=None,
          ip=None, request_id=None, before=None, after=None):
    """Write one audit entry. `before`/`after` are JSON-serialisable dicts of
    changed fields only — NEVER include passwords, TOTP codes or secrets."""
    return AuditLogs.objects.create(
        actor_type=actor_type,
        actor_id=actor_id,
        action=action,
        object_type=object_type,
        object_id=object_id,
        ip=_ipb(ip),
        request_id=request_id,
        before_json=before,
        after_json=after,
        created_at=timezone.now(),
    )
