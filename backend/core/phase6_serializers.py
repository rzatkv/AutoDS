"""DRF serializers for Phase 6 notification endpoints."""
from rest_framework import serializers

from core.phase6_services import CHANNEL_TYPES, TEMPLATE_LANGS, THRESHOLDS, VARIABLES


class ChannelCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100)
    type = serializers.ChoiceField(choices=CHANNEL_TYPES)
    is_active = serializers.BooleanField(default=True)
    endpoint_masked = serializers.CharField(max_length=255, required=False, default="")
    note = serializers.CharField(max_length=200, required=False, default="")

    def validate(self, attrs):
        allowed = {"name", "type", "is_active", "endpoint_masked", "note"}
        extra = set(self.initial_data) - allowed
        if extra:
            raise serializers.ValidationError("unknown field(s): " + ", ".join(sorted(extra)))
        return attrs


class ChannelUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100, required=False)
    is_active = serializers.BooleanField(required=False)
    endpoint_masked = serializers.CharField(max_length=255, required=False)
    note = serializers.CharField(max_length=200, required=False)


class TemplateCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100)
    lang = serializers.ChoiceField(choices=TEMPLATE_LANGS)
    subject = serializers.CharField(trim_whitespace=False)
    body = serializers.CharField(trim_whitespace=False)


class TemplateUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100, required=False)
    subject = serializers.CharField(trim_whitespace=False, required=False)
    body = serializers.CharField(trim_whitespace=False, required=False)


class PrefsQuerySerializer(serializers.Serializer):
    service_id = serializers.IntegerField(min_value=1)


class PrefsSerializer(serializers.Serializer):
    service_id = serializers.IntegerField(min_value=1)
    lang = serializers.ChoiceField(choices=TEMPLATE_LANGS, required=False)
    threshold = serializers.ChoiceField(choices=[str(t) for t in THRESHOLDS], required=False)
    channels = serializers.ListField(child=serializers.DictField(), required=False)

    def validate_threshold(self, value):
        return int(value)


class SendSerializer(serializers.Serializer):
    service_id = serializers.IntegerField(min_value=1)
    event_type = serializers.CharField(max_length=40)
    template_id = serializers.IntegerField(min_value=1)
    channel_id = serializers.IntegerField(min_value=1)
    recipient = serializers.ChoiceField(choices=("user", "admin"), default="user")
    variables = serializers.DictField(default=dict)

    def validate_variables(self, value):
        for key in value:
            if key not in VARIABLES:
                raise serializers.ValidationError("unknown variable: " + str(key))
        return value


class HistoryQuerySerializer(serializers.Serializer):
    type = serializers.CharField(max_length=40, required=False)
    status = serializers.ChoiceField(
        choices=("pending", "running", "sent", "retry", "failed", "dead"),
        required=False,
    )
    date_from = serializers.CharField(max_length=40, required=False)
    date_to = serializers.CharField(max_length=40, required=False)
    output = serializers.ChoiceField(choices=("json", "csv"), default="json")
