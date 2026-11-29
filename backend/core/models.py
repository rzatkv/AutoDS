"""Authentication model for AutoDS administrators.

`Admin` is the AUTH_USER_MODEL. It maps onto the existing `admins` table defined in
database/migrations/0001_initial_schema.sql. It adds no columns and no tables; the
schema diff test checks that the mapping stays exact.

Login, TOTP 2FA and lockout are implemented in a later step. This file only defines
the model and its credential helpers.
"""
from django.db import models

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


# Register every generated table model with the core app, so migrations see all 46 tables.
from core import models_generated  # noqa: E402,F401
