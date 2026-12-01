"""Round 3, worker B — traffic basis cascade (user, 2026-12-01).

Four levels: service -> customer -> customer group, service ->
service group, plus the system-wide default basis setting.

* Resolver: service-explicit wins; service->customer explicit;
  service->customer->customer-group; service->service-group;
  no basis anywhere -> both; system default (initially
  'service_group') is read when the service has no explicit basis,
  and a changed default (e.g. download-only) wins over the group,
  while a service-explicit basis still wins over the system default.
* Direction mapping (verified against phase4 _metric): 'in' =
  download (bytes_in), 'out' = upload (bytes_out), 'total' = both.
* The NfSen puller applies the resolved basis to the period rollup
  only (raw buckets keep both directions).
* Settings endpoint GET/PUT /settings/default-traffic-basis.
* WHMCS-facing HMAC endpoints: GET /whmcs/service-groups,
  GET /whmcs/devices, POST /whmcs/services/<id>/service-group.

No test contacts a real NfSen server, router, or WHMCS.
"""
import hashlib
import hmac
import json
import socket
import time
import uuid
from datetime import date, datetime, timezone as dt_timezone
from unittest import mock

from core.tests.helpers import ensure_test_env, solve_captcha  # noqa: E402

ensure_test_env()

from django.test import Client, TestCase  # noqa: E402
from core.rate_limit import reset_rate_limits  # noqa: E402

from core.api_serializers_services import (  # noqa: E402
    ServiceCreateSerializer,
    ServicePatchSerializer,
)
from core.crypto import encrypt  # noqa: E402
from core.models import Admin, ServiceGroup, ServiceGroupMember  # noqa: E402
from core.models_generated import (  # noqa: E402
    AdminRoles,
    CustomerGroups,
    Customers,
    DeviceCredentials,
    Devices,
    IpRanges,
    NetworkInterfaces,
    NfsenSources,
    Permissions,
    RolePermissions,
    Roles,
    Services,
    TrafficPeriodUsage,
)
from core.services_services import (  # noqa: E402
    get_default_traffic_basis,
    resolve_traffic_basis,
    set_default_traffic_basis,
)

PERMS = (
    "usage.read", "reports.read", "nfsen.read", "nfsen.write",
    "services.read", "services.write", "audit.read", "settings.manage",
)
PERIOD_START = datetime(2026, 11, 1, tzinfo=dt_timezone.utc)
PERIOD_END = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)
NOW = datetime(2026, 11, 20, 0, 30, tzinfo=dt_timezone.utc)

NFDUMP_JSON = json.dumps([
    {"srcip": "185.10.20.3", "dstip": "8.8.8.8", "bytes": 1000,
     "first": "2026-11-20T00:05:00", "inif": 5, "outif": 1},
    {"srcip": "1.2.3.4", "dstip": "185.10.20.4", "bytes": 2000,
     "first": "2026-11-20T00:07:00", "inif": 1, "outif": 5},
    {"srcip": "185.10.20.5", "dstip": "9.9.9.9", "bytes": 500,
     "first": "2026-11-20T00:12:00", "inif": 5, "outif": 1},
])


def make_admin(username, password="<redacted>"):
    admin = Admin(username=username, email=username + "@autods.test",
                  full_name=username.title(), is_active=True)
    admin.set_password(password)
    admin.full_clean(exclude=["uuid"])
    admin.save()
    return admin


def grant_all(role):
    for code in PERMS:
        perm, _ = Permissions.objects.get_or_create(
            code=code, defaults={"description": code})
        RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)


def login_json(username, password):
    client = Client()
    payload = {"identifier": username, "password": password}
    solved = solve_captcha(client)
    if solved:
        payload["captcha_challenge_id"], payload["captcha_answer"] = solved
    return client.post(
        "/api/v1/auth/login",
        payload,
        content_type="application/json",
    )


class FakeSSH:
    """Mocked SSH executor: routes (needle in command) -> (stdout,
    stderr, exit_code)."""

    def __init__(self, routes):
        self.routes = list(routes)

    def __call__(self, host, port, username, password, command, timeout=30):
        for needle, result in self.routes:
            if needle in command:
                return result
        raise AssertionError("unexpected SSH command: %r" % command)


