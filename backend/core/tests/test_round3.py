"""Tests for the 2026-11-30 round 3 (backend): dashboard widgets (§2),
customers (§3), devices (§4), services (§5), WHMCS module API (§9),
widget/API-key settings (§8), sync interval + webhook/NfSen cycles
(§9 items 16–17), customer-visibility toggles (§9 item 18).

No test contacts WHMCS, a router, an NfSen collector or a real webhook
URL: outbound HTTP is faked, the NfSen pull is skipped when
unconfigured, and the exhaustion actions are the panel's queued
execution path.
"""
import hashlib
import hmac as hmac_mod
import json
import socket
import uuid
from datetime import datetime, timedelta, timezone as dt_timezone
from unittest import mock

from core.tests.helpers import (
    auth_client,
    ensure_test_env,
    grant_perms,
    make_admin,
    super_admin_with_perms,
    uuid_str,
)

ensure_test_env()

from django.test import TestCase
from django.utils import timezone

from core.crypto import encrypt
from core.models import (
    ActionLog,
    DashboardLayout,
    ModuleLog,
    NotificationDelivery,
    TrafficPackage,
    TrafficRecord,
    WebhookDelivery,
)
from core.models import ServiceGroup
from core.models_generated import (
    Customers,
    DeviceCredentials,
    Devices,
    NfsenSources,
    NetworkPolicies,
    PolicyAssignments,
    Services,
    TrafficDailyUsage,
    TrafficHourlyUsage,
    TrafficPeriodUsage,
)
from core.rate_limit import reset_rate_limits
from core.services_round3 import (
    dispatch_usage_webhook,
    sign_whmcs_request,
)
from core.ssh_executor import SshExecutionError

ALL_PERMS = (
    "services.read", "services.write", "usage.read", "usage.write",
    "reports.read", "nfsen.read", "nfsen.write", "policies.read",
    "policies.write", "settings.manage", "templates.read",
    "templates.write", "audit.read", "roles.read", "roles.write",
)
PERIOD_START = datetime(2026, 11, 1, tzinfo=dt_timezone.utc)
PERIOD_END = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)
GB = 1024 ** 3


class FakeResponse:
    def __init__(self, status_code):
        self.status_code = status_code


def _store_creds(device, username, password):
    DeviceCredentials.objects.create(
        device_id=device, username=username,
        password_enc=encrypt(password.encode("utf-8")),
        private_key_enc=None, enc_key_version=1)


def _fake_shape_engine(output="", fail=False):
    """Fake SSH engine for Shape tests: records (device id, commands),
    returns canned router output (or raises like a failed login)."""
    calls = []

    def run(device, commands):
        calls.append((device.id, list(commands)))
        if fail:
            raise SshExecutionError("fake SSH login failed")
        return {"ok": True, "output": output}

    run.calls = calls
    return run


# Running-config of GigabitEthernet0/1 WITH the 10 Mbps policy applied.
SHAPE_CONFIGURED_OUTPUT = (
    "interface GigabitEthernet0/1\n"
    " description customer uplink\n"
    " service-policy output 10m\n"
    "end\n")

# Running-config of GigabitEthernet0/1 with NO policy applied.
SHAPE_CLEAN_OUTPUT = (
    "interface GigabitEthernet0/1\n"
    " description customer uplink\n"
    "end\n")


