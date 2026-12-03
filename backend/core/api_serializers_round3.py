"""DRF serializers for the 2026-11-30 round 3 (core.api_views_round3).

Shape values (shaped_bandwidth_mbps etc.) never appear in any serializer
in this module that serves a customer-facing endpoint — the WHMCS group
uses its own admin-only serializers.
"""
from rest_framework import serializers

from core.models import (
    INBOUND_WEBHOOK_EVENTS,
    OUTBOUND_WEBHOOK_EVENTS,
)


class DashboardLayoutSerializer(serializers.Serializer):
    order = serializers.ListField(
        child=serializers.CharField(max_length=60), required=False)
    sizes = serializers.DictField(required=False)
    collapsed = serializers.DictField(required=False)


class CustomerCreateSerializer(serializers.Serializer):
    full_name = serializers.CharField(max_length=190)
    email = serializers.CharField(max_length=190, required=False, allow_blank=True)
    mobile = serializers.CharField(max_length=40, required=False, allow_blank=True)
    whmcs_user_id = serializers.CharField(max_length=64, required=False, allow_blank=True)
    whmcs_client_id = serializers.IntegerField(min_value=1, required=False)
    customer_type = serializers.ChoiceField(
        choices=("individual", "legal_entity", "unknown"), required=False)
    # Round 3 (2026-12-01, traffic basis cascade): the customer's own
    # basis, or 'inherit_group' to resolve from the customer's group.
    traffic_basis = serializers.ChoiceField(
        choices=("download", "upload", "both", "inherit_group"),
        required=False, default="both")
    # Date-picker follow-up (2026-12-03): the customer's birth date.
    # Stored on CustomerIndividualProfiles (see services_round3), never
    # converted — it arrives as a Gregorian ISO date, like every other
    # picker field, and is stored verbatim.
    birth_date = serializers.DateField(required=False, allow_null=True)


class CustomerUpdateSerializer(serializers.Serializer):
    full_name = serializers.CharField(max_length=190, required=False)
    email = serializers.CharField(max_length=190, required=False, allow_blank=True)
    mobile = serializers.CharField(max_length=40, required=False, allow_blank=True)
    whmcs_user_id = serializers.CharField(max_length=64, required=False, allow_null=True)
    customer_type = serializers.ChoiceField(
        choices=("individual", "legal_entity", "unknown"), required=False)
    traffic_basis = serializers.ChoiceField(
        choices=("download", "upload", "both", "inherit_group"),
        required=False)
    # Date-picker follow-up (2026-12-03): birth date, see the create
    # serializer above; null clears the stored date.
    birth_date = serializers.DateField(required=False, allow_null=True)


class CustomerActionSerializer(serializers.Serializer):
    action_id = serializers.IntegerField(min_value=1, required=False)
    action_type = serializers.ChoiceField(
        choices=("throttle", "block_internet", "shutdown_interface", "custom"),
        required=False)

    def validate(self, attrs):
        if attrs.get("action_id") is None and not attrs.get("action_type"):
            raise serializers.ValidationError(
                "action_id or action_type is required")
        return attrs


class CustomerGroupSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100)
    description = serializers.CharField(max_length=500, required=False, allow_blank=True)
    action_id = serializers.IntegerField(min_value=1, required=False)
    action_type = serializers.ChoiceField(
        choices=("throttle", "block_internet", "shutdown_interface", "custom"),
        required=False)
    # Round 3 (2026-12-01, traffic basis cascade): the group's explicit
    # basis for customers that inherit from it.
    traffic_basis = serializers.ChoiceField(
        choices=("download", "upload", "both"), required=False, default="both")


class CustomerGroupUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100, required=False)
    description = serializers.CharField(max_length=500, required=False, allow_blank=True)
    action_id = serializers.IntegerField(min_value=1, required=False)
    action_type = serializers.ChoiceField(
        choices=("throttle", "block_internet", "shutdown_interface", "custom"),
        required=False)
    traffic_basis = serializers.ChoiceField(
        choices=("download", "upload", "both"), required=False)


class ServiceGroupActionSerializer(CustomerActionSerializer):
    pass


class DeviceActionShellSerializer(serializers.Serializer):
    action = serializers.CharField(max_length=40)
    action_type = serializers.CharField(max_length=40, required=False, allow_blank=True)
    shell = serializers.CharField()


class DeviceActionShellUpdateSerializer(serializers.Serializer):
    action = serializers.CharField(max_length=40, required=False)
    action_type = serializers.CharField(max_length=40, required=False, allow_blank=True)
    shell = serializers.CharField(required=False)


class TrafficPackageSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    traffic_bytes = serializers.IntegerField(min_value=1)
    active = serializers.BooleanField(required=False)


class TrafficPackageUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120, required=False)
    traffic_bytes = serializers.IntegerField(min_value=1, required=False)
    active = serializers.BooleanField(required=False)


class ModuleSettingsSerializer(serializers.Serializer):
    show_usage_graph = serializers.BooleanField(required=False)
    show_usage_log = serializers.BooleanField(required=False)
    show_purchase_log = serializers.BooleanField(required=False)


class ShapeCheckSerializer(serializers.Serializer):
    policy = serializers.CharField(max_length=120)
    direction = serializers.ChoiceField(choices=("input", "output"))


class ApiKeyCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100)
    scopes = serializers.ListField(child=serializers.CharField(max_length=40))
    expires_at = serializers.DateTimeField(required=False, allow_null=True)
    rotate_from = serializers.IntegerField(min_value=1, required=False)


class SyncIntervalSerializer(serializers.Serializer):
    interval_minutes = serializers.IntegerField(min_value=1, max_value=60)


class _WebhookDirectionSerializer(serializers.Serializer):
    enabled = serializers.BooleanField(required=False)
    url = serializers.CharField(max_length=500, required=False, allow_blank=True)
    secret = serializers.CharField(required=False, allow_blank=True, write_only=True)
    events = serializers.ListField(
        child=serializers.CharField(max_length=60), required=False)
    accepted_events = serializers.ListField(
        child=serializers.CharField(max_length=60), required=False)


class WebhookSettingsSerializer(serializers.Serializer):
    outbound = _WebhookDirectionSerializer(required=False)
    inbound = _WebhookDirectionSerializer(required=False)
    # Flat legacy keys (url/events/secret/enabled) are accepted as outbound.
    url = serializers.CharField(max_length=500, required=False, allow_blank=True)
    events = serializers.ListField(
        child=serializers.CharField(max_length=60), required=False)
    secret = serializers.CharField(required=False, allow_blank=True, write_only=True)
    enabled = serializers.BooleanField(required=False)

    def validate(self, attrs):
        if "outbound" in attrs:
            for event in attrs["outbound"].get("events") or []:
                if event not in OUTBOUND_WEBHOOK_EVENTS:
                    raise serializers.ValidationError(
                        "unknown outbound event: %s" % event)
        if "inbound" in attrs:
            for event in attrs["inbound"].get("accepted_events") or []:
                if event not in INBOUND_WEBHOOK_EVENTS:
                    raise serializers.ValidationError(
                        "unknown inbound event: %s" % event)
        return attrs


class TestSendSerializer(serializers.Serializer):
    event = serializers.ChoiceField(choices=OUTBOUND_WEBHOOK_EVENTS)
