"""Phase-5 tests — services CRUD + lifecycle, operations, usage, reports,
devices, NfSen health (docs/openapi.yaml routes implemented in
core/api_views_services.py).

No test contacts NfSen, a device, WHMCS, or any real notification channel.

Test-env note: this module follows the repo's patched test-header pattern
(env-based DB config, repo-relative paths from ``__file__``): the DB password
comes from ``AUTODS_DB_PASSWORD`` first, then the lab secrets file
(``database/.secrets/autods_dev.env`` in the repo or ``/app``).
"""
import os
import socket
import sys
import uuid
from datetime import date, datetime, timezone as dt_timezone

from core.tests.helpers import ensure_test_env, solve_captcha, uuid_str  # noqa: E402

ensure_test_env()

from django.test import Client, TestCase
from core.rate_limit import reset_rate_limits

from core.models import Admin
from core.models_generated import (
    AdminRoles,
    Customers,
    Devices,
    NfsenSources,
    Permissions,
    RolePermissions,
    Roles,
    Services,
    SystemLogs,
    TrafficActions,
    TrafficAdjustments,
    TrafficAlerts,
    TrafficDailyUsage,
    TrafficHourlyUsage,
    TrafficMonthlyUsage,
    TrafficPeriodUsage,
    TrafficRawUsage,
)

PERMS = (
    "usage.read", "usage.write", "reports.read", "nfsen.read",
    "services.read", "services.write", "audit.read",
)
PERIOD_START = datetime(2026, 11, 1, tzinfo=dt_timezone.utc)
PERIOD_END = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)
NEW_PERIOD_START = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)
NEW_PERIOD_END = datetime(2027, 1, 1, tzinfo=dt_timezone.utc)

_whmcs_counter = [720000]


def _next_whmcs():
    _whmcs_counter[0] += 1
    return _whmcs_counter[0]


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
    client = Client()
    payload = {"identifier": username, "password": password}
    # Captcha is ON by default: solve it like the login page does.
    solved = solve_captcha(client)
    if solved:
        payload["captcha_challenge_id"], payload["captcha_answer"] = solved
    return client.post(
        "/api/v1/auth/login",
        payload,
        content_type="application/json",
    )


