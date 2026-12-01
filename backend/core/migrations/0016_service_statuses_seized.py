# Hand-written 2026-12-01 (round 3, item 1: service statuses).
#
# Services gain the admin-settable statuses 'inactive' and 'seized' plus
# the 'expired' system state in the status enum (pending/active/suspended/
# terminated/action_failed are unchanged), and a nullable `seized_reason`
# column. Setting a service to 'seized' requires a reason (enforced
# server-side in the edit endpoint, not by a DB CHECK — the reason is
# free text and an empty string must not pass as a reason). The reason
# is shown to the WHMCS admin only, never to the customer.
#
# Dependency is 0014 (not 0015): this migration branches from 0014
# alongside 0015_device_role / 0016_admin_granular_permissions, per the
# round-3 plan — another round-3 migration depends on this file's name.
# Field forms match what `makemigrations` generates from the model
# (verified with `makemigrations --dry-run` before writing this file).

import core.dbtypes
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0014_price_removal_captcha_default'),
    ]

    operations = [
        migrations.AddField(
            model_name='services',
            name='seized_reason',
            field=models.CharField(blank=True, max_length=500, null=True),
        ),
        migrations.AlterField(
            model_name='services',
            name='status',
            field=core.dbtypes.RawField(choices=[('pending', 'pending'), ('active', 'active'), ('suspended', 'suspended'), ('inactive', 'inactive'), ('seized', 'seized'), ('expired', 'expired'), ('terminated', 'terminated'), ('action_failed', 'action_failed')], default='pending', max_length=13, sql_type="enum('pending','active','suspended','inactive','seized','expired','terminated','action_failed')"),
        ),
    ]
