"""Round 3, worker B — NfSen pull: nfdump over SSH (parent decision
2026-12-01 ~11:45 Tehran).

The puller core (nfdump command construction, ifIndex resolution +
storage, traffic_raw_usage update, last_pull_at, prerequisite
checks) with Django tests using a MOCKED SSH executor returning
canned nfdump JSON. No test contacts a real NfSen server, router,
or collector — and no test ever presents mock numbers as live
readings: the pull reports are explicit about what ran.
"""
import json
import socket
import sys
import uuid
from datetime import date, datetime, timezone as dt_timezone
from unittest import mock

from core.tests.helpers import ensure_test_env, solve_captcha, uuid_str  # noqa: E402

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
    TrafficDailyUsage,
    TrafficHourlyUsage,
    TrafficPeriodUsage,
    TrafficRawUsage,
)
from core.services_services import (  # noqa: E402
    NfsenPullError,
    build_nfdump_command,
    check_nfsen_prerequisites,
    parse_ifindex_output,
    parse_nfdump_json,
    pull_nfsen_for_all_services,
    pull_nfsen_for_service,
    resolve_ifindex,
    run_ssh_command,
    test_nfsen_source_connection,
    test_nfsen_source_pull,
)

PERIOD_START = datetime(2026, 11, 1, tzinfo=dt_timezone.utc)
PERIOD_END = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)
NOW = datetime(2026, 11, 20, 0, 30, tzinfo=dt_timezone.utc)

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