def _store_creds(device, username, password):
    DeviceCredentials.objects.create(
        device_id=device, username=username,
        password_enc=encrypt(password.encode("utf-8")),
        private_key_enc=None, enc_key_version=1)


class BaseCascade(TestCase):

    @classmethod
    def setUpTestData(cls):
        cls.password = "Correct-Horse-9"
        role = Roles.objects.get_or_create(
            code="admin", defaults={"name_en": "Admin", "name_fa": "مدیر"})[0]
        cls.admin = make_admin("boss", cls.password)
        AdminRoles.objects.get_or_create(admin_id=cls.admin, role_id=role)
        grant_all(role)
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-src-1", collector_host="127.0.0.1",
            collector_port=2055, flow_version="v9", data_root="/var/nfsen/src1",
            rotation_seconds=300, sampling_rate=1, is_active=True,
        )
        # Customer group: download-only. Service group: upload-only.
        cls.customer_group = CustomerGroups.objects.create(
            name="cg-download", description="", traffic_basis="download")
        cls.service_group = ServiceGroup.objects.create(
            name="sg-upload", description="", traffic_basis="upload")
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=730101,
            customer_type="unknown", display_name="R3P Customer",
            customer_group_id=cls.customer_group, traffic_basis="upload")
        cls.customer_inherit = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=730102,
            customer_type="unknown", display_name="R3P Inheritor",
            customer_group_id=cls.customer_group, traffic_basis="inherit_group")

    def _service(self, customer=None, quota_direction=None, public_suffix=1):
        return Services.objects.create(
            uuid=uuid.uuid4().bytes,
            public_id="ADS-SRV-2026-73010%d" % public_suffix,
            whmcs_service_id=730100 + public_suffix,
            customer_id=customer or self.customer,
            nfsen_source_id=self.source, package="lab", status="active",
            monthly_quota_bytes=100000, quota_direction=quota_direction,
            billing_cycle="monthly", period_start=PERIOD_START,
            period_end=PERIOD_END, next_due_date=date(2026, 12, 1))

    def headers(self):
        response = login_json("boss", self.password)
        self.assertEqual(response.status_code, 200, response.content)
        return {"HTTP_AUTHORIZATION": "Bearer " + response.json()["token"]}


