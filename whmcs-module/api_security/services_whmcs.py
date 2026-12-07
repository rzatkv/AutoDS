"""Business logic for WHMCS-triggered provisioning actions and usage widgets.

All actions are idempotent on (action, whmcs_service_id) via outbox_events
idempotency_key; a repeat returns the same outcome without re-executing.
Terminate never runs a router command — it only records the state change and
emits an outbox event consumed by Phase-3 jobs (docs/05 §6).
"""
import json
from datetime import timedelta

from django.utils import timezone

from api_security.circuit_breaker import CircuitOpenError
from core.models import Admin
from core.models_generated import (
    CustomerGroups,
    Customers,
    OutboxEvents,
    ServiceProfiles,
    Services,
)

BILLING_TO_MONTHS = {
    "monthly": 1,
    "quarterly": 3,
    "semiannual": 6,
    "annual": 12,
}


def _idem_key(action: str, whmcs_service_id: int) -> tuple:
    return f"whmcs:{action}:{whmcs_service_id}"


def _breaker():
    from api_security.circuit_breaker import CircuitBreaker
    return CircuitBreaker(name="whmcs")


def _customer_for(payload: dict) -> Customers:
    whmcs_client_id = int(payload.get("whmcs_client_id") or 0)
    existing = Customers.objects.filter(whmcs_client_id=whmcs_client_id).first()
    if existing:
        return existing
    cust_data = payload.get("customer") or {}
    return Customers.objects.create(
        whmcs_client_id=whmcs_client_id or 0,
        customer_type=cust_data.get("customer_type") or "unknown",
        display_name=cust_data.get("display_name") or f"WHMCS client {whmcs_client_id}",
        mobile_hash=None,
    )


def handle_whmcs_action(action: str, payload: dict) -> dict:
    """Dispatch a WHMCS action. Never raises for expected business cases;
    errors become {"success": False, "error": "..."}."""
    try:
        handler = {
            "create": _create,
            "suspend": _suspend,
            "unsuspend": _unsuspend,
            "terminate": _terminate,
            "change_package": _change_package,
            "renew": _renew,
            "sync": _sync,
            "reset_quota": _reset_quota,
            "dry_run": _dry_run,
        }[action]
    except KeyError:
        return {"success": False, "error": f"unknown action {action}"}

    # Idempotency: repeated (action, service) inside 24h returns the recorded result.
    idem = _idem_key(action, int(payload.get("whmcs_service_id") or 0))
    from django.core.cache import cache

    prior = cache.get(f"whmcs:idem:{idem}")
    if prior is not None:
        return prior  # already handled, no double-apply

    # Circuit breaker (D-69): while OPEN, reject immediately and queue in the
    # outbox so theWHMCS-side flusher can retry when the breaker recovers.
    breaker = _breaker()
    try:
        breaker.allow_request()
    except CircuitOpenError as e:
        svc_id = int(payload.get("whmcs_service_id") or 0)
        _outbox_event(
            action, svc_id,
            {"whmcs_service_id": svc_id, "circuit": "open",
             "retry_after": e.retry_after},
        )
        return {"success": False, "error": "circuit open — queued in outbox",
                "retry_after": e.retry_after}

    try:
        result = handler(payload)
    except Exception:
        breaker.record_failure()
        raise
    breaker.record_success()
    cache.set(f"whmcs:idem:{idem}", result, timeout=86400)
    return result


def _jsonable(value):
    """Recursively convert datetime/date/Decimal to JSON-safe primitives."""
    try:
        from datetime import datetime, date
        from decimal import Decimal
        import uuid as _uuid_mod
    except Exception:
        return value
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, bytes):
        return value.hex()
    if isinstance(value, _uuid_mod.UUID):
        return str(value)
    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    return value


def _outbox_event(action, service_id, payload, idem_key=None):
    OutboxEvents.objects.create(
        event_type=f"whmcs.{action}",
        aggregate_type="service",
        aggregate_id=str(service_id),
        payload=_jsonable(payload),
        idempotency_key=idem_key or f"whmcs:{action}:{service_id}:{int(timezone.now().timestamp())}",
        status="pending",
        attempts=0,
        next_attempt_at=timezone.now(),
    )


