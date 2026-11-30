"""Service layer for the Phase-5 service/report routes (docs/openapi.yaml).

Scope: services CRUD + lifecycle, usage buckets/corrections/alerts, reports,
devices and NfSen health. Mock/lab backend — no real NfSen collector, device,
WHMCS or notification channel is ever contacted.

Operation records
-----------------
There is NO operations table in the DB, so operation records live in the
existing ``system_logs`` table: ``component='operations'``,
``message=<operation_id>`` (``op_`` + 26 uppercase alphanumerics) and a JSON
``context`` of ``{type, status, service_id, service_uuid, created_at,
finished_at, result, error}``. ``GET /operations/{op_id}`` reads that row
back. Lifecycle actions apply synchronously in this mock/lab backend and the
operation is stored as ``succeeded``.

WHMCS reuse — and where it does NOT fit
----------------------------------------
``suspend`` / ``unsuspend`` / ``terminate`` reuse
``core.services_whmcs.handle_whmcs_action`` (same semantics: status change +
outbox event, no router command for terminate). Two caveats, handled here:

* The WHMCS module caches results per (action, whmcs_service_id) for 24h, so
  a repeated action can return a stale cached success without re-applying
  the state change. After every call the resulting service state is verified
  from the DB and, if needed, applied directly.
* ``_change_package`` treats ``package`` as a quota in GB (int) and
  ``_renew`` derives the new period from the *old* ``next_due_date`` while
  ignoring the request body; ``_reset_quota`` only queues an outbox event.
  None of those match the OpenAPI contract (package is a name string,
  monthly_quota_bytes is bytes, renew/reset-quota take explicit period
  dates), so renew / change-package / reset-quota are implemented here
  directly, with reset-quota reusing ``core.phase4_services.reset_period``.

Usage buckets reuse ``core.phase4_services.usage_summary`` /
``ensure_period`` / ``reset_period``; the hourly/daily/monthly bucket lists
are read straight from ``TrafficHourlyUsage`` / ``TrafficDailyUsage`` /
``TrafficMonthlyUsage`` (phase4 ``series()`` only supports daily/weekly/
monthly and returns a different ``period``-keyed shape, so it is not reused
for these endpoints). No device credentials are ever returned.
"""
import csv
import io
import secrets
import string
import uuid
from datetime import datetime, time as dt_time, timedelta, timezone as dt_timezone

from django.db import transaction
from django.utils import timezone

from core.models_generated import (
    Customers,
    CustomerGroups,
    CommandTemplateVersions,
    DeviceCredentials,
    Devices,
    IpRanges,
    NetworkInterfaces,
    NfsenSources,
    ServiceProfiles,
    Services,
    SystemLogs,
    TrafficActions,
    TrafficAdjustments,
    TrafficAlerts,
    TrafficDailyUsage,
    TrafficHourlyUsage,
    TrafficMonthlyUsage,
    TrafficPeriodUsage,
    TrafficRawUsage,
)
from core.phase3_services import log_system, policy_resolve
from core.phase4_services import ensure_period, reset_period, usage_summary
from core.services_audit import Audit
from core.services_whmcs import handle_whmcs_action

from core.services_common import (  # noqa: F401  (re-exported for existing importers)
    OP_RE,
    ServicesError,
    _parse_dt,
    api_service_status,
    ip_str,
    parse_dt,
    parse_uuid,
    uuid_bytes,
    uuid_str,
)

_OP_ALPHABET = string.ascii_uppercase + string.digits


# ---------------------------------------------------------------------------
# Lookups
# ---------------------------------------------------------------------------

def get_service_by_uuid(value):
    raw = uuid_bytes(value)
    if raw is None:
        return None
    return Services.objects.filter(uuid=raw).first()


def get_service_by_uuid_or_id(value):
    """Resolve a service reference: UUID first (the API convention),
    then the numeric DB id (what the panel's group-member input sends
    and what group members carry as `id`)."""
    service = get_service_by_uuid(value)
    if service is not None:
        return service
    text = str(value or "").strip()
    if text.isdigit():
        return Services.objects.filter(id=int(text)).first()
    return None


def get_device_by_uuid(value):
    raw = uuid_bytes(value)
    if raw is None:
        return None
    return Devices.objects.filter(uuid=raw, deleted_at__isnull=True).first()


def get_source_by_uuid(value):
    raw = uuid_bytes(value)
    if raw is None:
        return None
    return NfsenSources.objects.filter(uuid=raw, deleted_at__isnull=True).first()


# ---------------------------------------------------------------------------
# Operations (stored in system_logs, see module docstring)
# ---------------------------------------------------------------------------

def new_operation_id():
    return "op_" + "".join(secrets.choice(_OP_ALPHABET) for _ in range(26))


def create_operation(op_type, service, status="succeeded", result=None, error=None):
    op_id = new_operation_id()
    now = timezone.now()
    finished = now if status in ("succeeded", "failed") else None
    context = {
        "type": op_type,
        "status": status,
        "service_id": int(service.id) if service is not None else None,
        "service_uuid": uuid_str(service.uuid) if service is not None else None,
        "created_at": now.isoformat(),
        "finished_at": finished.isoformat() if finished else None,
        "result": result,
        "error": error,
    }
    SystemLogs.objects.create(
        level="info" if status == "succeeded" else "error",
        component="operations",
        message=op_id,
        context=context,
        created_at=now,
    )
    return {
        "operation_id": op_id,
        "status": status,
        "status_url": "/api/v1/operations/" + op_id,
    }


