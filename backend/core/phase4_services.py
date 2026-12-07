"""Phase 4 services: usage collection, aggregation, alerts, dashboard, reports.

Mock-only. This module reads no nfcapd files, opens no network connection and
never sends a real email or SMS. Only the isolated MariaDB databases are used.
"""
from datetime import datetime, timedelta, timezone as dt_timezone

from django.db import transaction
from django.utils import timezone

from core.models import Admin as Admins
from core.models_generated import (
    Notifications,
    Services,
    TrafficAlerts,
    TrafficAdjustments,
    TrafficDailyUsage,
    TrafficHourlyUsage,
    TrafficMonthlyUsage,
    TrafficPeriodUsage,
    TrafficRawUsage,
)
from core.phase3_services import log_system
from core.services_audit import Audit
from core.services_common import csv_text

THRESHOLDS = (50, 80, 90, 95, 100)  # docs/07 §9
SEVERITY = {50: "info", 80: "warning", 90: "critical", 95: "critical", 100: "critical"}
BUCKET_SECONDS = 300  # docs/07 §2


class Phase4Error(ValueError):
    """Business rule or validation failure; views map it to HTTP 400."""


def _now():
    return timezone.now()


def _as_utc(value):
    if isinstance(value, str):
        text = value.strip().replace("Z", "+00:00")
        value = datetime.fromisoformat(text)
    if timezone.is_naive(value):
        value = timezone.make_aware(value, dt_timezone.utc)
    return value.astimezone(dt_timezone.utc).replace(microsecond=0)


def _align_or_error(value):
    value = _as_utc(value)
    if value.second != 0 or value.minute % 5 != 0:
        raise Phase4Error("bucket_start must be aligned to a 5-minute UTC boundary")
    return value


def _metric(row, direction):
    if direction == "in":
        return int(row["bytes_in"])
    if direction == "out":
        return int(row["bytes_out"])
    return int(row["bytes_in"]) + int(row["bytes_out"])


# ------------------------------------------------------------- collection --

@transaction.atomic
def collect_usage(service, source, buckets, admin=None):
    """UPSERT 5-minute mock buckets, then recompute aggregates and alerts."""
    if int(source.id) != int(service.nfsen_source_id_id):
        raise Phase4Error("source does not belong to the service")
    if not isinstance(buckets, list) or not buckets:
        raise Phase4Error("buckets must be a non-empty list")
    sampling = max(1, int(source.sampling_rate or 1))
    created = 0
    updated = 0
    seen = set()
    for bucket in buckets:
        start = _align_or_error(bucket["bucket_start"])
        if start in seen:
            raise Phase4Error("duplicate bucket_start in payload")
        seen.add(start)
        bytes_in = int(bucket.get("bytes_in", 0))
        bytes_out = int(bucket.get("bytes_out", 0))
        if bytes_in < 0 or bytes_out < 0:
            raise Phase4Error("byte counters must be non-negative")
        incomplete = bool(bucket.get("is_incomplete", False))
        defaults = {
            "bytes_in": bytes_in * sampling,
            "bytes_out": bytes_out * sampling,
            "is_incomplete": incomplete,
            "collected_at": _now(),
        }
        obj, was_created = TrafficRawUsage.objects.update_or_create(
            service_id=int(service.id),
            nfsen_source_id=int(source.id),
            bucket_start=start,
            defaults=defaults,
        )
        if was_created:
            created += 1
        else:
            updated += 1
    recompute_aggregates(service)
    period = ensure_period(service)
    created_alerts = evaluate_alerts(service, period, admin)
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None),
        action="usage.collected",
        object_type="service",
        object_id=str(service.id),
        after={"created": created, "updated": updated, "source_id": int(source.id)},
    )
    log_system("info", "collector", "usage collected", {
        "service_id": int(service.id), "created": created,
        "updated": updated, "sampling_rate": sampling,
    })
    return {
        "created": created, "updated": updated,
        "period_id": period.id, "alerts_created": len(created_alerts),
        "real_nfsen_contacted": False,
    }


