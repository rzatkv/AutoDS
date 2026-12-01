"""Phase-5 URL configuration: the service/report routes from docs/openapi.yaml
that had no Django implementation (services CRUD + lifecycle, operations,
per-service usage, reports, devices, NfSen health).

``<str:...>`` converters are used (not ``<uuid:...>``) because services,
devices and NfSen sources store UUIDs as ``binary(16)`` — the views parse the
string with ``uuid.UUID(...)`` and convert to ``.bytes`` themselves. Specific
sub-paths (``usage/hourly`` etc.) are listed before the generic
``services/<str:service_id>`` detail route so nothing is shadowed.
"""
from django.urls import path

from core import api_views_services as v

urlpatterns = [
    path("services", v.services_list_create, name="phase5-services-list"),
    path("services/<str:service_id>/suspend", v.service_suspend,
         name="phase5-services-suspend"),
    path("services/<str:service_id>/unsuspend", v.service_unsuspend,
         name="phase5-services-unsuspend"),
    path("services/<str:service_id>/terminate", v.service_terminate,
         name="phase5-services-terminate"),
    path("services/<str:service_id>/renew", v.service_renew,
         name="phase5-services-renew"),
    path("services/<str:service_id>/reset-quota", v.service_reset_quota,
         name="phase5-services-reset-quota"),
    path("services/<str:service_id>/change-package", v.service_change_package,
         name="phase5-services-change-package"),
    path("services/<str:service_id>/apply-policy", v.service_apply_policy,
         name="phase5-services-apply-policy"),
    path("services/<str:service_id>/provision", v.service_provision,
         name="phase5-services-provision"),
    path("services/<str:service_id>/release", v.service_release,
         name="phase5-services-release"),
    path("services/<str:service_id>/quota-check", v.service_quota_check,
         name="phase5-services-quota-check"),
    path("services/<str:service_id>/usage/hourly", v.service_usage_series,
         {"granularity": "hourly"}, name="phase5-services-usage-hourly"),
    path("services/<str:service_id>/usage/daily", v.service_usage_series,
         {"granularity": "daily"}, name="phase5-services-usage-daily"),
    path("services/<str:service_id>/usage/monthly", v.service_usage_series,
         {"granularity": "monthly"}, name="phase5-services-usage-monthly"),
    path("services/<str:service_id>/usage/corrections", v.service_usage_correction,
         name="phase5-services-usage-corrections"),
    path("services/<str:service_id>/usage", v.service_usage,
         name="phase5-services-usage"),
    path("services/<str:service_id>/alerts", v.service_alerts,
         name="phase5-services-alerts"),
    path("services/<str:service_id>", v.service_detail,
         name="phase5-services-detail"),
    path("operations/<str:op_id>", v.operation_detail,
         name="phase5-operations-detail"),
    path("reports/traffic", v.report_traffic_view, name="phase5-reports-traffic"),
    path("reports/top-consumers", v.report_consumers_view, {"order": "top"},
         name="phase5-reports-top-consumers"),
    path("reports/low-consumers", v.report_consumers_view, {"order": "low"},
         name="phase5-reports-low-consumers"),
    path("reports/near-quota", v.report_near_quota_view,
         name="phase5-reports-near-quota"),
    path("reports/restricted", v.report_restricted_view,
         name="phase5-reports-restricted"),
    path("reports/peak-analysis", v.report_peak_analysis_view,
         name="phase5-reports-peak-analysis"),
    path("reports/export", v.report_export_view, name="phase5-reports-export"),
    path("devices", v.devices_list, name="phase5-devices-list"),
    # Round 3: connection test. The ad-hoc route MUST precede the
    # generic detail route — otherwise "test-connection" would match
    # <str:device_id> and 404 as an unknown device.
    path("devices/test-connection", v.device_test_connection_adhoc,
         name="phase5-devices-test-connection-adhoc"),
    path("devices/<str:device_id>/test-connection", v.device_test_connection,
         name="phase5-devices-test-connection"),
    path("devices/<str:device_id>", v.device_detail, name="phase5-devices-detail"),
    path("nfsen-sources/<str:source_id>/health", v.nfsen_source_health,
         name="phase5-nfsen-source-health"),
    # Round 3 (2026-12-01, traffic basis cascade): the system-wide
    # default basis a service with no explicit basis resolves from.
    path("settings/default-traffic-basis", v.default_traffic_basis_view,
         name="phase5-settings-default-traffic-basis"),
]
