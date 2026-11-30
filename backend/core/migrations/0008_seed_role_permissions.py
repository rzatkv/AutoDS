"""Seed the roles.read / roles.write permission codes (§11) and grant
them to the super_admin role, so role management works on databases
created before this round. Idempotent; no-op when the role is absent.
"""
from django.db import migrations


def seed(apps, schema_editor):
    Permissions = apps.get_model("core", "Permissions")
    Roles = apps.get_model("core", "Roles")
    RolePermissions = apps.get_model("core", "RolePermissions")
    for code in ("roles.read", "roles.write"):
        perm, _ = Permissions.objects.get_or_create(
            code=code, defaults={"description": code})
        for role in Roles.objects.filter(code="super_admin"):
            RolePermissions.objects.get_or_create(
                role_id=role, permission_id=perm)


def unseed(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0007_captchasettings_smssettings_socialloginsettings_and_more"),
    ]

    operations = [
        migrations.RunPython(seed, unseed),
    ]
