# Widget settings singleton (user, 2026-11-30): dashboard list widgets show
# `rows_visible` rows before scrolling inside. No foreign keys, so the
# reference-DB FK guard (67) is unaffected.

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0008_seed_role_permissions'),
    ]

    operations = [
        migrations.CreateModel(
            name='WidgetSettings',
            fields=[
                ('id', models.SmallIntegerField(db_column='id', primary_key=True, serialize=False)),
                ('updated_at', models.DateTimeField(auto_now=True, db_column='updated_at')),
                ('updated_by_id', models.BigIntegerField(blank=True, db_column='updated_by_id', null=True)),
                ('rows_visible', models.SmallIntegerField(db_column='rows_visible', default=5)),
            ],
            options={
                'db_table': 'widget_settings',
                'managed': True,
            },
        ),
    ]