# Real `nfdump -o json` 1.7.3 output (lab evidence:
# ~/workspace/autods-lab/evidence/nfdump-real-output.json —
# softflowd NetFlow v9 -> nfcapd 1.7.3 -> nfdump over real SSH,
# 2026-12-02: 6 flows, 24489 bytes). Verbatim, so the regression
# test parses exactly what production receives: pretty-printed
# JSON objects one after another, comma-separated, NOT wrapped
# in an array and NOT one object per line.
NFDUMP_REAL_173_JSON = """{
	"type" : "FLOW",
	"sampled" : 1,
	"export_sysid" : 1,
	"first" : "2026-12-02T06:42:27.319",
	"last" : "2026-12-02T06:42:27.679",
	"received" : "2026-12-02T06:42:15.545",
	"in_packets" : 1,
	"in_bytes" : 174,
	"proto" : 17,
	"tcp_flags" : "........",
	"src_port" : 53,
	"dst_port" : 3009,
	"src_tos" : 0,
	"src4_addr" : "145.253.2.203",
	"dst4_addr" : "145.254.160.237",
	"src_geo" : "",
	"dst_geo" : "",
	"input_snmp" : 0,
	"output_snmp" : 0,
	"src_mask" : 0,
	"dst_mask" : 0,
	"src_net" : "",
	"dst_net" : "",
	"fwd_status" : 0,
	"direction" : 0,
	"dst_tos" : 0,
	"ip4_router" : "127.0.0.1",
	"label" : "<none>"
},
{
	"type" : "FLOW",
	"sampled" : 1,
	"export_sysid" : 1,
	"first" : "2026-12-02T06:42:27.319",
	"last" : "2026-12-02T06:42:27.679",
	"received" : "2026-12-02T06:42:15.545",
	"in_packets" : 1,
	"in_bytes" : 75,
	"proto" : 17,
	"tcp_flags" : "........",
	"src_port" : 3009,
	"dst_port" : 53,
	"src_tos" : 0,
	"src4_addr" : "145.254.160.237",
	"dst4_addr" : "145.253.2.203",
	"src_geo" : "",
	"dst_geo" : "",
	"input_snmp" : 0,
	"output_snmp" : 0,
	"src_mask" : 0,
	"dst_mask" : 0,
	"src_net" : "",
	"dst_net" : "",
	"fwd_status" : 0,
	"direction" : 1,
	"dst_tos" : 0,
	"ip4_router" : "127.0.0.1",
	"label" : "<none>"
},
{
	"type" : "FLOW",
	"sampled" : 1,
	"export_sysid" : 1,
	"first" : "2026-12-02T06:42:24.765",
	"last" : "2026-12-02T06:42:55.159",
	"received" : "2026-12-02T06:42:15.545",
	"in_packets" : 18,
	"in_bytes" : 19092,
	"proto" : 6,
	"tcp_flags" : "...AP.SF",
	"src_port" : 80,
	"dst_port" : 3372,
	"src_tos" : 0,
	"src4_addr" : "65.208.228.223",
	"dst4_addr" : "145.254.160.237",
	"src_geo" : "",
	"dst_geo" : "",
	"input_snmp" : 0,
	"output_snmp" : 0,
	"src_mask" : 0,
	"dst_mask" : 0,
	"src_net" : "",
	"dst_net" : "",
	"fwd_status" : 0,
	"direction" : 0,
	"dst_tos" : 0,
	"ip4_router" : "127.0.0.1",
	"label" : "<none>"
},
{
	"type" : "FLOW",
	"sampled" : 1,
	"export_sysid" : 1,
	"first" : "2026-12-02T06:42:24.765",
	"last" : "2026-12-02T06:42:55.159",
	"received" : "2026-12-02T06:42:15.545",
	"in_packets" : 16,
	"in_bytes" : 1127,
	"proto" : 6,
	"tcp_flags" : "...AP.SF",
	"src_port" : 3372,
	"dst_port" : 80,
	"src_tos" : 0,
	"src4_addr" : "145.254.160.237",
	"dst4_addr" : "65.208.228.223",
	"src_geo" : "",
	"dst_geo" : "",
	"input_snmp" : 0,
	"output_snmp" : 0,
	"src_mask" : 0,
	"dst_mask" : 0,
	"src_net" : "",
	"dst_net" : "",
	"fwd_status" : 0,
	"direction" : 1,
	"dst_tos" : 0,
	"ip4_router" : "127.0.0.1",
	"label" : "<none>"
},
{
	"type" : "FLOW",
	"sampled" : 1,
	"export_sysid" : 1,
	"first" : "2026-12-02T06:42:27.749",
	"last" : "2026-12-02T06:42:29.542",
	"received" : "2026-12-02T06:42:15.545",
	"in_packets" : 3,
	"in_bytes" : 841,
	"proto" : 6,
	"tcp_flags" : "...AP...",
	"src_port" : 3371,
	"dst_port" : 80,
	"src_tos" : 0,
	"src4_addr" : "145.254.160.237",
	"dst4_addr" : "216.239.59.99",
	"src_geo" : "",
	"dst_geo" : "",
	"input_snmp" : 0,
	"output_snmp" : 0,
	"src_mask" : 0,
	"dst_mask" : 0,
	"src_net" : "",
	"dst_net" : "",
	"fwd_status" : 0,
	"direction" : 0,
	"dst_tos" : 0,
	"ip4_router" : "127.0.0.1",
	"label" : "<none>"
},
{
	"type" : "FLOW",
	"sampled" : 1,
	"export_sysid" : 1,
	"first" : "2026-12-02T06:42:27.749",
	"last" : "2026-12-02T06:42:29.542",
	"received" : "2026-12-02T06:42:15.545",
	"in_packets" : 4,
	"in_bytes" : 3180,
	"proto" : 6,
	"tcp_flags" : "...AP...",
	"src_port" : 80,
	"dst_port" : 3371,
	"src_tos" : 0,
	"src4_addr" : "216.239.59.99",
	"dst4_addr" : "145.254.160.237",
	"src_geo" : "",
	"dst_geo" : "",
	"input_snmp" : 0,
	"output_snmp" : 0,
	"src_mask" : 0,
	"dst_mask" : 0,
	"src_net" : "",
	"dst_net" : "",
	"fwd_status" : 0,
	"direction" : 1,
	"dst_tos" : 0,
	"ip4_router" : "127.0.0.1",
	"label" : "<none>"
}"""


class FakeSSH:
    """Mocked SSH executor: routes (needle in command) -> (stdout,
    stderr, exit_code). Records every call for assertions."""

    def __init__(self, routes):
        self.routes = list(routes)
        self.calls = []

    def __call__(self, host, port, username, password, command, timeout=30):
        self.calls.append((host, port, username, command))
        for needle, result in self.routes:
            if needle in command:
                return result
        raise AssertionError("unexpected SSH command: %r" % command)


def _store_creds(device, username, password):
    DeviceCredentials.objects.create(
        device_id=device, username=username,
        password_enc=encrypt(password.encode("utf-8")),
        private_key_enc=None, enc_key_version=1)


