"""Round 3, worker B — remaining traffic (user, 2026-12-01 ~12:12 Tehran).

The customer's remaining traffic (purchased − used) must be the SAME
number in the panel service-details popup and in the WHMCS module
(admin services page + customer view): both read it from the panel —
service_to_dict (used_bytes / remaining_bytes) and the customer-safe
usage endpoint (services_whmcs.usage_summary). Remaining never goes
below zero; over-quota shows 0 remaining with usedPercent > 100.

Also a regression test: usage_summary used to read
``period.bytes_total`` — a column TrafficPeriodUsage does not have —
so it silently fell back to adjust_bytes only and understated usage.
It now uses the same single source of truth as the serializer
(services_common.used_bytes_for_service_id).
"""
import json
import socket
import uuid
from datetime import date, datetime, timezone as dt_timezone

from core.tests.helpers import ensure_test_env  # noqa: E402

ensure_test_env()

from django.test import TestCase  # noqa: E402

from core.crypto import encrypt  # noqa: E402
from core.models_generated import (  # noqa: E402
    Customers,
    DeviceCredentials,
    Devices,
    IpRanges,
    NetworkInterfaces,
    NfsenSources,
    Services,
    TrafficMonthlyUsage,
    TrafficPeriodUsage,
)
from core.services_services import pull_nfsen_for_service, service_to_dict  # noqa: E402
from core.services_whmcs import usage_summary  # noqa: E402

PERIOD_START = datetime(2026, 11, 1, tzinfo=dt_timezone.utc)
PERIOD_END = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)
NOW = datetime(2026, 11, 20, 0, 30, tzinfo=dt_timezone.utc)
QUOTA = 100000

NFDUMP_JSON = json.dumps([
    {"srcip": "185.10.20.3", "dstip": "8.8.8.8", "srcport": 12345,
     "dstport": 443, "proto": "TCP", "bytes": 1000, "packets": 10,
     "first": "2026-11-20T00:05:00", "last": "2026-11-20T00:05:30",
     "inif": 5, "outif": 1},
    {"srcip": "1.2.3.4", "dstip": "185.10.20.4", "srcport": 80,
     "dstport": 54321, "proto": "TCP", "bytes": 2000, "packets": 20,
     "first": "2026-11-20T00:07:00", "last": "2026-11-20T00:07:10",
     "inif": 1, "outif": 5},
    {"srcip": "185.10.20.5", "dstip": "9.9.9.9", "srcport": 12346,
     "dstport": 53, "proto": "UDP", "bytes": 500, "packets": 5,
     "first": "2026-11-20T00:12:00", "last": "2026-11-20T00:12:05",
     "inif": 5, "outif": 1},
])


class FakeSSH:
    """Mocked SSH executor: routes (needle in command) -> (stdout, stderr, exit_code)."""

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


class BaseRemaining(TestCase):

    @classmethod
    def setUpTestData(cls):
        cls.source1 = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r3r-src-1", collector_host="127.0.0.1",
            collector_port=2055, flow_version="v9", data_root="/var/nfsen/src1",
            rotation_seconds=300, sampling_rate=1, is_active=True,
        )
        cls.nfsen_host = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="r3r-nfsen-1",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "127.0.0.1"),
            mgmt_port=22, device_type="cisco_ios", is_active=True,
        )
        _store_creds(cls.nfsen_host, "nfsenops", "NfSen-pw-1")
        cls.router = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="r3r-rtr-1",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "10.200.0.11"),
            mgmt_port=22, device_type="cisco_ios", is_active=True,
            nfsen_source_id=cls.source1,
        )
        _store_creds(cls.router, "netops", "Rtr-pw-1")
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=730201,
            customer_type="unknown", display_name="R3R Customer",
        )
        cls.svc = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-730201",
            whmcs_service_id=730201, customer_id=cls.customer,
            nfsen_source_id=cls.source1, package="lab", status="active",
            monthly_quota_bytes=QUOTA, quota_direction="total",
            billing_cycle="monthly", period_start=PERIOD_START,
            period_end=PERIOD_END, next_due_date=date(2026, 12, 1),
            router_device_ref=cls.router,
        )
        cls.iface = NetworkInterfaces.objects.create(
            service_id=cls.svc, device_id=cls.router,
            ifname="GigabitEthernet0/1", ifindex=5)
        IpRanges.objects.create(service_id=cls.svc, cidr="185.10.20.0/29", family=4)
        cls.period = TrafficPeriodUsage.objects.create(
            service_id=cls.svc, period_start=PERIOD_START, period_end=PERIOD_END,
            quota_bytes=QUOTA, used_bytes=100, adjust_bytes=0)

    def fake_ssh(self, nfdump_output=NFDUMP_JSON):
        now_epoch = str(int(NOW.timestamp()))
        routes = [
            ("command -v nfdump", ("/usr/bin/nfdump\n", "", 0)),
            ("ls -1", ("nfcapd.202611200000\nnfcapd.202611200005\n", "", 0)),
            ("date -u +%s", (now_epoch + "\n", "", 0)),
            ("show ip flow export", ("Flow export v9 is enabled\n"
                                     " Exporting flows to 127.0.0.1 (2055)\n", "", 0)),
            ("show snmp mib ifmib ifindex",
             ("GigabitEthernet0/1: Ifindex = 5\nGigabitEthernet0/2: Ifindex = 6\n", "", 0)),
            ("nfdump -R", (nfdump_output, "", 0)),
        ]
        return FakeSSH(routes)


