"""Core spec (user, 2026-12-01): provision / quota trigger / paired
release / real SSH execution / beat wiring / HMAC seized-reason
endpoint.

No test contacts a real router or NfSen server: the SSH engine is
proven with a fake paramiko client, and the flows with a fake shell
runner. A fake success is never asserted as real — failures assert
the honest error / no-op reason.
"""
import hashlib
import hmac as hmac_mod
import json
import socket
import time
import uuid
from datetime import date, datetime, timezone as dt_timezone
from unittest import mock

from core.tests.helpers import (  # noqa: E402
    auth_client,
    ensure_test_env,
    make_admin,
    super_admin_with_perms,
    uuid_str,
)

ensure_test_env()

from django.test import TestCase, override_settings  # noqa: E402
from django.utils import timezone  # noqa: E402

from core.crypto import encrypt  # noqa: E402
from core.models_generated import (  # noqa: E402
    CommandExecutions,
    CommandTemplates,
    CommandTemplateVersions,
    Customers,
    DeviceCredentials,
    Devices,
    IpRanges,
    NetworkInterfaces,
    NetworkPolicies,
    NfsenSources,
    PolicyAssignments,
    Services,
    TrafficActions,
    TrafficPeriodUsage,
    TrafficRawUsage,
)
from core.services_services import (  # noqa: E402
    ServicesError,
    check_quota_and_fire,
    provision_service,
    release_service,
    renew_service,
    change_package_service,
)
from core.ssh_executor import (  # noqa: E402
    PROVISION_SHAPE_SHELL,
    SshExecutionError,
    UnresolvedVariableError,
    build_service_context,
    execute_shell_on_device,
    resolve_percent_variables,
    run_shell_session,
    split_interface,
)

PERIOD_START = datetime(2026, 11, 1, tzinfo=dt_timezone.utc)
PERIOD_END = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)

LIMIT_SHELL = (
    "show run interface %interfacemode% %interface%\n"
    "conf t\n"
    "interface %interfacemode% %interface%\n"
    "service-policy output %shape%m\n"
    "end\n"
    "copy run st\n"
    "show run interface %interfacemode% %interface%"
)
RELEASE_SHELL = (
    "conf t\n"
    "interface %interfacemode% %interface%\n"
    "no service-policy output %shape%m\n"
    "end\n"
    "copy run st"
)


class FakeRunner:
    """Fake shell runner: (device, commands) -> canned full output."""

    def __init__(self, fail=False):
        self.calls = []
        self.fail = fail

    def __call__(self, device, commands):
        self.calls.append((device.id, list(commands)))
        if self.fail:
            raise SshExecutionError("fake SSH login failed")
        return {"ok": True, "output": "".join(
            "router# %s\noutput of %s\n" % (c, c) for c in commands)}


class FakeChannel:
    """Fake paramiko channel: every sent command gets a canned reply."""

    def __init__(self):
        self.sent = []
        self._buf = b""
        self.closed = False

    def settimeout(self, timeout):
        pass

    def send(self, data):
        if isinstance(data, str):
            data = data.encode("utf-8")
        self.sent.append(data)
        text = data.decode("utf-8", "replace").strip()
        self._buf += ("router# %s\n<output for %s>\n" % (text, text)).encode()
        return len(data)

    def recv(self, size):
        if not self._buf:
            raise socket.timeout("timed out")
        chunk, self._buf = self._buf[:size], self._buf[size:]
        return chunk

    def close(self):
        self.closed = True


class FakeSSHClient:
    """Fake paramiko SSHClient (invoke_shell session)."""

    def __init__(self):
        self.channel = FakeChannel()
        self.connected = None

    def set_missing_host_key_policy(self, policy):
        pass

    def connect(self, host, port=22, username=None, password=None,
                timeout=None, banner_timeout=None, auth_timeout=None,
                allow_agent=False, look_for_keys=False):
        self.connected = (host, port, username)

    def invoke_shell(self):
        return self.channel

    def close(self):
        pass


class ProvingChannel(FakeChannel):
    """Fake channel that records every send/recv event in order, plus
    how many CommandExecutions rows exist at each of those moments.

    Used to prove spec point 6: (a) each line is sent only after the
    previous line's output was drained, and (b) no execution-log row
    exists while the shell is still running."""

    def __init__(self):
        super().__init__()
        self.events = []
        self.counts_seen = []

    def _note(self):
        self.counts_seen.append(CommandExecutions.objects.count())

    def send(self, data):
        self._note()
        if isinstance(data, str):
            data = data.encode("utf-8")
        self.events.append(("send", data))
        return super().send(data)

    def recv(self, size):
        chunk = super().recv(size)
        self._note()
        self.events.append(("recv", chunk))
        return chunk