class BaseNfsenPull(TestCase):

    @classmethod
    def setUpTestData(cls):
        cls.source1 = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-src-1", collector_host="127.0.0.1",
            collector_port=2055, flow_version="v9", data_root="/var/nfsen/src1",
            rotation_seconds=300, sampling_rate=1, is_active=True,
        )
        cls.source2 = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-src-2", collector_host="127.0.0.1",
            collector_port=2056, flow_version="v9", data_root="/var/nfsen/src2",
            rotation_seconds=300, sampling_rate=10, is_active=True,
        )
        # The NfSen box itself, registered as a device — its stored
        # SSH credentials are what the puller SSHes with (no second
        # credential store).
        cls.nfsen_host = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-nfsen-1",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "127.0.0.1"),
            mgmt_port=22, device_type="cisco_ios", is_active=True,
        )
        _store_creds(cls.nfsen_host, "nfsenops", "NfSen-pw-1")
        cls.router = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-rtr-1",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "10.200.0.11"),
            mgmt_port=22, device_type="cisco_ios", is_active=True,
            nfsen_source_id=cls.source1,
        )
        _store_creds(cls.router, "netops", "Rtr-pw-1")
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=730101,
            customer_type="unknown", display_name="R3P Customer",
        )
        cls.svc = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-730101",
            whmcs_service_id=730101, customer_id=cls.customer,
            nfsen_source_id=cls.source2, package="lab", status="active",
            monthly_quota_bytes=100000, quota_direction="total",
            billing_cycle="monthly", period_start=PERIOD_START,
            period_end=PERIOD_END, next_due_date=date(2026, 12, 1),
            router_device_ref=cls.router,
        )
        cls.iface = NetworkInterfaces.objects.create(
            service_id=cls.svc, device_id=cls.router,
            ifname="GigabitEthernet0/1", ifindex=5)
        IpRanges.objects.create(service_id=cls.svc, cidr="185.10.20.0/29", family=4)
        TrafficPeriodUsage.objects.create(
            service_id=cls.svc, period_start=PERIOD_START, period_end=PERIOD_END,
            quota_bytes=100000, used_bytes=100, adjust_bytes=0)

    def fake_ssh(self, nfdump_output=NFDUMP_JSON, ls_output=None,
                 clock_offset=0, export_output=None):
        now_epoch = str(int(NOW.timestamp()) + clock_offset)
        routes = [
            ("command -v nfdump", ("/usr/bin/nfdump\n", "", 0)),
            ("ls -1", (ls_output if ls_output is not None
                       else "nfcapd.202611200000\nnfcapd.202611200005\n", "", 0)),
            ("date -u +%s", (now_epoch + "\n", "", 0)),
            ("show ip flow export", (export_output if export_output is not None
                                     else "Flow export v9 is enabled\n"
                                          " Exporting flows to 127.0.0.1 (2055)\n",
                                     "", 0)),
            ("show snmp mib ifmib ifindex",
             ("GigabitEthernet0/1: Ifindex = 5\nGigabitEthernet0/2: Ifindex = 6\n", "", 0)),
            ("nfdump -R", (nfdump_output, "", 0)),
        ]
        return FakeSSH(routes)


class NfdumpCommandTests(BaseNfsenPull):

    def test_build_command_exact(self):
        command = build_nfdump_command(
            self.source1, ["185.10.20.0/29"], [5],
            PERIOD_START, NOW)
        self.assertEqual(
            command,
            "nfdump -R /var/nfsen/src1 "
            "-t 2026/11/01.00:00:00-2026/11/20.00:30:00 "
            "-o json -q -N "
            "'(in if 5 or out if 5) and "
            "(src ip in [185.10.20.0/29] or dst ip in [185.10.20.0/29])'")

    def test_build_command_requires_something_to_filter_on(self):
        with self.assertRaises(NfsenPullError):
            build_nfdump_command(self.source1, [], [], PERIOD_START, NOW)

    def test_build_command_rejects_relative_data_root(self):
        self.source1.data_root = "var/nfsen/src1"
        with self.assertRaises(NfsenPullError):
            build_nfdump_command(
                self.source1, ["185.10.20.0/29"], [], PERIOD_START, NOW)

    def test_build_command_ip_only_when_no_ifindex(self):
        command = build_nfdump_command(
            self.source1, ["185.10.20.0/29"], [], PERIOD_START, NOW)
        self.assertIn("(src ip in [185.10.20.0/29] or dst ip in [185.10.20.0/29])", command)
        self.assertNotIn("in if", command)


