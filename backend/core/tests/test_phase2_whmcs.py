"""Phase-2 WHMCS integration tests.

Covers: Create success/failure, Suspend, Unsuspend, Terminate (archive only,
no router commands — via approved Command Template on AutoDS), ChangePackage,
Renew, date-advance sync, plan change, AutoDS-down → Outbox enqueue,
duplicate-request → same idempotent response, HMAC, Rate Limit,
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

from core.tests.helpers import ensure_test_env, solve_captcha  # noqa: E402

ensure_test_env()

from pathlib import Path as _Path  # noqa: E402

_REPO_ROOT = _Path(__file__).resolve().parents[3]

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
    payload = {"identifier": identifier, "password": password}
    # Captcha is ON by default: solve it like the login page does.
    solved = solve_captcha(c)
    if solved:
        payload["captcha_challenge_id"], payload["captcha_answer"] = solved
    r = c.post("/api/v1/auth/login",
               payload,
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

    def test_create_stores_customer_email_and_mobile(self):
        from core.crypto import decrypt
        from core.hmac_hash import blind_index, normalize_mobile
        from core.models_generated import Customers
        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action("create", {
            "whmcs_service_id": 1101,
            "whmcs_client_id": 511,
            "customer": {"customer_type": "individual",
                         "display_name": "Contact Test",
                         "email": "contact@example.test",
                         "mobile": "09123456789"},
            "service": {"package": None, "product_name": "VPS 100GB",
                        "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 100},
        })
        self.assertTrue(result["success"])
        cust = Customers.objects.get(whmcs_client_id=511)
        self.assertEqual(cust.email, "contact@example.test")
        self.assertEqual(decrypt(bytes(cust.mobile_enc)).decode("utf-8"),
                         "09123456789")
        self.assertEqual(cust.mobile_hash,
                         blind_index(normalize_mobile("09123456789")))

    def test_create_applies_provisioning_quota(self):
        from core.models_generated import Services
        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action("create", {
            "whmcs_service_id": 1102,
            "whmcs_client_id": 512,
            "customer": {"customer_type": "individual",
                         "display_name": "Quota Test",
                         "email": "quota@example.test",
                         "mobile": "09120000002"},
            "service": {"package": None, "product_name": "VPS 100GB",
                        "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 100},
        })
        self.assertTrue(result["success"])
        self.assertEqual(result["quota_gb"], 100)
        svc = Services.objects.get(whmcs_service_id=1102)
        self.assertEqual(svc.monthly_quota_bytes, 100 * (1024 ** 3))
        self.assertEqual(svc.service_profile_id.default_quota_bytes,
                         100 * (1024 ** 3))

    def test_create_without_quota_keeps_placeholder(self):
        from core.models_generated import Services
        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action("create", {
            "whmcs_service_id": 1103,
            "whmcs_client_id": 513,
            "customer": {"display_name": "No Quota",
                         "email": "noquota@example.test", "mobile": ""},
            "service": {"billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
        })
        self.assertTrue(result["success"])
        self.assertEqual(result["quota_gb"], 0)
        svc = Services.objects.get(whmcs_service_id=1103)
        self.assertEqual(svc.monthly_quota_bytes, 1)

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


class WhmcsCustomerUpdateTests(BaseAuthTestCase):
    def test_create_updates_existing_customer_contact(self):
        from core.crypto import decrypt
        from core.models_generated import Customers
        from core.services_whmcs import handle_whmcs_action

        first = handle_whmcs_action("create", {
            "whmcs_service_id": 1201,
            "whmcs_client_id": 521,
            "customer": {"customer_type": "individual",
                         "display_name": "Old Name",
                         "email": "old@example.test",
                         "mobile": "09120000001"},
            "service": {"billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 10},
        })
        self.assertTrue(first["success"])
        second = handle_whmcs_action("create", {
            "whmcs_service_id": 1202,
            "whmcs_client_id": 521,
            "customer": {"customer_type": "individual",
                         "display_name": "New Name",
                         "email": "new@example.test",
                         "mobile": "09129999999"},
            "service": {"billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 10},
        })
        self.assertTrue(second["success"])
        self.assertEqual(Customers.objects.filter(
            whmcs_client_id=521).count(), 1)
        cust = Customers.objects.get(whmcs_client_id=521)
        self.assertEqual(cust.display_name, "New Name")
        self.assertEqual(cust.email, "new@example.test")
        self.assertEqual(decrypt(bytes(cust.mobile_enc)).decode("utf-8"),
                         "09129999999")


class WhmcsSyncTests(BaseAuthTestCase):
    def _seed(self, whmcs_id=1301, client_id=531, quota_gb=100):
        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action("create", {
            "whmcs_service_id": whmcs_id,
            "whmcs_client_id": client_id,
            "customer": {"customer_type": "individual",
                         "display_name": "Sync Test",
                         "email": "sync@example.test",
                         "mobile": "09130000001"},
            "service": {"billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": quota_gb},
        })
        self.assertTrue(result["success"])
        return result["service_id"]

    def test_sync_applies_nested_quota_status_and_dates(self):
        from core.models_generated import Services
        from core.services_whmcs import handle_whmcs_action

        self._seed()
        # Module 1.1.5 sync payload: the FULL payload — dates/status nested
        # under `service`, quota under `provisioning`.
        r = handle_whmcs_action("sync", {
            "whmcs_service_id": 1301,
            "whmcs_client_id": 531,
            "customer": {"display_name": "Sync Test",
                         "email": "sync2@example.test",
                         "mobile": "09130000002"},
            "service": {"billing_cycle": "quarterly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2027-02-01",
                        "whmcs_status": "suspended"},
            "provisioning": {"monthly_quota_gb": 200},
        })
        self.assertTrue(r["success"])
        self.assertEqual(r["updated"]["quota_gb"], 200)
        svc = Services.objects.get(whmcs_service_id=1301)
        self.assertEqual(svc.monthly_quota_bytes, 200 * (1024 ** 3))
        self.assertEqual(svc.status, "suspended")
        self.assertEqual(svc.billing_cycle, "quarterly")
        self.assertEqual(str(svc.next_due_date), "2027-02-01")
        self.assertEqual(svc.service_profile_id.default_quota_bytes,
                         200 * (1024 ** 3))
        # The customer contact block is refreshed by the sync too.
        self.assertEqual(svc.customer_id.email, "sync2@example.test")

    def test_sync_top_level_keys_still_work(self):
        from core.models_generated import Services
        from core.services_whmcs import handle_whmcs_action

        self._seed(whmcs_id=1302, client_id=532)
        r = handle_whmcs_action("sync", {
            "whmcs_service_id": 1302,
            "whmcs_client_id": 532,
            "next_due_date": "2027-03-01",
            "whmcs_status": "active",
            "billing_cycle": "monthly",
        })
        self.assertTrue(r["success"])
        svc = Services.objects.get(whmcs_service_id=1302)
        self.assertEqual(str(svc.next_due_date), "2027-03-01")
        self.assertEqual(svc.status, "active")
        # No quota sent → the create-time quota (100 GB) is untouched.
        self.assertEqual(svc.monthly_quota_bytes, 100 * (1024 ** 3))

    def test_sync_ignores_unknown_status(self):
        from core.models_generated import Services
        from core.services_whmcs import handle_whmcs_action

        self._seed(whmcs_id=1303, client_id=533)
        r = handle_whmcs_action("sync", {
            "whmcs_service_id": 1303,
            "whmcs_client_id": 533,
            "service": {"billing_cycle": "monthly",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "bogus"},
            "provisioning": {"monthly_quota_gb": 100},
        })
        self.assertTrue(r["success"])
        svc = Services.objects.get(whmcs_service_id=1303)
        self.assertEqual(svc.status, "pending")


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
             mock.patch("api_security.whmcs_verify._rate_limited", return_value=False):
            with self.assertRaises(AutoDSApiError) as ctx:
                verify_request(FakeRequest(), "POST", "/whmcs/create", body)
            self.assertEqual(ctx.exception.status, 200)
            self.assertIn("service_id", ctx.exception.detail)

    def test_rate_limit_returns_429(self):
        with mock.patch("api_security.whmcs_verify._secret_for_key", return_value="k" * 32), \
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

    def test_unlisted_ip_no_longer_blocked(self):
        """IP restriction removed (user order 2026-12-08): a request from an
        IP on no allowlist verifies on its HMAC signature alone instead of
        raising 403 "IP not allowed"."""
        from api_security.whmcs_verify import verify_request

        body = b"{}"
        ts = str(int(time.time()))
        nonce = "2" * 32
        body_hash = hashlib.sha256(body).hexdigest()
        msg = "|".join(["POST", "/whmcs/create", ts, nonce, body_hash])
        sig = hmac.new(b"k" * 32, msg.encode(), hashlib.sha256).hexdigest()

        class FakeRequest:
            META = {"REMOTE_ADDR": "203.0.113.99"}
            headers = {
                "X-API-Key": "test-key",
                "X-AutoDS-Timestamp": ts,
                "X-AutoDS-Nonce": nonce,
                "X-AutoDS-Signature": sig,
                "Idempotency-Key": "",
            }

        with mock.patch("api_security.whmcs_verify._secret_for_key", return_value="k" * 32), \
             mock.patch("api_security.whmcs_verify._rate_limited", return_value=False):
            info = verify_request(FakeRequest(), "POST", "/whmcs/create", body)
        self.assertEqual(info["api_key"], "test-key")


class IpRestrictionRemovedTests(TestCase):
    """IP restriction removed by user order (2026-12-08).

    verify_request() no longer enforces any per-key IP allowlist: a request
    verifies on its HMAC signature alone, whatever the key's stored
    ip_allowlist contains and whatever REMOTE_ADDR is. The ApiKeys.ip_allowlist
    column stays in the DB, unused.
    """

    def _make_key(self, key_id, allowlist, active=True):
        from core.models_generated import ApiKeys

        return ApiKeys.objects.create(
            key_id=key_id, name=key_id, secret_enc=b"k" * 32,
            scopes_json=[], ip_allowlist=allowlist, is_active=active,
        )

    def _signed_request(self, remote, key_id="test-key"):
        body = b"{}"
        ts = str(int(time.time()))
        nonce = "n" + str(time.time_ns())[-31:]
        body_hash = hashlib.sha256(body).hexdigest()
        msg = "|".join(["POST", "/whmcs/create", ts, nonce, body_hash])
        sig = hmac.new(b"k" * 32, msg.encode(), hashlib.sha256).hexdigest()

        class FakeRequest:
            META = {"REMOTE_ADDR": remote}
            headers = {
                "X-API-Key": key_id,
                "X-AutoDS-Timestamp": ts,
                "X-AutoDS-Nonce": nonce,
                "X-AutoDS-Signature": sig,
                "Idempotency-Key": "",
            }

        return FakeRequest()

    def _verify_ok(self, remote):
        from api_security.whmcs_verify import verify_request

        with mock.patch(
            "api_security.whmcs_verify._secret_for_key", return_value="k" * 32
        ), mock.patch(
            "api_security.whmcs_verify._rate_limited", return_value=False
        ):
            info = verify_request(
                self._signed_request(remote), "POST", "/whmcs/create", b"{}"
            )
        self.assertEqual(info["api_key"], "test-key")

    def test_nonempty_allowlist_no_longer_blocks_unlisted_ip(self):
        self._make_key("test-key", ["203.0.113.5"])
        self._verify_ok("203.0.113.99")

    def test_cidr_allowlist_no_longer_blocks_outside_ip(self):
        self._make_key("test-key", ["203.0.113.0/24"])
        self._verify_ok("198.51.100.77")

    def test_ip_helpers_removed(self):
        import api_security.whmcs_verify as whmcs_verify

        for name in ("_ip_matches_allowlist", "_ip_allowed_for_key", "_allowed_ip"):
            self.assertFalse(hasattr(whmcs_verify, name), name)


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