def recompute_aggregates(service):
    """Rebuild hourly, daily and monthly rows from raw buckets (idempotent)."""
    rows = list(TrafficRawUsage.objects.filter(service_id=int(service.id)))
    hourly = {}
    daily = {}
    monthly = {}
    for row in rows:
        start = row.bucket_start
        hkey = start.replace(minute=0, second=0)
        dkey = start.date()
        mkey = service.period_start
        for target, key in ((hourly, hkey), (daily, dkey), (monthly, mkey)):
            acc = target.setdefault(key, {"in": 0, "out": 0, "incomplete": False})
            acc["in"] += int(row.bytes_in)
            acc["out"] += int(row.bytes_out)
            acc["incomplete"] = acc["incomplete"] or bool(row.is_incomplete)
    for model, mapping, field in (
        (TrafficHourlyUsage, hourly, "period_start"),
        (TrafficDailyUsage, daily, "period_start"),
        (TrafficMonthlyUsage, monthly, "period_start"),
    ):
        for key, acc in mapping.items():
            model.objects.update_or_create(
                service_id=service, **{field: key},
                defaults={
                    "bytes_in": acc["in"], "bytes_out": acc["out"],
                    "is_incomplete": acc["incomplete"], "updated_at": _now(),
                },
            )
    return {"hourly": len(hourly), "daily": len(daily), "monthly": len(monthly)}


def ensure_period(service, reason=None):
    """One row per (service, period_start); updates totals without deleting history."""
    period, _ = TrafficPeriodUsage.objects.get_or_create(
        service_id=service,
        period_start=service.period_start,
        defaults={
            "period_end": service.period_end,
            "quota_bytes": int(service.monthly_quota_bytes),
            "used_bytes": 0,
            "adjust_bytes": 0,
            "created_at": _now(),
            "updated_at": _now(),
        },
    )
    direction = service.quota_direction or "total"
    rows = TrafficRawUsage.objects.filter(
        service_id=int(service.id),
        bucket_start__gte=service.period_start,
        bucket_start__lt=service.period_end,
    )
    used = sum(_metric({"bytes_in": r.bytes_in, "bytes_out": r.bytes_out}, direction)
               for r in rows)
    adjust = sum(
        a.delta_bytes for a in TrafficAdjustments.objects.filter(
            service_id=int(service.id), period_start=service.period_start
        )
    )
    period.used_bytes = used
    period.adjust_bytes = adjust
    period.is_incomplete = any(bool(r.is_incomplete) for r in rows)
    period.updated_at = _now()
    if reason:
        period.reset_reason = reason
    period.save(update_fields=[
        "used_bytes", "adjust_bytes", "is_incomplete", "updated_at", "reset_reason",
    ])
    return period


def reset_period(service, reason="manual", admin=None):
    """Close the current billing period and open a new one; idempotent."""
    if reason not in ("billing_cycle", "manual", "renewal"):
        raise Phase4Error("invalid reset reason")
    current = TrafficPeriodUsage.objects.filter(
        service_id=service, period_start=service.period_start
    ).first()
    if current and current.closed_at is None:
        current.closed_at = _now()
        current.reset_reason = reason
        current.save(update_fields=["closed_at", "reset_reason", "updated_at"])
        Audit(
            actor_type="admin" if getattr(admin, "id", None) else "system",
            actor_id=getattr(admin, "id", None), action="usage.period_closed",
            object_type="service", object_id=str(service.id),
            after={"period_start": str(service.period_start), "reason": reason},
        )
    new_period = ensure_period(service, reason=reason)
    log_system("info", "collector", "usage period reset", {
        "service_id": int(service.id), "reason": reason,
    })
    return new_period


# ---------------------------------------------------------------- summary --

def effective_used(period):
    return max(0, int(period.used_bytes) + int(period.adjust_bytes or 0))


