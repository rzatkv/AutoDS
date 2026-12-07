"""Tests for the WHMCS module <-> backend endpoint fixes (2026-12-01).

Covers: GET /whmcs/ping, POST /whmcs/services/<id>/shape-apply,
GET /whmcs/services/<id>/traffic-records (all HMAC + X-API-Key
verified exactly like the other /whmcs/* endpoints), the hyphenated
lifecycle routes the module now calls (change-package, reset-quota,
dry-run resolve; the old underscored paths 404), and the shape-check
dual-auth/dual-field fix that makes the module's check -> apply flow
reachable at all (before it, the module's check failed auth + fields
and silently fell back to its mock, so shape-apply was never called).
"""
import hashlib
import hmac
import json
import time
import uuid
from datetime import datetime, timezone as dt_timezone
from unittest import mock

from core.tests.helpers import (
    auth_client,
    ensure_test_env,
    make_admin,
    super_admin_with_perms,
)

ensure_test_env()

from django.test import Client, TestCase, override_settings
from django.core.cache import cache

from core.crypto import encrypt
from core.models import ActionLog, ModuleLog, TrafficPackage, TrafficRecord
from core.models_generated import Customers, NfsenSources, Services
from core.rate_limit import reset_rate_limits

SECRET = "k" * 32
KEY_ID = "test-key"


def _hmac_headers(secret=SECRET, body=None, method="GET", path=""):
    # Same signing pattern as test_phase2_whmcs / the traffic-basis
    # tests: HMAC-SHA256(secret, "METHOD|path|ts|nonce|sha256(body)").
    # GETs are verified against the EMPTY body; POSTs sign their JSON
    # body. Nonce and idempotency key are unique per call — replays
    # are rejected.
    body = b"" if body is None else body
    ts = str(int(time.time()))
    nonce = uuid.uuid4().hex
    body_hash = hashlib.sha256(body).hexdigest()
    msg = "|".join([method, path, ts, nonce, body_hash])
    sig = hmac.new(secret.encode(), msg.encode(), hashlib.sha256).hexdigest()
    return {
        "X-API-Key": KEY_ID,
        "X-AutoDS-Timestamp": ts,
        "X-AutoDS-Nonce": nonce,
        "X-AutoDS-Signature": sig,
        "Idempotency-Key": "test-idem-endpoints-" + uuid.uuid4().hex,
    }


