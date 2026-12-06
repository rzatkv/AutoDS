"""Session management: token issue/verify, idle + absolute expiry, revocation.

Tokens: 43-char urlsafe base64 (32 bytes entropy). Only the SHA-256 hex hash is
stored (admins.token_hash CHAR(64)). Idle timeout and absolute timeout come from
settings; Redis is a cache in front of MariaDB, MariaDB is authoritative.
"""
import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.utils import timezone


def generate_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def make_expiry(now=None) -> tuple:
    """Return (idle_deadline, absolute_deadline)."""
    now = now or timezone.now()
    idle = now + timedelta(seconds=getattr(settings, "AUTODS_IDLE_TIMEOUT_SECONDS", 1800))
    absolute = now + timedelta(hours=12)
    return idle, absolute


def check_expiry(expires_at, now=None) -> bool:
    """True if the session is still valid at `now` (absolute check)."""
    now = now or timezone.now()
    return expires_at is not None and expires_at > now


def touch(session, now=None):
    """Extend expires_at within the absolute window; returns True if extended.

    Also refreshes last_active_at, throttled to at most once per minute
    per session (round 18): the write is folded into this same save, so
    throttled requests cost no extra UPDATE at all.
    """
    now = now or timezone.now()
    idle_deadline, absolute_deadline = make_expiry(now)
    # enforce absolute: never extend beyond original absolute deadline, encoded as
    # expires_at = created_at + 12h; we simply re-set idle from now, capped by absolute.
    from datetime import timedelta
    created = session.created_at
    max_expiry = created + timedelta(hours=12)
    session.expires_at = min(idle_deadline, max_expiry)
    update_fields = ["expires_at"]
    last = getattr(session, "last_active_at", None)
    if last is None or (now - last).total_seconds() > 60:
        session.last_active_at = now
        update_fields.append("last_active_at")
    session.save(update_fields=update_fields)
    return session.expires_at > timezone.now()


def revoke(session):
    session.revoked_at = timezone.now()
    session.save(update_fields=["revoked_at"])


def is_active(session, now=None) -> bool:
    now = now or timezone.now()
    return session.revoked_at is None and check_expiry(session.expires_at, now)
