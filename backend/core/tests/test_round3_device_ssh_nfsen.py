"""Round 3, worker B — device SSH connection info + NfSen servers
(user, 2026-12-01).

* Device create/update accept SSH username/password (stored
  ENCRYPTED in device_credentials — never plaintext, never returned)
  and the NfSen server the device reads from (nfsen_source_id).
* POST /devices/<id>/test-connection actually attempts the
  connection (mocked socket here): success + refused paths, and the
  honest TCP-only report (paramiko is installed, but no SSH auth is
  attempted or claimed when no credentials are stored for the
  device).
* Service consumption resolves service -> device -> that device's
  NfSen server (backend plumbing; the ServicesPage column is
  integration work owned elsewhere).

No test contacts a real device, NfSen collector, or WHMCS.
"""
import socket
import uuid
from datetime import date, datetime, timezone as dt_timezone
from unittest import mock

from core.tests.helpers import ensure_test_env, solve_captcha, uuid_str  # noqa: E402

ensure_test_env()

from django.test import Client, TestCase  # noqa: E402
from core.rate_limit import reset_rate_limits  # noqa: E402

from core.crypto import decrypt  # noqa: E402
from core.models import Admin  # noqa: E402
from core.models_generated import (  # noqa: E402
    AdminRoles,
    Customers,
    DeviceCredentials,
    Devices,
    NfsenSources,
    Permissions,
    RolePermissions,
    Roles,
    Services,
    TrafficPeriodUsage,
)

PERMS = (
    "usage.read", "reports.read", "nfsen.read", "nfsen.write",
    "services.read", "services.write", "audit.read",
)
PERIOD_START = datetime(2026, 11, 1, tzinfo=dt_timezone.utc)
PERIOD_END = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)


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
    solved = solve_captcha(client)
    if solved:
        payload["captcha_challenge_id"], payload["captcha_answer"] = solved
    return client.post(
        "/api/v1/auth/login",
        payload,
        content_type="application/json",
    )


class FakeSshSocket:
    """A socket that answers a TCP connect and presents an SSH banner."""

    def __init__(self, banner=b"SSH-2.0-OpenSSH_9.0\r\n"):
        self._banner = banner

    def settimeout(self, _timeout):
        pass

    def recv(self, _n):
        banner, self._banner = self._banner, b""
        return banner

    def close(self):
        pass


class BaseDeviceNfsen(TestCase):

    def setUp(self):
        reset_rate_limits()

    password = "Correct-Horse-1"

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("r3badmin")
        role = Roles.objects.get_or_create(code="super_admin", defaults={"name_en": "super admin"})[0]
        role.name_fa = role.name_fa or "مدیر کل"
        role.save(update_fields=["name_fa"])
        grant_all(role)
        AdminRoles.objects.create(admin_id=cls.admin, role_id=role)

        cls.source1 = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r3b-src-1", collector_host="127.0.0.1",
            collector_port=2055, flow_version="v9", data_root="/tmp/r3b-1",
            sampling_rate=1, is_active=True,
        )
        cls.source2 = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r3b-src-2", collector_host="127.0.0.1",
            collector_port=2056, flow_version="v9", data_root="/tmp/r3b-2",
            sampling_rate=1, is_active=True,
        )
        cls.device = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="r3b-sw-1",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "127.0.0.1"),
            mgmt_port=22, device_type="cisco_ios", is_active=True,
            nfsen_source_id=cls.source1,
        )
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=730001,
            customer_type="unknown", display_name="R3B Customer",
        )
        cls.svc = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-730001",
            whmcs_service_id=730001, customer_id=cls.customer,
            nfsen_source_id=cls.source2, package="lab", status="active",
            monthly_quota_bytes=1000, quota_direction="total",
            billing_cycle="monthly", period_start=PERIOD_START,
            period_end=PERIOD_END, next_due_date=date(2026, 12, 1),
            router_device_ref=cls.device,
        )
        TrafficPeriodUsage.objects.create(
            service_id=cls.svc, period_start=PERIOD_START, period_end=PERIOD_END,
            quota_bytes=1000, used_bytes=300, adjust_bytes=0,
        )

    def headers(self):
        response = login_json(self.admin.username, self.password)
        self.assertEqual(response.status_code, 200, response.content)
        return {"HTTP_AUTHORIZATION": "Bearer " + response.json()["token"]}

    def src_uuid(self, source):
        return uuid_str(source.uuid)

    def dev_uuid(self, device=None):
        return uuid_str((device or self.device).uuid)