def _store_creds(device, username, password):
    DeviceCredentials.objects.create(
        device_id=device, username=username,
        password_enc=encrypt(password.encode("utf-8")),
        private_key_enc=None, enc_key_version=1)


def _make_template(name, body, approver=None, creator=None):
    template = CommandTemplates.objects.create(
        uuid=uuid.uuid4().bytes, name=name, device_type="cisco_ios",
        device_model="", action="throttle", purpose="core-spec test",
        is_active=True)
    version = CommandTemplateVersions.objects.create(
        template_id=template, version=1, body=body,
        body_sha256="0" * 64, variables_json=[],
        status="approved", created_by=creator, approved_by=approver,
        approved_at=timezone.now())
    return template, version


class CoreSpecBase(TestCase):
    """One service (shape 100, GigabitEthernet0/1) on a router with
    stored credentials, a throttle policy whose shell is LIMIT_SHELL
    and whose release shell is RELEASE_SHELL."""

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("core-spec-admin")
        cls.approver = make_admin("core-spec-approver")
        super_admin_with_perms(cls.admin, [
            "services.read", "services.write", "templates.read",
            "templates.execute", "templates.write", "policies.read",
            "policies.write", "usage.read"])
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="core-spec-src",
            collector_host="127.0.0.1", collector_port=2055,
            flow_version="v9", data_root="/var/nfsen/core-spec",
            rotation_seconds=300, sampling_rate=1, is_active=True)
        cls.router = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="core-spec-rtr",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "10.200.0.11"),
            mgmt_port=22, device_type="cisco_ios", is_active=True,
            nfsen_source_id=cls.source)
        _store_creds(cls.router, "netops", "Rtr-pw-1")
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=730201,
            customer_type="unknown", display_name="Core Spec Customer")
        cls.svc = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-730201",
            whmcs_service_id=730201, customer_id=cls.customer,
            nfsen_source_id=cls.source, package="lab", status="active",
            monthly_quota_bytes=100000, quota_direction="total",
            billing_cycle="monthly", period_start=PERIOD_START,
            period_end=PERIOD_END, next_due_date=date(2026, 12, 1),
            router_device_ref=cls.router,
            router_device="core-spec-rtr",
            interface_on_device="GigabitEthernet0/1",
            shaped_bandwidth_mbps=100, ip_range="185.10.20.0/29",
            interface_type="ethernet")
        NetworkInterfaces.objects.create(
            service_id=cls.svc, device_id=cls.router,
            ifname="GigabitEthernet0/1", ifindex=5)
        IpRanges.objects.create(
            service_id=cls.svc, cidr="185.10.20.0/29", family=4)
        cls.period = TrafficPeriodUsage.objects.create(
            service_id=cls.svc, period_start=PERIOD_START,
            period_end=PERIOD_END, quota_bytes=100000, used_bytes=0,
            adjust_bytes=0)
        cls.limit_template, cls.limit_version = _make_template(
            "CORE-SPEC-LIMIT", LIMIT_SHELL,
            approver=cls.approver, creator=cls.admin)
        cls.release_template, cls.release_version = _make_template(
            "CORE-SPEC-RELEASE", RELEASE_SHELL,
            approver=cls.approver, creator=cls.admin)
        cls.policy = NetworkPolicies.objects.create(
            name="Core-Spec-Quota", action="throttle",
            template_version_id=cls.limit_version,
            release_template_version_id=cls.release_version,
            quota_percent_trigger=100, is_active=True)
        PolicyAssignments.objects.create(
            policy_id=cls.policy, scope="global", scope_id=None,
            priority=50)

    def setUp(self):
        # The global DRF throttle is 60 req/min per IP and every test
        # logs in: reset the in-memory windows so tests never trip
        # the throttle (its documented test-only use).
        from core.rate_limit import reset_rate_limits

        reset_rate_limits()
        self.client = auth_client("core-spec-admin")

    def _set_used(self, used):
        self.period.used_bytes = used
        self.period.save(update_fields=["used_bytes"])
        self.svc.refresh_from_db()

    def _fire(self, runner=None):
        runner = runner or FakeRunner()
        result = check_quota_and_fire(
            self.svc, admin=self.admin, shell_runner=runner)
        self.svc.refresh_from_db()
        return result, runner


