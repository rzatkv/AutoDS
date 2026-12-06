# Round 18 (2026-12-06): Telegram-style active sessions — track last
# activity per admin session so the sessions list can show
# `last_active_at`. Nullable: pre-existing rows have no recorded
# activity and readers fall back to `created_at`.

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0027_adminpreference_animation_parts'),
    ]

    operations = [
        migrations.AddField(
            model_name='adminsessions',
            name='last_active_at',
            field=models.DateTimeField(null=True),
        ),
    ]
