"""URL configuration for the 2026-11-30 combined round (new systems).

Mounted under /api/v1/ after round_urls (see autods_project/urls.py).
"""
from django.urls import path

from core import api_views_new as v

urlpatterns = [
    # §4 sent-notification log
    path("notifications/sent", v.notifications_sent, name="round2-notifications-sent"),
    # §5 merged activity history (old /audit-logs + /system-logs keep working)
    path("activity-log", v.activity_log_view, name="round2-activity-log"),
    # §9 device / NfSen-source shell lookup
    path("devices/<str:device_id>/shells", v.device_shells, name="round2-device-shells"),
    path("nfsen-sources/<str:source_id>/shells", v.nfsen_source_shells,
         name="round2-nfsen-shells"),
    # §11 roles & permissions
    path("roles", v.roles_list_view, name="round2-roles-list"),
    path("roles/create", v.role_create_view, name="round2-role-create"),
    path("roles/<int:role_id>", v.role_detail_view, name="round2-role-detail"),
    path("roles/<int:role_id>/delete", v.role_delete_view, name="round2-role-delete"),
    path("permissions", v.permissions_list_view, name="round2-permissions-list"),
    # §12 integration settings (admin-only)
    path("settings/telegram", v.telegram_settings_get, name="round2-telegram-get"),
    path("settings/telegram/update", v.telegram_settings_put, name="round2-telegram-put"),
    path("settings/sms", v.sms_settings_get, name="round2-sms-get"),
    path("settings/sms/update", v.sms_settings_put, name="round2-sms-put"),
    path("settings/webhooks", v.webhook_settings_get, name="round2-webhooks-get"),
    path("settings/webhooks/update", v.webhook_settings_put, name="round2-webhooks-put"),
    path("settings/social-login", v.social_login_settings_get, name="round2-social-get"),
    path("settings/social-login/update", v.social_login_settings_put, name="round2-social-put"),
    path("settings/captcha", v.captcha_settings_get, name="round2-captcha-get"),
    path("settings/captcha/update", v.captcha_settings_put, name="round2-captcha-put"),
    # Widget row cap (user, 2026-11-30): dashboard list rows before scrolling
    path("settings/widgets", v.widget_settings_get, name="round2-widgets-get"),
    path("settings/widgets/update", v.widget_settings_put, name="round2-widgets-put"),
    # §13 stored languages
    path("languages", v.languages_list_view, name="round2-languages-list"),
    path("languages/create", v.language_create_view, name="round2-language-create"),
    path("languages/<str:code>", v.language_detail_view, name="round2-language-detail"),
    # §17 per-admin theme preferences
    path("users/me/preferences", v.my_preferences, name="round2-my-preferences"),
    # §18 connected accounts (locally stored)
    path("users/me/connected-accounts", v.my_connected_accounts,
         name="round2-my-connected-accounts"),
    path("users/me/connected-accounts/<str:provider>/link",
         v.link_connected_account_view, name="round2-link-account"),
    path("users/me/connected-accounts/<str:provider>",
         v.unlink_connected_account_view, name="round2-unlink-account"),
]