class ResolverTests(BaseCascade):

    def test_service_explicit_wins_over_customer_and_group(self):
        svc = self._service(quota_direction="in")
        ServiceGroupMember.objects.create(group=self.service_group, service=svc)
        resolved = resolve_traffic_basis(svc)
        self.assertEqual(resolved, {
            "direction": "in", "basis": "download",
            "resolved_from": "service", "system_default": None})

    def test_service_inherit_customer_uses_customer_basis(self):
        svc = self._service(quota_direction="inherit_customer")
        resolved = resolve_traffic_basis(svc)
        self.assertEqual(resolved["direction"], "out")
        self.assertEqual(resolved["basis"], "upload")
        self.assertEqual(resolved["resolved_from"], "customer")

    def test_service_inherit_customer_falls_through_to_customer_group(self):
        svc = self._service(customer=self.customer_inherit,
                            quota_direction="inherit_customer")
        resolved = resolve_traffic_basis(svc)
        self.assertEqual(resolved["direction"], "in")
        self.assertEqual(resolved["basis"], "download")
        self.assertEqual(resolved["resolved_from"], "customer_group")

    def test_service_inherit_group_uses_service_group_basis(self):
        svc = self._service(quota_direction="inherit_group")
        ServiceGroupMember.objects.create(group=self.service_group, service=svc)
        resolved = resolve_traffic_basis(svc)
        self.assertEqual(resolved["direction"], "out")
        self.assertEqual(resolved["basis"], "upload")
        self.assertEqual(resolved["resolved_from"], "service_group")

    def test_no_basis_uses_system_default_service_group(self):
        # System default is initially 'service_group'.
        self.assertEqual(get_default_traffic_basis(), "service_group")
        svc = self._service(quota_direction=None)
        ServiceGroupMember.objects.create(group=self.service_group, service=svc)
        resolved = resolve_traffic_basis(svc)
        self.assertEqual(resolved["direction"], "out")
        self.assertEqual(resolved["basis"], "upload")
        self.assertEqual(resolved["resolved_from"], "service_group")
        self.assertEqual(resolved["system_default"], "service_group")

    def test_changed_system_default_download_wins_over_group(self):
        set_default_traffic_basis("download")
        svc = self._service(quota_direction=None)
        ServiceGroupMember.objects.create(group=self.service_group, service=svc)
        resolved = resolve_traffic_basis(svc)
        self.assertEqual(resolved["direction"], "in")
        self.assertEqual(resolved["basis"], "download")
        self.assertEqual(resolved["resolved_from"], "system_default")

    def test_service_explicit_still_wins_over_system_default(self):
        set_default_traffic_basis("download")
        svc = self._service(quota_direction="out")
        ServiceGroupMember.objects.create(group=self.service_group, service=svc)
        resolved = resolve_traffic_basis(svc)
        self.assertEqual(resolved["direction"], "out")
        self.assertEqual(resolved["resolved_from"], "service")

    def test_default_both_when_nothing_is_set_anywhere(self):
        svc = self._service(quota_direction=None)
        resolved = resolve_traffic_basis(svc)
        self.assertEqual(resolved["direction"], "total")
        self.assertEqual(resolved["basis"], "both")
        self.assertEqual(resolved["resolved_from"], "default")

    def test_system_default_customer_chain(self):
        set_default_traffic_basis("customer")
        svc = self._service(quota_direction=None)
        resolved = resolve_traffic_basis(svc)
        self.assertEqual(resolved["direction"], "out")
        self.assertEqual(resolved["resolved_from"], "customer")
        self.assertEqual(resolved["system_default"], "customer")


