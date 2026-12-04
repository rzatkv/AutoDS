# Generated for AutoDS animation settings (user, 2026-12-04):
# per-admin animation_parts JSON field on AdminPreference.

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0026_weather_provider'),
    ]

    operations = [
        migrations.AddField(
            model_name='adminpreference',
            name='animation_parts',
            field=models.JSONField(db_column='animation_parts', default=dict),
        ),
    ]
