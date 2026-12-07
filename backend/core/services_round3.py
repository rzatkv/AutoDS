"""Service layer for the 2026-11-30 round 3 (dashboard widgets / menus /
WHMCS module rework, brief §2–§9) plus §9 items 16–18: the 5-minute
WHMCS usage webhook + NfSen pull cycles, two-direction webhook settings,
and the customer-visibility toggles.

Conventions follow the earlier rounds: plain functions raising
ServicesError, ``*_out`` dict builders, secrets encrypted at rest and
never returned. Nothing here opens a real connection to WHMCS, a router
or an NfSen collector except the outbound webhook POST itself (urllib /
requests to the admin-configured URL, HMAC-signed exactly like the
inbound WHMCS scheme: ``METHOD|path|timestamp|nonce|sha256(body)``).
The NfSen pull is mock data, marked ``{"source": "mock"}`` — the live
NfSen integration is explicitly mock today.
"""
import hashlib
import hmac as hmac_mod
import ipaddress
import json
import secrets
import time
import uuid
from datetime import timedelta, timezone as dt_timezone

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone

from core.crypto import decrypt, encrypt
from core.hmac_hash import blind_index, normalize_mobile
from core.models import (
    INBOUND_WEBHOOK_EVENTS,
    MODULE_LOG_CATEGORIES,
    OUTBOUND_WEBHOOK_EVENTS,
    ActionLog,
    DashboardLayout,
    DeviceActionShell,
    ModuleLog,
    SyncSettings,
    TrafficPackage,
    TrafficRecord,
    WebhookDelivery,
    WebhookSettings,
    WhmcsModuleSettings,
)
from core.models_generated import (
    ApiKeys,
    CustomerGroups,
    CustomerIndividualProfiles,
    Customers,
    Devices,
    NetworkPolicies,
    PolicyAssignments,
    Services,
    TrafficDailyUsage,
    TrafficHourlyUsage,
    TrafficPeriodUsage,
    TrafficRawUsage,
)
from core.phase3_services import log_system
from core.phase4_services import ensure_period, evaluate_alerts
from core.services_common import (  # noqa: F401  (_singleton/_configured/_enc re-exported)
    ServicesError,
    _configured,
    _enc,
    _singleton,
    api_service_status,
    ip_str,
    uuid_str,
)
from core.services_round import (
    effective_exhaustion_action,
    group_out,
    service_used_bytes,
)
from core.services_services import (
    MANUAL_WHMCS_ID_BASE,
    get_device_by_uuid,
    get_service_by_uuid_or_id,
    nfsen_server_for_service,
)

TIMESTAMP_WINDOW = 300  # ±300 s, same as the inbound WHMCS scheme (D-06)
NONCE_TTL = 600  # 10 min nonce memory, same as whmcs_verify
WEBHOOK_MAX_ATTEMPTS = 3
WEBHOOK_BACKOFF_SECONDS = (1, 2)  # bounded retries, then the cycle gives up
API_KEY_SCOPES = (
    "whmcs", "services.read", "services.write",
    "usage.read", "usage.write", "nfsen.read",
)


# ---------------------------------------------------------------------------
# small helpers
# ---------------------------------------------------------------------------

def _dec(blob):
    if not blob:
        return None
    try:
        return decrypt(bytes(blob)).decode("utf-8")
    except Exception:
        return None


def log_module(category, message, service=None, service_public_id=""):
    """Write one WHMCS module log row (brief §9.15)."""
    if category not in MODULE_LOG_CATEGORIES:
        raise ServicesError("unknown module log category: %s" % category, 400)
    return ModuleLog.objects.create(
        category=category,
        message=str(message)[:500],
        service=service,
        service_public_id=service_public_id or (
            service.public_id if service is not None else ""),
    )


def module_settings():
    return _singleton(WhmcsModuleSettings)


def module_settings_out(cfg):
    return {
        # §9 item 18: customer-visibility toggles, all default ON.
        # Money (currency/VAT) lives ONLY in the WHMCS module, never here.
        "show_usage_graph": bool(cfg.show_usage_graph),
        "show_usage_log": bool(cfg.show_usage_log),
        "show_purchase_log": bool(cfg.show_purchase_log),
    }


def update_module_settings(data, admin=None):
    cfg = module_settings()
    for flag in ("show_usage_graph", "show_usage_log", "show_purchase_log"):
        if flag in data:
            setattr(cfg, flag, bool(data[flag]))
    cfg.updated_by_id = getattr(admin, "id", None)
    cfg.save()
    return cfg


def sync_settings():
    return _singleton(SyncSettings)


def get_sync_interval():
    return int(sync_settings().interval_minutes or 5)


def update_sync_settings(data, admin=None):
    cfg = sync_settings()
    if "interval_minutes" in data:
        minutes = data["interval_minutes"]
        if isinstance(minutes, bool) or not isinstance(minutes, int):
            raise ServicesError("interval_minutes must be an integer", 400)
        if minutes < 1 or minutes > 60:
            raise ServicesError("interval_minutes must be 1..60", 400)
        cfg.interval_minutes = minutes
    cfg.updated_by_id = getattr(admin, "id", None)
    cfg.save()
    return cfg


def _service_api_status(svc):
    used = service_used_bytes(svc.id)
    return api_service_status(
        svc.status, used, int(svc.monthly_quota_bytes or 0),
        svc.next_due_date, svc.archived_at), used


# ---------------------------------------------------------------------------
# dashboard (§2)
# ---------------------------------------------------------------------------

def dashboard_stats():
    """Exactly the four stat cards: active services, inactive services,
    active customers with an active service, customers with an expired or
    deleted service (and no active one)."""
    active = inactive = 0
    customers_active = set()
    customers_expired = set()
    for svc in Services.objects.filter(archived_at__isnull=True):
        status, _used = _service_api_status(svc)
        if status == "active":
            active += 1
            customers_active.add(svc.customer_id_id)
        elif status == "inactive":
            inactive += 1
        elif status in ("expired", "deleted"):
            customers_expired.add(svc.customer_id_id)
    # Terminated-but-archived services still count as expired/deleted for
    # their customer (the row is never hard-deleted).
    for svc in Services.objects.filter(archived_at__isnull=False):
        customers_expired.add(svc.customer_id_id)
    customers_expired -= customers_active
    return {
        "active_services": active,
        "inactive_services": inactive,
        "active_customers_with_active_service": len(customers_active),
        "customers_with_expired_or_deleted_service": len(customers_expired),
    }


def _customer_mobile(customer):
    if not customer.mobile_enc:
        return None
    try:
        return decrypt(bytes(customer.mobile_enc)).decode("utf-8")
    except Exception:
        return None


def recent_customers(limit=10):
    rows = []
    for c in Customers.objects.filter(
            deleted_at__isnull=True).order_by("-created_at")[:max(1, min(50, limit))]:
        rows.append({
            "id": c.id,
            "full_name": c.display_name,
            "email": c.email,
            "mobile": _customer_mobile(c),
            "whmcs_user_id": c.whmcs_user_id,
            "created_at": c.created_at,
        })
    return rows


def high_usage_services(limit=10):
    scored = []
    for svc in Services.objects.filter(archived_at__isnull=True):
        status, used = _service_api_status(svc)
        quota = int(svc.monthly_quota_bytes or 0)
        percent = round(used / quota * 100, 1) if quota else 0
        scored.append((percent, svc, used, quota, status))
    scored.sort(key=lambda item: item[0], reverse=True)
    rows = []
    for percent, svc, used, quota, status in scored[:max(1, min(50, limit))]:
        rows.append({
            "public_id": svc.public_id,
            "customer": svc.customer_id.display_name if svc.customer_id_id else None,
            "used_bytes": used,
            "monthly_quota_bytes": quota,
            "used_percent": percent,
            "status": status,
        })
    return rows


