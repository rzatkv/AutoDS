"""Phase 7 security tests — IDOR, CSRF, XSS patterns, permissions, session, Docker, OpenAPI.

All checks run against the isolated autods_test database and the local repo only.
"""
import hashlib
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone as dt_timezone
from pathlib import Path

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

from core.auth_login import _client_ip
from core.models import Admin
from core.models_generated import (
    AdminRoles, AdminSessions, AuditLogs, Customers, NfsenSources,
    Permissions, RolePermissions, Roles, Services, TrafficRawUsage,
)
from core.phase3_engine import TemplateError, validate_variable
from core.phase4_services import ensure_period, recompute_aggregates
from core.rate_limit import reset_rate_limits

PERMS = (
    "usage.read", "usage.write", "reports.read", "settings.manage",
    "audit.read", "nfsen.read", "services.read",
)
P1 = datetime(2026, 11, 20, tzinfo=dt_timezone.utc)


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


def login(username, password):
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


class BaseSecurity(TestCase):

    def setUp(self):
        # Fresh 60/min IP/user throttle budget per test (the limiter is
        # in-memory and shared across the whole test process).
        reset_rate_limits()
    password = "Correct-Horse-1"

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("p7admin")
        role = Roles.objects.get_or_create(code="super_admin", defaults={"name_en": "super admin"})[0]
        grant_all(role)
        AdminRoles.objects.create(admin_id=cls.admin, role_id=role)
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="p7-src", collector_host="127.0.0.1",
            flow_version="v9", data_root="/tmp/p7-mock",
        )
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=991300,
            customer_type="unknown", display_name="P7 Customer",
        )
        cls.service_a = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-991300",
            whmcs_service_id=991300, customer_id=cls.customer,
            nfsen_source_id=cls.source, package="lab", status="active",
            monthly_quota_bytes=1000000, quota_direction="total",
            billing_cycle="monthly",
            period_start=datetime(2026, 11, 1, tzinfo=dt_timezone.utc),
            period_end=datetime(2026, 12, 1, tzinfo=dt_timezone.utc),
        )
        cls.service_b = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-991301",
            whmcs_service_id=991301, customer_id=cls.customer,
            nfsen_source_id=cls.source, package="lab", status="active",
            monthly_quota_bytes=1000000, quota_direction="total",
            billing_cycle="monthly",
            period_start=cls.service_a.period_start,
            period_end=cls.service_a.period_end,
        )
        TrafficRawUsage.objects.create(
            service_id=int(cls.service_a.id), nfsen_source_id=int(cls.source.id),
            bucket_start=P1, bytes_in=100, bytes_out=50,
        )
        TrafficRawUsage.objects.create(
            service_id=int(cls.service_b.id), nfsen_source_id=int(cls.source.id),
            bucket_start=P1, bytes_in=900, bytes_out=900,
        )
        ensure_period(cls.service_a)
        ensure_period(cls.service_b)
        recompute_aggregates(cls.service_a)

    def headers(self):
        response = login(self.admin.username, self.password)
        self.assertEqual(response.status_code, 200, response.content)
        return {"HTTP_AUTHORIZATION": "Bearer " + response.json()["token"]}


class SessionSecurityTests(TestCase):

    def setUp(self):
        # Fresh 60/min IP/user throttle budget per test (the limiter is
        # in-memory and shared across the whole test process).
        reset_rate_limits()
    def test_samesite_is_strict(self):
        self.assertEqual(dj_settings.SESSION_COOKIE_SAMESITE, "Strict")
        self.assertIn(dj_settings.SESSION_COOKIE_SAMESITE, ("Strict", "Lax", "None"))

    def test_cookie_flags(self):
        self.assertTrue(dj_settings.SESSION_COOKIE_HTTPONLY)
        self.assertTrue(dj_settings.SESSION_COOKIE_SECURE)
        self.assertEqual(dj_settings.SESSION_COOKIE_AGE, 12 * 3600)
        self.assertTrue(dj_settings.SESSION_EXPIRE_AT_BROWSER_CLOSE)
        self.assertTrue(dj_settings.CSRF_COOKIE_SECURE)
        self.assertTrue(dj_settings.CSRF_COOKIE_HTTPONLY)

    def test_ssl_flags_are_env_gated_in_lab(self):
        self.assertFalse(dj_settings.SECURE_SSL_REDIRECT)
        self.assertEqual(dj_settings.SECURE_HSTS_SECONDS, 0)

    def test_xff_not_trusted_by_default(self):
        self.assertFalse(dj_settings.AUTODS_TRUST_X_FORWARDED_FOR)
        request = type("R", (), {"META": {
            "HTTP_X_FORWARDED_FOR": "203.0.113.99", "REMOTE_ADDR": "127.0.0.1",
        }})()
        self.assertEqual(_client_ip(request), "127.0.0.1")

    def test_session_token_is_hashed(self):
        admin = make_admin("p7token")
        good = login(admin.username, "Correct-Horse-1")
        token = good.json()["token"]
        hashes = list(AdminSessions.objects.values_list("token_hash", flat=True))
        self.assertNotIn(token, hashes)
        self.assertIn(hashlib.sha256(token.encode()).hexdigest(), hashes)

    def test_cookie_only_request_is_denied(self):
        client = Client()
        client.cookies["autods_session"] = "forged"
        response = client.get("/api/v1/usage/summary?service_id=1")
        self.assertEqual(response.status_code, 403, response.content)