class RemainingSerializerTests(BaseRemaining):

    def test_remaining_is_quota_minus_used(self):
        row = service_to_dict(self.svc)
        self.assertEqual(row["used_bytes"], 100)
        self.assertEqual(row["remaining_bytes"], QUOTA - 100)
        self.assertEqual(row["monthly_quota_bytes"], QUOTA)

    def test_remaining_clamps_at_zero_when_over_quota(self):
        self.period.used_bytes = 150000
        self.period.save()
        row = service_to_dict(self.svc)
        self.assertEqual(row["used_bytes"], 150000)
        self.assertEqual(row["remaining_bytes"], 0)

    def test_remaining_includes_adjustments(self):
        self.period.adjust_bytes = 50
        self.period.save()
        row = service_to_dict(self.svc)
        self.assertEqual(row["used_bytes"], 150)
        self.assertEqual(row["remaining_bytes"], QUOTA - 150)

    def test_remaining_without_an_open_period_uses_the_monthly_rollup(self):
        self.period.delete()
        TrafficMonthlyUsage.objects.create(
            service_id=self.svc, period_start=PERIOD_START,
            bytes_in=25000, bytes_out=15000, bytes_total=40000)
        row = service_to_dict(self.svc)
        self.assertEqual(row["used_bytes"], 40000)
        self.assertEqual(row["remaining_bytes"], QUOTA - 40000)

    def test_remaining_without_any_usage_is_the_full_quota(self):
        self.period.delete()
        row = service_to_dict(self.svc)
        self.assertEqual(row["used_bytes"], 0)
        self.assertEqual(row["remaining_bytes"], QUOTA)


class RemainingUsageEndpointTests(BaseRemaining):

    def test_usage_summary_matches_the_serializer(self):
        row = service_to_dict(self.svc)
        summary = usage_summary(self.svc.id)
        self.assertEqual(summary["usedBytes"], row["used_bytes"])
        self.assertEqual(summary["remainingBytes"], row["remaining_bytes"])
        self.assertEqual(summary["quotaBytes"], row["monthly_quota_bytes"])
        # Gb fields stay for backwards compatibility and agree.
        self.assertAlmostEqual(summary["remainingGb"], row["remaining_bytes"] / 1024 ** 3, places=2)
        self.assertEqual(summary["publicId"], self.svc.public_id)

    def test_usage_summary_counts_period_used_bytes_not_adjust_only(self):
        # Regression: the old code read period.bytes_total (a column
        # TrafficPeriodUsage does not have) and fell back to adjust_bytes
        # only — used 80000 with adjust 0 would have read as 0.
        self.period.used_bytes = 80000
        self.period.adjust_bytes = 0
        self.period.save()
        summary = usage_summary(self.svc.id)
        self.assertEqual(summary["usedBytes"], 80000)
        self.assertEqual(summary["remainingBytes"], QUOTA - 80000)

    def test_usage_summary_carries_the_resolved_basis(self):
        summary = usage_summary(self.svc.id)
        self.assertEqual(summary["traffic_basis"]["basis"], "both")
        self.assertEqual(summary["traffic_basis"]["direction"], "total")
        self.assertEqual(summary["traffic_basis"]["resolved_from"], "service")

    def test_usage_summary_basis_follows_an_explicit_service_basis(self):
        self.svc.quota_direction = "in"
        self.svc.save()
        summary = usage_summary(self.svc.id)
        self.assertEqual(summary["traffic_basis"]["basis"], "download")
        self.assertEqual(summary["traffic_basis"]["direction"], "in")


class RemainingFollowsBasisFilteredPullTests(BaseRemaining):

    def test_remaining_after_a_download_only_pull_counts_download_only(self):
        # Flows: in 2000 (download), out 1000 + 500 (upload). The
        # service is download-only, so the pull adds 2000 to the
        # pre-existing 100 — and the remaining follows that number.
        self.svc.quota_direction = "in"
        self.svc.save()
        report = pull_nfsen_for_service(self.svc, ssh=self.fake_ssh(), now=NOW)
        self.assertTrue(report["ok"], report)
        self.assertEqual(report["traffic_basis"]["basis"], "download")
        row = service_to_dict(self.svc)
        self.assertEqual(row["used_bytes"], 2100)
        self.assertEqual(row["remaining_bytes"], QUOTA - 2100)
        summary = usage_summary(self.svc.id)
        self.assertEqual(summary["usedBytes"], 2100)
        self.assertEqual(summary["remainingBytes"], QUOTA - 2100)
        self.assertEqual(summary["traffic_basis"]["basis"], "download")