def _device_type(dev):
    # Round 17: the device's category lives in `role` (router / switch /
    # firewall / ilo / monitor) since migration 0015 — device_type is the
    # OS family ('cisco_ios') for ALL devices now. The old code read
    # device_type, so every switch-role device was mislabelled "router"
    # on the dashboard. The device_type heuristic stays only as a
    # fallback for rows written before the role column existed (those
    # stored the role in device_type). The dashboard contract stays
    # two-valued ("router" / "switch").
    role = (getattr(dev, "role", "") or "").lower()
    if role in ("router", "switch"):
        return role
    dtype = (dev.device_type or "").lower()
    return "switch" if "switch" in dtype else "router"


def active_devices():
    rows = []
    for dev in Devices.objects.filter(
            is_active=True, deleted_at__isnull=True).order_by("name"):
        rows.append({
            "id": uuid_str(dev.uuid),
            "name": dev.name,
            "type": _device_type(dev),
            "ip": ip_str(dev.mgmt_ip),
            "status": "active",
        })
    return rows


def last_activated_packages(limit=10):
    rows = []
    for rec in TrafficRecord.objects.filter(kind="purchase").select_related(
            "service", "package").order_by("-created_at")[:max(1, min(50, limit))]:
        svc = rec.service
        rows.append({
            "id": rec.id,
            "name": rec.package.name if rec.package_id else (svc.package if svc else None),
            "customer": svc.customer_id.display_name if svc and svc.customer_id_id else None,
            "service_public_id": svc.public_id if svc else None,
            "activated_at": rec.created_at,
        })
    return rows


def hourly_traffic():
    """Daily traffic chart, 00:00 through the current hour (server local
    time), one entry per hour."""
    now = timezone.localtime(timezone.now())
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    totals = {}
    for row in TrafficHourlyUsage.objects.filter(period_start__gte=start):
        local = timezone.localtime(row.period_start)
        # bytes_total is a plain nullable column in the migration-built
        # schema (the DDL generated expression is not in the migrations),
        # so total in+out in Python like phase4 does.
        totals[local.hour] = totals.get(local.hour, 0) + int(
            row.bytes_in or 0) + int(row.bytes_out or 0)
    return [{"hour": "%02d" % h, "bytes_total": totals.get(h, 0)}
            for h in range(0, now.hour + 1)]


def dashboard_layout_get(admin):
    row, _ = DashboardLayout.objects.get_or_create(admin=admin, defaults={})
    return {
        "order": list(row.order or []),
        "sizes": dict(row.sizes or {}),
        "collapsed": dict(row.collapsed or {}),
    }


def dashboard_layout_put(admin, data):
    row, _ = DashboardLayout.objects.get_or_create(admin=admin, defaults={})
    if "order" in data:
        order = data["order"]
        if not isinstance(order, list) or any(
                not isinstance(item, str) for item in order):
            raise ServicesError("order must be a list of widget ids", 400)
        row.order = order
    if "sizes" in data:
        sizes = data["sizes"]
        if not isinstance(sizes, dict):
            raise ServicesError("sizes must be an object", 400)
        cleaned = {}
        for widget_id, size in sizes.items():
            if not isinstance(size, dict) or size.get("w") not in (1, 2):
                raise ServicesError(
                    "sizes[%s].w must be 1 or 2" % widget_id, 400)
            if not isinstance(size.get("h"), (int, float)):
                raise ServicesError(
                    "sizes[%s].h must be a number" % widget_id, 400)
            # pw (live defect 2026-12-02): the persisted pixel width the
            # admin dragged the widget to (280..900). The span alone
            # cannot express it — a span-1 widget dragged narrower
            # snapped back to the column width at pointerup because the
            # pixel width was discarded. A bad pw never fails the whole
            # PUT (one bad value used to break ALL persistence):
            # numbers clamp into range, anything else is dropped.
            entry = {"w": size["w"], "h": size["h"]}
            pw = size.get("pw")
            if isinstance(pw, (int, float)) and not isinstance(pw, bool):
                entry["pw"] = int(min(900, max(280, round(pw))))
            cleaned[widget_id] = entry
        row.sizes = cleaned
    if "collapsed" in data:
        collapsed = data["collapsed"]
        if not isinstance(collapsed, dict) or any(
                not isinstance(v, bool) for v in collapsed.values()):
            raise ServicesError("collapsed must map widget ids to booleans", 400)
        row.collapsed = collapsed
    row.save()
    return dashboard_layout_get(admin)


# ---------------------------------------------------------------------------
# customers (§3)
# ---------------------------------------------------------------------------

def _next_manual_client_id():
    last = Customers.objects.filter(
        whmcs_client_id__gte=MANUAL_WHMCS_ID_BASE).order_by(
        "-whmcs_client_id").first()
    if last is None:
        return MANUAL_WHMCS_ID_BASE
    return int(last.whmcs_client_id) + 1


def _set_customer_birth_date(customer, birth_date):
    """Persist the customer's birth date on their individual profile.

    birth_date lives on CustomerIndividualProfiles, not on Customers —
    the profile row is keyed by the customer and also holds the
    (encrypted) national id, so first_name/last_name are required
    there; they are derived from the display name (first token + rest)
    because the panel collects a single full name, and are only set on
    create so an existing profile's names are never overwritten.
    Passing None clears the stored date but keeps the profile row (it
    may hold a national id). The date arrives as a Gregorian ISO date
    from the picker and is stored verbatim, never converted."""
    if birth_date is None:
        CustomerIndividualProfiles.objects.filter(
            customer_id=customer).update(birth_date=None)
        return
    name = (customer.display_name or "").strip()
    first, _, rest = name.partition(" ")
    profile, _ = CustomerIndividualProfiles.objects.get_or_create(
        customer_id=customer,
        defaults={"first_name": first or name, "last_name": rest},
    )
    profile.birth_date = birth_date
    profile.save(update_fields=["birth_date"])


def customer_create(data, admin=None):
    name = (data.get("full_name") or "").strip()
    if not name:
        raise ServicesError("full_name is required", 400)
    whmcs_user_id = data.get("whmcs_user_id")
    if whmcs_user_id is not None:
        whmcs_user_id = str(whmcs_user_id).strip() or None
        if whmcs_user_id and Customers.objects.filter(
                whmcs_user_id=whmcs_user_id).exists():
            raise ServicesError("whmcs_user_id already exists", 409)
    client_id = data.get("whmcs_client_id")
    if client_id is not None:
        if Customers.objects.filter(whmcs_client_id=int(client_id)).exists():
            raise ServicesError("whmcs_client_id already exists", 409)
    else:
        client_id = _next_manual_client_id()
    mobile = (data.get("mobile") or "").strip() or None
    customer = Customers.objects.create(
        uuid=uuid.uuid4().bytes,
        whmcs_client_id=int(client_id),
        whmcs_user_id=whmcs_user_id,
        customer_type=data.get("customer_type") or "unknown",
        # Round 3 (2026-12-01, traffic basis cascade).
        traffic_basis=data.get("traffic_basis") or "both",
        display_name=name,
        email=(data.get("email") or "").strip() or None,
        mobile_enc=encrypt(mobile.encode("utf-8")) if mobile else None,
        mobile_hash=blind_index(normalize_mobile(mobile)) if mobile else None,
    )
    # Date-picker follow-up (2026-12-03): birth date from the panel form.
    if data.get("birth_date") is not None:
        _set_customer_birth_date(customer, data["birth_date"])
    return customer