class BaseServices(TestCase):

    def setUp(self):
        # Fresh 60/min IP/user throttle budget per test (the limiter is
        # in-memory and shared across the whole test process).
        reset_rate_limits()
    password = "Correct-Horse-1"

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("p5admin")
        role = Roles.objects.get_or_create(code="super_admin", defaults={"name_en": "super admin"})[0]
        role.name_fa = role.name_fa or "مدیر کل"
        role.save(update_fields=["name_fa"])
        grant_all(role)
        AdminRoles.objects.create(admin_id=cls.admin, role_id=role)

        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="p5-src", collector_host="127.0.0.1",
            flow_version="v9", data_root="/tmp/p5-mock", sampling_rate=1, is_active=True,
        )
        cls.source_down = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="p5-src-down", collector_host="127.0.0.1",
            flow_version="v9", data_root="/tmp/p5-mock-down", sampling_rate=1,
            is_active=False,
        )
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=710001,
            customer_type="unknown", display_name="P5 Customer",
        )
        cls.customer2 = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=710002,
            customer_type="unknown", display_name="P5 Customer 2",
        )
        cls.device = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="p5-sw-1",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "10.0.0.5"),
            device_type="cisco_ios", ios_version="15.2", is_active=True,
        )
        cls.device2 = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="p5-sw-2",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "10.0.0.6"),
            device_type="cisco_ios", is_active=False,
        )

        def _svc(whmcs_id, customer, status, used, restriction="none",
                 public_suffix=None):
            svc = Services.objects.create(
                uuid=uuid.uuid4().bytes,
                public_id="ADS-SRV-2026-%d" % (public_suffix or whmcs_id),
                whmcs_service_id=whmcs_id, customer_id=customer,
                nfsen_source_id=cls.source, package="lab", status=status,
                restriction_state=restriction, monthly_quota_bytes=1000,
                quota_direction="total", billing_cycle="monthly",
                period_start=PERIOD_START, period_end=PERIOD_END,
                next_due_date=date(2026, 12, 1),
            )
            if status == "terminated":
                svc.terminated_at = datetime(2026, 11, 15, tzinfo=dt_timezone.utc)
                svc.archived_at = svc.terminated_at
                svc.save(update_fields=["terminated_at", "archived_at"])
            TrafficPeriodUsage.objects.create(
                service_id=svc, period_start=PERIOD_START, period_end=PERIOD_END,
                quota_bytes=1000, used_bytes=used, adjust_bytes=0,
            )
            return svc

        cls.svc = _svc(710001, cls.customer, "active", 300)
        cls.svc_high = _svc(710002, cls.customer2, "active", 800)
        cls.svc_suspended = _svc(710003, cls.customer, "suspended", 100)
        cls.svc_terminated = _svc(710004, cls.customer, "terminated", 50)
        cls.svc_restricted = _svc(710005, cls.customer, "active", 600,
                                  restriction="throttled")

        TrafficDailyUsage.objects.create(
            service_id=cls.svc, period_start=date(2026, 11, 20),
            bytes_in=150, bytes_out=150)
        TrafficDailyUsage.objects.create(
            service_id=cls.svc_high, period_start=date(2026, 11, 20),
            bytes_in=400, bytes_out=400)
        TrafficHourlyUsage.objects.create(
            service_id=cls.svc, period_start=datetime(2026, 11, 20, tzinfo=dt_timezone.utc),
            bytes_in=150, bytes_out=150)
        TrafficMonthlyUsage.objects.create(
            service_id=cls.svc, period_start=PERIOD_START,
            bytes_in=150, bytes_out=150)
        TrafficRawUsage.objects.create(
            service_id=cls.svc.id, nfsen_source_id=cls.source.id,
            bucket_start=datetime(2026, 11, 20, tzinfo=dt_timezone.utc),
            bytes_in=150, bytes_out=150,
            collected_at=datetime(2026, 11, 20, 0, 5, tzinfo=dt_timezone.utc))
        TrafficAlerts.objects.create(
            service_id=cls.svc, period_start=PERIOD_START, threshold_percent=50,
            triggered_at=datetime(2026, 11, 20, 0, 10, tzinfo=dt_timezone.utc))

    def headers(self):
        response = login_json(self.admin.username, self.password)
        self.assertEqual(response.status_code, 200, response.content)
        return {"HTTP_AUTHORIZATION": "Bearer " + response.json()["token"]}

    def svc_uuid(self, svc=None):
        return uuid_str((svc or self.svc).uuid)

    def src_uuid(self, source=None):
        return uuid_str((source or self.source).uuid)

    def dev_uuid(self, device=None):
        return uuid_str((device or self.device).uuid)

    def create_payload(self, whmcs_id=None, **overrides):
        payload = {
            "whmcs_service_id": whmcs_id or _next_whmcs(),
            "client_id": 710099,
            "package": "lab-plus",
            "monthly_quota_bytes": 2000,
            "billing_cycle": "monthly",
            "period_start": "2026-11-01T00:00:00Z",
            "period_end": "2026-12-01T00:00:00Z",
            "next_due_date": "2026-12-01",
            "nfsen_source_id": self.src_uuid(),
            "interfaces": [{
                "ifname": "GigabitEthernet0/1",
                "device_id": self.dev_uuid(),
            }],
            "ip_ranges": [{"cidr": "185.10.20.0/29"}],
        }
        payload.update(overrides)
        return payload