def _create(payload: dict) -> dict:
    whmcs_service_id = int(payload.get("whmcs_service_id") or 0)
    svc = Services.objects.filter(whmcs_service_id=whmcs_service_id).first()
    if svc:
        # Idempotency at DB level: same WHMCS service maps to the same AutoDS service.
        return {"success": True, "service_id": svc.id, "already_existed": True}

    customer = _customer_for(payload)
    group = CustomerGroups.objects.filter(
        name=str(payload.get("customer_group") or "default")
    ).first()
    if group is None:
        group = CustomerGroups.objects.create(name="default")

    # Identifier-only create (user rule 2026-11-29: creation is NOT
    # automatic — only the service identifier is generated at provisioning
    # time; the admin fills in router/source, quota, actions and group
    # afterwards in the AutoDS panel). The `provisioning` and `hardware`
    # blocks are deliberately IGNORED here: no quota, interface, VLAN,
    # IP range or NfSen binding is applied at create time. The WHMCS
    # module likewise sends identity only (see the AutoDS-WHMCS repo).
    #
    # The WHMCS `service` block is NOT provisioning — it is WHMCS's own
    # record of the service (billing cycle, registration/next-due dates),
    # so those fields ARE stored: renewal advances the period from the
    # stored next_due_date (WhmcsRenewTests), and the admin never fills
    # in billing dates by hand.
    service_block = payload.get("service") or {}
    billing_cycle = str(service_block.get("billing_cycle") or "monthly")
    now = timezone.now()
    period_start = _parse_date(service_block.get("registration_date")) or now
    next_due = _parse_date(service_block.get("next_due_date"))
    next_due_date = next_due.date() if next_due is not None else (now + timedelta(days=30)).date()
    period_end = next_due if next_due is not None else now + timedelta(days=30)
    profile_name = f"whmcs-{whmcs_service_id}"
    profile, _ = ServiceProfiles.objects.get_or_create(
        name=profile_name,
        defaults={
            "default_quota_bytes": 1,
            "default_action": "throttle",
        },
    )

    import uuid as uuid_mod

    # DDL-guarded FK: nfsen_source_id is NOT NULL. Each WHMCS-created service
    # starts with a shared lab NfSen source as an UNASSIGNED placeholder;
    # the per-service binding happens on the AutoDS side in phase 3 (not via
    # outbox_events, which has NO FK to nfsen_sources — see D-63). The
    # 1-byte quota is the same "unset" placeholder (the DDL CHECK requires
    # monthly_quota_bytes > 0); the admin sets the real quota via PATCH.
    from core.models_generated import NfsenSources

    nfsen, _ = NfsenSources.objects.get_or_create(
        name="lab-default",
        defaults={
            "uuid": uuid_mod.uuid4().bytes,
            "collector_host": "127.0.0.1",
            "flow_version": "v9",
            "data_root": "/var/nfsen",
        },
    )

    now = timezone.now()
    svc = Services.objects.create(
        uuid=uuid_mod.uuid4().bytes,
        public_id=f"svc-{whmcs_service_id}",
        whmcs_service_id=whmcs_service_id,
        nfsen_source_id=nfsen,
        customer_id=customer,
        customer_group_id=group,
        service_profile_id=profile,
        package="unassigned",
        monthly_quota_bytes=1,
        billing_cycle=billing_cycle,
        period_start=period_start,
        period_end=period_end,
        next_due_date=next_due_date,
        status="pending",
    )
    _outbox_event("create", svc.id, {
        "public_id": svc.public_id,
        "whmcs_service_id": whmcs_service_id,
        "identifier_only": True,
    })
    return {"success": True, "service_id": svc.id, "public_id": svc.public_id,
            "identifier_only": True}


def _suspend(payload: dict) -> dict:
    svc = _find(payload)
    if not svc:
        return {"success": False, "error": "service not found"}
    svc.status = "suspended"
    svc.save(update_fields=["status"])
    _outbox_event("suspend", svc.id, {"whmcs_service_id": svc.whmcs_service_id})
    return {"success": True, "service_id": svc.id, "status": "suspended"}


def _unsuspend(payload: dict) -> dict:
    svc = _find(payload)
    if not svc:
        return {"success": False, "error": "service not found"}
    svc.status = "active"
    svc.save(update_fields=["status"])
    _outbox_event("unsuspend", svc.id, {"whmcs_service_id": svc.whmcs_service_id})
    return {"success": True, "service_id": svc.id, "status": "active"}


