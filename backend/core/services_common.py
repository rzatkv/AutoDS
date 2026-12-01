"""Shared primitives for the service layers (§1 dedup, 2026-11-30 round).

``services_services.py``, ``services_round.py`` and ``services_whmcs.py``
each re-implemented UUID/IP parsing, ISO date-time parsing and the
business-error type. They now live here exactly once; the old modules
re-export them so existing imports keep working with no behaviour change.
"""
import csv
import io
import re
import socket
import uuid
from datetime import datetime, timezone as dt_timezone

from django.db.models import Sum
from django.utils import timezone

from core.crypto import encrypt
from core.models_generated import TrafficMonthlyUsage, TrafficPeriodUsage
from core.phase3_engine import mask_structure
from core.services_audit import Audit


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


def csv_text(headers, rows):
    """Render ``rows`` (dicts keyed by ``headers``) as CSV text.

    Was duplicated byte-for-byte as ``services_services._csv_text`` and
    ``phase4_services._csv``; both now delegate here.
    """
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(headers)
    for row in rows:
        writer.writerow([row.get(h, "") for h in headers])
    return output.getvalue()


def used_bytes_for_service_id(service_id):
    """Bytes consumed in a service's current period: the open period's
    used_bytes + adjustments, else the monthly rollup sum.

    Was duplicated as ``services_services._used_bytes_for`` (takes the
    service object) and ``services_round.service_used_bytes`` (takes the
    id); both now delegate here.
    """
    period = (
        TrafficPeriodUsage.objects.filter(
            service_id=service_id, closed_at__isnull=True
        )
        .order_by("-period_end")
        .first()
    )
    if period is not None:
        return max(0, int(period.used_bytes or 0) + int(period.adjust_bytes or 0))
    total = (
        TrafficMonthlyUsage.objects.filter(service_id=service_id)
        .aggregate(total=Sum("bytes_total"))["total"]
    )
    return int(total or 0)


def _jsonable(value):
    """Recursively convert datetime/date/UUID/Decimal/bytes to JSON-safe
    primitives. Audit payloads must be JSON-serialisable (Audit stores
    them in JSON columns); the *_out() dicts carry datetimes."""
    from datetime import date, datetime
    from decimal import Decimal

    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, (bytes, bytearray)):
        return bytes(value).hex()
    return value


def _audit(admin, action, object_type, object_id, before=None, after=None):
    """Write one audit row (secrets masked, payloads JSON-safe).

    Was triplicated in ``services_round``, ``phase3_services`` and
    ``phase6_services``. The three copies differed only cosmetically:
    phase3/phase6 skipped the ``_jsonable`` step (their payloads are
    already JSON-safe — strings/ints/bools/datetimes, and the models carry
    no DecimalField — so wrapping them changes no stored value; a bytes
    value would previously have raised in the JSON encoder and now stores
    as hex), phase6 listed the kwargs as (after, before) — all its call
    sites pass them by keyword — and phase6 did not return the row (no
    caller uses the return). ``object_id`` stores "" for None (the phase3
    behaviour; no caller in any module passes None).
    """
    return Audit(
        actor_type="admin" if admin is not None and getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None),
        action=action,
        object_type=object_type,
        object_id="" if object_id is None else str(object_id),
        before=_jsonable(mask_structure(before)) if before else None,
        after=_jsonable(mask_structure(after)) if after else None,
    )


def _reset_stale_lease(event, now):
    """Return a 'running' outbox event to 'pending' (stale-lease recovery).

    The identical 5-line body was duplicated in
    ``phase3_services.recover_expired_leases`` and
    ``phase6_services.dispatch_notifications``; each caller keeps its own
    logging/audit around the call, only the field reset is shared.
    """
    event.status = "pending"
    event.lease_until = None
    event.next_attempt_at = now
    event.last_error = "lease expired (crash recovery)"
    event.save(update_fields=["status", "lease_until", "next_attempt_at", "last_error"])


def _singleton(model):
    """Get-or-create the id=1 singleton settings row for ``model``.

    Was duplicated in ``services_new`` and ``services_round3``; both now
    import it from here (and re-export it — ``api_views_round3`` imports
    ``_singleton`` from ``services_new``).
    """
    obj, _ = model.objects.get_or_create(id=1, defaults={})
    return obj


def _configured(blob):
    """True when a secret blob is stored (secrets are never returned)."""
    return bool(blob)


def _enc(value):
    """Encrypt a settings secret; falsy values store as NULL.

    ``services_new`` already returned None for falsy values; the
    ``services_round3`` copy encrypted ``str(value)`` unconditionally, but
    every one of its call sites only passes a truthy value (generated API
    key secret, or guarded by ``if ...get("secret")``), so unifying on the
    falsy->None behaviour changes no exercised path.
    """
    if not value:
        return None
    return encrypt(str(value).encode("utf-8"))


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