class ParseNfdumpTests(BaseNfsenPull):

    def test_parse_buckets_and_direction(self):
        parsed = parse_nfdump_json(NFDUMP_JSON, ["185.10.20.0/29"], sampling_rate=1)
        self.assertEqual(parsed["flows"], 3)
        self.assertEqual(parsed["unparseable"], 0)
        bucket_5 = parsed["buckets"][datetime(2026, 11, 20, 0, 5, tzinfo=dt_timezone.utc)]
        self.assertEqual(bucket_5, {"bytes_in": 2000, "bytes_out": 1000})
        bucket_10 = parsed["buckets"][datetime(2026, 11, 20, 0, 10, tzinfo=dt_timezone.utc)]
        self.assertEqual(bucket_10, {"bytes_in": 0, "bytes_out": 500})

    def test_parse_applies_sampling_rate(self):
        parsed = parse_nfdump_json(NFDUMP_JSON, ["185.10.20.0/29"], sampling_rate=10)
        bucket_5 = parsed["buckets"][datetime(2026, 11, 20, 0, 5, tzinfo=dt_timezone.utc)]
        self.assertEqual(bucket_5, {"bytes_in": 20000, "bytes_out": 10000})

    def test_parse_real_nfdump_173_output(self):
        """Regression: real `nfdump -o json` 1.7.3 output parses to
        6 flows / 24489 bytes (lab evidence pull_report.json). The
        old json.loads()-only path returned 0 flows / 0 bytes for
        this shape, because the output is successive pretty-printed
        objects, not one JSON value."""
        parsed = parse_nfdump_json(NFDUMP_REAL_173_JSON, ["145.254.160.0/24"], sampling_rate=1)
        self.assertEqual(parsed["flows"], 6)
        self.assertEqual(parsed["unparseable"], 0)
        bucket = parsed["buckets"][datetime(2026, 12, 2, 6, 40, tzinfo=dt_timezone.utc)]
        self.assertEqual(bucket, {"bytes_in": 22446, "bytes_out": 2043})

    def test_parse_counts_unparseable_without_crashing(self):
        parsed = parse_nfdump_json(
            '[{"srcip": "185.10.20.3", "dstip": "8.8.8.8", "bytes": 10}, {"nope": 1}]',
            ["185.10.20.0/29"])
        self.assertEqual(parsed["flows"], 0)
        self.assertEqual(parsed["unparseable"], 2)
        self.assertEqual(len(parsed["unparseable_examples"]), 2)


class IfindexTests(BaseNfsenPull):

    def test_parse_ifindex_colon_shape(self):
        self.assertEqual(
            parse_ifindex_output(
                "GigabitEthernet0/1: Ifindex = 5\nGigabitEthernet0/2: Ifindex = 6\n",
                "GigabitEthernet0/1"),
            5)

    def test_parse_ifindex_table_shape(self):
        self.assertEqual(
            parse_ifindex_output(
                "Interface             Ifindex\n"
                "GigabitEthernet0/1    5\nGigabitEthernet0/2    6\n",
                "GigabitEthernet0/2"),
            6)

    def test_resolve_ifindex_via_ssh_and_store(self):
        iface = NetworkInterfaces.objects.create(
            service_id=self.svc, device_id=self.router,
            ifname="GigabitEthernet0/2", ifindex=None)
        resolved = resolve_ifindex(self.router, "GigabitEthernet0/2", ssh=self.fake_ssh())
        self.assertEqual(resolved, 6)
        iface.refresh_from_db()
        self.assertEqual(iface.ifindex, 6)


