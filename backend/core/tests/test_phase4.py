"""Phase 4 tests — mock usage collection, aggregation, alerts, dashboard, reports.

No test contacts NfSen, a device, WHMCS, or any real notification channel.
"""
import os
import socket
import sys
import uuid
from datetime import datetime, timedelta, timezone as dt_timezone

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "autods_project.settings")

from pathlib import Path as _Path

_REPO_ROOT = _Path(__file__).resolve().parents[3]
sys.path.insert(0, str(_REPO_ROOT / "backend"))
sys.path.insert(0, str(_REPO_ROOT))


def _db_password():
    """DB password: env first, then the lab secrets file (repo or /app)."""
    password = os.environ.get("AUTODS_DB_PASSWORD", "")
    if password:
        return password
    for _candidate in (
        _REPO_ROOT / "database" / ".secrets" / "autods_dev.env",
        _Path("/app/database/.secrets/autods_dev.env"),
    ):
        try:
            for _line in _candidate.read_text(encoding="utf-8").splitlines():
                _line = _line.strip()
                if _line and not _line.startswith("#") and "=" in _line:
                    _k, _v = _line.split("=", 1)
                    if _k == "AUTODS_DEV_DB_PASSWORD":
                        return _v
        except OSError:
            continue
    return ""


def _ensure_encryption_key():
    """Tests need a master key: prefer env/file when set, else a random
    in-process test key (never written to disk)."""
    if os.environ.get("AUTODS_ENCRYPTION_KEY") or os.environ.get(
        "AUTODS_ENCRYPTION_KEY_FILE"
    ):
        return
    import base64

    os.environ["AUTODS_ENCRYPTION_KEY"] = base64.b64encode(
        os.urandom(32)
    ).decode()


def _db_overrides(db):
    """Point a DATABASES entry at the test MariaDB (TCP by default)."""
    db = dict(db)
    db["OPTIONS"] = {"charset": "utf8mb4"}
    db["HOST"] = os.environ.get("AUTODS_DB_HOST", "127.0.0.1")
    db["PORT"] = os.environ.get("AUTODS_DB_PORT", "3306")
    db["PASSWORD"] = _db_password()
    if os.environ.get("AUTODS_DB_SOCKET"):
        db["OPTIONS"] = dict(
            db["OPTIONS"], unix_socket=os.environ["AUTODS_DB_SOCKET"]
        )
        db["HOST"] = ""
    return db

_ensure_encryption_key()



import pymysql
pymysql.install_as_MySQLdb()

from django.conf import settings as dj_settings

DB = dict(dj_settings.DATABASES["default"])
DB = _db_overrides(DB)
dj_settings.DATABASES["default"] = DB


import django

django.setup()

from django.test import Client, TestCase
from core.rate_limit import reset_rate_limits

from core.models import Admin
from core.models_generated import (
    AdminRoles,
    Customers,
    Notifications,
    NfsenSources,
    Permissions,
    RolePermissions,
    Roles,
    Services,
    SystemLogs,
    TrafficAlerts,
    TrafficDailyUsage,
    TrafficHourlyUsage,
    TrafficMonthlyUsage,
    TrafficPeriodUsage,
    TrafficRawUsage,
)
from core.phase4_services import (
    Phase4Error, collect_usage, dashboard, ensure_period, series, usage_summary,
)

PERMS = ("usage.read", "usage.write", "reports.read", "nfsen.read", "services.read", "audit.read")
PERIOD_START = datetime(2026, 11, 1, tzinfo=dt_timezone.utc)
PERIOD_END = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)


def make_admin(username, password="Correct-Horse-1"):
    admin = Admin(username=username, email=username + "@autods.test",
                  full_name=username.title(), is_active=True)
    admin.set_password(password)
    admin.full_clean(exclude=["uuid"])
    admin.save()
    return admin


def grant_all(role):
    for code in PERMS:
        perm, _ = Permissions.objects.get_or_create(code=code, defaults={"description": code})
        RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)