def get_operation(op_id):
    if not op_id or not OP_RE.match(str(op_id)):
        return None
    row = SystemLogs.objects.filter(component="operations", message=op_id).first()
    if row is None:
        return None
    ctx = row.context or {}
    return {
        "operation_id": op_id,
        "type": ctx.get("type"),
        "status": ctx.get("status"),
        "result": ctx.get("result"),
        "error": ctx.get("error"),
        "created_at": ctx.get("created_at"),
        "finished_at": ctx.get("finished_at"),
    }


# ---------------------------------------------------------------------------
# Serialisation helpers
# ---------------------------------------------------------------------------

def _used_bytes_for(svc):
    """Bytes consumed in the service's current period (same source as
    services_round.service_used_bytes, kept local to avoid a circular
    import: services_round imports this module)."""
    from django.db.models import Sum as _Sum
    period = (
        TrafficPeriodUsage.objects.filter(
            service_id=svc.id, closed_at__isnull=True
        )
        .order_by("-period_end")
        .first()
    )
    if period is not None:
        return max(0, int(period.used_bytes or 0) + int(period.adjust_bytes or 0))
    total = (
        TrafficMonthlyUsage.objects.filter(service_id=svc.id)
        .aggregate(total=_Sum("bytes_total"))["total"]
    )
    return int(total or 0)


def service_to_dict(svc):
    interfaces = []
    for row in NetworkInterfaces.objects.filter(service_id=svc).select_related("device_id"):
        interfaces.append({
            "ifname": row.ifname,
            "ifindex": row.ifindex,
            "vlan_id": row.vlan_id,
            "device_id": uuid_str(row.device_id.uuid) if row.device_id_id else None,
        })
    ip_ranges = [
        {"cidr": row.cidr, "family": int(row.family)}
        for row in IpRanges.objects.filter(service_id=svc)
    ]
    return {
        "id": uuid_str(svc.uuid),
        "public_id": svc.public_id,
        "origin": getattr(svc, "origin", "whmcs"),
        "whmcs_service_id": int(svc.whmcs_service_id),
        "client_id": int(svc.customer_id.whmcs_client_id) if svc.customer_id_id else None,
        "status": svc.status,
        # Round 3 (§5): the API status values (suspended -> inactive,
        # pending -> activating, terminated -> expired/deleted, usage at
        # quota -> limited, past due date -> not_renewed). The raw DB
        # "status" above is kept for backwards compatibility.
        "api_status": api_service_status(
            svc.status, _used_bytes_for(svc), int(svc.monthly_quota_bytes or 0),
            svc.next_due_date, svc.archived_at),
        "package": svc.package,
        "monthly_quota_bytes": int(svc.monthly_quota_bytes),
        "billing_cycle": svc.billing_cycle,
        "period_start": svc.period_start,
        "period_end": svc.period_end,
        "next_due_date": svc.next_due_date,
        "terminated_at": svc.terminated_at,
        "customer_group_id": svc.customer_group_id_id,
        "service_profile_id": svc.service_profile_id_id,
        "nfsen_source_id": (
            uuid_str(svc.nfsen_source_id.uuid) if svc.nfsen_source_id_id else None
        ),
        # Round 3 (§5): admin-filled service record fields. The Shape
        # value (shaped_bandwidth_mbps) is admin-only: customer-facing
        # endpoints use whmcs_service_out, which omits all of these.
        "interface_on_device": svc.interface_on_device or "",
        "router_device": svc.router_device or "",
        "router_device_id": (
            uuid_str(svc.router_device_ref.uuid)
            if getattr(svc, "router_device_ref_id", None) and svc.router_device_ref
            else None),
        "shaped_bandwidth_mbps": svc.shaped_bandwidth_mbps,
        "ip_range": svc.ip_range or "",
        "interface_type": svc.interface_type,
        "interfaces": interfaces,
        "ip_ranges": ip_ranges,
        "created_at": svc.created_at,
        "updated_at": svc.updated_at,
    }


def device_to_dict(dev):
    return {
        "id": uuid_str(dev.uuid),
        "name": dev.name,
        "device_type": dev.device_type,
        # §8: the management connection type — devices are managed over SSH.
        "connection_type": "ssh",
        "ios_version": dev.ios_version,
        "is_active": bool(dev.is_active),
        "mgmt_ip": ip_str(dev.mgmt_ip),
        # Presence only — credentials are never returned.
        "credential_set": DeviceCredentials.objects.filter(device_id=dev).exists(),
    }


# ---------------------------------------------------------------------------
# Services: create / patch
# ---------------------------------------------------------------------------

# Manual (non-WHMCS) services and customers need a whmcs_* id because the
# DDL makes those columns NOT NULL + unique. The sentinel range
# 900000000+ can never collide with a real WHMCS id (WHMCS ids are
# allocated sequentially from 1 by the WHMCS installation). Manual ids are
# allocated sequentially inside the range, server-side, never by the client.
MANUAL_WHMCS_ID_BASE = 900000000


def _next_manual_whmcs_service_id():
    last = Services.objects.filter(
        whmcs_service_id__gte=MANUAL_WHMCS_ID_BASE).order_by(
        "-whmcs_service_id").first()
    if last is None:
        return MANUAL_WHMCS_ID_BASE
    return int(last.whmcs_service_id) + 1