class SshExecutorTests(CoreSpecBase):

    def test_split_interface(self):
        self.assertEqual(split_interface("GigabitEthernet0/1"),
                         ("GigabitEthernet", "0/1"))
        self.assertEqual(split_interface("GigabitEthernet 0/1"),
                         ("GigabitEthernet", "0/1"))
        self.assertEqual(split_interface("Port-channel1"),
                         ("Port-channel", "1"))
        self.assertEqual(split_interface("Vlan100"), ("Vlan", "100"))
        self.assertEqual(split_interface("TenGigabitEthernet1/0/1"),
                         ("TenGigabitEthernet", "1/0/1"))
        self.assertEqual(split_interface("0/1"), (None, "0/1"))
        self.assertEqual(split_interface(""), (None, None))

    def test_service_context(self):
        ctx = build_service_context(self.svc, self.router)
        self.assertEqual(ctx["interfacemode"], "GigabitEthernet")
        self.assertEqual(ctx["interface"], "0/1")
        self.assertEqual(ctx["shape"], "100")
        self.assertEqual(ctx["ip_range"], "185.10.20.0/29")
        self.assertEqual(ctx["service_id"], "ADS-SRV-2026-730201")

    def test_percent_substitution(self):
        rendered = resolve_percent_variables(
            PROVISION_SHAPE_SHELL, build_service_context(self.svc))
        self.assertIn("show run interface GigabitEthernet 0/1", rendered)
        self.assertIn("service-policy output 100m", rendered)
        self.assertNotIn("%", rendered)

    def test_unresolved_variable_fails(self):
        with self.assertRaises(UnresolvedVariableError) as ctx:
            resolve_percent_variables(
                "show run interface %interfacemode% %nope%",
                build_service_context(self.svc))
        self.assertIn("%nope%", str(ctx.exception))

    def test_shell_session_runs_commands_in_sequence(self):
        client = FakeSSHClient()
        result = execute_shell_on_device(
            self.router,
            ["show run interface GigabitEthernet 0/1", "conf t", "exit"],
            client_factory=lambda: client)
        self.assertTrue(result["ok"])
        self.assertEqual(result["username"], "netops")
        self.assertIn("show run interface GigabitEthernet 0/1",
                      result["output"])
        self.assertIn("conf t", result["output"])
        sent = [s.decode().strip() for s in client.channel.sent]
        self.assertEqual(sent[:3], [
            "show run interface GigabitEthernet 0/1", "conf t", "exit"])
        self.assertEqual(sent[-1], "exit")  # clean exit, last send
        self.assertTrue(client.channel.closed)
        self.assertEqual(client.connected[0], "10.200.0.11")

    def test_shell_session_sends_line_by_line_after_drain(self):
        """Spec point 6 (a): the shell is driven line-by-line over ONE
        session — each line sent with its Enter, and the next line only
        after the previous line's output was drained."""
        client = FakeSSHClient()
        channel = ProvingChannel()
        client.channel = channel
        commands = ["show run interface GigabitEthernet 0/1", "conf t", "exit"]
        transcript = run_shell_session(client, commands)
        # Every line followed by its newline (Enter), in order, then
        # the clean "exit" — nothing batched, nothing reordered.
        self.assertEqual(
            channel.sent,
            [c.encode("utf-8") + b"\n" for c in commands] + [b"exit\n"])
        # Between one send and the next there is a recv carrying the
        # previous command's reply: drain-before-next-send, not
        # fire-all-lines-then-read.
        sends = [i for i, (kind, _) in enumerate(channel.events)
                 if kind == "send"]
        self.assertEqual(len(sends), len(commands) + 1)
        for n, command in enumerate(commands):
            between = channel.events[sends[n] + 1:sends[n + 1]]
            replies = [data for kind, data in between if kind == "recv"]
            self.assertTrue(
                replies, "line %d sent before previous line drained" % n)
            self.assertIn(command.encode("utf-8"), b"".join(replies))
        for command in commands:
            self.assertIn(command, transcript)
        self.assertTrue(channel.closed)

    def test_execution_log_written_only_after_run_completes(self):
        """Spec point 6 (b): the CommandExecutions + CommandExecutionLogs
        rows are written only AFTER the shell run completes — no log row
        exists at any moment while the shell is still running, and the
        row written afterwards holds the full run."""
        from core.models_generated import CommandExecutionLogs
        from core.phase3_services import template_execute

        _, version = _make_template(
            "CORE-SPEC-LOG-AFTER-RUN",
            "conf t\ninterface GigabitEthernet0/1\nend\nwrite memory")
        client = FakeSSHClient()
        channel = ProvingChannel()
        client.channel = channel
        with mock.patch("core.ssh_executor._default_client_factory",
                        return_value=client):
            execution, _, _ = template_execute(
                version, {}, self.router, admin=self.admin, real=True)
        self.assertTrue(channel.counts_seen, "channel saw no traffic")
        self.assertEqual(
            channel.counts_seen, [0] * len(channel.counts_seen),
            "execution-log row existed mid-run")
        self.assertEqual(CommandExecutions.objects.count(), 1)
        self.assertEqual(execution.status, "succeeded")
        self.assertTrue(execution.sent_to_device)
        for command in ("conf t", "interface GigabitEthernet0/1", "end",
                        "write memory"):
            self.assertIn(command, execution.device_output)
            self.assertIn(command, execution.rendered_text)
        logs = CommandExecutionLogs.objects.filter(execution_id=execution)
        self.assertTrue(logs.exists())
        self.assertIn(
            "conf t", "".join(log.output or "" for log in logs))

    def test_shell_no_credentials_is_honest_failure(self):
        bare = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="core-spec-bare",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "10.200.0.12"),
            mgmt_port=22, device_type="cisco_ios", is_active=True)
        with self.assertRaises(SshExecutionError) as ctx:
            execute_shell_on_device(
                bare, ["show run"], client_factory=FakeSSHClient)
        self.assertIn("no SSH credentials", str(ctx.exception))

    def test_shell_paramiko_missing_is_honest_failure(self):
        with mock.patch.dict("sys.modules", {"paramiko": None}):
            with self.assertRaises(SshExecutionError) as ctx:
                execute_shell_on_device(
                    self.router, ["show run"],
                    client_factory=FakeSSHClient)
        self.assertIn("paramiko", str(ctx.exception))