def login_json(username, password):
    from core.tests.helpers import solve_captcha

    client = Client()
    payload = {"identifier": username, "password": password}
    # Captcha is ON by default: solve it like the login page does.
    solved = solve_captcha(client)
    if solved:
        payload["captcha_challenge_id"], payload["captcha_answer"] = solved
    response = client.post(
        "/api/v1/auth/login",
        payload,
        content_type="application/json",
    )
    return response


class BasePhase4(TestCase):

    def setUp(self):
        # Fresh 60/min IP/user throttle budget per test (the limiter is
        # in-memory and shared across the whole test process).
        reset_rate_limits()
    password = "Correct-Horse-1"

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("p4admin")
        role = Roles.objects.get_or_create(code="super_admin", defaults={"name_en": "super admin"})[0]
        role.name_fa = role.name_fa or "مدیر کل"
        role.save(update_fields=["name_fa"])
        grant_all(role)
        AdminRoles.objects.create(admin_id=cls.admin, role_id=role)
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="p4-src", collector_host="127.0.0.1",
            flow_version="v9", data_root="/tmp/p4-mock", sampling_rate=1, is_active=True,
        )
        cls.service = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-990100",
            whmcs_service_id=990100,
            customer_id=Customers.objects.create(
                uuid=uuid.uuid4().bytes, whmcs_client_id=990100,
                customer_type="unknown", display_name="P4 Customer",
            ),
            nfsen_source_id=cls.source, package="lab", status="active",
            monthly_quota_bytes=1000, quota_direction="total",
            billing_cycle="monthly", period_start=PERIOD_START, period_end=PERIOD_END,
        )
        cls.other = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-990101",
            whmcs_service_id=990101, customer_id=cls.service.customer_id,
            nfsen_source_id=cls.source, package="lab", status="active",
            monthly_quota_bytes=1000, quota_direction="total",
            billing_cycle="monthly", period_start=PERIOD_START, period_end=PERIOD_END,
        )

    def headers(self):
        response = login_json(self.admin.username, self.password)
        self.assertEqual(response.status_code, 200, response.content)
        return {"HTTP_AUTHORIZATION": "Bearer " + response.json()["token"]}

    def buckets(self, total, count=2, incomplete=False):
        base = datetime(2026, 11, 20, 0, 0, tzinfo=dt_timezone.utc)
        each = total // count
        return [{
            "bucket_start": (base + timedelta(minutes=5 * i)).isoformat(),
            "bytes_in": each // 2,
            "bytes_out": each - each // 2,
            "is_incomplete": incomplete,
        } for i in range(count)]

    def collect(self, total, count=2, incomplete=False, service=None, endpoint=True):
        service = service or self.service
        payload = {
            "service_id": service.id, "nfsen_source_id": self.source.id,
            "buckets": self.buckets(total, count, incomplete),
        }
        if endpoint:
            return Client().post(
                "/api/v1/usage/collect", payload,
                content_type="application/json", **self.headers(),
            )
        return collect_usage(service, self.source, payload["buckets"], self.admin)

    def summary(self, service=None):
        service = service or self.service
        return Client().get(
            "/api/v1/usage/summary?service_id=%d" % service.id, **self.headers()
        )