def _manual_customer_for(data):
    """Resolve the manual-create customer: an existing WHMCS client id, or
    a display name (matched, else created with a sentinel client id)."""
    if data.get("customer_id") is not None:
        customer, _ = Customers.objects.get_or_create(
            whmcs_client_id=data["customer_id"],
            defaults={
                "uuid": uuid.uuid4().bytes,
                "customer_type": "unknown",
                "display_name": "WHMCS client %d" % data["customer_id"],
            },
        )
        return customer
    name = (data.get("customer_name") or "").strip()
    customer = Customers.objects.filter(display_name=name).first()
    if customer is not None:
        return customer
    last = Customers.objects.filter(
        whmcs_client_id__gte=MANUAL_WHMCS_ID_BASE).order_by(
        "-whmcs_client_id").first()
    client_id = (MANUAL_WHMCS_ID_BASE if last is None
                 else int(last.whmcs_client_id) + 1)
    return Customers.objects.create(
        uuid=uuid.uuid4().bytes,
        whmcs_client_id=client_id,
        customer_type="unknown",
        display_name=name,
    )


def _lab_default_source():
    source, _ = NfsenSources.objects.get_or_create(
        name="lab-default",
        defaults={
            "uuid": uuid.uuid4().bytes,
            "collector_host": "127.0.0.1",
            "flow_version": "v9",
            "data_root": "/var/nfsen",
        },
    )
    return source


@transaction.atomic
def create_manual_service(data, admin=None):
    """Create a manual service (§6 follow-up): package + quota + customer
    only; public_id, 30-day period and sentinel WHMCS ids generated here.
    Quota is bytes (monthly_quota_bytes wins over monthly_quota_gb)."""
    if data.get("monthly_quota_bytes") is not None:
        quota = int(data["monthly_quota_bytes"])
    else:
        quota = int(data["monthly_quota_gb"] * (1024 ** 3))
    if quota < 1:
        raise ServicesError("monthly quota must be positive", 400)
    group = _resolve_group(data.get("customer_group_id"))
    profile = _resolve_profile(data.get("service_profile_id"))
    source = None
    if data.get("nfsen_source_id"):
        source = get_source_by_uuid(data["nfsen_source_id"])
        if source is None:
            raise ServicesError("nfsen_source_id not found", 400)
    if source is None:
        source = _lab_default_source()
    customer = _manual_customer_for(data)
    now = timezone.now()
    svc = Services.objects.create(
        uuid=uuid.uuid4().bytes,
        public_id=next_public_id(now),
        origin="manual",
        whmcs_service_id=_next_manual_whmcs_service_id(),
        customer_id=customer,
        customer_group_id=group,
        service_profile_id=profile,
        nfsen_source_id=source,
        package=data["package"],
        status="pending",
        monthly_quota_bytes=quota,
        billing_cycle=data.get("billing_cycle", "monthly"),
        period_start=now,
        period_end=now + timedelta(days=30),
        next_due_date=(now + timedelta(days=30)).date(),
    )
    ensure_period(svc)
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="service.created",
        object_type="service", object_id=str(svc.id),
        after={"public_id": svc.public_id, "status": "pending",
               "origin": "manual"},
    )
    log_system("info", "api", "manual service created", {
        "service_id": int(svc.id), "public_id": svc.public_id,
    })
    return svc


def next_public_id(period_start):
    year = period_start.year if period_start is not None else timezone.now().year
    prefix = "ADS-SRV-%04d-" % year
    last = Services.objects.filter(public_id__startswith=prefix).order_by("-public_id").first()
    seq = 0
    if last is not None:
        try:
            seq = int(last.public_id.rsplit("-", 1)[1])
        except (ValueError, IndexError):
            seq = 0
    return "%s%06d" % (prefix, seq + 1)


def _resolve_group(group_id):
    if group_id is None:
        return None
    group = CustomerGroups.objects.filter(id=group_id, deleted_at__isnull=True).first()
    if group is None:
        raise ServicesError("customer_group_id not found", 400)
    return group


def _resolve_profile(profile_id):
    if profile_id is None:
        return None
    profile = ServiceProfiles.objects.filter(id=profile_id, deleted_at__isnull=True).first()
    if profile is None:
        raise ServicesError("service_profile_id not found", 400)
    return profile


def _save_interfaces_and_ranges(svc, interfaces, ip_ranges):
    import ipaddress

    for item in interfaces or []:
        device = get_device_by_uuid(item["device_id"])
        if device is None:
            raise ServicesError(
                "interface device_id not found: %s" % item["device_id"], 400)
        NetworkInterfaces.objects.create(
            service_id=svc, device_id=device, ifname=item["ifname"],
            ifindex=item.get("ifindex"), vlan_id=item.get("vlan_id"),
        )
    for item in ip_ranges or []:
        network = ipaddress.ip_network(item["cidr"], strict=False)
        IpRanges.objects.create(
            service_id=svc, cidr=str(network), family=network.version,
        )


