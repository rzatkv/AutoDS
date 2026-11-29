from django.urls import path

from core import api_views_auth as v

urlpatterns = [
    # auth
    path("auth/login", v.login, name="auth-login"),
    path("auth/logout", v.logout, name="auth-logout"),
    path("auth/refresh", v.refresh, name="auth-refresh"),
    path("auth/change-password", v.change_password, name="auth-change-password"),
    path("auth/me", v.me, name="auth-me"),
    # 2FA
    path("auth/2fa/setup", v.twofa_setup, name="auth-2fa-setup"),
    path("auth/2fa/verify", v.twofa_verify, name="auth-2fa-verify"),
    path("auth/2fa/disable", v.twofa_disable, name="auth-2fa-disable"),
    path("auth/2fa/login-verify", v.twofa_login_verify, name="auth-2fa-login-verify"),
    # admin management (Super Admin)
    path("admins", v.admins_list, name="admins-list"),
    path("admins/create", v.admins_create, name="admins-create"),
    path("admins/<int:admin_id>", v.admin_detail, name="admins-detail"),
    path("admins/<int:admin_id>/update", v.admin_update, name="admins-update"),
    path("admins/<int:admin_id>/activate", v.admin_activate, name="admins-activate"),
    path("admins/<int:admin_id>/deactivate", v.admin_deactivate, name="admins-deactivate"),
]
