# Round 3 (user, 2026-12-01), worker B — traffic basis cascade
# (four levels: service -> customer -> customer group, service ->
# service group) + system-wide default basis setting.
#
# * Services.quota_direction: enum extended with 'inherit_customer'
#   and 'inherit_group', and made NULLABLE — NULL means "no explicit
#   basis", which resolves from the system default (Settings key
#   default_traffic_basis, initially 'service_group'). Existing rows
#   keep their 'total'/'in'/'out' values (explicit, unchanged).
#   Direction mapping (from the code, phase4 _metric): 'in' =
#   download (bytes_in, traffic toward the customer), 'out' = upload
#   (bytes_out), 'total' = both.
# * Customers.traffic_basis: enum('download','upload','both',
#   'inherit_group'), default 'both'.
# * CustomerGroups.traffic_basis: enum('download','upload','both'),
#   default 'both'.
# * ServiceGroup.traffic_basis (core.models, not models_generated):
#   plain CharField, default 'both'.
#
# The system default itself needs NO migration: it is a Settings
# key/value row (default_traffic_basis), created on first read.
# Dependency: 0018_merge_admin_perms_device_nfsen (current leaf).

import core.dbtypes
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0018_merge_admin_perms_device_nfsen'),
    ]

    operations = [
        migrations.AlterField(
            model_name='services',
            name='quota_direction',
            field=core.dbtypes.RawField(choices=[('in', 'in'), ('out', 'out'), ('total', 'total'), ('inherit_customer', 'inherit_customer'), ('inherit_group', 'inherit_group')], default=None, max_length=16, null=True, blank=True, sql_type="enum('in','out','total','inherit_customer','inherit_group')"),
        ),
        migrations.AddField(
            model_name='customers',
            name='traffic_basis',
            field=core.dbtypes.RawField(choices=[('download', 'download'), ('upload', 'upload'), ('both', 'both'), ('inherit_group', 'inherit_group')], default='both', max_length=13, sql_type="enum('download','upload','both','inherit_group')"),
        ),
        migrations.AddField(
            model_name='customergroups',
            name='traffic_basis',
            field=core.dbtypes.RawField(choices=[('download', 'download'), ('upload', 'upload'), ('both', 'both')], default='both', max_length=8, sql_type="enum('download','upload','both')"),
        ),
        migrations.AddField(
            model_name='servicegroup',
            name='traffic_basis',
            field=models.CharField(choices=[('download', 'download'), ('upload', 'upload'), ('both', 'both')], db_column='traffic_basis', default='both', max_length=8),
        ),
    ]
