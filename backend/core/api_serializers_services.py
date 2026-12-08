"""DRF serializers for the Phase-5 service/report routes (docs/openapi.yaml).

Input serializers validate request bodies (ServiceCreate, ServicePatch, renew /
reset-quota / change-package / PolicyRequest / UsageCorrection / report export).
Output serializers delegate to the plain-dict builders in
``core.services_services`` — the Services/Devices rows store UUIDs as
``binary(16)`` and IPs as ``varbinary(16)``, so representation needs explicit
conversion (``uuid.UUID(bytes=...)`` / ``socket.inet_ntop``) rather than a
ModelSerializer.
"""
import ipaddress

from rest_framework import serializers

from core.models import DEVICE_TYPES
from core.services_services import device_to_dict, service_to_dict

BILLING_CYCLES = (
    "monthly", "quarterly", "semiannually", "annually", "biennially", "triennially",
)
SERVICE_STATUSES = ("pending", "active", "suspended", "inactive", "seized",
                    "expired", "terminated", "action_failed")
# Statuses an admin may set from the service edit form (round 3,
# 2026-12-01). 'pending' and 'expired' stay system states: they are
# never accepted here — the serializer rejects them with 400.
ADMIN_EDITABLE_STATUSES = ("active", "suspended", "inactive", "seized")
POLICY_ACTIONS = ("throttle", "block_internet", "shutdown_interface", "custom")
REPORT_TYPES = ("traffic", "top_consumers", "near_quota", "restricted", "audit")
REPORT_FORMATS = ("csv", "json", "xlsx", "pdf")
IFNAME_RE = (
    r"^(GigabitEthernet|TenGigabitEthernet|FastEthernet|Port-channel|Vlan)"
    r"[0-9]+(/[0-9]+){0,3}(\.[0-9]{1,4})?$"
)


class InterfaceInputSerializer(serializers.Serializer):
    ifname = serializers.RegexField(IFNAME_RE, max_length=64)
    ifindex = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    vlan_id = serializers.IntegerField(min_value=1, max_value=4094, required=False,
                                       allow_null=True)
    device_id = serializers.UUIDField()


class IpRangeInputSerializer(serializers.Serializer):
    cidr = serializers.CharField(max_length=43)

    def validate_cidr(self, value):
        try:
            ipaddress.ip_network(value, strict=False)
        except ValueError:
            raise serializers.ValidationError("cidr must be a valid IPv4/IPv6 CIDR")
        return value


class ServiceCreateSerializer(serializers.Serializer):
    whmcs_service_id = serializers.IntegerField(min_value=1)
    client_id = serializers.IntegerField(min_value=1)
    customer_group_id = serializers.IntegerField(min_value=1, required=False,
                                                 allow_null=True)
    service_profile_id = serializers.IntegerField(min_value=1, required=False,
                                                  allow_null=True)
    package = serializers.CharField(max_length=120)
    monthly_quota_bytes = serializers.IntegerField(min_value=1)
    billing_cycle = serializers.ChoiceField(choices=BILLING_CYCLES)
    # Round 3 (2026-12-01, traffic basis cascade): explicit basis, or
    # null/omitted = no explicit basis -> the system default resolves
    # it. 'in' = download, 'out' = upload, 'total' = both (code
    # mapping — see resolve_traffic_basis).
    quota_direction = serializers.ChoiceField(
        choices=("in", "out", "total", "inherit_customer", "inherit_group"),
        required=False, allow_null=True)
    period_start = serializers.DateTimeField()
    period_end = serializers.DateTimeField()
    next_due_date = serializers.DateField()
    nfsen_source_id = serializers.UUIDField()
    interfaces = serializers.ListField(child=InterfaceInputSerializer(), max_length=16,
                                       required=False, default=list)
    ip_ranges = serializers.ListField(child=IpRangeInputSerializer(), max_length=64,
                                      required=False, default=list)

    def validate(self, attrs):
        if attrs["period_end"] <= attrs["period_start"]:
            raise serializers.ValidationError("period_end must be after period_start")
        return attrs


