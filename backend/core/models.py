"""Authentication model for AutoDS administrators.

`Admin` is the AUTH_USER_MODEL. It maps onto the existing `admins` table defined in
database/migrations/0001_initial_schema.sql. It adds no columns and no tables; the
schema diff test checks that the mapping stays exact.

Login, TOTP 2FA and lockout are implemented in a later step. This file only defines
the model and its credential helpers.
"""
from django.db import models

from core.dbtypes import RawField
from core.mixins import AdminMixin


class Admin(AdminMixin):
    """Administrator. Table `admins`. Columns, constraints and indexes come from the DDL."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    uuid = models.BinaryField(max_length=16, db_column="uuid", editable=False)
    username = models.CharField(max_length=64, unique=True, db_column="username")
    email = models.CharField(max_length=190, unique=True, db_column="email")
    full_name = models.CharField(max_length=120, db_column="full_name")
    password_hash = models.CharField(max_length=255, db_column="password_hash")
    totp_secret_enc = models.BinaryField(max_length=512, null=True, blank=True, db_column="totp_secret_enc")
    totp_enabled = models.BooleanField(default=False, db_column="totp_enabled")
    is_active = models.BooleanField(default=True, db_column="is_active")
    last_login_at = models.DateTimeField(null=True, blank=True, db_column="last_login_at")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")
    deleted_at = models.DateTimeField(null=True, blank=True, db_column="deleted_at")

    class Meta:
        db_table = "admins"
        managed = True
        verbose_name = "administrator"
        verbose_name_plural = "administrators"
        indexes = [models.Index(fields=["is_active", "deleted_at"], name="ix_admins_active")]


class SecuritySettings(models.Model):
    """Singleton row (id=1): the brute-force policy, admin-configurable in
    Settings. Seeded from AUTODS_LOGIN_MAX_FAILURES /
    AUTODS_LOGIN_LOCK_SECONDS the first time it is read."""

    id = models.SmallIntegerField(primary_key=True, db_column="id")
    max_failures = models.SmallIntegerField(default=5, db_column="max_failures")
    lock_minutes = models.SmallIntegerField(default=15, db_column="lock_minutes")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")
    updated_by_id = models.BigIntegerField(null=True, blank=True, db_column="updated_by_id")

    class Meta:
        db_table = "security_settings"
        managed = True


class IpBan(models.Model):
    """Banned IP: automatic (brute-force threshold reached) or manual.
    banned_until is absolute; expired rows are ignored and pruned on read."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    ip = models.CharField(max_length=45, unique=True, db_column="ip")
    banned_until = models.DateTimeField(db_column="banned_until")
    reason = models.CharField(max_length=40, db_column="reason")
    identifier = models.CharField(max_length=64, null=True, blank=True, db_column="identifier")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    created_by_id = models.BigIntegerField(null=True, blank=True, db_column="created_by_id")

    class Meta:
        db_table = "ip_bans"
        managed = True
        indexes = [models.Index(fields=["banned_until"], name="ix_ip_bans_until")]


