"""Round 18 — Telegram-style active sessions.

AutoDS auth is Bearer-token based, NOT Django session cookies: the
server-side session record is the ``admin_sessions`` row (see
core.auth_session / core.auth_login). This module turns those rows into
the public sessions representation and terminates them.

Public id: the SHA-256 hex of the session token (``token_hash``). It is
an opaque key — it cannot be used as a credential (authentication needs
the raw token) — and it is stable for the life of the session, so the
frontend can DELETE by the id the list returned.

Location: always null. No IP-location source exists in this codebase
(the weather location is a per-admin city setting, not IP geolocation),
and a location must never be faked or guessed.

Pending 2FA sessions (short-lived rows created before TOTP passes) are
NOT listed: full sessions are born with ``last_active_at`` set, pending
rows leave it NULL.
"""
import socket

from django.utils import timezone

from core.models_generated import AdminSessions

# Throttle for last_active_at writes (mirrors core.auth_session.touch).
LAST_ACTIVE_THROTTLE_SECONDS = 60


def unpack_ip(packed):
    """Packed varbinary(16) IP -> display string, or None when unknown."""
    if not packed:
        return None
    if isinstance(packed, str):
        return packed or None
    try:
        if len(packed) == 4:
            return socket.inet_ntop(socket.AF_INET, bytes(packed))
        if len(packed) == 16:
            return socket.inet_ntop(socket.AF_INET6, bytes(packed))
    except (OSError, ValueError):
        return None
    return None


def parse_user_agent(ua):
    """Server-side UA parse -> (platform, browser, device).

    No external dependency; deliberately coarse — Telegram shows the
    same "Windows • Chrome" shape. Unknown parts stay "Unknown" rather
    than inventing a device.
    """
    ua = ua or ""
    if "Windows" in ua:
        platform = "Windows"
    elif "iPhone" in ua or "iPad" in ua:
        platform = "iOS"
    elif "Android" in ua:
        platform = "Android"
    elif "Macintosh" in ua or "Mac OS X" in ua:
        platform = "macOS"
    elif "Linux" in ua:
        platform = "Linux"
    else:
        platform = "Unknown"

    # Order matters: Edge and Opera UAs also contain "Chrome".
    if "Edg/" in ua:
        browser = "Edge"
    elif "OPR/" in ua or "Opera" in ua:
        browser = "Opera"
    elif "Firefox/" in ua:
        browser = "Firefox"
    elif "Chrome/" in ua:
        browser = "Chrome"
    elif "Safari/" in ua:
        browser = "Safari"
    else:
        browser = "Unknown"

    if platform == "Unknown" and browser == "Unknown":
        device = "Unknown"
    elif browser == "Unknown":
        device = platform
    elif platform == "Unknown":
        device = browser
    else:
        device = f"{platform} • {browser}"
    return platform, browser, device


def active_sessions_qs():
    """Live, full sessions only: not revoked, not expired, and born as
    a full session (last_active_at set — pending 2FA rows have NULL)."""
    return AdminSessions.objects.filter(
        revoked_at__isnull=True,
        expires_at__gt=timezone.now(),
        last_active_at__isnull=False,
    )


def serialize_session(session, current_token_hash=None, include_user=False):
    """One session row -> the contract dict. Never includes the raw
    token, a password hash, or any secret."""
    platform, browser, device = parse_user_agent(session.user_agent)
    last_active = session.last_active_at or session.created_at
    data = {
        "id": session.token_hash,
        "device": device,
        "platform": platform,
        "browser": browser,
        "ip": unpack_ip(session.ip),
        "location": None,
        "login_at": session.created_at,
        "last_active_at": last_active,
        "is_current": (
            current_token_hash is not None
            and session.token_hash == current_token_hash
        ),
    }
    if include_user:
        admin = session.admin_id
        data["user"] = {
            "id": admin.id if admin else None,
            "username": admin.username if admin else None,
        }
    return data


def terminate_session(session):
    """Revoke one row (idempotent). Revocation makes the next request
    with that token 401 — SessionAuthentication rejects revoked rows."""
    if session.revoked_at is None:
        session.revoked_at = timezone.now()
        session.save(update_fields=["revoked_at"])
        return True
    return False
