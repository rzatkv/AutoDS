"""Phase 7 completion tests — global DRF rate limiting (per IP and per user)."""
import os
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone as dt_timezone
from unittest.mock import patch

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

from core.models import Admin
from core.models_generated import (
    AdminRoles, Customers, NfsenSources, Permissions, RolePermissions,
    Roles, Services, SystemLogs,
)
from core.rate_limit import reset_rate_limits

LIMIT = 60


def make_admin(username, password="Correct-Horse-1"):
    admin = Admin(username=username, email=username + "@autods.test",
                  full_name=username.title(), is_active=True)
    admin.set_password(password)
    admin.full_clean(exclude=["uuid"])
    admin.save()
    return admin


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


@override_settings(AUTODS_RATE_LIMIT_ENABLED=True)
class RateLimitTests(TestCase):
    password = "Correct-Horse-1"

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("p7rl-admin")
        cls.other = make_admin("p7rl-other")
        role = Roles.objects.get_or_create(
            code="super_admin", defaults={"name_en": "super admin"})[0]
        for code in ("usage.read", "usage.write", "services.read", "nfsen.read"):
            perm, _ = Permissions.objects.get_or_create(code=code, defaults={"description": code})
            RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)
        AdminRoles.objects.create(admin_id=cls.admin, role_id=role)
        AdminRoles.objects.create(admin_id=cls.other, role_id=role)
        source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="p7rl-src", collector_host="127.0.0.1",
            flow_version="v9", data_root="/tmp/p7rl",
        )
        customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=991400,
            customer_type="unknown", display_name="P7 RL Customer",
        )
        cls.service = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-991400",
            whmcs_service_id=991400, customer_id=customer,
            nfsen_source_id=source, package="lab", status="active",
            monthly_quota_bytes=1000, quota_direction="total",
            billing_cycle="monthly",
            period_start=datetime(2026, 11, 1, tzinfo=dt_timezone.utc),
            period_end=datetime(2026, 12, 1, tzinfo=dt_timezone.utc),
        )

    def setUp(self):
        reset_rate_limits()
        self._tokens = {}

    def token(self, admin=None):
        admin = admin or self.admin
        if admin.id not in self._tokens:
            response = login(admin.username, self.password)
            self.assertEqual(response.status_code, 200, response.content)
            self._tokens[admin.id] = response.json()["token"]
            # The login request itself must not consume the rate-limit window
            # under test; dedicated tests start from a clean window.
            reset_rate_limits()
        return self._tokens[admin.id]

    def get_usage(self, admin=None, ip=None):
        headers = {"HTTP_AUTHORIZATION": "Bearer " + self.token(admin)}
        extra = {"REMOTE_ADDR": ip} if ip else {}
        extra.update(headers)
        return Client().get(
            "/api/v1/usage/summary?service_id=%d" % self.service.id, **extra
        )

    def test_default_limit_setting(self):
        self.assertEqual(dj_settings.AUTODS_API_RATE_LIMIT_PER_MIN, LIMIT)
        # Authenticated admins poll every 30s from every mounted live
        # hook, so their default limit is higher (live 429s, user
        # 2026-12-07: two dashboard tabs alone exceed 60/min).
        self.assertEqual(dj_settings.AUTODS_API_RATE_LIMIT_PER_MIN_AUTH, 300)

    @override_settings(AUTODS_API_RATE_LIMIT_PER_MIN_AUTH=3)
    def test_authenticated_limit_uses_auth_setting(self):
        # The per-user AND per-IP buckets both use the auth limit for a
        # logged-in admin: 3 requests pass, the 4th is throttled.
        codes = [self.get_usage().status_code for _ in range(3)]
        self.assertTrue(all(code == 200 for code in codes), codes)
        response = self.get_usage()
        self.assertEqual(response.status_code, 429, response.content)
        self.assertIn("Retry-After", response)

    @override_settings(AUTODS_API_RATE_LIMIT_PER_MIN=3)
    def test_anonymous_limit_uses_anonymous_setting(self):
        # Anonymous callers keep the 60/min default (3 here via
        # override): the public captcha config is a read-only,
        # side-effect-free endpoint to exercise the IP bucket without
        # credentials. The user throttle never applies anonymously.
        codes = [
            Client().get("/api/v1/auth/captcha/config").status_code
            for _ in range(3)
        ]
        self.assertTrue(all(code == 200 for code in codes), codes)
        response = Client().get("/api/v1/auth/captcha/config")
        self.assertEqual(response.status_code, 429, response.content)
        self.assertIn("Retry-After", response)

    # The authenticated tests below run against the 60/min anonymous
    # limit value (via override) so they stay fast; the real auth
    # default is 300 (see test_default_limit_setting).
    @override_settings(AUTODS_API_RATE_LIMIT_PER_MIN_AUTH=60)
    def test_exceeding_limit_returns_429(self):
        codes = [self.get_usage().status_code for _ in range(LIMIT)]
        self.assertTrue(all(code == 200 for code in codes), codes[-5:])
        response = self.get_usage()
        self.assertEqual(response.status_code, 429, response.content)
        self.assertIn("Retry-After", response)

    @override_settings(AUTODS_API_RATE_LIMIT_PER_MIN_AUTH=60)
    def test_rate_limit_is_logged(self):
        for _ in range(LIMIT):
            self.get_usage()
        self.get_usage()
        logs = SystemLogs.objects.filter(message="rate limit exceeded")
        self.assertGreaterEqual(logs.count(), 1)
        ctx = logs.first().context
        self.assertIn("scope", ctx)
        self.assertIn("identity_hash", ctx)
        self.assertEqual(ctx["limit"], LIMIT)

    @override_settings(AUTODS_API_RATE_LIMIT_PER_MIN_AUTH=60)
    def test_recovery_after_window(self):
        for _ in range(LIMIT):
            self.get_usage()
        self.assertEqual(self.get_usage().status_code, 429)
        with patch("core.rate_limit._now", return_value=time.monotonic() + 120):
            response = self.get_usage()
        self.assertEqual(response.status_code, 200, response.content)

    @override_settings(AUTODS_API_RATE_LIMIT_PER_MIN_AUTH=60)
    def test_ip_based_limit(self):
        token = self.token()
        # Isolate the IP throttle: this test is about per-IP windows only.
        with patch("core.rate_limit.UserRateThrottle._identity", return_value=None):
            for ip in ("203.0.113.10", "203.0.113.11"):
                codes = []
                for _ in range(LIMIT):
                    response = Client().get(
                        "/api/v1/usage/summary?service_id=%d" % self.service.id,
                        **{"HTTP_AUTHORIZATION": "Bearer " + token,
                           "REMOTE_ADDR": ip},
                    )
                    codes.append(response.status_code)
                self.assertTrue(all(code == 200 for code in codes), codes[-5:])
                self.assertEqual(Client().get(
                    "/api/v1/usage/summary?service_id=%d" % self.service.id,
                    **{"HTTP_AUTHORIZATION": "Bearer " + token,
                       "REMOTE_ADDR": ip},
                ).status_code, 429)

    @override_settings(AUTODS_API_RATE_LIMIT_PER_MIN_AUTH=60)
    def test_user_based_limit(self):
        for admin, ip in ((self.admin, "198.51.100.10"),
                          (self.other, "198.51.100.11")):
            for _ in range(LIMIT):
                self.assertEqual(self.get_usage(admin, ip).status_code, 200)
            self.assertEqual(self.get_usage(admin, ip).status_code, 429)

    def test_whmcs_hmac_endpoints_are_exempt(self):
        for _ in range(LIMIT + 10):
            response = Client(raise_request_exception=False).post(
                "/api/v1/whmcs/dry-run", {}, content_type="application/json",
                REMOTE_ADDR="192.0.2.50",
            )
            self.assertNotEqual(response.status_code, 429)

    def test_openapi_still_valid(self):
        from pathlib import Path
        import yaml
        from openapi_spec_validator import validate
        for name in ("openapi.yaml", "openapi-auth.yaml"):
            spec = yaml.safe_load((_REPO_ROOT / "docs" / name).read_text(encoding="utf-8"))
            validate(spec)
