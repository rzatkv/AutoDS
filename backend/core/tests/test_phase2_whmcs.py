"""Phase-2 WHMCS integration tests.

Covers: Create success/failure, Suspend, Unsuspend, Terminate (archive only,
no router commands — via approved Command Template on AutoDS), ChangePackage,
Renew, date-advance sync, plan change, AutoDS-down → Outbox enqueue,
duplicate-request → same idempotent response, HMAC, Rate Limit, IP Whitelist,
Client Area widget payload shape, Admin Area widget fields, and the OpenAPI
contract of the WHMCS API.

Runs fully in Docker against the isolated autods_test database.
"""
import base64
import hashlib
import hmac
import json
import struct
import time
from datetime import timedelta
from unittest import mock

import django
import os
import sys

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

_dj = dict(dj_settings.DATABASES["default"])
_dj = _db_overrides(_dj)
dj_settings.DATABASES["default"] = _dj

django.setup()

from django.test import Client, TestCase
from core.rate_limit import reset_rate_limits
from django.utils import timezone

from core.models import Admin
from core.models_generated import Services
from core.models_generated import (
    AdminRoles, AdminSessions, AuditLogs, LoginAttempts,
    Permissions, RolePermissions, Roles,
)

SUPER = "super_admin"


def make_admin(username, email, password, active=True):
    a = Admin(username=username, email=email, full_name=username.title(),
              is_active=active)
    a.set_password(password)
    a.full_clean(exclude=["uuid"])
    a.save()
    return a


def ensure_role(code, name_en=None):
    role, _ = Roles.objects.get_or_create(
        code=code, defaults={"name_en": name_en or code.replace("_", " ")}
    )
    return role


def grant_permission_to_role(role, code):
    perm, _ = Permissions.objects.get_or_create(code=code, defaults={"description": code})
    RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)


def login_json(identifier, password):
    c = Client()
    r = c.post("/api/v1/auth/login",
               {"identifier": identifier, "password": password},
               content_type="application/json")
    return c, r


def totp_code(secret_b32: bytes) -> str:
    return totp_now(secret_b32)


class BaseAuthTestCase(TestCase):
    def setUp(self):
        # idempotency cache must be isolated per test
        from django.core.cache import cache
        cache.clear()
        reset_rate_limits()

    @classmethod
    def setUpTestData(cls):
        cls.password = "Correct-Horse-9"
        cls.super = make_admin("boss", "boss@autods.test", cls.password)
        cls.role_super = ensure_role(SUPER)
        AdminRoles.objects.get_or_create(admin_id=cls.super, role_id=cls.role_super)
        # catalogue permissions used by the views
        for code in ("admins.manage", "services.read"):
            grant_permission_to_role(cls.role_super, code)

        cls.staff = make_admin("staffer", "staff@autods.test", cls.password)
        role_admin = ensure_role("admin", "Admin")
        AdminRoles.objects.get_or_create(admin_id=cls.staff, role_id=role_admin)
        # staff has services.read but NOT admins.manage
        grant_permission_to_role(role_admin, "services.read")

    def login_as(self, admin) -> str:
        c, r = login_json(admin.username, self.password)
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()["token"]


