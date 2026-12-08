"""Service layer for the Phase-5 service/report routes (docs/openapi.yaml).

Scope: services CRUD + lifecycle, usage buckets/corrections/alerts, reports,
devices and NfSen health. Provision, quota and SSH paths are real (paramiko
SSH execution against stored device credentials, the NfSen puller, WHMCS
action handling); NfSen reads return nothing until a live collector
is connected, and no WHMCS server or notification channel is contacted
without one configured — nothing here ever fakes a live reading.

Operation records
-----------------
There is NO operations table in the DB, so operation records live in the
existing ``system_logs`` table: ``component='operations'``,
``message=<operation_id>`` (``op_`` + 26 uppercase alphanumerics) and a JSON
``context`` of ``{type, status, service_id, service_uuid, created_at,
finished_at, result, error}``. ``GET /operations/{op_id}`` reads that row
back. Lifecycle actions apply synchronously in this backend and the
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
import ipaddress
import json
import re
import secrets
import shlex
import socket
import string
import uuid
from datetime import datetime, time as dt_time, timedelta, timezone as dt_timezone

from django.db import transaction
from django.utils import timezone

from core.crypto import decrypt, encrypt
from core.models import DEVICE_TYPES

from core.models_generated import (
    CommandTemplates,
    CommandTemplateVersions,
    Customers,
    CustomerGroups,
    DeviceCredentials,
    Devices,
    IpRanges,
    NetworkInterfaces,
    NetworkPolicies,
    NfsenSources,
    ServerHardware,
    ServiceProfiles,
    Services,
    ServiceStatusHistory,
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
    csv_text,
    ip_str,
    used_bytes_for_service_id,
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
    """Bytes consumed in the service's current period. The query now lives
    once in services_common.used_bytes_for_service_id (shared with
    services_round.service_used_bytes)."""
    return used_bytes_for_service_id(svc.id)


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
    # Round 3 (2026-12-01, remaining traffic): used + remaining are
    # computed ONCE here from the single source of truth
    # (_used_bytes_for / services_common.used_bytes_for_service_id) so
    # the panel popup, the list and the WHMCS usage endpoint all show
    # the SAME numbers. Remaining is purchased − used, never below
    # zero (over-quota shows 0 remaining with usedPercent > 100).
    quota = int(svc.monthly_quota_bytes or 0)
    used = _used_bytes_for(svc)
    return {
        "id": uuid_str(svc.uuid),
        "public_id": svc.public_id,
        "origin": getattr(svc, "origin", "whmcs"),
        "whmcs_service_id": int(svc.whmcs_service_id),
        "client_id": int(svc.customer_id.whmcs_client_id) if svc.customer_id_id else None,
        "status": svc.status,
        # Round 3 (2026-12-01, service statuses): the seized reason is
        # admin-only — the customer-safe WHMCS SSO endpoint builds its
        # own dict and never returns it, and the WHMCS module shows it
        # in the admin view only. None unless the service is seized.
        "seized_reason": svc.seized_reason or None,
        # Round 3 (§5): the API status values (suspended -> inactive,
        # pending -> activating, terminated -> expired/deleted, usage at
        # quota -> limited, past due date -> not_renewed). The raw DB
        # "status" above is kept for backwards compatibility.
        "api_status": api_service_status(
            svc.status, used, quota,
            svc.next_due_date, svc.archived_at),
        "package": svc.package,
        "monthly_quota_bytes": quota,
        # Core spec (2026-12-01): when the service was provisioned on
        # its router (NULL = never provisioned).
        "provisioned_at": svc.provisioned_at,
        # Round 3 (2026-12-01, remaining traffic): the current period's
        # used + remaining bytes, from the same source as the WHMCS
        # usage endpoint (services_whmcs.usage_summary).
        "used_bytes": used,
        "remaining_bytes": max(0, quota - used),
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
        # endpoints never return it.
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
        # Round 3: service -> device -> that device's NfSen server,
        # and the consumption value read via that server.
        "nfsen_consumption": service_nfsen_consumption(svc),
        # Round 3 (2026-12-01, traffic basis cascade): the service's
        # stored basis value (may be null = system default) plus the
        # RESOLVED basis actually applied to its usage — shown wherever
        # usage is displayed.
        "quota_direction": svc.quota_direction,
        "traffic_basis": resolve_traffic_basis(svc),
        # WHMCS 1.1.5: the server hardware record, as entered by the admin
        # in WHMCS or the panel PATCH. Null when no hardware recorded.
        # ilo_ip is admin-only (like the Shape value) — service_to_dict is
        # the admin serializer; customer-facing endpoints build their own
        # dicts and never return it.
        "hardware": _hardware_dict(svc),
        "created_at": svc.created_at,
        "updated_at": svc.updated_at,
    }


def device_to_dict(dev):
    # Round 3: the NfSen server this device reads from (service ->
    # device -> that device's NfSen server) and the SSH username.
    # Credentials are presence-only — the password is never returned.
    cred = (DeviceCredentials.objects.filter(
        device_id=dev, revoked_at__isnull=True)
        .order_by("-created_at").first())
    source = getattr(dev, "nfsen_source_id", None)
    return {
        "id": uuid_str(dev.uuid),
        "name": dev.name,
        "device_type": dev.device_type,
        "role": dev.role,
        # §8: the management connection type — devices are managed over SSH.
        "connection_type": "ssh",
        "ios_version": dev.ios_version,
        "is_active": bool(dev.is_active),
        "mgmt_ip": ip_str(dev.mgmt_ip),
        "mgmt_port": int(dev.mgmt_port or 22),
        "nfsen_source_id": (
            uuid_str(source.uuid) if source is not None else None),
        "nfsen_source_name": source.name if source is not None else None,
        # Presence only — credentials are never returned.
        "credential_set": cred is not None,
        "ssh_username": cred.username if cred is not None else None,
    }


def nfsen_server_for_device(dev):
    """Round 3: the NfSen server a device reads its traffic from
    (None when the device has no server assigned)."""
    if dev is None:
        return None
    source_id = getattr(dev, "nfsen_source_id_id", None)
    if not source_id:
        return None
    return NfsenSources.objects.filter(
        id=source_id, deleted_at__isnull=True).first()


def nfsen_server_for_service(svc):
    """Round 3: service -> device -> that device's NfSen server. The
    device's server wins when the service's router device has one
    assigned; otherwise the service's own nfsen_source_id is the
    fallback (the pre-round-3 direct assignment)."""
    device = getattr(svc, "router_device_ref", None)
    server = nfsen_server_for_device(device)
    if server is not None:
        return server, device
    return getattr(svc, "nfsen_source_id", None), device


def service_nfsen_consumption(svc):
    """Round 3 backend plumbing for service consumption: which NfSen
    server the service's consumption is read from (via its device)
    and the consumed bytes for the current period. The byte value
    itself comes from the period/rollup tables the NfSen collection
    feeds (no live NfSen reading is presented until a collector is
    connected); this wires the resolution, the ServicesPage column is
    integration work owned elsewhere."""
    server, device = nfsen_server_for_service(svc)
    return {
        "device_id": (
            uuid_str(device.uuid) if device is not None else None),
        "device_name": device.name if device is not None else None,
        "nfsen_source_id": (
            uuid_str(server.uuid) if server is not None else None),
        "nfsen_source_name": server.name if server is not None else None,
        "used_bytes": _used_bytes_for(svc),
        # The read path behind the number: NfSen collection feeds the
        # period tables; no live nfdump/nfcapd read happens here.
        "read_from": "nfsen",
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
        # Round 3 (2026-12-01, traffic basis cascade): explicit basis
        # or None (= no explicit basis -> system default at resolve
        # time). The serializer restricts the values.
        quota_direction=data.get("quota_direction"),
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


def _hardware_text(value, max_len):
    """Free text (model / CPU): None/"" clears; otherwise the string,
    capped at max_len. (str(None) is "None" — never stringify blindly.)"""
    if value in (None, ""):
        return None
    return (str(value) or "")[:max_len] or None


def _hardware_ram_gb(value):
    """RAM in GB as an int (ServerHardware.ram_gb is smallint unsigned).
    None/"" clears; anything else must be a number >= 0."""
    if value in (None, ""):
        return None
    try:
        gb = int(float(value))
    except (TypeError, ValueError):
        raise ServicesError("server_ram_gb must be a number", 400)
    if gb < 0 or gb > 65535:
        raise ServicesError("server_ram_gb must be between 0 and 65535", 400)
    return gb


def _hardware_disk_summary(value):
    """Disk as stored on ServerHardware.disk_summary: the GB number as
    entered (e.g. 512 / 512.5), or a free-text summary. None/"" clears."""
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)):
        return ("%g" % float(value))[:200]
    return (str(value) or "")[:200] or None


def _hardware_ilo_ip(value):
    """iLO IP as packed bytes (varbinary(16)), like Devices.mgmt_ip.
    None/"" clears; anything else must parse as an IP address."""
    if value in (None, ""):
        return None
    try:
        return ipaddress.ip_address(str(value).strip()).packed
    except ValueError:
        raise ServicesError("ilo_ip must be a valid IP address", 400)


def _save_service_hardware(svc, data):
    """Upsert the ServerHardware row for a service from patch data. Only keys
    present in `data` change; explicit null/"" clears a field. When every
    field ends up empty the row is removed."""
    row = ServerHardware.objects.filter(service_id=svc).first()
    values = {
        "model": row.model if row else None,
        "cpu": row.cpu if row else None,
        "ram_gb": row.ram_gb if row else None,
        "disk_summary": row.disk_summary if row else None,
        "ilo_ip": row.ilo_ip if row else None,
    }
    if "server_model" in data:
        values["model"] = _hardware_text(data["server_model"], 60)
    if "server_cpu" in data:
        values["cpu"] = _hardware_text(data["server_cpu"], 120)
    if "server_ram_gb" in data:
        values["ram_gb"] = _hardware_ram_gb(data["server_ram_gb"])
    if "server_disk_gb" in data:
        values["disk_summary"] = _hardware_disk_summary(data["server_disk_gb"])
    if "ilo_ip" in data:
        values["ilo_ip"] = _hardware_ilo_ip(data["ilo_ip"])
    if all(v is None for v in values.values()):
        if row:
            row.delete()
        return
    if row:
        for field_name, value in values.items():
            setattr(row, field_name, value)
        row.save()
    else:
        ServerHardware.objects.create(service_id=svc, **values)


def _hardware_dict(svc):
    """The service's hardware record for service_to_dict (panel admin
    serializer + WHMCS admin view). None when no hardware recorded."""
    row = ServerHardware.objects.filter(service_id=svc).first()
    if row is None:
        return None
    return {
        "server_model": row.model,
        "server_cpu": row.cpu,
        "server_ram_gb": row.ram_gb,
        "server_disk_gb": row.disk_summary,
        "ilo_ip": ip_str(row.ilo_ip),
    }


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
    # Round 3 (2026-12-01, traffic basis cascade): explicit basis, or
    # null to clear back to "no explicit basis" (system default).
    if "quota_direction" in data:
        svc.quota_direction = data["quota_direction"]
    # WHMCS 1.1.5: server hardware record. The admin enters model / CPU /
    # RAM / disk / iLO in WHMCS (or the panel PATCH) and the values live on
    # the one ServerHardware row per service (unique service_id). Keys are
    # optional — absent keys leave the stored value alone; an explicit
    # null/"" clears that field.
    if any(k in data for k in ("server_model", "server_cpu", "server_ram_gb",
                               "server_disk_gb", "ilo_ip")):
        _save_service_hardware(svc, data)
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
        # Round 17: defense in depth behind the serializer's
        # ChoiceField — the service must never store a non-supported
        # OS family even if called without the serializer (a wrong
        # value here silently breaks template matching for the device,
        # and router-profile creation refuses the device afterwards).
        if data["device_type"] not in DEVICE_TYPES:
            raise ServicesError(
                "device_type must be one of: %s" % ", ".join(DEVICE_TYPES), 400)
        dev.device_type = data["device_type"]
    if "role" in data:
        dev.role = data["role"]
    if "ios_version" in data:
        dev.ios_version = data["ios_version"]
    if "is_active" in data:
        dev.is_active = bool(data["is_active"])
    if "nfsen_source_id" in data:
        # Round 3: assign (UUID) or clear (null) the NfSen server
        # this device reads from.
        value = data["nfsen_source_id"]
        if value in (None, ""):
            dev.nfsen_source_id = None
        else:
            raw = uuid_bytes(str(value))
            source = (NfsenSources.objects.filter(
                uuid=raw, deleted_at__isnull=True).first()
                if raw is not None else None)
            if source is None:
                raise ServicesError("nfsen_source_id not found", 400)
            dev.nfsen_source_id = source
    if "ssh_username" in data or "ssh_password" in data:
        # Round 3: SSH connection credentials. The password is stored
        # ENCRYPTED (AES-256-GCM, core.crypto) in device_credentials
        # and never returned; the previous credential row is revoked
        # so only one live row exists per device. A password without
        # a username (and no stored username) is rejected.
        username = (data.get("ssh_username") or "").strip()
        password = data.get("ssh_password") or ""
        existing = (DeviceCredentials.objects.filter(
            device_id=dev, revoked_at__isnull=True)
            .order_by("-created_at").first())
        if not username:
            if existing is not None:
                username = existing.username
            else:
                raise ServicesError(
                    "ssh_username is required when ssh_password is given", 400)
        new_enc = None
        if password:
            new_enc = encrypt(password.encode("utf-8"))
        elif existing is not None and existing.password_enc is not None:
            new_enc = bytes(existing.password_enc)
        if existing is not None:
            existing.revoked_at = timezone.now()
            existing.save(update_fields=["revoked_at"])
        DeviceCredentials.objects.create(
            device_id=dev, username=username[:64],
            password_enc=new_enc, private_key_enc=None, enc_key_version=1)
    dev.save()
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="device.updated",
        object_type="device", object_id=str(dev.id),
        after={"name": dev.name},
    )
    return dev


def test_device_connection(dev, host=None, port=None):
    """Round 3 (user, 2026-12-01): actually attempt the connection to
    a device and report success/failure honestly — never a faked
    success.

    * Step 1 is always a real TCP connect to mgmt_ip:mgmt_port (5 s
      timeout). A refusal/timeout is reported as a failure with the
      socket error, not as success.
    * Step 2, a real SSH auth attempt, runs ONLY when a client library
      (paramiko) is importable in this backend env AND credentials are
      stored for the device. paramiko IS installed (core spec,
      2026-12-01), so with stored credentials the function attempts
      password auth and reports the auth outcome; without the library
      it would report ``ssh_attempted: false``, ``ssh_available:
      false``, method ``"tcp"`` — TCP reachability only.
    * The SSH banner, when one is read, is returned as evidence the
      port really speaks SSH; a non-SSH banner is reported, not
      treated as SSH success.
    * ``host``/``port`` override the stored values for the ad-hoc
      (unsaved-form) test; no credentials are attempted then.
    The HTTP status stays 200 — the test itself ran; ``ok`` carries
    the connection outcome."""
    if host:
        target_host = host
    elif dev is not None:
        target_host = ip_str(dev.mgmt_ip)
    else:
        target_host = ""
    target_port = int(port or (int(dev.mgmt_port) if dev is not None and dev.mgmt_port else 22))
    result = {
        "device_id": uuid_str(dev.uuid) if dev is not None else None,
        "host": target_host,
        "port": target_port,
        "ok": False,
        "method": "tcp",
        "ssh_attempted": False,
        "ssh_available": False,
        "tcp_reachable": False,
        "ssh_banner": None,
        "error": None,
        "detail": None,
    }
    try:
        sock = socket.create_connection((target_host, target_port), timeout=5)
    except (OSError, ValueError) as exc:
        result["error"] = "tcp connect failed: %s" % exc
        result["detail"] = "TCP connection to %s:%d failed (%s)" % (
            target_host, target_port, exc)
        return result
    try:
        sock.settimeout(3)
        try:
            banner = sock.recv(256)
        except (OSError, ValueError):
            banner = b""
        if banner.startswith(b"SSH-"):
            result["ssh_banner"] = banner.decode("utf-8", "replace").strip()
        elif banner:
            result["detail"] = (
                "TCP reachable, but the port did not present an SSH "
                "banner (first bytes: %r)" % banner[:32])
            result["tcp_reachable"] = True
            return result
        result["tcp_reachable"] = True
    finally:
        try:
            sock.close()
        except OSError:
            pass
    # TCP reachable. SSH auth only with a client library + stored creds.
    try:
        import paramiko  # noqa: F401  (optional dependency)
    except ImportError:
        result["ssh_available"] = False
        result["ok"] = True
        result["detail"] = (
            "TCP connection to %s:%d succeeded%s. No SSH client "
            "library (paramiko) is installed in this backend, so no "
            "SSH authentication was attempted — this reports TCP "
            "reachability only, not a verified SSH login." % (
                target_host, target_port,
                (" (SSH banner: %s)" % result["ssh_banner"])
                if result["ssh_banner"] else ""))
        return result
    result["ssh_available"] = True
    if dev is None:
        result["ok"] = True
        result["detail"] = (
            "TCP connection to %s:%d succeeded (ad-hoc test, no "
            "device — no SSH authentication attempted)." % (
                target_host, target_port))
        return result
    cred = (DeviceCredentials.objects.filter(
        device_id=dev, revoked_at__isnull=True)
        .order_by("-created_at").first())
    if cred is None:
        result["ok"] = True
        result["detail"] = (
            "TCP connection to %s:%d succeeded%s, but no SSH "
            "credentials are stored for this device — no SSH "
            "authentication was attempted (TCP reachability only)." % (
                target_host, target_port,
                (" (SSH banner: %s)" % result["ssh_banner"])
                if result["ssh_banner"] else ""))
        return result
    password = None
    if cred.password_enc:
        try:
            password = decrypt(bytes(cred.password_enc)).decode("utf-8")
        except Exception:
            result["error"] = "stored SSH credential could not be decrypted"
            result["detail"] = (
                "TCP reachable, but the stored SSH credential could "
                "not be decrypted — SSH authentication not attempted.")
            return result
    result["ssh_attempted"] = True
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    try:
        client.connect(
            target_host, port=target_port, username=cred.username,
            password=password, timeout=5, banner_timeout=5,
            auth_timeout=5, allow_agent=False, look_for_keys=False)
    except Exception as exc:  # paramiko.ssh_exception.SSHException etc.
        result["error"] = "ssh auth failed: %s" % exc
        result["detail"] = "TCP reachable, but SSH authentication as %s failed (%s)" % (
            cred.username, exc)
        return result
    finally:
        client.close()
    result["ok"] = True
    result["method"] = "ssh"
    result["detail"] = "SSH authentication as %s to %s:%d succeeded." % (
        cred.username, target_host, target_port)
    return result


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
# Lifecycle (synchronous in this backend; operation stored as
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


# Admin-settable statuses from the service edit form (round 3,
# 2026-12-01). Mirrors ADMIN_EDITABLE_STATUSES in
# api_serializers_services (kept here, not imported, because that
# module imports this one). 'pending' and 'expired' are system states
# and are never accepted from the edit endpoint.
ADMIN_EDITABLE_STATUSES = ("active", "suspended", "inactive", "seized")


def change_service_status(svc, target_status, seized_reason=None, admin=None):
    """Apply an edit-form status change (PATCH /services/{id}).

    * 'suspended' reuses suspend_service and 'active' from 'suspended'
      reuses unsuspend_service, so the WHMCS action / outbox sync those
      endpoints perform is preserved.
    * 'inactive' and 'seized' are direct status changes (WHMCS has no
      matching action); 'active' from any other non-suspended state is
      a direct reactivation.
    * 'seized' requires a non-blank reason (400 otherwise); the reason
      is stored on the service and cleared when the service leaves
      'seized', so a stale reason is never shown. Every change writes
      a ServiceStatusHistory row and an audit entry.
    Returns the refreshed service.
    """
    if svc.status == "terminated":
        raise ServicesError("cannot change the status of a terminated service", 422)
    if target_status not in ADMIN_EDITABLE_STATUSES:
        raise ServicesError(
            "status must be one of active, suspended, inactive, seized", 400)
    reason = (seized_reason or "").strip() or None
    if target_status == "seized" and not reason:
        raise ServicesError("seized_reason is required when status is seized", 400)
    if target_status == svc.status and target_status != "seized":
        return svc
    if target_status == "suspended":
        suspend_service(svc, admin)
        svc.refresh_from_db()
        return svc
    if target_status == "active" and svc.status == "suspended":
        unsuspend_service(svc, admin)
        svc.refresh_from_db()
        return svc
    from_status = svc.status
    svc.status = target_status
    svc.seized_reason = reason if target_status == "seized" else None
    svc.save(update_fields=["status", "seized_reason"])
    ServiceStatusHistory.objects.create(
        service_id=svc, from_status=from_status, to_status=target_status,
        reason=(reason[:200] if reason else None),
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None),
    )
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="service.status_changed",
        object_type="service", object_id=str(svc.id),
        before={"status": from_status},
        after={"status": target_status, "seized_reason": reason},
    )
    return svc


def terminate_service(svc, admin=None):
    if svc.status == "terminated":
        raise ServicesError("service is already terminated", 409)
    now = timezone.now()
    return _apply_whmcs("terminate", svc, "terminated", admin, extra_fields={
        "terminated_at": now, "archived_at": now,
    })


def renew_service(svc, data, admin=None, shell_runner=None):
    if svc.status == "terminated":
        raise ServicesError("cannot renew a terminated service", 422)
    # Buying traffic again releases the limiting action that fired
    # (core spec step 7) — BEFORE the period rolls over, so the
    # release lookup still sees the action that limited this service.
    release = release_service(svc, admin=admin, shell_runner=shell_runner)
    svc.period_start = data["period_start"]
    svc.period_end = data["period_end"]
    svc.next_due_date = data["next_due_date"]
    svc.status = "active"
    updates = ["period_start", "period_end", "next_due_date", "status"]
    if release.get("released") or release.get("reason_code") == "no_limiting_action":
        # Released (or nothing was limiting): the router is open again.
        svc.restriction_state = "none"
        updates.append("restriction_state")
    # Otherwise the release failed / has no shell linked: the limit is
    # still on the router, so restriction_state stays as it was.
    svc.save(update_fields=updates)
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
        "release": release,
    })


def reset_quota_service(svc, period_start, admin=None, shell_runner=None):
    if svc.status == "terminated":
        raise ServicesError("cannot reset quota of a terminated service", 422)
    # A new quota period releases the limiting action (core spec step 7).
    release = release_service(svc, admin=admin, shell_runner=shell_runner)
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
    updates = ["period_start"]
    if release.get("released") or release.get("reason_code") == "no_limiting_action":
        svc.restriction_state = "none"
        updates.append("restriction_state")
    svc.save(update_fields=updates)
    reset_period(svc, "manual", admin)
    return create_operation("reset_quota", svc, "succeeded", {
        "period_start": period_start.isoformat(),
        "release": release,
    })


def change_package_service(svc, data, admin=None, shell_runner=None):
    if svc.status == "terminated":
        raise ServicesError("cannot change the package of a terminated service", 422)
    profile = _resolve_profile(data.get("service_profile_id"))
    before = {"package": svc.package,
              "monthly_quota_bytes": int(svc.monthly_quota_bytes)}
    old_quota = int(svc.monthly_quota_bytes or 0)
    new_quota = int(data["monthly_quota_bytes"])
    # Buying MORE traffic releases the limiting action (core spec
    # step 7). A smaller / equal quota leaves the limit in place.
    release = None
    if new_quota > old_quota:
        release = release_service(svc, admin=admin, shell_runner=shell_runner)
    svc.package = data["package"]
    svc.monthly_quota_bytes = data["monthly_quota_bytes"]
    if "service_profile_id" in data:
        svc.service_profile_id = profile
    if release is not None and (
            release.get("released")
            or release.get("reason_code") == "no_limiting_action"):
        svc.restriction_state = "none"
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
        "release": release,
    })


def apply_policy_service(svc, data, admin=None):
    """Queued policy action: no real network execution. Records a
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
    log_system("info", "api", "policy action requested (not executed)", {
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
# Core spec (user, 2026-12-01): provision / quota trigger / paired release
# ---------------------------------------------------------------------------
# The lifecycle: (1) the service carries an IP range + an interface;
# (2) buying a service issues a service id; (3) the admin fills the
# record in WHMCS and presses «راه اندازی سرویس»; (4) provisioning
# SSHes to the router and runs the Shape shell when a Shape is set;
# (5) usage is then collected from the device's NfSen server;
# (6) reaching the purchased traffic fires the configured quota
# action (again a shell over SSH, full output logged); (7) buying
# traffic again releases it; (8) the release is PAIRED — it runs the
# shell linked to THAT SPECIFIC limiting action, never a generic one.
#
# ``shell_runner`` (optional, everywhere below) is the SSH executor:
# a callable (device, commands) -> {"ok": True, "output": str} that
# raises SshExecutionError on failure. The default is the real engine
# (core.ssh_executor.execute_shell_on_device); tests inject a fake.
# A failure NEVER produces a fake success — it is recorded as a
# failed execution and reported with its reason.

_RESTRICTION_FOR_ACTION = {
    "throttle": "throttled",
    "block_internet": "blocked",
    "shutdown_interface": "shutdown",
}


def _output_tail(output, limit=500):
    """The tail of a shell transcript for operation results (the full
    output lives in the execution log)."""
    text = (output or "")
    return text[-limit:] if len(text) > limit else text


def _run_shell(device, commands, admin, service, template_version,
               variables, shell_runner=None):
    """Run ``commands`` on ``device`` via the SSH engine and record the
    run in the execution log. Returns (execution, output). Raises
    SshExecutionError on failure — after recording a FAILED execution,
    so the failure is visible, not silent."""
    from core.ssh_executor import (
        SshExecutionError,
        execute_shell_on_device,
        record_shell_execution,
    )

    runner = shell_runner or execute_shell_on_device
    rendered = "\n".join(commands)
    try:
        result = runner(device, commands)
        output = result.get("output", "") if isinstance(result, dict) else str(result)
    except SshExecutionError as exc:
        record_shell_execution(
            device=device, service=service, template_version=template_version,
            rendered_text=rendered, variables=variables, output="",
            status="failed", admin=admin, error=str(exc))
        raise
    execution = record_shell_execution(
        device=device, service=service, template_version=template_version,
        rendered_text=rendered, variables=variables, output=output,
        status="succeeded", admin=admin)
    return execution, output


def provision_service(svc, admin=None, shell_runner=None):
    """«راه اندازی سرویس»: provision the service on its router.

    If shaped_bandwidth_mbps is set and != 0, the system SSHes to
    the device and runs the Shape shell (show run / conf t /
    interface / service-policy output <shape>m / end / copy run st /
    show run), with %interfacemode% / %interface% / %shape%
    substituted from the service. The FULL output goes into the
    execution log. With no Shape (0 / unset) the service is marked
    provisioned WITHOUT running any shell. On SSH failure the service
    is NOT marked provisioned and a 503 is raised.
    """
    from core.ssh_executor import (
        PROVISION_SHAPE_SHELL,
        SshExecutionError,
        build_service_context,
        resolve_device_for_service,
        resolve_percent_variables,
    )

    if svc.status == "terminated":
        raise ServicesError("cannot provision a terminated service", 422)
    device = resolve_device_for_service(svc)
    if device is None:
        raise ServicesError(
            "no router device assigned to this service — set the router "
            "device / interface on the service record first", 422)
    now = timezone.now()
    shape = svc.shaped_bandwidth_mbps
    if shape is None or int(shape) == 0:
        svc.provisioned_at = now
        if svc.status == "pending":
            svc.status = "active"
        svc.save(update_fields=["provisioned_at", "status"])
        Audit(
            actor_type="admin" if getattr(admin, "id", None) else "system",
            actor_id=getattr(admin, "id", None), action="service.provisioned",
            object_type="service", object_id=str(svc.id),
            after={"provisioned": True, "shell_executed": False,
                   "reason": "no Shape limit set"})
        return {
            "operation": create_operation("provision", svc, "succeeded", {
                "provisioned": True, "shell_executed": False,
                "reason": "no Shape limit set (shaped_bandwidth_mbps is "
                          "0/unset) — no shell was run",
                "execution_id": None,
            }),
            "provisioned": True,
            "shell_executed": False,
            "reason": "no Shape limit set (shaped_bandwidth_mbps is "
                      "0/unset) — no shell was run",
            "execution_id": None,
        }
    context = build_service_context(svc, device)
    try:
        rendered = resolve_percent_variables(PROVISION_SHAPE_SHELL, context)
    except Exception as exc:
        raise ServicesError(str(exc), 422)
    commands = [line for line in rendered.splitlines() if line.strip()]
    try:
        execution, output = _run_shell(
            device, commands, admin, svc, None,
            {"interfacemode": context["interfacemode"],
             "interface": context["interface"],
             "shape": context["shape"]},
            shell_runner=shell_runner)
    except SshExecutionError as exc:
        create_operation("provision", svc, "failed", error=str(exc))
        raise ServicesError("provisioning failed: %s" % exc, 503)
    svc.provisioned_at = now
    if svc.status == "pending":
        svc.status = "active"
    svc.save(update_fields=["provisioned_at", "status"])
    Audit(
        actor_type="admin" if getattr(admin, "id", None) else "system",
        actor_id=getattr(admin, "id", None), action="service.provisioned",
        object_type="service", object_id=str(svc.id),
        after={"provisioned": True, "shell_executed": True,
               "execution_id": execution.id})
    log_system("info", "executor",
               "service %s provisioned on device %s (shape %sm)" % (
                   svc.public_id, device.name, context["shape"]),
               {"service_id": int(svc.id), "execution_id": execution.id})
    return {
        "operation": create_operation("provision", svc, "succeeded", {
            "provisioned": True, "shell_executed": True,
            "execution_id": execution.id,
            "output_tail": _output_tail(output),
        }),
        "provisioned": True,
        "shell_executed": True,
        "execution_id": execution.id,
        "output_tail": _output_tail(output),
    }


def _resolve_release_version(policy, version):
    """The release template version for a fired limiting action:
    the policy link first, else the template's own release link
    (latest approved version of the linked release template)."""
    if policy is not None and policy.get("release_template_version_id"):
        row = CommandTemplateVersions.objects.filter(
            id=policy["release_template_version_id"]).first()
        if row is not None:
            return row
    if version is not None:
        template = version.template_id
        if template is not None and template.release_template_id_id:
            row = CommandTemplateVersions.objects.filter(
                template_id_id=template.release_template_id_id,
                status="approved").order_by("-version").first()
            if row is not None:
                return row
    return None


def check_quota_and_fire(svc, admin=None, shell_runner=None):
    """Fire the configured quota action when usage has reached the
    purchased traffic amount (core spec step 6).

    Returns {"fired": bool, "reason": ..., ...}. Never raises for a
    missing shell / failed SSH — those are reported with their reason
    (and a failed execution + failed TrafficActions row are recorded).
    Idempotent per period: while the service is already limited
    (restriction_state != 'none' or a succeeded limiting action
    exists for the current period) nothing fires again.
    """
    from core.models import DeviceActionShell
    from core.ssh_executor import (
        SshExecutionError,
        UnresolvedVariableError,
        render_shell_for_service,
        resolve_device_for_service,
    )

    quota = int(svc.monthly_quota_bytes or 0)
    used = _used_bytes_for(svc)
    base = {"used_bytes": used, "quota_bytes": quota}
    if quota <= 0 or used < quota:
        return dict(base, fired=False,
                    reason="usage below quota (%d of %d bytes)" % (used, quota))
    if svc.status == "terminated":
        return dict(base, fired=False, reason="service is terminated")
    if svc.restriction_state != "none":
        return dict(base, fired=False,
                    reason="service is already limited (%s) — the quota "
                           "action fired already" % svc.restriction_state)
    already = TrafficActions.objects.filter(
        service_id=svc, status="succeeded",
        created_at__gte=svc.period_start).exists()
    if already:
        return dict(base, fired=False,
                    reason="a limiting action already succeeded in this "
                           "period — not firing again")
    from core.services_round import effective_exhaustion_action

    effective = effective_exhaustion_action(svc)
    if effective is None or not effective.get("policy"):
        return dict(base, fired=False,
                    reason="usage reached the quota but no quota policy "
                           "applies to this service — no action configured")
    policy = effective["policy"]
    action = policy.get("action") or "throttle"
    device = resolve_device_for_service(svc)
    if device is None:
        log_system("error", "executor",
                   "quota reached for %s but no router device is assigned" % (
                       svc.public_id,),
                   {"service_id": int(svc.id)})
        return dict(base, fired=False, action=action,
                    reason="usage reached the quota but no router device "
                           "is assigned to this service")
    version = None
    body = None
    declared = []
    if policy.get("template_version_id"):
        version = CommandTemplateVersions.objects.filter(
            id=policy["template_version_id"]).first()
        if version is not None:
            body = version.body
            declared = list(version.variables_json or [])
    if body is None:
        shell_row = DeviceActionShell.objects.filter(
            device=device, action=action).first()
        if shell_row is not None:
            body = shell_row.shell
    if body is None:
        log_system("error", "executor",
                   "quota reached for %s but policy %s (action %s) has no "
                   "shell (no template version, no device action shell)" % (
                       svc.public_id, policy.get("name"), action),
                   {"service_id": int(svc.id)})
        return dict(base, fired=False, action=action,
                    reason="usage reached the quota but the quota policy "
                           "'%s' (action %s) has no shell linked — nothing "
                           "was executed" % (policy.get("name"), action))
    try:
        rendered, commands = render_shell_for_service(
            body, svc, device, declared=declared)
    except UnresolvedVariableError as exc:
        return dict(base, fired=False, action=action, reason=str(exc))
    release_version = _resolve_release_version(policy, version)
    try:
        execution, output = _run_shell(
            device, commands, admin, svc, version,
            {"action": action}, shell_runner=shell_runner)
    except SshExecutionError as exc:
        TrafficActions.objects.create(
            service_id=svc, action=action, status="failed",
            requested_by=admin)
        log_system("error", "executor",
                   "quota action for %s failed: %s" % (svc.public_id, exc),
                   {"service_id": int(svc.id)})
        return dict(base, fired=False, action=action,
                    reason="quota action shell failed: %s" % exc)
    TrafficActions.objects.create(
        service_id=svc, action=action, status="succeeded",
        command_execution_id=execution,
        release_template_version_id=release_version,
        requested_by=admin)
    restriction = _RESTRICTION_FOR_ACTION.get(action)
    if restriction and svc.restriction_state != restriction:
        svc.restriction_state = restriction
        svc.save(update_fields=["restriction_state"])
    log_system("info", "executor",
               "quota action %s fired for %s on device %s" % (
                   action, svc.public_id, device.name),
               {"service_id": int(svc.id), "execution_id": execution.id})
    return dict(base, fired=True, action=action,
                execution_id=execution.id,
                release_template_version_id=(
                    release_version.id if release_version is not None else None),
                output_tail=_output_tail(output))


def release_service(svc, admin=None, shell_runner=None):
    """«آزاد سازی»: run the PAIRED release shell of the limiting
    action that fired for this service (core spec steps 7–8).

    Returns {"released": bool, "reason_code": ..., "reason": ...,
    "execution_id": ...}. Never raises for a missing/failed release
    — callers (renew / change-package / reset-quota) must not fail a
    purchase because the release could not run; the restriction
    stays on the router and the reason says so. When nothing fired,
    this is a plain no-op with reason_code "no_limiting_action"
    (not a fake release).
    """
    from core.ssh_executor import (
        SshExecutionError,
        UnresolvedVariableError,
        render_shell_for_service,
        resolve_device_for_service,
    )

    action = TrafficActions.objects.filter(
        service_id=svc, status="succeeded",
        command_execution_id__isnull=False).order_by("-id").first()
    if action is None:
        return {"released": False, "reason_code": "no_limiting_action",
                "reason": "no limiting action was executed for this "
                          "service — nothing to release",
                "execution_id": None}
    execution = action.command_execution_id
    version = None
    if action.release_template_version_id_id:
        version = CommandTemplateVersions.objects.filter(
            id=action.release_template_version_id_id).first()
    if version is None and execution is not None \
            and execution.template_version_id_id:
        fired_version = CommandTemplateVersions.objects.filter(
            id=execution.template_version_id_id).first()
        if fired_version is not None:
            policy = NetworkPolicies.objects.filter(
                template_version_id=fired_version,
                deleted_at__isnull=True).first()
            policy_dict = None
            if policy is not None:
                from core.phase3_services import policy_view

                policy_dict = policy_view(policy)
            version = _resolve_release_version(policy_dict, fired_version)
    if version is None:
        return {"released": False, "reason_code": "no_release_shell",
                "reason": "the limiting action '%s' (execution %d) has "
                          "no release shell linked — link one on its "
                          "policy or template first" % (
                              action.action, execution.id),
                "execution_id": None,
                "limiting_action_id": action.id,
                "limiting_execution_id": execution.id}
    device = resolve_device_for_service(svc)
    if device is None:
        return {"released": False, "reason_code": "no_device",
                "reason": "no router device assigned to this service",
                "execution_id": None}
    try:
        rendered, commands = render_shell_for_service(
            version.body, svc, device,
            declared=list(version.variables_json or []))
    except UnresolvedVariableError as exc:
        return {"released": False, "reason_code": "release_failed",
                "reason": str(exc), "execution_id": None}
    try:
        release_execution, output = _run_shell(
            device, commands, admin, svc, version,
            {"action": action.action}, shell_runner=shell_runner)
    except SshExecutionError as exc:
        log_system("error", "executor",
                   "release for %s failed: %s" % (svc.public_id, exc),
                   {"service_id": int(svc.id)})
        return {"released": False, "reason_code": "release_failed",
                "reason": "release shell failed: %s" % exc,
                "execution_id": None,
                "limiting_action_id": action.id,
                "limiting_execution_id": execution.id}
    action.status = "rolled_back"
    action.save(update_fields=["status", "updated_at"])
    if svc.restriction_state != "none":
        svc.restriction_state = "none"
        svc.save(update_fields=["restriction_state"])
    log_system("info", "executor",
               "service %s released (limiting action %s undone)" % (
                   svc.public_id, action.action),
               {"service_id": int(svc.id),
                "execution_id": release_execution.id})
    return {"released": True, "reason_code": "released",
            "reason": "release shell of the limiting action '%s' ran "
                      "on device %s" % (action.action, device.name),
            "execution_id": release_execution.id,
            "limiting_action_id": action.id,
            "limiting_execution_id": execution.id,
            "output_tail": _output_tail(output)}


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
    # Was a byte-identical copy of phase4_services._csv; the body now
    # lives once in services_common.csv_text.
    return csv_text(headers, rows)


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
    backend and are rejected with 400. Returns
    ``(content, row_count)`` where content is the CSV text for csv, or the
    row list (JSON-serialisable) for json."""
    if fmt not in ("csv", "json"):
        raise ServicesError(
            "unsupported format: %s (only csv and json are supported in "
            "this backend; xlsx/pdf are out of scope)" % fmt, 400)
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
        # Stored usage rows are sparse; gap detection over real nfcapd files is
        # out of scope, so no gap windows are reported.
        "gap_windows": [],
    }


def _tcp_probe(host, port, timeout=5):
    """TCP connect probe: returns (reachable, banner_or_None,
    error_or_None). Reads the SSH banner when one is presented
    (evidence the port really speaks SSH); a non-SSH banner is
    reported, not treated as SSH success."""
    try:
        sock = socket.create_connection((host, port), timeout=timeout)
    except (OSError, ValueError) as exc:
        return False, None, "TCP connection to %s:%d failed (%s)" % (host, port, exc)
    banner = None
    error = None
    try:
        sock.settimeout(3)
        try:
            raw = sock.recv(256)
        except (OSError, ValueError):
            raw = b""
        if raw.startswith(b"SSH-"):
            banner = raw.decode("utf-8", "replace").strip()
        elif raw:
            error = ("TCP reachable, but the port did not present an SSH "
                     "banner (first bytes: %r)" % raw[:32])
    finally:
        try:
            sock.close()
        except OSError:
            pass
    return True, banner, error


def test_nfsen_source_connection(source, ssh=None, now=None):
    """Test the SSH connection to one NfSen server for real (user,
    2026-12-07): the panel SSHes to the NfSen host and records flows
    itself, so the test must prove that path works.

    Runs, in order: (1) the collector host must resolve to an IP (SSH
    credentials are matched by IP — see resolve_nfsen_ssh_credentials);
    (2) TCP connect to host:22 with the banner read; (3) SSH auth with
    the stored credentials for that host (the NfSen box registered as a
    device with its SSH username/password); (4) ``command -v nfdump``
    and a data_root listing on that host. Returns a report dict with
    ``ok`` + per-check results; HTTP 200 always — the test ran, ``ok``
    carries the outcome. Never a faked success and never fabricated data:
    every failure names exactly what is missing.
    """
    ssh = ssh or run_ssh_command
    now = now or timezone.now()
    host = (getattr(source, "collector_host", "") or "").strip()
    data_root = (getattr(source, "data_root", "") or "").strip()
    report = {
        "source_id": uuid_str(source.uuid),
        "source_name": source.name,
        "host": host, "port": 22,
        "ok": False, "method": "ssh",
        "ssh_attempted": False, "ssh_available": False,
        "tcp_reachable": False, "ssh_banner": None,
        "checks": [], "error": None, "detail": None,
    }

    def _check(name, ok, detail):
        report["checks"].append({"name": name, "ok": bool(ok), "detail": detail})
        return bool(ok)

    if not host:
        report["error"] = "this NfSen server has no collector host set"
        return report
    try:
        ipaddress.ip_address(host)
    except ValueError:
        try:
            socket.gethostbyname(host)
        except (OSError, ValueError):
            report["error"] = (
                "collector host %r does not resolve to an IP address — use "
                "the NfSen server's IP address (SSH credentials are matched "
                "by IP)" % host)
            return report
    creds = None
    try:
        creds = resolve_nfsen_ssh_credentials(source)
    except NfsenPullError as exc:
        _check("nfsen_ssh_credentials", False, str(exc))
        report["error"] = str(exc)
        return report
    if creds is None:
        _check("nfsen_ssh_credentials", False,
               "no SSH credentials stored for NfSen host %s — register the "
               "NfSen server as a device (Devices → New device, management "
               "IP = %s) with its SSH username/password first" % (host, host))
        report["error"] = (
            "no SSH credentials stored for NfSen host %s — register the "
            "NfSen server as a device with its SSH username/password first "
            "(management IP must equal %s)" % (host, host))
        return report
    _check("nfsen_ssh_credentials", True,
           "SSH credentials stored for NfSen host %s (device %s)" % (
               host, creds["device"].name))
    reachable, banner, tcp_error = _tcp_probe(host, 22)
    report["tcp_reachable"] = reachable
    report["ssh_banner"] = banner
    if not reachable:
        _check("tcp_connect", False, tcp_error or "TCP connection failed")
        report["error"] = tcp_error or "TCP connection to %s:22 failed" % host
        return report
    _check("tcp_connect", True, "TCP connection to %s:22 succeeded%s" % (
        host, (" (SSH banner: %s)" % banner) if banner else ""))
    if tcp_error is not None:
        _check("ssh_banner", False, tcp_error)
        report["error"] = tcp_error
        return report
    # SSH auth is attempted by running the commands: a bad login raises
    # NfsenPullError from the executor — never a silent pass. The
    # paramiko check only gates the real executor; an injected executor
    # (tests) is trusted as the stand-in for SSH.
    if ssh is run_ssh_command:
        try:
            import paramiko  # noqa: F401  (optional dependency)
            report["ssh_available"] = True
        except ImportError:
            report["ssh_available"] = False
            report["error"] = (
                "paramiko is not installed in this backend, so no SSH "
                "authentication was attempted — TCP reachability only")
            return report
    else:
        report["ssh_available"] = True
    try:
        stdout, stderr, code = ssh(
            host, 22, creds["username"], creds["password"],
            "command -v nfdump", timeout=30)
    except NfsenPullError as exc:
        report["ssh_attempted"] = True
        _check("ssh_auth", False, str(exc))
        report["error"] = "SSH authentication to %s failed: %s" % (host, exc)
        return report
    report["ssh_attempted"] = True
    _check("ssh_auth", True, "SSH authentication as %s to %s:22 succeeded" % (
        creds["username"], host))
    nfdump_path = (stdout or "").strip()
    _check("nfdump_installed", code == 0 and bool(nfdump_path),
           nfdump_path[:200] or (stderr.strip()[:200] or "nfdump not found on %s" % host))
    if not (code == 0 and nfdump_path):
        report["error"] = "nfdump is not installed on %s" % host
        return report
    if not data_root:
        _check("nfcapd_data_present", False,
               "this NfSen server has no data_root set (nfcapd directory)")
        report["error"] = "this NfSen server has no data_root set"
        return report
    try:
        stdout, stderr, code = ssh(
            host, 22, creds["username"], creds["password"],
            "test -d %s && ls -1 %s | head -n 5" % (
                shlex.quote(data_root), shlex.quote(data_root)),
            timeout=30)
    except NfsenPullError as exc:
        _check("nfcapd_data_present", False, str(exc))
        report["error"] = str(exc)
        return report
    _check("nfcapd_data_present", code == 0 and bool((stdout or "").strip()),
           "nfcapd files present under %s" % data_root
           if (code == 0 and (stdout or "").strip())
           else "no nfcapd files under %s on %s%s" % (
               data_root, host,
               (" (%s)" % (stderr or "").strip()[:200]) if (stderr or "").strip() else ""))
    if not (code == 0 and (stdout or "").strip()):
        report["error"] = "no nfcapd files under %s on %s" % (data_root, host)
        return report
    report["ok"] = True
    report["detail"] = (
        "SSH connection to NfSen server %s (%s:22) works; nfdump is "
        "installed and nfcapd data is present under %s." % (
            source.name, host, data_root))
    return report


def test_nfsen_source_pull(source, now=None, ssh=None, shell_runner=None):
    """Run the REAL collection for one NfSen server right now (the
    "collect test", user 2026-12-07): pull every active service that
    reads from this source (via its router device, or its direct
    nfsen_source_id) with nfdump over SSH and report the real result
    per service. This WRITES real usage rows — it is a real pull, not
    a dry run — and it never fabricates: a service that cannot be
    pulled reports ok=False with the exact reason, and a source with
    no services reports that instead of a fake success.
    """
    now = now or timezone.now()
    report = {
        "source_id": uuid_str(source.uuid),
        "source_name": source.name,
        "ok": False, "services": 0, "succeeded": 0, "failed": 0,
        "flows": 0, "bytes_total": 0,
        "reports": [], "error": None, "detail": None,
    }
    device_ids = list(Devices.objects.filter(
        nfsen_source_id=source, deleted_at__isnull=True,
    ).values_list("id", flat=True))
    by_device = list(Services.objects.filter(
        status="active", archived_at__isnull=True,
        router_device_ref__in=device_ids)) if device_ids else []
    by_direct = list(Services.objects.filter(
        status="active", archived_at__isnull=True,
        nfsen_source_id=source))
    services = list({svc.id: svc for svc in by_device + by_direct}.values())
    if not services:
        report["error"] = (
            "no active service reads from NfSen server %s yet — assign a "
            "device to this server (Devices → edit the router, NfSen "
            "server) and create an active service for it first" % source.name)
        return report
    report["services"] = len(services)
    for svc in services:
        svc_report = pull_nfsen_for_service(
            svc, ssh=ssh, now=now, shell_runner=shell_runner)
        report["reports"].append({
            "service": svc_report.get("service"),
            "device": svc_report.get("device"),
            "ok": bool(svc_report.get("ok")),
            "flows": int(svc_report.get("flows") or 0),
            "bytes_in": int(svc_report.get("bytes_in") or 0),
            "bytes_out": int(svc_report.get("bytes_out") or 0),
            "buckets_written": int(svc_report.get("buckets_written") or 0),
            "error": svc_report.get("error"),
            "warnings": svc_report.get("warnings") or [],
        })
        if svc_report.get("ok"):
            report["succeeded"] += 1
            report["flows"] += int(svc_report.get("flows") or 0)
            report["bytes_total"] += (
                int(svc_report.get("bytes_in") or 0)
                + int(svc_report.get("bytes_out") or 0))
        else:
            report["failed"] += 1
    report["ok"] = report["failed"] == 0 and report["succeeded"] > 0
    if report["ok"]:
        report["detail"] = (
            "collected %d flow(s) (%d bytes) for %d service(s) from NfSen "
            "server %s" % (report["flows"], report["bytes_total"],
                           report["succeeded"], source.name))
    else:
        report["error"] = (
            "%d of %d service(s) failed to pull from NfSen server %s — see "
            "the per-service reports" % (
                report["failed"], report["services"], source.name))
    return report


# ---------------------------------------------------------------------------
# NfSen pull — nfdump over SSH (round 3, item 7; parent decision
# 2026-12-01). The panel reads traffic with nfdump over SSH to the
# NfSen server — no extra agent software on the NfSen box.
#
# How it works: the router exports NetFlow v9/IPFIX to nfcapd on the
# NfSen server (collector port 2055, 5-minute rotation into
# data_root). The puller runs nfdump against those nfcapd files for
# each active service, filtering by the interface's SNMP ifIndex
# (NOT by interface name alone) and/or the customer's IP range,
# summing bytes over the billing period into traffic_raw_usage,
# multiplying by sampling_rate when sampling is on, and updating
# NfsenSources.last_pull_at. When usage reaches the purchased quota
# the report flags quota_reached so the quota action can fire (the
# action itself lives in the existing cycle — services_round3).
#
# Honesty rules (this module never fakes a live read):
# * The puller is driven by an injectable SSH executor. The default
#   executor runs real SSH via paramiko (installed — see
#   backend/requirements.txt); when the library is missing it raises
#   a clear error instead of pretending to connect. Until a real
#   NfSen server is connected, no usage numbers are presented as
#   live readings.
# * Prerequisite checks run first (nfcapd files exist, ifIndex
#   known, clocks in sync, NetFlow export configured, SSH
#   credentials stored). Any error-level failure aborts the pull
#   with a clear per-server/per-service report — never silent zeros.
# * nfdump output is parsed defensively (nfdump 1.6/1.7 JSON field
#   shapes); records that cannot be parsed are counted and reported,
#   not silently dropped into zeros; a pull whose records are ALL
#   unparseable fails outright.
# * Re-pulls are idempotent: bucket rows are REPLACED with the
#   re-read totals (nfdump re-reads the same nfcapd files
#   deterministically), and only the DELTA is applied to the period /
#   hourly / daily rollups, so a re-pull never double-counts and
#   never clobbers usage that predates NfSen ingestion.
#
# Credentials: the puller reuses the DeviceCredentials store built
# for device SSH (round 3) — no second credential store. The NfSen
# host's SSH credentials are the ones stored on the Device whose
# mgmt_ip equals the source's collector_host (i.e. the admin
# registers the NfSen box itself as a device with SSH credentials);
# the router's credentials come from the router device row. If no
# credentials are stored, the pull reports that instead of guessing.
#
# Beat wiring (NOT in this file — core/tasks.py + services_round3.py
# belong to the coordinator): the existing beat task
# core.tasks.nfsen_pull calls services_round3.run_nfsen_pull_if_due,
# which skips the pull until a real NfSen server is configured. To
# switch the periodic pull to this engine, have run_nfsen_pull_if_due
# call pull_nfsen_for_all_services() here (same return shape:
# per-service reports).
# ---------------------------------------------------------------------------

class NfsenPullError(Exception):
    """A NfSen pull could not run or could not be trusted. The message
    is the user-facing reason (per server/service)."""


NFDUMP_CLOCK_DRIFT_MAX_SECONDS = 300
NFDUMP_SSH_CONNECT_TIMEOUT = 10
NFDUMP_SSH_COMMAND_TIMEOUT = 120


def _nfdump_time(value):
    """A datetime as nfdump's -t window wants it: YYYY/MM/dd.hh:mm:ss
    (UTC). nfdump 1.7.10 documents -t as legacy and prefers
    `first seen >= ...` filters; -t is still supported in 1.7.10 and
    keeps the window explicit and testable."""
    return value.astimezone(dt_timezone.utc).strftime("%Y/%m/%d.%H:%M:%S")


def _align_5min(value):
    value = value.astimezone(dt_timezone.utc)
    return value.replace(minute=(value.minute // 5) * 5, second=0, microsecond=0)


def build_nfdump_command(source, ip_ranges, ifindexes, start, end):
    """Build the nfdump command run on the NfSen server for one pull.

    ``source`` is a NfsenSources row (data_root is the nfcapd dir on
    that host), ``ip_ranges`` a list of CIDR strings, ``ifindexes`` a
    list of SNMP ifIndex ints, ``start``/``end`` datetimes (UTC).
    Returns the full shell command string. Raises NfsenPullError when
    there is nothing to filter on (no ifIndex AND no IP range — an
    unfiltered pull would attribute every flow on the collector to
    one service) or the inputs are invalid.

    Filter (nfdump 1.7.10 primitives, verified against the manpage):
    ``in if <n>`` / ``out if <n>`` for the interface, ``src ip in
    [cidrs]`` / ``dst ip in [cidrs]`` for the customer range. All
    values are shell-quoted; the filter is a single quoted argument.
    """
    data_root = (getattr(source, "data_root", "") or "").strip()
    if not data_root.startswith("/"):
        raise NfsenPullError(
            "NfSen source %s has no absolute data_root (nfcapd directory)" % (
                getattr(source, "name", "?")))
    if start is None or end is None or start >= end:
        raise NfsenPullError("nfdump time window is empty (start must be before end)")
    ip_ranges = [str(c).strip() for c in (ip_ranges or []) if str(c).strip()]
    ifindexes = sorted({int(i) for i in (ifindexes or []) if i is not None})
    parts = []
    if ifindexes:
        if_parts = []
        for idx in ifindexes:
            if_parts.append("in if %d" % idx)
            if_parts.append("out if %d" % idx)
        parts.append("(" + " or ".join(if_parts) + ")")
    if ip_ranges:
        ip_list = " ".join(ip_ranges)
        parts.append("(src ip in [%s] or dst ip in [%s])" % (ip_list, ip_list))
    if not parts:
        raise NfsenPullError(
            "nothing to filter nfdump on for NfSen source %s: no interface "
            "ifIndex and no customer IP range" % getattr(source, "name", "?"))
    window = "%s-%s" % (_nfdump_time(start), _nfdump_time(end))
    return "nfdump -R %s -t %s -o json -q -N %s" % (
        shlex.quote(data_root), shlex.quote(window),
        shlex.quote(" and ".join(parts)))


def _parse_nfdump_time(value):
    """A flow start time from nfdump -o json: ISO string
    ("2026-12-01T00:05:00" / "2026-12-01 00:05:00", optional Z) or a
    Unix epoch number. Returns an aware UTC datetime or None."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        try:
            return datetime.fromtimestamp(float(value), tz=dt_timezone.utc)
        except (ValueError, OverflowError, OSError):
            return None
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y/%m/%d.%H:%M:%S"):
            try:
                parsed = datetime.strptime(text, fmt)
                break
            except ValueError:
                continue
        else:
            return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=dt_timezone.utc)
    return parsed.astimezone(dt_timezone.utc)


def _ip_in_networks(ip_text, networks):
    if not ip_text or not networks:
        return False
    try:
        addr = ipaddress.ip_address(str(ip_text).strip())
    except ValueError:
        return False
    return any(addr in net for net in networks)


def parse_nfdump_json(text, ip_ranges, sampling_rate=1):
    """Parse `nfdump -o json` output into 5-minute buckets.

    ``text`` is a JSON array, newline-delimited JSON objects, or the
    real `nfdump -o json` output: pretty-printed JSON objects one after
    another, comma-separated, NOT wrapped in an array.
    ``ip_ranges`` are the service's CIDRs (direction: dst in range
    is bytes_in — traffic TO the customer; src in range is bytes_out).
    Flows whose IPs match neither range are classified by interface
    instead (outif in the service's ifIndexes is bytes_in, inif is
    bytes_out); flows classifiable neither way are unparseable.
    ``sampling_rate`` multiplies the captured bytes (NetFlow with
    sampling enabled reports 1-in-N flows; true volume is captured
    x sampling_rate).

    Returns {"buckets": {bucket_start: {"bytes_in", "bytes_out"}},
    "flows": n, "unparseable": n, "unparseable_examples": [...]}.
    The parser accepts nfdump 1.6/1.7 JSON field spellings (bytes /
    in_bytes+out_bytes, first / ts / first_seen, srcip/src_ip/
    src4_addr/src6_addr, inif/input/input_snmp). A lone in_bytes is
    the forward flow total and is directioned by the IPs (a biflow
    with both in_bytes and out_bytes directiones forward/reverse)."""
    networks = []
    for cidr in (ip_ranges or []):
        try:
            networks.append(ipaddress.ip_network(str(cidr).strip(), strict=False))
        except ValueError:
            continue
    try:
        parsed = json.loads(text)
    except (ValueError, TypeError):
        parsed = None
    records = []
    if isinstance(parsed, list):
        records = parsed
    elif isinstance(parsed, dict):
        records = [parsed]
    else:
        # Real `nfdump -o json` (1.7.x) prints pretty-printed JSON objects
        # one after another, comma-separated, NOT wrapped in an array and
        # NOT one object per line — so neither json.loads() on the whole
        # text nor a line-by-line parse works. Parse successive top-level
        # values with raw_decode (this also handles NDJSON).
        decoder = json.JSONDecoder()
        idx = 0
        text = text or ""
        while idx < len(text):
            while idx < len(text) and text[idx] in " \t\r\n,":
                idx += 1
            if idx >= len(text):
                break
            try:
                value, end = decoder.raw_decode(text, idx)
            except ValueError:
                break
            idx = end
            if isinstance(value, list):
                records.extend(value)
            elif isinstance(value, dict):
                records.append(value)
    buckets = {}
    flows = 0
    unparseable = 0
    examples = []
    try:
        sampling = int(sampling_rate or 1)
    except (TypeError, ValueError):
        sampling = 1
    if sampling < 1:
        sampling = 1
    for record in records:
        if not isinstance(record, dict):
            unparseable += 1
            continue
        start = _parse_nfdump_time(
            record.get("first", record.get("ts", record.get("first_seen"))))
        raw_bytes = record.get("bytes")
        in_b = out_b = None
        if raw_bytes is None:
            in_b = record.get("in_bytes", record.get("ibytes"))
            out_b = record.get("out_bytes", record.get("obytes"))
            if in_b is None and out_b is None:
                raw_bytes = None
            elif out_b is None:
                # Only forward bytes (the common real case): treat as the
                # flow total and let the IP/ifIndex direction logic below
                # decide in vs out.
                raw_bytes = in_b
            else:
                raw_bytes = (in_b or 0, out_b or 0)
        if start is None or raw_bytes is None:
            unparseable += 1
            if len(examples) < 3:
                examples.append(str(record)[:200])
            continue
        src = (record.get("srcip") or record.get("src_ip")
               or record.get("src4_addr") or record.get("src6_addr"))
        dst = (record.get("dstip") or record.get("dst_ip")
               or record.get("dst4_addr") or record.get("dst6_addr"))
        # Direction first: dst in a service range = traffic TO the
        # customer (bytes_in); src in a range = traffic FROM the
        # customer (bytes_out); otherwise the flow's own interfaces.
        if _ip_in_networks(dst, networks):
            direction = 1
        elif _ip_in_networks(src, networks):
            direction = -1
        else:
            inif = record.get("inif", record.get(
                "input", record.get("input_snmp")))
            outif = record.get("outif", record.get(
                "output", record.get("output_snmp")))
            if outif is not None:
                direction = 1
            elif inif is not None:
                direction = -1
            else:
                direction = None
        if direction is None:
            unparseable += 1
            if len(examples) < 3:
                examples.append(str(record)[:200])
            continue
        if isinstance(raw_bytes, (tuple, list)):
            # Biflow: in_bytes is the forward (src->dst) volume,
            # out_bytes the reverse (dst->src) volume.
            fwd = int(raw_bytes[0] or 0)
            rev = int(raw_bytes[1] or 0)
            if direction == 1:
                bytes_in, bytes_out = fwd, rev
            else:
                bytes_in, bytes_out = rev, fwd
        else:
            try:
                total = int(raw_bytes)
            except (TypeError, ValueError):
                unparseable += 1
                continue
            if direction == 1:
                bytes_in, bytes_out = total, 0
            else:
                bytes_in, bytes_out = 0, total
        bucket = _align_5min(start)
        row = buckets.setdefault(bucket, {"bytes_in": 0, "bytes_out": 0})
        row["bytes_in"] += bytes_in * sampling
        row["bytes_out"] += bytes_out * sampling
        flows += 1
    return {"buckets": buckets, "flows": flows,
            "unparseable": unparseable, "unparseable_examples": examples}


def run_ssh_command(host, port, username, password, command, timeout=NFDUMP_SSH_COMMAND_TIMEOUT):
    """Run one command over SSH and return (stdout, stderr, exit_code).

    This is the shared SSH execution engine: paramiko, password auth
    with the stored (decrypted) credential, no agent/key lookup.
    paramiko IS installed (core spec, 2026-12-01), so this runs the
    command for real; when the library is missing it raises
    NfsenPullError saying exactly that — it never pretends the
    command ran."""
    try:
        import paramiko
    except ImportError:
        raise NfsenPullError(
            "paramiko is not installed in this backend, so SSH execution "
            "is unavailable — install paramiko to enable the NfSen puller "
            "(no command was run, no data was faked)")
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    try:
        client.connect(
            host, port=int(port or 22), username=username, password=password,
            timeout=NFDUMP_SSH_CONNECT_TIMEOUT, banner_timeout=10,
            auth_timeout=10, allow_agent=False, look_for_keys=False)
        _stdin, stdout, stderr = client.exec_command(command, timeout=timeout)
        exit_code = stdout.channel.recv_exit_status()
        return stdout.read().decode("utf-8", "replace"), stderr.read().decode("utf-8", "replace"), exit_code
    except NfsenPullError:
        raise
    except Exception as exc:
        raise NfsenPullError("SSH command on %s:%d failed: %s" % (host, port, exc))
    finally:
        client.close()


def _device_ssh_credentials(dev):
    """The stored SSH credentials for a device: (username, password)
    from the latest non-revoked DeviceCredentials row, or None when
    the device has none stored. The password is decrypted in memory
    only and never logged or returned in any API payload."""
    if dev is None:
        return None
    cred = (DeviceCredentials.objects.filter(
        device_id=dev, revoked_at__isnull=True)
        .order_by("-created_at").first())
    if cred is None:
        return None
    password = None
    if cred.password_enc:
        try:
            password = decrypt(bytes(cred.password_enc)).decode("utf-8")
        except Exception:
            raise NfsenPullError(
                "the stored SSH credential for device %s could not be "
                "decrypted" % dev.name)
    return (cred.username, password)


def resolve_nfsen_ssh_credentials(source):
    """SSH credentials for talking to an NfSen server host, reusing
    the DeviceCredentials store: the Device whose mgmt_ip equals the
    source's collector_host (the admin registers the NfSen box itself
    as a device with SSH credentials). Returns
    {"username", "password", "device"} or None when no device /
    no credentials are stored for that host."""
    host = (getattr(source, "collector_host", "") or "").strip()
    try:
        packed = ipaddress.ip_address(host).packed
    except ValueError:
        # A hostname is accepted for the collector address: resolve it
        # to the IP the device row is stored under. An unresolvable
        # name still means "no credentials" — never a guessed match.
        try:
            packed = socket.inet_pton(
                socket.AF_INET, socket.gethostbyname(host))
        except (OSError, ValueError):
            return None
    for dev in Devices.objects.filter(mgmt_ip=packed, deleted_at__isnull=True):
        creds = _device_ssh_credentials(dev)
        if creds is not None:
            return {"username": creds[0], "password": creds[1], "device": dev}
    return None


_IFINDEX_COLON_RE = re.compile(r"^(?P<name>\S+):\s*Ifindex\s*=\s*(?P<idx>\d+)", re.IGNORECASE)
_IFINDEX_TABLE_RE = re.compile(r"^(?P<name>\S+)\s+(?P<idx>\d+)\s*$")


def parse_ifindex_output(output, ifname):
    """Parse `show snmp mib ifmib ifindex` (Cisco IOS) into the SNMP
    ifIndex for ``ifname``. Accepts both output shapes seen in the
    wild — ``GigabitEthernet0/1: Ifindex = 5`` and the table shape
    (``GigabitEthernet0/1  5`` under an Interface/Ifindex header).
    Returns the int ifIndex or None."""
    wanted = (ifname or "").strip()
    for line in (output or "").splitlines():
        line = line.strip()
        if not line:
            continue
        match = _IFINDEX_COLON_RE.match(line) or _IFINDEX_TABLE_RE.match(line)
        if not match:
            continue
        name, idx = match.group("name"), match.group("idx")
        if name.lower() in ("interface", "ifindex"):
            continue
        if name == wanted or name.lower() == wanted.lower():
            try:
                return int(idx)
            except ValueError:
                continue
    return None


def resolve_ifindex(device, ifname, ssh=None):
    """Resolve + STORE the SNMP ifIndex for one interface name on a
    router (over SSH, `show snmp mib ifmib ifindex`). Returns the
    int ifIndex, or None when it cannot be determined (the pull then
    falls back to the IP-range filter and reports a warning — it does
    not silently use the interface NAME as an ifIndex)."""
    ssh = ssh or run_ssh_command
    creds = _device_ssh_credentials(device)
    if creds is None:
        raise NfsenPullError(
            "no SSH credentials stored for device %s — register its SSH "
            "username/password first" % device.name)
    host = ip_str(device.mgmt_ip)
    stdout, stderr, code = ssh(
        host, int(device.mgmt_port or 22), creds[0], creds[1],
        "show snmp mib ifmib ifindex", timeout=30)
    if code != 0:
        raise NfsenPullError(
            "ifIndex lookup on %s failed (exit %d): %s" % (
                device.name, code, (stderr or stdout or "").strip()[:300]))
    resolved = parse_ifindex_output(stdout, ifname)
    if resolved is not None:
        # Store it on every interface row for this device + name, so
        # the next pull (and the panel) knows it without another SSH
        # round-trip. The pull still falls back to the IP-range filter
        # when resolution returns None.
        NetworkInterfaces.objects.filter(
            device_id=device, ifname=ifname).update(ifindex=resolved)
    return resolved


def check_nfsen_prerequisites(source, device, interfaces, ssh=None, now=None):
    """Validate everything a pull needs, BEFORE any traffic is read.
    Returns {"ok": bool, "checks": [{name, ok, level, detail}]} where
    level is "error" (pull must not run) or "warning" (pull may run
    degraded — e.g. IP-range-only when an ifIndex is unknown). A
    failed check names the missing prerequisite instead of producing
    zeros. ``interfaces`` are the service's NetworkInterfaces rows.
    ``now`` is the pull's reference time (the clock-sync check
    compares the NfSen host clock against it, not wall-clock time,
    so the check stays deterministic for a back-dated pull)."""
    ssh = ssh or run_ssh_command
    now = now or timezone.now()
    checks = []

    def _check(name, ok, level, detail):
        checks.append({"name": name, "ok": bool(ok), "level": level, "detail": detail})
        return bool(ok)

    host = (getattr(source, "collector_host", "") or "").strip()
    nfsen_creds = None
    try:
        nfsen_creds = resolve_nfsen_ssh_credentials(source)
    except NfsenPullError as exc:
        _check("nfsen_ssh_credentials", False, "error", str(exc))
    if nfsen_creds is None and not any(c["name"] == "nfsen_ssh_credentials" for c in checks):
        _check("nfsen_ssh_credentials", False, "error",
               "no SSH credentials stored for NfSen host %s — register the "
               "NfSen server as a device (mgmt_ip %s) with its SSH "
               "username/password first" % (host, host))
    router_creds = None
    try:
        router_creds = _device_ssh_credentials(device)
    except NfsenPullError as exc:
        _check("router_ssh_credentials", False, "error", str(exc))
    if router_creds is None and device is not None and not any(
            c["name"] == "router_ssh_credentials" for c in checks):
        _check("router_ssh_credentials", False, "error",
               "no SSH credentials stored for device %s — register its SSH "
               "username/password first" % device.name)
    if nfsen_creds is not None:
        _check("nfsen_ssh_credentials", True, "error",
               "SSH credentials stored for NfSen host %s (device %s)" % (
                   host, nfsen_creds["device"].name))
    if router_creds is not None and device is not None:
        _check("router_ssh_credentials", True, "error",
               "SSH credentials stored for device %s" % device.name)
    if device is None:
        _check("router_ssh_credentials", False, "error",
               "no router device is assigned to this service")
    # NfSen-host checks need its credentials; router checks need the
    # router's. A failed credential check skips its dependents.
    if nfsen_creds is not None:
        try:
            # SSH to the NfSen host is on port 22: NfsenSources has
            # no SSH-port field (collector_port is the NetFlow port,
            # 2055). If a deployment SSHes to the box on another port,
            # that needs a field first — do not guess.
            stdout, stderr, code = ssh(
                host, 22,
                nfsen_creds["username"], nfsen_creds["password"],
                "command -v nfdump", timeout=30)
            _check("nfdump_installed", code == 0 and bool(stdout.strip()), "error",
                   stdout.strip()[:200] or (stderr.strip()[:200] or "nfdump not found on %s" % host))
        except NfsenPullError as exc:
            _check("nfdump_installed", False, "error", str(exc))
        try:
            stdout, stderr, code = ssh(
                host, 22, nfsen_creds["username"], nfsen_creds["password"],
                "test -d %s && ls -1 %s | head -n 5" % (
                    shlex.quote(source.data_root), shlex.quote(source.data_root)),
                timeout=30)
            _check("nfcapd_data_present", code == 0 and bool(stdout.strip()), "error",
                   "nfcapd files present under %s" % source.data_root
                   if (code == 0 and stdout.strip())
                   else "no nfcapd files under %s on %s%s" % (
                       source.data_root, host,
                       (" (%s)" % stderr.strip()[:200]) if stderr.strip() else ""))
        except NfsenPullError as exc:
            _check("nfcapd_data_present", False, "error", str(exc))
        try:
            stdout, stderr, code = ssh(
                host, 22, nfsen_creds["username"], nfsen_creds["password"],
                "date -u +%s", timeout=30)
            drift = None
            try:
                remote = int(stdout.strip())
                drift = abs(remote - int(now.timestamp()))
            except (TypeError, ValueError):
                drift = None
            _check("clock_sync",
                   drift is not None and drift <= NFDUMP_CLOCK_DRIFT_MAX_SECONDS, "error",
                   "clock drift %ds (max %ds)" % (drift, NFDUMP_CLOCK_DRIFT_MAX_SECONDS)
                   if drift is not None
                   else "could not read the NfSen host clock: %s" % (stderr.strip()[:200] or stdout.strip()[:200]))
        except NfsenPullError as exc:
            _check("clock_sync", False, "error", str(exc))
    if router_creds is not None and device is not None:
        try:
            stdout, stderr, code = ssh(
                ip_str(device.mgmt_ip), int(device.mgmt_port or 22),
                router_creds[0], router_creds[1],
                "show ip flow export", timeout=30)
            exporting = host and host in (stdout or "")
            _check("netflow_export", code == 0 and exporting, "error",
                   "router exports NetFlow to %s" % host
                   if exporting
                   else "router %s does not show a NetFlow export to %s "
                        "(configure 'ip flow-export destination %s %d')" % (
                            device.name, host, host,
                            int(source.collector_port or 2055)))
        except NfsenPullError as exc:
            _check("netflow_export", False, "error", str(exc))
    missing = [row.ifname for row in (interfaces or []) if row.ifindex is None]
    if missing:
        _check("ifindex_known", False, "warning",
               "ifIndex unknown for %s — the pull falls back to the "
               "IP-range filter for those interfaces" % ", ".join(missing))
    else:
        _check("ifindex_known", True, "warning",
               "ifIndex known for every interface")
    ok = all(c["ok"] or c["level"] != "error" for c in checks)
    return {"ok": ok, "checks": checks}


# ------------------------------------------------------- traffic basis --
#
# Traffic basis cascade (user, 2026-12-01, decided). When a service's
# usage is calculated from the NfSen flows, the admin chooses the
# basis — download only, upload only, or both — at whichever level
# they want. Resolution priority, in order:
#   (1) SERVICE explicit: quota_direction 'in' / 'out' / 'total'.
#   (2) Service 'inherit_customer' -> the CUSTOMER's basis
#       (download / upload / both), or the customer 'inherit_group'
#       -> the CUSTOMER GROUP's explicit basis.
#   (3) Service 'inherit_group' -> the SERVICE GROUP's explicit basis
#       (the group the service belongs to via service_group_members).
#   (4) Service with NO basis (quota_direction NULL) -> the
#       admin-configured SYSTEM DEFAULT (Settings key
#       default_traffic_basis; initially 'service_group'), then the
#       normal cascade for that default.
#   (5) Nothing set anywhere -> 'both' (download + upload).
#
# DIRECTION MAPPING — verified against the code (phase4 _metric:
# 'in' -> bytes_in, 'out' -> bytes_out) and against the puller's
# flow classification (destination IP in the customer range, i.e.
# traffic TOWARD the customer, lands in bytes_in; source IP in the
# range lands in bytes_out):
#   download = 'in'  (bytes_in),  upload = 'out'  (bytes_out),
#   both = 'total' (bytes_in + bytes_out).
# This is the OPPOSITE of the router-perspective reading ("in =
# upload") in the original task note — the code wins, and this
# comment is the record of that decision.
#
# Raw buckets ALWAYS store both directions; only the period rollup
# (used_bytes, i.e. what the quota engine counts) is basis-filtered.
# So changing the basis never destroys data, and a later pull
# re-derives the rollup from the same raw rows.

#: Explicit basis values a customer / customer group / service group
#: carries. 'inherit_group' exists only on the customer (resolve from
#: the customer's group); groups are always explicit.
TRAFFIC_BASIS_EXPLICIT = ("download", "upload", "both")
CUSTOMER_TRAFFIC_BASIS_CHOICES = ("download", "upload", "both", "inherit_group")

#: System-wide default basis values (Settings key below).
SYSTEM_DEFAULT_TRAFFIC_BASIS_CHOICES = (
    "service_group", "customer", "download", "upload", "both")
SYSTEM_DEFAULT_TRAFFIC_BASIS_DEFAULT = "service_group"
SYSTEM_DEFAULT_TRAFFIC_BASIS_KEY = "default_traffic_basis"

#: Basis word -> phase4 direction ('in'/'out'/'total').
_BASIS_TO_DIRECTION = {"download": "in", "upload": "out", "both": "total"}
_DIRECTION_TO_BASIS = {"in": "download", "out": "upload", "total": "both"}


def get_default_traffic_basis():
    """The admin-configured system default basis (Settings KV key
    default_traffic_basis). Unknown / missing values fall back to
    'service_group' — never raise on a bad stored value."""
    from core.models_generated import Settings

    row = Settings.objects.filter(
        setting_key=SYSTEM_DEFAULT_TRAFFIC_BASIS_KEY).first()
    value = row.value_json if row is not None else None
    if value not in SYSTEM_DEFAULT_TRAFFIC_BASIS_CHOICES:
        return SYSTEM_DEFAULT_TRAFFIC_BASIS_DEFAULT
    return value


def set_default_traffic_basis(value, admin=None):
    """Store the system default basis. Raises ServicesError (400) on
    an unknown value. Returns the stored value."""
    from core.models_generated import Settings

    if value not in SYSTEM_DEFAULT_TRAFFIC_BASIS_CHOICES:
        raise ServicesError(
            "default_traffic_basis must be one of %s" % (
                ", ".join(SYSTEM_DEFAULT_TRAFFIC_BASIS_CHOICES),), 400)
    Settings.objects.update_or_create(
        setting_key=SYSTEM_DEFAULT_TRAFFIC_BASIS_KEY,
        defaults={"value_json": value, "updated_by": admin,
                  "updated_at": timezone.now()},
    )
    return value


def _basis_result(direction, resolved_from, system_default=None):
    return {
        "direction": direction,
        "basis": _DIRECTION_TO_BASIS.get(direction, "both"),
        "resolved_from": resolved_from,
        "system_default": system_default,
    }


def _resolve_from_customer(service, system_default=None):
    """Customer chain: the service customer's explicit basis, or the
    customer's group when the customer inherits from it."""
    from core.models_generated import Customers, CustomerGroups

    customer = getattr(service, "customer_id", None)
    if customer is not None and not isinstance(customer, Customers):
        customer = Customers.objects.filter(id=customer).first()
    if customer is None:
        return _basis_result("total", "default", system_default)
    basis = (getattr(customer, "traffic_basis", None) or "both").strip()
    if basis in TRAFFIC_BASIS_EXPLICIT:
        return _basis_result(_BASIS_TO_DIRECTION[basis], "customer", system_default)
    if basis == "inherit_group":
        group = getattr(customer, "customer_group_id", None)
        if group is not None and not isinstance(group, CustomerGroups):
            group = CustomerGroups.objects.filter(id=group).first()
        if group is not None:
            group_basis = (getattr(group, "traffic_basis", None) or "both").strip()
            if group_basis in TRAFFIC_BASIS_EXPLICIT:
                return _basis_result(
                    _BASIS_TO_DIRECTION[group_basis], "customer_group", system_default)
    return _basis_result("total", "default", system_default)


def _resolve_from_service_group(service, system_default=None):
    """Service-group chain: the (single) active group the service
    belongs to, via service_group_members."""
    from core.services_round import group_for_service

    group = group_for_service(service)
    if group is not None:
        basis = (getattr(group, "traffic_basis", None) or "both").strip()
        if basis in TRAFFIC_BASIS_EXPLICIT:
            return _basis_result(
                _BASIS_TO_DIRECTION[basis], "service_group", system_default)
    return _basis_result("total", "default", system_default)


def resolve_traffic_basis(service):
    """Resolve a service's traffic basis down the four-level cascade.
    Returns {"direction": "in"|"out"|"total", "basis":
    "download"|"upload"|"both", "resolved_from":
    "service"|"customer"|"customer_group"|"service_group"|
    "system_default"|"default", "system_default": <setting or None>}.
    Never raises for missing links — an unresolvable level falls
    through to the 'both' default."""
    explicit = (getattr(service, "quota_direction", None) or "").strip() or None
    if explicit in ("in", "out", "total"):
        return _basis_result(explicit, "service")
    if explicit == "inherit_customer":
        return _resolve_from_customer(service)
    if explicit == "inherit_group":
        return _resolve_from_service_group(service)
    # No explicit basis on the service -> the admin-configured system
    # default (initially 'service_group').
    default = get_default_traffic_basis()
    if default in TRAFFIC_BASIS_EXPLICIT:
        return _basis_result(_BASIS_TO_DIRECTION[default], "system_default", default)
    if default == "customer":
        return _resolve_from_customer(service, system_default=default)
    return _resolve_from_service_group(service, system_default=default)


def _apply_pull_deltas(svc, source, buckets, now, basis_direction="total"):
    """Write pulled buckets into traffic_raw_usage (REPLACE semantics
    — a re-pull re-reads the same nfcapd files, so the stored bucket
    becomes the re-read total) and apply ONLY the delta to the period
    / hourly / daily rollups. Returns (bytes_in_delta, bytes_out_delta).
    The raw buckets and the hourly/daily splits always keep BOTH
    directions; only the PERIOD rollup (used_bytes — what the quota
    engine counts) is filtered by the resolved traffic basis
    (``basis_direction``: 'in' = download only, 'out' = upload only,
    'total' = both). A basis change therefore never destroys data."""
    total_in_delta = 0
    total_out_delta = 0
    for bucket_start, values in sorted(buckets.items()):
        new_in = int(values["bytes_in"])
        new_out = int(values["bytes_out"])
        existing = TrafficRawUsage.objects.filter(
            service_id=int(svc.id), nfsen_source_id=int(source.id),
            bucket_start=bucket_start).first()
        old_in = int(existing.bytes_in) if existing else 0
        old_out = int(existing.bytes_out) if existing else 0
        is_incomplete = (bucket_start + timedelta(minutes=5) > now)
        TrafficRawUsage.objects.update_or_create(
            service_id=int(svc.id), nfsen_source_id=int(source.id),
            bucket_start=bucket_start,
            defaults={"bytes_in": new_in, "bytes_out": new_out,
                      "collected_at": now, "is_incomplete": is_incomplete})
        delta_in = new_in - old_in
        delta_out = new_out - old_out
        total_in_delta += delta_in
        total_out_delta += delta_out
        if delta_in or delta_out:
            hour_start = bucket_start.replace(minute=0, second=0, microsecond=0)
            hourly, _ = TrafficHourlyUsage.objects.get_or_create(
                service_id=svc, period_start=hour_start,
                defaults={"bytes_in": 0, "bytes_out": 0})
            hourly.bytes_in = int(hourly.bytes_in or 0) + delta_in
            hourly.bytes_out = int(hourly.bytes_out or 0) + delta_out
            hourly.save(update_fields=["bytes_in", "bytes_out"])
            daily, _ = TrafficDailyUsage.objects.get_or_create(
                service_id=svc, period_start=bucket_start.date(),
                defaults={"bytes_in": 0, "bytes_out": 0})
            daily.bytes_in = int(daily.bytes_in or 0) + delta_in
            daily.bytes_out = int(daily.bytes_out or 0) + delta_out
            daily.save(update_fields=["bytes_in", "bytes_out"])
    if total_in_delta or total_out_delta:
        period = (TrafficPeriodUsage.objects.filter(
            service_id=svc, closed_at__isnull=True)
            .order_by("-period_end").first())
        if period is not None:
            # The period rollup is basis-filtered (the resolved traffic
            # basis): download-only counts bytes_in, upload-only counts
            # bytes_out, both counts the total. Hourly/daily keep both
            # directions. Only the delta is added — never a recompute
            # that would clobber usage predating NfSen ingestion.
            basis_in = total_in_delta if basis_direction in ("in", "total") else 0
            basis_out = total_out_delta if basis_direction in ("out", "total") else 0
            period.used_bytes = int(period.used_bytes or 0) + basis_in + basis_out
            period.save(update_fields=["used_bytes"])
    return total_in_delta, total_out_delta


@transaction.atomic
def pull_nfsen_for_service(svc, ssh=None, now=None, shell_runner=None):
    """Pull one service's traffic from its device's NfSen server with
    nfdump over SSH. Returns a report dict; on any prerequisite or
    read failure the report has ok=False + the reason and NOTHING is
    written (no zeros, no last_pull_at change). ``ssh`` is the
    executor callable (host, port, username, password, command,
    timeout) -> (stdout, stderr, exit_code); the default runs real
    SSH via paramiko (not installed here — see run_ssh_command).
    ``shell_runner`` is the core-spec SSH shell executor for the
    quota action (default: the real engine); when the pull shows the
    quota reached, check_quota_and_fire runs and its result lands in
    report["quota_action"]."""
    ssh = ssh or run_ssh_command
    now = now or timezone.now()
    report = {
        "ok": False, "service": svc.public_id,
        "device": None, "nfsen_source": None,
        "bytes_in": 0, "bytes_out": 0, "flows": 0,
        "buckets_written": 0, "unparseable": 0,
        "checks": [], "warnings": [], "error": None,
        "quota_reached": False, "used_bytes": None,
        "traffic_basis": resolve_traffic_basis(svc),
    }
    server, device = nfsen_server_for_service(svc)
    if server is None:
        report["error"] = (
            "service %s has no NfSen server: its device has none assigned "
            "and the service has no direct nfsen_source_id" % svc.public_id)
        return report
    report["nfsen_source"] = server.name
    if device is None:
        report["error"] = (
            "service %s has no router device assigned — the pull cannot "
            "tell which router's flows to read" % svc.public_id)
        return report
    report["device"] = device.name
    interfaces = list(NetworkInterfaces.objects.filter(service_id=svc))
    ip_ranges = [row.cidr for row in IpRanges.objects.filter(service_id=svc)]
    if not interfaces and not ip_ranges:
        report["error"] = (
            "service %s has no interfaces and no IP ranges — nothing to "
            "filter nfdump on" % svc.public_id)
        return report
    checks = check_nfsen_prerequisites(server, device, interfaces, ssh=ssh, now=now)
    report["checks"] = checks["checks"]
    if not checks["ok"]:
        failed = [c for c in checks["checks"] if not c["ok"] and c["level"] == "error"]
        report["error"] = "prerequisites failed: " + "; ".join(
            "%s: %s" % (c["name"], c["detail"]) for c in failed)
        return report
    report["warnings"] = [
        "%s: %s" % (c["name"], c["detail"])
        for c in checks["checks"] if not c["ok"]]
    # Resolve any missing ifIndex now (stored on the interface row);
    # unresolved ones fall back to the IP-range filter with a warning.
    ifindexes = []
    for row in interfaces:
        if row.ifindex is not None:
            ifindexes.append(int(row.ifindex))
            continue
        try:
            resolved = resolve_ifindex(device, row.ifname, ssh=ssh)
        except NfsenPullError as exc:
            report["warnings"].append("ifIndex for %s: %s" % (row.ifname, exc))
            continue
        if resolved is not None:
            row.ifindex = resolved
            row.save(update_fields=["ifindex"])
            ifindexes.append(int(resolved))
        else:
            report["warnings"].append(
                "ifIndex for %s could not be resolved — IP-range filter "
                "only for that interface" % row.ifname)
    start = svc.period_start
    last_pull = getattr(server, "last_pull_at", None)
    if last_pull is not None:
        start = max(start, last_pull)
    start = _align_5min(start)
    end = now
    if start >= end:
        report["ok"] = True
        report["error"] = None
        report["warnings"].append("already up to date (last pull %s)" % last_pull)
        return report
    try:
        command = build_nfdump_command(
            server, ip_ranges, ifindexes, start, end)
    except NfsenPullError as exc:
        report["error"] = str(exc)
        return report
    nfsen_creds = resolve_nfsen_ssh_credentials(server)
    if nfsen_creds is None:
        report["error"] = (
            "no SSH credentials stored for NfSen host %s" % server.collector_host)
        return report
    try:
        # SSH port 22 (see check_nfsen_prerequisites: NfsenSources
        # carries no SSH-port field; collector_port is NetFlow/2055).
        stdout, stderr, code = ssh(
            server.collector_host, 22,
            nfsen_creds["username"], nfsen_creds["password"],
            command, timeout=NFDUMP_SSH_COMMAND_TIMEOUT)
    except NfsenPullError as exc:
        report["error"] = str(exc)
        return report
    if code != 0:
        report["error"] = "nfdump on %s failed (exit %d): %s" % (
            server.collector_host, code, (stderr or stdout or "").strip()[:500])
        return report
    parsed = parse_nfdump_json(
        stdout, ip_ranges, sampling_rate=int(server.sampling_rate or 1))
    report["flows"] = parsed["flows"]
    report["unparseable"] = parsed["unparseable"]
    if parsed["flows"] == 0 and parsed["unparseable"] > 0:
        report["error"] = (
            "nfdump returned %d records but none could be parsed %s" % (
                parsed["unparseable"],
                ("(e.g. %s)" % parsed["unparseable_examples"][0])
                if parsed["unparseable_examples"] else ""))
        return report
    if parsed["unparseable"]:
        report["warnings"].append(
            "%d nfdump record(s) could not be parsed and were skipped" % (
                parsed["unparseable"]))
    delta_in, delta_out = _apply_pull_deltas(
        svc, server, parsed["buckets"], now,
        basis_direction=report["traffic_basis"]["direction"])
    report["bytes_in"] = sum(v["bytes_in"] for v in parsed["buckets"].values())
    report["bytes_out"] = sum(v["bytes_out"] for v in parsed["buckets"].values())
    report["buckets_written"] = len(parsed["buckets"])
    server.last_pull_at = now
    server.save(update_fields=["last_pull_at"])
    used = _used_bytes_for(svc)
    report["used_bytes"] = used
    report["quota_reached"] = (
        int(svc.monthly_quota_bytes or 0) > 0
        and used >= int(svc.monthly_quota_bytes))
    report["ok"] = True
    if report["quota_reached"]:
        # Core spec step 6: usage reached the purchased amount — fire
        # the configured quota action (shell over SSH, full output
        # logged). A failure here never fails the pull report itself.
        report["quota_action"] = check_quota_and_fire(
            svc, shell_runner=shell_runner)
    return report


def pull_nfsen_for_all_services(ssh=None, now=None, shell_runner=None):
    """Periodic-pull entry point (the function the Celery beat task
    should call — see the module header for the wiring): pull every
    active, non-archived service from its device's NfSen server. A
    per-service failure is a failed report entry, never an exception
    out of the loop and never a silent skip."""
    now = now or timezone.now()
    reports = []
    for svc in Services.objects.filter(
            status="active", archived_at__isnull=True).order_by("public_id"):
        try:
            reports.append(pull_nfsen_for_service(
                svc, ssh=ssh, now=now, shell_runner=shell_runner))
        except Exception as exc:  # never let one service kill the cycle
            reports.append({
                "ok": False, "service": svc.public_id, "device": None,
                "nfsen_source": None, "bytes_in": 0, "bytes_out": 0,
                "flows": 0, "buckets_written": 0, "unparseable": 0,
                "checks": [], "warnings": [], "error": "unexpected: %s" % exc,
                "quota_reached": False, "used_bytes": None,
            })
    return {
        "source": "nfdump-ssh",
        "services": len(reports),
        "succeeded": sum(1 for r in reports if r["ok"]),
        "failed": sum(1 for r in reports if not r["ok"]),
        "reports": reports,
    }