def customer_update(customer, data):
    if "full_name" in data:
        name = (data.get("full_name") or "").strip()
        if not name:
            raise ServicesError("full_name must not be empty", 400)
        customer.display_name = name
    if "email" in data:
        customer.email = (data.get("email") or "").strip() or None
    if "mobile" in data:
        mobile = (data.get("mobile") or "").strip() or None
        customer.mobile_enc = (
            encrypt(mobile.encode("utf-8")) if mobile else None)
        customer.mobile_hash = (
            blind_index(normalize_mobile(mobile)) if mobile else None)
    if "whmcs_user_id" in data:
        whmcs_user_id = data.get("whmcs_user_id")
        whmcs_user_id = str(whmcs_user_id).strip() if whmcs_user_id else None
        if whmcs_user_id and Customers.objects.filter(
                whmcs_user_id=whmcs_user_id).exclude(id=customer.id).exists():
            raise ServicesError("whmcs_user_id already exists", 409)
        customer.whmcs_user_id = whmcs_user_id
    if "customer_type" in data:
        customer.customer_type = data["customer_type"]
    if "traffic_basis" in data:
        # Round 3 (2026-12-01, traffic basis cascade): the customer's
        # own basis, or 'inherit_group' for the customer's group.
        customer.traffic_basis = data["traffic_basis"]
    if "birth_date" in data:
        # Date-picker follow-up (2026-12-03): null clears the date.
        _set_customer_birth_date(customer, data.get("birth_date"))
    customer.save()
    return customer


def customer_delete(customer):
    from django.db import IntegrityError
    try:
        customer.delete()
    except IntegrityError:
        raise ServicesError(
            "customer cannot be deleted: it still has services", 409)


def customer_search(q=None, filters=None):
    """Search by name / email / mobile / WHMCS id, plus filters."""
    filters = filters or {}
    qs = Customers.objects.filter(deleted_at__isnull=True)
    if filters.get("customer_type"):
        qs = qs.filter(customer_type=filters["customer_type"])
    if filters.get("customer_group_id"):
        qs = qs.filter(customer_group_id=filters["customer_group_id"])
    if filters.get("whmcs_user_id"):
        qs = qs.filter(whmcs_user_id=filters["whmcs_user_id"])
    if q:
        text = str(q).strip()
        from django.db.models import Q
        clause = (
            Q(display_name__icontains=text)
            | Q(email__icontains=text)
            | Q(whmcs_user_id__icontains=text)
        )
        if text.isdigit():
            clause = clause | Q(whmcs_client_id=int(text))
        normalized = normalize_mobile(text)
        if normalized and len(normalized) > 4:
            clause = clause | Q(mobile_hash=blind_index(normalized))
        qs = qs.filter(clause)
    return list(qs.order_by("display_name"))


def _resolve_action_policy(action_id=None, action_type=None):
    if action_id is not None:
        policy = NetworkPolicies.objects.filter(
            id=action_id, is_active=True, deleted_at__isnull=True).first()
        if policy is None:
            raise ServicesError("action not found", 404)
        return policy
    if action_type:
        policy = NetworkPolicies.objects.filter(
            action=action_type, is_active=True,
            deleted_at__isnull=True).order_by("id").first()
        if policy is None:
            raise ServicesError(
                "no active policy with action_type %s" % action_type, 404)
        return policy
    raise ServicesError("action_id or action_type is required", 400)


def _assign_policy(scope, scope_id, policy):
    PolicyAssignments.objects.update_or_create(
        policy_id=policy, scope=scope, scope_id=scope_id,
        defaults={"priority": 1},
    )
    return policy


def assign_action_to_customer(customer, action_id=None, action_type=None):
    policy = _resolve_action_policy(action_id, action_type)
    _assign_policy("customer", customer.id, policy)
    return policy


def assign_action_to_service(service, action_id=None, action_type=None):
    policy = _resolve_action_policy(action_id, action_type)
    _assign_policy("service", service.id, policy)
    return policy


def customer_group_out(group):
    policy = group.default_policy_id
    return {
        "id": group.id,
        "name": group.name,
        "description": group.description,
        "action_id": policy.id if policy else None,
        "action_type": policy.action if policy else None,
        # Round 3 (2026-12-01, traffic basis cascade).
        "traffic_basis": getattr(group, "traffic_basis", None) or "both",
    }


def customer_group_create(data, admin=None):
    name = (data.get("name") or "").strip()
    if not name:
        raise ServicesError("name is required", 400)
    if CustomerGroups.objects.filter(name=name).exists():
        raise ServicesError("customer group name already exists", 409)
    group = CustomerGroups.objects.create(
        name=name, description=(data.get("description") or "")[:500],
        traffic_basis=data.get("traffic_basis") or "both")
    if data.get("action_id") is not None or data.get("action_type"):
        assign_action_to_customer_group(
            group, data.get("action_id"), data.get("action_type"))
        group.refresh_from_db()
    return group


def customer_group_update(group, data):
    if "name" in data:
        name = (data.get("name") or "").strip()
        if not name:
            raise ServicesError("name must not be empty", 400)
        if CustomerGroups.objects.filter(name=name).exclude(id=group.id).exists():
            raise ServicesError("customer group name already exists", 409)
        group.name = name
    if "description" in data:
        group.description = (data.get("description") or "")[:500]
    if "traffic_basis" in data:
        # Round 3 (2026-12-01, traffic basis cascade).
        group.traffic_basis = data["traffic_basis"]
    group.save()
    if data.get("action_id") is not None or data.get("action_type"):
        assign_action_to_customer_group(
            group, data.get("action_id"), data.get("action_type"))
        group.refresh_from_db()
    return group


def assign_action_to_customer_group(group, action_id=None, action_type=None):
    policy = _resolve_action_policy(action_id, action_type)
    group.default_policy_id = policy
    group.save(update_fields=["default_policy_id"])
    _assign_policy("customer_group", group.id, policy)
    return policy


def assign_action_to_service_group(group, action_id=None, action_type=None):
    policy = _resolve_action_policy(action_id, action_type)
    group.default_policy = policy
    group.save(update_fields=["default_policy"])
    _assign_policy("service_group", group.id, policy)
    return policy


def service_group_out3(group):
    """Existing group_out plus the round-3 action fields."""
    row = group_out(group)
    policy = group.default_policy
    row["action_id"] = policy.id if policy else None
    row["action_type"] = policy.action if policy else None
    return row


# ---------------------------------------------------------------------------
# devices (§4)
# ---------------------------------------------------------------------------

def resolve_device(value):
    if value is None:
        return None
    dev = get_device_by_uuid(value)
    if dev is not None:
        return dev
    text = str(value).strip()
    if text.isdigit():
        return Devices.objects.filter(id=int(text), deleted_at__isnull=True).first()
    return None


def action_shell_out(row):
    return {
        "id": row.id,
        "device_id": uuid_str(row.device.uuid) if row.device_id else None,
        "action": row.action,
        "action_type": row.action_type,
        "shell": row.shell,
    }


def action_shells_list(device):
    return [action_shell_out(r) for r in DeviceActionShell.objects.filter(
        device=device).order_by("action")]


def action_shell_create(device, data):
    action = (data.get("action") or "").strip()
    shell = data.get("shell") or ""
    if not action:
        raise ServicesError("action is required", 400)
    if not shell:
        raise ServicesError("shell is required", 400)
    if DeviceActionShell.objects.filter(device=device, action=action).exists():
        raise ServicesError("a shell for this action already exists", 409)
    return DeviceActionShell.objects.create(
        device=device, action=action,
        action_type=(data.get("action_type") or "").strip()[:40],
        shell=shell,
    )


def action_shell_update(row, data):
    if "action" in data:
        action = (data.get("action") or "").strip()
        if not action:
            raise ServicesError("action must not be empty", 400)
        if DeviceActionShell.objects.filter(
                device=row.device, action=action).exclude(id=row.id).exists():
            raise ServicesError("a shell for this action already exists", 409)
        row.action = action
    if "action_type" in data:
        row.action_type = (data.get("action_type") or "").strip()[:40]
    if "shell" in data:
        row.shell = data.get("shell") or ""
    row.save()
    return row