class PasswordResetToken(models.Model):
    """Single-use expiring password-reset token. Only the SHA-256 hash is
    stored — the raw token is never persisted, logged or returned."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    admin = models.ForeignKey(Admin, on_delete=models.CASCADE, db_column="admin_id", related_name="password_reset_tokens")
    token_hash = models.CharField(max_length=64, unique=True, db_column="token_hash")
    expires_at = models.DateTimeField(db_column="expires_at")
    used_at = models.DateTimeField(null=True, blank=True, db_column="used_at")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")

    class Meta:
        db_table = "password_reset_tokens"
        managed = True
        indexes = [models.Index(fields=["token_hash"], name="ix_pwreset_hash")]


class EmailSettings(models.Model):
    """Singleton row (id=1): the SMTP channel for password-reset mail and
    the Email notification channel. Empty smtp_host means "not configured":
    reset links have no delivery path and notifications stay pending.
    The password is AES-256-GCM encrypted at rest
    (core.crypto, same envelope as the TOTP secret) and is never returned
    by the API, never logged, and never appears in audit payloads."""

    id = models.SmallIntegerField(primary_key=True, db_column="id")
    smtp_host = models.CharField(max_length=255, default="", db_column="smtp_host")
    smtp_port = models.SmallIntegerField(default=587, db_column="smtp_port")
    smtp_username = models.CharField(max_length=255, default="", db_column="smtp_username")
    smtp_password_enc = models.BinaryField(max_length=512, null=True, blank=True, db_column="smtp_password_enc")
    from_address = models.CharField(max_length=190, default="", db_column="from_address")
    from_name = models.CharField(max_length=120, default="", db_column="from_name")
    use_tls = models.BooleanField(default=True, db_column="use_tls")
    use_ssl = models.BooleanField(default=False, db_column="use_ssl")
    timeout_seconds = models.SmallIntegerField(default=30, db_column="timeout_seconds")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")
    updated_by_id = models.BigIntegerField(null=True, blank=True, db_column="updated_by_id")

    class Meta:
        db_table = "email_settings"
        managed = True


class SiteSettings(models.Model):
    """Singleton row (id=1): the public panel domain / base URL. Absolute
    links the panel sends to itself (password-reset mail, notification
    links) are built from panel_domain; empty means "derive from the
    request host". Stored without a
    trailing slash; only http(s) URLs with a host are accepted."""

    id = models.SmallIntegerField(primary_key=True, db_column="id")
    panel_domain = models.CharField(max_length=255, default="", db_column="panel_domain")
    # Customisable panel display name (round 3, 2026-12-01): shown in the
    # header/sidebar brand, login page, About page and browser title, in
    # the UI language. Empty means "use the built-in default" (fa
    # «سامانه پایش ترافیک AutoDS», en "AutoDS Traffic Monitoring System").
    panel_name_fa = models.CharField(max_length=190, default="", db_column="panel_name_fa")
    panel_name_en = models.CharField(max_length=190, default="", db_column="panel_name_en")
    # Default weather location (user, 2026-12-02): the main admin's
    # default city + country for the seasonal/live-weather background,
    # used by admins who picked none of their own. Tehran is the
    # default when no city is set anywhere, so the fields default to
    # Tehran rather than empty.
    weather_city = models.CharField(max_length=190, default="Tehran", db_column="weather_city")
    weather_country = models.CharField(max_length=190, default="Iran", db_column="weather_country")
    weather_latitude = models.FloatField(default=35.6892, db_column="weather_latitude")
    weather_longitude = models.FloatField(default=51.389, db_column="weather_longitude")
    # Multi-provider weather (user, 2026-12-02): the system-level
    # provider + API key for the seasonal/live-weather background.
    # The key is AES-256-GCM encrypted at rest (core.crypto, same
    # pattern as the SMTP password) and NEVER returned in full — the
    # API only ever exposes has_key + the last-4 hint.
    weather_provider = models.CharField(max_length=20, default="open-meteo", db_column="weather_provider")
    weather_api_key_enc = models.BinaryField(max_length=512, null=True, blank=True, db_column="weather_api_key_enc")
    # Animation settings — DORMANT since 2026-12-07 (user order): the
    # animation settings were removed from the API entirely (the
    # accent cycle is fixed and always-on, frontend-only). These
    # columns stay in the DB unwired; nothing reads or writes them.
    animation_scope = models.CharField(max_length=10, default="global", db_column="animation_scope")
    animation_parts_global = models.JSONField(default=dict, db_column="animation_parts_global")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")
    updated_by_id = models.BigIntegerField(null=True, blank=True, db_column="updated_by_id")

    class Meta:
        db_table = "site_settings"
        managed = True


class ServiceGroup(models.Model):
    """A group of services sharing one exhaustion action set. The group's
    default policy is the fallback for member services that have no
    per-service action of their own (see core.services_groups
    .effective_exhaustion_action). Soft-deleted via deleted_at; name stays unique."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    name = models.CharField(max_length=100, unique=True, db_column="name")
    description = models.CharField(max_length=500, default="", db_column="description")
    # Round 3 (2026-12-01, traffic basis cascade): the group's explicit
    # basis for member services that inherit from it — 'download' /
    # 'upload' / 'both'. Default 'both'.
    traffic_basis = models.CharField(
        max_length=8, db_column="traffic_basis", default="both",
        choices=[("download", "download"), ("upload", "upload"), ("both", "both")],
    )
    default_policy = models.ForeignKey(
        "NetworkPolicies", on_delete=models.SET_NULL, null=True, blank=True,
        db_column="default_policy_id", related_name="service_groups",
    )
    is_active = models.BooleanField(default=True, db_column="is_active")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")
    deleted_at = models.DateTimeField(null=True, blank=True, db_column="deleted_at")

    class Meta:
        db_table = "service_groups"
        managed = True
        indexes = [models.Index(fields=["is_active", "deleted_at"], name="ix_svcgroups_active")]