class PullServiceTests(BaseNfsenPull):

    def test_pull_success_writes_buckets_and_last_pull(self):
        report = pull_nfsen_for_service(self.svc, ssh=self.fake_ssh(), now=NOW)
        self.assertTrue(report["ok"], report)
        self.assertEqual(report["flows"], 3)
        self.assertEqual(report["bytes_in"], 2000)
        self.assertEqual(report["bytes_out"], 1500)
        self.assertEqual(report["buckets_written"], 2)
        self.assertFalse(report["quota_reached"])
        rows = list(TrafficRawUsage.objects.filter(
            service_id=int(self.svc.id)).order_by("bucket_start"))
        self.assertEqual(len(rows), 2)
        self.assertEqual((int(rows[0].bytes_in), int(rows[0].bytes_out)), (2000, 1000))
        self.assertEqual((int(rows[1].bytes_in), int(rows[1].bytes_out)), (0, 500))
        # Only the delta is added to the open period (100 pre-existing
        # + 3500 pulled), never a recompute that clobbers history.
        period = TrafficPeriodUsage.objects.get(service_id=self.svc)
        self.assertEqual(int(period.used_bytes), 3600)
        self.source1.refresh_from_db()
        self.assertEqual(self.source1.last_pull_at, NOW)

    def test_pull_is_idempotent_on_repeat(self):
        ssh = self.fake_ssh()
        first = pull_nfsen_for_service(self.svc, ssh=ssh, now=NOW)
        self.assertTrue(first["ok"], first)
        # A later pull re-reads the same nfcapd files (the fake
        # returns the same flows): bucket rows are REPLACED with the
        # same totals, so the period must not grow a second time.
        # The fake clock moves with the pull's now (+600s).
        later = datetime(2026, 11, 20, 0, 40, tzinfo=dt_timezone.utc)
        second = pull_nfsen_for_service(
            self.svc, ssh=self.fake_ssh(clock_offset=600), now=later)
        self.assertTrue(second["ok"], second)
        rows = list(TrafficRawUsage.objects.filter(service_id=int(self.svc.id)))
        self.assertEqual(len(rows), 2)
        self.assertEqual(sum(int(r.bytes_in) + int(r.bytes_out) for r in rows), 3500)
        period = TrafficPeriodUsage.objects.get(service_id=self.svc)
        self.assertEqual(int(period.used_bytes), 3600)

    def test_pull_resolves_missing_ifindex(self):
        self.iface.ifindex = None
        self.iface.save(update_fields=["ifindex"])
        report = pull_nfsen_for_service(self.svc, ssh=self.fake_ssh(), now=NOW)
        self.assertTrue(report["ok"], report)
        self.iface.refresh_from_db()
        self.assertEqual(self.iface.ifindex, 5)

    def test_pull_fails_when_no_nfcapd_files(self):
        report = pull_nfsen_for_service(
            self.svc, ssh=self.fake_ssh(ls_output=""), now=NOW)
        self.assertFalse(report["ok"])
        self.assertIn("nfcapd", report["error"])
        self.assertEqual(TrafficRawUsage.objects.filter(
            service_id=int(self.svc.id)).count(), 0)
        self.source1.refresh_from_db()
        self.assertIsNone(self.source1.last_pull_at)

    def test_pull_fails_on_clock_drift(self):
        report = pull_nfsen_for_service(
            self.svc, ssh=self.fake_ssh(clock_offset=-3600), now=NOW)
        self.assertFalse(report["ok"])
        self.assertIn("clock_sync", report["error"])
        self.assertIn("3600", report["error"])
        self.assertEqual(TrafficRawUsage.objects.filter(
            service_id=int(self.svc.id)).count(), 0)

    def test_pull_fails_without_nfsen_credentials(self):
        DeviceCredentials.objects.filter(device_id=self.nfsen_host).delete()
        report = pull_nfsen_for_service(self.svc, ssh=self.fake_ssh(), now=NOW)
        self.assertFalse(report["ok"])
        self.assertIn("no SSH credentials", report["error"])
        self.assertEqual(TrafficRawUsage.objects.filter(
            service_id=int(self.svc.id)).count(), 0)

    def test_pull_fails_when_netflow_export_missing(self):
        report = pull_nfsen_for_service(
            self.svc,
            ssh=self.fake_ssh(export_output="Flow export is disabled\n"),
            now=NOW)
        self.assertFalse(report["ok"])
        self.assertIn("netflow_export", report["error"])

    def test_pull_fails_when_all_records_unparseable(self):
        report = pull_nfsen_for_service(
            self.svc, ssh=self.fake_ssh(nfdump_output='[{"nope": 1}]'), now=NOW)
        self.assertFalse(report["ok"])
        self.assertIn("none could be parsed", report["error"])
        self.assertEqual(TrafficRawUsage.objects.filter(
            service_id=int(self.svc.id)).count(), 0)

    def test_pull_fails_without_router_device(self):
        # Services.nfsen_source_id is NOT NULL in the schema — every
        # service always has a server — so the pull's "no server"
        # branch is defensive only. The reachable failure is a
        # service with no router device assigned.
        self.svc.router_device_ref = None
        self.svc.save(update_fields=["router_device_ref"])
        report = pull_nfsen_for_service(self.svc, ssh=self.fake_ssh(), now=NOW)
        self.assertFalse(report["ok"])
        self.assertIn("no router device", report["error"])

    def test_prerequisites_report_each_check(self):
        result = check_nfsen_prerequisites(
            self.source1, self.router, [self.iface],
            ssh=self.fake_ssh(), now=NOW)
        self.assertTrue(result["ok"], result)
        names = [c["name"] for c in result["checks"]]
        for expected in ("nfsen_ssh_credentials", "router_ssh_credentials",
                         "nfdump_installed", "nfcapd_data_present",
                         "clock_sync", "netflow_export", "ifindex_known"):
            self.assertIn(expected, names)


