"""Reusable model behaviour: soft delete, archive and admin credentials."""
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from django.db import models
from django.utils import timezone

_hasher = PasswordHasher()  # Argon2id with the argon2-cffi defaults


class ActiveManager(models.Manager):
    """Default manager: rows where deleted_at IS NULL."""

    def get_queryset(self):
        return super().get_queryset().filter(deleted_at__isnull=True)


class SoftDeleteMixin(models.Model):
    """Soft delete through deleted_at. `objects` hides deleted rows; `all_objects` shows all."""

    objects = ActiveManager()
    all_objects = models.Manager()

    class Meta:
        abstract = True

    @property
    def is_deleted(self):
        return self.deleted_at is not None

    def soft_delete(self, at=None):
        self.deleted_at = at or timezone.now()
        self.save(update_fields=["deleted_at"])

    def restore(self):
        self.deleted_at = None
        self.save(update_fields=["deleted_at"])


class ArchiveMixin(models.Model):
    """Archive through archived_at. Archived rows are kept, never hard-deleted."""

    class Meta:
        abstract = True

    @property
    def is_archived(self):
        return self.archived_at is not None

    def archive(self, at=None):
        self.archived_at = at or timezone.now()
        self.save(update_fields=["archived_at"])


class AdminMixin(SoftDeleteMixin):
    """Credential and identity behaviour for core.Admin (table `admins`)."""

    USERNAME_FIELD = "username"
    REQUIRED_FIELDS = ["email", "full_name"]

    class Meta:
        abstract = True

    @property
    def is_authenticated(self):
        return True

    @property
    def is_anonymous(self):
        return False

    def get_username(self):
        return self.username

    def set_password(self, raw_password):
        self.password_hash = _hasher.hash(raw_password)

    def check_password(self, raw_password):
        try:
            return _hasher.verify(self.password_hash, raw_password)
        except (VerificationError, InvalidHashError):
            return False

    def __str__(self):
        return self.username