def nfsen_consumed(filters=None):
    """All consumed traffic from NfSen, filterable by interface, single IP
    and IP range. MOCK (demo mode only): the live NfSen integration is mock
    today, so rows are derived deterministically from the services' recorded
    consumption and IP ranges, and the response is marked {"source": "mock"}.
    In production the flow counts come only from a real nfdump read — until
    that exists the endpoint returns no rows instead of fabricated ones."""
    if not settings.DEMO_MODE:
        return {"source": "nfdump-ssh", "rows": []}
    filters = filters or {}
    interface = (filters.get("interface") or "").strip()
    ip = (filters.get("ip") or "").strip()
    ip_start = (filters.get("ip_start") or "").strip()
    ip_end = (filters.get("ip_end") or "").strip()
    wanted_ip = None
    if ip:
        try:
            wanted_ip = ipaddress.ip_address(ip)
        except ValueError:
            raise ServicesError("ip must be a valid IP address", 400)
    range_start = range_end = None
    if ip_start or ip_end:
        try:
            range_start = ipaddress.ip_address(ip_start) if ip_start else None
            range_end = ipaddress.ip_address(ip_end) if ip_end else None
        except ValueError:
            raise ServicesError("ip_start/ip_end must be valid IP addresses", 400)
    now = timezone.now()
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    rows = []
    for svc in Services.objects.filter(archived_at__isnull=True):
        if not svc.ip_range:
            continue
        try:
            network = ipaddress.ip_network(svc.ip_range, strict=False)
        except ValueError:
            continue
        first_ip = network.network_address
        if interface and interface not in (svc.interface_on_device or ""):
            continue
        if wanted_ip is not None and wanted_ip not in network:
            continue
        if range_start is not None and first_ip < range_start:
            continue
        if range_end is not None and first_ip > range_end:
            continue
        used = service_used_bytes(svc.id)
        rows.append({
            "interface": svc.interface_on_device or "",
            "ip": str(first_ip),
            "bytes_total": used,
            "flows": (int(hashlib.sha256(
                ("%s:%s" % (svc.public_id, first_ip)).encode()).hexdigest()[:6], 16) % 900) + 100,
            "first_seen": day_start,
            "last_seen": now,
        })
    rows.sort(key=lambda r: r["bytes_total"], reverse=True)
    return {"source": "mock", "rows": rows}


def action_logs_list(limit=100):
    rows = []
    for row in ActionLog.objects.all().order_by("-executed_at")[:max(1, min(500, limit))]:
        rows.append({
            "id": row.id,
            "action": row.action,
            "device": row.device,
            "service_public_id": row.service_public_id,
            "status": row.status,
            "executed_at": row.executed_at,
            "detail": row.detail,
        })
    return rows

# ---------------------------------------------------------------------------
# traffic records + purchased traffic (§3/§9.14)
# ---------------------------------------------------------------------------

def traffic_record_out(rec):
    svc = rec.service
    return {
        "id": rec.id,
        "service_id": svc.id if svc else None,
        "service_public_id": svc.public_id if svc else None,
        "package": rec.package.name if rec.package_id else None,
        "package_id": rec.package_id,
        "customer": (svc.customer_id.display_name
                     if svc and svc.customer_id_id else None),
        "bytes": int(rec.bytes or 0),
        "kind": rec.kind,
        # Restructure 1.1.4 (G13): purchase expiry; None = no expiry
        # recorded (still valid, displayed as "نامشخص" by the module).
        "expires_at": rec.expires_at,
        "created_at": rec.created_at,
    }


def purchased_traffic_list(limit=100):
    rows = []
    for rec in TrafficRecord.objects.filter(kind="purchase").select_related(
            "service", "package").order_by("-created_at")[:max(1, min(500, limit))]:
        out = traffic_record_out(rec)
        rows.append({
            "id": out["id"],
            "package": out["package"],
            "customer": out["customer"],
            "service_public_id": out["service_public_id"],
            "purchased_at": out["created_at"],
            "status": "completed",
        })
    return rows


def traffic_records_for_service(service):
    return [traffic_record_out(r) for r in TrafficRecord.objects.filter(
        service=service).order_by("-created_at")[:500]]


# ---------------------------------------------------------------------------
# WHMCS module packages (§9.10–12)
# ---------------------------------------------------------------------------

def package_out(pkg):
    return {
        "id": pkg.id,
        "name": pkg.name,
        "traffic_bytes": int(pkg.traffic_bytes),
        "active": bool(pkg.active),
    }


def package_create(data, admin=None):
    name = (data.get("name") or "").strip()
    if not name:
        raise ServicesError("name is required", 400)
    traffic_bytes = data.get("traffic_bytes")
    if traffic_bytes is None or int(traffic_bytes) < 1:
        raise ServicesError("traffic_bytes must be positive", 400)
    return TrafficPackage.objects.create(
        name=name, traffic_bytes=int(traffic_bytes),
        active=bool(data.get("active", True)))


def package_update(pkg, data):
    if "name" in data:
        name = (data.get("name") or "").strip()
        if not name:
            raise ServicesError("name must not be empty", 400)
        pkg.name = name
    if "traffic_bytes" in data:
        if int(data["traffic_bytes"]) < 1:
            raise ServicesError("traffic_bytes must be positive", 400)
        pkg.traffic_bytes = int(data["traffic_bytes"])
    if "active" in data:
        pkg.active = bool(data["active"])
    pkg.save()
    return pkg


# ---------------------------------------------------------------------------
# WHMCS module logs (§9.15)
# ---------------------------------------------------------------------------

def module_logs_list(category=None, limit=200):
    qs = ModuleLog.objects.all().order_by("-created_at")
    if category:
        if category not in MODULE_LOG_CATEGORIES:
            raise ServicesError("unknown category: %s" % category, 400)
        qs = qs.filter(category=category)
    rows = []
    for row in qs[:max(1, min(500, limit))]:
        rows.append({
            "id": row.id,
            "category": row.category,
            "message": row.message,
            "service_public_id": row.service_public_id,
            "created_at": row.created_at,
        })
    return rows


# ---------------------------------------------------------------------------
# WHMCS module purchase (§9.7–9) — REMOVED from the panel (2026-12-01,
# user order): price/money lives ONLY in the WHMCS module
# (AutoDS-WHMCS: modules/servers/autods_traffic/lib/WalletPurchase.php
# charges the wallet there with the WHMCS system currency + 10% VAT).
# The panel keeps no wallet, no prices, no purchase endpoint.
# Purchases made in WHMCS still land here as TrafficRecord rows
# (kind="purchase", traffic volume only) via POST
# /whmcs/traffic/records (restructure 1.1.4, G13) or the inbound
# service.purchased webhook / module log.
# ---------------------------------------------------------------------------

def service_usage_points(service, range_name):
    """Usage graph points for the customer (brief §9.4): hourly, 6h,
    daily, 2d, 1m, 3m, 6m, 1y. Restructure 1.1.4 (G7): "hourly" is a
    TRUE 1-hour window (the module used to alias it to 6h), and 6m
    (180 days) / 1y (365 days) were added. No Shape data anywhere in
    this response."""
    now = timezone.now()
    if range_name == "hourly":
        start = now - timedelta(hours=1)
        rows = TrafficHourlyUsage.objects.filter(
            service_id=service, period_start__gte=start).order_by("period_start")
        return [{"period": r.period_start.isoformat(),
                 "bytes_total": int(r.bytes_in or 0) + int(r.bytes_out or 0)}
                for r in rows]
    if range_name == "6h":
        start = now - timedelta(hours=6)
        rows = TrafficHourlyUsage.objects.filter(
            service_id=service, period_start__gte=start).order_by("period_start")
        return [{"period": r.period_start.isoformat(),
                 "bytes_total": int(r.bytes_in or 0) + int(r.bytes_out or 0)}
                for r in rows]
    if range_name == "daily":
        start = now - timedelta(hours=24)
        rows = TrafficHourlyUsage.objects.filter(
            service_id=service, period_start__gte=start).order_by("period_start")
        return [{"period": r.period_start.isoformat(),
                 "bytes_total": int(r.bytes_in or 0) + int(r.bytes_out or 0)}
                for r in rows]
    days = {"2d": 2, "1m": 30, "3m": 90, "6m": 180, "1y": 365}.get(range_name)
    if days is None:
        raise ServicesError(
            "range must be hourly, 6h, daily, 2d, 1m, 3m, 6m or 1y", 400)
    start = (now - timedelta(days=days)).date()
    rows = TrafficDailyUsage.objects.filter(
        service_id=service, period_start__gte=start).order_by("period_start")
    return [{"period": r.period_start.isoformat(),
             "bytes_total": int(r.bytes_in or 0) + int(r.bytes_out or 0)}
            for r in rows]


