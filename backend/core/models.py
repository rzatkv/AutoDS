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
    reset links keep the demo surfacing / notification-only behaviour and
    notifications stay Mock. The password is AES-256-GCM encrypted at rest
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
    request host" (and the demo URL in demo mode). Stored without a
    trailing slash; only http(s) URLs with a host are accepted."""

    id = models.SmallIntegerField(primary_key=True, db_column="id")
    panel_domain = models.CharField(max_length=255, default="", db_column="panel_domain")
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


class RouterProfile(models.Model):
    """NetFlow / SSH connection reference for one Cisco router (a Devices
    row with device_type 'cisco_ios'). Reference data only: model,
    NetFlow export settings and the SSH credential *reference* (a vault
    label, never a secret). AutoDS never opens SSH — execution stays
    Mock / dry-run (see core.phase3_services)."""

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


# Register every generated table model with the core app, so migrations see all 46 tables.
from core import models_generated  # noqa: E402,F401