class ServiceGroupMember(models.Model):
    """Membership of one service in one group. A service belongs to at
    most one group at a time in the panel (enforced by the service layer:
    adding to a group removes it from any other group)."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    group = models.ForeignKey(
        ServiceGroup, on_delete=models.CASCADE,
        db_column="group_id", related_name="members",
    )
    service = models.ForeignKey(
        "Services", on_delete=models.CASCADE,
        db_column="service_id", related_name="group_memberships",
    )
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")

    class Meta:
        db_table = "service_group_members"
        managed = True
        constraints = [
            models.UniqueConstraint(fields=["group", "service"], name="uq_svcgroup_member"),
        ]
        indexes = [models.Index(fields=["service"], name="ix_svcgroup_member_svc")]


class PolicyStep(models.Model):
    """One ordered step of a policy's exhaustion action list. A policy
    runs its active steps in (step_order, id) order when a service's
    traffic runs out: suspend, notify via a channel, run a shell (a
    command-template version on a device), or throttle. The step's
    params carry extras such as a throttle rate."""

    STEP_KINDS = ("suspend", "notify", "shell", "throttle")

    id = models.BigAutoField(primary_key=True, db_column="id")
    policy = models.ForeignKey(
        "NetworkPolicies", on_delete=models.CASCADE,
        db_column="policy_id", related_name="steps",
    )
    step_order = models.SmallIntegerField(default=1, db_column="step_order")
    kind = RawField(
        "enum('suspend','notify','shell','throttle')",
        choices=[(k, k) for k in STEP_KINDS], max_length=10, db_column="kind",
    )
    channel = models.CharField(max_length=20, null=True, blank=True, db_column="channel")
    template_version = models.ForeignKey(
        "CommandTemplateVersions", on_delete=models.SET_NULL, null=True, blank=True,
        db_column="template_version_id", related_name="policy_steps",
    )
    params = models.JSONField(null=True, blank=True, db_column="params")
    is_active = models.BooleanField(default=True, db_column="is_active")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")

    class Meta:
        db_table = "policy_steps"
        managed = True
        indexes = [models.Index(fields=["policy", "step_order"], name="ix_policystep_order")]


# Device OS families the system genuinely supports (round 17).
# Exactly one: 'cisco_ios' — generic Cisco IOS / IOS-XE. Grounded in:
#   * database/migrations/0001_initial_schema.sql:363
#     CONSTRAINT ck_devices_type CHECK (device_type IN ('cisco_ios'))
#     and :525 ck_command_templates_type (same single value);
#   * docs/06-network-command-templates.md ("Generic Cisco IOS / IOS-XE",
#     device type `cisco_ios`);
#   * core.services_round: device create hard-codes 'cisco_ios' and router
#     profiles refuse any other device_type.
# Do NOT add a family here without templates, docs and a live-device
# verification for it. `role` (router / switch / firewall / ilo /
# monitor) is the device's category — a SEPARATE column, never a
# device_type value (the pre-0015 bug stored roles in device_type and
# silently broke template matching for the edited device).
DEVICE_TYPES = ("cisco_ios",)


class RouterProfile(models.Model):
    """NetFlow / SSH connection reference for one Cisco router (a Devices
    row with device_type 'cisco_ios'). Reference data only: model,
    NetFlow export settings and the SSH credential *reference* (a vault
    label, never a secret). AutoDS never opens SSH from this model —
    execution is dry-run only (see core.phase3_services)."""

    NETFLOW_VERSIONS = ("v5", "v9", "ipfix")

    id = models.BigAutoField(primary_key=True, db_column="id")
    device = models.OneToOneField(
        "Devices", on_delete=models.CASCADE,
        db_column="device_id", related_name="router_profile",
    )
    model = models.CharField(max_length=100, default="", db_column="model")
    netflow_version = RawField(
        "enum('v5','v9','ipfix')",
        choices=[(v, v) for v in NETFLOW_VERSIONS], max_length=10,
        default="v9", db_column="netflow_version",
    )
    export_destination = models.CharField(max_length=255, default="", db_column="export_destination")
    sampling_rate = RawField("int", default=1, db_column="sampling_rate")
    ssh_username_ref = models.CharField(max_length=120, default="", db_column="ssh_username_ref")
    ssh_key_ref = models.CharField(max_length=120, default="", db_column="ssh_key_ref")
    notes = models.CharField(max_length=500, default="", db_column="notes")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")

    class Meta:
        db_table = "router_profiles"
        managed = True


class NotificationDelivery(models.Model):
    """One actually-sent notification (§4 of the 2026-11-30 combined round).

    Written by the notification dispatch path (see
    ``core.services_new.record_notification_delivery``) whenever a
    notification really goes out to a service's owner. Deactivated rows
    (``is_active=False``) never appear in the sent-log endpoint. The
    ``Notifications`` table (models_generated) is the in-panel inbox and is
    untouched — this is the sent/delivery log, not the inbox."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    service = models.ForeignKey(
        "Services", on_delete=models.CASCADE,
        db_column="service_id", related_name="notification_deliveries",
    )
    customer = models.ForeignKey(
        "Customers", on_delete=models.SET_NULL, null=True, blank=True,
        db_column="customer_id", related_name="notification_deliveries",
    )
    channel = models.CharField(max_length=20, db_column="channel")  # email|sms
    title = models.CharField(max_length=200, default="", db_column="title")
    status = models.CharField(max_length=20, default="sent", db_column="status")
    is_active = models.BooleanField(default=True, db_column="is_active")
    sent_at = models.DateTimeField(auto_now_add=True, db_column="sent_at")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")

    class Meta:
        db_table = "notification_deliveries"
        managed = True
        indexes = [
            models.Index(fields=["service", "sent_at"], name="ix_notifdeliv_svc"),
            models.Index(fields=["channel", "sent_at"], name="ix_notifdeliv_chan"),
        ]