def service_logs(service):
    """Customer usage + purchase logs (brief §9.5). No Shape data."""
    usage, purchase = [], []
    for rec in TrafficRecord.objects.filter(service=service).order_by("-created_at"):
        row = {
            "id": rec.id,
            "bytes": int(rec.bytes or 0),
            "created_at": rec.created_at,
        }
        if rec.kind == "usage":
            usage.append(row)
        else:
            row["package"] = rec.package.name if rec.package_id else None
            purchase.append(row)
    return {"usage_log": usage, "purchase_log": purchase}


def shape_policy_for_bandwidth(bandwidth_mbps, direction):
    """Canonical policy string for a WHMCS module Shape request
    ({bandwidth_mbps, type}): the router service-policy the limit
    maps to, e.g. "service-policy output 10m". Shared by the
    shape-check and shape-apply views so both record the same
    ActionLog detail for the same limit (that is what makes the
    already-configured detection agree across the two calls).
    Raises ValueError on bad input; the callers map it to their own
    400 shape."""
    direction = str(direction or "").strip().lower()
    if direction not in ("input", "output"):
        raise ValueError('direction must be "input" or "output"')
    try:
        mbps = float(bandwidth_mbps)
    except (TypeError, ValueError):
        raise ValueError("bandwidth_mbps must be a number")
    if mbps <= 0:
        raise ValueError("bandwidth_mbps must be positive")
    return "service-policy %s %sm" % (direction, "%g" % mbps)


def _shape_record(service, policy, direction):
    """Shared mock store for shape check/apply: if the policy is
    already recorded as configured on the device, report
    already-configured; otherwise record the applied action
    (ActionLog + module log category "shape") and report applied.

    DEMO MODE ONLY: in production there is no real Cisco device
    check in this round, so a shape check/apply must NOT write a fake
    "succeeded" ActionLog row (user, 2026-12-07 — demo data on the
    live site). Production callers get 501 and nothing is written.
    """
    if not settings.DEMO_MODE:
        raise ServicesError(
            "shape check is not available: no real device check is "
            "configured", 501)
    if direction not in ("input", "output"):
        raise ServicesError('direction must be "input" or "output"', 400)
    if not (policy or "").strip():
        raise ServicesError("policy is required", 400)
    policy = policy.strip()
    detail = "policy=%s direction=%s" % (policy, direction)
    existing = ActionLog.objects.filter(
        service=service, action="shape", status="succeeded",
        detail__icontains=detail).first()
    if existing is not None:
        return {"configured": True, "applied": False, "source": "mock",
                "policy": policy, "direction": direction}
    ActionLog.objects.create(
        action="shape", device=service.router_device or "",
        service=service, service_public_id=service.public_id,
        status="succeeded",
        detail="shape applied (mock device check): " + detail)
    log_module(
        "shape",
        "Shape applied for %s: %s" % (service.public_id, detail),
        service=service)
    return {"configured": False, "applied": True, "source": "mock",
            "policy": policy, "direction": direction}


def shape_check(service, policy, direction):
    """Mock device check, DEMO MODE ONLY (see _shape_record): in
    production this raises 501 and writes nothing — the real Cisco
    check is out of scope for this round."""
    return _shape_record(service, policy, direction)


def shape_apply(service, policy, direction):
    """Apply a Shape limit on the device, DEMO MODE ONLY (see
    _shape_record): in production this raises 501 and writes nothing.
    The real Cisco SSH apply is out of scope for this round (no real
    router in this environment); the provision flow
    (provision_service) is the one that runs router shells."""
    return _shape_record(service, policy, direction)


# ---------------------------------------------------------------------------
# API keys (§8): scoped, time-limited, rotation
# ---------------------------------------------------------------------------

def api_key_out(row, secret=None):
    out = {
        "id": row.id,
        "key_id": row.key_id,
        "name": row.name,
        "scopes": list(row.scopes_json or []),
        "expires_at": row.expires_at,
        "last_used_at": row.last_used_at,
        "is_active": bool(row.is_active),
    }
    if secret is not None:
        out["secret"] = secret
    return out


def api_keys_list():
    return [api_key_out(r) for r in ApiKeys.objects.filter(
        is_active=True, revoked_at__isnull=True).order_by("-created_at")]


def api_key_create(data, admin=None, rotate_from=None):
    name = (data.get("name") or "").strip()
    if not name:
        raise ServicesError("name is required", 400)
    scopes = data.get("scopes") or []
    if not isinstance(scopes, list) or not scopes:
        raise ServicesError("scopes must be a non-empty list", 400)
    for scope in scopes:
        if scope not in API_KEY_SCOPES:
            raise ServicesError("unknown scope: %s" % scope, 400)
    expires_at = data.get("expires_at")
    if expires_at is not None:
        from core.services_common import parse_dt
        expires_at = parse_dt(expires_at)
        if expires_at is None or expires_at <= timezone.now():
            raise ServicesError("expires_at must be a future date-time", 400)
    old = None
    if rotate_from is not None:
        old = ApiKeys.objects.filter(id=rotate_from).first()
        if old is None:
            raise ServicesError("key to rotate not found", 404)
    key_id = "ak_" + secrets.token_hex(12)
    secret = secrets.token_urlsafe(32)
    row = ApiKeys.objects.create(
        key_id=key_id, name=name, secret_enc=_enc(secret),
        scopes_json=list(scopes), ip_allowlist=[],
        is_active=True, created_by=admin, expires_at=expires_at)
    if old is not None:
        old.is_active = False
        old.revoked_at = timezone.now()
        old.save(update_fields=["is_active", "revoked_at"])
    out = api_key_out(row, secret=secret)
    if old is not None:
        out["rotated_from"] = old.id
    return out


def api_key_revoke(row):
    row.is_active = False
    row.revoked_at = timezone.now()
    row.save(update_fields=["is_active", "revoked_at"])
    return row

# ---------------------------------------------------------------------------
# Webhooks, both directions (§9 items 16–17)
# ---------------------------------------------------------------------------

def sign_whmcs_request(secret, method, path, body_bytes):
    """Sign an outbound request exactly like the inbound WHMCS scheme
    (whmcs_verify): HMAC-SHA256(secret,
    "METHOD|path|timestamp|nonce|sha256(body)"). Returns the headers."""
    timestamp = str(int(time.time()))
    nonce = secrets.token_hex(16)
    body_hash = hashlib.sha256(body_bytes or b"").hexdigest()
    message = "|".join([method.upper(), path, timestamp, nonce, body_hash])
    signature = hmac_mod.new(
        secret.encode("utf-8"), message.encode("utf-8"),
        hashlib.sha256).hexdigest()
    return {
        "X-AutoDS-Timestamp": timestamp,
        "X-AutoDS-Nonce": nonce,
        "X-AutoDS-Signature": signature,
        "Content-Type": "application/json",
    }