class HardeningTests(TestCase):

    def setUp(self):
        # Fresh 60/min IP/user throttle budget per test (the limiter is
        # in-memory and shared across the whole test process).
        reset_rate_limits()
    def test_csrf_middleware_present(self):
        self.assertIn(
            "django.middleware.csrf.CsrfViewMiddleware", dj_settings.MIDDLEWARE
        )

    def test_no_permissive_cors_app(self):
        self.assertNotIn("corsheaders", dj_settings.INSTALLED_APPS)

    def test_password_validators(self):
        names = [item["NAME"] for item in dj_settings.AUTH_PASSWORD_VALIDATORS]
        self.assertIn("django.contrib.auth.password_validation.MinimumLengthValidator", names)
        min_length = dj_settings.AUTH_PASSWORD_VALIDATORS[0]["OPTIONS"]["min_length"]
        self.assertGreaterEqual(min_length, 12)

    def test_security_headers_flags(self):
        self.assertEqual(dj_settings.X_FRAME_OPTIONS, "DENY")
        self.assertTrue(dj_settings.SECURE_CONTENT_TYPE_NOSNIFF)

    def test_static_scan_no_dangerous_patterns(self):
        forbidden = (
            "innerHTML", "dangerouslySetInnerHTML", "os.system(", "shell=True",
            "pickle.load", "eval(", "exec(",
        )
        for path in (_REPO_ROOT / "backend" / "core").glob("*.py"):
            if "tests" in path.name:
                continue
            text = path.read_text(encoding="utf-8")
            for pattern in forbidden:
                self.assertNotIn(pattern, text, "%s contains %s" % (path.name, pattern))