class ProvisionTests(CoreSpecBase):

    def test_provision_shape_runs_shell_and_logs_full_output(self):
        runner = FakeRunner()
        with mock.patch("core.ssh_executor.execute_shell_on_device",
                        side_effect=runner):
            result = provision_service(
                self.svc, admin=self.admin, shell_runner=None)
        self.assertTrue(result["provisioned"])
        self.assertTrue(result["shell_executed"])
        self.assertIsNotNone(result["execution_id"])
        self.svc.refresh_from_db()
        self.assertIsNotNone(self.svc.provisioned_at)
        self.assertEqual(self.svc.status, "active")
        self.assertEqual(len(runner.calls), 1)
        device_id, commands = runner.calls[0]
        self.assertEqual(device_id, self.router.id)
        self.assertEqual(commands, [
            "show run interface GigabitEthernet 0/1",
            "conf t",
            "interface GigabitEthernet 0/1",
            "service-policy output 100m",
            "end",
            "copy run st",
            "show run interface GigabitEthernet 0/1",
        ])
        execution = CommandExecutions.objects.get(id=result["execution_id"])
        self.assertEqual(execution.status, "succeeded")
        self.assertEqual(execution.mode, "execute")
        self.assertTrue(execution.sent_to_device)
        self.assertIsNone(execution.template_version_id)
        for command in commands:
            self.assertIn(command, execution.device_output)
            self.assertIn(command, execution.rendered_text)

    def test_provision_shape_zero_runs_no_shell(self):
        self.svc.shaped_bandwidth_mbps = 0
        self.svc.save(update_fields=["shaped_bandwidth_mbps"])
        runner = FakeRunner()
        result = provision_service(
            self.svc, admin=self.admin, shell_runner=runner)
        self.assertTrue(result["provisioned"])
        self.assertFalse(result["shell_executed"])
        self.assertIsNone(result["execution_id"])
        self.assertEqual(runner.calls, [])
        self.assertEqual(CommandExecutions.objects.count(), 0)
        self.svc.refresh_from_db()
        self.assertIsNotNone(self.svc.provisioned_at)

    def test_provision_no_device_is_422(self):
        self.svc.router_device_ref = None
        self.svc.router_device = ""
        self.svc.save(update_fields=["router_device_ref", "router_device"])
        with self.assertRaises(ServicesError) as ctx:
            provision_service(self.svc, admin=self.admin)
        self.assertEqual(ctx.exception.status, 422)
        self.svc.refresh_from_db()
        self.assertIsNone(self.svc.provisioned_at)

    def test_provision_ssh_failure_does_not_provision(self):
        runner = FakeRunner(fail=True)
        with self.assertRaises(ServicesError) as ctx:
            provision_service(
                self.svc, admin=self.admin, shell_runner=runner)
        self.assertEqual(ctx.exception.status, 503)
        self.svc.refresh_from_db()
        self.assertIsNone(self.svc.provisioned_at)
        failed = CommandExecutions.objects.filter(status="failed")
        self.assertEqual(failed.count(), 1)

    def test_provision_endpoint(self):
        # The panel endpoint runs the REAL SSH engine by default: the
        # fake engine stands in for the router here (no live device).
        with mock.patch("core.ssh_executor.execute_shell_on_device",
                        side_effect=FakeRunner()):
            resp = self.client.post(
                "/api/v1/services/%s/provision" % uuid_str(self.svc.uuid),
                {}, content_type="application/json")
        self.assertEqual(resp.status_code, 202, resp.content)
        data = resp.json()
        self.assertTrue(data["provisioned"])
        self.assertTrue(data["shell_executed"])
        self.assertIsNotNone(data["execution_id"])
        self.assertIn("operation_id", data["operation"])

    def test_provision_endpoint_shape_zero(self):
        self.svc.shaped_bandwidth_mbps = 0
        self.svc.save(update_fields=["shaped_bandwidth_mbps"])
        resp = self.client.post(
            "/api/v1/services/%s/provision" % uuid_str(self.svc.uuid),
            {}, content_type="application/json")
        self.assertEqual(resp.status_code, 202, resp.content)
        self.assertFalse(resp.json()["shell_executed"])

    def test_provision_endpoint_requires_auth(self):
        from django.test import Client

        resp = Client().post(
            "/api/v1/services/%s/provision" % uuid_str(self.svc.uuid),
            {}, content_type="application/json")
        self.assertEqual(resp.status_code, 401)


