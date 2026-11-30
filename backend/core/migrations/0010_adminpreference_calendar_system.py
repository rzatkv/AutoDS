# Header calendar popover (user, 2026-11-30): per-admin calendar system
# (jalali/gregorian/hijri, default jalali) on the AdminPreference row.
# Adds a column, no new table and no foreign keys, so the reference-DB
# guards (model count, FK count) are unaffected.

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0009_widgetsettings'),
    ]

    operations = [
        migrations.AddField(
            model_name='adminpreference',
            name='calendar_system',
            field=models.CharField(db_column='calendar_system', default='jalali', max_length=10),
        ),
    ]
