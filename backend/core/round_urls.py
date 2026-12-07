"""URL configuration for the 2026-11-29 round (NfSen/Cisco actions, service
groups, customers, email/site settings, identifier-only create).

Specific sub-paths are listed before the generic detail routes so nothing
is shadowed. The WHMCS SSO exchange lives in core.whmcs_urls
(POST /whmcs/sso) next to the other WHMCS-facing endpoints.
"""
from django.urls import path

from core import api_views_round as v

urlpatterns = [
    # settings (admin-only, settings.manage)
    path("settings", v.settings_general, name="round-settings-general"),
    path("settings/email", v.email_settings_get, name="round-email-settings-get"),
    path("settings/email/update", v.email_settings_put, name="round-email-settings-put"),
    path("settings/email/test", v.email_test, name="round-email-test"),
    path("settings/site", v.site_settings_get, name="round-site-settings-get"),
    path("settings/site/update", v.site_settings_put, name="round-site-settings-put"),
    # Default weather location (user, 2026-12-02): main admin only
    # (settings.manage), Tehran when nothing was ever set.
    path("settings/weather", v.weather_settings_get, name="round-weather-settings-get"),
    path("settings/weather/update", v.weather_settings_put, name="round-weather-settings-put"),
    # Multi-provider weather (user, 2026-12-02): system-level provider
    # + key (settings.manage), connection test, and the backend proxy
    # the background calls instead of a keyed provider in the browser.
    path("settings/weather/provider", v.weather_provider_view, name="round-weather-provider"),
    path("settings/weather/test", v.weather_test_view, name="round-weather-test"),
    path("weather/current", v.weather_current_view, name="round-weather-current"),
    # Public: the panel display name only (login page + browser title
    # need it before sign-in); no other setting is exposed here.
    path("settings/panel-name", v.panel_name_get, name="round-panel-name-get"),
    # sources: NfSen collectors + Cisco routers
    path("sources", v.sources_list, name="round-sources-list"),
    path("devices/routers", v.routers_list, name="round-routers-list"),
    path("devices/create", v.device_create, name="round-device-create"),
    path("devices/<str:device_id>/router-profile", v.router_profile_put,
         name="round-router-profile-put"),
    # service groups
    path("service-groups", v.service_groups_list, name="round-groups-list"),
    path("service-groups/create", v.service_group_create, name="round-group-create"),
    path("service-groups/<int:group_id>", v.service_group_detail, name="round-group-detail"),
    path("service-groups/<int:group_id>/update", v.service_group_update, name="round-group-update"),
    path("service-groups/<int:group_id>/delete", v.service_group_delete, name="round-group-delete"),
    path("service-groups/<int:group_id>/members", v.service_group_add_member,
         name="round-group-add-member"),
    path("service-groups/<int:group_id>/members/<str:service_id>",
         v.service_group_remove_member, name="round-group-remove-member"),
    # policy steps (ordered exhaustion actions)
    path("policies/<int:policy_id>/steps", v.policy_steps_list, name="round-policy-steps-list"),
    path("policies/<int:policy_id>/steps/create", v.policy_step_create,
         name="round-policy-step-create"),
    path("policies/<int:policy_id>/steps/<int:step_id>", v.policy_step_update,
         name="round-policy-step-update"),
    path("policies/<int:policy_id>/steps/<int:step_id>/delete", v.policy_step_delete,
         name="round-policy-step-delete"),
    # customers (read-only: WHMCS is the source of truth)
    path("customers", v.customers_list, name="round-customers-list"),
    path("customers/<int:customer_id>", v.customer_detail, name="round-customer-detail"),
    # effective exhaustion action + identifier-only create
    path("services/<str:service_id>/effective-action", v.service_effective_action,
         name="round-service-effective-action"),
    path("services/identifier", v.service_identifier_create,
         name="round-service-identifier-create"),
]