class AdminPreference(models.Model):
    """Per-admin theme preference (§17) + calendar system (header calendar
    popover, user 2026-11-30) + weather location (seasonal/live-weather
    background, user 2026-12-02): the server-side persistence the frontend
    calls on login and on theme/calendar/city change. One row per admin.
    An empty weather_city means "no city of their own" — the background
    falls back to the Settings default, then Tehran."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    admin = models.OneToOneField(
        Admin, on_delete=models.CASCADE,
        db_column="admin_id", related_name="theme_preference",
    )
    theme_mode = models.CharField(max_length=10, default="auto", db_column="theme_mode")
    theme_preset = models.CharField(max_length=40, default="default", db_column="theme_preset")
    theme_custom = models.JSONField(default=dict, db_column="theme_custom")
    calendar_system = models.CharField(
        max_length=10, default="jalali", db_column="calendar_system")
    # Animation settings — DORMANT since 2026-12-07 (user order, see
    # SiteSettings): removed from the API; nothing reads or writes
    # this column.
    animation_parts = models.JSONField(default=dict, db_column="animation_parts")
    weather_city = models.CharField(max_length=190, default="", db_column="weather_city")
    weather_country = models.CharField(max_length=190, default="", db_column="weather_country")
    weather_latitude = models.FloatField(null=True, blank=True, db_column="weather_latitude")
    weather_longitude = models.FloatField(null=True, blank=True, db_column="weather_longitude")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")

    class Meta:
        db_table = "admin_preferences"
        managed = True


class ConnectedAccount(models.Model):
    """A linked social account for one admin (§18). Locally stored in this
    round: only the provider, a display handle and the link time are
    stored — no real OAuth flow, no tokens."""

    PROVIDERS = ("telegram", "google")

    id = models.BigAutoField(primary_key=True, db_column="id")
    admin = models.ForeignKey(
        Admin, on_delete=models.CASCADE,
        db_column="admin_id", related_name="connected_accounts",
    )
    provider = models.CharField(max_length=20, db_column="provider")
    handle = models.CharField(max_length=190, default="", db_column="handle")
    linked_at = models.DateTimeField(auto_now_add=True, db_column="linked_at")

    class Meta:
        db_table = "connected_accounts"
        managed = True
        constraints = [
            models.UniqueConstraint(fields=["admin", "provider"], name="uq_connacct_admin_provider"),
        ]


class StoredLanguage(models.Model):
    """A server-side managed language (§13): code, name, direction and the
    translation-key dict. Seeded with fa + en from the frontend i18n on
    first read (see core.services_new.seed_languages)."""

    code = models.CharField(max_length=10, primary_key=True, db_column="code")
    name = models.CharField(max_length=80, db_column="name")
    direction = models.CharField(max_length=3, default="ltr", db_column="direction")
    strings = models.JSONField(default=dict, db_column="strings")
    is_active = models.BooleanField(default=True, db_column="is_active")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")

    class Meta:
        db_table = "stored_languages"
        managed = True


class _SecretSingleton(models.Model):
    """Shared base for the §12 integration settings singletons (id=1).
    Secret values are AES-256-GCM encrypted at rest (core.crypto) and are
    NEVER returned by any GET endpoint — only a ``*_configured`` flag."""

    id = models.SmallIntegerField(primary_key=True, db_column="id")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")
    updated_by_id = models.BigIntegerField(null=True, blank=True, db_column="updated_by_id")

    class Meta:
        abstract = True


class TelegramSettings(_SecretSingleton):
    """Telegram system settings (§12): bot token (encrypted) + chat id."""

    bot_token_enc = models.BinaryField(max_length=512, null=True, blank=True, db_column="bot_token_enc")
    chat_id = models.CharField(max_length=64, default="", db_column="chat_id")
    enabled = models.BooleanField(default=False, db_column="enabled")

    class Meta:
        db_table = "telegram_settings"
        managed = True


class SmsSettings(_SecretSingleton):
    """SMS system settings (§12): provider + API key (encrypted)."""

    provider = models.CharField(max_length=40, default="", db_column="provider")
    api_key_enc = models.BinaryField(max_length=512, null=True, blank=True, db_column="api_key_enc")
    sender = models.CharField(max_length=40, default="", db_column="sender")
    enabled = models.BooleanField(default=False, db_column="enabled")

    class Meta:
        db_table = "sms_settings"
        managed = True


class WebhookSettings(_SecretSingleton):
    """Webhook settings (§12): URL + subscribed events + secret (encrypted)."""

    url = models.CharField(max_length=500, default="", db_column="url")
    events = models.JSONField(default=list, db_column="events")
    secret_enc = models.BinaryField(max_length=512, null=True, blank=True, db_column="secret_enc")
    enabled = models.BooleanField(default=False, db_column="enabled")
    # Added 2026-11-30 round 3 (§9 item 17): inbound direction — a secret
    # (encrypted, never returned) + the accepted event list. The inbound
    # receiving endpoint is POST /api/v1/webhooks/inbound.
    inbound_enabled = models.BooleanField(default=False, db_column="inbound_enabled")
    inbound_secret_enc = models.BinaryField(max_length=512, null=True, blank=True, db_column="inbound_secret_enc")
    inbound_events = models.JSONField(default=list, db_column="inbound_events")

    class Meta:
        db_table = "webhook_settings"
        managed = True


class SocialLoginSettings(_SecretSingleton):
    """Telegram + Google login settings (§12). Secrets encrypted, never returned."""

    telegram_enabled = models.BooleanField(default=False, db_column="telegram_enabled")
    telegram_bot_username = models.CharField(max_length=64, default="", db_column="telegram_bot_username")
    telegram_bot_token_enc = models.BinaryField(max_length=512, null=True, blank=True, db_column="telegram_bot_token_enc")
    google_enabled = models.BooleanField(default=False, db_column="google_enabled")
    google_client_id = models.CharField(max_length=190, default="", db_column="google_client_id")
    google_client_secret_enc = models.BinaryField(max_length=512, null=True, blank=True, db_column="google_client_secret_enc")

    class Meta:
        db_table = "social_login_settings"
        managed = True


def _default_captcha_models():
    return ["math", "text", "reverse"]


class CaptchaSettings(_SecretSingleton):
    """Captcha settings (§12): custom captcha models +
    reCAPTCHA v2/v3 keys + enable flag. Default ON with the custom
    (offline, no-keys) captcha, so the login page shows a challenge;
    the admin can turn it off in Settings → Captcha."""

    enabled = models.BooleanField(default=True, db_column="enabled")
    provider = models.CharField(max_length=20, default="custom", db_column="provider")
    recaptcha_site_key = models.CharField(max_length=190, default="", db_column="recaptcha_site_key")
    recaptcha_secret_enc = models.BinaryField(max_length=512, null=True, blank=True, db_column="recaptcha_secret_enc")
    custom_models = models.JSONField(default=_default_captcha_models, db_column="custom_models")

    class Meta:
        db_table = "captcha_settings"
        managed = True


class WidgetSettings(_SecretSingleton):
    """Dashboard widget settings (user, 2026-11-30): how many rows list
    widgets show before scrolling inside. No secrets — plain integer,
    default 5, clamped to 1..20 by the serializer and the service."""

    rows_visible = models.SmallIntegerField(default=5, db_column="rows_visible")

    class Meta:
        db_table = "widget_settings"
        managed = True


# ---------------------------------------------------------------------------
# Round 3 (2026-11-30): dashboard/widgets/menus/WHMCS module rework (§9)
# + webhook/NfSen sync cycles (§9 items 16–17).
# ---------------------------------------------------------------------------

# Widget ids on the dashboard (brief §2: exactly these six).
DASHBOARD_WIDGET_IDS = (
    "service-status", "recent-customers", "high-usage",
    "active-devices", "last-packages", "hourly-traffic",
)

# Outbound webhook events (brief §9 item 17).
OUTBOUND_WEBHOOK_EVENTS = (
    "usage.push", "service.created", "service.suspended",
    "service.terminated", "traffic.purchased",
)

# Inbound webhook events accepted from WHMCS (brief §9 item 17).
INBOUND_WEBHOOK_EVENTS = (
    "service.purchased", "service.cancelled", "service.suspended",
    "client.updated",
)

# Module-log categories (brief §9.15 + item 16: "webhook" added).
MODULE_LOG_CATEGORIES = (
    "purchases", "usage", "shape", "wallet", "actions", "errors", "webhook",
)

# Service status values exposed across the API (brief §5/§9.6). The DB
# enum (pending/active/suspended/terminated/action_failed) is mapped by
# core.services_round3.api_service_status; 'suspended' -> 'inactive'.
API_SERVICE_STATUSES = (
    "active", "inactive", "activating", "limited", "not_renewed",
    "expired", "deleted",
)


class DashboardLayout(models.Model):
    """Per-admin dashboard widget layout (brief §2): drag order, sizes
    and collapsed state, persisted server-side keyed by admin."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    admin = models.OneToOneField(
        Admin, on_delete=models.CASCADE,
        db_column="admin_id", related_name="dashboard_layout",
    )
    order = models.JSONField(default=list, db_column="order_json")
    sizes = models.JSONField(default=dict, db_column="sizes_json")
    collapsed = models.JSONField(default=dict, db_column="collapsed_json")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")

    class Meta:
        db_table = "dashboard_layouts"
        managed = True