class QuotaTriggerTests(CoreSpecBase):

    def test_quota_trigger_fires_limiting_shell(self):
        self._set_used(100000)
        result, runner = self._fire()
        self.assertTrue(result["fired"], result)
        self.assertEqual(result["action"], "throttle")
        self.assertIsNotNone(result["execution_id"])
        self.assertEqual(self.svc.restriction_state, "throttled")
        action = TrafficActions.objects.get(
            service_id=self.svc, status="succeeded")
        self.assertEqual(action.action, "throttle")
        self.assertEqual(action.command_execution_id_id,
                         result["execution_id"])
        self.assertEqual(action.release_template_version_id_id,
                         self.release_version.id)
        device_id, commands = runner.calls[0]
        self.assertIn("service-policy output 100m", commands)

    def test_quota_trigger_is_idempotent_while_limited(self):
        self._set_used(100000)
        result, _ = self._fire()
        self.assertTrue(result["fired"])
        second, runner = self._fire()
        self.assertFalse(second["fired"])
        self.assertIn("already limited", second["reason"])
        self.assertEqual(runner.calls, [])
        self.assertEqual(
            TrafficActions.objects.filter(
                service_id=self.svc, status="succeeded").count(), 1)

    def test_quota_trigger_below_quota_does_nothing(self):
        self._set_used(50000)
        result, runner = self._fire()
        self.assertFalse(result["fired"])
        self.assertEqual(runner.calls, [])
        self.assertEqual(self.svc.restriction_state, "none")

    def test_quota_trigger_no_policy_reports_plainly(self):
        PolicyAssignments.objects.filter(policy_id=self.policy).delete()
        self._set_used(100000)
        result, runner = self._fire()
        self.assertFalse(result["fired"])
        self.assertIn("no quota policy", result["reason"])
        self.assertEqual(runner.calls, [])

    def test_quota_trigger_ssh_failure_records_failed_action(self):
        self._set_used(100000)
        result, _ = self._fire(runner=FakeRunner(fail=True))
        self.assertFalse(result["fired"])
        self.assertIn("failed", result["reason"])
        self.assertEqual(self.svc.restriction_state, "none")
        self.assertEqual(
            TrafficActions.objects.filter(
                service_id=self.svc, status="failed").count(), 1)