def _terminate(payload: dict) -> dict:
    """Terminate: closes public_id and archives; NO router command from here —
    any interface clean-up is via an approved Command Template (docs/05 §6)."""
    svc = _find(payload)
    if not svc:
        return {"success": False, "error": "service not found"}
    svc.status = "terminated"
    svc.terminated_at = timezone.now()
    svc.archived_at = svc.terminated_at
    svc.save(update_fields=["status", "terminated_at", "archived_at"])
    _outbox_event("terminate", svc.id, {
        "whmcs_service_id": svc.whmcs_service_id,
        "termination_date": payload.get("termination_date"),
        "requires_template_cleanup": True,
    })
    return {"success": True, "service_id": svc.id, "status": "terminated", "archived": True}


def _parse_date(v):
    from django.utils.dateparse import parse_date, parse_datetime
    if not v:
        return None
    dt = parse_datetime(str(v))
    if dt:
        return dt
    d = parse_date(str(v))
    if d:
        from django.utils import timezone as tz
        import datetime as dt_mod
        return tz.make_aware(dt_mod.datetime.combine(d, dt_mod.time.min))
    return None


def _renew(payload: dict) -> dict:
    """Renewal: start of period = PREVIOUS next_due_date (kept); new next_due_date
    comes from WHMCS; periods are calendar-aligned (monthly/quarterly/semiannual/annual)."""
    svc = _find(payload)
    if not svc:
        return {"success": False, "error": "service not found"}
    new_due = _parse_date(payload.get("next_due_date"))
    months = BILLING_TO_MONTHS.get(payload.get("billing_cycle") or svc.billing_cycle, 1)
    # AutoDS keeps the previous next_due_date as the new period start
    old_due = svc.next_due_date
    svc.period_start = old_due or svc.period_end or timezone.now()
    if new_due is not None:
        svc.next_due_date = new_due.date() if hasattr(new_due, "date") else new_due
    else:
        from dateutil.relativedelta import relativedelta
        svc.next_due_date = (svc.period_start + relativedelta(months=months)).date()
    svc.period_end = svc.period_end or svc.period_start
    svc.status = "active"
    svc.restriction_state = "none"
    svc.save(update_fields=["period_start", "next_due_date", "period_end",
                            "status", "restriction_state"])
    _outbox_event("renew", svc.id, {
        "whmcs_service_id": svc.whmcs_service_id,
        "period_start": svc.period_start,
        "next_due_date": svc.next_due_date,
        "billing_cycle": payload.get("billing_cycle") or svc.billing_cycle,
    })
    return {"success": True, "service_id": svc.id,
            "period_start": svc.period_start, "next_due_date": svc.next_due_date}


def _change_package(payload: dict) -> dict:
    svc = _find(payload)
    if not svc:
        return {"success": False, "error": "service not found"}
    new_quota_gb = int(payload.get("package") or 0)

    svc.monthly_quota_bytes = new_quota_gb * (1024 ** 3)
    if svc.service_profile_id:
        svc.service_profile_id.default_quota_bytes = svc.monthly_quota_bytes
        svc.service_profile_id.save(update_fields=["default_quota_bytes"])
    new_due = _parse_date(payload.get("next_due_date"))
    if new_due:
        svc.next_due_date = new_due.date() if hasattr(new_due, "date") else new_due
    svc.save(update_fields=["monthly_quota_bytes", "next_due_date"])
    _outbox_event("change_package", svc.id, {
        "whmcs_service_id": svc.whmcs_service_id,
        "quota_gb": new_quota_gb,
        "billing_cycle": payload.get("billing_cycle"),
        "next_due_date": payload.get("next_due_date"),
        "requires_policy_and_command_update": True,
    })
    return {"success": True, "service_id": svc.id, "quota_gb": new_quota_gb}


def _sync(payload: dict) -> dict:
    """Pull fresh dates/status from WHMCS into the AutoDS service; used by the
    admin 'Sync now' button. Only dates/status are synced here (brief §4)."""
    svc = _find(payload)
    if not svc:
        return {"success": False, "error": "service not found"}
    updated = {}
    new_due = _parse_date(payload.get("next_due_date"))
    if new_due:
        svc.next_due_date = new_due.date() if hasattr(new_due, "date") else new_due
        updated["next_due_date"] = svc.next_due_date
    for k_src, k_dst, caster in [
        ("whmcs_status", "status", lambda x: x),
        ("billing_cycle", "billing_cycle", lambda x: x),
        ("termination_date", "terminated_at", None),
    ]:
        v = payload.get(k_src)
        if v:
            if k_dst == "terminated_at":
                svc.terminated_at = _parse_date(v)
            else:
                setattr(svc, k_dst, caster(v))
            updated[k_dst] = v
    svc.save()
    return {"success": True, "service_id": svc.id, "updated": updated}


