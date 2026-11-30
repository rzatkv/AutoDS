"""Run the §9 item-16 sync cycles on demand (no broker needed):

    python manage.py sync_cycle [--webhook-only | --nfsen-only] [--force]

Without --force the cycles still respect the sync-interval setting
(the 1-minute beat ticker is what normally enforces it); --force runs
them regardless. Prints a JSON summary of each cycle that ran.
"""
import json

from django.core.management.base import BaseCommand

from core.services_round3 import (
    run_nfsen_pull_if_due,
    run_webhook_cycle_if_due,
)


class Command(BaseCommand):
    help = "Run the WHMCS usage-webhook push and/or the NfSen pull cycle."

    def add_arguments(self, parser):
        parser.add_argument("--webhook-only", action="store_true")
        parser.add_argument("--nfsen-only", action="store_true")
        parser.add_argument("--force", action="store_true",
                            help="Run even if the sync interval has not elapsed.")

    def handle(self, *args, **options):
        force = options["force"]
        result = {}
        if not options["nfsen_only"]:
            result["webhook"] = run_webhook_cycle_if_due(force=force)
        if not options["webhook_only"]:
            result["nfsen_pull"] = run_nfsen_pull_if_due(force=force)
        self.stdout.write(json.dumps(result, default=str, indent=2))
