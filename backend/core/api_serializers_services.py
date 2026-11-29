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

from core.services_services import device_to_dict, service_to_dict

BILLING_CYCLES = (
    "monthly", "quarterly", "semiannually", "annually", "biennially", "triennially",
)
SERVICE_STATUSES = ("pending", "active", "suspended", "terminated", "action_failed")
POLICY_ACTIONS = ("throttle", "block_internet", "shutdown_interface", "custom")
REPORT_TYPES = ("traffic", "top_consumers", "near_quota", "restricted", "audit")
REPORT_FORMATS = ("csv", "xlsx", "pdf")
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