@transaction.atomic
def create_service(data, admin=None):
    if Services.objects.filter(whmcs_service_id=data["whmcs_service_id"]).exists():
        raise ServicesError("whmcs_service_id already exists", 409)
    source = get_source_by_uuid(data["nfsen_source_id"])
    if source is None:
        raise ServicesError("nfsen_source_id not found", 400)
    group = _resolve_group(data.get("customer_group_id"))
    profile = _resolve_profile(data.get("service_profile_id"))
    customer, _ = Customers.objects.get_or_create(
        whmcs_client_id=data["client_id"],
        defaults={
            "uuid": uuid.uuid4().bytes,
            "customer_type": "unknown",
            "display_name": "WHMCS client %d" % data["client_id"],
        },
    )
    svc = Services.objects.create(
        uuid=uuid.uuid4().bytes,
        public_id=next_public_id(data["period_start"]),
        origin=data.get("origin", "whmcs"),
        whmcs_service_id=data["whmcs_service_id"],
        customer_id=customer,
        customer_group_id=group,
        service_profile_id=profile,
        nfsen_source_id=source,
        package=data["package"],
        status="pending",
        monthly_quota_bytes=data["monthly_quota_bytes"],
        billing_cycle=data["billing_cycle"],
        period_start=data["period_start"],
        period_end=data["period_end"],
        next_due_date=data["next_due_date"],
    )
    _save_interfaces_and_ranges(svc, data.get("interfaces"), data.get("ip_ranges"))
    ensure_period(svc)
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="service.created",
        object_type="service", object_id=str(svc.id),
        after={"public_id": svc.public_id, "status": "pending"},
    )
    log_system("info", "api", "service created", {
        "service_id": int(svc.id), "public_id": svc.public_id,
    })
    return svc


def create_service_identifier(data, admin=None):
    """Create a service by identifier ONLY (user rule 2026-11-29: creation
    is not automatic — only the service identifier is generated; the admin
    fills in router/source, quota, actions and group afterwards via PATCH).

    Only whmcs_service_id + client_id are taken from the caller. The row
    is created pending with package "unassigned" and a 1-byte placeholder
    quota (the DDL CHECK requires monthly_quota_bytes > 0 — 1 byte means
    "unset"), a 30-day placeholder period, and the shared lab-default
    NfSen source as an unassigned placeholder (nfsen_source_id is NOT
    NULL in the DDL). Nothing is provisioned on any device.
    """
    if Services.objects.filter(whmcs_service_id=data["whmcs_service_id"]).exists():
        raise ServicesError("whmcs_service_id already exists", 409)
    customer, _ = Customers.objects.get_or_create(
        whmcs_client_id=data["whmcs_client_id"],
        defaults={
            "uuid": uuid.uuid4().bytes,
            "customer_type": "unknown",
            "display_name": "WHMCS client %d" % data["whmcs_client_id"],
        },
    )
    source, _ = NfsenSources.objects.get_or_create(
        name="lab-default",
        defaults={
            "uuid": uuid.uuid4().bytes,
            "collector_host": "127.0.0.1",
            "flow_version": "v9",
            "data_root": "/var/nfsen",
        },
    )
    now = timezone.now()
    svc = Services.objects.create(
        uuid=uuid.uuid4().bytes,
        public_id=next_public_id(now),
        whmcs_service_id=data["whmcs_service_id"],
        customer_id=customer,
        origin="manual",
        nfsen_source_id=source,
        package="unassigned",
        status="pending",
        monthly_quota_bytes=1,
        billing_cycle="monthly",
        period_start=now,
        period_end=now + timedelta(days=30),
        next_due_date=(now + timedelta(days=30)).date(),
    )
    ensure_period(svc)
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="service.created",
        object_type="service", object_id=str(svc.id),
        after={"public_id": svc.public_id, "status": "pending",
               "identifier_only": True},
    )
    log_system("info", "api", "service identifier created", {
        "service_id": int(svc.id), "public_id": svc.public_id,
    })
    return svc


@transaction.atomic
def patch_service(svc, data, admin=None):
    if svc.status == "terminated":
        raise ServicesError("cannot patch a terminated service", 422)
    before = {"package": svc.package,
              "monthly_quota_bytes": int(svc.monthly_quota_bytes)}
    if "package" in data:
        svc.package = data["package"]
    if "monthly_quota_bytes" in data:
        svc.monthly_quota_bytes = data["monthly_quota_bytes"]
    if "next_due_date" in data:
        svc.next_due_date = data["next_due_date"]
    if "period_end" in data:
        svc.period_end = data["period_end"]
    if "service_profile_id" in data:
        svc.service_profile_id = _resolve_profile(data["service_profile_id"])
    # Round 3 (§5): admin-filled service record fields.
    if "interface_on_device" in data:
        svc.interface_on_device = (data["interface_on_device"] or "")[:64]
    if "router_device" in data:
        svc.router_device = (data["router_device"] or "")[:100]
    if "router_device_id" in data:
        ref = data["router_device_id"]
        if ref in (None, ""):
            svc.router_device_ref = None
        else:
            device = get_device_by_uuid(ref)
            if device is None:
                raise ServicesError("router_device_id not found", 400)
            svc.router_device_ref = device
            svc.router_device = device.name
    if "shaped_bandwidth_mbps" in data:
        value = data["shaped_bandwidth_mbps"]
        if value is not None and int(value) < 0:
            raise ServicesError("shaped_bandwidth_mbps must be >= 0", 400)
        svc.shaped_bandwidth_mbps = value
    if "ip_range" in data:
        svc.ip_range = (data["ip_range"] or "")[:43]
    if "interface_type" in data:
        svc.interface_type = data["interface_type"]
    svc.save()
    if "interfaces" in data:
        NetworkInterfaces.objects.filter(service_id=svc).delete()
    if "ip_ranges" in data:
        IpRanges.objects.filter(service_id=svc).delete()
    _save_interfaces_and_ranges(
        svc, data.get("interfaces"), data.get("ip_ranges"))
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="service.updated",
        object_type="service", object_id=str(svc.id), before=before,
        after={"package": svc.package,
               "monthly_quota_bytes": int(svc.monthly_quota_bytes)},
    )
    return svc


