"""Add TrafficRecord.expires_at (WHMCS module restructure 1.1.4, G13).

The WHMCS module stores purchase expiry on the panel too now, via the
new POST /whmcs/traffic/records HMAC endpoint: a "period" package's
expiry is its service period end, a "none" package has no expiry
(NULL). NULL also means "no expiry recorded" — it still counts as
unexpired in usage_summary()'s purchased totals; the module displays
it as "نامشخص". Nullable, so existing rows need no backfill.
"""
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0030_seed_super_admin"),
    ]

    operations = [
        migrations.AddField(
            model_name="trafficrecord",
            name="expires_at",
            field=models.DateTimeField(blank=True, db_column="expires_at", null=True),
        ),
    ]