class ManualServiceCreateSerializer(serializers.Serializer):
    """Manual (non-WHMCS) service create (§6 follow-up, 2026-11-30).

    The admin supplies only what a manual service has: a package, a quota
    and a customer. Everything WHMCS-shaped is generated server-side:
    the public_id, a 30-day period, and a sentinel whmcs_service_id in the
    900000000+ range (see core.services_services.MANUAL_WHMCS_ID_BASE).
    Quota is bytes via ``monthly_quota_bytes``; ``monthly_quota_gb`` is an
    accepted alias (GB -> bytes, x1024**3). Customer is ``customer_id``
    (an existing WHMCS client id) or ``customer_name`` (matched by display
    name, or created as a manual customer with a sentinel client id).
    """

    origin = serializers.CharField(max_length=10, required=False, default="manual")
    package = serializers.CharField(max_length=120)
    monthly_quota_bytes = serializers.IntegerField(min_value=1, required=False)
    monthly_quota_gb = serializers.DecimalField(
        max_digits=12, decimal_places=3, min_value=0, required=False)
    customer_id = serializers.IntegerField(min_value=1, required=False)
    customer_name = serializers.CharField(max_length=190, required=False)
    customer_group_id = serializers.IntegerField(min_value=1, required=False,
                                                 allow_null=True)
    service_profile_id = serializers.IntegerField(min_value=1, required=False,
                                                  allow_null=True)
    nfsen_source_id = serializers.UUIDField(required=False, allow_null=True)
    billing_cycle = serializers.ChoiceField(choices=BILLING_CYCLES,
                                            required=False, default="monthly")

    def validate(self, attrs):
        if attrs.get("monthly_quota_bytes") is None and attrs.get("monthly_quota_gb") is None:
            raise serializers.ValidationError(
                "monthly_quota_bytes or monthly_quota_gb is required")
        if attrs.get("customer_id") is None and not (attrs.get("customer_name") or "").strip():
            raise serializers.ValidationError(
                "customer_id or customer_name is required")
        return attrs


class ServicePatchSerializer(serializers.Serializer):
    package = serializers.CharField(max_length=120, required=False)
    monthly_quota_bytes = serializers.IntegerField(min_value=1, required=False)
    next_due_date = serializers.DateField(required=False)
    period_end = serializers.DateTimeField(required=False)
    service_profile_id = serializers.IntegerField(min_value=1, required=False,
                                                  allow_null=True)
    interfaces = serializers.ListField(child=InterfaceInputSerializer(), max_length=16,
                                       required=False)
    ip_ranges = serializers.ListField(child=IpRangeInputSerializer(), max_length=64,
                                      required=False)
    # Round 3 (§5): admin-filled service record fields.
    interface_on_device = serializers.CharField(max_length=64, required=False,
                                                allow_blank=True)
    router_device = serializers.CharField(max_length=100, required=False,
                                          allow_blank=True)
    router_device_id = serializers.CharField(required=False, allow_null=True)
    shaped_bandwidth_mbps = serializers.IntegerField(
        min_value=0, required=False, allow_null=True)
    ip_range = serializers.CharField(max_length=43, required=False, allow_blank=True)
    interface_type = serializers.ChoiceField(
        choices=("port-channel", "vlan", "ethernet"), required=False,
        allow_null=True)
    # WHMCS 1.1.5: server hardware record (one row per service). Null/blank
    # clears that field; absent keys leave the stored value alone.
    server_model = serializers.CharField(
        max_length=60, required=False, allow_blank=True, allow_null=True)
    server_cpu = serializers.CharField(
        max_length=120, required=False, allow_blank=True, allow_null=True)
    server_ram_gb = serializers.IntegerField(
        min_value=0, max_value=65535, required=False, allow_null=True)
    server_disk_gb = serializers.CharField(
        max_length=200, required=False, allow_blank=True, allow_null=True)
    ilo_ip = serializers.IPAddressField(
        required=False, allow_blank=True, allow_null=True)
    # Round 3 (2026-12-01, traffic basis cascade): explicit basis, or
    # null to clear back to "no explicit basis" (system default).
    quota_direction = serializers.ChoiceField(
        choices=("in", "out", "total", "inherit_customer", "inherit_group"),
        required=False, allow_null=True)
    # Round 3 (2026-12-01, service statuses): the edit form may set the
    # status to one of the four admin statuses. 'pending' / 'expired' /
    # 'terminated' / 'action_failed' are NOT valid choices here (400) —
    # pending and expired are system states, never admin-set. Setting
    # 'seized' requires a non-blank seized_reason (validated below).
    status = serializers.ChoiceField(
        choices=ADMIN_EDITABLE_STATUSES, required=False)
    seized_reason = serializers.CharField(
        max_length=500, required=False, allow_blank=True, allow_null=True)

    def validate(self, attrs):
        if not attrs:
            raise serializers.ValidationError(
                "at least one property must be provided")
        if attrs.get("status") == "seized" and not (
                attrs.get("seized_reason") or "").strip():
            raise serializers.ValidationError(
                "seized_reason is required when status is seized")
        return attrs


class DeviceUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100, required=False)
    mgmt_ip = serializers.CharField(max_length=45, required=False)
    mgmt_port = serializers.IntegerField(min_value=1, max_value=65535, required=False)
    device_type = serializers.ChoiceField(choices=DEVICE_TYPES, required=False)
    # Device role (router / switch / firewall / ilo / monitor). The
    # panel sends this; device_type stays the OS family and must NOT
    # be overwritten with a role (it used to be, silently breaking
    # template matching for the edited device). Round 17: device_type
    # was a plain CharField here, so PUT /devices/<id> accepted ANY
    # string ("switch", "juniper", ...) and stored it verbatim — while
    # create hard-codes 'cisco_ios' and template create restricts to
    # it. Now it is the same ChoiceField as the template serializer.
    role = serializers.ChoiceField(
        choices=("router", "switch", "firewall", "ilo", "monitor"), required=False)
    ios_version = serializers.CharField(max_length=40, required=False, allow_null=True)
    is_active = serializers.BooleanField(required=False)
    # Round 3 (user, 2026-12-01): SSH connection credentials (the
    # password is write-only, stored encrypted, never returned) and
    # the NfSen server this device reads from (null clears it).
    ssh_username = serializers.CharField(max_length=64, required=False, allow_blank=True)
    ssh_password = serializers.CharField(max_length=256, required=False, allow_blank=True, write_only=True)
    nfsen_source_id = serializers.UUIDField(required=False, allow_null=True)

    def validate(self, attrs):
        if not attrs:
            raise serializers.ValidationError(
                "at least one property must be provided")
        return attrs


class RenewSerializer(serializers.Serializer):
    period_start = serializers.DateTimeField()
    period_end = serializers.DateTimeField()
    next_due_date = serializers.DateField()

    def validate(self, attrs):
        if attrs["period_end"] <= attrs["period_start"]:
            raise serializers.ValidationError("period_end must be after period_start")
        return attrs


class ResetQuotaSerializer(serializers.Serializer):
    period_start = serializers.DateTimeField()


class ChangePackageSerializer(serializers.Serializer):
    package = serializers.CharField(max_length=120)
    monthly_quota_bytes = serializers.IntegerField(min_value=1)
    service_profile_id = serializers.IntegerField(min_value=1, required=False,
                                                  allow_null=True)


class PolicyRequestSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=POLICY_ACTIONS)
    template_version_id = serializers.UUIDField(required=False, allow_null=True)
    params = serializers.DictField(required=False, default=dict)


class UsageCorrectionSerializer(serializers.Serializer):
    delta_bytes = serializers.IntegerField()
    reason = serializers.CharField(min_length=10, max_length=500)
    period_start = serializers.DateTimeField()


class ReportExportSerializer(serializers.Serializer):
    """Body keys are ``type``/``format``/``from``/``to`` per the contract; ``from``
    is a Python keyword, so the view renames it to ``from_`` before validating.
    """

    type = serializers.ChoiceField(choices=REPORT_TYPES)
    format = serializers.ChoiceField(choices=REPORT_FORMATS)
    from_ = serializers.DateTimeField(required=False, allow_null=True)
    to_ = serializers.DateTimeField(required=False, allow_null=True)
    customer_group_id = serializers.IntegerField(min_value=1, required=False,
                                                 allow_null=True)
    customer_id = serializers.IntegerField(min_value=1, required=False,
                                           allow_null=True)
    user_id = serializers.IntegerField(min_value=1, required=False,
                                       allow_null=True)
    service_id = serializers.CharField(max_length=64, required=False,
                                       allow_null=True)


# ---------------------------------------------------------------------------
# Output serializers (representation only; validation is not applicable)
# ---------------------------------------------------------------------------

class ServiceSerializer(serializers.Serializer):
    def to_representation(self, instance):
        return service_to_dict(instance)


class DeviceSerializer(serializers.Serializer):
    def to_representation(self, instance):
        return device_to_dict(instance)


class UsageSummarySerializer(serializers.Serializer):
    def to_representation(self, instance):
        # ``instance`` is already a plain dict built by services_services.
        return instance


class UsageBucketSerializer(serializers.Serializer):
    def to_representation(self, instance):
        return instance


class OperationRefSerializer(serializers.Serializer):
    def to_representation(self, instance):
        return instance


class OperationSerializer(serializers.Serializer):
    def to_representation(self, instance):
        return instance
