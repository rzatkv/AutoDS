"""Seed the super_admin role with every permission code and assign it to
the first admin, so an install always has a working super admin.

2026-12-07: the installer-created admin had no role at all, so
admin_has_perm() was false for every code (settings.manage included)
and the default global animation scope could never be edited — the
toggles were locked and everything stayed ON. The migration also heals
existing installs: it runs on every --repair (Step 5 migrate), while
the installer snippet only covers fresh installs (Step 7 is skipped
on repair). Idempotent; assigns the role only when no admin holds it
yet, and never removes anything.
"""
from django.db import migrations


# Every permission code the backend checks as a gate (with_perm /
# admin_has_perm call sites). Created here when missing; any other
# Permissions rows already in the DB are granted too.
PERMISSION_CODES = (
    "settings.manage",
    "services.read", "services.write",
    "policies.read", "policies.write",
    "usage.read", "usage.write", "usage.push",
    "nfsen.read", "nfsen.write",
    "templates.read", "templates.write", "templates.execute",
    "templates.dry_run", "templates.approve",
    "admins.manage", "admins.create", "admins.update", "admins.delete",
    "roles.read", "roles.write",
    "audit.read", "reports.read",
    "sessions.manage",
)


def seed(apps, schema_editor):
    Permissions = apps.get_model("core", "Permissions")
    Roles = apps.get_model("core", "Roles")
    RolePermissions = apps.get_model("core", "RolePermissions")
    AdminRoles = apps.get_model("core", "AdminRoles")
    Admin = apps.get_model("core", "Admin")
    role, _ = Roles.objects.get_or_create(
        code="super_admin",
        defaults={"name_en": "Super Admin", "name_fa": "مدیر ارشد"})
    for code in PERMISSION_CODES:
        Permissions.objects.get_or_create(
            code=code, defaults={"description": code})
    for perm in Permissions.objects.all():
        RolePermissions.objects.get_or_create(
            role_id=role, permission_id=perm)
    if not AdminRoles.objects.filter(role_id=role).exists():
        first = Admin.objects.order_by("id").first()
        if first is not None:
            AdminRoles.objects.get_or_create(admin_id=first, role_id=role)


def unseed(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0029_sitesettings_animation_scope"),
    ]

    operations = [
        migrations.RunPython(seed, unseed),
    ]
