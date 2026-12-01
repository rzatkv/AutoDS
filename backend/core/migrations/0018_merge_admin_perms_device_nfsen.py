# Merge migration (2026-12-01, round 3): two 0016 leaves landed in
# parallel — 0016_admin_granular_permissions (item 9, depends on 0015)
# and 0016_service_statuses_seized -> 0017_device_nfsen_and_credentials
# (device round). No operations; joins the graph so tests can run.
from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0016_admin_granular_permissions"),
        ("core", "0017_device_nfsen_and_credentials"),
    ]

    operations = []