class DeviceSshTests(BaseDeviceNfsen):

    def test_create_device_with_ssh_and_nfsen_server(self):
        response = self.client.post(
            "/api/v1/devices/create",
            {"name": "r3b-fw-1", "mgmt_ip": "10.200.0.50", "mgmt_port": 2222,
             "role": "firewall", "ssh_username": "netops",
             "ssh_password": "S3cret-pw-1",
             "nfsen_source_id": self.src_uuid(self.source2)},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(body["nfsen_source_id"], self.src_uuid(self.source2))
        self.assertEqual(body["nfsen_source_name"], "r3b-src-2")
        self.assertEqual(body["mgmt_port"], 2222)
        self.assertEqual(body["ssh_username"], "netops")
        self.assertTrue(body["credential_set"])
        self.assertNotIn("S3cret-pw-1", response.content.decode())
        device = Devices.objects.get(name="r3b-fw-1")
        self.assertEqual(device.nfsen_source_id_id, self.source2.id)
        cred = DeviceCredentials.objects.get(device_id=device)
        # Encrypted, not plaintext: the ciphertext must not contain
        # the password, and it must decrypt back to it.
        self.assertNotIn(b"S3cret-pw-1", bytes(cred.password_enc))
        self.assertEqual(decrypt(bytes(cred.password_enc)), b"S3cret-pw-1")
        self.assertEqual(cred.username, "netops")
        self.assertEqual(int(cred.enc_key_version), 1)

    def test_create_device_password_without_username_is_400(self):
        response = self.client.post(
            "/api/v1/devices/create",
            {"name": "r3b-fw-2", "mgmt_ip": "10.200.0.51",
             "ssh_password": "S3cret-pw-1"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)
        self.assertFalse(Devices.objects.filter(name="r3b-fw-2").exists())

    def test_create_device_unknown_nfsen_server_is_400(self):
        response = self.client.post(
            "/api/v1/devices/create",
            {"name": "r3b-fw-3", "mgmt_ip": "10.200.0.52",
             "nfsen_source_id": uuid_str(uuid.uuid4().bytes)},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)
        self.assertFalse(Devices.objects.filter(name="r3b-fw-3").exists())

    def test_update_device_nfsen_and_ssh_rotates_credentials(self):
        created = self.client.post(
            "/api/v1/devices/create",
            {"name": "r3b-sw-9", "mgmt_ip": "10.200.0.59",
             "ssh_username": "oldops", "ssh_password": "Old-pw-1"},
            content_type="application/json", **self.headers())
        self.assertEqual(created.status_code, 201, created.content)
        dev_uuid = created.json()["id"]
        device = Devices.objects.get(name="r3b-sw-9")
        old_cred = DeviceCredentials.objects.get(device_id=device)
        updated = self.client.put(
            "/api/v1/devices/%s" % dev_uuid,
            {"nfsen_source_id": self.src_uuid(self.source2),
             "ssh_username": "newops", "ssh_password": "N3w-pw-2"},
            content_type="application/json", **self.headers())
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertEqual(updated.json()["nfsen_source_id"], self.src_uuid(self.source2))
        self.assertEqual(updated.json()["ssh_username"], "newops")
        self.assertNotIn("N3w-pw-2", updated.content.decode())
        device.refresh_from_db()
        self.assertEqual(device.nfsen_source_id_id, self.source2.id)
        old_cred.refresh_from_db()
        self.assertIsNotNone(old_cred.revoked_at)
        live = DeviceCredentials.objects.filter(
            device_id=device, revoked_at__isnull=True)
        self.assertEqual(live.count(), 1)
        self.assertEqual(live[0].username, "newops")
        self.assertEqual(decrypt(bytes(live[0].password_enc)), b"N3w-pw-2")

    def test_update_device_clears_nfsen_assignment(self):
        updated = self.client.put(
            "/api/v1/devices/%s" % self.dev_uuid(),
            {"nfsen_source_id": None},
            content_type="application/json", **self.headers())
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertIsNone(updated.json()["nfsen_source_id"])
        self.device.refresh_from_db()
        self.assertIsNone(self.device.nfsen_source_id_id)

    def test_sources_list_exposes_last_pull_and_uuid(self):
        response = self.client.get("/api/v1/sources", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        rows = response.json()["nfsen_sources"]
        row = next(r for r in rows if r["name"] == "r3b-src-1")
        self.assertEqual(row["uuid"], self.src_uuid(self.source1))
        self.assertEqual(row["collector_host"], "127.0.0.1")
        self.assertEqual(row["collector_port"], 2055)
        self.assertIn("last_pull_at", row)
        self.assertIn("last_pull_derived", row)


class DeviceConnectionTestTests(BaseDeviceNfsen):

    @mock.patch("core.services_services.socket.create_connection")
    def test_connection_tcp_success_is_reported_honestly(self, mock_connect):
        mock_connect.return_value = FakeSshSocket()
        response = self.client.post(
            "/api/v1/devices/%s/test-connection" % self.dev_uuid(),
            {}, content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertTrue(body["ok"])
        self.assertTrue(body["tcp_reachable"])
        self.assertEqual(body["method"], "tcp")
        # paramiko==5.1.0 IS installed by design now (requirements.txt,
        # 2026-12-01), so ssh_available is True — but this device has
        # NO stored credentials, so no SSH auth was attempted and none
        # is claimed: the report stays an honest TCP-only result.
        self.assertTrue(body["ssh_available"])
        self.assertFalse(body["ssh_attempted"])
        self.assertIn("no SSH credentials are stored", body["detail"])
        self.assertIn("SSH-2.0", body["ssh_banner"])
        mock_connect.assert_called_once()
        host, port = mock_connect.call_args[0][0]
        self.assertEqual(host, "127.0.0.1")
        self.assertEqual(port, 22)

    @mock.patch("core.services_services.socket.create_connection")
    def test_connection_refused_is_failure_not_success(self, mock_connect):
        mock_connect.side_effect = ConnectionRefusedError(
            "Connection refused")
        response = self.client.post(
            "/api/v1/devices/%s/test-connection" % self.dev_uuid(),
            {}, content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertFalse(body["ok"])
        self.assertFalse(body["tcp_reachable"])
        self.assertFalse(body["ssh_attempted"])
        self.assertIn("tcp connect failed", body["error"])

    @mock.patch("core.services_services.socket.create_connection")
    def test_connection_adhoc_for_unsaved_form(self, mock_connect):
        mock_connect.return_value = FakeSshSocket()
        response = self.client.post(
            "/api/v1/devices/test-connection",
            {"mgmt_ip": "10.200.0.99", "mgmt_port": 2222},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertTrue(body["ok"])
        self.assertIsNone(body["device_id"])
        self.assertEqual(body["host"], "10.200.0.99")
        self.assertEqual(body["port"], 2222)

    def test_connection_adhoc_bad_ip_is_400(self):
        response = self.client.post(
            "/api/v1/devices/test-connection",
            {"mgmt_ip": "not-an-ip"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_connection_unknown_device_is_404(self):
        response = self.client.post(
            "/api/v1/devices/%s/test-connection" % uuid_str(uuid.uuid4().bytes),
            {}, content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 404, response.content)


class ServiceNfsenConsumptionTests(BaseDeviceNfsen):

    def test_service_consumption_follows_device_nfsen_server(self):
        # The service's own source is source2, but its device reads
        # from source1 — the device's server wins.
        response = self.client.get(
            "/api/v1/services/%s" % uuid_str(self.svc.uuid), **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        consumption = response.json()["nfsen_consumption"]
        self.assertEqual(consumption["device_id"], self.dev_uuid())
        self.assertEqual(consumption["device_name"], "r3b-sw-1")
        self.assertEqual(consumption["nfsen_source_id"], self.src_uuid(self.source1))
        self.assertEqual(consumption["nfsen_source_name"], "r3b-src-1")
        self.assertEqual(consumption["used_bytes"], 300)
        self.assertEqual(consumption["read_from"], "nfsen")

    def test_service_consumption_falls_back_to_service_source(self):
        self.device.nfsen_source_id = None
        self.device.save(update_fields=["nfsen_source_id"])
        response = self.client.get(
            "/api/v1/services/%s" % uuid_str(self.svc.uuid), **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        consumption = response.json()["nfsen_consumption"]
        self.assertEqual(consumption["nfsen_source_id"], self.src_uuid(self.source2))
        self.assertEqual(consumption["nfsen_source_name"], "r3b-src-2")
