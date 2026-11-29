"""Phase 6 URL configuration (notification channels)."""
from django.urls import path

from core import api_views_phase6 as v

urlpatterns = [
    path("notifications/channels", v.channels, name="phase6-channels"),
    path("notifications/channels/<int:channel_id>", v.channel_detail, name="phase6-channel-detail"),
    path("notifications/channels/<int:channel_id>/toggle", v.channel_toggle_view, name="phase6-channel-toggle"),
    path("notifications/templates", v.templates, name="phase6-templates"),
    path("notifications/templates/<int:template_id>", v.template_detail, name="phase6-template-detail"),
    path("notifications/preferences", v.prefs_view, name="phase6-prefs"),
    path("notifications/preferences/update", v.prefs_update_view, name="phase6-prefs-update"),
    path("notifications/send", v.send_view, name="phase6-send"),
    path("notifications/queue", v.queue_view_list, name="phase6-queue"),
    path("notifications/queue/dispatch", v.dispatch_view, name="phase6-queue-dispatch"),
    path("notifications/queue/<int:event_id>/fail", v.fail_view, name="phase6-queue-fail"),
    path("notifications/queue/<int:event_id>/retry", v.retry_view, name="phase6-queue-retry"),
    path("notifications/history", v.history_view, name="phase6-history"),
]