def delete_service(svc, admin=None):
    """Admin delete (§6): services are never hard-deleted (the DDL comment
    on archived_at: "row is never hard-deleted"). Delete archives the
    service: status terminated + archived_at set."""
    if svc.status == "terminated" and svc.archived_at is not None:
        raise ServicesError("service is already deleted", 409)
    now = timezone.now()
    svc.status = "terminated"
    svc.archived_at = now
    svc.terminated_at = now
    svc.save(update_fields=["status", "archived_at", "terminated_at"])
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="service.deleted",
        object_type="service", object_id=str(svc.id),
        after={"public_id": svc.public_id, "archived_at": now.isoformat()},
    )
    return svc


def update_device(dev, data, admin=None):
    """Admin device update (§7). mgmt_ip is given as a string IP."""
    import ipaddress as _ipaddress
    if "name" in data:
        if Devices.objects.filter(name=data["name"]).exclude(id=dev.id).exists():
            raise ServicesError("device name already exists", 409)
        dev.name = data["name"]
    if "mgmt_ip" in data:
        try:
            packed = _ipaddress.ip_address(data["mgmt_ip"]).packed
        except ValueError:
            raise ServicesError("mgmt_ip must be a valid IP address", 400)
        dev.mgmt_ip = packed
    if "mgmt_port" in data:
        dev.mgmt_port = int(data["mgmt_port"])
    if "device_type" in data:
        dev.device_type = data["device_type"]
    if "ios_version" in data:
        dev.ios_version = data["ios_version"]
    if "is_active" in data:
        dev.is_active = bool(data["is_active"])
    dev.save()
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="device.updated",
        object_type="device", object_id=str(dev.id),
        after={"name": dev.name},
    )
    return dev


def delete_device(dev, admin=None):
    """Admin device delete (§7): soft delete via deleted_at."""
    if dev.deleted_at is not None:
        raise ServicesError("device is already deleted", 409)
    dev.deleted_at = timezone.now()
    dev.is_active = False
    dev.save(update_fields=["deleted_at", "is_active", "updated_at"])
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="device.deleted",
        object_type="device", object_id=str(dev.id),
        after={"name": dev.name},
    )
    return dev


# ---------------------------------------------------------------------------
# Lifecycle (synchronous in this mock/lab backend; operation stored as
# 'succeeded'). suspend/unsuspend/terminate reuse handle_whmcs_action.
# ---------------------------------------------------------------------------

def _apply_whmcs(action, svc, expected_status, admin, extra_fields=None):
    result = handle_whmcs_action(action, {
        "whmcs_service_id": int(svc.whmcs_service_id),
    })
    if not isinstance(result, dict) or not result.get("success"):
        error = (result or {}).get("error") or "%s failed" % action
        create_operation(action, svc, status="failed", error=error)
        raise ServicesError(error, 503)
    # The WHMCS module caches (action, whmcs_service_id) results for 24h, so a
    # repeat may return a stale cached success without re-applying the state.
    # Verify from the DB and apply the expected state directly if needed.
    svc.refresh_from_db()
    updates = {}
    if svc.status != expected_status:
        svc.status = expected_status
        updates["status"] = expected_status
    if extra_fields:
        for field, value in extra_fields.items():
            if getattr(svc, field) != value:
                setattr(svc, field, value)
                updates[field] = value
    if updates:
        svc.save(update_fields=list(updates))
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="service.%s" % action,
        object_type="service", object_id=str(svc.id),
        after={"status": svc.status},
    )
    return create_operation(action, svc, "succeeded", {"status": svc.status})


def suspend_service(svc, admin=None):
    if svc.status == "terminated":
        raise ServicesError("cannot suspend a terminated service", 422)
    if svc.status == "suspended":
        raise ServicesError("service is already suspended", 409)
    return _apply_whmcs("suspend", svc, "suspended", admin)


def unsuspend_service(svc, admin=None):
    if svc.status == "terminated":
        raise ServicesError("cannot unsuspend a terminated service", 422)
    if svc.status != "suspended":
        raise ServicesError("service is not suspended", 409)
    return _apply_whmcs("unsuspend", svc, "active", admin)


def terminate_service(svc, admin=None):
    if svc.status == "terminated":
        raise ServicesError("service is already terminated", 409)
    now = timezone.now()
    return _apply_whmcs("terminate", svc, "terminated", admin, extra_fields={
        "terminated_at": now, "archived_at": now,
    })


def renew_service(svc, data, admin=None):
    if svc.status == "terminated":
        raise ServicesError("cannot renew a terminated service", 422)
    svc.period_start = data["period_start"]
    svc.period_end = data["period_end"]
    svc.next_due_date = data["next_due_date"]
    svc.status = "active"
    svc.restriction_state = "none"
    svc.save(update_fields=["period_start", "period_end", "next_due_date",
                            "status", "restriction_state"])
    ensure_period(svc)
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="service.renew",
        object_type="service", object_id=str(svc.id),
        after={"period_start": str(svc.period_start),
               "next_due_date": str(svc.next_due_date)},
    )
    return create_operation("renew", svc, "succeeded", {
        "status": "active",
        "period_start": svc.period_start.isoformat(),
        "period_end": svc.period_end.isoformat(),
    })