def verify_inbound_signature(body_bytes, headers, secret):
    """Verify an inbound webhook signature (fail closed). Returns
    (ok, reason); reason is "" when ok. Header lookup is case-insensitive
    (Django normalises header names on receipt)."""
    headers = {str(k).lower(): v for k, v in (headers or {}).items()}
    if not secret:
        return False, "no inbound secret configured"
    timestamp = headers.get("x-autods-timestamp", "")
    nonce = headers.get("x-autods-nonce", "")
    signature = headers.get("x-autods-signature", "")
    if not (timestamp and nonce and signature):
        return False, "missing authentication headers"
    try:
        ts = int(timestamp)
    except ValueError:
        return False, "invalid timestamp"
    if abs(int(time.time()) - ts) > TIMESTAMP_WINDOW:
        return False, "timestamp drift"
    if len(nonce) < 16:
        return False, "invalid nonce"
    if not cache.add("autods:inbound-nonce:%s" % nonce, 1, timeout=NONCE_TTL):
        return False, "replayed nonce"
    body_hash = hashlib.sha256(body_bytes or b"").hexdigest()
    message = "|".join(["POST", "/api/v1/webhooks/inbound", timestamp, nonce, body_hash])
    expected = hmac_mod.new(
        secret.encode("utf-8"), message.encode("utf-8"),
        hashlib.sha256).hexdigest()
    if not hmac_mod.compare_digest(expected, signature):
        return False, "signature mismatch"
    return True, ""


def _webhook_signing_secret():
    """Outbound signing secret: the configured outbound webhook secret
    first, else the first active 'whmcs'-scoped API key. Returns
    (secret, key_id_or_None)."""
    cfg = _singleton(WebhookSettings)
    secret = _dec(cfg.secret_enc)
    if secret:
        return secret, None
    row = ApiKeys.objects.filter(
        is_active=True, revoked_at__isnull=True).order_by("created_at").first()
    if row is not None and "whmcs" in (row.scopes_json or []):
        secret = _dec(row.secret_enc)
        if secret:
            return secret, row.key_id
    return None, None


def _default_http_post(url, data, headers, timeout):
    import requests
    return requests.post(url, data=data, headers=headers, timeout=timeout)


def dispatch_outbound_event(event, payload, http_post=None,
                            max_attempts=WEBHOOK_MAX_ATTEMPTS,
                            backoff_seconds=WEBHOOK_BACKOFF_SECONDS):
    """Send one outbound webhook event, HMAC-signed, with bounded retries
    + backoff. Every dispatch writes a WebhookDelivery row and a module
    log (category "webhook"). Returns a summary dict."""
    cfg = _singleton(WebhookSettings)
    url = (cfg.url or "").strip()
    delivery = WebhookDelivery.objects.create(
        direction="outbound", event=event, target_or_source=url,
        status="pending", attempts=0)
    if not cfg.enabled:
        delivery.status = "failed"
        delivery.error = "outbound webhooks disabled"
        delivery.save(update_fields=["status", "error"])
        log_module("webhook", "Outbound %s skipped: outbound webhooks disabled" % event)
        return {"ok": False, "status": None, "attempts": 0,
                "error": "outbound webhooks disabled", "delivery_id": delivery.id}
    if not url:
        delivery.status = "failed"
        delivery.error = "outbound webhook url not configured"
        delivery.save(update_fields=["status", "error"])
        log_module("webhook", "Outbound %s failed: url not configured" % event)
        return {"ok": False, "status": None, "attempts": 0,
                "error": "outbound webhook url not configured",
                "delivery_id": delivery.id}
    secret, key_id = _webhook_signing_secret()
    if not secret:
        delivery.status = "failed"
        delivery.error = "no signing secret configured"
        delivery.save(update_fields=["status", "error"])
        log_module("webhook",
                   "Outbound %s failed: no signing secret configured" % event)
        return {"ok": False, "status": None, "attempts": 0,
                "error": "no signing secret configured",
                "delivery_id": delivery.id}
    from urllib.parse import urlparse
    path = urlparse(url).path or "/"
    body = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    headers = sign_whmcs_request(secret, "POST", path, body)
    headers["Idempotency-Key"] = "wh-%s" % delivery.id
    if key_id:
        headers["X-Api-Key"] = key_id
    post = http_post or _default_http_post
    attempts = 0
    last_error = None
    last_status = None
    for attempt in range(1, max_attempts + 1):
        attempts = attempt
        delivery.attempts = attempt
        delivery.save(update_fields=["attempts"])
        try:
            response = post(url, data=body, headers=headers, timeout=10)
            last_status = int(getattr(response, "status_code", 0) or 0)
            if 200 <= last_status < 300:
                delivery.status = "delivered"
                delivery.response_status = last_status
                delivery.delivered_at = timezone.now()
                delivery.save(update_fields=[
                    "status", "response_status", "delivered_at"])
                log_module(
                    "webhook",
                    "Outbound %s delivered to %s (attempt %d, HTTP %d)"
                    % (event, url, attempt, last_status))
                return {"ok": True, "status": last_status, "attempts": attempt,
                        "error": None, "delivery_id": delivery.id}
            last_error = "HTTP %d" % last_status
        except Exception as exc:  # network failure: retry while attempts remain
            last_error = str(exc)[:200]
            last_status = None
        delivery.response_status = last_status
        delivery.error = last_error
        delivery.save(update_fields=["response_status", "error"])
        if attempt < max_attempts:
            time.sleep(backoff_seconds[attempt - 1]
                       if attempt - 1 < len(backoff_seconds) else backoff_seconds[-1])
    delivery.status = "failed"
    delivery.save(update_fields=["status"])
    log_module(
        "webhook",
        "Outbound %s FAILED to %s after %d attempts (%s)"
        % (event, url, attempts, last_error or "unknown error"))
    return {"ok": False, "status": last_status, "attempts": attempts,
            "error": last_error, "delivery_id": delivery.id}


def build_usage_push_payloads(now=None):
    """One usage-push payload PER service/customer, in exactly the shape
    the WHMCS receiver accepts (AutoDS-WHMCS README.md §Incoming +
    lib/WebhookReceiver.php): top-level ``service_public_id`` /
    ``whmcs_service_id`` / ``whmcs_client_id`` and a REQUIRED top-level
    ``bytes_total`` (bytes used in this window), plus window + billing
    period. The receiver REJECTS an aggregate payload (no service id at
    top level), so the push must be one POST per service, never one
    POST carrying a ``services`` list.

    ``bytes_total`` is the service's cumulative used bytes for the
    current billing period — the backend has no per-window delta (no
    prior snapshot is stored), so the receiver stores it as this
    window's usage record; the window fields bound the cycle that
    produced it. Returns (payloads, services_count, bytes_total)."""
    now = now or timezone.now()
    cfg = sync_settings()
    interval = int(cfg.interval_minutes or 5)
    window_start = cfg.last_webhook_at or (now - timedelta(minutes=interval))
    period_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    if period_start.month == 12:
        period_end = period_start.replace(year=period_start.year + 1, month=1)
    else:
        period_end = period_start.replace(month=period_start.month + 1)
    payloads = []
    total = 0
    for svc in Services.objects.filter(
            archived_at__isnull=True).select_related("customer_id"):
        status, used = _service_api_status(svc)
        total += used
        customer = svc.customer_id
        payloads.append({
            "service_public_id": svc.public_id,
            "whmcs_service_id": int(getattr(svc, "whmcs_service_id", 0) or 0),
            "whmcs_client_id": int(
                getattr(customer, "whmcs_client_id", 0) or 0) if customer else 0,
            "bytes_total": int(used),
            "window_start": window_start.isoformat(),
            "window_end": now.isoformat(),
            "period_start": period_start.date().isoformat(),
            "period_end": period_end.date().isoformat(),
            "status": status,
        })
    return payloads, len(payloads), total


def build_usage_push_payload():
    """Back-compat summary of the per-service push (kept for callers
    that only need the totals): the wire format is one POST per service
    — see build_usage_push_payloads()."""
    _payloads, count, total = build_usage_push_payloads()
    return {
        "event": "usage.push",
        "generated_at": timezone.now().isoformat(),
        "source": "autods",
        "services_count": count,
        "bytes_total": total,
    }