class CollectionTests(BasePhase4):
    def test_collect_creates_raw_and_aggregates(self):
        response = self.collect(400)
        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(body["created"], 2)
        self.assertEqual(body["real_nfsen_contacted"], False)
        self.assertEqual(TrafficRawUsage.objects.filter(service_id=self.service.id).count(), 2)
        self.assertEqual(TrafficHourlyUsage.objects.filter(service_id=self.service.id).count(), 1)
        self.assertEqual(TrafficDailyUsage.objects.filter(service_id=self.service.id).count(), 1)
        self.assertEqual(TrafficMonthlyUsage.objects.filter(service_id=self.service.id).count(), 1)

    def test_collect_is_idempotent(self):
        self.collect(400)
        response = self.collect(400)
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["created"], 0)
        self.assertEqual(response.json()["updated"], 2)
        self.assertEqual(TrafficRawUsage.objects.filter(service_id=self.service.id).count(), 2)

    def test_sampling_rate_applied(self):
        self.source.sampling_rate = 3
        self.source.save(update_fields=["sampling_rate"])
        self.collect(100)
        row = TrafficRawUsage.objects.filter(service_id=self.service.id).first()
        self.assertEqual(int(row.bytes_in) + int(row.bytes_out), 150)

    def test_misaligned_bucket_rejected(self):
        payload = {"service_id": self.service.id, "nfsen_source_id": self.source.id,
                   "buckets": [{"bucket_start": "2026-11-20T00:01:00+00:00",
                                "bytes_in": 1, "bytes_out": 1}]}
        response = Client().post(
            "/api/v1/usage/collect", payload,
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_negative_bytes_rejected(self):
        payload = {"service_id": self.service.id, "nfsen_source_id": self.source.id,
                   "buckets": [{"bucket_start": "2026-11-20T00:00:00+00:00",
                                "bytes_in": -1, "bytes_out": 1}]}
        response = Client().post(
            "/api/v1/usage/collect", payload,
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_wrong_source_rejected(self):
        other_source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="p4-other-src", collector_host="127.0.0.1",
            flow_version="v9", data_root="/tmp/p4-other",
        )
        payload = {"service_id": self.service.id, "nfsen_source_id": other_source.id,
                   "buckets": self.buckets(100)}
        response = Client().post(
            "/api/v1/usage/collect", payload,
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_duplicate_bucket_in_payload_rejected(self):
        bucket = self.buckets(100, 1)[0]
        payload = {"service_id": self.service.id, "nfsen_source_id": self.source.id,
                   "buckets": [bucket, bucket]}
        response = Client().post(
            "/api/v1/usage/collect", payload,
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)


class CalculationTests(BasePhase4):
    def test_percent_and_remaining(self):
        self.collect(300)
        response = self.summary()
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["used_bytes"], 300)
        self.assertEqual(body["remaining_bytes"], 700)
        self.assertEqual(body["used_percent"], 30.0)
        self.assertFalse(body["is_incomplete"])

    def test_over_quota_remaining_is_zero(self):
        self.collect(1500)
        body = self.summary().json()
        self.assertEqual(body["remaining_bytes"], 0)
        self.assertEqual(body["used_percent"], 150.0)

    def test_direction_out(self):
        self.service.quota_direction = "out"
        self.service.save(update_fields=["quota_direction"])
        buckets = self.buckets(0, 1)
        buckets[0]["bytes_in"] = 200
        buckets[0]["bytes_out"] = 50
        collect_usage(self.service, self.source, buckets, self.admin)
        body = self.summary().json()
        self.assertEqual(body["used_bytes"], 50)
        self.assertEqual(body["used_percent"], 5.0)

    def test_direction_in(self):
        self.service.quota_direction = "in"
        self.service.save(update_fields=["quota_direction"])
        buckets = self.buckets(0, 1)
        buckets[0]["bytes_in"] = 200
        buckets[0]["bytes_out"] = 50
        collect_usage(self.service, self.source, buckets, self.admin)
        self.assertEqual(self.summary().json()["used_bytes"], 200)

    def test_daily_series(self):
        self.collect(300)
        response = Client().get(
            "/api/v1/usage/series?service_id=%d&granularity=daily" % self.service.id,
            **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["rows"][0]["bytes_total"], 300)

    def test_weekly_series_derived(self):
        self.collect(300)
        response = Client().get(
            "/api/v1/usage/series?service_id=%d&granularity=weekly" % self.service.id,
            **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        row = response.json()["rows"][0]
        self.assertIn("-W", row["period"])
        self.assertEqual(row["bytes_total"], 300)

    def test_monthly_series_uses_billing_period(self):
        self.collect(300)
        response = Client().get(
            "/api/v1/usage/series?service_id=%d&granularity=monthly" % self.service.id,
            **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["rows"][0]["bytes_total"], 300)

    def test_ensure_period_is_idempotent(self):
        first = ensure_period(self.service)
        second = ensure_period(self.service)
        self.assertEqual(first.id, second.id)
        self.assertEqual(TrafficPeriodUsage.objects.filter(service_id=self.service.id).count(), 1)

    def test_incomplete_data_suppresses_alerts(self):
        self.collect(900, incomplete=True)
        self.assertEqual(TrafficAlerts.objects.filter(service_id=self.service.id).count(), 0)
        self.assertTrue(self.summary().json()["is_incomplete"])


class AlertTests(BasePhase4):
    def alert_thresholds(self, total):
        self.collect(total)
        return Client().get(
            "/api/v1/usage/alerts?service_id=%d" % self.service.id, **self.headers()
        )

    def test_info_at_50(self):
        response = self.alert_thresholds(500)
        self.assertEqual(response.status_code, 200, response.content)
        rows = response.json()["alerts"]
        self.assertEqual([r["threshold_percent"] for r in rows], [50])
        self.assertEqual(rows[0]["severity"], "info")

    def test_warning_at_80(self):
        rows = self.alert_thresholds(800).json()["alerts"]
        self.assertEqual([r["threshold_percent"] for r in rows], [50, 80])
        self.assertEqual(rows[1]["severity"], "warning")

    def test_critical_at_90_95_100(self):
        rows = self.alert_thresholds(1000).json()["alerts"]
        self.assertEqual([r["threshold_percent"] for r in rows], [50, 80, 90, 95, 100])
        self.assertTrue(all(r["severity"] == "critical" for r in rows[2:]))

    def test_no_duplicate_alert_on_recollect(self):
        self.alert_thresholds(900)
        self.collect(900)
        self.assertEqual(TrafficAlerts.objects.filter(service_id=self.service.id).count(), 3)

    def test_user_and_admin_notifications_created(self):
        self.collect(600)
        response = Client().get(
            "/api/v1/usage/notifications?service_id=%d" % self.service.id, **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertGreaterEqual(len(body["user"]), 1)
        self.assertGreaterEqual(len(body["admin"]), 1)
        self.assertEqual(body["delivery"], "mock_only")
        self.assertTrue(all(r["channel"] == "mock" for r in body["user"]))

    def test_mock_delivery_logged_without_real_channel(self):
        self.collect(600)
        logs = SystemLogs.objects.filter(component="notifier")
        self.assertGreaterEqual(logs.count(), 1)
        log = logs.first()
        self.assertIn("no email/SMS sent", log.message)
        self.assertEqual(log.context["channel"], "mock")

    def test_alert_audit_written(self):
        self.collect(600)
        response = Client().get(
            "/api/v1/audit-logs?action=alert.created", **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertGreaterEqual(len(response.json()["logs"]), 1)


class DashboardTests(BasePhase4):
    def test_dashboard_summary_and_charts(self):
        self.collect(300)
        response = Client().get(
            "/api/v1/usage/dashboard?service_id=%d" % self.service.id, **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["summary"]["used_percent"], 30.0)
        self.assertIn("daily", body["charts"])
        self.assertIn("weekly", body["charts"])
        self.assertIn("monthly", body["charts"])
        self.assertTrue(body["real_nfsen_contacted"] is False)

    def test_dashboard_excludes_sensitive_fields(self):
        self.collect(300)
        body = Client().get(
            "/api/v1/usage/dashboard?service_id=%d" % self.service.id, **self.headers()
        ).json()
        text = str(body)
        for forbidden in ("mgmt_ip", "ilo", "interface", "nfsen_source_id", "device_id"):
            self.assertNotIn(forbidden, text)


class ReportTests(BasePhase4):
    def test_json_report_daily(self):
        self.collect(300)
        response = Client().get(
            "/api/v1/reports/usage?service_id=%d&granularity=daily&output=json" % self.service.id,
            **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["rows"][0]["bytes_total"], 300)

    def test_csv_report_daily(self):
        self.collect(300)
        response = Client().get(
            "/api/v1/reports/usage?service_id=%d&granularity=daily&output=csv" % self.service.id,
            **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIn("text/csv", response["Content-Type"])
        self.assertIn("period,bytes_in,bytes_out,bytes_total,is_incomplete", response.content.decode())

    def test_csv_report_weekly_and_monthly(self):
        self.collect(300)
        for granularity in ("weekly", "monthly"):
            response = Client().get(
                "/api/v1/reports/usage?service_id=%d&granularity=%s&output=csv"
                % (self.service.id, granularity), **self.headers(),
            )
            self.assertEqual(response.status_code, 200, response.content)
            self.assertIn("bytes_total", response.content.decode())

    def test_alerts_report_json_and_csv(self):
        self.collect(600)
        base = "/api/v1/reports/alerts?service_id=%d&output=%s" % (self.service.id, "%s")
        json_response = Client().get(base % "json", **self.headers())
        csv_response = Client().get(base % "csv", **self.headers())
        self.assertEqual(json_response.status_code, 200, json_response.content)
        self.assertEqual(csv_response.status_code, 200, csv_response.content)
        self.assertIn("threshold_percent", csv_response.content.decode())

    def test_report_contains_only_requested_service(self):
        self.collect(300)
        self.collect(700, service=self.other)
        response = Client().get(
            "/api/v1/reports/usage?service_id=%d&granularity=daily&output=json" % self.service.id,
            **self.headers(),
        )
        total = sum(r["bytes_total"] for r in response.json()["rows"])
        self.assertEqual(total, 300)


class ResetTests(BasePhase4):
    def test_reset_closes_old_and_opens_new(self):
        self.collect(300)
        response = Client().post(
            "/api/v1/usage/reset",
            {"service_id": self.service.id, "reason": "manual"},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        period = TrafficPeriodUsage.objects.get(id=response.json()["period_id"])
        self.assertEqual(period.reset_reason, "manual")

    def test_invalid_reset_reason_rejected(self):
        response = Client().post(
            "/api/v1/usage/reset",
            {"service_id": self.service.id, "reason": "unknown"},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)


class PermissionTests(BasePhase4):
    def test_unauthenticated_denied(self):
        response = Client().get("/api/v1/usage/summary?service_id=%d" % self.service.id)
        self.assertEqual(response.status_code, 403, response.content)

    def test_missing_permission_denied(self):
        limited = make_admin("p4limited")
        role, _ = Roles.objects.get_or_create(code="p4_reader", defaults={"name_en": "p4 reader"})
        AdminRoles.objects.create(admin_id=limited, role_id=role)
        response = Client().get(
            "/api/v1/usage/summary?service_id=%d" % self.service.id,
            **{"HTTP_AUTHORIZATION": "Bearer " + login_json(limited.username, self.password).json()["token"]},
        )
        self.assertEqual(response.status_code, 403, response.content)


class GlobalAggregateTests(BasePhase4):
    """Dashboard widgets call the phase-4 endpoints with NO service_id
    (2026-12-07): that must return the global aggregate, never 400/404."""

    def test_summary_without_service_id_aggregates(self):
        self.collect(600, service=self.service)
        self.collect(200, service=self.other)
        response = Client().get("/api/v1/usage/summary", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["service_id"], 0)
        self.assertEqual(body["public_id"], "ALL")
        self.assertEqual(body["quota_bytes"], 2000)
        self.assertEqual(body["used_bytes"], 800)

    def test_summary_without_service_id_empty_fleet(self):
        response = Client().get("/api/v1/usage/summary", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["quota_bytes"], 0)
        self.assertEqual(body["used_bytes"], 0)
        self.assertEqual(body["used_percent"], 0.0)

    def test_summary_with_service_id_still_per_service(self):
        self.collect(600, service=self.service)
        response = self.summary()
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["public_id"], "ADS-SRV-2026-990100")
        self.assertEqual(response.json()["used_bytes"], 600)

    def test_alerts_without_service_id_aggregates(self):
        self.collect(600, service=self.service)  # 60% -> 50% alert
        self.collect(200, service=self.other)    # 20% -> no alert
        response = Client().get("/api/v1/usage/alerts", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        alerts = response.json()["alerts"]
        self.assertEqual(len(alerts), 1)
        self.assertEqual(alerts[0]["service_public_id"], "ADS-SRV-2026-990100")

    def test_report_without_service_id_merges_series(self):
        self.collect(600, service=self.service)
        self.collect(200, service=self.other)
        response = Client().get("/api/v1/reports/usage", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        rows = response.json()["rows"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["bytes_total"], 800)
