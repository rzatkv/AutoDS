"""Celery tasks for the §9 item-16 sync cycles (2026-11-30 round 3).

Scheduled via the DatabaseScheduler (see migration 0012): both tasks
tick every 1 minute and gate on the sync-interval setting
(SyncSettings.interval_minutes, default 5) through the last-run
timestamps, so changing the interval in Settings takes effect without
recreating the beat rows. Pass force=True (or use the ``sync_cycle``
management command) to run on demand regardless of the interval.
"""
from celery import shared_task

from core.services_round3 import (
    run_nfsen_pull_if_due,
    run_webhook_cycle_if_due,
)


@shared_task(name="core.tasks.webhook_push_usage")
def webhook_push_usage(force=False):
    return run_webhook_cycle_if_due(force=force)


@shared_task(name="core.tasks.nfsen_pull")
def nfsen_pull(force=False):
    return run_nfsen_pull_if_due(force=force)
