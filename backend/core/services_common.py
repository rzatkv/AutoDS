"""Shared primitives for the service layers (§1 dedup, 2026-11-30 round).

``services_services.py``, ``services_round.py`` and ``services_whmcs.py``
each re-implemented UUID/IP parsing, ISO date-time parsing and the
business-error type. They now live here exactly once; the old modules
re-export them so existing imports keep working with no behaviour change.
"""
import re
import socket
import uuid
from datetime import datetime, timezone as dt_timezone

from django.utils import timezone


class ServicesError(Exception):
    """Business/validation failure carrying the HTTP status the view returns."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


# ``RoundError`` (services_round) and ``Phase3Error`` (phase3_services) are
# the same shape; they stay separate classes for their own callers, but all
# three are plain ValueErrors carrying ``.status``.
OP_RE = re.compile(r"^op_[0-9A-Z]{26}$")


def parse_uuid(value):
    try:
        return uuid.UUID(str(value))
    except (ValueError, AttributeError, TypeError):
        return None


def uuid_bytes(value):
    parsed = parse_uuid(value)
    return parsed.bytes if parsed else None


def uuid_str(raw):
    if raw is None:
        return None
    if isinstance(raw, (bytes, bytearray)):
        return str(uuid.UUID(bytes=bytes(raw)))
    return str(raw)


def ip_str(raw):
    if not raw:
        return None
    data = bytes(raw)
    try:
        family = socket.AF_INET if len(data) == 4 else socket.AF_INET6
        return socket.inet_ntop(family, data)
    except OSError:
        return None


def parse_dt(value):
    """Parse an ISO date-time (or date) into an aware UTC datetime."""
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        text = str(value).strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            return None
    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt, dt_timezone.utc)
    return dt.astimezone(dt_timezone.utc)


# Backwards-compatible alias: services_services imported it as ``_parse_dt``.
_parse_dt = parse_dt


def api_service_status(db_status, used_bytes=0, quota_bytes=0,
                       next_due_date=None, archived_at=None):
    """Map the DB service status enum to the API status values (round 3,
    brief §5/§9.6): active | inactive | activating | limited
    (traffic exhausted) | not_renewed | expired | deleted. The DB
    'suspended' maps to 'inactive'; 'terminated' maps to 'deleted' when
    archived, else 'expired'. 'limited' wins over 'active' when usage has
    reached the quota; 'not_renewed' when the due date has passed."""
    if db_status == "terminated":
        return "deleted" if archived_at is not None else "expired"
    if db_status == "suspended":
        return "inactive"
    if db_status == "pending":
        return "activating"
    if db_status == "action_failed":
        return "inactive"
    if db_status == "active":
        quota = int(quota_bytes or 0)
        if quota > 0 and int(used_bytes or 0) >= quota:
            return "limited"
        if next_due_date is not None:
            from datetime import date as _date
            today = timezone.now().date()
            if isinstance(next_due_date, _date) and next_due_date < today:
                return "not_renewed"
        return "active"
    return "inactive"