def dispatch_usage_webhook(http_post=None, max_attempts=WEBHOOK_MAX_ATTEMPTS,
                           backoff_seconds=WEBHOOK_BACKOFF_SECONDS):
    """The 5-minute usage push (item 16a): ONE signed POST per service,
    each in the WHMCS receiver's contract shape (see
    build_usage_push_payloads). Respects the admin's outbound event
    selection: skipped (logged) when usage.push is not selected.
    Returns an aggregate summary: ok is True only when every service
    was delivered; attempts is the worst per-service attempt count."""
    cfg = _singleton(WebhookSettings)
    events = list(cfg.events or [])
    if events and "usage.push" not in events:
        log_module("webhook",
                   "Usage push skipped: usage.push not in outbound events")
        return {"ok": False, "status": None, "attempts": 0,
                "error": "usage.push not in outbound events", "skipped": True}
    payloads, count, total = build_usage_push_payloads()
    results = []
    for payload in payloads:
        results.append(dispatch_outbound_event(
            "usage.push", payload, http_post=http_post,
            max_attempts=max_attempts, backoff_seconds=backoff_seconds))
    delivered = sum(1 for r in results if r.get("ok"))
    worst_attempts = max([r.get("attempts", 0) for r in results], default=0)
    last_status = results[-1].get("status") if results else None
    first_error = next(
        (r.get("error") for r in results if not r.get("ok")), None)
    return {"ok": delivered == count,
            "status": last_status, "attempts": worst_attempts,
            "error": first_error, "delivered": delivered,
            "services_count": count, "bytes_total": total}


def webhook_settings_out2(cfg, request=None):
    """Two-direction webhook settings (item 17a). Secrets are write-only:
    read returns null + a *_configured flag, never the value."""
    endpoint_url = None
    if request is not None:
        endpoint_url = request.build_absolute_uri("/api/v1/webhooks/inbound")
    return {
        "outbound": {
            "enabled": bool(cfg.enabled),
            "url": cfg.url,
            "secret": None,
            "secret_configured": _configured(cfg.secret_enc),
            "events": list(cfg.events or []),
        },
        "inbound": {
            "enabled": bool(cfg.inbound_enabled),
            "secret": None,
            "secret_configured": _configured(cfg.inbound_secret_enc),
            "accepted_events": list(cfg.inbound_events or []),
            "endpoint_url": endpoint_url,
        },
    }


def update_webhook_settings2(data, admin=None):
    cfg = _singleton(WebhookSettings)
    outbound = data.get("outbound") or {}
    inbound = data.get("inbound") or {}
    # Flat legacy keys (url/events/secret/enabled) are treated as outbound.
    for key in ("url", "events", "secret", "enabled"):
        if key in data and key not in outbound:
            outbound[key] = data[key]
    if not isinstance(outbound, dict) or not isinstance(inbound, dict):
        raise ServicesError("outbound/inbound must be objects", 400)
    if "enabled" in outbound:
        cfg.enabled = bool(outbound["enabled"])
    if "url" in outbound:
        url = str(outbound["url"] or "")[:500]
        if url and not (url.startswith("https://") or url.startswith("http://")):
            raise ServicesError("webhook url must start with http:// or https://", 400)
        cfg.url = url
    if "events" in outbound:
        events = outbound["events"]
        if not isinstance(events, list):
            raise ServicesError("events must be a list", 400)
        for event in events:
            if event not in OUTBOUND_WEBHOOK_EVENTS:
                raise ServicesError("unknown outbound event: %s" % event, 400)
        cfg.events = [str(e) for e in events]
    if outbound.get("secret"):
        cfg.secret_enc = _enc(outbound["secret"])
    if "enabled" in inbound:
        cfg.inbound_enabled = bool(inbound["enabled"])
    if "accepted_events" in inbound:
        events = inbound["accepted_events"]
        if not isinstance(events, list):
            raise ServicesError("accepted_events must be a list", 400)
        for event in events:
            if event not in INBOUND_WEBHOOK_EVENTS:
                raise ServicesError("unknown inbound event: %s" % event, 400)
        cfg.inbound_events = [str(e) for e in events]
    if inbound.get("secret"):
        cfg.inbound_secret_enc = _enc(inbound["secret"])
    cfg.updated_by_id = getattr(admin, "id", None)
    cfg.save()
    return cfg


def inbound_accepted_events(cfg):
    events = list(cfg.inbound_events or [])
    return events if events else list(INBOUND_WEBHOOK_EVENTS)


def webhook_deliveries_list(filters=None):
    filters = filters or {}
    qs = WebhookDelivery.objects.all().order_by("-created_at")
    if filters.get("direction"):
        if filters["direction"] not in ("outbound", "inbound"):
            raise ServicesError("direction must be outbound or inbound", 400)
        qs = qs.filter(direction=filters["direction"])
    if filters.get("event"):
        qs = qs.filter(event=filters["event"])
    if filters.get("status"):
        if filters["status"] not in ("delivered", "failed", "pending"):
            raise ServicesError("unknown status", 400)
        qs = qs.filter(status=filters["status"])
    rows = []
    for row in qs[:200]:
        rows.append({
            "id": row.id,
            "direction": row.direction,
            "event": row.event,
            "target_or_source": row.target_or_source,
            "status": row.status,
            "attempts": int(row.attempts),
            "created_at": row.created_at,
        })
    return rows


def test_send_webhook(event, http_post=None):
    """Send a test payload to the configured outbound URL (item 17b)."""
    if event not in OUTBOUND_WEBHOOK_EVENTS:
        raise ServicesError("unknown outbound event: %s" % event, 400)
    payload = {"event": event, "test": True,
               "generated_at": timezone.now().isoformat(),
               "source": "autods"}
    result = dispatch_outbound_event(
        event, payload, http_post=http_post, max_attempts=1,
        backoff_seconds=(0,))
    return {"ok": bool(result.get("ok")), "status": result.get("status"),
            "error": result.get("error")}


def _resolve_inbound_service(payload):
    svc = None
    if payload.get("public_id"):
        svc = Services.objects.filter(public_id=payload["public_id"]).first()
    if svc is None and payload.get("service_id"):
        svc = get_service_by_uuid_or_id(payload["service_id"])
    return svc


def apply_inbound_event(event, payload):
    """Apply one inbound WHMCS event. Returns (applied, detail). Every
    receipt is logged (delivery row by the caller + module log here)."""
    if event == "service.purchased":
        svc = _resolve_inbound_service(payload)
        if svc is None:
            return False, "service not found"
        if svc.status == "pending":
            svc.status = "active"
            svc.save(update_fields=["status"])
        traffic_bytes = payload.get("traffic_bytes")
        if traffic_bytes is not None:
            TrafficRecord.objects.create(
                service=svc, package=None, bytes=int(traffic_bytes),
                kind="purchase")
        log_module("purchases",
                   "Inbound service.purchased applied for %s" % svc.public_id,
                   service=svc)
        return True, "service purchased"
    if event == "service.cancelled":
        svc = _resolve_inbound_service(payload)
        if svc is None:
            return False, "service not found"
        if svc.status != "terminated":
            now = timezone.now()
            svc.status = "terminated"
            svc.archived_at = now
            svc.terminated_at = now
            svc.save(update_fields=["status", "archived_at", "terminated_at"])
        log_module("actions",
                   "Inbound service.cancelled applied for %s" % svc.public_id,
                   service=svc)
        return True, "service cancelled"
    if event == "service.suspended":
        svc = _resolve_inbound_service(payload)
        if svc is None:
            return False, "service not found"
        svc.status = "suspended"
        svc.save(update_fields=["status"])
        log_module("actions",
                   "Inbound service.suspended applied for %s" % svc.public_id,
                   service=svc)
        return True, "service suspended"
    if event == "client.updated":
        client_id = payload.get("whmcs_client_id")
        customer = None
        if client_id is not None:
            customer = Customers.objects.filter(
                whmcs_client_id=int(client_id)).first()
        if customer is None and payload.get("whmcs_user_id"):
            customer = Customers.objects.filter(
                whmcs_user_id=payload["whmcs_user_id"]).first()
        if customer is None:
            return False, "customer not found"
        if payload.get("full_name"):
            customer.display_name = str(payload["full_name"])[:190]
        if payload.get("email"):
            customer.email = str(payload["email"])[:190]
        customer.save()
        return True, "client updated"
    return False, "unknown event"


