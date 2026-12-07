"""Phase 6 tests — mock notification channels, templates, prefs, delivery, history.

No test sends a real email, SMS, Telegram message or webhook request.
"""
import os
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

from django.test import Client, TestCase, override_settings
from core.rate_limit import reset_rate_limits

from core.models import Admin
from core.models_generated import (
    AdminRoles, Customers, NfsenSources, Notifications, OutboxEvents,
    Permissions, Roles, RolePermissions, Services, SystemLogs,
)
from core.phase6_services import (
    dispatch_notifications, fail_notification, notification_history,
    prefs_get, render_template, retry_notification, template_get,
)

PERMS = (
    "settings.manage", "usage.read", "usage.write", "audit.read",
    "nfsen.read", "services.read",
)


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


def login(username, password="Correct-Horse-1"):
    from core.tests.helpers import solve_captcha

    payload = {"identifier": username, "password": password}
    # Captcha is ON by default: solve it like the login page does.
    solved = solve_captcha(Client())
    if solved:
        payload["captcha_challenge_id"], payload["captcha_answer"] = solved
    return Client().post(
        "/api/v1/auth/login",
        payload,
        content_type="application/json",
    )


class BasePhase6(TestCase):

    def setUp(self):
        # Fresh 60/min IP/user throttle budget per test (the limiter is
        # in-memory and shared across the whole test process).
        reset_rate_limits()
    password = "Correct-Horse-1"

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("p6admin")
        role = Roles.objects.get_or_create(code="super_admin", defaults={"name_en": "super admin"})[0]
        grant_all(role)
        AdminRoles.objects.create(admin_id=cls.admin, role_id=role)
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="p6-src", collector_host="127.0.0.1",
            flow_version="v9", data_root="/tmp/p6-mock",
        )
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=991200,
            customer_type="unknown", display_name="P6 Customer",
        )
        cls.service = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-991200",
            whmcs_service_id=991200, customer_id=cls.customer,
            nfsen_source_id=cls.source, package="lab", status="active",
            monthly_quota_bytes=1000000, quota_direction="total",
            billing_cycle="monthly",
            period_start=datetime(2026, 11, 1, tzinfo=dt_timezone.utc),
            period_end=datetime(2026, 12, 1, tzinfo=dt_timezone.utc),
        )

    def headers(self):
        response = login(self.admin.username, self.password)
        self.assertEqual(response.status_code, 200, response.content)
        return {"HTTP_AUTHORIZATION": "Bearer " + response.json()["token"]}

    def channel(self, name="p6-email", kind="email", **extra):
        payload = {"name": name, "type": kind, "endpoint_masked": "masked@example.test"}
        payload.update(extra)
        response = Client().post(
            "/api/v1/notifications/channels", payload,
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["id"]

    def template(self, name="p6-fa", lang="fa", **extra):
        payload = {
            "name": name, "lang": lang,
            "subject": "{{user_name}} threshold {{threshold_percent}}%",
            "body": "Service {{service_public_id}} used {{used_percent}}%",
        }
        payload.update(extra)
        response = Client().post(
            "/api/v1/notifications/templates", payload,
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["id"]

    def send(self, channel_id=None, template_id=None, recipient="user", variables=None):
        payload = {
            "service_id": self.service.id, "event_type": "quota",
            "channel_id": channel_id or self.channel(),
            "template_id": template_id or self.template(),
            "recipient": recipient,
            "variables": variables or {
                "user_name": "Reza", "threshold_percent": 80,
                "service_public_id": self.service.public_id, "used_percent": 82.5,
            },
        }
        return Client().post(
            "/api/v1/notifications/send", payload,
            content_type="application/json", **self.headers(),
        )


class ChannelTests(BasePhase6):
    def test_create_and_list(self):
        channel_id = self.channel()
        response = Client().get("/api/v1/notifications/channels", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIn(channel_id, [c["id"] for c in response.json()["channels"]])

    def test_all_channel_types(self):
        for index, kind in enumerate(("email", "sms", "telegram", "webhook")):
            self.channel("p6-" + kind, kind)
        response = Client().get("/api/v1/notifications/channels", **self.headers())
        self.assertEqual(
            {c["type"] for c in response.json()["channels"]},
            {"email", "sms", "telegram", "webhook"},
        )

    def test_update_toggle_delete(self):
        channel_id = self.channel()
        response = Client().patch(
            "/api/v1/notifications/channels/%d" % channel_id,
            {"name": "renamed"}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["name"], "renamed")
        response = Client().post(
            "/api/v1/notifications/channels/%d/toggle" % channel_id,
            {"is_active": False}, content_type="application/json", **self.headers(),
        )
        self.assertFalse(response.json()["is_active"])
        response = Client().delete(
            "/api/v1/notifications/channels/%d" % channel_id, **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json()["deleted"])

    def test_invalid_type_rejected(self):
        response = Client().post(
            "/api/v1/notifications/channels",
            {"name": "bad", "type": "carrier_pigeon"},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_secret_field_rejected(self):
        response = Client().post(
            "/api/v1/notifications/channels",
            {"name": "bad", "type": "email", "api_token": "abc"},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)


class TemplateTests(BasePhase6):
    def test_create_fa_and_en(self):
        self.template("p6-fa", "fa")
        self.template("p6-en", "en", subject="{{user_name}} alert",
                      body="Used {{used_percent}} percent")
        response = Client().get("/api/v1/notifications/templates", **self.headers())
        langs = {t["lang"] for t in response.json()["templates"]}
        self.assertEqual(langs, {"fa", "en"})

    def test_update_and_delete(self):
        template_id = self.template()
        response = Client().patch(
            "/api/v1/notifications/templates/%d" % template_id,
            {"body": "Updated {{used_percent}}"}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        response = Client().delete(
            "/api/v1/notifications/templates/%d" % template_id, **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(template_get(template_id))

    def test_unknown_variable_rejected(self):
        response = Client().post(
            "/api/v1/notifications/templates",
            {"name": "bad", "lang": "en", "subject": "Hi {{password}}", "body": "x"},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_secret_in_template_rejected(self):
        response = Client().post(
            "/api/v1/notifications/templates",
            {"name": "bad", "lang": "en", "subject": "token=abcdef", "body": "x"},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_render_fills_variables(self):
        template = template_get(self.template())
        subject, body = render_template(template, {
            "user_name": "Reza", "threshold_percent": 80,
            "service_public_id": self.service.public_id, "used_percent": 82.5,
        })
        self.assertIn("Reza", subject)
        self.assertIn(self.service.public_id, body)
        self.assertNotIn("{{", body)

    def test_missing_variable_rejected(self):
        template = template_get(self.template())
        with self.assertRaises(ValueError):
            render_template(template, {"user_name": "Reza"})


class PreferenceTests(BasePhase6):
    def test_defaults_and_update(self):
        response = Client().get(
            "/api/v1/notifications/preferences?service_id=%d" % self.service.id, **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["threshold"], 80)
        response = Client().post(
            "/api/v1/notifications/preferences/update",
            {"service_id": self.service.id, "lang": "en", "threshold": 90,
             "channels": [{"type": "email", "enabled": False},
                          {"type": "sms", "enabled": True}]},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        prefs = response.json()
        self.assertEqual(prefs["lang"], "en")
        self.assertEqual(prefs["threshold"], 90)
        by_kind = {c["type"]: c["enabled"] for c in prefs["channels"]}
        self.assertFalse(by_kind["email"])
        self.assertTrue(by_kind["sms"])

    def test_invalid_threshold_rejected(self):
        response = Client().post(
            "/api/v1/notifications/preferences/update",
            {"service_id": self.service.id, "threshold": 77},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_prefs_do_not_expose_pii(self):
        prefs = prefs_get(self.service.id)
        text = str(prefs)
        self.assertNotIn(self.customer.display_name, text)
        self.assertNotIn("password", text.lower())


class DeliveryTests(BasePhase6):
    def test_mock_send_queues_event(self):
        response = self.send()
        self.assertEqual(response.status_code, 202, response.content)
        body = response.json()
        self.assertFalse(body["real_delivery"])
        event = OutboxEvents.objects.get(id=body["event_id"])
        self.assertEqual(event.status, "pending")
        self.assertNotIn("token", str(event.payload).lower())

    def test_idempotent_send(self):
        channel_id = self.channel()
        template_id = self.template()
        first = self.send(channel_id, template_id).json()
        second = self.send(channel_id, template_id).json()
        self.assertEqual(first["event_id"], second["event_id"])
        self.assertTrue(second["idempotent_replay"])
        self.assertEqual(OutboxEvents.objects.filter(
            aggregate_type="notification").count(), 1)

    def test_admin_recipient(self):
        response = self.send(recipient="admin")
        self.assertEqual(response.status_code, 202, response.content)
        event = OutboxEvents.objects.get(id=response.json()["event_id"])
        self.assertEqual(event.payload["recipient"], "admin")

    @override_settings(DEMO_MODE=True)
    def test_dispatch_is_mock_only(self):
        self.send()
        processed, recovered = dispatch_notifications()
        self.assertEqual(len(processed), 1)
        event = OutboxEvents.objects.first()
        self.assertEqual(event.status, "sent")
        logs = SystemLogs.objects.filter(component="notifier")
        self.assertTrue(any("no email/SMS/Telegram/webhook" in log.message for log in logs))

    @override_settings(DEMO_MODE=True)
    def test_retry_after_failure(self):
        self.send()
        event = OutboxEvents.objects.first()
        fail_notification(event, "mock channel error")
        self.assertEqual(event.status, "failed")
        response = Client().post(
            "/api/v1/notifications/queue/%d/retry" % event.id,
            {}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        dispatch_notifications()
        event.refresh_from_db()
        self.assertEqual(event.status, "sent")

    @override_settings(DEMO_MODE=True)
    def test_dead_after_six_failures(self):
        self.send()
        event = OutboxEvents.objects.first()
        for _ in range(6):
            fail_notification(event, "mock error")
        self.assertEqual(event.status, "dead")
        response = Client().post(
            "/api/v1/notifications/queue/%d/retry" % event.id,
            {}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(OutboxEvents.objects.get(id=event.id).status, "pending")

    @override_settings(DEMO_MODE=True)
    def test_crash_recovery(self):
        self.send()
        event = OutboxEvents.objects.first()
        event.status = "running"
        event.lease_until = datetime.now(dt_timezone.utc) - timedelta(seconds=5)
        event.save(update_fields=["status", "lease_until"])
        processed, recovered = dispatch_notifications()
        self.assertEqual(len(recovered), 1)
        self.assertEqual(len(processed), 1)
        self.assertEqual(OutboxEvents.objects.get(id=event.id).status, "sent")

    def test_dispatch_skipped_in_production(self):
        # DEMO_MODE off (the default): an event with no real delivery
        # channel (no SMTP) must stay pending, never fake "sent"
        # (user, 2026-12-07).
        self.send()
        processed, _recovered = dispatch_notifications()
        self.assertEqual(processed, [])
        event = OutboxEvents.objects.first()
        self.assertEqual(event.status, "pending")
        self.assertEqual(event.last_error, "no delivery channel configured")

    def test_inactive_channel_rejected(self):
        channel_id = self.channel()
        Client().post(
            "/api/v1/notifications/channels/%d/toggle" % channel_id,
            {"is_active": False}, content_type="application/json", **self.headers(),
        )
        response = self.send(channel_id=channel_id)
        self.assertEqual(response.status_code, 400, response.content)


class HistoryTests(BasePhase6):
    @override_settings(DEMO_MODE=True)
    def test_history_json(self):
        self.send()
        dispatch_notifications()
        response = Client().get("/api/v1/notifications/history", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        rows = response.json()["rows"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["status"], "sent")
        self.assertEqual(rows[0]["channel_type"], "email")

    @override_settings(DEMO_MODE=True)
    def test_history_csv(self):
        self.send()
        response = Client().get(
            "/api/v1/notifications/history?output=csv", **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIn("text/csv", response["Content-Type"])
        self.assertIn("channel_type", response.content.decode())

    def test_history_status_filter(self):
        self.send()
        response = Client().get(
            "/api/v1/notifications/history?status=pending", **self.headers()
        )
        self.assertEqual(len(response.json()["rows"]), 1)
        response = Client().get(
            "/api/v1/notifications/history?status=dead", **self.headers()
        )
        self.assertEqual(len(response.json()["rows"]), 0)

    def test_history_type_filter(self):
        self.send()
        response = Client().get(
            "/api/v1/notifications/history?type=quota", **self.headers()
        )
        self.assertEqual(len(response.json()["rows"]), 1)
        response = Client().get(
            "/api/v1/notifications/history?type=other", **self.headers()
        )
        self.assertEqual(len(response.json()["rows"]), 0)

    @override_settings(DEMO_MODE=True)
    def test_history_never_contains_secret(self):
        self.send()
        dispatch_notifications()
        rows = notification_history()
        self.assertNotIn("password", str(rows).lower())
        self.assertNotIn("token", str(rows).lower())


class PermissionTests(BasePhase6):
    def test_unauthenticated_denied(self):
        response = Client().get("/api/v1/notifications/channels")
        self.assertEqual(response.status_code, 403, response.content)

    def test_missing_permission_denied(self):
        limited = make_admin("p6limited")
        role, _ = Roles.objects.get_or_create(code="p6_reader", defaults={"name_en": "p6 reader"})
        AdminRoles.objects.create(admin_id=limited, role_id=role)
        token = login(limited.username).json()["token"]
        response = Client().get(
            "/api/v1/notifications/channels",
            **{"HTTP_AUTHORIZATION": "Bearer " + token},
        )
        self.assertEqual(response.status_code, 403, response.content)