class DeviceActionShell(models.Model):
    """The shell (command) for one action on one device (brief §4): each
    device's per-action shell is viewable, editable, deletable, addable."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    device = models.ForeignKey(
        "Devices", on_delete=models.CASCADE,
        db_column="device_id", related_name="action_shells",
    )
    action = models.CharField(max_length=40, db_column="action")
    action_type = models.CharField(max_length=40, db_column="action_type")
    shell = models.TextField(db_column="shell")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")

    class Meta:
        db_table = "device_action_shells"
        managed = True
        constraints = [
            models.UniqueConstraint(
                fields=["device", "action"], name="uq_device_shell_action"),
        ]
        indexes = [models.Index(fields=["device"], name="ix_devshell_device")]


class TrafficPackage(models.Model):
    """A traffic package defined by the admin on the WHMCS module admin
    page (brief §9.10–12). Packages carry traffic volume only — no
    price: money lives ONLY in the WHMCS module, never in the panel."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    name = models.CharField(max_length=120, db_column="name")
    traffic_bytes = models.BigIntegerField(db_column="traffic_bytes")
    active = models.BooleanField(default=True, db_column="active")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")

    class Meta:
        db_table = "traffic_packages"
        managed = True


class WhmcsModuleSettings(models.Model):
    """Singleton row (id=1): the WHMCS addon admin page settings (brief
    §9.12–13). Money (currency/VAT) lives ONLY in the WHMCS module —
    this row keeps only the customer-visibility toggles."""

    id = models.SmallIntegerField(primary_key=True, db_column="id")
    # Added 2026-11-30 round 3 (§9 item 18): customer-visibility toggles.
    # All default ON; the admin toggles them off to hide the matching
    # customer-facing section (enforced server-side, not just in the UI).
    show_usage_graph = models.BooleanField(default=True, db_column="show_usage_graph")
    show_usage_log = models.BooleanField(default=True, db_column="show_usage_log")
    show_purchase_log = models.BooleanField(default=True, db_column="show_purchase_log")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")
    updated_by_id = models.BigIntegerField(null=True, blank=True, db_column="updated_by_id")

    class Meta:
        db_table = "whmcs_module_settings"
        managed = True