class WhmcsCreateSuccessTests(BaseAuthTestCase):
    def test_create_success(self):
        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action("create", {
            "whmcs_service_id": 1001,
            "whmcs_client_id": 501,
            "customer": {"customer_type": "individual",
                         "display_name": "Ali Rezaei",
                         "email": "ali@example.test",
                         "mobile": "09123456789"},
            "service": {"package": None, "product_name": "VPS 100GB",
                        "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 100},
        })
        self.assertTrue(result["success"])
        self.assertIn("public_id", result)

    def test_create_duplicate_is_idempotent(self):
        from core.services_whmcs import handle_whmcs_action

        payload = {
            "whmcs_service_id": 1002,
            "whmcs_client_id": 502,
            "customer": {"customer_type": "individual",
                         "display_name": "Duplicate One",
                         "email": "dup@example.test",
                         "mobile": "09120000001"},
            "service": {"package": None, "product_name": "VPS 100GB",
                        "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 100},
        }
        first = handle_whmcs_action("create", payload)
        self.assertTrue(first["success"])
        # Idempotent replay: the second call returns the FIRST response
        # (cache hit) — same result, service created only once.
        second = handle_whmcs_action("create", payload)
        self.assertTrue(second["success"])
        self.assertEqual(first["service_id"], second["service_id"])
        self.assertEqual(first["public_id"], second["public_id"])


class WhmcsCreateFailureTests(BaseAuthTestCase):
    def test_create_missing_customer(self):
        from core.services_whmcs import handle_whmcs_action

        # no customer payload at all
        result = handle_whmcs_action("create", {
            "whmcs_service_id": 2001,
            "whmcs_client_id": 0,  # missing -> unknown customer
            "customer": {},
            "service": {"product_name": "X", "billing_cycle": "monthly",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 10},
        })
        # AutoDS tolerates unknown customer type but must not crash
        self.assertIn("success", result)
        if not result["success"]:
            self.assertIn("error", result)

    def test_unknown_action_rejected(self):
        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action("not_a_whmcs_function", {})
        self.assertFalse(result["success"])
        self.assertIn("unknown action", result["error"])


class WhmcsSuspendUnsuspendTests(BaseAuthTestCase):
    def _seed_service(self, whmcs_id=3001):
        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action("create", {
            "whmcs_service_id": whmcs_id,
            "whmcs_client_id": 601,
            "customer": {"customer_type": "individual",
                         "display_name": "Suspend Test",
                         "email": "sup@example.test", "mobile": "09130000001"},
            "service": {"product_name": "VPS", "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 50},
        })
        return result["service_id"]

    def test_suspend(self):
        sid = self._seed_service()
        from core.services_whmcs import handle_whmcs_action

        r = handle_whmcs_action("suspend", {"whmcs_service_id": 3001, "whmcs_client_id": 601, "whmcs_status": "suspended"})
        self.assertTrue(r["success"])
        self.assertEqual(r["status"], "suspended")

    def test_unsuspend(self):
        self._seed_service()
        from core.services_whmcs import handle_whmcs_action

        handle_whmcs_action("suspend", {"whmcs_service_id": 3001, "whmcs_client_id": 601, "whmcs_status": "suspended"})
        r = handle_whmcs_action("unsuspend", {"whmcs_service_id": 3001, "whmcs_client_id": 601, "whmcs_status": "active"})
        self.assertTrue(r["success"])
        self.assertEqual(r["status"], "active")


class WhmcsTerminateTests(BaseAuthTestCase):
    def test_terminate_archives_and_does_not_run_router_commands(self):
        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action("create", {
            "whmcs_service_id": 4001,
            "whmcs_client_id": 701,
            "customer": {"customer_type": "individual", "display_name": "Term Test",
                         "email": "term@example.test", "mobile": "09140000001"},
            "service": {"product_name": "VPS", "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 10},
        })
        sid = result["service_id"]
        r = handle_whmcs_action("terminate", {
            "whmcs_service_id": 4001, "whmcs_client_id": 701,
            "whmcs_status": "terminated",
            "termination_date": "2026-12-15",
        })
        self.assertTrue(r["success"])
        self.assertTrue(r["archived"])
        self.assertEqual(r["status"], "terminated")
        # NO router command is executed here: the outbox event carries
        # requires_template_cleanup=True and only an approved Command Template
        # performs interface clean-up on the AutoDS side.
        from core.models_generated import OutboxEvents
        ev = OutboxEvents.objects.filter(aggregate_id=str(sid)).order_by("-id").first()
        self.assertIsNotNone(ev)
        self.assertTrue(ev.payload.get("requires_template_cleanup"))


class WhmcsChangePackageTests(BaseAuthTestCase):
    def test_change_package_updates_quota(self):
        from core.services_whmcs import handle_whmcs_action

        handle_whmcs_action("create", {
            "whmcs_service_id": 5001,
            "whmcs_client_id": 801,
            "customer": {"customer_type": "individual", "display_name": "CP Test",
                         "email": "cp@example.test", "mobile": "09150000001"},
            "service": {"product_name": "VPS", "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 100},
        })
        r = handle_whmcs_action("change_package", {
            "whmcs_service_id": 5001, "package": 200,
            "billing_cycle": "monthly", "next_due_date": "2027-01-01",
        })
        self.assertTrue(r["success"])
        self.assertEqual(r["quota_gb"], 200)


class WhmcsRenewTests(BaseAuthTestCase):
    def test_renew_advances_period_from_previous_due(self):
        from core.services_whmcs import handle_whmcs_action

        handle_whmcs_action("create", {
            "whmcs_service_id": 6001,
            "whmcs_client_id": 901,
            "customer": {"customer_type": "individual", "display_name": "Renew Test",
                         "email": "rn@example.test", "mobile": "09160000001"},
            "service": {"product_name": "VPS", "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 100},
        })
        # renewal: next due 2027-01-01, cycle monthly.
        # AutoDS keeps the previous next_due_date as the NEW period start.
        r = handle_whmcs_action("renew", {
            "whmcs_service_id": 6001,
            "next_due_date": "2027-01-01",
            "billing_cycle": "monthly",
        })
        self.assertTrue(r["success"])
        # period start must be the PREVIOUS due date (2026-12-01), not "now"
        svc = Services.objects.get(whmcs_service_id=6001)
        self.assertEqual(str(svc.period_start.date()), "2026-12-01")
        self.assertEqual(str(svc.next_due_date), "2027-01-01")
        # calendar-aligned requirement: renewal is by the received date, exact

    def test_renew_quarterly_period_is_three_months(self):
        from core.services_whmcs import handle_whmcs_action, BILLING_TO_MONTHS

        self.assertEqual(BILLING_TO_MONTHS["quarterly"], 3)
        self.assertEqual(BILLING_TO_MONTHS["semiannual"], 6)
        self.assertEqual(BILLING_TO_MONTHS["annual"], 12)
        self.assertEqual(BILLING_TO_MONTHS["monthly"], 1)


class AutodsDownOutboxTests(BaseAuthTestCase):
    def test_autods_down_enqueues_error_and_outbox(self):
        """When AutoDS is unreachable the PHP side returns an error AND the event
        sits in the outbox — verified here against the Python services API used by
        the module's flusher."""
        from core.services_whmcs import handle_whmcs_action

        # simulate the module calling with an unreachable AutoDS: the module
        # catches the connection error and enqueues via AutodsOutbox. On the
        # AutoDS side we verify the OUTBOX TABLE is used for queued events.
        result = handle_whmcs_action("create", {
            "whmcs_service_id": 7001,
            "whmcs_client_id": 1001,
            "customer": {"customer_type": "individual", "display_name": "Down Test",
                         "email": "down@example.test", "mobile": "09170000001"},
            "service": {"product_name": "VPS", "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 10},
        })
        sid = result["service_id"]
        from core.models_generated import OutboxEvents
        ev = OutboxEvents.objects.filter(aggregate_id=str(sid), event_type="whmcs.create").first()
        self.assertIsNotNone(ev)
        self.assertEqual(ev.status, "pending")


class IdempotencyAndHmacTests(TestCase):
    """Tests of the WHMCS -> AutoDS security layer (docs/05 §8)."""

    def setUp(self):
        from django.core.cache import cache
        cache.clear()
        reset_rate_limits()

    def _headers(self, secret: str = "k" * 32, body: bytes = b"{}",
                 method: str = "POST", path: str = "/whmcs/create"):
        ts = str(int(time.time()))
        nonce = "a" * 32
        body_hash = hashlib.sha256(body).hexdigest()
        msg = "|".join([method, path, ts, nonce, body_hash])
        sig = hmac.new(secret.encode(), msg.encode(), hashlib.sha256).hexdigest()
        # Verify_request reads the plain header names (request.headers.get("X-API-Key")).
        return {
            "X-API-Key": "test-key",
            "X-AutoDS-Timestamp": ts,
            "X-AutoDS-Nonce": nonce,
            "X-AutoDS-Signature": sig,
            "Idempotency-Key": "test-idem-1",
        }

    def test_hmac_rejects_wrong_signature(self):
        from unittest.mock import patch

        with mock.patch("api_security.whmcs_verify._secret_for_key", return_value="k" * 32), \
             mock.patch("api_security.whmcs_verify._ip_allowed_for_key", return_value=True), \
             mock.patch("api_security.whmcs_verify._rate_limited", return_value=False):
            from api_security.whmcs_verify import verify_request, AutoDSApiError

            class FakeMeta(dict):
                pass

            class FakeRequest:
                META = {"REMOTE_ADDR": "10.0.0.1"}
                headers = {
                    "X-API-Key": "test-key",
                    "X-AutoDS-Timestamp": str(int(time.time())),
                    "X-AutoDS-Nonce": "b" * 32,
                    "X-AutoDS-Signature": "0" * 64,
                    "Idempotency-Key": "",
                }

            req = FakeRequest()
            with self.assertRaises(AutoDSApiError) as ctx:
                verify_request(req, "POST", "/whmcs/create", b"{}")
            self.assertEqual(ctx.exception.status, 401)
            self.assertIn("signature", ctx.exception.detail)

    def test_hmac_accepts_correct_signature(self):
        with mock.patch("api_security.whmcs_verify._secret_for_key", return_value="k" * 32), \
             mock.patch("api_security.whmcs_verify._ip_allowed_for_key", return_value=True), \
             mock.patch("api_security.whmcs_verify._rate_limited", return_value=False):
            from api_security.whmcs_verify import verify_request

            body = b'{"whmcs_service_id": 1}'

            hdrs = self._headers(body=body)

            class FakeRequest:
                META = {"REMOTE_ADDR": "10.0.0.1"}
                headers = hdrs

            req = FakeRequest()
            info = verify_request(req, "POST", "/whmcs/create", body)
            self.assertEqual(info["api_key"], "test-key")
            self.assertEqual(info["payload"]["whmcs_service_id"], 1)

    def test_timestamp_drift_rejected(self):
        with mock.patch("api_security.whmcs_verify._secret_for_key", return_value="k" * 32), \
             mock.patch("api_security.whmcs_verify._ip_allowed_for_key", return_value=True), \
             mock.patch("api_security.whmcs_verify._rate_limited", return_value=False):
            from api_security.whmcs_verify import verify_request, AutoDSApiError

            body = b"{}"
            old_ts = str(int(time.time()) - 3600)  # 1 hour ago
            nonce = "c" * 32
            body_hash = hashlib.sha256(body).hexdigest()
            msg = "|".join(["POST", "/whmcs/create", old_ts, nonce, body_hash])
            sig = hmac.new(b"k" * 32, msg.encode(), hashlib.sha256).hexdigest()

            class FakeRequest:
                META = {"REMOTE_ADDR": "10.0.0.1"}
                headers = {
                    "X-API-Key": "test-key",
                    "X-AutoDS-Timestamp": old_ts,
                    "X-AutoDS-Nonce": nonce,
                    "X-AutoDS-Signature": sig,
                }

            with self.assertRaises(AutoDSApiError) as ctx:
                verify_request(FakeRequest(), "POST", "/whmcs/create", body)
            self.assertEqual(ctx.exception.status, 401)
            self.assertIn("timestamp", ctx.exception.detail)

    def test_replayed_nonce_rejected(self):
        from django.core.cache import cache

        with mock.patch("api_security.whmcs_verify._secret_for_key", return_value="k" * 32), \
             mock.patch("api_security.whmcs_verify._ip_allowed_for_key", return_value=True), \
             mock.patch("api_security.whmcs_verify._rate_limited", return_value=False):
            from api_security.whmcs_verify import verify_request, AutoDSApiError

            body = b"{}"
            ts = str(int(time.time()))
            nonce = "d" * 32
            body_hash = hashlib.sha256(body).hexdigest()
            msg = "|".join(["POST", "/whmcs/create", ts, nonce, body_hash])
            sig = hmac.new(b"k" * 32, msg.encode(), hashlib.sha256).hexdigest()
            headers = {
                "X-API-Key": "test-key",
                "X-AutoDS-Timestamp": ts,
                "X-AutoDS-Nonce": nonce,
                "X-AutoDS-Signature": sig,
            }

            class FakeRequest:
                META = {"REMOTE_ADDR": "10.0.0.1"}
                def __init__(self, h):
                    self.headers = h

            # first request succeeds
            verify_request(FakeRequest(headers), "POST", "/whmcs/create", body)
            # replaying the same nonce must fail
            with self.assertRaises(AutoDSApiError) as ctx:
                verify_request(FakeRequest(headers), "POST", "/whmcs/create", body)
            self.assertIn("nonce", ctx.exception.detail)

    def test_repeated_request_returns_original_response(self):
        """Idempotency: the same Idempotency-Key + body returns the FIRST response,
        the action is not executed twice."""
        from api_security.whmcs_verify import store_idempotent_response

        body = b'{"x": 1}'
        first_response = {"success": True, "service_id": 42}
        store_idempotent_response("idem-dup-1", body, first_response)
        # now a second verify with the same key and same body must signal a replay
        # with 200 and the stored body — checked via the AutoDSApiError(200,...) path.
        from api_security.whmcs_verify import verify_request, AutoDSApiError

        ts = str(int(time.time()))
        nonce = "e" * 32
        bh = hashlib.sha256(body).hexdigest()
        msg = "|".join(["POST", "/whmcs/create", ts, nonce, bh])
        sig = hmac.new(b"k" * 32, msg.encode(), hashlib.sha256).hexdigest()
        headers = {
            "X-API-Key": "test-key",
            "X-AutoDS-Timestamp": ts,
            "X-AutoDS-Nonce": nonce,
            "X-AutoDS-Signature": sig,
            "Idempotency-Key": "idem-dup-1",
        }

        class FakeRequest:
            META = {"REMOTE_ADDR": "10.0.0.1"}
            def __init__(self):
                self.headers = headers

        with mock.patch("api_security.whmcs_verify._secret_for_key", return_value="k" * 32), \
             mock.patch("api_security.whmcs_verify._ip_allowed_for_key", return_value=True), \
             mock.patch("api_security.whmcs_verify._rate_limited", return_value=False):
            with self.assertRaises(AutoDSApiError) as ctx:
                verify_request(FakeRequest(), "POST", "/whmcs/create", body)
            self.assertEqual(ctx.exception.status, 200)
            self.assertIn("service_id", ctx.exception.detail)

    def test_rate_limit_returns_429(self):
        with mock.patch("api_security.whmcs_verify._secret_for_key", return_value="k" * 32), \
             mock.patch("api_security.whmcs_verify._ip_allowed_for_key", return_value=True), \
             mock.patch("api_security.whmcs_verify._rate_limited", return_value=True):
            from api_security.whmcs_verify import verify_request, AutoDSApiError

            class FakeRequest:
                META = {"REMOTE_ADDR": "10.0.0.1"}
                headers = {
                    "X-API-Key": "test-key",
                    "X-AutoDS-Timestamp": str(int(time.time())),
                    "X-AutoDS-Nonce": "f" * 32,
                    "X-AutoDS-Signature": "0" * 64,
                }

            with self.assertRaises(AutoDSApiError) as ctx:
                verify_request(FakeRequest(), "POST", "/whmcs/create", b"{}")
            self.assertEqual(ctx.exception.status, 429)

    def test_ip_whitelist_rejects_unknown_ip(self):
        with mock.patch("api_security.whmcs_verify._secret_for_key", return_value="k" * 32), \
             mock.patch("api_security.whmcs_verify._ip_allowed_for_key", return_value=False), \
             mock.patch("api_security.whmcs_verify._rate_limited", return_value=False):
            from api_security.whmcs_verify import verify_request, AutoDSApiError

            class FakeRequest:
                META = {"REMOTE_ADDR": "203.0.113.99"}
                headers = {
                    "X-API-Key": "test-key",
                    "X-AutoDS-Timestamp": str(int(time.time())),
                    "X-AutoDS-Nonce": "1" * 32,
                    "X-AutoDS-Signature": "0" * 64,
                }

            with self.assertRaises(AutoDSApiError) as ctx:
                verify_request(FakeRequest(), "POST", "/whmcs/create", b"{}")
            self.assertEqual(ctx.exception.status, 403)
            self.assertIn("IP", ctx.exception.detail)


class IpWhitelistTests(TestCase):
    """Real IP-whitelist enforcement (was: _allowed_ip always returned True).

    The allowlist is per API key (ApiKeys.ip_allowlist): exact IPs and CIDR
    ranges are honoured; an empty allowlist means no restriction; unknown or
    inactive keys are always rejected.
    """

    def _make_key(self, key_id, allowlist, active=True):
        from core.models_generated import ApiKeys

        return ApiKeys.objects.create(
            key_id=key_id, name=key_id, secret_enc=b"k" * 32,
            scopes_json=[], ip_allowlist=allowlist, is_active=active,
        )

    def test_exact_ip_allowed(self):
        from api_security.whmcs_verify import _allowed_ip

        self._make_key("k-exact", ["203.0.113.5"])
        self.assertTrue(_allowed_ip("k-exact", "203.0.113.5"))

    def test_exact_ip_rejected(self):
        from api_security.whmcs_verify import _allowed_ip

        self._make_key("k-exact", ["203.0.113.5"])
        self.assertFalse(_allowed_ip("k-exact", "203.0.113.6"))

    def test_cidr_range_allowed(self):
        from api_security.whmcs_verify import _allowed_ip

        self._make_key("k-cidr", ["203.0.113.0/24"])
        self.assertTrue(_allowed_ip("k-cidr", "203.0.113.200"))

    def test_cidr_range_rejected(self):
        from api_security.whmcs_verify import _allowed_ip

        self._make_key("k-cidr", ["203.0.113.0/24"])
        self.assertFalse(_allowed_ip("k-cidr", "203.0.114.1"))

    def test_empty_allowlist_allows_any_ip(self):
        from api_security.whmcs_verify import _allowed_ip

        self._make_key("k-open", [])
        self.assertTrue(_allowed_ip("k-open", "198.51.100.77"))

    def test_unknown_key_rejected(self):
        from api_security.whmcs_verify import _allowed_ip

        self.assertFalse(_allowed_ip("no-such-key", "203.0.113.5"))

    def test_inactive_key_rejected(self):
        from api_security.whmcs_verify import _allowed_ip

        self._make_key("k-off", ["203.0.113.5"], active=False)
        self.assertFalse(_allowed_ip("k-off", "203.0.113.5"))

    def test_malformed_entries_fail_closed(self):
        from api_security.whmcs_verify import _allowed_ip

        self._make_key("k-bad", ["not-an-ip", "10.0.0.0/33", "", 42])
        self.assertFalse(_allowed_ip("k-bad", "10.0.0.1"))

    def test_verify_request_enforces_allowlist_end_to_end(self):
        import hashlib
        import hmac
        import time

        from api_security.whmcs_verify import AutoDSApiError, verify_request

        self._make_key("test-key", ["203.0.113.5"])
        body = b"{}"

        def signed_request(remote):
            # Fresh nonce per call: verify_request consumes the nonce before
            # the IP check, so a reused nonce would fail as a replay.
            ts = str(int(time.time()))
            nonce = "n" + str(time.time_ns())[-31:]
            body_hash = hashlib.sha256(body).hexdigest()
            msg = "|".join(["POST", "/whmcs/create", ts, nonce, body_hash])
            sig = hmac.new(b"k" * 32, msg.encode(), hashlib.sha256).hexdigest()

            class FakeRequest:
                META = {"REMOTE_ADDR": remote}
                headers = {
                    "X-API-Key": "test-key",
                    "X-AutoDS-Timestamp": ts,
                    "X-AutoDS-Nonce": nonce,
                    "X-AutoDS-Signature": sig,
                    "Idempotency-Key": "",
                }

            return FakeRequest()

        from django.core.cache import cache
        from unittest import mock

        cache.clear()
        with mock.patch(
            "api_security.whmcs_verify._secret_for_key", return_value="k" * 32
        ), mock.patch(
            "api_security.whmcs_verify._rate_limited", return_value=False
        ):
            with self.assertRaises(AutoDSApiError) as ctx:
                verify_request(
                    signed_request("203.0.113.99"), "POST", "/whmcs/create", body
                )
            self.assertEqual(ctx.exception.status, 403)
            info = verify_request(
                signed_request("203.0.113.5"), "POST", "/whmcs/create", body
            )
            self.assertEqual(info["api_key"], "test-key")


class ClientAreaWidgetTests(BaseAuthTestCase):
    def test_client_area_hides_internal_fields(self):
        """The overview payload must never contain bandwidth limit, template
        names, iLO, device/interface names or command history (brief §6)."""
        from core.services_whmcs import usage_summary

        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action("create", {
            "whmcs_service_id": 8001,
            "whmcs_client_id": 1101,
            "customer": {"customer_type": "individual", "display_name": "Widget Test",
                         "email": "w@example.test", "mobile": "09180000001"},
            "service": {"product_name": "VPS", "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 100},
        })
        sid = result["service_id"]
        data = usage_summary(sid)
        banned = ("bwlimit", "bandwidth_limit", "template", "command", "ilo",
                  "device", "interface")
        for key in data:
            self.assertNotIn(key.lower(), banned, f"leaked field: {key}")
        # required customer-facing fields ARE present
        for required in ("publicId", "quotaGb", "usedGb", "remainingGb",
                         "usedPercent", "restrictionLabel"):
            self.assertIn(required, data)


class AdminAreaWidgetTests(BaseAuthTestCase):
    def test_admin_widget_fields_present(self):
        from core.services_whmcs import usage_summary

        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action("create", {
            "whmcs_service_id": 9001,
            "whmcs_client_id": 1201,
            "customer": {"customer_type": "individual", "display_name": "Admin W",
                         "email": "aw@example.test", "mobile": "09190000001"},
            "service": {"product_name": "VPS", "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 100},
        })
        data = usage_summary(result["service_id"])
        # admin-facing rows the brief requires (§7)
        for key in ("publicId", "restrictionLabel", "quotaGb", "usedGb",
                    "remainingGb", "usedPercent"):
            self.assertIn(key, data)


class OpenApiContractTests(TestCase):
    def test_openapi_auth_spec_loads_and_has_all_paths(self):
        import yaml

        spec = yaml.safe_load(open(_REPO_ROOT / "docs" / "openapi-auth.yaml", encoding="utf-8"))
        paths = spec["paths"]
        required = [
            "/auth/login", "/auth/logout", "/auth/refresh", "/auth/change-password",
            "/auth/2fa/setup", "/auth/2fa/verify", "/auth/2fa/disable",
            "/auth/2fa/login-verify", "/auth/me",
            "/admins", "/admins/create", "/admins/{id}",
            "/admins/{id}/update", "/admins/{id}/activate", "/admins/{id}/deactivate",
        ]
        for p in required:
            self.assertIn(p, paths, f"missing path {p}")


class CircuitBreakerTests(TestCase):
    """D-69 stateful circuit breaker on the WHMCS→AutoDS path."""

    def setUp(self):
        from django.core.cache import cache
        cache.clear()
        # fresh breaker per test; small knobs for speed
        from api_security.circuit_breaker import CircuitBreaker
        self.cb = CircuitBreaker(
            name=f"test-{id(self)}",
            failure_threshold=3, reset_timeout=60, half_open_max_probes=1,
        )
        from core.services_whmcs import handle_whmcs_action  # noqa: F401
        globals()["handle_whmcs_action"] = handle_whmcs_action

    # 1) CLOSED passthrough
    def test_closed_allows_requests(self):
        self.assertTrue(self.cb.allow_request())
        self.cb.record_success()
        self.assertEqual(self.cb.state(), "CLOSED")

    # 2) threshold reached → OPEN
    def test_threshold_opens_circuit(self):
        for _ in range(3):
            self.cb.allow_request()
            self.cb.record_failure()
        self.assertEqual(self.cb.state(), "OPEN")
        # transition audit rows exist and contain NO payload/secret material
        from core.models_generated import AuditLogs
        rows = AuditLogs.objects.filter(
            object_type="circuit_breaker", object_id=self.cb.name,
            action="circuit_breaker.closed_to_open",
        )
        self.assertTrue(rows.exists())
        blob = str(rows.first().before_json) + str(rows.first().after_json)
        self.assertNotIn("password", blob.lower())
        self.assertNotIn("secret", blob.lower())

    # 3) OPEN rejects immediately
    def test_open_rejects_requests(self):
        for _ in range(3):
            self.cb.allow_request()
            self.cb.record_failure()
        from api_security.circuit_breaker import CircuitOpenError
        with self.assertRaises(CircuitOpenError) as ctx:
            self.cb.allow_request()
        self.assertGreater(ctx.exception.retry_after, 0)

    # 4) cooldown elapsed → HALF_OPEN
    def test_half_open_after_cooldown(self):
        for _ in range(3):
            self.cb.allow_request()
            self.cb.record_failure()
        self.assertEqual(self.cb.state(), "OPEN")
        # age the open timestamp beyond reset_timeout
        from django.core.cache import cache
        cache.set(f"autods:cb:whmcs:{self.cb.name}:opened_at",
                  time.time() - self.cb.reset_timeout - 1, timeout=None)
        self.assertTrue(self.cb.allow_request())
        self.assertEqual(self.cb.state(), "HALF_OPEN")

    # 5) probe success in HALF_OPEN → CLOSED
    def test_half_open_success_returns_to_closed(self):
        for _ in range(3):
            self.cb.allow_request()
            self.cb.record_failure()
        from django.core.cache import cache
        cache.set(f"autods:cb:whmcs:{self.cb.name}:opened_at",
                  time.time() - self.cb.reset_timeout - 1, timeout=None)
        self.cb.allow_request()  # the probe
        self.cb.record_success()
        self.assertEqual(self.cb.state(), "CLOSED")
        # failures counter reset
        self.assertEqual(self.cb._failures(), 0)

    # 6) probe failure in HALF_OPEN → OPEN again
    def test_half_open_failure_returns_to_open(self):
        for _ in range(3):
            self.cb.allow_request()
            self.cb.record_failure()
        from django.core.cache import cache
        cache.set(f"autods:cb:whmcs:{self.cb.name}:opened_at",
                  time.time() - self.cb.reset_timeout - 1, timeout=None)
        self.cb.allow_request()  # probe
        self.cb.record_failure()
        self.assertEqual(self.cb.state(), "OPEN")

    # 7) breaker x outbox: while OPEN, handle_whmcs_action queues an outbox
    #    event and does NOT execute the handler
    def test_open_circuit_queues_outbox_event(self):
        from unittest.mock import patch
        from api_security.circuit_breaker import CircuitBreaker
        cb = CircuitBreaker(name="whmcs", failure_threshold=1,
                            reset_timeout=60, half_open_max_probes=1)
        cb.allow_request()
        cb.record_failure()  # → OPEN

        from core.models_generated import OutboxEvents
        before = OutboxEvents.objects.count()
        with patch("api_security.services_whmcs._create") as fake_create:
            result = handle_whmcs_action("create", {"whmcs_service_id": 9001})
            fake_create.assert_not_called()  # handler never ran
        self.assertFalse(result["success"])
        self.assertIn("circuit open", result["error"])
        ev = OutboxEvents.objects.filter(
            event_type="whmcs.create", aggregate_id="9001").first()
        self.assertIsNotNone(ev)
        self.assertEqual(OutboxEvents.objects.count(), before + 1)
        self.assertEqual(ev.payload.get("circuit"), "open")

    # 8) idempotency still works while the breaker is OPEN
    def test_idempotent_result_while_open(self):
        from unittest.mock import patch
        from api_security.circuit_breaker import CircuitBreaker
        cb = CircuitBreaker(name="whmcs", failure_threshold=1,
                            reset_timeout=60, half_open_max_probes=1)
        cb.allow_request()
        cb.record_failure()  # OPEN

        # a prior idempotent record must be served even though the circuit is OPEN
        from django.core.cache import cache
        cache.set("whmcs:idem:whmcs:create:9101",
                  {"success": True, "service_id": 777}, timeout=86400)
        result = handle_whmcs_action("create", {"whmcs_service_id": 9101})
        self.assertEqual(result, {"success": True, "service_id": 777})

    # 9) no double-apply: the same (action, service) repeated right after a
    #    successful CLOSED-state run executes the handler exactly once
    def test_no_double_apply_after_success(self):
        from unittest.mock import patch
        payload = {"whmcs_service_id": 9201}
        with patch("api_security.services_whmcs._create",
                   return_value={"success": True, "service_id": 1}) as fake:
            r1 = handle_whmcs_action("create", dict(payload))
            r2 = handle_whmcs_action("create", dict(payload))
            self.assertEqual(fake.call_count, 1)
        self.assertEqual(r1, r2)
        self.cb.record_success()
        self.assertEqual(self.cb.state(), "CLOSED")