class WhmcsModuleEndpointsTests(TestCase):
    def setUp(self):
        cache.clear()
        reset_rate_limits()
        self.client = Client()

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("epadmin")
        super_admin_with_perms(cls.admin, ("services.read", "services.write"))
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=840001,
            whmcs_user_id="whmcs-1001", customer_type="unknown",
            display_name="Endpoint Customer", email="ep@example.invalid",
            mobile_enc=encrypt(b"09123456789"),
            created_at=datetime(2026, 11, 29, tzinfo=dt_timezone.utc),
        )
        cls.customer2 = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=840002,
            whmcs_user_id="whmcs-1002", customer_type="unknown",
            display_name="Endpoint Second", email="ep2@example.invalid",
            created_at=datetime(2026, 11, 30, tzinfo=dt_timezone.utc),
        )
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="ep-src", collector_host="127.0.0.1",
            flow_version="v9", data_root="/tmp/ep-mock", sampling_rate=1,
            is_active=True,
        )
        cls.service = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-840001",
            whmcs_service_id=840001, customer_id=cls.customer,
            nfsen_source_id=cls.source, package="lab-100g", status="active",
            monthly_quota_bytes=100 * 1024 ** 3, billing_cycle="monthly",
            period_start=datetime(2026, 11, 1, tzinfo=dt_timezone.utc),
            period_end=datetime(2026, 12, 1, tzinfo=dt_timezone.utc),
            interface_on_device="GigabitEthernet0/1",
            router_device="ep-router", ip_range="10.1.0.0/24",
            interface_type="ethernet",
        )
        cls.other = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-840002",
            whmcs_service_id=840002, customer_id=cls.customer2,
            nfsen_source_id=cls.source, package="lab", status="active",
            monthly_quota_bytes=10 * 1024 ** 3, billing_cycle="monthly",
            period_start=datetime(2026, 11, 1, tzinfo=dt_timezone.utc),
            period_end=datetime(2026, 12, 1, tzinfo=dt_timezone.utc),
        )
        cls.package = TrafficPackage.objects.create(
            name="10TB", traffic_bytes=10 * 1024 ** 4, active=True)

    # -- helpers ------------------------------------------------------
    def _patched(self):
        return mock.patch.multiple(
            "api_security.whmcs_verify",
            _secret_for_key=mock.Mock(return_value=SECRET),
            _ip_allowed_for_key=mock.Mock(return_value=True),
            _rate_limited=mock.Mock(return_value=False))

    def _get(self, path):
        with self._patched():
            return self.client.get(
                path, headers=_hmac_headers(method="GET", path=path))

    def _post(self, path, body):
        raw = json.dumps(body).encode()
        with self._patched():
            return self.client.post(
                path, raw, content_type="application/json",
                headers=_hmac_headers(body=raw, method="POST", path=path))

    # -- ping ----------------------------------------------------------
    def test_ping_200_with_valid_hmac(self):
        resp = self._get("/api/v1/whmcs/ping")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json(), {
            "status": "ok", "service": "autods", "version": "3.0.0"})

    def test_ping_401_without_hmac(self):
        resp = self.client.get("/api/v1/whmcs/ping")
        self.assertEqual(resp.status_code, 401, resp.content)

    # -- shape-apply ---------------------------------------------------
    @override_settings(DEMO_MODE=True)
    def test_shape_apply_module_fields_applies_once(self):
        url = "/api/v1/whmcs/services/840001/shape-apply"
        first = self._post(url, {"bandwidth_mbps": 10, "type": "output"})
        self.assertEqual(first.status_code, 200, first.content)
        self.assertEqual(first.json(), {
            "configured": False, "applied": True, "source": "mock",
            "policy": "service-policy output 10m", "direction": "output"})
        self.assertTrue(ActionLog.objects.filter(
            action="shape", service=self.service).exists())
        self.assertTrue(ModuleLog.objects.filter(
            category="shape",
            service_public_id="ADS-SRV-2026-840001").exists())
        second = self._post(url, {"bandwidth_mbps": 10, "type": "output"})
        self.assertEqual(second.json()["configured"], True)
        self.assertEqual(second.json()["applied"], False)

    @override_settings(DEMO_MODE=True)
    def test_shape_apply_panel_fields(self):
        resp = self._post("/api/v1/whmcs/services/840001/shape-apply",
                          {"policy": "POLICY-9", "direction": "input"})
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["policy"], "POLICY-9")
        self.assertEqual(resp.json()["direction"], "input")
        self.assertEqual(resp.json()["applied"], True)

    @override_settings(DEMO_MODE=True)
    def test_shape_apply_validation_and_404(self):
        url = "/api/v1/whmcs/services/840001/shape-apply"
        bad = self._post(url, {"bandwidth_mbps": 10, "type": "sideways"})
        self.assertEqual(bad.status_code, 400, bad.content)
        zero = self._post(url, {"bandwidth_mbps": 0, "type": "output"})
        self.assertEqual(zero.status_code, 400, zero.content)
        missing = self._post("/api/v1/whmcs/services/999999/shape-apply",
                             {"bandwidth_mbps": 10, "type": "output"})
        self.assertEqual(missing.status_code, 404, missing.content)
        noauth = self.client.post(
            url, json.dumps({"bandwidth_mbps": 10, "type": "output"}),
            content_type="application/json")
        self.assertEqual(noauth.status_code, 401, noauth.content)

    # -- traffic-records ----------------------------------------------
    def test_traffic_records_scoped_to_service(self):
        TrafficRecord.objects.create(
            service=self.service, package=None, bytes=777, kind="usage")
        TrafficRecord.objects.create(
            service=self.service, package=self.package,
            bytes=10 * 1024 ** 4, kind="purchase")
        TrafficRecord.objects.create(
            service=self.other, package=None, bytes=111, kind="usage")
        resp = self._get("/api/v1/whmcs/services/840001/traffic-records")
        self.assertEqual(resp.status_code, 200, resp.content)
        rows = resp.json()["records"]
        self.assertEqual(len(rows), 2)
        self.assertEqual({r["kind"] for r in rows}, {"usage", "purchase"})
        self.assertTrue(all(
            r["service_public_id"] == "ADS-SRV-2026-840001" for r in rows))
        usage_only = self._get(
            "/api/v1/whmcs/services/840001/traffic-records?kind=usage")
        self.assertEqual(len(usage_only.json()["records"]), 1)
        self.assertEqual(usage_only.json()["records"][0]["bytes"], 777)
        limited = self._get(
            "/api/v1/whmcs/services/840001/traffic-records?limit=1")
        self.assertEqual(len(limited.json()["records"]), 1)

    def test_traffic_records_404_and_401(self):
        missing = self._get("/api/v1/whmcs/services/999999/traffic-records")
        self.assertEqual(missing.status_code, 404, missing.content)
        noauth = self.client.get("/api/v1/whmcs/services/840001/traffic-records")
        self.assertEqual(noauth.status_code, 401, noauth.content)

    # -- hyphenated lifecycle routes -----------------------------------
    def test_hyphenated_lifecycle_routes_resolve(self):
        # A nonexistent service id proves routing (200 "service not
        # found" from the handler) without mutating any service.
        for action in ("change-package", "reset-quota", "dry-run"):
            resp = self._post("/api/v1/whmcs/" + action,
                              {"whmcs_service_id": 999999})
            self.assertEqual(resp.status_code, 200, resp.content)
            self.assertEqual(resp.json()["success"], False)
            self.assertIn("service not found", resp.json()["error"])

    def test_underscored_lifecycle_paths_404(self):
        for action in ("change_package", "reset_quota", "dry_run"):
            resp = self._post("/api/v1/whmcs/" + action,
                              {"whmcs_service_id": 999999})
            self.assertEqual(resp.status_code, 404, resp.content)

    def test_lifecycle_post_not_blocked_by_csrf(self):
        # The default test client does NOT enforce CSRF, so a missing
        # @csrf_exempt on the lifecycle views only shows up live
        # (403 "CSRF cookie not set" on every lifecycle POST — caught
        # by the 2026-12-01 live probe). enforce_csrf_checks=True
        # reproduces the live behaviour here.
        from django.test import Client as CsrfClient

        client = CsrfClient(enforce_csrf_checks=True)
        raw = json.dumps({"whmcs_service_id": 999999}).encode()
        with self._patched():
            resp = client.post(
                "/api/v1/whmcs/change-package", raw,
                content_type="application/json",
                headers=_hmac_headers(
                    body=raw, method="POST",
                    path="/api/v1/whmcs/change-package"))
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["success"], False)

    # -- ranged usage: HMAC GET with a query string -------------------
    def test_ranged_usage_hmac_with_query_string(self):
        # The module's client-area chart calls
        # /whmcs/services/<WHMCS id>/usage?range=6h via HMAC. Two
        # pre-existing breaks blocked it: the signature was verified
        # against the bare path (the module signs path+query), and
        # the view resolved the id as a DB id / public id only (the
        # module sends its WHMCS service id). Both are fixed.
        resp = self._get("/api/v1/whmcs/services/840001/usage?range=6h")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["points"], [])

    # -- shape-check: module HMAC + fields ------------------------------
    @override_settings(DEMO_MODE=True)
    def test_shape_check_module_hmac_and_fields(self):
        check = self._post("/api/v1/whmcs/services/840001/shape-check",
                           {"bandwidth_mbps": 25, "type": "input"})
        self.assertEqual(check.status_code, 200, check.content)
        self.assertEqual(check.json(), {
            "configured": False, "applied": True, "source": "mock",
            "policy": "service-policy input 25m", "direction": "input"})
        # The check recorded the limit, so the apply for the SAME
        # limit reports already-configured — check and apply share
        # the store, which is what makes the module flow work.
        apply_resp = self._post(
            "/api/v1/whmcs/services/840001/shape-apply",
            {"bandwidth_mbps": 25, "type": "input"})
        self.assertEqual(apply_resp.json()["configured"], True)
        self.assertEqual(apply_resp.json()["applied"], False)

    @override_settings(DEMO_MODE=True)
    def test_shape_check_panel_session_still_works(self):
        admin_client = auth_client("epadmin")
        url = "/api/v1/whmcs/services/%s/shape-check" % self.service.id
        resp = admin_client.post(
            url, {"policy": "POLICY-1", "direction": "output"},
            content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["applied"], True)

    def test_shape_apply_unavailable_in_production(self):
        # DEMO_MODE off (the default): the WHMCS module gets a 501,
        # not a fake "applied" row (user, 2026-12-07).
        resp = self._post("/api/v1/whmcs/services/840001/shape-apply",
                          {"bandwidth_mbps": 10, "type": "output"})
        self.assertEqual(resp.status_code, 501, resp.content)
        self.assertFalse(ActionLog.objects.filter(
            action="shape", service=self.service).exists())

    # -- POST /whmcs/traffic/records (restructure 1.1.4, G13) ---------
    def test_traffic_records_create_201(self):
        resp = self._post("/api/v1/whmcs/traffic/records", {
            "whmcs_service_id": 840001, "whmcs_client_id": 840001,
            "kind": "purchase", "amount_gb": 500,
            "package_name": "10TB", "amount_charged": 12.5,
            "currency": "IRR", "expires_at": "2027-01-01 00:00:00"})
        self.assertEqual(resp.status_code, 201, resp.content)
        rec = TrafficRecord.objects.get(
            service=self.service, kind="purchase")
        self.assertEqual(rec.package, self.package)
        self.assertEqual(rec.bytes, 500 * 1024 ** 3)
        self.assertEqual(rec.expires_at.isoformat(),
                         "2027-01-01T00:00:00+00:00")
        # Django's JSON encoder renders UTC as "Z", not "+00:00".
        self.assertEqual(resp.json()["record"]["expires_at"],
                         "2027-01-01T00:00:00Z")
        # the GET view returns the expiry too
        rows = self._get(
            "/api/v1/whmcs/services/840001/traffic-records").json()["records"]
        self.assertEqual(rows[0]["expires_at"], "2027-01-01T00:00:00Z")

    def test_traffic_records_create_validation(self):
        base = {"whmcs_service_id": 840001, "kind": "purchase",
                "amount_gb": 10}
        null_exp = self._post("/api/v1/whmcs/traffic/records", base)
        self.assertEqual(null_exp.status_code, 201, null_exp.content)
        self.assertIsNone(TrafficRecord.objects.get(
            service=self.service, kind="purchase").expires_at)
        bad_kind = self._post("/api/v1/whmcs/traffic/records",
                              {**base, "kind": "refund"})
        self.assertEqual(bad_kind.status_code, 400, bad_kind.content)
        negative = self._post("/api/v1/whmcs/traffic/records",
                              {**base, "amount_gb": -1})
        self.assertEqual(negative.status_code, 400, negative.content)
        bad_expiry = self._post("/api/v1/whmcs/traffic/records",
                                {**base, "expires_at": "soon"})
        self.assertEqual(bad_expiry.status_code, 400, bad_expiry.content)
        missing = self._post("/api/v1/whmcs/traffic/records",
                             {**base, "whmcs_service_id": 999999})
        self.assertEqual(missing.status_code, 404, missing.content)
        noauth = self.client.post("/api/v1/whmcs/traffic/records",
                                  json.dumps(base),
                                  content_type="application/json")
        self.assertEqual(noauth.status_code, 401, noauth.content)
        # unknown package name stores NULL, still 201
        unknown_pkg = self._post("/api/v1/whmcs/traffic/records",
                                 {**base, "package_name": "no-such-package"})
        self.assertEqual(unknown_pkg.status_code, 201, unknown_pkg.content)
        self.assertIsNone(unknown_pkg.json()["record"]["package"])

    # -- service-group by name (restructure 1.1.4, G15) ---------------
    def test_service_group_by_name_sync(self):
        from core.models import ServiceGroup, ServiceGroupMember

        resp = self._post("/api/v1/whmcs/services/840001/service-group",
                          {"service_group_name": "WHMCS Gold"})
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["service_group_name"], "WHMCS Gold")
        group = ServiceGroup.objects.get(name="WHMCS Gold")
        self.assertTrue(ServiceGroupMember.objects.filter(
            group_id=group.id, service_id=self.service.id).exists())
        # second sync with the same name reuses the group, no duplicate
        again = self._post("/api/v1/whmcs/services/840001/service-group",
                           {"service_group_name": "WHMCS Gold"})
        self.assertEqual(again.status_code, 200, again.content)
        self.assertEqual(
            ServiceGroup.objects.filter(name="WHMCS Gold").count(), 1)
        self.assertEqual(again.json()["service_group_id"], group.id)
        # by-id still works
        by_id = self._post("/api/v1/whmcs/services/840001/service-group",
                           {"service_group_id": group.id})
        self.assertEqual(by_id.status_code, 200, by_id.content)

    def test_service_group_by_name_409_on_deleted(self):
        from core.models import ServiceGroup
        from django.utils import timezone

        ServiceGroup.objects.create(
            name="WHMCS Dead", deleted_at=timezone.now())
        resp = self._post("/api/v1/whmcs/services/840001/service-group",
                          {"service_group_name": "WHMCS Dead"})
        self.assertEqual(resp.status_code, 409, resp.content)
        blank = self._post("/api/v1/whmcs/services/840001/service-group",
                           {"service_group_name": "   "})
        self.assertEqual(blank.status_code, 400, blank.content)

    # -- usage_summary purchased totals (restructure 1.1.4, G13) ------
    def test_usage_summary_purchased_totals(self):
        from datetime import timedelta

        from core.services_whmcs import usage_summary
        from django.utils import timezone

        now = timezone.now()
        TrafficRecord.objects.create(
            service=self.service, package=self.package,
            bytes=100 * 1024 ** 3, kind="purchase",
            expires_at=now + timedelta(days=30))
        TrafficRecord.objects.create(
            service=self.service, package=self.package,
            bytes=50 * 1024 ** 3, kind="purchase", expires_at=None)
        TrafficRecord.objects.create(
            service=self.service, package=self.package,
            bytes=999 * 1024 ** 3, kind="purchase",
            expires_at=now - timedelta(days=1))
        summary = usage_summary(self.service.id)
        # unexpired only: 100 + 50; the expired 999 is excluded
        self.assertEqual(summary["purchasedBytes"], 150 * 1024 ** 3)
        self.assertEqual(summary["purchasedGb"], 150.0)
        # remaining formula unchanged: quota (100 GiB) − used (0)
        self.assertEqual(summary["remainingBytes"], 100 * 1024 ** 3)

    # -- usage ranges hourly / 6m / 1y (restructure 1.1.4, G7) --------
    def test_ranged_usage_new_ranges(self):
        for rng in ("hourly", "6m", "1y"):
            resp = self._get(
                "/api/v1/whmcs/services/840001/usage?range=" + rng)
            self.assertEqual(resp.status_code, 200, resp.content)
            self.assertEqual(resp.json()["points"], [])
        bad = self._get("/api/v1/whmcs/services/840001/usage?range=fortnight")
        self.assertEqual(bad.status_code, 400, bad.content)