class ModuleLog(models.Model):
    """One WHMCS module event (brief §9.15 + item 16): every module event
    is logged with a category, filterable by the admin."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    category = models.CharField(max_length=20, db_column="category")
    message = models.CharField(max_length=500, db_column="message")
    service = models.ForeignKey(
        "Services", on_delete=models.SET_NULL, null=True, blank=True,
        db_column="service_id", related_name="module_logs",
    )
    service_public_id = models.CharField(max_length=24, default="", db_column="service_public_id")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")

    class Meta:
        db_table = "module_logs"
        managed = True
        indexes = [
            models.Index(fields=["category", "created_at"], name="ix_modlog_cat"),
            models.Index(fields=["service"], name="ix_modlog_svc"),
        ]


class TrafficRecord(models.Model):
    """EVERY traffic movement is recorded (brief §9.14): every purchase
    and every usage ingestion creates a row. Records carry traffic
    volume only — no money: amounts live ONLY in the WHMCS module."""

    KIND_CHOICES = (("purchase", "purchase"), ("usage", "usage"))

    id = models.BigAutoField(primary_key=True, db_column="id")
    service = models.ForeignKey(
        "Services", on_delete=models.CASCADE,
        db_column="service_id", related_name="traffic_records",
    )
    package = models.ForeignKey(
        TrafficPackage, on_delete=models.SET_NULL, null=True, blank=True,
        db_column="package_id", related_name="traffic_records",
    )
    bytes = models.BigIntegerField(default=0, db_column="bytes")
    kind = models.CharField(max_length=10, db_column="kind")
    # Restructure 1.1.4 (G13): when this record's traffic expires.
    # NULL = no expiry recorded (a "period" package whose period end
    # was unknown when the purchase was stored, or a usage row) — it
    # still counts as unexpired; the module displays it as "نامشخص".
    expires_at = models.DateTimeField(null=True, blank=True, db_column="expires_at")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    # Restructure 1.1.4 (G13): when this record's traffic expires.
    # NULL = no expiry recorded (a "period" package whose period end
    # was unknown when the purchase was stored, or a usage row) — it
    # still counts as unexpired; the module displays it as "نامشخص".
    expires_at = models.DateTimeField(null=True, blank=True, db_column="expires_at")

    class Meta:
        db_table = "traffic_records"
        managed = True
        indexes = [
            models.Index(fields=["service", "created_at"], name="ix_trafrec_svc"),
            models.Index(fields=["kind", "created_at"], name="ix_trafrec_kind"),
        ]


class ActionLog(models.Model):
    """Log of executed actions (brief §4): one row per action run, incl.
    Shape applications from the WHMCS shape-check."""

    id = models.BigAutoField(primary_key=True, db_column="id")
    action = models.CharField(max_length=40, db_column="action")
    device = models.CharField(max_length=100, default="", db_column="device")
    service = models.ForeignKey(
        "Services", on_delete=models.SET_NULL, null=True, blank=True,
        db_column="service_id", related_name="action_logs",
    )
    service_public_id = models.CharField(max_length=24, default="", db_column="service_public_id")
    status = models.CharField(max_length=20, default="succeeded", db_column="status")
    detail = models.CharField(max_length=500, default="", db_column="detail")
    executed_at = models.DateTimeField(auto_now_add=True, db_column="executed_at")

    class Meta:
        db_table = "action_logs"
        managed = True
        indexes = [
            models.Index(fields=["service", "executed_at"], name="ix_actlog_svc"),
            models.Index(fields=["action", "executed_at"], name="ix_actlog_action"),
        ]


class SyncSettings(models.Model):
    """Singleton row (id=1): the sync-interval setting (brief §9 item 16)
    + the last-run timestamps the 1-minute beat ticker uses to decide
    whether a cycle is due. interval_minutes is 1..60, default 5."""

    id = models.SmallIntegerField(primary_key=True, db_column="id")
    interval_minutes = models.SmallIntegerField(default=5, db_column="interval_minutes")
    last_webhook_at = models.DateTimeField(null=True, blank=True, db_column="last_webhook_at")
    last_pull_at = models.DateTimeField(null=True, blank=True, db_column="last_pull_at")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")
    updated_by_id = models.BigIntegerField(null=True, blank=True, db_column="updated_by_id")

    class Meta:
        db_table = "sync_settings"
        managed = True


class WebhookDelivery(models.Model):
    """Delivery log for webhooks in BOTH directions (brief §9 item 17d):
    every outbound dispatch (incl. the 5-minute usage push) and every
    inbound receipt writes a row."""

    DIRECTION_CHOICES = (("outbound", "outbound"), ("inbound", "inbound"))
    STATUS_CHOICES = (
        ("delivered", "delivered"), ("failed", "failed"),
        ("pending", "pending"),
    )

    id = models.BigAutoField(primary_key=True, db_column="id")
    direction = models.CharField(max_length=10, db_column="direction")
    event = models.CharField(max_length=60, db_column="event")
    target_or_source = models.CharField(max_length=500, default="", db_column="target_or_source")
    status = models.CharField(max_length=10, default="pending", db_column="status")
    attempts = models.SmallIntegerField(default=0, db_column="attempts")
    response_status = models.IntegerField(null=True, blank=True, db_column="response_status")
    error = models.CharField(max_length=500, null=True, blank=True, db_column="error")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    delivered_at = models.DateTimeField(null=True, blank=True, db_column="delivered_at")

    class Meta:
        db_table = "webhook_deliveries"
        managed = True
        indexes = [
            models.Index(fields=["direction", "created_at"], name="ix_whdeliv_dir"),
            models.Index(fields=["event", "created_at"], name="ix_whdeliv_event"),
            models.Index(fields=["status", "created_at"], name="ix_whdeliv_status"),
        ]


# Register every generated table model with the core app, so migrations see all 46 tables.
from core import models_generated  # noqa: E402,F401
