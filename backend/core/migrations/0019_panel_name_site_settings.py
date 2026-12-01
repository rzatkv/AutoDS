# Round 3 (2026-12-01, item J): customisable panel display name — two
# optional fields on the site-settings singleton. Empty means "use the
# built-in default" (fa «سامانه پایش ترافیک AutoDS», en "AutoDS Traffic
# Monitoring System"); the resolver lives in core.services_round.
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0018_merge_admin_perms_device_nfsen"),
    ]

    operations = [
        migrations.AddField(
            model_name="sitesettings",
            name="panel_name_fa",
            field=models.CharField(db_column="panel_name_fa", default="", max_length=190),
        ),
        migrations.AddField(
            model_name="sitesettings",
            name="panel_name_en",
            field=models.CharField(db_column="panel_name_en", default="", max_length=190),
        ),
    ]
