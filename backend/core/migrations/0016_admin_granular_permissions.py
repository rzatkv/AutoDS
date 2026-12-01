# Hand-written 2026-12-01 (round 3, item 9: admins CRUD with permissions).
#
# The admin endpoints used to gate every write behind the single
# `admins.manage` code. They now enforce the granular codes
# admins.create / admins.update / admins.delete (`admins.manage`
# still implies all three — see core/api_views_auth.py). Seed the
# codes and grant them to the super_admin role, so role management
# can assign them on databases created before this round.
# Idempotent; no-op when the role is absent.
from django.db import migrations


def seed(apps, schema_editor):
    Permissions = apps.get_model("core", "Permissions")
    Roles = apps.get_model("core", "Roles")
    RolePermissions = apps.get_model("core", "RolePermissions")
    for code in ("admins.create", "admins.update", "admins.delete"):
        perm, _ = Permissions.objects.get_or_create(
            code=code, defaults={"description": code})
        for role in Roles.objects.filter(code="super_admin"):
            RolePermissions.objects.get_or_create(
                role_id=role, permission_id=perm)


def unseed(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0015_device_role"),
    ]

    operations = [
        migrations.RunPython(seed, unseed),
    ]
