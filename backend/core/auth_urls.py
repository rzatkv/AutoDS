from django.urls import path

from core import api_views_auth as v

urlpatterns = [
    # auth
    path("auth/login", v.login, name="auth-login"),
    path("auth/social-config", v.social_config, name="auth-social-config"),
    path("auth/captcha/config", v.captcha_config, name="auth-captcha-config"),
    path("auth/captcha/challenge", v.captcha_challenge, name="auth-captcha-challenge"),
    path("auth/social/telegram", v.social_telegram, name="auth-social-telegram"),
    path("auth/social/google", v.social_google, name="auth-social-google"),
    path("auth/logout", v.logout, name="auth-logout"),
    path("auth/refresh", v.refresh, name="auth-refresh"),
    # active sessions (round 18, Telegram-style) — admin routes first
    # so "admin" is never captured as a <session_key>
    path("auth/sessions", v.sessions_list, name="auth-sessions-list"),
    path("auth/sessions/terminate-others", v.sessions_terminate_others, name="auth-sessions-terminate-others"),
    path("auth/sessions/admin", v.sessions_admin_list, name="auth-sessions-admin-list"),
    path("auth/sessions/admin/terminate-user", v.sessions_admin_terminate_user, name="auth-sessions-admin-terminate-user"),
    path("auth/sessions/admin/<str:session_key>", v.session_admin_terminate, name="auth-sessions-admin-terminate"),
    path("auth/sessions/<str:session_key>", v.session_terminate, name="auth-sessions-terminate"),
    path("auth/change-password", v.change_password, name="auth-change-password"),
    path("auth/password/forgot", v.password_forgot, name="auth-password-forgot"),
    path("auth/password/reset", v.password_reset, name="auth-password-reset"),
    path("auth/security/settings", v.security_settings_get, name="auth-security-settings-get"),
    path("auth/security/settings/update", v.security_settings_put, name="auth-security-settings-put"),
    path("auth/security/bans", v.security_bans_list, name="auth-security-bans-list"),
    path("auth/security/bans/unban", v.security_bans_unban, name="auth-security-bans-unban"),
    path("auth/me", v.me, name="auth-me"),
    # 2FA
    path("auth/2fa/setup", v.twofa_setup, name="auth-2fa-setup"),
    path("auth/2fa/verify", v.twofa_verify, name="auth-2fa-verify"),
    path("auth/2fa/disable", v.twofa_disable, name="auth-2fa-disable"),
    path("auth/2fa/recovery-codes/regenerate", v.twofa_recovery_regenerate, name="auth-2fa-recovery-regenerate"),
    path("auth/2fa/login-verify", v.twofa_login_verify, name="auth-2fa-login-verify"),
    # admin management (Super Admin)
    path("admins", v.admins_list, name="admins-list"),
    path("admins/create", v.admins_create, name="admins-create"),
    path("admins/<int:admin_id>", v.admin_detail, name="admins-detail"),
    path("admins/<int:admin_id>/update", v.admin_update, name="admins-update"),
    path("admins/<int:admin_id>/activate", v.admin_activate, name="admins-activate"),
    path("admins/<int:admin_id>/deactivate", v.admin_deactivate, name="admins-deactivate"),
]