def usage_summary(service):
    period = TrafficPeriodUsage.objects.filter(
        service_id=service, period_start=service.period_start
    ).first()
    if period is None:
        period = ensure_period(service)
    quota = int(period.quota_bytes)
    used = effective_used(period)
    remaining = max(0, quota - used)
    percent = round(used / quota * 100, 2) if quota > 0 else 0.0
    last = TrafficRawUsage.objects.filter(service_id=int(service.id)).order_by(
        "-bucket_start").first()
    metric_rows = TrafficRawUsage.objects.filter(
        service_id=int(service.id),
        bucket_start__gte=service.period_start,
        bucket_start__lt=service.period_end,
    )
    bytes_in = sum(int(r.bytes_in) for r in metric_rows)
    bytes_out = sum(int(r.bytes_out) for r in metric_rows)
    return {
        "service_id": int(service.id),
        "public_id": service.public_id,
        "period_start": service.period_start,
        "period_end": service.period_end,
        "quota_bytes": quota,
        "used_bytes": used,
        "raw_used_bytes": int(period.used_bytes),
        "adjust_bytes": int(period.adjust_bytes or 0),
        "remaining_bytes": remaining,
        "used_percent": percent,
        "bytes_in": bytes_in,
        "bytes_out": bytes_out,
        "quota_direction": service.quota_direction or "total",
        "is_incomplete": bool(period.is_incomplete),
        "last_collected_at": last.collected_at if last else None,
    }


def global_usage_summary():
    """Global aggregate for the dashboard UsageWidget: the same shape as
    usage_summary(), summed over every live (non-archived) service's
    CURRENT period. A service with no period row yet contributes 0 —
    the aggregate never creates period rows (a GET must not write).
    Empty fleet → all zeros, public_id "ALL", service_id 0."""
    quota = used = raw_used = adjust = bytes_in = bytes_out = 0
    incomplete = False
    last_collected = None
    period_start = period_end = None
    for service in Services.objects.filter(archived_at__isnull=True):
        period = TrafficPeriodUsage.objects.filter(
            service_id=service, period_start=service.period_start
        ).first()
        if period is None:
            continue
        quota += int(period.quota_bytes)
        used += effective_used(period)
        raw_used += int(period.used_bytes)
        adjust += int(period.adjust_bytes or 0)
        incomplete = incomplete or bool(period.is_incomplete)
        rows = TrafficRawUsage.objects.filter(
            service_id=int(service.id),
            bucket_start__gte=service.period_start,
            bucket_start__lt=service.period_end,
        )
        bytes_in += sum(int(r.bytes_in) for r in rows)
        bytes_out += sum(int(r.bytes_out) for r in rows)
        last = TrafficRawUsage.objects.filter(
            service_id=int(service.id)
        ).order_by("-bucket_start").first()
        if last is not None and (
            last_collected is None or last.collected_at > last_collected
        ):
            last_collected = last.collected_at
        if period_start is None or service.period_start < period_start:
            period_start = service.period_start
        if period_end is None or service.period_end > period_end:
            period_end = service.period_end
    remaining = max(0, quota - used)
    percent = round(used / quota * 100, 2) if quota > 0 else 0.0
    return {
        "service_id": 0,
        "public_id": "ALL",
        "period_start": period_start,
        "period_end": period_end,
        "quota_bytes": quota,
        "used_bytes": used,
        "raw_used_bytes": raw_used,
        "adjust_bytes": adjust,
        "remaining_bytes": remaining,
        "used_percent": percent,
        "bytes_in": bytes_in,
        "bytes_out": bytes_out,
        "quota_direction": "total",
        "is_incomplete": incomplete,
        "last_collected_at": last_collected,
    }