class ServiceCrudTests(BaseServices):
    def test_list_services(self):
        response = Client().get("/api/v1/services", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertIn("data", body)
        self.assertIn("next_cursor", body)
        public_ids = [row["public_id"] for row in body["data"]]
        self.assertIn(self.svc.public_id, public_ids)
        row = [r for r in body["data"] if r["public_id"] == self.svc.public_id][0]
        self.assertEqual(row["id"], self.svc_uuid())
        self.assertEqual(row["client_id"], 710001)
        self.assertEqual(row["nfsen_source_id"], self.src_uuid())

    def test_list_filter_status(self):
        response = Client().get("/api/v1/services?status=suspended", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([r["status"] for r in response.json()["data"]], ["suspended"])

    def test_list_filter_client_and_public_id(self):
        base = "/api/v1/services?client_id=710002"
        response = Client().get(base, **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([r["public_id"] for r in response.json()["data"]],
                         [self.svc_high.public_id])
        response = Client().get(
            "/api/v1/services?public_id=%s" % self.svc.public_id, **self.headers())
        self.assertEqual(len(response.json()["data"]), 1)

    def test_list_filter_ip(self):
        from core.models_generated import IpRanges
        IpRanges.objects.create(service_id=self.svc, cidr="185.10.20.0/29", family=4)
        response = Client().get("/api/v1/services?ip=185.10.20.3", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([r["public_id"] for r in response.json()["data"]],
                         [self.svc.public_id])

    def test_list_limit_validation(self):
        response = Client().get("/api/v1/services?limit=500", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_create_service(self):
        response = Client().post(
            "/api/v1/services", self.create_payload(),
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(body["status"], "pending")
        self.assertRegex(body["public_id"], r"^ADS-SRV-2026-[0-9]{6}$")
        self.assertEqual(body["client_id"], 710099)
        self.assertEqual(body["package"], "lab-plus")
        self.assertEqual(len(body["interfaces"]), 1)
        self.assertEqual(body["interfaces"][0]["ifname"], "GigabitEthernet0/1")
        self.assertEqual(body["ip_ranges"][0]["cidr"], "185.10.20.0/29")
        self.assertTrue(Services.objects.filter(
            public_id=body["public_id"]).exists())

    def test_create_duplicate_whmcs_id_conflict(self):
        payload = self.create_payload(whmcs_id=710001)
        response = Client().post(
            "/api/v1/services", payload,
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 409, response.content)

    def test_create_missing_field_bad_request(self):
        payload = self.create_payload()
        del payload["monthly_quota_bytes"]
        response = Client().post(
            "/api/v1/services", payload,
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_create_unknown_nfsen_source_bad_request(self):
        payload = self.create_payload(nfsen_source_id=str(uuid.uuid4()))
        response = Client().post(
            "/api/v1/services", payload,
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_get_service(self):
        response = Client().get("/api/v1/services/%s" % self.svc_uuid(),
                                **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["id"], self.svc_uuid())
        self.assertEqual(body["status"], "active")
        self.assertEqual(body["monthly_quota_bytes"], 1000)

    def test_get_service_not_found(self):
        response = Client().get("/api/v1/services/%s" % uuid.uuid4(),
                                **self.headers())
        self.assertEqual(response.status_code, 404, response.content)

    def test_patch_service(self):
        response = Client().patch(
            "/api/v1/services/%s" % self.svc_uuid(),
            {"package": "pro", "monthly_quota_bytes": 5000},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["package"], "pro")
        self.assertEqual(response.json()["monthly_quota_bytes"], 5000)

    def test_patch_service_hardware_fields(self):
        from core.models_generated import ServerHardware

        response = Client().patch(
            "/api/v1/services/%s" % self.svc_uuid(),
            {"server_model": "HPE ProLiant DL380", "server_cpu": "2x Xeon Gold",
             "server_ram_gb": 64, "server_disk_gb": 512,
             "ilo_ip": "10.0.0.99"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["hardware"], {
            "server_model": "HPE ProLiant DL380",
            "server_cpu": "2x Xeon Gold",
            "server_ram_gb": 64,
            "server_disk_gb": "512",
            "ilo_ip": "10.0.0.99",
        })
        row = ServerHardware.objects.get(service_id=self.svc)
        self.assertEqual(row.model, "HPE ProLiant DL380")
        self.assertEqual(row.ram_gb, 64)
        self.assertEqual(row.disk_summary, "512")
        # Partial update: only the model changes, the rest is kept.
        response = Client().patch(
            "/api/v1/services/%s" % self.svc_uuid(),
            {"server_model": "Dell R750"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["hardware"]["server_model"], "Dell R750")
        self.assertEqual(response.json()["hardware"]["server_ram_gb"], 64)
        self.assertEqual(response.json()["hardware"]["ilo_ip"], "10.0.0.99")
        # Clearing everything removes the row; the record shows null.
        response = Client().patch(
            "/api/v1/services/%s" % self.svc_uuid(),
            {"server_model": None, "server_cpu": None, "server_ram_gb": None,
             "server_disk_gb": None, "ilo_ip": None},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(response.json()["hardware"])
        self.assertFalse(ServerHardware.objects.filter(
            service_id=self.svc).exists())

    def test_patch_service_bad_hardware_rejected(self):
        response = Client().patch(
            "/api/v1/services/%s" % self.svc_uuid(),
            {"ilo_ip": "not-an-ip"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_patch_empty_body_bad_request(self):
        response = Client().patch(
            "/api/v1/services/%s" % self.svc_uuid(), {},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_patch_terminated_unprocessable(self):
        response = Client().patch(
            "/api/v1/services/%s" % self.svc_uuid(self.svc_terminated),
            {"package": "pro"}, content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 422, response.content)

    def test_patch_not_found(self):
        response = Client().patch(
            "/api/v1/services/%s" % uuid.uuid4(), {"package": "pro"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 404, response.content)


class LifecycleTests(BaseServices):
    def post(self, path, payload=None):
        return Client().post(path, payload or {},
                             content_type="application/json", **self.headers())

    def test_suspend(self):
        response = self.post("/api/v1/services/%s/suspend" % self.svc_uuid())
        self.assertEqual(response.status_code, 202, response.content)
        body = response.json()
        self.assertRegex(body["operation_id"], r"^op_[0-9A-Z]{26}$")
        self.assertEqual(body["status"], "succeeded")
        self.assertEqual(body["status_url"],
                         "/api/v1/operations/" + body["operation_id"])
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.status, "suspended")

    def test_suspend_already_suspended_conflict(self):
        response = self.post(
            "/api/v1/services/%s/suspend" % self.svc_uuid(self.svc_suspended))
        self.assertEqual(response.status_code, 409, response.content)

    def test_suspend_terminated_unprocessable(self):
        response = self.post(
            "/api/v1/services/%s/suspend" % self.svc_uuid(self.svc_terminated))
        self.assertEqual(response.status_code, 422, response.content)

    def test_suspend_not_found(self):
        response = self.post("/api/v1/services/%s/suspend" % uuid.uuid4())
        self.assertEqual(response.status_code, 404, response.content)

    def test_unsuspend(self):
        response = self.post(
            "/api/v1/services/%s/unsuspend" % self.svc_uuid(self.svc_suspended))
        self.assertEqual(response.status_code, 202, response.content)
        self.svc_suspended.refresh_from_db()
        self.assertEqual(self.svc_suspended.status, "active")

    def test_unsuspend_not_suspended_conflict(self):
        response = self.post("/api/v1/services/%s/unsuspend" % self.svc_uuid())
        self.assertEqual(response.status_code, 409, response.content)

    def test_terminate(self):
        response = self.post("/api/v1/services/%s/terminate" % self.svc_uuid())
        self.assertEqual(response.status_code, 202, response.content)
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.status, "terminated")
        self.assertIsNotNone(self.svc.terminated_at)

    def test_terminate_already_terminated_conflict(self):
        response = self.post(
            "/api/v1/services/%s/terminate" % self.svc_uuid(self.svc_terminated))
        self.assertEqual(response.status_code, 409, response.content)

    def test_renew(self):
        payload = {
            "period_start": "2026-12-01T00:00:00Z",
            "period_end": "2027-01-01T00:00:00Z",
            "next_due_date": "2027-01-01",
        }
        response = self.post("/api/v1/services/%s/renew" % self.svc_uuid(), payload)
        self.assertEqual(response.status_code, 202, response.content)
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.status, "active")
        self.assertEqual(self.svc.next_due_date, date(2027, 1, 1))
        self.assertEqual(self.svc.period_start, NEW_PERIOD_START)

    def test_renew_missing_field_bad_request(self):
        response = self.post("/api/v1/services/%s/renew" % self.svc_uuid(),
                             {"period_start": "2026-12-01T00:00:00Z"})
        self.assertEqual(response.status_code, 400, response.content)

    def test_renew_terminated_unprocessable(self):
        payload = {
            "period_start": "2026-12-01T00:00:00Z",
            "period_end": "2027-01-01T00:00:00Z",
            "next_due_date": "2027-01-01",
        }
        response = self.post(
            "/api/v1/services/%s/renew" % self.svc_uuid(self.svc_terminated), payload)
        self.assertEqual(response.status_code, 422, response.content)

    def test_reset_quota(self):
        payload = {"period_start": "2026-12-01T00:00:00Z"}
        response = self.post(
            "/api/v1/services/%s/reset-quota" % self.svc_uuid(), payload)
        self.assertEqual(response.status_code, 202, response.content)
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.period_start, NEW_PERIOD_START)
        self.assertTrue(TrafficPeriodUsage.objects.filter(
            service_id=self.svc, period_start=NEW_PERIOD_START).exists())

    def test_reset_quota_open_period_conflict(self):
        payload = {"period_start": "2026-11-01T00:00:00Z"}
        response = self.post(
            "/api/v1/services/%s/reset-quota" % self.svc_uuid(), payload)
        self.assertEqual(response.status_code, 409, response.content)

    def test_reset_quota_missing_field_bad_request(self):
        response = self.post(
            "/api/v1/services/%s/reset-quota" % self.svc_uuid(), {})
        self.assertEqual(response.status_code, 400, response.content)

    def test_change_package(self):
        payload = {"package": "pro", "monthly_quota_bytes": 5000}
        response = self.post(
            "/api/v1/services/%s/change-package" % self.svc_uuid(), payload)
        self.assertEqual(response.status_code, 202, response.content)
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.package, "pro")
        self.assertEqual(self.svc.monthly_quota_bytes, 5000)

    def test_change_package_terminated_unprocessable(self):
        payload = {"package": "pro", "monthly_quota_bytes": 5000}
        response = self.post(
            "/api/v1/services/%s/change-package" % self.svc_uuid(self.svc_terminated),
            payload)
        self.assertEqual(response.status_code, 422, response.content)

    def test_change_package_missing_field_bad_request(self):
        response = self.post(
            "/api/v1/services/%s/change-package" % self.svc_uuid(),
            {"package": "pro"})
        self.assertEqual(response.status_code, 400, response.content)

    def test_apply_policy(self):
        payload = {"action": "throttle", "params": {"rate_bps": 1000000}}
        response = self.post(
            "/api/v1/services/%s/apply-policy" % self.svc_uuid(), payload)
        self.assertEqual(response.status_code, 202, response.content)
        self.assertRegex(response.json()["operation_id"], r"^op_[0-9A-Z]{26}$")
        self.assertEqual(
            TrafficActions.objects.filter(
                service_id=self.svc, action="throttle", status="pending").count(), 1)

    def test_apply_policy_invalid_action_bad_request(self):
        response = self.post(
            "/api/v1/services/%s/apply-policy" % self.svc_uuid(),
            {"action": "explode"})
        self.assertEqual(response.status_code, 400, response.content)

    def test_apply_policy_terminated_unprocessable(self):
        response = self.post(
            "/api/v1/services/%s/apply-policy" % self.svc_uuid(self.svc_terminated),
            {"action": "throttle"})
        self.assertEqual(response.status_code, 422, response.content)

    def test_apply_policy_not_found(self):
        response = self.post("/api/v1/services/%s/apply-policy" % uuid.uuid4(),
                             {"action": "throttle"})
        self.assertEqual(response.status_code, 404, response.content)


class OperationTests(BaseServices):
    def test_get_operation_after_suspend(self):
        suspend = Client().post(
            "/api/v1/services/%s/suspend" % self.svc_uuid(), {},
            content_type="application/json", **self.headers())
        self.assertEqual(suspend.status_code, 202, suspend.content)
        op_id = suspend.json()["operation_id"]
        response = Client().get("/api/v1/operations/%s" % op_id, **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["operation_id"], op_id)
        self.assertEqual(body["type"], "suspend")
        self.assertEqual(body["status"], "succeeded")
        self.assertIsNotNone(body["created_at"])

    def test_get_operation_not_found(self):
        response = Client().get(
            "/api/v1/operations/op_AAAAAAAAAAAAAAAAAAAAAAAAAA", **self.headers())
        self.assertEqual(response.status_code, 404, response.content)

    def test_get_operation_malformed_id_not_found(self):
        response = Client().get("/api/v1/operations/bogus", **self.headers())
        self.assertEqual(response.status_code, 404, response.content)


class UsageTests(BaseServices):
    def test_usage_summary(self):
        response = Client().get("/api/v1/services/%s/usage" % self.svc_uuid(),
                                **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["service_id"], self.svc_uuid())
        self.assertEqual(body["used_bytes"], 300)
        self.assertEqual(body["remaining_bytes"], 700)
        self.assertEqual(body["used_percent"], 30.0)
        self.assertEqual(body["bytes_in"], 150)
        self.assertEqual(body["bytes_out"], 150)

    def test_usage_summary_not_found(self):
        response = Client().get("/api/v1/services/%s/usage" % uuid.uuid4(),
                                **self.headers())
        self.assertEqual(response.status_code, 404, response.content)

    def test_usage_hourly(self):
        response = Client().get(
            "/api/v1/services/%s/usage/hourly" % self.svc_uuid(), **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0]["bytes_total"], 300)
        self.assertFalse(data[0]["is_incomplete"])

    def test_usage_daily(self):
        response = Client().get(
            "/api/v1/services/%s/usage/daily" % self.svc_uuid(), **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"][0]["bytes_total"], 300)

    def test_usage_monthly(self):
        response = Client().get(
            "/api/v1/services/%s/usage/monthly" % self.svc_uuid(), **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"][0]["bytes_total"], 300)

    def test_usage_daily_date_filter(self):
        url = ("/api/v1/services/%s/usage/daily?from=2026-12-01T00:00:00Z"
               % self.svc_uuid())
        response = Client().get(url, **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"], [])

    def test_usage_correction(self):
        payload = {
            "delta_bytes": 100,
            "reason": "manual correction for test",
            "period_start": "2026-11-01T00:00:00Z",
        }
        response = Client().post(
            "/api/v1/services/%s/usage/corrections" % self.svc_uuid(), payload,
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(body["used_bytes"], 400)
        self.assertEqual(body["used_percent"], 40.0)
        self.assertTrue(TrafficAdjustments.objects.filter(
            service_id=self.svc, delta_bytes=100).exists())

    def test_usage_correction_short_reason_bad_request(self):
        payload = {
            "delta_bytes": 100, "reason": "short",
            "period_start": "2026-11-01T00:00:00Z",
        }
        response = Client().post(
            "/api/v1/services/%s/usage/corrections" % self.svc_uuid(), payload,
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_usage_correction_not_found(self):
        payload = {
            "delta_bytes": 100, "reason": "manual correction for test",
            "period_start": "2026-11-01T00:00:00Z",
        }
        response = Client().post(
            "/api/v1/services/%s/usage/corrections" % uuid.uuid4(), payload,
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 404, response.content)

    def test_alerts(self):
        response = Client().get("/api/v1/services/%s/alerts" % self.svc_uuid(),
                                **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual([row["threshold_percent"] for row in data], [50])
        self.assertIsNone(data[0]["acknowledged_by"])

    def test_alerts_not_found(self):
        response = Client().get("/api/v1/services/%s/alerts" % uuid.uuid4(),
                                **self.headers())
        self.assertEqual(response.status_code, 404, response.content)


class ReportTests(BaseServices):
    def test_traffic_group_by_service(self):
        response = Client().get("/api/v1/reports/traffic?group_by=service",
                                **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = {row["group"]: row for row in response.json()["data"]}
        self.assertEqual(data[self.svc_uuid()]["bytes_total"], 300)
        self.assertEqual(data[self.svc_uuid(self.svc_high)]["bytes_total"], 800)

    def test_traffic_group_by_day(self):
        response = Client().get("/api/v1/reports/traffic?group_by=day",
                                **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0]["bytes_total"], 1100)

    def test_traffic_group_by_customer_group(self):
        response = Client().get(
            "/api/v1/reports/traffic?group_by=customer_group", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0]["bytes_total"], 1100)

    def test_traffic_group_by_nfsen_source(self):
        response = Client().get(
            "/api/v1/reports/traffic?group_by=nfsen_source", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(data[0]["group"], self.src_uuid())
        self.assertEqual(data[0]["bytes_total"], 1100)

    def test_traffic_invalid_group_by(self):
        response = Client().get("/api/v1/reports/traffic?group_by=planet",
                                **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_top_consumers(self):
        response = Client().get("/api/v1/reports/top-consumers?limit=3",
                                **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual([row["public_id"] for row in data],
                         [self.svc_high.public_id, self.svc_restricted.public_id,
                          self.svc.public_id])
        self.assertEqual([row["used_percent"] for row in data], [80.0, 60.0, 30.0])

    def test_low_consumers(self):
        response = Client().get("/api/v1/reports/low-consumers?limit=2",
                                **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(data[0]["public_id"], self.svc.public_id)
        self.assertEqual(data[0]["used_percent"], 30.0)

    def test_top_consumers_invalid_limit(self):
        response = Client().get("/api/v1/reports/top-consumers?limit=0",
                                **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_near_quota_default_threshold(self):
        response = Client().get("/api/v1/reports/near-quota", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual([row["public_id"] for row in data],
                         [self.svc_high.public_id])

    def test_near_quota_threshold_50(self):
        response = Client().get("/api/v1/reports/near-quota?threshold=50",
                                **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        ids = {row["public_id"] for row in response.json()["data"]}
        self.assertEqual(ids, {self.svc_high.public_id,
                               self.svc_restricted.public_id})

    def test_near_quota_invalid_threshold(self):
        response = Client().get("/api/v1/reports/near-quota?threshold=70",
                                **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_restricted(self):
        response = Client().get("/api/v1/reports/restricted", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0]["public_id"], self.svc_restricted.public_id)
        self.assertEqual(data[0]["restriction_state"], "throttled")

    def test_peak_analysis_hourly(self):
        response = Client().get("/api/v1/reports/peak-analysis?granularity=1h",
                                **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0]["bytes_total"], 300)
        self.assertEqual(data[0]["service_id"], self.svc_uuid())

    def test_peak_analysis_daily(self):
        response = Client().get("/api/v1/reports/peak-analysis?granularity=1d",
                                **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        peaks = {row["public_id"]: row["bytes_total"]
                 for row in response.json()["data"]}
        self.assertEqual(peaks, {self.svc.public_id: 300,
                                 self.svc_high.public_id: 800})

    def test_peak_analysis_missing_granularity(self):
        response = Client().get("/api/v1/reports/peak-analysis", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_peak_analysis_invalid_granularity(self):
        response = Client().get(
            "/api/v1/reports/peak-analysis?granularity=2w", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_export_csv(self):
        response = Client().post(
            "/api/v1/reports/export", {"type": "traffic", "format": "csv"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 202, response.content)
        body = response.json()
        self.assertRegex(body["operation_id"], r"^op_[0-9A-Z]{26}$")
        self.assertEqual(body["status"], "succeeded")
        op = Client().get("/api/v1/operations/%s" % body["operation_id"],
                          **self.headers())
        self.assertEqual(op.json()["type"], "report_export")

    def test_export_xlsx_unsupported(self):
        response = Client().post(
            "/api/v1/reports/export", {"type": "traffic", "format": "xlsx"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)
        self.assertIn("unsupported format", response.json()["detail"])

    def test_export_pdf_unsupported(self):
        response = Client().post(
            "/api/v1/reports/export", {"type": "traffic", "format": "pdf"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_export_invalid_type(self):
        response = Client().post(
            "/api/v1/reports/export", {"type": "nope", "format": "csv"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)


class DeviceTests(BaseServices):
    def test_list_devices(self):
        response = Client().get("/api/v1/devices", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        names = {row["name"] for row in data}
        self.assertIn("p5-sw-1", names)
        row = [r for r in data if r["name"] == "p5-sw-1"][0]
        self.assertEqual(row["mgmt_ip"], "10.0.0.5")
        self.assertEqual(row["device_type"], "cisco_ios")
        self.assertTrue(row["is_active"])
        self.assertNotIn("password", response.content.decode())
        self.assertNotIn("private_key", response.content.decode())

    def test_get_device(self):
        response = Client().get("/api/v1/devices/%s" % self.dev_uuid(),
                                **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["id"], self.dev_uuid())
        self.assertEqual(body["mgmt_ip"], "10.0.0.5")
        self.assertEqual(body["ios_version"], "15.2")

    def test_get_device_not_found(self):
        response = Client().get("/api/v1/devices/%s" % uuid.uuid4(),
                                **self.headers())
        self.assertEqual(response.status_code, 404, response.content)

    def test_nfsen_health_active(self):
        response = Client().get(
            "/api/v1/nfsen-sources/%s/health" % self.src_uuid(), **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["source_id"], self.src_uuid())
        self.assertEqual(body["status"], "active")
        self.assertIsNotNone(body["last_collected_at"])
        self.assertEqual(body["gap_windows"], [])

    def test_nfsen_health_inactive(self):
        response = Client().get(
            "/api/v1/nfsen-sources/%s/health" % self.src_uuid(self.source_down),
            **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["status"], "inactive")
        self.assertIsNone(response.json()["last_collected_at"])

    def test_nfsen_health_not_found(self):
        response = Client().get(
            "/api/v1/nfsen-sources/%s/health" % uuid.uuid4(), **self.headers())
        self.assertEqual(response.status_code, 404, response.content)


class AuthTests(BaseServices):
    def test_unauthenticated_all_routes(self):
        """Every new route answers 401 without a session token."""
        svc = self.svc_uuid()
        missing = str(uuid.uuid4())
        cases = [
            ("GET", "/api/v1/services", None),
            ("POST", "/api/v1/services", self.create_payload()),
            ("GET", "/api/v1/services/%s" % svc, None),
            ("PATCH", "/api/v1/services/%s" % svc, {"package": "x"}),
            ("POST", "/api/v1/services/%s/suspend" % svc, {}),
            ("POST", "/api/v1/services/%s/unsuspend" % svc, {}),
            ("POST", "/api/v1/services/%s/terminate" % svc, {}),
            ("POST", "/api/v1/services/%s/renew" % svc,
             {"period_start": "2026-12-01T00:00:00Z",
              "period_end": "2027-01-01T00:00:00Z", "next_due_date": "2027-01-01"}),
            ("POST", "/api/v1/services/%s/reset-quota" % svc,
             {"period_start": "2026-12-01T00:00:00Z"}),
            ("POST", "/api/v1/services/%s/change-package" % svc,
             {"package": "pro", "monthly_quota_bytes": 5}),
            ("POST", "/api/v1/services/%s/apply-policy" % svc,
             {"action": "throttle"}),
            ("GET", "/api/v1/operations/op_AAAAAAAAAAAAAAAAAAAAAAAAAA", None),
            ("GET", "/api/v1/services/%s/usage" % svc, None),
            ("GET", "/api/v1/services/%s/usage/hourly" % svc, None),
            ("GET", "/api/v1/services/%s/usage/daily" % svc, None),
            ("GET", "/api/v1/services/%s/usage/monthly" % svc, None),
            ("POST", "/api/v1/services/%s/usage/corrections" % svc,
             {"delta_bytes": 1, "reason": "manual correction",
              "period_start": "2026-11-01T00:00:00Z"}),
            ("GET", "/api/v1/services/%s/alerts" % svc, None),
            ("GET", "/api/v1/reports/traffic", None),
            ("GET", "/api/v1/reports/top-consumers", None),
            ("GET", "/api/v1/reports/low-consumers", None),
            ("GET", "/api/v1/reports/near-quota", None),
            ("GET", "/api/v1/reports/restricted", None),
            ("GET", "/api/v1/reports/peak-analysis?granularity=1h", None),
            ("POST", "/api/v1/reports/export", {"type": "traffic", "format": "csv"}),
            ("GET", "/api/v1/devices", None),
            ("GET", "/api/v1/devices/%s" % self.dev_uuid(), None),
            ("GET", "/api/v1/nfsen-sources/%s/health" % self.src_uuid(), None),
        ]
        for method, path, payload in cases:
            with self.subTest(method=method, path=path):
                client = Client()
                if method == "GET":
                    response = client.get(path)
                elif method == "POST":
                    response = client.post(path, payload or {},
                                           content_type="application/json")
                else:
                    response = client.patch(path, payload or {},
                                            content_type="application/json")
                self.assertEqual(response.status_code, 401,
                                 "%s %s -> %s" % (method, path, response.content))

    def test_missing_permission_denied(self):
        limited = make_admin("p5limited")
        role, _ = Roles.objects.get_or_create(
            code="p5_reader", defaults={"name_en": "p5 reader"})
        AdminRoles.objects.create(admin_id=limited, role_id=role)
        token = login_json(limited.username, self.password).json()["token"]
        headers = {"HTTP_AUTHORIZATION": "Bearer " + token}
        response = Client().get("/api/v1/services/%s/usage" % self.svc_uuid(),
                                **headers)
        self.assertEqual(response.status_code, 403, response.content)
        response = Client().post(
            "/api/v1/services", self.create_payload(),
            content_type="application/json", **headers)
        self.assertEqual(response.status_code, 403, response.content)

    def test_operation_record_persists_in_system_logs(self):
        response = Client().post(
            "/api/v1/services/%s/suspend" % self.svc_uuid(), {},
            content_type="application/json", **self.headers())
        op_id = response.json()["operation_id"]
        row = SystemLogs.objects.filter(
            component="operations", message=op_id).first()
        self.assertIsNotNone(row)
        self.assertEqual(row.context["type"], "suspend")
        self.assertEqual(row.context["status"], "succeeded")