class PullExecutorTests(BaseNfsenPull):

    def test_default_ssh_executor_reports_paramiko_missing(self):
        # paramiko==5.1.0 IS installed by design now (requirements.txt,
        # 2026-12-01), so the missing-library case has to be simulated:
        # hiding the import must still make the executor refuse with a
        # clear error — it never pretends the command ran.
        with mock.patch.dict(sys.modules, {"paramiko": None}):
            with self.assertRaises(NfsenPullError) as caught:
                run_ssh_command("127.0.0.1", 22, "u", "p", "true")
        self.assertIn("paramiko", str(caught.exception))
        # And the new reality: the library really is importable here.
        import paramiko  # noqa: F401

    def test_pull_for_all_reports_failures_per_service(self):
        svc2 = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-730102",
            whmcs_service_id=730102, customer_id=self.customer,
            nfsen_source_id=self.source2, package="lab", status="active",
            monthly_quota_bytes=1000, quota_direction="total",
            billing_cycle="monthly", period_start=PERIOD_START,
            period_end=PERIOD_END, next_due_date=date(2026, 12, 1),
            router_device_ref=None)
        result = pull_nfsen_for_all_services(ssh=self.fake_ssh(), now=NOW)
        self.assertEqual(result["source"], "nfdump-ssh")
        self.assertEqual(result["services"], 2)
        self.assertEqual(result["succeeded"], 1)
        self.assertEqual(result["failed"], 1)
        failed = [r for r in result["reports"] if not r["ok"]]
        self.assertEqual(failed[0]["service"], svc2.public_id)
        self.assertIn("no router device", failed[0]["error"])