def reset_quota_service(svc, period_start, admin=None):
    if svc.status == "terminated":
        raise ServicesError("cannot reset quota of a terminated service", 422)
    clash = TrafficPeriodUsage.objects.filter(
        service_id=svc, period_start=period_start, closed_at__isnull=True,
    ).first()
    if clash is not None:
        raise ServicesError(
            "a quota period is already open for that period_start", 409)
    old = TrafficPeriodUsage.objects.filter(
        service_id=svc, period_start=svc.period_start, closed_at__isnull=True,
    ).first()
    if old is not None:
        old.closed_at = timezone.now()
        old.reset_reason = "manual"
        old.save(update_fields=["closed_at", "reset_reason", "updated_at"])
    svc.period_start = period_start
    svc.save(update_fields=["period_start"])
    reset_period(svc, "manual", admin)
    return create_operation("reset_quota", svc, "succeeded", {
        "period_start": period_start.isoformat(),
    })


def change_package_service(svc, data, admin=None):
    if svc.status == "terminated":
        raise ServicesError("cannot change the package of a terminated service", 422)
    profile = _resolve_profile(data.get("service_profile_id"))
    before = {"package": svc.package,
              "monthly_quota_bytes": int(svc.monthly_quota_bytes)}
    svc.package = data["package"]
    svc.monthly_quota_bytes = data["monthly_quota_bytes"]
    if "service_profile_id" in data:
        svc.service_profile_id = profile
    svc.save()
    TrafficPeriodUsage.objects.filter(
        service_id=svc, period_start=svc.period_start,
    ).update(quota_bytes=int(svc.monthly_quota_bytes))
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="service.change_package",
        object_type="service", object_id=str(svc.id), before=before,
        after={"package": svc.package,
               "monthly_quota_bytes": int(svc.monthly_quota_bytes)},
    )
    return create_operation("change_package", svc, "succeeded", {
        "package": svc.package,
        "monthly_quota_bytes": int(svc.monthly_quota_bytes),
    })


def apply_policy_service(svc, data, admin=None):
    """Sandbox/mock policy action: no real network execution. Records a
    pending TrafficActions row (and the operation) for later approval /
    execution by the Phase-3 command pipeline."""
    if svc.status == "terminated":
        raise ServicesError("cannot apply a policy to a terminated service", 422)
    template_version_id = None
    if data.get("template_version_id"):
        # CommandTemplateVersions has no uuid column; the uuid identifies the
        # template (CommandTemplates.uuid) and the latest version is used.
        raw = uuid_bytes(data["template_version_id"])
        template = None
        if raw is not None:
            from core.models_generated import CommandTemplates
            template = CommandTemplates.objects.filter(uuid=raw).first()
        if template is None:
            raise ServicesError("template_version_id not found", 400)
        latest = CommandTemplateVersions.objects.filter(
            template_id=template).order_by("-version").first()
        if latest is None:
            raise ServicesError("template has no versions", 400)
        template_version_id = latest.id
    resolved = policy_resolve(svc)
    if template_version_id is None and resolved:
        template_version_id = resolved.get("template_version_id")
    action = TrafficActions.objects.create(
        service_id=svc, action=data["action"], status="pending",
        requested_by=admin,
    )
    log_system("info", "api", "policy action requested (mock, not executed)", {
        "service_id": int(svc.id), "action": data["action"],
        "traffic_action_id": int(action.id),
        "resolved_policy": resolved["name"] if resolved else None,
    })
    return create_operation("apply_policy", svc, "succeeded", {
        "action": data["action"],
        "traffic_action_id": int(action.id),
        "template_version_id": template_version_id,
    })


# ---------------------------------------------------------------------------
# Usage
# ---------------------------------------------------------------------------

def usage_summary_for(svc):
    summary = usage_summary(svc)
    summary["service_id"] = uuid_str(svc.uuid)
    return summary


def usage_buckets(svc, granularity, date_from=None, date_to=None):
    """Hourly/daily/monthly buckets in the OpenAPI UsageBucket shape."""
    if granularity == "hourly":
        model = TrafficHourlyUsage
    elif granularity == "daily":
        model = TrafficDailyUsage
    elif granularity == "monthly":
        model = TrafficMonthlyUsage
    else:
        raise ServicesError("granularity must be hourly, daily or monthly", 400)
    rows = list(model.objects.filter(service_id=svc).order_by("period_start"))
    out = []
    for row in rows:
        start = row.period_start
        if isinstance(start, datetime):
            key = start
        else:  # TrafficDailyUsage.period_start is a date
            key = datetime.combine(start, dt_time.min, tzinfo=dt_timezone.utc)
        if date_from is not None and key < date_from:
            continue
        if date_to is not None and key > date_to:
            continue
        out.append({
            "period_start": key,
            "bytes_in": int(row.bytes_in),
            "bytes_out": int(row.bytes_out),
            "bytes_total": int(row.bytes_in) + int(row.bytes_out),
            "is_incomplete": bool(row.is_incomplete),
        })
    return out


def alerts_list(svc):
    rows = TrafficAlerts.objects.filter(
        service_id=svc, period_start=svc.period_start,
    ).order_by("threshold_percent")
    return [{
        "threshold_percent": int(row.threshold_percent),
        "period_start": row.period_start,
        "triggered_at": row.triggered_at,
        "acknowledged_by": row.acknowledged_by_id,
    } for row in rows]


@transaction.atomic
def create_correction(svc, data, admin=None):
    if svc.status == "terminated":
        raise ServicesError("cannot correct usage of a terminated service", 422)
    TrafficAdjustments.objects.create(
        service_id=svc, period_start=data["period_start"],
        delta_bytes=data["delta_bytes"], reason=data["reason"],
        created_by=admin,
    )
    period = TrafficPeriodUsage.objects.filter(
        service_id=svc, period_start=data["period_start"],
    ).first()
    if period is not None:
        total = sum(
            int(a.delta_bytes) for a in TrafficAdjustments.objects.filter(
                service_id=svc, period_start=data["period_start"])
        )
        period.adjust_bytes = total
        period.save(update_fields=["adjust_bytes", "updated_at"])
    elif data["period_start"] == svc.period_start:
        ensure_period(svc)
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="usage.corrected",
        object_type="service", object_id=str(svc.id),
        after={"delta_bytes": data["delta_bytes"], "reason": data["reason"]},
    )
    return usage_summary_for(svc)


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------