class SettingsEndpointTests(BaseCascade):

    def test_get_returns_initial_service_group_default(self):
        response = self.client.get(
            "/api/v1/settings/default-traffic-basis", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["default_traffic_basis"], "service_group")
        self.assertIn("download", body["choices"])

    def test_put_changes_the_default_and_get_reads_it_back(self):
        response = self.client.put(
            "/api/v1/settings/default-traffic-basis",
            {"default_traffic_basis": "download"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            response.json()["default_traffic_basis"], "download")
        response = self.client.get(
            "/api/v1/settings/default-traffic-basis", **self.headers())
        self.assertEqual(
            response.json()["default_traffic_basis"], "download")

    def test_put_rejects_unknown_value(self):
        response = self.client.put(
            "/api/v1/settings/default-traffic-basis",
            {"default_traffic_basis": "sideways"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(get_default_traffic_basis(), "service_group")


class SerializerTests(BaseCascade):

    def test_service_serializers_accept_basis_values(self):
        ser = ServicePatchSerializer(data={"quota_direction": "inherit_customer"})
        self.assertTrue(ser.is_valid(), ser.errors)
        ser = ServicePatchSerializer(data={"quota_direction": None})
        self.assertTrue(ser.is_valid(), ser.errors)
        ser = ServicePatchSerializer(data={"quota_direction": "sideways"})
        self.assertFalse(ser.is_valid())
        ser = ServiceCreateSerializer(data={
            "whmcs_service_id": 1, "client_id": 1, "package": "lab",
            "monthly_quota_bytes": 1000, "billing_cycle": "monthly",
            "period_start": PERIOD_START, "period_end": PERIOD_END,
            "next_due_date": date(2026, 12, 1),
            "nfsen_source_id": str(uuid.UUID(bytes=self.source.uuid)),
            "quota_direction": "inherit_group"})
        self.assertTrue(ser.is_valid(), ser.errors)


class PullerBasisTests(BaseCascade):
    """The puller applies the resolved basis to the period rollup
    only — raw buckets keep both directions."""

    def _pull_fixtures(self, quota_direction):
        svc = self._service(quota_direction=quota_direction, public_suffix=9)
        nfsen_host = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-nfsen-1",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "127.0.0.1"),
            mgmt_port=22, device_type="cisco_ios", is_active=True)
        _store_creds(nfsen_host, "nfsenops", "NfSen-pw-1")
        router = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-rtr-1",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "10.200.0.11"),
            mgmt_port=22, device_type="cisco_ios", is_active=True,
            nfsen_source_id=self.source)
        _store_creds(router, "netops", "Rtr-pw-1")
        svc.router_device_ref = router
        svc.save(update_fields=["router_device_ref"])
        NetworkInterfaces.objects.create(
            service_id=svc, device_id=router,
            ifname="GigabitEthernet0/1", ifindex=5)
        IpRanges.objects.create(service_id=svc, cidr="185.10.20.0/29", family=4)
        TrafficPeriodUsage.objects.create(
            service_id=svc, period_start=PERIOD_START, period_end=PERIOD_END,
            quota_bytes=100000, used_bytes=100, adjust_bytes=0)
        return svc

    def _fake_ssh(self):
        now_epoch = str(int(NOW.timestamp()))
        return FakeSSH([
            ("command -v nfdump", ("/usr/bin/nfdump\n", "", 0)),
            ("ls -1", ("nfcapd.202611200000\n", "", 0)),
            ("date -u +%s", (now_epoch + "\n", "", 0)),
            ("show ip flow export",
             ("Flow export v9 is enabled\n Exporting flows to 127.0.0.1 (2055)\n", "", 0)),
            ("nfdump -R", (NFDUMP_JSON, "", 0)),
        ])

    def test_pull_download_only_counts_bytes_in(self):
        from core.services_services import pull_nfsen_for_service
        from core.models_generated import TrafficRawUsage

        svc = self._pull_fixtures("in")
        report = pull_nfsen_for_service(svc, ssh=self._fake_ssh(), now=NOW)
        self.assertTrue(report["ok"], report)
        self.assertEqual(report["traffic_basis"]["basis"], "download")
        # Flows: in 2000, out 1500. Period started at 100; download-only
        # adds only bytes_in.
        period = TrafficPeriodUsage.objects.get(service_id=svc)
        self.assertEqual(int(period.used_bytes), 2100)
        # Raw buckets still keep both directions.
        rows = list(TrafficRawUsage.objects.filter(service_id=int(svc.id)))
        self.assertEqual(
            sum(int(r.bytes_in) + int(r.bytes_out) for r in rows), 3500)

    def test_pull_upload_only_counts_bytes_out(self):
        from core.services_services import pull_nfsen_for_service

        svc = self._pull_fixtures("out")
        report = pull_nfsen_for_service(svc, ssh=self._fake_ssh(), now=NOW)
        self.assertTrue(report["ok"], report)
        period = TrafficPeriodUsage.objects.get(service_id=svc)
        self.assertEqual(int(period.used_bytes), 1600)


def _hmac_headers(secret="k" * 32, body=None, method="GET", path="/api/v1/whmcs/service-groups"):
    # GETs are verified against the EMPTY body (verify_request is
    # called with b""); POSTs sign their JSON body. Nonce and
    # idempotency key are unique per call — replays are rejected.
    body = b"" if body is None else body
    ts = str(int(time.time()))
    nonce = uuid.uuid4().hex
    body_hash = hashlib.sha256(body).hexdigest()
    msg = "|".join([method, path, ts, nonce, body_hash])
    sig = hmac.new(secret.encode(), msg.encode(), hashlib.sha256).hexdigest()
    return {
        "X-API-Key": "test-key",
        "X-AutoDS-Timestamp": ts,
        "X-AutoDS-Nonce": nonce,
        "X-AutoDS-Signature": sig,
        "Idempotency-Key": "test-idem-basis-" + uuid.uuid4().hex,
    }


class WhmcsListEndpointTests(BaseCascade):
    """HMAC-authenticated lists for the module's dropdowns, using the
    same signing pattern as test_phase2_whmcs (mocked key lookup)."""

    def setUp(self):
        from django.core.cache import cache
        cache.clear()
        reset_rate_limits()

    def _patched(self):
        return mock.patch.multiple(
            "api_security.whmcs_verify",
            _secret_for_key=mock.Mock(return_value="k" * 32),
            _ip_allowed_for_key=mock.Mock(return_value=True),
            _rate_limited=mock.Mock(return_value=False))

    def test_service_groups_list_requires_hmac(self):
        client = Client()
        response = client.get("/api/v1/whmcs/service-groups")
        self.assertEqual(response.status_code, 401, response.content)

    def test_service_groups_list_returns_groups_with_basis(self):
        client = Client()
        with self._patched():
            response = client.get(
                "/api/v1/whmcs/service-groups",
                headers=_hmac_headers(path="/api/v1/whmcs/service-groups"))
        self.assertEqual(response.status_code, 200, response.content)
        groups = response.json()["service_groups"]
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]["name"], "sg-upload")
        self.assertEqual(groups[0]["traffic_basis"], "upload")

    def test_devices_list_returns_interfaces(self):
        router = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-rtr-1",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "10.200.0.11"),
            mgmt_port=22, device_type="cisco_ios", is_active=True)
        svc = self._service(public_suffix=5)
        NetworkInterfaces.objects.create(
            service_id=svc, device_id=router,
            ifname="GigabitEthernet0/1", ifindex=5)
        client = Client()
        with self._patched():
            response = client.get(
                "/api/v1/whmcs/devices", headers=_hmac_headers(path="/api/v1/whmcs/devices"))
        self.assertEqual(response.status_code, 200, response.content)
        devices = response.json()["devices"]
        self.assertEqual(len(devices), 1)
        self.assertEqual(devices[0]["name"], "r3p-rtr-1")
        self.assertEqual(devices[0]["mgmt_ip"], "10.200.0.11")
        self.assertEqual(devices[0]["interfaces"], [
            {"ifname": "GigabitEthernet0/1", "ifindex": 5}])

    def test_service_group_assignment_feeds_the_cascade(self):
        svc = self._service(quota_direction=None, public_suffix=7)
        client = Client()
        body = json.dumps({"service_group_id": self.service_group.id}).encode()
        with self._patched():
            response = client.post(
                "/api/v1/whmcs/services/%d/service-group" % svc.whmcs_service_id,
                body, content_type="application/json",
                headers=_hmac_headers(
                    body=body, method="POST",
                    path="/api/v1/whmcs/services/%d/service-group" % svc.whmcs_service_id))
        self.assertEqual(response.status_code, 200, response.content)
        payload = response.json()
        self.assertEqual(payload["service_group_id"], self.service_group.id)
        # Service has no explicit basis; system default is
        # 'service_group', and the group is upload-only.
        self.assertEqual(payload["traffic_basis"]["direction"], "out")
        self.assertEqual(payload["traffic_basis"]["resolved_from"], "service_group")
        self.assertTrue(ServiceGroupMember.objects.filter(
            group=self.service_group, service=svc).exists())

    def test_service_group_assignment_clear_and_errors(self):
        svc = self._service(quota_direction=None, public_suffix=8)
        ServiceGroupMember.objects.create(group=self.service_group, service=svc)
        client = Client()
        body = json.dumps({"service_group_id": None}).encode()
        path = "/api/v1/whmcs/services/%d/service-group" % svc.whmcs_service_id
        with self._patched():
            response = client.post(
                path, body, content_type="application/json",
                headers=_hmac_headers(body=body, method="POST", path=path))
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(response.json()["service_group_id"])
        self.assertFalse(ServiceGroupMember.objects.filter(service=svc).exists())
        body = json.dumps({"service_group_id": 999999}).encode()
        with self._patched():
            response = client.post(
                path, body, content_type="application/json",
                headers=_hmac_headers(body=body, method="POST", path=path))
        self.assertEqual(response.status_code, 400, response.content)
        with self._patched():
            response = client.post(
                "/api/v1/whmcs/services/424242/service-group", body,
                content_type="application/json",
                headers=_hmac_headers(
                    body=body, method="POST",
                    path="/api/v1/whmcs/services/424242/service-group"))
        self.assertEqual(response.status_code, 404, response.content)
