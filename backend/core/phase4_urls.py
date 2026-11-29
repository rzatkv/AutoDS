"""Phase 4 URL configuration (usage monitoring and alerts)."""
from django.urls import path

from core import api_views_phase4 as v

urlpatterns = [
    path("usage/collect", v.usage_collect, name="phase4-usage-collect"),
    path("usage/summary", v.usage_summary_view, name="phase4-usage-summary"),
    path("usage/series", v.usage_series_view, name="phase4-usage-series"),
    path("usage/alerts", v.usage_alerts_view, name="phase4-usage-alerts"),
    path("usage/notifications", v.usage_notifications_view, name="phase4-usage-notifications"),
    path("usage/dashboard", v.usage_dashboard_view, name="phase4-usage-dashboard"),
    path("usage/reset", v.usage_reset_view, name="phase4-usage-reset"),
    path("reports/usage", v.usage_report_view, name="phase4-report-usage"),
    path("reports/alerts", v.alerts_report_view, name="phase4-report-alerts"),
]