def _consumer_row(svc, period):
    quota = int(period.quota_bytes) if period is not None else int(svc.monthly_quota_bytes)
    used = 0
    if period is not None:
        used = max(0, int(period.used_bytes) + int(period.adjust_bytes or 0))
    percent = round(used / quota * 100, 2) if quota > 0 else 0.0
    return {
        "service_id": uuid_str(svc.uuid),
        "public_id": svc.public_id,
        "used_bytes": used,
        "quota_bytes": quota,
        "used_percent": percent,
        "period_start": period.period_start if period is not None else svc.period_start,
    }


def _current_period(svc):
    return TrafficPeriodUsage.objects.filter(
        service_id=svc, period_start=svc.period_start,
    ).first()


def report_traffic(group_by, date_from=None, date_to=None):
    if group_by not in ("service", "customer_group", "nfsen_source", "day"):
        raise ServicesError(
            "group_by must be service, customer_group, nfsen_source or day", 400)
    rows = list(TrafficDailyUsage.objects.all().order_by("period_start"))
    services = {s.id: s for s in Services.objects.all()}
    acc = {}
    for row in rows:
        key = row.period_start
        if date_from is not None and datetime.combine(
                key, dt_time.min, tzinfo=dt_timezone.utc) < date_from:
            continue
        if date_to is not None and datetime.combine(
                key, dt_time.min, tzinfo=dt_timezone.utc) > date_to:
            continue
        svc = services.get(row.service_id_id)
        if group_by == "service":
            gkey = uuid_str(svc.uuid) if svc else str(row.service_id_id)
            label = {"service_id": gkey,
                     "public_id": svc.public_id if svc else None}
        elif group_by == "customer_group":
            gid = svc.customer_group_id_id if svc else None
            gkey = str(gid) if gid else "none"
            label = {"customer_group_id": gid}
        elif group_by == "nfsen_source":
            gkey = uuid_str(svc.nfsen_source_id.uuid) if svc and svc.nfsen_source_id_id else "none"
            label = {"nfsen_source_id": gkey}
        else:
            gkey = key.isoformat()
            label = {"day": gkey}
        bucket = acc.setdefault(gkey, {"group": gkey, "bytes_in": 0,
                                       "bytes_out": 0, "bytes_total": 0, **label})
        bucket["bytes_in"] += int(row.bytes_in)
        bucket["bytes_out"] += int(row.bytes_out)
        bucket["bytes_total"] += int(row.bytes_in) + int(row.bytes_out)
    return {"data": [acc[k] for k in sorted(acc)]}


def rank_consumers(order, limit, period="current"):
    if period not in ("current", "last"):
        raise ServicesError("period must be current or last", 400)
    rows = []
    for svc in Services.objects.filter(status="active", archived_at__isnull=True):
        if period == "current":
            prow = _current_period(svc)
        else:
            prow = TrafficPeriodUsage.objects.filter(
                service_id=svc,
            ).exclude(period_start=svc.period_start).order_by("-period_start").first()
            if prow is None:
                continue
        rows.append(_consumer_row(svc, prow))
    rows.sort(key=lambda r: r["used_percent"], reverse=(order == "top"))
    return {"data": rows[:limit]}


def near_quota_services(threshold):
    rows = []
    for svc in Services.objects.filter(archived_at__isnull=True):
        prow = _current_period(svc)
        if prow is None:
            continue
        row = _consumer_row(svc, prow)
        if row["used_percent"] >= threshold:
            row["threshold"] = threshold
            rows.append(row)
    rows.sort(key=lambda r: r["used_percent"], reverse=True)
    return {"data": rows}


def restricted_services():
    rows = []
    for svc in Services.objects.filter(archived_at__isnull=True).exclude(
            restriction_state="none"):
        rows.append({
            "service_id": uuid_str(svc.uuid),
            "public_id": svc.public_id,
            "status": svc.status,
            "restriction_state": svc.restriction_state,
        })
    return {"data": rows}


def peak_analysis(granularity, date_from=None, date_to=None):
    if granularity in ("1m", "5m"):
        model, time_field = TrafficRawUsage, "bucket_start"
        service_key = lambda r: int(r.service_id)  # plain bigint, not an FK
    elif granularity == "1h":
        model, time_field = TrafficHourlyUsage, "period_start"
        service_key = lambda r: r.service_id_id
    elif granularity == "1d":
        model, time_field = TrafficDailyUsage, "period_start"
        service_key = lambda r: r.service_id_id
    else:
        raise ServicesError("granularity must be 1m, 5m, 1h or 1d", 400)
    best = {}
    for row in model.objects.all().order_by(time_field):
        start = getattr(row, time_field)
        if isinstance(start, datetime):
            key = start
        else:
            key = datetime.combine(start, dt_time.min, tzinfo=dt_timezone.utc)
        if date_from is not None and key < date_from:
            continue
        if date_to is not None and key > date_to:
            continue
        total = int(row.bytes_in) + int(row.bytes_out)
        sid = service_key(row)
        if sid not in best or total > best[sid]["bytes_total"]:
            best[sid] = {
                "service_id_int": sid, "period_start": key,
                "bytes_in": int(row.bytes_in), "bytes_out": int(row.bytes_out),
                "bytes_total": total,
            }
    services = {s.id: s for s in Services.objects.all()}
    data = []
    for sid, peak in sorted(best.items()):
        svc = services.get(sid)
        if svc is None:
            continue
        data.append({
            "service_id": uuid_str(svc.uuid),
            "public_id": svc.public_id,
            "period_start": peak["period_start"],
            "bytes_in": peak["bytes_in"],
            "bytes_out": peak["bytes_out"],
            "bytes_total": peak["bytes_total"],
            "granularity": granularity,
        })
    return {"data": data}