class BaseRound3(TestCase):

    def setUp(self):
        reset_rate_limits()
        self.client = auth_client("r3admin")

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("r3admin")
        super_admin_with_perms(cls.admin, ALL_PERMS)
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r3-src", collector_host="127.0.0.1",
            flow_version="v9", data_root="/tmp/r3-mock", sampling_rate=1,
            is_active=True,
        )
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=840001,
            whmcs_user_id="whmcs-1001", customer_type="unknown",
            display_name="R3 Customer", email="r3@example.invalid",
            mobile_enc=encrypt(b"09123456789"),
            created_at=datetime(2026, 11, 29, tzinfo=dt_timezone.utc),
        )
        cls.customer2 = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=840002,
            whmcs_user_id="whmcs-1002", customer_type="unknown",
            display_name="R3 Second",
            created_at=datetime(2026, 11, 30, tzinfo=dt_timezone.utc),
        )
        cls.device = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="r3-router",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "10.0.0.1"),
            device_type="cisco_ios", is_active=True,
        )
        cls.switch = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="r3-switch",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "10.0.0.2"),
            # Round 17: device_type is the OS family ('cisco_ios' — the
            # only supported family, DDL ck_devices_type); the category
            # is role. The old fixture stored the role ("switch") in
            # device_type, the pre-0015 bug the update endpoint has
            # just been fixed against.
            device_type="cisco_ios", role="switch", is_active=True,
        )
        cls.policy = NetworkPolicies.objects.create(
            name="r3-throttle", action="throttle")
        cls.policy_block = NetworkPolicies.objects.create(
            name="r3-block", action="block_internet")
        cls.service = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-840001",
            whmcs_service_id=840001, customer_id=cls.customer,
            nfsen_source_id=cls.source, package="lab-100g", status="active",
            monthly_quota_bytes=100 * GB, billing_cycle="monthly",
            period_start=PERIOD_START, period_end=PERIOD_END,
            interface_on_device="GigabitEthernet0/1",
            router_device="r3-router", ip_range="10.1.0.0/24",
            interface_type="ethernet",
        )
        TrafficPeriodUsage.objects.create(
            service_id=cls.service, period_start=PERIOD_START,
            period_end=PERIOD_END, quota_bytes=100 * GB,
            used_bytes=60 * GB)
        cls.suspended = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-840002",
            whmcs_service_id=840002, customer_id=cls.customer,
            nfsen_source_id=cls.source, package="lab", status="suspended",
            monthly_quota_bytes=10 * GB, billing_cycle="monthly",
            period_start=PERIOD_START, period_end=PERIOD_END,
        )
        cls.pending = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-840003",
            whmcs_service_id=840003, customer_id=cls.customer,
            nfsen_source_id=cls.source, package="lab", status="pending",
            monthly_quota_bytes=10 * GB, billing_cycle="monthly",
            period_start=PERIOD_START, period_end=PERIOD_END,
        )
        cls.terminated = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-840004",
            whmcs_service_id=840004, customer_id=cls.customer2,
            nfsen_source_id=cls.source, package="lab", status="terminated",
            monthly_quota_bytes=10 * GB, billing_cycle="monthly",
            period_start=PERIOD_START, period_end=PERIOD_END,
            terminated_at=timezone.now(), archived_at=timezone.now(),
        )
        # Pull fixture: 95% used; one mock pull pushes it over 100%.
        cls.pull_service = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-840005",
            whmcs_service_id=840005, customer_id=cls.customer,
            nfsen_source_id=cls.source, package="lab-small", status="active",
            monthly_quota_bytes=10 * 1024 * 1024, billing_cycle="monthly",
            period_start=PERIOD_START, period_end=PERIOD_END,
        )
        TrafficPeriodUsage.objects.create(
            service_id=cls.pull_service, period_start=PERIOD_START,
            period_end=PERIOD_END, quota_bytes=10 * 1024 * 1024,
            used_bytes=int(9.5 * 1024 * 1024))
        PolicyAssignments.objects.create(
            policy_id=cls.policy, scope="service",
            scope_id=cls.pull_service.id, priority=1)
        cls.package = TrafficPackage.objects.create(
            name="10TB", traffic_bytes=10 * 1024 ** 4, active=True)
        cls.package_second = TrafficPackage.objects.create(
            name="5TB", traffic_bytes=5 * 1024 ** 4, active=True)

    def svc_uuid(self, svc):
        return uuid_str(svc.uuid)

    def set_webhooks(self, outbound=None, inbound=None):
        payload = {}
        if outbound is not None:
            payload["outbound"] = outbound
        if inbound is not None:
            payload["inbound"] = inbound
        resp = self.client.put("/api/v1/settings/webhooks", payload,
                               content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        return resp.json()


# ---------------------------------------------------------------- dashboard --

class DashboardTests(BaseRound3):

    def test_stats_exactly_four_cards(self):
        resp = self.client.get("/api/v1/dashboard/stats")
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertEqual(set(data.keys()), {
            "active_services", "inactive_services",
            "active_customers_with_active_service",
            "customers_with_expired_or_deleted_service"})
        self.assertEqual(data["active_services"], 2)  # service + pull_service
        self.assertEqual(data["inactive_services"], 1)  # suspended
        self.assertEqual(data["active_customers_with_active_service"], 1)
        self.assertEqual(data["customers_with_expired_or_deleted_service"], 1)

    def test_recent_customers_newest_first(self):
        resp = self.client.get("/api/v1/dashboard/recent-customers")
        self.assertEqual(resp.status_code, 200, resp.content)
        rows = resp.json()["customers"]
        self.assertEqual([r["full_name"] for r in rows],
                         ["R3 Second", "R3 Customer"])
        self.assertEqual(rows[1]["whmcs_user_id"], "whmcs-1001")
        self.assertEqual(rows[1]["mobile"], "09123456789")

    def test_high_usage_sorted_desc(self):
        resp = self.client.get("/api/v1/dashboard/high-usage-services")
        self.assertEqual(resp.status_code, 200, resp.content)
        rows = resp.json()["services"]
        self.assertEqual(rows[0]["public_id"], "ADS-SRV-2026-840005")
        self.assertEqual(rows[0]["used_percent"], 95.0)
        self.assertEqual(rows[1]["public_id"], "ADS-SRV-2026-840001")
        self.assertEqual(rows[1]["used_percent"], 60.0)
        self.assertEqual(rows[1]["status"], "active")
        self.assertEqual(
            [r["used_percent"] for r in rows],
            sorted([r["used_percent"] for r in rows], reverse=True))

    def test_active_devices(self):
        resp = self.client.get("/api/v1/dashboard/active-devices")
        self.assertEqual(resp.status_code, 200, resp.content)
        rows = resp.json()["devices"]
        by_name = {r["name"]: r for r in rows}
        self.assertEqual(by_name["r3-router"]["type"], "router")
        self.assertEqual(by_name["r3-router"]["ip"], "10.0.0.1")
        self.assertEqual(by_name["r3-switch"]["type"], "switch")
        self.assertTrue(all(r["status"] == "active" for r in rows))

    def test_last_activated_packages(self):
        first = TrafficRecord.objects.create(
            service=self.service, package=self.package,
            bytes=10 * 1024 ** 4, kind="purchase")
        second = TrafficRecord.objects.create(
            service=self.pending, package=self.package_second,
            bytes=5 * 1024 ** 4, kind="purchase")
        TrafficRecord.objects.filter(id=first.id).update(
            created_at=datetime(2026, 11, 29, tzinfo=dt_timezone.utc))
        TrafficRecord.objects.filter(id=second.id).update(
            created_at=datetime(2026, 11, 30, tzinfo=dt_timezone.utc))
        resp = self.client.get("/api/v1/dashboard/last-activated-packages")
        self.assertEqual(resp.status_code, 200, resp.content)
        rows = resp.json()["packages"]
        self.assertEqual(rows[0]["id"], second.id)
        self.assertEqual(rows[0]["name"], "5TB")
        self.assertEqual(rows[0]["service_public_id"], "ADS-SRV-2026-840003")
        # No money anywhere in the panel: no amount/currency keys.
        self.assertNotIn("amount", rows[0])
        self.assertNotIn("currency", rows[0])

    def test_hourly_traffic_hours_00_to_now(self):
        now = timezone.localtime(timezone.now())
        today = now.replace(hour=0, minute=0, second=0, microsecond=0)
        TrafficHourlyUsage.objects.create(
            service_id=self.service, period_start=today,
            bytes_in=1000, bytes_out=2000)
        if now.hour != 0:
            TrafficHourlyUsage.objects.create(
                service_id=self.service,
                period_start=now.replace(minute=0, second=0, microsecond=0),
                bytes_in=5000, bytes_out=1000)
        resp = self.client.get("/api/v1/dashboard/hourly-traffic")
        self.assertEqual(resp.status_code, 200, resp.content)
        hours = resp.json()["hours"]
        self.assertEqual(hours[0]["hour"], "00")
        self.assertEqual(hours[0]["bytes_total"], 3000)
        self.assertEqual(hours[-1]["hour"], "%02d" % now.hour)
        if now.hour != 0:
            self.assertEqual(hours[-1]["bytes_total"], 6000)
        self.assertEqual(len(hours), now.hour + 1)

    def test_layout_persisted_per_admin(self):
        get = self.client.get("/api/v1/dashboard/layout")
        self.assertEqual(get.status_code, 200, get.content)
        self.assertEqual(get.json(), {"order": [], "sizes": {}, "collapsed": {}})
        payload = {
            "order": ["high-usage", "recent-customers"],
            "sizes": {"high-usage": {"w": 2, "h": 3}},
            "collapsed": {"recent-customers": True},
        }
        put = self.client.put("/api/v1/dashboard/layout", payload,
                              content_type="application/json")
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(put.json(), payload)
        self.assertEqual(self.client.get("/api/v1/dashboard/layout").json(),
                         payload)
        bad = self.client.put("/api/v1/dashboard/layout",
                              {"sizes": {"high-usage": {"w": 3, "h": 1}}},
                              content_type="application/json")
        self.assertEqual(bad.status_code, 400, bad.content)

    def test_layout_pixel_width_persists_and_clamps(self):
        # Live defect 2026-12-02: the dragged pixel width (pw) must
        # persist alongside the span, or a narrower drag snaps back to
        # the column width at pointerup.
        payload = {
            "order": ["high-usage"],
            "sizes": {"high-usage": {"w": 1, "h": 300, "pw": 500}},
            "collapsed": {},
        }
        put = self.client.put("/api/v1/dashboard/layout", payload,
                              content_type="application/json")
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(put.json(), payload)
        self.assertEqual(
            self.client.get("/api/v1/dashboard/layout").json(), payload)
        # Out-of-range pw clamps instead of failing the whole PUT.
        put = self.client.put("/api/v1/dashboard/layout",
                              {"sizes": {"high-usage": {"w": 1, "h": 300, "pw": 5000}}},
                              content_type="application/json")
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(put.json()["sizes"]["high-usage"]["pw"], 900)
        put = self.client.put("/api/v1/dashboard/layout",
                              {"sizes": {"high-usage": {"w": 1, "h": 300, "pw": 100}}},
                              content_type="application/json")
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(put.json()["sizes"]["high-usage"]["pw"], 280)
        # A non-number pw is dropped, never a 400.
        put = self.client.put("/api/v1/dashboard/layout",
                              {"sizes": {"high-usage": {"w": 1, "h": 300, "pw": "wide"}}},
                              content_type="application/json")
        self.assertEqual(put.status_code, 200, put.content)
        self.assertNotIn("pw", put.json()["sizes"]["high-usage"])


# ---------------------------------------------------------------- customers --

class CustomerTests(BaseRound3):

    def test_create_search_update_delete(self):
        resp = self.client.post("/api/v1/customers", {
            "full_name": "R3 New", "email": "new@example.invalid",
            "mobile": "09111111111", "whmcs_user_id": "whmcs-9001",
        }, content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)
        body = resp.json()
        self.assertEqual(body["full_name"], "R3 New")
        self.assertEqual(body["mobile"], "09111111111")
        self.assertEqual(body["whmcs_user_id"], "whmcs-9001")
        created_id = body["id"]
        dup = self.client.post("/api/v1/customers", {
            "full_name": "R3 Dup", "whmcs_user_id": "whmcs-9001",
        }, content_type="application/json")
        self.assertEqual(dup.status_code, 409, dup.content)
        found = self.client.get("/api/v1/customers?q=R3%20New")
        self.assertEqual(found.status_code, 200, found.content)
        self.assertEqual([c["id"] for c in found.json()["customers"]],
                         [created_id])
        by_mobile = self.client.get("/api/v1/customers?q=09111111111")
        self.assertEqual([c["id"] for c in by_mobile.json()["customers"]],
                         [created_id])
        by_whmcs = self.client.get("/api/v1/customers?q=whmcs-1001")
        self.assertEqual([c["full_name"] for c in by_whmcs.json()["customers"]],
                         ["R3 Customer"])
        upd = self.client.put("/api/v1/customers/%d" % created_id,
                              {"full_name": "R3 Renamed"},
                              content_type="application/json")
        self.assertEqual(upd.status_code, 200, upd.content)
        self.assertEqual(upd.json()["full_name"], "R3 Renamed")
        gone = self.client.delete("/api/v1/customers/%d" % created_id)
        self.assertEqual(gone.status_code, 200, gone.content)
        self.assertEqual(
            self.client.get("/api/v1/customers/%d" % created_id).status_code,
            404)

    def test_delete_with_services_is_409(self):
        resp = self.client.delete("/api/v1/customers/%d" % self.customer.id)
        self.assertEqual(resp.status_code, 409, resp.content)

    def test_assign_action_to_customer(self):
        resp = self.client.post(
            "/api/v1/customers/%d/actions" % self.customer.id,
            {"action_id": self.policy.id}, content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["action_type"], "throttle")
        self.assertTrue(PolicyAssignments.objects.filter(
            scope="customer", scope_id=self.customer.id,
            policy_id=self.policy).exists())
        bad = self.client.post(
            "/api/v1/customers/%d/actions" % self.customer.id,
            {"action_id": 999999}, content_type="application/json")
        self.assertEqual(bad.status_code, 404, bad.content)

    def test_birth_date_create_update_clear(self):
        # Date-picker follow-up (2026-12-03): birth date is stored on
        # the individual profile as a Gregorian ISO date, returned by
        # customer_out, and cleared by an explicit null.
        resp = self.client.post("/api/v1/customers", {
            "full_name": "R3 Birth", "email": "birth@example.invalid",
            "birth_date": "1990-05-14",
        }, content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertEqual(resp.json()["birth_date"], "1990-05-14")
        created_id = resp.json()["id"]
        # Updating the date persists; the list read shows it too.
        put = self.client.put("/api/v1/customers/%d" % created_id, {
            "birth_date": "1992-11-30",
        }, content_type="application/json")
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(put.json()["birth_date"], "1992-11-30")
        listed = self.client.get("/api/v1/customers")
        mine = [c for c in listed.json()["customers"]
                if c["id"] == created_id]
        self.assertEqual(len(mine), 1)
        self.assertEqual(mine[0]["birth_date"], "1992-11-30")
        # Explicit null clears the stored date (profile row stays).
        cleared = self.client.put("/api/v1/customers/%d" % created_id, {
            "birth_date": None,
        }, content_type="application/json")
        self.assertEqual(cleared.status_code, 200, cleared.content)
        self.assertIsNone(cleared.json()["birth_date"])
        # A customer with no birth date at all reads back null.
        plain = self.client.post("/api/v1/customers", {
            "full_name": "R3 No Birth",
        }, content_type="application/json")
        self.assertEqual(plain.status_code, 201, plain.content)
        self.assertIsNone(plain.json()["birth_date"])
        # An impossible date is rejected by the serializer.
        bad = self.client.post("/api/v1/customers", {
            "full_name": "R3 Bad Birth", "birth_date": "1990-02-30",
        }, content_type="application/json")
        self.assertEqual(bad.status_code, 400, bad.content)

    def test_notifications_sent_filters(self):
        NotificationDelivery.objects.create(
            service=self.service, customer=self.customer, channel="email",
            title="quota 80", status="sent")
        NotificationDelivery.objects.create(
            service=self.service, customer=self.customer, channel="sms",
            title="quota 90", status="sent")
        NotificationDelivery.objects.create(
            service=self.service, customer=self.customer2, channel="email",
            title="quota 80", status="sent")
        base = self.client.get("/api/v1/notifications/sent")
        self.assertEqual(len(base.json()["data"]), 3)
        by_channel = self.client.get("/api/v1/notifications/sent?channel=sms")
        self.assertEqual(len(by_channel.json()["data"]), 1)
        by_type = self.client.get("/api/v1/notifications/sent?type=email")
        self.assertEqual(len(by_type.json()["data"]), 2)
        by_customer = self.client.get(
            "/api/v1/notifications/sent?customer=%d" % self.customer2.id)
        self.assertEqual(len(by_customer.json()["data"]), 1)


class CustomerGroupTests(BaseRound3):

    def test_crud_and_actions(self):
        resp = self.client.post("/api/v1/customer-groups", {
            "name": "r3-group", "description": "vip",
            "action_id": self.policy.id,
        }, content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)
        body = resp.json()
        self.assertEqual(body["action_type"], "throttle")
        self.assertEqual(body["description"], "vip")
        group_id = body["id"]
        listed = self.client.get("/api/v1/customer-groups")
        self.assertEqual([g["name"] for g in listed.json()["groups"]],
                         ["r3-group"])
        assigned = self.client.post(
            "/api/v1/customer-groups/%d/actions" % group_id,
            {"action_type": "block_internet"}, content_type="application/json")
        self.assertEqual(assigned.status_code, 200, assigned.content)
        self.assertEqual(assigned.json()["action_id"], self.policy_block.id)
        upd = self.client.put("/api/v1/customer-groups/%d" % group_id,
                              {"description": "updated"},
                              content_type="application/json")
        self.assertEqual(upd.json()["description"], "updated")
        gone = self.client.delete("/api/v1/customer-groups/%d" % group_id)
        self.assertEqual(gone.status_code, 200, gone.content)
        self.assertEqual(
            self.client.get("/api/v1/customer-groups/%d" % group_id).status_code,
            404)

    def test_service_group_actions(self):
        group = ServiceGroup.objects.create(name="r3-svc-group",
                                            description="sg")
        resp = self.client.post(
            "/api/v1/service-groups/%d/actions" % group.id,
            {"action_id": self.policy.id}, content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["action_type"], "throttle")
        detail = self.client.get("/api/v1/service-groups/%d" % group.id)
        self.assertEqual(detail.json()["group"]["action_id"], self.policy.id)
        self.assertEqual(detail.json()["group"]["action_type"], "throttle")


# ------------------------------------------------------------------ devices --

class DeviceTests(BaseRound3):

    def test_action_shells_crud(self):
        url = "/api/v1/devices/%s/action-shells" % self.svc_uuid(self.device)
        created = self.client.post(url, {
            "action": "throttle", "action_type": "throttle",
            "shell": "policy-map LIMIT\n police 100000000\n",
        }, content_type="application/json")
        self.assertEqual(created.status_code, 201, created.content)
        shell_id = created.json()["id"]
        self.assertEqual(created.json()["device_id"], self.svc_uuid(self.device))
        dup = self.client.post(url, {
            "action": "throttle", "action_type": "throttle", "shell": "x",
        }, content_type="application/json")
        self.assertEqual(dup.status_code, 409, dup.content)
        listed = self.client.get(url)
        self.assertEqual(len(listed.json()["shells"]), 1)
        upd = self.client.put("%s/%d" % (url, shell_id),
                              {"shell": "policy-map LIMIT2\n"},
                              content_type="application/json")
        self.assertEqual(upd.status_code, 200, upd.content)
        self.assertIn("LIMIT2", upd.json()["shell"])
        gone = self.client.delete("%s/%d" % (url, shell_id))
        self.assertEqual(gone.status_code, 200, gone.content)
        self.assertEqual(self.client.get(url).json()["shells"], [])

    def test_nfsen_consumed_empty_in_production(self):
        # No real nfdump read exists yet: no fabricated flows.
        resp = self.client.get("/api/v1/nfsen/consumed")
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        self.assertEqual(body["source"], "nfdump-ssh")
        self.assertEqual(body["rows"], [])


# ------------------------------------------------------------------ services --

class ServiceTests(BaseRound3):

    def test_patch_section5_fields_and_api_status(self):
        url = "/api/v1/services/%s" % self.svc_uuid(self.service)
        resp = self.client.patch(url, {
            "interface_on_device": "Gi0/2",
            "router_device": "r3-router",
            "router_device_id": self.svc_uuid(self.device),
            "shaped_bandwidth_mbps": 100,
            "ip_range": "10.2.0.0/24",
            "interface_type": "vlan",
        }, content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        self.assertEqual(body["interface_on_device"], "Gi0/2")
        self.assertEqual(body["router_device"], "r3-router")
        self.assertEqual(body["shaped_bandwidth_mbps"], 100)
        self.assertEqual(body["ip_range"], "10.2.0.0/24")
        self.assertEqual(body["interface_type"], "vlan")
        self.assertEqual(body["api_status"], "active")
        suspended = self.client.get(
            "/api/v1/services/%s" % self.svc_uuid(self.suspended)).json()
        self.assertEqual(suspended["status"], "suspended")
        self.assertEqual(suspended["api_status"], "inactive")
        pending = self.client.get(
            "/api/v1/services/%s" % self.svc_uuid(self.pending)).json()
        self.assertEqual(pending["api_status"], "activating")
        terminated = self.client.get(
            "/api/v1/services/%s" % self.svc_uuid(self.terminated)).json()
        self.assertEqual(terminated["api_status"], "deleted")

    def test_assign_action_to_service(self):
        resp = self.client.post(
            "/api/v1/services/%s/actions" % self.svc_uuid(self.service),
            {"action_type": "throttle"}, content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["action_id"], self.policy.id)
        self.assertTrue(PolicyAssignments.objects.filter(
            scope="service", scope_id=self.service.id,
            policy_id=self.policy).exists())


# ------------------------------------------------------- traffic + packages --

class TrafficTests(BaseRound3):

    def test_purchased_and_records(self):
        TrafficRecord.objects.create(
            service=self.service, package=self.package,
            bytes=10 * 1024 ** 4, kind="purchase")
        TrafficRecord.objects.create(
            service=self.service, package=None, bytes=12345,
            kind="usage")
        purchased = self.client.get("/api/v1/traffic/purchased")
        self.assertEqual(purchased.status_code, 200, purchased.content)
        items = purchased.json()["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["package"], "10TB")
        self.assertEqual(items[0]["customer"], "R3 Customer")
        self.assertEqual(items[0]["service_public_id"], "ADS-SRV-2026-840001")
        self.assertEqual(items[0]["status"], "completed")
        records = self.client.get(
            "/api/v1/traffic/records?service_id=%s" % self.svc_uuid(self.service))
        self.assertEqual(len(records.json()["records"]), 2)
        missing = self.client.get("/api/v1/traffic/records")
        self.assertEqual(missing.status_code, 400, missing.content)


class PackageTests(BaseRound3):

    def test_package_crud(self):
        resp = self.client.post("/api/v1/whmcs/module/packages", {
            "name": "20TB", "traffic_bytes": 20 * 1024 ** 4, "active": True,
        }, content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)
        pkg_id = resp.json()["id"]
        # No money in the panel: the package carries traffic volume only.
        self.assertNotIn("amount", resp.json())
        self.assertNotIn("currency", resp.json())
        self.assertNotIn("vat_included", resp.json())
        bad = self.client.post("/api/v1/whmcs/module/packages", {
            "name": "bad", "traffic_bytes": 0,
        }, content_type="application/json")
        self.assertEqual(bad.status_code, 400, bad.content)
        upd = self.client.put(
            "/api/v1/whmcs/module/packages/%d" % pkg_id,
            {"traffic_bytes": 21 * 1024 ** 4},
            content_type="application/json")
        self.assertEqual(upd.json()["traffic_bytes"], 21 * 1024 ** 4)
        gone = self.client.delete(
            "/api/v1/whmcs/module/packages/%d" % pkg_id)
        self.assertEqual(gone.status_code, 200, gone.content)
        self.assertEqual(
            self.client.get(
                "/api/v1/whmcs/module/packages/%d" % pkg_id).status_code, 404)


# ------------------------------------------- module settings: no money --

class ModuleSettingsTests(BaseRound3):

    def test_module_settings_carry_only_visibility_flags(self):
        resp = self.client.get("/api/v1/whmcs/module/settings")
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        # Money lives ONLY in the WHMCS module: no currency/VAT keys here.
        self.assertNotIn("currency", body)
        self.assertNotIn("vat_enabled", body)
        self.assertNotIn("vat_percent", body)
        self.assertTrue(body["show_usage_graph"])
        self.assertTrue(body["show_usage_log"])
        self.assertTrue(body["show_purchase_log"])

    def test_module_settings_reject_money_fields(self):
        # Money fields are dropped at the API boundary, never stored:
        # the serializer declares only the three visibility flags and
        # update_module_settings writes only those flags, so an unknown
        # money key is ignored (standard DRF behaviour) rather than
        # persisted. The contract is "no money key anywhere", not a 400.
        bad = self.client.put("/api/v1/whmcs/module/settings",
                              {"currency": "eur", "vat_enabled": True,
                               "vat_percent": 10},
                              content_type="application/json")
        self.assertEqual(bad.status_code, 200, bad.content)
        body = bad.json()
        self.assertNotIn("currency", body)
        self.assertNotIn("vat_enabled", body)
        self.assertNotIn("vat_percent", body)
        again = self.client.get("/api/v1/whmcs/module/settings")
        self.assertEqual(again.status_code, 200, again.content)
        self.assertNotIn("currency", again.json())
        self.assertNotIn("vat_enabled", again.json())
        self.assertNotIn("vat_percent", again.json())

    def test_panel_purchase_endpoint_is_gone(self):
        # Purchases (wallet + VAT) happen ONLY in the WHMCS module.
        resp = self.client.post("/api/v1/whmcs/module/purchase", {
            "service_id": self.svc_uuid(self.pending),
            "package_id": self.package.id, "confirmed": True,
        }, content_type="application/json")
        self.assertEqual(resp.status_code, 404, resp.content)


class ModuleInfoTests(BaseRound3):
    """About/Downloads pages (GET /whmcs/module/info): the shipped
    module version + ZIP filename (2026-12-07)."""

    def test_module_info_returns_shipped_version(self):
        resp = self.client.get("/api/v1/whmcs/module/info")
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        self.assertEqual(body["version"], "1.1.7")
        self.assertEqual(body["filename"], "autods-whmcs-module-1.1.7.zip")
        self.assertEqual(body["name"], "AutoDS Traffic WHMCS Module")


class UsageTests(BaseRound3):

    def _seed_usage(self):
        now = timezone.now()
        TrafficHourlyUsage.objects.create(
            service_id=self.service,
            period_start=now - timedelta(hours=1), bytes_in=100, bytes_out=50)
        TrafficHourlyUsage.objects.create(
            service_id=self.service,
            period_start=now - timedelta(hours=5), bytes_in=200, bytes_out=100)
        TrafficDailyUsage.objects.create(
            service_id=self.service, period_start=(now - timedelta(days=1)).date(),
            bytes_in=1000, bytes_out=500)
        TrafficDailyUsage.objects.create(
            service_id=self.service, period_start=(now - timedelta(days=2)).date(),
            bytes_in=2000, bytes_out=1000)

    def test_usage_ranges_and_legacy_summary(self):
        self._seed_usage()
        url = "/api/v1/whmcs/services/%s/usage" % self.service.id
        six = self.client.get(url + "?range=6h")
        self.assertEqual(six.status_code, 200, six.content)
        points = six.json()["points"]
        self.assertEqual(len(points), 2)
        self.assertEqual(sum(p["bytes_total"] for p in points), 450)
        self.assertNotIn("shaped", six.text)
        daily = self.client.get(url + "?range=daily")
        self.assertEqual(len(daily.json()["points"]), 2)
        two = self.client.get(url + "?range=2d")
        self.assertEqual(len(two.json()["points"]), 2)
        self.assertEqual(sum(p["bytes_total"] for p in two.json()["points"]), 4500)
        self.assertEqual(self.client.get(url + "?range=1m").status_code, 200)
        self.assertEqual(self.client.get(url + "?range=3m").status_code, 200)
        bad = self.client.get(url + "?range=9y")
        self.assertEqual(bad.status_code, 400, bad.content)
        legacy = self.client.get(url)
        self.assertEqual(legacy.status_code, 200, legacy.content)
        self.assertEqual(legacy.json()["publicId"], "ADS-SRV-2026-840001")

    def test_usage_and_purchase_logs(self):
        TrafficRecord.objects.create(
            service=self.service, package=None, bytes=777,
            kind="usage")
        TrafficRecord.objects.create(
            service=self.service, package=self.package, bytes=10 * 1024 ** 4,
            kind="purchase")
        resp = self.client.get(
            "/api/v1/whmcs/services/%s/logs" % self.service.id)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(len(resp.json()["usage_log"]), 1)
        self.assertEqual(len(resp.json()["purchase_log"]), 1)
        self.assertNotIn("shaped", resp.text)

    def test_shape_check_unavailable_in_production(self):
        # No SSH credentials are stored for the router device: the
        # endpoint reports 501 naming the missing piece and writes no
        # ActionLog row — never a fake "succeeded" (user, 2026-12-07;
        # real SSH check user, 2026-12-08).
        url = "/api/v1/whmcs/services/%s/shape-check" % self.service.id
        resp = self.client.post(url, {"policy": "POLICY-1", "direction": "output"},
                                content_type="application/json")
        self.assertEqual(resp.status_code, 501, resp.content)
        self.assertIn("no SSH credentials", resp.json()["detail"])
        self.assertFalse(ActionLog.objects.filter(
            action="shape", service=self.service).exists())

    def test_shape_check_not_configured(self):
        # Real SSH check (user, 2026-12-08): the router answers, the
        # policy line is absent — configured False, full shell output
        # in the response, one ActionLog row, read-only shell only.
        _store_creds(self.device, "netops", "Rtr-pw-1")
        engine = _fake_shape_engine(SHAPE_CLEAN_OUTPUT)
        url = "/api/v1/whmcs/services/%s/shape-check" % self.service.id
        with mock.patch("core.ssh_executor.execute_shell_on_device",
                        side_effect=engine):
            resp = self.client.post(
                url, {"bandwidth_mbps": 10, "type": "output"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        self.assertFalse(body["configured"])
        self.assertFalse(body["applied"])
        self.assertEqual(body["policy"], "service-policy output 10m")
        self.assertNotIn("service-policy output 10m", body["output"])
        self.assertIn("GigabitEthernet0/1", body["output"])
        self.assertIsNotNone(body["execution_id"])
        self.assertEqual(len(engine.calls), 1)
        self.assertEqual(engine.calls[0][1],
                         ["show run interface GigabitEthernet 0/1"])
        row = ActionLog.objects.get(action="shape", service=self.service)
        self.assertEqual(row.status, "succeeded")
        self.assertIn("not configured", row.detail)

    def test_shape_check_configured(self):
        # The running-config shows the policy line — configured True.
        _store_creds(self.device, "netops", "Rtr-pw-1")
        engine = _fake_shape_engine(SHAPE_CONFIGURED_OUTPUT)
        url = "/api/v1/whmcs/services/%s/shape-check" % self.service.id
        with mock.patch("core.ssh_executor.execute_shell_on_device",
                        side_effect=engine):
            resp = self.client.post(
                url, {"bandwidth_mbps": 10, "type": "output"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertTrue(resp.json()["configured"])
        self.assertTrue(ActionLog.objects.filter(
            action="shape", service=self.service,
            status="succeeded").exists())

    def test_shape_check_configured_ignores_other_rate(self):
        # A 100 Mbps policy on the device is NOT a match for a 10 Mbps
        # check — no false positive from the "10m" prefix of "100m".
        _store_creds(self.device, "netops", "Rtr-pw-1")
        output = SHAPE_CONFIGURED_OUTPUT.replace(
            "service-policy output 10m", "service-policy output 100m")
        engine = _fake_shape_engine(output)
        url = "/api/v1/whmcs/services/%s/shape-check" % self.service.id
        with mock.patch("core.ssh_executor.execute_shell_on_device",
                        side_effect=engine):
            resp = self.client.post(
                url, {"bandwidth_mbps": 10, "type": "output"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertFalse(resp.json()["configured"])

    def test_shape_check_ssh_failure_is_503(self):
        # SSH failure is a 503 with the error attached — never a fake
        # success, and the failed run is logged, not silent.
        _store_creds(self.device, "netops", "Rtr-pw-1")
        engine = _fake_shape_engine(fail=True)
        url = "/api/v1/whmcs/services/%s/shape-check" % self.service.id
        with mock.patch("core.ssh_executor.execute_shell_on_device",
                        side_effect=engine):
            resp = self.client.post(
                url, {"bandwidth_mbps": 10, "type": "output"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 503, resp.content)
        self.assertIn("fake SSH login failed", resp.json()["detail"])
        row = ActionLog.objects.get(action="shape", service=self.service)
        self.assertEqual(row.status, "failed")

    def test_shape_check_no_device_501(self):
        # No router device assigned to the service: 501 naming the
        # missing piece, nothing written.
        self.service.router_device = ""
        self.service.save(update_fields=["router_device"])
        url = "/api/v1/whmcs/services/%s/shape-check" % self.service.id
        resp = self.client.post(url, {"policy": "POLICY-1", "direction": "output"},
                                content_type="application/json")
        self.assertEqual(resp.status_code, 501, resp.content)
        self.assertIn("no router device", resp.json()["detail"])
        self.assertFalse(ActionLog.objects.filter(
            action="shape", service=self.service).exists())

    def test_module_logs_categories(self):
        log = ModuleLog.objects.create(
            category="errors", message="boom",
            service_public_id="ADS-SRV-2026-840001")
        resp = self.client.get("/api/v1/whmcs/module/logs?category=errors")
        self.assertEqual([i["id"] for i in resp.json()["items"]], [log.id])
        bad = self.client.get("/api/v1/whmcs/module/logs?category=nope")
        self.assertEqual(bad.status_code, 400, bad.content)


# ------------------------------------------------------- settings (§8/§16) --

class SettingsTests(BaseRound3):

    def test_widget_settings_default_and_clamp(self):
        get = self.client.get("/api/v1/settings/widgets")
        self.assertEqual(get.json(), {"rows_visible": 5})
        put = self.client.put("/api/v1/settings/widgets", {"rows_visible": 4},
                              content_type="application/json")
        self.assertEqual(put.json(), {"rows_visible": 4})
        self.assertEqual(self.client.put(
            "/api/v1/settings/widgets", {"rows_visible": 0},
            content_type="application/json").status_code, 400)
        self.assertEqual(self.client.put(
            "/api/v1/settings/widgets", {"rows_visible": 21},
            content_type="application/json").status_code, 400)
        # The older /update route keeps working too.
        legacy = self.client.put("/api/v1/settings/widgets/update",
                                 {"rows_visible": 7},
                                 content_type="application/json")
        self.assertEqual(legacy.json(), {"rows_visible": 7})

    def test_api_keys_crud_rotation(self):
        from datetime import datetime as _dt
        future = (_dt.now(dt_timezone.utc) + timedelta(days=30)).isoformat()
        created = self.client.post("/api/v1/settings/api-keys", {
            "name": "whmcs-link", "scopes": ["whmcs"], "expires_at": future,
        }, content_type="application/json")
        self.assertEqual(created.status_code, 201, created.content)
        body = created.json()
        self.assertTrue(body["key_id"].startswith("ak_"))
        self.assertIn("secret", body)
        secret = body["secret"]
        key_id = body["id"]
        listed = self.client.get("/api/v1/settings/api-keys")
        self.assertEqual(len(listed.json()["keys"]), 1)
        self.assertNotIn(secret, listed.text)
        self.assertNotIn("secret", listed.text.replace(
            '"secret_configured"', ""))
        bad_scope = self.client.post("/api/v1/settings/api-keys", {
            "name": "bad", "scopes": ["root"],
        }, content_type="application/json")
        self.assertEqual(bad_scope.status_code, 400, bad_scope.content)
        past = self.client.post("/api/v1/settings/api-keys", {
            "name": "past", "scopes": ["whmcs"],
            "expires_at": "2020-01-01T00:00:00Z",
        }, content_type="application/json")
        self.assertEqual(past.status_code, 400, past.content)
        rotated = self.client.post("/api/v1/settings/api-keys", {
            "name": "whmcs-link-2", "scopes": ["whmcs"], "rotate_from": key_id,
        }, content_type="application/json")
        self.assertEqual(rotated.status_code, 201, rotated.content)
        self.assertEqual(rotated.json()["rotated_from"], key_id)
        self.assertEqual(
            [k["name"] for k in self.client.get("/api/v1/settings/api-keys").json()["keys"]],
            ["whmcs-link-2"])
        gone = self.client.delete(
            "/api/v1/settings/api-keys/%d" % rotated.json()["id"])
        self.assertEqual(gone.status_code, 200, gone.content)
        self.assertEqual(
            self.client.get("/api/v1/settings/api-keys").json()["keys"], [])

    def test_sync_interval_validation(self):
        self.assertEqual(
            self.client.get("/api/v1/settings/sync-interval").json(),
            {"interval_minutes": 5})
        ok = self.client.put("/api/v1/settings/sync-interval",
                             {"interval_minutes": 30},
                             content_type="application/json")
        self.assertEqual(ok.json(), {"interval_minutes": 30})
        self.assertEqual(
            self.client.put("/api/v1/settings/sync-interval",
                            {"interval_minutes": 0},
                            content_type="application/json").status_code, 400)
        self.assertEqual(
            self.client.put("/api/v1/settings/sync-interval",
                            {"interval_minutes": 61},
                            content_type="application/json").status_code, 400)


# ------------------------------------------------- webhooks (§9 items 16–17) --

class WebhookSettingsTests(BaseRound3):

    def test_two_direction_settings_crud(self):
        get = self.client.get("/api/v1/settings/webhooks")
        self.assertEqual(get.status_code, 200, get.content)
        body = get.json()
        self.assertEqual(set(body.keys()), {"outbound", "inbound"})
        self.assertIsNone(body["outbound"]["secret"])
        self.assertFalse(body["outbound"]["secret_configured"])
        self.assertIn("/api/v1/webhooks/inbound",
                      body["inbound"]["endpoint_url"])
        put = self.set_webhooks(
            outbound={"enabled": True,
                      "url": "https://whmcs.example.invalid/hook",
                      "secret": "OUT-SECRET", "events": ["usage.push"]},
            inbound={"enabled": True, "secret": "IN-SECRET",
                     "accepted_events": ["service.suspended"]})
        self.assertTrue(put["outbound"]["enabled"])
        self.assertTrue(put["outbound"]["secret_configured"])
        self.assertIsNone(put["outbound"]["secret"])
        self.assertNotIn("OUT-SECRET", json.dumps(put))
        self.assertNotIn("IN-SECRET", json.dumps(put))
        self.assertTrue(put["inbound"]["secret_configured"])
        bad = self.client.put("/api/v1/settings/webhooks",
                              {"outbound": {"events": ["nope"]}},
                              content_type="application/json")
        self.assertEqual(bad.status_code, 400, bad.content)
        bad_url = self.client.put("/api/v1/settings/webhooks",
                                  {"outbound": {"url": "ftp://x.invalid/h"}},
                                  content_type="application/json")
        self.assertEqual(bad_url.status_code, 400, bad_url.content)


class WebhookDispatchTests(BaseRound3):

    def setUp(self):
        super().setUp()
        self.set_webhooks(outbound={
            "enabled": True, "url": "https://whmcs.example.invalid/hook",
            "secret": "out-secret", "events": ["usage.push"]})

    def _verify_signature(self, call, body):
        headers = call["headers"]
        message = "|".join(["POST", "/hook", headers["X-AutoDS-Timestamp"],
                            headers["X-AutoDS-Nonce"],
                            hashlib.sha256(body).hexdigest()])
        expected = hmac_mod.new(
            b"out-secret", message.encode(), hashlib.sha256).hexdigest()
        self.assertTrue(hmac_mod.compare_digest(
            expected, headers["X-AutoDS-Signature"]))
        self.assertIn("Idempotency-Key", headers)

    def test_dispatch_signs_and_delivers(self):
        calls = []

        def fake_post(url, data, headers, timeout):
            calls.append({"url": url, "data": data, "headers": headers})
            return FakeResponse(200)

        result = dispatch_usage_webhook(http_post=fake_post, backoff_seconds=(0, 0))
        self.assertTrue(result["ok"])
        self.assertEqual(result["status"], 200)
        self.assertEqual(result["attempts"], 1)
        # One POST per service, each in the WHMCS receiver's contract
        # shape (top-level service id + required bytes_total) — never
        # a single aggregate payload.
        self.assertEqual(len(calls), 4)
        self.assertEqual(result["services_count"], 4)
        self.assertEqual(result["delivered"], 4)
        seen = set()
        for call in calls:
            self.assertEqual(call["url"], "https://whmcs.example.invalid/hook")
            body = json.loads(call["data"])
            self.assertNotIn("services", body)
            self.assertIn(body["service_public_id"], (
                "ADS-SRV-2026-840001", "ADS-SRV-2026-840002",
                "ADS-SRV-2026-840003", "ADS-SRV-2026-840005"))
            seen.add(body["service_public_id"])
            self.assertIn("bytes_total", body)
            self.assertGreaterEqual(body["bytes_total"], 0)
            self.assertIn("window_start", body)
            self.assertIn("window_end", body)
            self.assertIn("period_start", body)
            self.assertIn("period_end", body)
            self._verify_signature(call, call["data"])
        self.assertEqual(len(seen), 4)
        deliveries = WebhookDelivery.objects.filter(event="usage.push")
        self.assertEqual(deliveries.count(), 4)
        self.assertTrue(all(d.status == "delivered" for d in deliveries))
        self.assertTrue(ModuleLog.objects.filter(
            category="webhook",
            message__icontains="delivered").exists())

    def test_dispatch_retries_then_succeeds(self):
        attempts = {"n": 0}

        def flaky(url, data, headers, timeout):
            attempts["n"] += 1
            if attempts["n"] < 3:
                raise ConnectionError("down")
            return FakeResponse(200)

        result = dispatch_usage_webhook(http_post=flaky, backoff_seconds=(0, 0))
        self.assertTrue(result["ok"])
        # Worst per-service attempt count is 3 (first service retried
        # twice); the other three services succeed on their first try,
        # so the fake is hit 3 + 1 + 1 + 1 = 6 times in total.
        self.assertEqual(result["attempts"], 3)
        self.assertEqual(attempts["n"], 6)
        self.assertEqual(result["delivered"], 4)

    def test_dispatch_failure_logged(self):
        def failing(url, data, headers, timeout):
            raise ConnectionError("down")

        result = dispatch_usage_webhook(http_post=failing, backoff_seconds=(0, 0))
        self.assertFalse(result["ok"])
        self.assertEqual(result["attempts"], 3)
        self.assertEqual(result["delivered"], 0)
        deliveries = WebhookDelivery.objects.filter(event="usage.push")
        self.assertEqual(deliveries.count(), 4)
        self.assertTrue(all(d.status == "failed" for d in deliveries))
        self.assertTrue(all(d.attempts == 3 for d in deliveries))
        self.assertTrue(ModuleLog.objects.filter(
            category="webhook", message__icontains="FAILED").exists())

    def test_dispatch_disabled(self):
        self.set_webhooks(outbound={"enabled": False})
        result = dispatch_usage_webhook(http_post=lambda *a, **k: FakeResponse(200))
        self.assertFalse(result["ok"])
        self.assertIn("disabled", result["error"])

    def test_test_send_view_with_mocked_http(self):
        import core.services_round3 as r3
        calls = []
        real = r3._default_http_post
        r3._default_http_post = lambda url, data, headers, timeout: (
            calls.append({"url": url, "data": data, "headers": headers}),
            FakeResponse(200))[1]
        try:
            resp = self.client.post("/api/v1/settings/webhooks/test-send",
                                    {"event": "usage.push"},
                                    content_type="application/json")
        finally:
            r3._default_http_post = real
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json(), {"ok": True, "status": 200, "error": None})
        self.assertEqual(len(calls), 1)
        self._verify_signature(calls[0], calls[0]["data"])

    def test_test_send_unconfigured_url(self):
        self.set_webhooks(outbound={"url": "", "events": ["usage.push"]})
        resp = self.client.post("/api/v1/settings/webhooks/test-send",
                                {"event": "usage.push"},
                                content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertFalse(resp.json()["ok"])
        self.assertIsNone(resp.json()["status"])

    def test_deliveries_filter_by_direction(self):
        self.client.post("/api/v1/settings/webhooks/test-send",
                         {"event": "usage.push"},
                         content_type="application/json")
        out = self.client.get("/api/v1/settings/webhooks/deliveries?direction=outbound")
        self.assertTrue(any(
            i["event"] == "usage.push" for i in out.json()["items"]))
        inbound = self.client.get(
            "/api/v1/settings/webhooks/deliveries?direction=inbound")
        self.assertEqual(inbound.json()["items"], [])


class InboundWebhookTests(BaseRound3):

    def _post_inbound(self, event, secret="in-secret", **extra):
        payload = {"event": event}
        payload.update(extra)
        body = json.dumps(payload).encode()
        headers = sign_whmcs_request(
            secret, "POST", "/api/v1/webhooks/inbound", body)
        meta = {"HTTP_%s" % k.replace("-", "_").upper(): v
                for k, v in headers.items()
                if k.startswith("X-AutoDS")}
        return self.client.post("/api/v1/webhooks/inbound", body,
                                content_type="application/json", **meta)

    def test_inbound_valid_applies_event(self):
        self.set_webhooks(inbound={
            "enabled": True, "secret": "in-secret",
            "accepted_events": ["service.suspended", "service.cancelled",
                               "service.purchased", "client.updated"]})
        resp = self._post_inbound(
            "service.suspended", public_id="ADS-SRV-2026-840001")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["applied"], True)
        self.service.refresh_from_db()
        self.assertEqual(self.service.status, "suspended")
        deliveries = self.client.get(
            "/api/v1/settings/webhooks/deliveries?direction=inbound")
        self.assertEqual(len(deliveries.json()["items"]), 1)
        self.assertEqual(deliveries.json()["items"][0]["status"], "delivered")

    def test_inbound_bad_signature_401(self):
        self.set_webhooks(inbound={"enabled": True, "secret": "in-secret"})
        resp = self._post_inbound(
            "service.suspended", secret="wrong-secret",
            public_id="ADS-SRV-2026-840001")
        self.assertEqual(resp.status_code, 401, resp.content)
        self.service.refresh_from_db()
        self.assertEqual(self.service.status, "active")

    def test_inbound_disabled_403(self):
        self.set_webhooks(inbound={"enabled": False, "secret": "in-secret"})
        resp = self._post_inbound(
            "service.suspended", public_id="ADS-SRV-2026-840001")
        self.assertEqual(resp.status_code, 403, resp.content)

    def test_inbound_unaccepted_event_404(self):
        self.set_webhooks(inbound={
            "enabled": True, "secret": "in-secret",
            "accepted_events": ["service.suspended"]})
        resp = self._post_inbound(
            "service.cancelled", public_id="ADS-SRV-2026-840001")
        self.assertEqual(resp.status_code, 404, resp.content)

    def test_inbound_client_updated(self):
        self.set_webhooks(inbound={
            "enabled": True, "secret": "in-secret",
            "accepted_events": ["client.updated"]})
        resp = self._post_inbound(
            "client.updated", whmcs_client_id=840001,
            full_name="R3 Renamed By WHMCS")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertTrue(resp.json()["applied"])
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.display_name, "R3 Renamed By WHMCS")


class NfsenPullTests(BaseRound3):

    def test_celery_tasks_and_command_run_on_demand(self):
        from core.tasks import nfsen_pull as pull_task
        from core.tasks import webhook_push_usage as push_task
        push_result = push_task.apply(kwargs={"force": True}).get()
        self.assertIn("ok", push_result)
        pull_result = pull_task.apply(kwargs={"force": True}).get()
        # No NfSen server with SSH credentials is configured, so the
        # pull is skipped and nothing is fabricated.
        self.assertEqual(pull_result["source"], "unconfigured")
        self.assertTrue(pull_result["skipped"])
        self.assertTrue(pull_result["due"])
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()
        call_command("sync_cycle", force=True, stdout=out)
        self.assertIn("webhook", out.getvalue())
        self.assertIn("nfsen_pull", out.getvalue())


# ------------------------------------------------------- visibility (§9.18) --

class VisibilityToggleTests(BaseRound3):

    def _seed_logs(self):
        TrafficRecord.objects.create(
            service=self.service, package=None, bytes=777,
            kind="usage")
        TrafficRecord.objects.create(
            service=self.service, package=self.package,
            bytes=10 * 1024 ** 4, kind="purchase")

    def test_usage_graph_toggle(self):
        url = "/api/v1/whmcs/services/%s/usage?range=6h" % self.service.id
        self.assertEqual(self.client.get(url).status_code, 200)
        self.client.put("/api/v1/whmcs/module/settings",
                        {"show_usage_graph": False},
                        content_type="application/json")
        hidden = self.client.get(url)
        self.assertEqual(hidden.status_code, 403, hidden.content)
        self.assertEqual(hidden.json(), {"error": "hidden_by_admin"})
        self.client.put("/api/v1/whmcs/module/settings",
                        {"show_usage_graph": True},
                        content_type="application/json")
        self.assertEqual(self.client.get(url).status_code, 200)

    def test_logs_toggles_omit_keys(self):
        self._seed_logs()
        url = "/api/v1/whmcs/services/%s/logs" % self.service.id
        both = self.client.get(url).json()
        self.assertIn("usage_log", both)
        self.assertIn("purchase_log", both)
        self.client.put("/api/v1/whmcs/module/settings",
                        {"show_usage_log": False},
                        content_type="application/json")
        only_purchase = self.client.get(url).json()
        self.assertNotIn("usage_log", only_purchase)
        self.assertIn("purchase_log", only_purchase)
        self.client.put("/api/v1/whmcs/module/settings",
                        {"show_usage_log": True, "show_purchase_log": False},
                        content_type="application/json")
        only_usage = self.client.get(url).json()
        self.assertIn("usage_log", only_usage)
        self.assertNotIn("purchase_log", only_usage)