def _reset_quota(payload: dict) -> dict:
    svc = _find(payload)
    if not svc:
        return {"success": False, "error": "service not found"}
    _outbox_event("reset_quota", svc.id, {"whmcs_service_id": svc.whmcs_service_id})
    return {"success": True, "queued": True}


def _dry_run(payload: dict) -> dict:
    svc = _find(payload)
    if not svc:
        return {"success": False, "error": "service not found"}
    _outbox_event("dry_run", svc.id, {"whmcs_service_id": svc.whmcs_service_id})
    return {"success": True, "queued": True}


def _find(payload: dict):
    sid = int(payload.get("whmcs_service_id") or 0)
    if sid:
        return Services.objects.filter(whmcs_service_id=sid, archived_at__isnull=True).first()
    return None


def usage_summary(service_id: int, payload: dict or None = None) -> dict:
    """Customer-safe usage summary (docs/05 §5.1).

    Round 3 (2026-12-01, remaining traffic): used bytes come from the
    SAME single source of truth as the panel serializer
    (services_common.used_bytes_for_service_id, also behind
    service_to_dict's used_bytes/remaining_bytes) — the previous code
    read ``period.bytes_total``, a column TrafficPeriodUsage does not
    have, so it silently fell back to adjust_bytes only and understated
    usage. Remaining is purchased − used, never below zero. The
    resolved traffic basis (traffic_basis) rides along so the WHMCS
    admin + customer views show WHICH basis the numbers were
    calculated on, like the panel popup. The Gb fields stay for
    backwards compatibility; the byte-exact fields are authoritative.
    """
    from core.services_common import used_bytes_for_service_id
    from core.services_services import resolve_traffic_basis

    svc = Services.objects.filter(id=service_id).first()
    if svc is None:
        raise ValueError("service not found")

    used_bytes = used_bytes_for_service_id(service_id)
    quota = svc.monthly_quota_bytes or 0
    period_start = svc.period_start
    period_end = svc.period_end
    # Restructure 1.1.4 (G13): total traffic PURCHASED via WHMCS and
    # still valid — kind="purchase" rows whose expiry is NULL (no
    # expiry recorded) or in the future. Expired rows are excluded.
    # These are informational only: the remaining* formula below is
    # UNCHANGED (quota − used), so no billing semantics change here.
    from core.models import TrafficRecord
    now = timezone.now()
    purchased_bytes = sum(
        int(r.bytes or 0)
        for r in TrafficRecord.objects.filter(
            service_id=service_id, kind="purchase")
        if r.expires_at is None or r.expires_at > now)
    return {
        "publicId": svc.public_id,
        "periodStart": period_start.isoformat() if period_start else None,
        "periodEnd": period_end.isoformat() if period_end else None,
        "quotaGb": round(quota / 1024 ** 3, 2),
        "usedGb": round(used_bytes / 1024 ** 3, 2),
        "remainingGb": round(max(0, quota - used_bytes) / 1024 ** 3, 2),
        "quotaBytes": quota,
        "usedBytes": used_bytes,
        "remainingBytes": max(0, quota - used_bytes),
        "purchasedGb": round(purchased_bytes / 1024 ** 3, 2),
        "purchasedBytes": purchased_bytes,
        "traffic_basis": resolve_traffic_basis(svc),
        "usedPercent": round(used_bytes * 100 / quota, 1) if quota else 0,
        "restrictionLabel": svc.restriction_state.title(),
        "lastUpdated": timezone.now().isoformat(),
        "stale": False,
    }


def usage_daily(service_id: int, payload: dict or None = None) -> dict:
    """Daily usage of the last 30 days for the client area chart."""
    from core.models_generated import TrafficDailyUsage

    rows = (TrafficDailyUsage.objects
            .filter(service_id=service_id)
            .order_by("-bucket_start")[:30])
    return {
        "daily": [
            {"date": r.bucket_start.date().isoformat(),
             "usedGb": round(int(r.bytes_total or 0) / 1024 ** 3, 2)}
            for r in rows
        ],
        "alerts": [],
    }
