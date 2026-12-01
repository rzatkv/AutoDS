# Round 3 (user, 2026-12-01), worker B — device SSH connection info +
# NfSen servers per device.
#
# * Devices gain `nfsen_source_id` (nullable FK to nfsen_sources):
#   EACH device has its own NfSen server configured to read from, and
#   each service's consumption follows from that (service -> device ->
#   that device's NfSen server). SET_NULL so deleting a server never
#   deletes devices; a device with no server assigned reads nothing.
# * NfsenSources gain `last_pull_at` (nullable): written by the real
#   puller when one exists. Until then the API derives the last pull
#   from the newest traffic_raw_usage row and leaves this NULL.
#
# Dependency note: per the round-3 plan this chains on worker A's
# 0016_service_statuses_seized (which itself branches from 0014
# alongside 0015_device_role / 0016_admin_granular_permissions).
# Multiple leaves in this round are expected — the coordinator merges
# at integration. Do NOT rename A's file.

from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0016_service_statuses_seized'),
    ]

    operations = [
        migrations.AddField(
            model_name='devices',
            name='nfsen_source_id',
            field=models.ForeignKey(
                db_column='nfsen_source_id', null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name='devices_nfsen_source_id_set',
                to='core.nfsensources'),
        ),
        migrations.AddField(
            model_name='nfsensources',
            name='last_pull_at',
            field=models.DateTimeField(null=True),
        ),
    ]
