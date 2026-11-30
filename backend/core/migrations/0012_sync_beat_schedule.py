# Celery beat schedule for the §9 item-16 sync cycles (2026-11-30 round 3).
#
# The codebase uses the DatabaseScheduler (settings.CELERY_BEAT_SCHEDULER),
# so schedules live in django-celery-beat rows, not in settings.py. Both
# tasks tick every 1 minute and gate on the sync-interval setting
# (SyncSettings.interval_minutes, default 5) via the last-run timestamps,
# so changing the interval in Settings takes effect without recreating
# the beat rows. The tasks themselves are defined in core/tasks.py.
from django.db import migrations


def _create(apps, schema_editor):
    IntervalSchedule = apps.get_model("django_celery_beat", "IntervalSchedule")
    PeriodicTask = apps.get_model("django_celery_beat", "PeriodicTask")
    schedule, _ = IntervalSchedule.objects.get_or_create(
        every=1, period="minutes")
    for name, task in (
        ("autods sync: WHMCS usage webhook push", "core.tasks.webhook_push_usage"),
        ("autods sync: NfSen usage pull", "core.tasks.nfsen_pull"),
    ):
        PeriodicTask.objects.get_or_create(
            name=name,
            defaults={"task": task, "interval": schedule, "enabled": True},
        )


def _remove(apps, schema_editor):
    PeriodicTask = apps.get_model("django_celery_beat", "PeriodicTask")
    PeriodicTask.objects.filter(name__startswith="autods sync: ").delete()


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0011_round3_widgets_menus_whmcs"),
        ("django_celery_beat", "0019_alter_periodictasks_options"),
    ]

    operations = [
        migrations.RunPython(_create, _remove),
    ]