def _csv_text(headers, rows):
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(headers)
    for row in rows:
        writer.writerow([row.get(h, "") for h in headers])
    return output.getvalue()


def _scope_service_ids(scope=None):
    """Resolve a scope filter to a set of service DB ids (or None = all).

    scope = {"customer_group_id": int} | {"customer_id": int (WHMCS client
    id) | "user_id": int (customer row id)} | {"service_id": uuid-or-int}.
    """
    scope = scope or {}
    if scope.get("service_id"):
        svc = get_service_by_uuid_or_id(scope["service_id"])
        return {svc.id} if svc is not None else set()
    if scope.get("customer_group_id") is not None:
        return set(Services.objects.filter(
            customer_group_id_id=scope["customer_group_id"]).values_list("id", flat=True))
    client_id = scope.get("customer_id") or scope.get("user_id")
    if client_id is not None:
        if scope.get("user_id") is not None:
            return set(Services.objects.filter(
                customer_id_id=int(client_id)).values_list("id", flat=True))
        return set(Services.objects.filter(
            customer_id__whmcs_client_id=int(client_id)).values_list("id", flat=True))
    return None


def _filter_rows_by_service_ids(rows, allowed, key="service_id"):
    if allowed is None:
        return rows
    out = []
    for row in rows:
        raw = row.get(key)
        svc = get_service_by_uuid_or_id(raw) if raw is not None else None
        if svc is not None and svc.id in allowed:
            out.append(row)
    return out


def export_report_data(report_type, date_from=None, date_to=None, scope=None):
    """Build one report's (headers, rows). Shared by CSV and JSON export."""
    if report_type == "traffic":
        payload = report_traffic("service", date_from, date_to)
        headers = ["group", "bytes_in", "bytes_out", "bytes_total"]
        rows = payload["data"]
        allowed = _scope_service_ids(scope)
        if allowed is not None:
            kept = []
            for r in rows:
                svc = get_service_by_uuid_or_id(r.get("group"))
                if svc is not None and svc.id in allowed:
                    kept.append(r)
            rows = kept
    elif report_type == "top_consumers":
        payload = rank_consumers("top", 200, "current")
        headers = ["service_id", "public_id", "used_bytes", "quota_bytes", "used_percent"]
        rows = _filter_rows_by_service_ids(payload["data"], _scope_service_ids(scope))
    elif report_type == "near_quota":
        payload = near_quota_services(80)
        headers = ["service_id", "public_id", "used_bytes", "quota_bytes", "used_percent"]
        rows = _filter_rows_by_service_ids(payload["data"], _scope_service_ids(scope))
    elif report_type == "restricted":
        payload = restricted_services()
        headers = ["service_id", "public_id", "status", "restriction_state"]
        rows = _filter_rows_by_service_ids(payload["data"], _scope_service_ids(scope))
    elif report_type == "audit":
        from core.models_generated import AuditLogs
        qs = AuditLogs.objects.all().order_by("-created_at")
        if date_from is not None:
            qs = qs.filter(created_at__gte=date_from)
        if date_to is not None:
            qs = qs.filter(created_at__lte=date_to)
        rows = [{
            "id": int(r.id), "actor_type": r.actor_type, "action": r.action,
            "object_type": r.object_type or "", "object_id": r.object_id or "",
            "created_at": r.created_at.isoformat() if r.created_at else "",
        } for r in qs[:500]]
        headers = ["id", "actor_type", "action", "object_type", "object_id", "created_at"]
    else:
        raise ServicesError("unknown report type: %s" % report_type, 400)
    return headers, rows


def export_report(report_type, fmt, date_from=None, date_to=None, scope=None):
    """CSV or JSON export (§3): xlsx/pdf stay out of scope for this
    mock/lab backend and are rejected with 400. Returns
    ``(content, row_count)`` where content is the CSV text for csv, or the
    row list (JSON-serialisable) for json."""
    if fmt not in ("csv", "json"):
        raise ServicesError(
            "unsupported format: %s (only csv and json are supported in "
            "this mock/lab backend; xlsx/pdf are out of scope)" % fmt, 400)
    headers, rows = export_report_data(report_type, date_from, date_to, scope)
    if fmt == "json":
        return rows, len(rows)
    csv_text = _csv_text(headers, rows)
    return csv_text, len(rows)


# ---------------------------------------------------------------------------
# NfSen health (DB-derived only; no real collector is contacted)
# ---------------------------------------------------------------------------

def nfsen_health(source):
    last = TrafficRawUsage.objects.filter(
        nfsen_source_id=int(source.id)).order_by("-collected_at").first()
    return {
        "source_id": uuid_str(source.uuid),
        "status": "active" if source.is_active else "inactive",
        "last_collected_at": last.collected_at if last else None,
        # Mock/lab data is sparse; gap detection over real nfcapd files is
        # out of scope, so no gap windows are reported.
        "gap_windows": [],
    }
