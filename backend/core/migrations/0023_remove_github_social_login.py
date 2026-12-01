# GitHub social login removed (user, 2026-12-01 — cleanup round):
# AutoDS login is Telegram + Google only. Drops the three GitHub
# columns added by 0022_github_social_login from social_login_settings.
from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0022_github_social_login"),
    ]

    operations = [
        migrations.RemoveField(
            model_name="socialloginsettings",
            name="github_enabled",
        ),
        migrations.RemoveField(
            model_name="socialloginsettings",
            name="github_client_id",
        ),
        migrations.RemoveField(
            model_name="socialloginsettings",
            name="github_client_secret_enc",
        ),
    ]