def series(service, granularity="daily", date_from=None, date_to=None):
    """Daily (existing table), weekly (derived), monthly (billing period)."""
    if granularity not in ("daily", "weekly", "monthly"):
        raise Phase4Error("granularity must be daily, weekly or monthly")
    if granularity == "monthly":
        rows = TrafficMonthlyUsage.objects.filter(service_id=service)
    else:
        rows = TrafficDailyUsage.objects.filter(service_id=service)
    if date_from:
        rows = rows.filter(period_start__gte=_as_utc(date_from))
    if date_to:
        rows = rows.filter(period_start__lte=_as_utc(date_to))
    rows = list(rows.order_by("period_start"))
    if granularity == "daily":
        buckets = [(r.period_start.isoformat(), r) for r in rows]
    elif granularity == "monthly":
        buckets = [(r.period_start.isoformat(), r) for r in rows]
    else:
        grouped = {}
        for row in rows:
            iso = row.period_start.isocalendar()
            key = "%d-W%02d" % (iso[0], iso[1])
            acc = grouped.setdefault(key, {"in": 0, "out": 0, "incomplete": False})
            acc["in"] += int(row.bytes_in)
            acc["out"] += int(row.bytes_out)
            acc["incomplete"] = acc["incomplete"] or bool(row.is_incomplete)
        return [{"period": key, "bytes_in": acc["in"], "bytes_out": acc["out"],
                 "bytes_total": acc["in"] + acc["out"],
                 "is_incomplete": acc["incomplete"]} for key, acc in grouped.items()]
    return [{"period": key, "bytes_in": int(r.bytes_in), "bytes_out": int(r.bytes_out),
             "bytes_total": int(r.bytes_in) + int(r.bytes_out),
             "is_incomplete": bool(r.is_incomplete)} for key, r in buckets]


# ----------------------------------------------------------------- alerts --

def evaluate_alerts(service, period=None, admin=None):
    """One alert per threshold per period; never alert on incomplete data."""
    period = period or TrafficPeriodUsage.objects.filter(
        service_id=service, period_start=service.period_start
    ).first()
    if period is None:
        return []
    if period.is_incomplete:
        log_system("warn", "notifier", "quota alerts suppressed: incomplete data", {
            "service_id": int(service.id),
        })
        return []
    percent = round(effective_used(period) / int(period.quota_bytes) * 100, 2)
    created = []
    for threshold in THRESHOLDS:
        if percent < threshold:
            continue
        alert, was_created = TrafficAlerts.objects.get_or_create(
            service_id=service,
            period_start=service.period_start,
            threshold_percent=threshold,
            defaults={"triggered_at": _now()},
        )
        if not was_created:
            continue
        _create_notifications(service, alert, threshold, admin)
        created.append(alert)
    return created


def _create_notifications(service, alert, threshold, admin=None):
    severity = SEVERITY[threshold]
    title_en = "Quota alert %d%% - %s" % (threshold, service.public_id)
    title_fa = "هشدار سهمیه %d درصد - %s" % (threshold, service.public_id)
    Notifications.objects.create(
        type="quota", severity=severity, title_en=title_en, title_fa=title_fa,
        object_type="service", object_id=str(service.id), status="new",
    )
    admins = Admins.objects.filter(
        is_active=True, deleted_at__isnull=True,
        admin_roles_admin_id_set__role_id__code="super_admin",
    ).distinct()
    for target in admins:
        Notifications.objects.create(
            type="quota", severity=severity, title_en=title_en, title_fa=title_fa,
            object_type="admin", object_id=str(target.id), status="new",
        )
    log_system(
        "warn" if severity != "info" else "info", "notifier",
        "quota alert recorded (no email/SMS sent)",
        {"service_id": int(service.id), "threshold": threshold,
         "severity": severity, "channel": "mock", "user_notified": False,
         "admin_notified": admins.count(), "alert_id": int(alert.id)},
    )
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="alert.created",
        object_type="traffic_alert", object_id=str(alert.id),
        after={"threshold": threshold, "severity": severity},
    )


def alerts_for(service):
    rows = TrafficAlerts.objects.filter(
        service_id=service, period_start=service.period_start
    ).order_by("threshold_percent")
    return [{
        "id": int(r.id), "threshold_percent": int(r.threshold_percent),
        "severity": SEVERITY[int(r.threshold_percent)],
        "triggered_at": r.triggered_at,
        "acknowledged_at": r.acknowledged_at,
    } for r in rows]