class AuthorizationTests(BaseSecurity):
    def test_idor_summary_scoped_to_requested_service(self):
        response = Client().get(
            "/api/v1/usage/summary?service_id=%d" % self.service_a.id,
            **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["public_id"], self.service_a.public_id)
        self.assertEqual(body["used_bytes"], 150)
        self.assertNotEqual(body["public_id"], self.service_b.public_id)

    def test_idor_report_scoped_to_requested_service(self):
        response = Client().get(
            "/api/v1/reports/usage?service_id=%d&granularity=daily&output=json"
            % self.service_a.id,
            **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        total = sum(row["bytes_total"] for row in response.json()["rows"])
        self.assertEqual(total, 150)

    def test_permission_denied(self):
        limited = make_admin("p7limited")
        role, _ = Roles.objects.get_or_create(code="p7_reader", defaults={"name_en": "reader"})
        AdminRoles.objects.create(admin_id=limited, role_id=role)
        token = login(limited.username, self.password).json()["token"]
        response = Client().get(
            "/api/v1/usage/summary?service_id=%d" % self.service_a.id,
            **{"HTTP_AUTHORIZATION": "Bearer " + token},
        )
        self.assertEqual(response.status_code, 403, response.content)

    def test_xss_variable_rejected(self):
        with self.assertRaises(TemplateError):
            validate_variable("policy_name", "<script>alert(1)</script>")

    def test_audit_log_contains_no_password(self):
        secret = "NeverLogThis-12345"
        login(self.admin.username, secret)
        rows = AuditLogs.objects.filter(action="auth.login.failure")
        self.assertGreaterEqual(rows.count(), 1)
        self.assertNotIn(secret, str(list(rows.values("action", "object_id"))))

    def test_rate_limit_login_lockout(self):
        for _ in range(5):
            response = login(self.admin.username, "wrong-password")
        self.assertEqual(response.status_code, 423, response.content)
        self.assertEqual(response.json()["status"], "locked")


class DockerSecurityTests(TestCase):
    def test_dockerfile_non_root_and_pinned(self):
        text = (_REPO_ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")
        self.assertIn("USER autods", text)
        self.assertNotIn("USER root", text)
        self.assertIn("FROM python:3.12-slim", text)

    def test_compose_ports_are_loopback_only(self):
        import yaml
        spec = yaml.safe_load((_REPO_ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
        for name, service in spec["services"].items():
            for port in service.get("ports", []):
                self.assertTrue(
                    str(port).startswith("127.0.0.1:"),
                    "%s publishes %s" % (name, port),
                )

    def test_compose_no_privileged_and_internal_network(self):
        import yaml
        spec = yaml.safe_load((_REPO_ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
        for name, service in spec["services"].items():
            self.assertNotEqual(service.get("privileged"), True)
            self.assertIn("autods_lab_net", service.get("networks", []))

    def test_db_and_redis_have_no_host_ports(self):
        import yaml
        spec = yaml.safe_load((_REPO_ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
        self.assertNotIn("ports", spec["services"]["db"])
        self.assertNotIn("ports", spec["services"]["redis"])


class OpenApiSecurityTests(TestCase):
    def test_both_openapi_files_validate(self):
        import yaml
        from openapi_spec_validator import validate
        for name in ("openapi.yaml", "openapi-auth.yaml"):
            spec = yaml.safe_load((_REPO_ROOT / "docs" / name).read_text(encoding="utf-8"))
            validate(spec)


class DefaultAuthTests(TestCase):
    """Fail-closed default authentication (settings hardening)."""

    def test_default_auth_is_session_authentication(self):
        auth = dj_settings.REST_FRAMEWORK["DEFAULT_AUTHENTICATION_CLASSES"]
        self.assertIn("core.auth_permissions.SessionAuthentication", auth)

    def test_tls_check_warns_when_debug_off_and_flags_off(self):
        from django.test import override_settings

        from core.apps import check_autods_tls_settings

        with override_settings(DEBUG=False, SECURE_SSL_REDIRECT=False,
                               SECURE_HSTS_SECONDS=0):
            ids = {w.id for w in check_autods_tls_settings(None)}
        self.assertEqual(ids, {"core.W001", "core.W002"})

    def test_tls_check_silent_when_flags_on(self):
        from django.test import override_settings

        from core.apps import check_autods_tls_settings

        with override_settings(DEBUG=False, SECURE_SSL_REDIRECT=True,
                               SECURE_HSTS_SECONDS=31536000):
            self.assertEqual(check_autods_tls_settings(None), [])

    def test_tls_check_silent_in_debug_lab(self):
        from django.test import override_settings

        from core.apps import check_autods_tls_settings

        with override_settings(DEBUG=True, SECURE_SSL_REDIRECT=False,
                               SECURE_HSTS_SECONDS=0):
            self.assertEqual(check_autods_tls_settings(None), [])


class EnvEncryptionKeyTests(TestCase):
    """AUTODS_ENCRYPTION_KEY (env) as an alternative to the key file."""

    KEY_A = bytes(range(32))
    KEY_B = bytes(range(32, 64))

    def setUp(self):
        import core.crypto as crypto
        import core.hmac_hash as hmac_hash

        self._saved = (crypto._KEY_CACHE, hmac_hash._KEY_CACHE)
        crypto._KEY_CACHE = None
        hmac_hash._KEY_CACHE = None

    def tearDown(self):
        import core.crypto as crypto
        import core.hmac_hash as hmac_hash

        crypto._KEY_CACHE, hmac_hash._KEY_CACHE = self._saved

    def test_env_key_base64_round_trip(self):
        import base64

        from django.test import override_settings

        from core.crypto import decrypt, encrypt

        with override_settings(
            AUTODS_ENCRYPTION_KEY=base64.b64encode(self.KEY_A).decode(),
            AUTODS_ENCRYPTION_KEY_FILE="",
        ):
            self.assertEqual(decrypt(encrypt(b"hello")), b"hello")

    def test_env_key_hex_round_trip(self):
        from django.test import override_settings

        from core.crypto import decrypt, encrypt

        with override_settings(
            AUTODS_ENCRYPTION_KEY=self.KEY_A.hex(),
            AUTODS_ENCRYPTION_KEY_FILE="",
        ):
            self.assertEqual(decrypt(encrypt(b"hello")), b"hello")

    def test_env_key_wins_over_key_file(self):
        import base64
        import tempfile

        from django.test import override_settings

        import core.crypto as crypto

        with tempfile.NamedTemporaryFile(delete=False) as fh:
            fh.write(self.KEY_B)
            path = fh.name
        try:
            with override_settings(
                AUTODS_ENCRYPTION_KEY=base64.b64encode(self.KEY_A).decode(),
                AUTODS_ENCRYPTION_KEY_FILE=path,
            ):
                crypto._KEY_CACHE = None
                self.assertEqual(crypto._load_key(), self.KEY_A)
        finally:
            os.unlink(path)

    def test_invalid_env_key_rejected(self):
        from django.core.exceptions import ImproperlyConfigured
        from django.test import override_settings

        import core.crypto as crypto

        with override_settings(
            AUTODS_ENCRYPTION_KEY="too-short", AUTODS_ENCRYPTION_KEY_FILE=""
        ):
            crypto._KEY_CACHE = None
            with self.assertRaises(ImproperlyConfigured):
                crypto._load_key()

    def test_blind_index_uses_env_key(self):
        import base64

        from django.test import override_settings

        from core.hmac_hash import blind_index

        with override_settings(
            AUTODS_ENCRYPTION_KEY=base64.b64encode(self.KEY_A).decode(),
            AUTODS_ENCRYPTION_KEY_FILE="",
        ):
            first = blind_index("+989121234567")
            import core.hmac_hash as hmac_hash

            hmac_hash._KEY_CACHE = None
            self.assertEqual(blind_index("+989121234567"), first)