class NfsenSourceTestTests(BaseNfsenPull):
    """Connection + collect tests (user, 2026-12-07): the panel's
    test buttons must prove the real SSH path and report the real
    result — never a faked success, never mock numbers in
    production. The TCP probe is patched out where the test is about
    the step before/after it, so no test depends on the test VM
    having (or not having) an SSH listener on port 22."""

    def _fake_test_ssh(self, ls_output=None):
        # The connection test runs `command -v nfdump` (auth + binary
        # check) and then `test -d <data_root> && ls -1 <data_root>`.
        return FakeSSH([
            ("command -v nfdump", ("/usr/bin/nfdump\n", "", 0)),
            ("ls -1", (ls_output if ls_output is not None
                       else "nfcapd.202611200000\nnfcapd.202611200005\n", "", 0)),
        ])

    def _tcp_ok(self):
        return mock.patch(
            "core.services_services._tcp_probe",
            return_value=(True, "SSH-2.0-OpenSSH_9.6", None))

    def test_connection_no_stored_credentials(self):
        source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-src-nocreds",
            collector_host="10.99.0.1", collector_port=2055,
            flow_version="v9", data_root="/var/nfsen/nocreds",
            rotation_seconds=300, sampling_rate=1, is_active=True)
        result = test_nfsen_source_connection(
            source, ssh=self._fake_test_ssh())
        self.assertFalse(result["ok"])
        self.assertFalse(result["ssh_attempted"])
        self.assertIn("no SSH credentials stored", result["error"])
        self.assertIn("register the NfSen server as a device",
                      result["error"])

    def test_connection_hostname_resolves_to_stored_ip(self):
        # collector_host is a hostname, not an IP: the DNS fallback
        # resolves it and the stored creds for that IP match.
        source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-src-hostname",
            collector_host="localhost", collector_port=2055,
            flow_version="v9", data_root="/var/nfsen/src1",
            rotation_seconds=300, sampling_rate=1, is_active=True)
        with self._tcp_ok():
            result = test_nfsen_source_connection(
                source, ssh=self._fake_test_ssh())
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["host"], "localhost")
        self.assertTrue(result["ssh_attempted"])
        self.assertTrue(result["tcp_reachable"])
        self.assertEqual(result["ssh_banner"], "SSH-2.0-OpenSSH_9.6")
        # A banner that reads cleanly is folded into the tcp_connect
        # detail — a separate ssh_banner check appears only when the
        # banner read itself fails.
        names = [c["name"] for c in result["checks"]]
        self.assertEqual(names, ["nfsen_ssh_credentials", "tcp_connect",
                                 "ssh_auth", "nfdump_installed",
                                 "nfcapd_data_present"])
        self.assertTrue(all(c["ok"] for c in result["checks"]))

    def test_connection_unresolvable_hostname(self):
        source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-src-badhost",
            collector_host="nfsen.invalid", collector_port=2055,
            flow_version="v9", data_root="/var/nfsen/bad",
            rotation_seconds=300, sampling_rate=1, is_active=True)
        # This VM's DNS resolves everything (wildcard), so an
        # unresolvable name has to be simulated: the branch under
        # test is "gethostbyname raises".
        with mock.patch("core.services_services.socket.gethostbyname",
                        side_effect=socket.gaierror(
                            "Name or service not known")):
            result = test_nfsen_source_connection(
                source, ssh=self._fake_test_ssh())
        self.assertFalse(result["ok"])
        self.assertIn("does not resolve", result["error"])
        self.assertFalse(result["ssh_attempted"])

    def test_connection_ssh_auth_failure_is_reported(self):
        def failing_ssh(host, port, username, password, command, timeout=30):
            raise NfsenPullError("Authentication failed.")

        with self._tcp_ok():
            result = test_nfsen_source_connection(
                self.source1, ssh=failing_ssh)
        self.assertFalse(result["ok"])
        self.assertTrue(result["ssh_attempted"])
        self.assertIn("SSH authentication", result["error"])
        auth = [c for c in result["checks"] if c["name"] == "ssh_auth"]
        self.assertEqual(len(auth), 1)
        self.assertFalse(auth[0]["ok"])

    def test_connection_nfdump_missing_is_reported(self):
        fake = FakeSSH([("command -v nfdump", ("", "nfdump: not found\n", 127))])
        with self._tcp_ok():
            result = test_nfsen_source_connection(self.source1, ssh=fake)
        self.assertFalse(result["ok"])
        self.assertIn("nfdump is not installed", result["error"])
        nfdump = [c for c in result["checks"]
                  if c["name"] == "nfdump_installed"]
        self.assertEqual(len(nfdump), 1)
        self.assertFalse(nfdump[0]["ok"])

    def test_connection_tcp_unreachable(self):
        with mock.patch(
                "core.services_services._tcp_probe",
                return_value=(False, None,
                              "TCP connection to 127.0.0.1:22 failed: "
                              "[Errno 111] Connection refused")):
            result = test_nfsen_source_connection(
                self.source1, ssh=self._fake_test_ssh())
        self.assertFalse(result["ok"])
        self.assertFalse(result["ssh_attempted"])
        self.assertIn("Connection refused", result["error"])

    def test_pull_no_services_reports_honestly(self):
        source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r3p-src-empty",
            collector_host="127.0.0.1", collector_port=2059,
            flow_version="v9", data_root="/var/nfsen/empty",
            rotation_seconds=300, sampling_rate=1, is_active=True)
        result = test_nfsen_source_pull(source, now=NOW, ssh=self.fake_ssh())
        self.assertFalse(result["ok"])
        self.assertEqual(result["services"], 0)
        self.assertIn("no active service", result["error"])

    def test_pull_success_writes_real_rows(self):
        # source2 is the service's direct nfsen_source_id.
        result = test_nfsen_source_pull(
            self.source2, now=NOW, ssh=self.fake_ssh())
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["services"], 1)
        self.assertEqual(result["succeeded"], 1)
        self.assertEqual(result["failed"], 0)
        self.assertEqual(result["flows"], 3)
        self.assertEqual(result["bytes_total"], 3500)
        self.assertEqual(result["reports"][0]["service"], "ADS-SRV-2026-730101")
        self.assertTrue(result["reports"][0]["ok"])
        self.assertEqual(result["reports"][0]["buckets_written"], 2)
        # Real rows were written (not a dry run).
        self.assertGreater(
            TrafficRawUsage.objects.filter(
                service_id=int(self.svc.id)).count(), 0)