class PairedReleaseTests(CoreSpecBase):

    def _limited(self):
        self._set_used(100000)
        result, _ = self._fire()
        self.assertTrue(result["fired"], result)
        return result

    def test_release_runs_the_paired_release_shell(self):
        self._limited()
        runner = FakeRunner()
        result = release_service(
            self.svc, admin=self.admin, shell_runner=runner)
        self.assertTrue(result["released"], result)
        self.assertEqual(result["reason_code"], "released")
        self.assertEqual(len(runner.calls), 1)
        _, commands = runner.calls[0]
        self.assertIn("no service-policy output 100m", commands)
        self.assertNotIn("service-policy output 100m",
                         [c for c in commands
                          if not c.startswith("no service-policy")])
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.restriction_state, "none")
        action = TrafficActions.objects.get(service_id=self.svc)
        self.assertEqual(action.status, "rolled_back")

    def test_release_noop_when_nothing_fired(self):
        result = release_service(
            self.svc, admin=self.admin, shell_runner=FakeRunner())
        self.assertFalse(result["released"])
        self.assertEqual(result["reason_code"], "no_limiting_action")
        self.assertIn("nothing to release", result["reason"])

    def test_release_noop_when_no_release_shell_linked(self):
        self.policy.release_template_version_id = None
        self.policy.save(update_fields=["release_template_version_id"])
        self._limited()
        result = release_service(
            self.svc, admin=self.admin, shell_runner=FakeRunner())
        self.assertFalse(result["released"])
        self.assertEqual(result["reason_code"], "no_release_shell")
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.restriction_state, "throttled")

    def test_release_uses_template_link_when_policy_has_none(self):
        self.policy.release_template_version_id = None
        self.policy.save(update_fields=["release_template_version_id"])
        self.limit_template.release_template_id = self.release_template
        self.limit_template.save(update_fields=["release_template_id"])
        self._limited()
        runner = FakeRunner()
        result = release_service(
            self.svc, admin=self.admin, shell_runner=runner)
        self.assertTrue(result["released"], result)
        _, commands = runner.calls[0]
        self.assertIn("no service-policy output 100m", commands)

    def test_renew_releases_the_limit(self):
        self._limited()
        runner = FakeRunner()
        op = renew_service(self.svc, {
            "period_start": datetime(2026, 12, 1, tzinfo=dt_timezone.utc),
            "period_end": datetime(2027, 1, 1, tzinfo=dt_timezone.utc),
            "next_due_date": date(2027, 1, 1),
        }, admin=self.admin, shell_runner=runner)
        self.assertEqual(op["status"], "succeeded")
        from core.services_services import get_operation

        release = get_operation(op["operation_id"])["result"]["release"]
        self.assertTrue(release["released"], release)
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.restriction_state, "none")
        self.assertEqual(self.svc.status, "active")

    def test_change_package_increase_releases_decrease_does_not(self):
        self._limited()
        runner = FakeRunner()
        op = change_package_service(self.svc, {
            "package": "lab-bigger", "monthly_quota_bytes": 200000,
        }, admin=self.admin, shell_runner=runner)
        from core.services_services import get_operation

        self.assertTrue(
            get_operation(op["operation_id"])["result"]["release"]["released"])
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.restriction_state, "none")
        # Limit again in the new period, then shrink the package: no release.
        self._set_used(200000)
        self.period.period_start = datetime(
            2026, 12, 1, tzinfo=dt_timezone.utc)
        self.period.save(update_fields=["period_start"])
        self.svc.period_start = datetime(
            2026, 12, 1, tzinfo=dt_timezone.utc)
        self.svc.save(update_fields=["period_start"])
        result, _ = self._fire()
        self.assertTrue(result["fired"], result)
        runner2 = FakeRunner()
        op = change_package_service(self.svc, {
            "package": "lab-smaller", "monthly_quota_bytes": 100000,
        }, admin=self.admin, shell_runner=runner2)
        self.assertIsNone(
            get_operation(op["operation_id"])["result"]["release"])
        self.assertEqual(runner2.calls, [])
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.restriction_state, "throttled")

    def test_release_endpoint(self):
        self._limited()
        with mock.patch("core.ssh_executor.execute_shell_on_device",
                        side_effect=FakeRunner()):
            resp = self.client.post(
                "/api/v1/services/%s/release" % uuid_str(self.svc.uuid),
                {}, content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertTrue(resp.json()["released"])


class ReleaseLinkageTests(CoreSpecBase):

    def test_template_release_link_and_self_link_rejected(self):
        from core.phase3_services import Phase3Error, template_update

        template, _ = template_update(
            self.limit_template,
            {"release_template_id": self.release_template.id})
        self.assertEqual(template.release_template_id_id,
                         self.release_template.id)
        with self.assertRaises(Phase3Error):
            template_update(
                self.limit_template,
                {"release_template_id": self.limit_template.id})

    def test_policy_release_link_round_trips_in_view(self):
        from core.phase3_services import policy_view

        view = policy_view(self.policy)
        self.assertEqual(view["release_template_version_id"],
                         self.release_version.id)
        self.assertEqual(view["template_version_id"],
                         self.limit_version.id)

    def test_template_execute_real_path(self):
        from core.phase3_services import (
            template_approve,
            template_create,
            template_dry_run,
        )

        template, version = template_create({
            "name": "CORE-SPEC-REAL",
            "purpose": "real execute test",
            "body": "show run interface {{interface}}\nend\nwrite memory",
            "variables": ["interface"],
            "device_type": "cisco_ios",
        }, admin=self.admin)
        template_dry_run(version, {"interface": "GigabitEthernet0/1"},
                         self.router, admin=self.admin)
        template_approve(version, self.approver)
        # Sandbox first: nothing sent to the device.
        resp = self.client.post(
            "/api/v1/command-templates/%d/versions/1/execute" % template.id,
            {"device_id": self.router.id,
             "variables": {"interface": "GigabitEthernet0/1"}},
            content_type="application/json")
        self.assertEqual(resp.status_code, 202, resp.content)
        self.assertEqual(resp.json()["mode"], "sandbox")
        self.assertFalse(resp.json()["sent_to_device"])
        # Real path with the fake engine: the shell really "runs".
        with mock.patch("core.ssh_executor.execute_shell_on_device",
                        side_effect=FakeRunner()):
            resp = self.client.post(
                "/api/v1/command-templates/%d/versions/1/execute" % template.id,
                {"device_id": self.router.id,
                 "variables": {"interface": "GigabitEthernet0/1"},
                 "mode": "execute",
                 "service_id": uuid_str(self.svc.uuid)},
                content_type="application/json")
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertEqual(data["mode"], "execute")
        self.assertTrue(data["sent_to_device"])
        execution = CommandExecutions.objects.get(id=data["execution_id"])
        self.assertEqual(execution.status, "succeeded")
        self.assertIn("show run interface GigabitEthernet0/1",
                      execution.device_output)
        # Real path with a failing engine: honest 502 + failed row.
        # Different variables from the success call above, so the
        # idempotency replay does not mask the failure.
        with mock.patch(
                "core.ssh_executor.execute_shell_on_device",
                side_effect=SshExecutionError("fake SSH login failed")):
            resp = self.client.post(
                "/api/v1/command-templates/%d/versions/1/execute" % template.id,
                {"device_id": self.router.id,
                 "variables": {"interface": "GigabitEthernet0/2"},
                 "mode": "execute"},
                content_type="application/json")
        self.assertEqual(resp.status_code, 502, resp.content)
        self.assertEqual(resp.json()["status"], "failed")
        self.assertIsNotNone(resp.json()["execution_id"])


class HmacAdminEndpointTests(CoreSpecBase):
    """Item 7: HMAC-only admin view (seized_reason) + HMAC provision,
    and proof the customer-safe routes never leak seized_reason."""

    def setUp(self):
        super().setUp()
        from django.core.cache import cache

        cache.clear()
        self.svc.status = "seized"
        self.svc.seized_reason = "court order 99"
        self.svc.save(update_fields=["status", "seized_reason"])

    def _headers(self, method, path, body=b"", nonce="c" * 32):
        secret = "k" * 32
        body_hash = hashlib.sha256(body).hexdigest()
        ts = str(int(time.time()))
        msg = "|".join([method, path, ts, nonce, body_hash])
        sig = hmac_mod.new(secret.encode(), msg.encode(),
                           hashlib.sha256).hexdigest()
        return {
            "HTTP_X_API_KEY": "test-key",
            "HTTP_X_AUTODS_TIMESTAMP": ts,
            "HTTP_X_AUTODS_NONCE": nonce,
            "HTTP_X_AUTODS_SIGNATURE": sig,
        }

    def _hmac_patches(self):
        return (
            mock.patch("api_security.whmcs_verify._secret_for_key",
                       return_value="k" * 32),
            mock.patch("api_security.whmcs_verify._ip_allowed_for_key",
                       return_value=True),
            mock.patch("api_security.whmcs_verify._rate_limited",
                       return_value=False),
        )

    def test_admin_endpoint_returns_seized_reason_with_hmac(self):
        path = "/api/v1/whmcs/services/730201/admin"
        with self._hmac_patches()[0], self._hmac_patches()[1], \
                self._hmac_patches()[2]:
            resp = self.client.get(path, **self._headers("GET", path))
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertEqual(data["seized_reason"], "court order 99")
        self.assertEqual(data["public_id"], "ADS-SRV-2026-730201")

    def test_admin_endpoint_rejects_no_hmac(self):
        resp = self.client.get("/api/v1/whmcs/services/730201/admin")
        self.assertEqual(resp.status_code, 401)

    def test_admin_endpoint_rejects_sso_bearer(self):
        # No SSO fallback: a bearer <redacted> must not open the admin view.
        resp = self.client.get(
            "/api/v1/whmcs/services/730201/admin",
            HTTP_AUTHORIZATION="Bearer sso.fake.fake")
        self.assertEqual(resp.status_code, 401)

    def test_customer_safe_service_route_never_leaks_seized_reason(self):
        path = "/api/v1/whmcs/services/ADS-SRV-2026-730201"
        with self._hmac_patches()[0], self._hmac_patches()[1], \
                self._hmac_patches()[2]:
            resp = self.client.get(path, **self._headers("GET", path))
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertNotIn("seized_reason", json.dumps(resp.json()))

    def test_hmac_provision_applies_fields_and_provisions(self):
        path = "/api/v1/whmcs/services/730201/provision"
        body = json.dumps({
            "interface_on_device": "GigabitEthernet0/2",
            "shaped_bandwidth_mbps": 50,
            "ip_range": "185.10.20.0/29",
        }).encode()
        with self._hmac_patches()[0], self._hmac_patches()[1], \
                self._hmac_patches()[2], mock.patch(
                    "core.ssh_executor.execute_shell_on_device",
                    side_effect=FakeRunner()):
            resp = self.client.post(path, body,
                                    content_type="application/json",
                                    **self._headers("POST", path, body,
                                                    nonce="d" * 32))
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertTrue(data["provisioned"])
        self.assertTrue(data["shell_executed"])
        self.svc.refresh_from_db()
        self.assertEqual(self.svc.interface_on_device,
                         "GigabitEthernet0/2")
        self.assertEqual(self.svc.shaped_bandwidth_mbps, 50)
        self.assertIsNotNone(self.svc.provisioned_at)


class BeatWiringTests(TestCase):
    """Item 6: the beat switch — real puller only when a real NfSen
    server is configured AND paramiko is available."""

    @classmethod
    def setUpTestData(cls):
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="core-spec-beat-src",
            collector_host="127.0.0.1", collector_port=2055,
            flow_version="v9", data_root="/var/nfsen/beat",
            rotation_seconds=300, sampling_rate=1, is_active=True)
        cls.router = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="core-spec-beat-rtr",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "10.200.0.21"),
            mgmt_port=22, device_type="cisco_ios", is_active=True)
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=730301,
            customer_type="unknown", display_name="Beat Customer")
        cls.svc = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-730301",
            whmcs_service_id=730301, customer_id=cls.customer,
            nfsen_source_id=cls.source, package="lab", status="active",
            monthly_quota_bytes=100000, quota_direction="total",
            billing_cycle="monthly", period_start=PERIOD_START,
            period_end=PERIOD_END, next_due_date=date(2026, 12, 1),
            router_device_ref=cls.router)

    @override_settings(DEMO_MODE=True)
    def test_mock_cycle_when_no_nfsen_server_assigned(self):
        from core.services_round3 import run_nfsen_pull_if_due

        result = run_nfsen_pull_if_due(force=True)
        self.assertEqual(result["source"], "mock")
        self.assertTrue(result["due"])
        self.assertIn("real_pull_unavailable_reason", result)
        self.assertIn("NfSen server", result["real_pull_unavailable_reason"])

    def test_pull_skipped_in_production_when_nfsen_unconfigured(self):
        # Production (DEMO_MODE off, the default): the beat must NOT run
        # the mock cycle — no fabricated usage rows, an honest skip.
        from core.services_round3 import run_nfsen_pull_if_due

        result = run_nfsen_pull_if_due(force=True)
        self.assertEqual(result["source"], "unconfigured")
        self.assertTrue(result["skipped"])
        self.assertIn("real_pull_unavailable_reason", result)
        self.assertEqual(TrafficRawUsage.objects.count(), 0)

    def test_real_puller_when_nfsen_server_configured(self):
        from core.services_round3 import run_nfsen_pull_if_due

        # A REAL server = one with stored SSH credentials: register
        # the NfSen host itself as a device with its credentials.
        nfsen_host = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="core-spec-beat-nfsen",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "127.0.0.1"),
            mgmt_port=22, device_type="cisco_ios", is_active=True)
        _store_creds(nfsen_host, "nfsenops", "NfSen-pw-1")
        self.router.nfsen_source_id = self.source
        self.router.save(update_fields=["nfsen_source_id"])
        canned = {"source": "nfdump-ssh", "services": 1, "succeeded": 1,
                  "failed": 0, "reports": []}
        with mock.patch(
                "core.services_services.pull_nfsen_for_all_services",
                return_value=canned) as pull:
            result = run_nfsen_pull_if_due(force=True)
        self.assertEqual(result["source"], "nfdump-ssh")
        self.assertTrue(result["due"])
        pull.assert_called_once()
