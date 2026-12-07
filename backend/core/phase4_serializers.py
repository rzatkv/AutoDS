"""DRF serializers for Phase 4 usage endpoints."""
from rest_framework import serializers


class UsageBucketSerializer(serializers.Serializer):
    bucket_start = serializers.CharField(max_length=40)
    bytes_in = serializers.IntegerField(min_value=0, default=0)
    bytes_out = serializers.IntegerField(min_value=0, default=0)
    is_incomplete = serializers.BooleanField(default=False)


class CollectSerializer(serializers.Serializer):
    service_id = serializers.IntegerField(min_value=1)
    nfsen_source_id = serializers.IntegerField(min_value=1)
    buckets = UsageBucketSerializer(many=True)


class ServiceQuerySerializer(serializers.Serializer):
    service_id = serializers.IntegerField(min_value=1)


class GlobalServiceQuerySerializer(serializers.Serializer):
    """service_id optional: the dashboard widgets call /usage/summary and
    /usage/alerts with no service — that means the GLOBAL aggregate
    (all live services), not an error (user, 2026-12-07)."""
    service_id = serializers.IntegerField(min_value=1, required=False, default=None)


class UsageQuerySerializer(serializers.Serializer):
    service_id = serializers.IntegerField(min_value=1)
    granularity = serializers.ChoiceField(
        choices=("daily", "weekly", "monthly"), default="daily"
    )
    date_from = serializers.DateTimeField(required=False)
    date_to = serializers.DateTimeField(required=False)


class ReportQuerySerializer(serializers.Serializer):
    service_id = serializers.IntegerField(min_value=1)
    granularity = serializers.ChoiceField(
        choices=("daily", "weekly", "monthly"), default="daily"
    )
    output = serializers.ChoiceField(choices=("json", "csv"), default="json")
    date_from = serializers.DateTimeField(required=False)
    date_to = serializers.DateTimeField(required=False)


class GlobalReportQuerySerializer(serializers.Serializer):
    """Same filters as ReportQuerySerializer, but service_id is optional:
    without it /reports/usage returns the global aggregate series."""
    service_id = serializers.IntegerField(min_value=1, required=False, default=None)
    granularity = serializers.ChoiceField(
        choices=("daily", "weekly", "monthly"), default="daily"
    )
    output = serializers.ChoiceField(choices=("json", "csv"), default="json")
    date_from = serializers.DateTimeField(required=False)
    date_to = serializers.DateTimeField(required=False)


class AlertsReportQuerySerializer(serializers.Serializer):
    service_id = serializers.IntegerField(min_value=1)
    output = serializers.ChoiceField(choices=("json", "csv"), default="json")


class ResetSerializer(serializers.Serializer):
    service_id = serializers.IntegerField(min_value=1)
    reason = serializers.ChoiceField(
        choices=("billing_cycle", "manual", "renewal"), default="manual"
    )
