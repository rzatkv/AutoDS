# Merge migration (2026-12-01, round 3): two 0019 leaves landed in
# parallel — 0019_panel_name_site_settings (item J, panel display name)
# and 0019_traffic_basis_cascade (item B, traffic basis). No operations;
# joins the graph so tests can run.
from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0019_panel_name_site_settings"),
        ("core", "0019_traffic_basis_cascade"),
    ]

    operations = []
