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


# Register every generated table model with the core app, so migrations see all 46 tables.
from core import models_generated  # noqa: E402,F401
