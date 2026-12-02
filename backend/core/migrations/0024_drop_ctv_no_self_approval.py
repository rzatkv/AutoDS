# D-26 reversed (2026-12-02, spec point 1): the creator may approve their
# own template version — single-admin setups need no second approver.
# The DB-level ban `ck_ctv_no_self_approval` on `command_template_versions`
# still exists in databases built from `database/migrations/
# 0001_initial_schema.sql` (and in autods_dev), so drop it here.
# The Django model never declared the constraint, so the test DB (built
# purely from migrations) never has it — the information_schema guard
# makes this a no-op there instead of failing the suite.
from django.db import migrations


def drop_no_self_approval_constraint(apps, schema_editor):
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(
            "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS "
            "WHERE TABLE_SCHEMA = DATABASE() "
            "AND TABLE_NAME = 'command_template_versions' "
            "AND CONSTRAINT_NAME = 'ck_ctv_no_self_approval'"
        )
        if cursor.fetchone()[0]:
            cursor.execute(
                "ALTER TABLE command_template_versions "
                "DROP CONSTRAINT ck_ctv_no_self_approval"
            )


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0023_remove_github_social_login"),
    ]

    operations = [
        migrations.RunPython(
            drop_no_self_approval_constraint, migrations.RunPython.noop
        ),
    ]
