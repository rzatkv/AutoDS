"""Round 3, item 1 — service statuses (2026-12-01).

Admin-settable statuses are active / suspended / inactive / seized.
'pending' and 'expired' stay system states and are NOT accepted from
the edit endpoint. Setting 'seized' requires a mandatory reason,
stored on the service and returned by the serializer; leaving 'seized'
clears the reason. No test contacts NfSen, a device, WHMCS, or any
real notification channel.
"""
import uuid
from datetime import date, datetime, timezone as dt_timezone

from core.tests.helpers import (  # noqa: E402
    ensure_test_env,
    login_json,
    make_admin,
    super_admin_with_perms,
    uuid_str,
)

ensure_test_env()

from django.test import Client, TestCase  # noqa: E402

from core.models_generated import (  # noqa: E402
    Customers,
    NfsenSources,
    Services,
    ServiceStatusHistory,
    TrafficPeriodUsage,
)
from core.rate_limit import reset_rate_limits  # noqa: E402

PERIOD_START = datetime(2026, 11, 1, tzinfo=dt_timezone.utc)
PERIOD_END = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)


class ServiceStatusTests(TestCase):
    password = "Correct-Horse-1"

    def setUp(self):
        # Fresh 60/min IP/user throttle budget per test (the limiter is
        # in-memory and shared across the whole test process).
        reset_rate_limits()

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("seized-admin", cls.password)
        super_admin_with_perms(
            cls.admin, ("services.read", "services.write"))
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="seized-src",
            collector_host="127.0.0.1", flow_version="v9",
            data_root="/tmp/seized-mock", sampling_rate=1, is_active=True,
        )
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=720001,
            customer_type="unknown", display_name="Seized Customer",
        )

        def _svc(whmcs_id, status):
            svc = Services.objects.create(
                uuid=uuid.uuid4().bytes,
                public_id="ADS-SRV-2026-%d" % whmcs_id,
                whmcs_service_id=whmcs_id, customer_id=cls.customer,
                nfsen_source_id=cls.source, package="lab", status=status,
                monthly_quota_bytes=1000, billing_cycle="monthly",
                period_start=PERIOD_START, period_end=PERIOD_END,
                next_due_date=date(2026, 12, 1),
            )
            if status == "terminated":
                svc.terminated_at = datetime(
                    2026, 11, 15, tzinfo=dt_timezone.utc)
                svc.archived_at = svc.terminated_at
                svc.save(update_fields=["terminated_at", "archived_at"])
            TrafficPeriodUsage.objects.create(
                service_id=svc, period_start=PERIOD_START,
                period_end=PERIOD_END, quota_bytes=1000, used_bytes=100,
                adjust_bytes=0,
            )
            return svc

        cls.svc = _svc(720001, "active")
        cls.svc_suspended = _svc(720002, "suspended")
        cls.svc_terminated = _svc(720003, "terminated")

    def headers(self):
        response = login_json(self.admin.username, self.password)
        self.assertEqual(response.status_code, 200, response.content)
        return {"HTTP_AUTHORIZATION": "Bearer " + response.json()["token"]}

    def svc_uuid(self, svc=None):
        return uuid_str((svc or self.svc).uuid)

    def patch(self, svc, payload):
        return Client().patch(
            "/api/v1/services/%s" % self.svc_uuid(svc), payload,
            content_type="application/json", **self.headers())

    def get(self, svc):
        return Client().get(
            "/api/v1/services/%s" % self.svc_uuid(svc), **self.headers())

    # -- create (201) + seize with reason (200) ----------------------

    def test_create_manual_then_seize_with_reason(self):
        created = Client().post(
            "/api/v1/services",
            {"package": "DS-MANUAL-32", "monthly_quota_gb": 32,
             "customer_name": "Seized Customer", "origin": "manual"},
            content_type="application/json", **self.headers())
        self.assertEqual(created.status_code, 201, created.content)
        self.assertEqual(created.json()["status"], "pending")
        svc = Services.objects.get(
            public_id=created.json()["public_id"])
        response = self.patch(svc, {
            "status": "seized",
            "seized_reason": "Court order 123 — traffic seized",
        })
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["status"], "seized")
        self.assertEqual(response.json()["seized_reason"],
                         "Court order 123 — traffic seized")
        svc.refresh_from_db()
        self.assertEqual(svc.status, "seized")
        self.assertEqual(svc.seized_reason,
                         "Court order 123 — traffic seized")
        detail = self.get(svc)
        self.assertEqual(detail.status_code, 200, detail.content)
        self.assertEqual(detail.json()["seized_reason"],
                         "Court order 123 — traffic seized")
        self.assertTrue(ServiceStatusHistory.objects.filter(
            service_id=svc, from_status="pending",
            to_status="seized").exists())

    # -- seized without a reason is rejected --------------------------

    def test_seize_without_reason_bad_request(self):
        response = self.patch(self.svc, {"status": "seized"})
        self.assertEqual(response.status_code, 400, response.content)
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.status, "active")

    def test_seize_with_blank_reason_bad_request(self):
        response = self.patch(
            self.svc, {"status": "seized", "seized_reason": "   "})
        self.assertEqual(response.status_code, 400, response.content)
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.status, "active")

    # -- invalid / system statuses are rejected from the edit form ---

    def test_invalid_status_bad_request(self):
        response = self.patch(self.svc, {"status": "bogus"})
        self.assertEqual(response.status_code, 400, response.content)
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.status, "active")

    def test_pending_status_rejected_from_edit(self):
        response = self.patch(self.svc, {"status": "pending"})
        self.assertEqual(response.status_code, 400, response.content)

    def test_expired_status_rejected_from_edit(self):
        response = self.patch(self.svc, {"status": "expired"})
        self.assertEqual(response.status_code, 400, response.content)

    def test_terminated_status_rejected_from_edit(self):
        response = self.patch(self.svc, {"status": "terminated"})
        self.assertEqual(response.status_code, 400, response.content)

    def test_status_change_on_terminated_unprocessable(self):
        response = self.patch(
            self.svc_terminated,
            {"status": "seized", "seized_reason": "too late"})
        self.assertEqual(response.status_code, 422, response.content)

    # -- inactive / suspend / unsuspend through the edit form --------

    def test_edit_to_inactive(self):
        response = self.patch(self.svc, {"status": "inactive"})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["status"], "inactive")
        self.assertIsNone(response.json()["seized_reason"])
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.status, "inactive")

    def test_edit_to_suspended_and_back_to_active(self):
        response = self.patch(self.svc, {"status": "suspended"})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["status"], "suspended")
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.status, "suspended")
        response = self.patch(self.svc, {"status": "active"})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["status"], "active")

    # -- seized reason lifecycle --------------------------------------

    def test_leaving_seized_clears_reason(self):
        self.assertEqual(
            self.patch(self.svc, {
                "status": "seized",
                "seized_reason": "Court order 123",
            }).status_code, 200)
        response = self.patch(self.svc, {"status": "active"})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(response.json()["seized_reason"])
        self.svc.refresh_from_db()
        self.assertIsNone(self.svc.seized_reason)

    def test_update_reason_on_seized_service(self):
        self.assertEqual(
            self.patch(self.svc, {
                "status": "seized",
                "seized_reason": "First reason",
            }).status_code, 200)
        response = self.patch(self.svc, {"seized_reason": "Updated reason"})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["status"], "seized")
        self.assertEqual(response.json()["seized_reason"], "Updated reason")
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.seized_reason, "Updated reason")

    def test_reason_on_non_seized_service_bad_request(self):
        response = self.patch(self.svc, {"seized_reason": "No seizure"})
        self.assertEqual(response.status_code, 400, response.content)

    # -- list filter ---------------------------------------------------

    def test_list_filter_by_seized_status(self):
        self.assertEqual(
            self.patch(self.svc, {
                "status": "seized",
                "seized_reason": "Court order 123",
            }).status_code, 200)
        response = Client().get(
            "/api/v1/services?status=seized", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        rows = response.json()["data"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["public_id"], self.svc.public_id)
        self.assertEqual(rows[0]["seized_reason"], "Court order 123")
        bad = Client().get(
            "/api/v1/services?status=bogus", **self.headers())
        self.assertEqual(bad.status_code, 400, bad.content)