def global_alerts():
    """Global aggregate for the dashboard AlertsWidget / topbar bell:
    every live service's current-period alerts, each tagged with its
    service_public_id, newest first."""
    out = []
    for service in Services.objects.filter(archived_at__isnull=True):
        for alert in alerts_for(service):
            alert["service_public_id"] = service.public_id
            out.append(alert)
    out.sort(
        key=lambda a: (
            a["triggered_at"] is not None,
            a["triggered_at"] or datetime.min.replace(tzinfo=dt_timezone.utc),
        ),
        reverse=True,
    )
    return out


def notifications_for(service, recipient=None):
    qs = Notifications.objects.filter(object_type="service", object_id=str(service.id))
    if recipient == "admin":
        qs = Notifications.objects.filter(
            type="quota",
            object_id__in=list(
                Admins.objects.filter(
                    is_active=True, admin_roles_admin_id_set__role_id__code="super_admin"
                ).values_list("id", flat=True)
            ),
        )
    return [{
        "id": int(r.id), "type": r.type, "severity": r.severity,
        "title_en": r.title_en, "title_fa": r.title_fa,
        "object_type": r.object_type, "status": r.status,
        "created_at": r.created_at, "channel": "mock",
    } for r in qs.order_by("-created_at")[:200]]


# ------------------------------------------------------------ dashboard ----

def dashboard(service):
    """Admin-safe view: no device, interface, IP, iLO or source identifiers."""
    return {
        "service": {"id": int(service.id), "public_id": service.public_id},
        "summary": usage_summary(service),
        "charts": {
            "daily": series(service, "daily"),
            "weekly": series(service, "weekly"),
            "monthly": series(service, "monthly"),
        },
        "alerts": alerts_for(service),
        "real_nfsen_contacted": False,
    }


# ---------------------------------------------------------------- reports --

def _csv(headers, rows):
    # Was a byte-identical copy of services_services._csv_text; the body
    # now lives once in services_common.csv_text.
    return csv_text(headers, rows)


def usage_report(service, granularity="daily", fmt="json", date_from=None, date_to=None):
    data = series(service, granularity, date_from, date_to)
    headers = ["period", "bytes_in", "bytes_out", "bytes_total", "is_incomplete"]
    if fmt == "csv":
        return {"format": "csv", "body": _csv(headers, data)}
    if fmt != "json":
        raise Phase4Error("format must be json or csv")
    return {"format": "json", "rows": data}


def global_usage_report(granularity="daily", fmt="json", date_from=None, date_to=None):
    """Global aggregate for the dashboard ReportsWidget: the per-service
    series merged by period (bytes summed, incomplete OR-ed)."""
    merged = {}
    for service in Services.objects.filter(archived_at__isnull=True):
        for row in series(service, granularity, date_from, date_to):
            acc = merged.setdefault(row["period"], {
                "period": row["period"], "bytes_in": 0, "bytes_out": 0,
                "bytes_total": 0, "is_incomplete": False,
            })
            acc["bytes_in"] += int(row["bytes_in"])
            acc["bytes_out"] += int(row["bytes_out"])
            acc["bytes_total"] += int(row["bytes_total"])
            acc["is_incomplete"] = acc["is_incomplete"] or bool(row["is_incomplete"])
    data = [merged[key] for key in sorted(merged)]
    headers = ["period", "bytes_in", "bytes_out", "bytes_total", "is_incomplete"]
    if fmt == "csv":
        return {"format": "csv", "body": _csv(headers, data)}
    if fmt != "json":
        raise Phase4Error("format must be json or csv")
    return {"format": "json", "rows": data}


def alerts_report(service, fmt="json"):
    data = alerts_for(service)
    headers = ["id", "threshold_percent", "severity", "triggered_at", "acknowledged_at"]
    if fmt == "csv":
        return {"format": "csv", "body": _csv(headers, data)}
    if fmt != "json":
        raise Phase4Error("format must be json or csv")
    return {"format": "json", "rows": data}
