"""DRF serializers for Phase 3. No secret field is ever accepted or echoed."""
from rest_framework import serializers

from core.models import DEVICE_TYPES
from core.phase3_engine import VARIABLE_RULES

FLOW_VERSIONS = ("v9", "ipfix", "v5")
POLICY_ACTIONS = ("throttle", "block_internet", "shutdown_interface", "custom")
POLICY_SCOPES = ("user", "customer_group", "service_profile", "global", "service", "service_group", "customer")
ALERT_THRESHOLDS = (50, 80, 90, 95, 100)


class NfsenCreateSerializer(serializers.Serializer):
    name = serializers.RegexField(r"^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$")
    collector_host = serializers.CharField(max_length=255)
    collector_port = serializers.IntegerField(min_value=1, max_value=65535, default=2055)
    flow_version = serializers.ChoiceField(choices=FLOW_VERSIONS)
    v5_enabled = serializers.BooleanField(default=False)
    data_root = serializers.CharField(max_length=255)
    rotation_seconds = serializers.IntegerField(min_value=60, max_value=3600, default=300)
    sampling_rate = serializers.IntegerField(min_value=1, default=1)
    is_active = serializers.BooleanField(default=True)

    def validate_data_root(self, value):
        if not value.startswith("/"):
            raise serializers.ValidationError("data_root must be an absolute path")
        return value


class NfsenUpdateSerializer(serializers.Serializer):
    name = serializers.RegexField(r"^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$", required=False)
    collector_host = serializers.CharField(max_length=255, required=False)
    collector_port = serializers.IntegerField(min_value=1, max_value=65535, required=False)
    flow_version = serializers.ChoiceField(choices=FLOW_VERSIONS, required=False)
    v5_enabled = serializers.BooleanField(required=False)
    data_root = serializers.CharField(max_length=255, required=False)
    rotation_seconds = serializers.IntegerField(min_value=60, max_value=3600, required=False)
    sampling_rate = serializers.IntegerField(min_value=1, required=False)
    is_active = serializers.BooleanField(required=False)

    def validate_data_root(self, value):
        if not value.startswith("/"):
            raise serializers.ValidationError("data_root must be an absolute path")
        return value


class TemplateCreateSerializer(serializers.Serializer):
    name = serializers.RegexField(r"^[A-Za-z][A-Za-z0-9_-]{1,63}$")
    # The only OS family the system supports (see DEVICE_TYPES in
    # core.models — grounded in the DDL ck_command_templates_type
    # CHECK and docs/06). Shared with the device update serializer so
    # the two can never drift apart again.
    device_type = serializers.ChoiceField(choices=DEVICE_TYPES, default="cisco_ios")
    device_model = serializers.CharField(max_length=100, required=False,
                                         default="", allow_blank=True)
    action = serializers.CharField(max_length=40, required=False,
                                   default="", allow_blank=True)
    purpose = serializers.CharField(max_length=200)
    body = serializers.CharField(trim_whitespace=False)
    variables = serializers.ListField(
        child=serializers.ChoiceField(choices=sorted(VARIABLE_RULES)),
        allow_empty=True, default=list,
    )
    is_active = serializers.BooleanField(default=True)


class TemplateUpdateSerializer(serializers.Serializer):
    name = serializers.RegexField(r"^[A-Za-z][A-Za-z0-9_-]{1,63}$", required=False)
    purpose = serializers.CharField(max_length=200, required=False)
    device_model = serializers.CharField(max_length=100, required=False,
                                         allow_blank=True)
    action = serializers.CharField(max_length=40, required=False,
                                   allow_blank=True)
    is_active = serializers.BooleanField(required=False)
    body = serializers.CharField(trim_whitespace=False, required=False)
    variables = serializers.ListField(
        child=serializers.ChoiceField(choices=sorted(VARIABLE_RULES)),
        required=False,
    )

    def validate(self, attrs):
        if ("body" in attrs) != ("variables" in attrs):
            raise serializers.ValidationError("body and variables must be provided together")
        return attrs


class VariablesSerializer(serializers.Serializer):
    device_id = serializers.IntegerField(min_value=1)
    variables = serializers.DictField()


class PolicyAssignmentSerializer(serializers.Serializer):
    scope = serializers.ChoiceField(choices=POLICY_SCOPES)
    scope_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    priority = serializers.IntegerField(min_value=0, max_value=255, default=50)

    def validate(self, attrs):
        if attrs["scope"] == "global" and attrs.get("scope_id") is not None:
            raise serializers.ValidationError("global scope must not have scope_id")
        if attrs["scope"] != "global" and not attrs.get("scope_id"):
            raise serializers.ValidationError("scope_id is required for this scope")
        return attrs


class PolicyCreateSerializer(serializers.Serializer):
    name = serializers.RegexField(r"^[A-Za-z][A-Za-z0-9 _-]{1,99}$")
    action = serializers.ChoiceField(choices=POLICY_ACTIONS)
    template_version_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    quota_percent_trigger = serializers.IntegerField(min_value=1, max_value=100, default=100)
    alert_thresholds = serializers.ListField(
        child=serializers.ChoiceField(choices=[str(t) for t in ALERT_THRESHOLDS]),
        required=False,
    )
    assignments = PolicyAssignmentSerializer(many=True, required=False)
    nfsen_source_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    nfsen_priority = serializers.IntegerField(min_value=0, max_value=255, default=50)
    is_active = serializers.BooleanField(default=True)

    def validate_alert_thresholds(self, values):
        return [int(v) for v in values]


class PolicyUpdateSerializer(serializers.Serializer):
    name = serializers.RegexField(r"^[A-Za-z][A-Za-z0-9 _-]{1,99}$", required=False)
    action = serializers.ChoiceField(choices=POLICY_ACTIONS, required=False)
    template_version_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    quota_percent_trigger = serializers.IntegerField(min_value=1, max_value=100, required=False)
    alert_thresholds = serializers.ListField(
        child=serializers.ChoiceField(choices=[str(t) for t in ALERT_THRESHOLDS]),
        required=False,
    )
    is_active = serializers.BooleanField(required=False)

    def validate_alert_thresholds(self, values):
        return [int(v) for v in values]


class PolicyAssignSerializer(serializers.Serializer):
    scope = serializers.ChoiceField(choices=POLICY_SCOPES)
    scope_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    priority = serializers.IntegerField(min_value=0, max_value=255, default=50)

    def validate(self, attrs):
        if attrs["scope"] == "global" and attrs.get("scope_id") is not None:
            raise serializers.ValidationError("global scope must not have scope_id")
        if attrs["scope"] != "global" and not attrs.get("scope_id"):
            raise serializers.ValidationError("scope_id is required for this scope")
        return attrs


class AuditFilterSerializer(serializers.Serializer):
    action = serializers.CharField(max_length=80, required=False)
    object_type = serializers.CharField(max_length=60, required=False)
    actor_type = serializers.CharField(max_length=20, required=False)
    actor_id = serializers.IntegerField(min_value=1, required=False)
    date_from = serializers.DateTimeField(required=False)
    date_to = serializers.DateTimeField(required=False)


class SystemLogFilterSerializer(serializers.Serializer):
    level = serializers.ChoiceField(choices=("info", "warn", "error"), required=False)
    component = serializers.CharField(max_length=40, required=False)
    date_from = serializers.DateTimeField(required=False)
    date_to = serializers.DateTimeField(required=False)
