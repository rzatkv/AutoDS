"""URL configuration for the WHMCS-facing AutoDS API (Phase 2)."""
from django.urls import path

from api_security import whmcs_views as w

urlpatterns = [
    # AutoDS API endpoints consumed by the WHMCS autods_traffic module.
    path("whmcs/create", w.whmcs_create, name="whmcs-create"),
    path("whmcs/suspend", w.whmcs_suspend, name="whmcs-suspend"),
    path("whmcs/unsuspend", w.whmcs_unsuspend, name="whmcs-unsuspend"),
    path("whmcs/terminate", w.whmcs_terminate, name="whmcs-terminate"),
    path("whmcs/change-package", w.whmcs_change_package, name="whmcs-change-package"),
    path("whmcs/renew", w.whmcs_renew, name="whmcs-renew"),
    path("whmcs/sync", w.whmcs_sync, name="whmcs-sync"),
    path("whmcs/reset-quota", w.whmcs_reset_quota, name="whmcs-reset-quota"),
    path("whmcs/dry-run", w.whmcs_dry_run, name="whmcs-dry-run"),
    # Connection test for the WHMCS module (TestConnection): HMAC +
    # X-API-Key verified like the lifecycle endpoints above.
    path("whmcs/ping", w.whmcs_ping, name="whmcs-ping"),
    # WHMCS SSO token exchange (iframe single-sign-on). The token itself is
    # the authentication, so no HMAC headers are required here.
    path("whmcs/sso", w.whmcs_sso, name="whmcs-sso"),
    # Customer-safe single-service view for the iframe client SSO (the
    # scoped bearer opens only the service it names).
    path("whmcs/services/<str:public_id>", w.whmcs_service, name="whmcs-service"),
    path("whmcs/services/<int:service_id>/usage", w.whmcs_usage, name="whmcs-usage"),
    path("whmcs/services/<int:service_id>/usage/daily", w.whmcs_usage_daily, name="whmcs-usage-daily"),
    # Round 3 (2026-12-01, traffic basis cascade + WHMCS module
    # dropdowns): HMAC-authenticated lists for the module's service
    # settings (service groups, devices + interfaces) and the
    # service-group assignment the module pushes after the admin
    # saves. Placed before the <str:public_id> catch-all below.
    path("whmcs/service-groups", w.whmcs_service_groups, name="whmcs-service-groups"),
    path("whmcs/devices", w.whmcs_devices, name="whmcs-devices"),
    path("whmcs/services/<int:service_id>/service-group",
         w.whmcs_service_service_group, name="whmcs-service-service-group"),
    # Core spec (2026-12-01): admin-only HMAC service view (includes
    # seized_reason; no SSO fallback) for the WHMCS module's
    # ServiceRecords::setSeizedReason() sync, and the HMAC provision
    # endpoint behind the module's «راه اندازی سرویس» button.
    path("whmcs/services/<int:service_id>/admin",
         w.whmcs_service_admin, name="whmcs-service-admin"),
    path("whmcs/services/<int:service_id>/provision",
         w.whmcs_provision, name="whmcs-service-provision"),
    # Module Shape apply + per-service traffic records (2026-12-01):
    # the module calls these, HMAC-verified like the other module
    # routes; the service is found by WHMCS service id.
    path("whmcs/services/<int:service_id>/shape-apply",
         w.whmcs_service_shape_apply, name="whmcs-service-shape-apply"),
    path("whmcs/services/<int:service_id>/traffic-records",
         w.whmcs_service_traffic_records,
         name="whmcs-service-traffic-records"),
    # Restructure 1.1.4 (G13): the module POSTs each purchase/usage
    # record here (with expires_at) so it lands on the panel too.
    path("whmcs/traffic/records",
         w.whmcs_traffic_records_create,
         name="whmcs-traffic-records-create"),
]
