# GitHub social login (live-check defect, 2026-12-01 — round 3 item 11
# shipped Telegram + Google buttons only; the login page had no GitHub
# button at all because no handler existed). SocialLoginSettings gains
# the GitHub OAuth client id / encrypted secret, like Google's.
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0021_core_spec_provision_release"),
    ]

    operations = [
        migrations.AddField(
            model_name="socialloginsettings",
            name="github_enabled",
            field=models.BooleanField(default=False, db_column="github_enabled"),
        ),
        migrations.AddField(
            model_name="socialloginsettings",
            name="github_client_id",
            field=models.CharField(default="", max_length=190, db_column="github_client_id"),
        ),
        migrations.AddField(
            model_name="socialloginsettings",
            name="github_client_secret_enc",
            field=models.BinaryField(blank=True, db_column="github_client_secret_enc", max_length=512, null=True),
        ),
    ]