# ---------------------------------------------------------------------------
# NfSen pull cycle (item 16b) — mock source
# ---------------------------------------------------------------------------

def mock_increment_for(service_id, bucket):
    """Deterministic mock usage increment for one service in one 5-minute
    bucket (1..11 MB), so a repeated pull of the same bucket is a no-op
    via the TrafficRawUsage unique key."""
    digest = hashlib.sha256(
        ("%d:%s" % (service_id, bucket.isoformat())).encode()).hexdigest()
    return (int(digest[:8], 16) % (10 * 1024 * 1024)) + (1024 * 1024)


def _align_5min(value):
    return value.replace(minute=value.minute - value.minute % 5,
                         second=0, microsecond=0)


def nfsen_pull_cycle(now=None):
    """Fetch usage from NfSen (mock) and update usage totals, per-service
    consumption, and run exhaustion checks. Returns a summary with
    {"source": "mock"}."""
    now = now or timezone.now()
    bucket = _align_5min(now.astimezone(dt_timezone.utc))
    hour_start = bucket.replace(minute=0)
    day = bucket.date()
    summary = {"source": "mock", "bucket": bucket.isoformat(),
               "services": 0, "bytes_total": 0,
               "alerts_created": [], "actions_applied": []}
    for svc in Services.objects.filter(
            status="active", archived_at__isnull=True):
        increment = mock_increment_for(svc.id, bucket)
        raw, created = TrafficRawUsage.objects.get_or_create(
            service_id=svc.id, nfsen_source_id=svc.nfsen_source_id_id,
            bucket_start=bucket,
            defaults={"bytes_in": increment * 6 // 10,
                      "bytes_out": increment * 4 // 10})
        if not created:
            continue
        summary["services"] += 1
        summary["bytes_total"] += increment
        hourly, _ = TrafficHourlyUsage.objects.get_or_create(
            service_id=svc, period_start=hour_start,
            defaults={"bytes_in": 0, "bytes_out": 0})
        hourly.bytes_in = int(hourly.bytes_in or 0) + increment * 6 // 10
        hourly.bytes_out = int(hourly.bytes_out or 0) + increment * 4 // 10
        hourly.save(update_fields=["bytes_in", "bytes_out"])
        daily, _ = TrafficDailyUsage.objects.get_or_create(
            service_id=svc, period_start=day,
            defaults={"bytes_in": 0, "bytes_out": 0})
        daily.bytes_in = int(daily.bytes_in or 0) + increment * 6 // 10
        daily.bytes_out = int(daily.bytes_out or 0) + increment * 4 // 10
        daily.save(update_fields=["bytes_in", "bytes_out"])
        period = TrafficPeriodUsage.objects.filter(
            service_id=svc, closed_at__isnull=True).order_by("-period_end").first()
        if period is None:
            # No open period: ensure_period creates it and derives used
            # from the raw rows (which already include this bucket), so
            # no manual increment is needed in this branch.
            ensure_period(svc)
        else:
            # NOTE: ensure_period is NOT called here: it recomputes
            # used_bytes from the raw rows, which would clobber a period
            # whose usage predates raw-row ingestion and then double-count
            # this bucket (it also loses 1 unit to the 60/40 int split).
            period.used_bytes = int(period.used_bytes or 0) + increment
            period.save(update_fields=["used_bytes"])
        TrafficRecord.objects.create(
            service=svc, package=None, bytes=increment,
            kind="usage")
        created_alerts = evaluate_alerts(svc)
        for alert in created_alerts:
            summary["alerts_created"].append({
                "service_public_id": svc.public_id,
                "threshold_percent": int(alert.threshold_percent)})
        status, used = _service_api_status(svc)
        if status == "limited":
            effective = effective_exhaustion_action(svc)
            action = None
            if effective is not None and effective.get("policy"):
                action = effective["policy"].get("action")
            detail = "100%% exhaustion (mock NfSen pull); policy action %s" % (
                action or "none")
            ActionLog.objects.create(
                action=action or "throttle", device=svc.router_device or "",
                service=svc, service_public_id=svc.public_id,
                status="succeeded", detail=detail)
            restriction = {"throttle": "throttled",
                           "block_internet": "blocked",
                           "shutdown_interface": "shutdown"}.get(action)
            if restriction and svc.restriction_state != restriction:
                svc.restriction_state = restriction
                svc.save(update_fields=["restriction_state"])
            summary["actions_applied"].append({
                "service_public_id": svc.public_id, "action": action})
    cfg = sync_settings()
    cfg.last_pull_at = timezone.now()
    cfg.save(update_fields=["last_pull_at"])
    return summary


def _cycle_due(last_at):
    if last_at is None:
        return True
    return (timezone.now() - last_at) >= timedelta(
        minutes=get_sync_interval())


def run_webhook_cycle_if_due(http_post=None, force=False):
    cfg = sync_settings()
    if not force and not _cycle_due(cfg.last_webhook_at):
        return {"due": False, "skipped": True}
    result = dispatch_usage_webhook(http_post=http_post)
    cfg.last_webhook_at = timezone.now()
    cfg.save(update_fields=["last_webhook_at"])
    result["due"] = True
    return result


def _real_pull_available():
    """Can the REAL NfSen puller run? It needs (a) paramiko installed
    for the SSH transport and (b) at least one active service whose
    NfSen server has stored SSH credentials (the NfSen host
    registered as a device with its username/password — that is what
    makes a configured server a REAL one the puller can talk to).
    Returns (available, reason): the reason names exactly what is
    missing, so the mock fallback below can log it honestly."""
    try:
        import paramiko  # noqa: F401
    except ImportError:
        return False, ("paramiko is not installed in this backend, so "
                       "the SSH transport for the real NfSen puller is "
                       "unavailable")
    from core.services_services import resolve_nfsen_ssh_credentials

    for svc in Services.objects.filter(
            status="active", archived_at__isnull=True):
        server, _device = nfsen_server_for_service(svc)
        if server is not None and resolve_nfsen_ssh_credentials(server) is not None:
            return True, ""
    return False, ("no active service has an NfSen server with stored "
                   "SSH credentials — register the NfSen host as a "
                   "device with its SSH username/password to enable "
                   "the real puller")


def run_nfsen_pull_if_due(force=False, now=None):
    cfg = sync_settings()
    if not force and not _cycle_due(cfg.last_pull_at):
        return {"due": False, "skipped": True, "source": "mock"}
    # Core spec (2026-12-01) beat wiring: the REAL puller
    # (pull_nfsen_for_all_services — nfdump over SSH, with the quota
    # trigger wired in) runs when a real NfSen server is configured
    # AND paramiko is available. Otherwise the mock cycle runs ONLY
    # under DEMO_MODE — in production (fresh install, NfSen not yet
    # configured) the pull is skipped and nothing is fabricated, so a
    # production DB never fills with simulated usage rows.
    available, reason = _real_pull_available()
    if available:
        from core.services_services import pull_nfsen_for_all_services

        result = pull_nfsen_for_all_services(now=now)
        result["due"] = True
        return result
    if not settings.DEMO_MODE:
        log_system("info", "beat",
                   "NfSen pull skipped (not configured): " + reason,
                   {"source": "unconfigured"})
        return {"due": True, "skipped": True, "source": "unconfigured",
                "real_pull_unavailable_reason": reason}
    result = nfsen_pull_cycle(now=now)
    result["due"] = True
    result["real_pull_unavailable_reason"] = reason
    log_system("info", "beat",
               "NfSen pull ran the MOCK cycle: " + reason + " — usage "
               "numbers are simulated and no shell was executed",
               {"source": "mock"})
    return result
