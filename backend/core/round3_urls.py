"""URL configuration for the 2026-11-30 round 3 (dashboard widgets /
menus / WHMCS module rework + §9 items 16–18).

Mounted under /api/v1/ FIRST (see autods_project/urls.py): a few paths
intentionally override earlier rounds with the same path but a new
shape — GET /customers (search + create), GET/PUT /settings/widgets,
GET/PUT /settings/webhooks, GET /whmcs/services/<id>/usage (range points
or the legacy summary). All other paths are new.
"""
from django.urls import path

from core import api_views_round3 as v

urlpatterns = [
    # dashboard (§2)
    path("dashboard/stats", v.dashboard_stats_view, name="round3-dashboard-stats"),
    path("dashboard/recent-customers", v.dashboard_recent_customers,
         name="round3-dashboard-recent-customers"),
    path("dashboard/high-usage-services", v.dashboard_high_usage,
         name="round3-dashboard-high-usage"),
    path("dashboard/active-devices", v.dashboard_active_devices,
         name="round3-dashboard-active-devices"),
    path("dashboard/last-activated-packages", v.dashboard_last_packages,
         name="round3-dashboard-last-packages"),
    path("dashboard/hourly-traffic", v.dashboard_hourly_traffic_view,
         name="round3-dashboard-hourly-traffic"),
    path("dashboard/layout", v.dashboard_layout, name="round3-dashboard-layout"),
    # customers (§3)
    path("customers/<int:customer_id>/actions", v.customer_action_assign,
         name="round3-customer-actions"),
    path("customer-groups", v.customer_groups_list_create,
         name="round3-customer-groups-list"),
    path("customer-groups/<int:group_id>", v.customer_group_detail,
         name="round3-customer-group-detail"),
    path("customer-groups/<int:group_id>/actions", v.customer_group_actions,
         name="round3-customer-group-actions"),
    # traffic (§3/§9.14)
    path("traffic/purchased", v.traffic_purchased, name="round3-traffic-purchased"),
    path("traffic/records", v.traffic_records, name="round3-traffic-records"),
    # devices (§4)
    path("devices/<str:device_id>/action-shells", v.device_action_shells,
         name="round3-device-shells"),
    path("devices/<str:device_id>/action-shells/<int:shell_id>",
         v.device_action_shell_detail, name="round3-device-shell-detail"),
    path("nfsen/consumed", v.nfsen_consumed_view, name="round3-nfsen-consumed"),
    path("actions/log", v.actions_log_view, name="round3-actions-log"),
    # services (§5)
    path("services/<str:service_id>/actions", v.service_action_assign,
         name="round3-service-actions"),
    path("service-groups/<int:group_id>/actions", v.service_group_action_assign,
         name="round3-service-group-actions"),
    # WHMCS module API (§9)
    path("whmcs/module/packages", v.module_packages, name="round3-module-packages"),
    path("whmcs/module/packages/<int:package_id>", v.module_package_detail,
         name="round3-module-package-detail"),
    path("whmcs/module/settings", v.module_settings_view,
         name="round3-module-settings"),
    path("whmcs/module/logs", v.module_logs_view, name="round3-module-logs"),
    path("whmcs/module/purchase", v.module_purchase, name="round3-module-purchase"),
    path("whmcs/services/<str:service_id>/usage", v.whmcs_service_usage,
         name="round3-whmcs-service-usage"),
    path("whmcs/services/<str:service_id>/logs", v.whmcs_service_logs,
         name="round3-whmcs-service-logs"),
    path("whmcs/services/<str:service_id>/shape-check",
         v.whmcs_service_shape_check, name="round3-whmcs-service-shape-check"),
    # settings (§8/§9 items 16–17)
    path("settings/widgets", v.widget_settings_view, name="round3-widgets"),
    path("settings/api-keys", v.api_keys_view, name="round3-api-keys"),
    path("settings/api-keys/<int:key_id>", v.api_key_delete,
         name="round3-api-key-delete"),
    path("settings/sync-interval", v.sync_interval_view,
         name="round3-sync-interval"),
    path("settings/webhooks", v.webhook_settings_view,
         name="round3-webhook-settings"),
    path("settings/webhooks/test-send", v.webhook_test_send,
         name="round3-webhook-test-send"),
    path("settings/webhooks/deliveries", v.webhook_deliveries_view,
         name="round3-webhook-deliveries"),
    # inbound webhook receiving endpoint (§9 item 17c)
    path("webhooks/inbound", v.webhook_inbound, name="round3-webhook-inbound"),
]
