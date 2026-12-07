"""Phase 3 tests — NfSen sources, templates, policies, queue, logs, mock only.

No test opens SSH, contacts NfSen, or touches a real device or WHMCS install.
"""
import os
import socket
import sys
import uuid
from datetime import timedelta

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "autods_project.settings")

from pathlib import Path as _Path

_REPO_ROOT = _Path(__file__).resolve().parents[3]
sys.path.insert(0, str(_REPO_ROOT / "backend"))
sys.path.insert(0, str(_REPO_ROOT))


def _db_password():
    """DB password: env first, then the lab secrets file (repo or /app)."""
    password = os.environ.get("AUTODS_DB_PASSWORD", "")
    if password:
        return password
    for _candidate in (
        _REPO_ROOT / "database" / ".secrets" / "autods_dev.env",
        _Path("/app/database/.secrets/autods_dev.env"),
    ):
        try:
            for _line in _candidate.read_text(encoding="utf-8").splitlines():
                _line = _line.strip()
                if _line and not _line.startswith("#") and "=" in _line:
                    _k, _v = _line.split("=", 1)
                    if _k == "AUTODS_DEV_DB_PASSWORD":
                        return _v
        except OSError:
            continue
    return ""


def _ensure_encryption_key():
    """Tests need a master key: prefer env/file when set, else a random
    in-process test key (never written to disk)."""
    if os.environ.get("AUTODS_ENCRYPTION_KEY") or os.environ.get(
        "AUTODS_ENCRYPTION_KEY_FILE"
    ):
        return
    import base64

    os.environ["AUTODS_ENCRYPTION_KEY"] = base64.b64encode(
        os.urandom(32)
    ).decode()


def _db_overrides(db):
    """Point a DATABASES entry at the test MariaDB (TCP by default)."""
    db = dict(db)
    db["OPTIONS"] = {"charset": "utf8mb4"}
    db["HOST"] = os.environ.get("AUTODS_DB_HOST", "127.0.0.1")
    db["PORT"] = os.environ.get("AUTODS_DB_PORT", "3306")
    db["PASSWORD"] = _db_password()
    if os.environ.get("AUTODS_DB_SOCKET"):
        db["OPTIONS"] = dict(
            db["OPTIONS"], unix_socket=os.environ["AUTODS_DB_SOCKET"]
        )
        db["HOST"] = ""
    return db

_ensure_encryption_key()



import pymysql
pymysql.install_as_MySQLdb()

from django.conf import settings as dj_settings

DB = dict(dj_settings.DATABASES["default"])
DB = _db_overrides(DB)
dj_settings.DATABASES["default"] = DB


import django

django.setup()

from django.test import Client, TestCase, override_settings
from core.rate_limit import reset_rate_limits
from django.utils import timezone

from core.auth_permissions import with_perm
from core.models import Admin
from core.models_generated import (
    AdminRoles,
    CommandExecutions,
    CommandTemplates,
    CommandTemplateVersions,
    CustomerGroups,
    Customers,
    Devices,
    NetworkPolicies,
    NfsenSources,
    OutboxEvents,
    PolicyAssignments,
    Roles,
    Services,
)
from core.models_generated import Permissions, RolePermissions
from core.phase3_engine import (
    TemplateError, canonical_variables, mask_secrets, mask_structure, render,
    validate_body, validate_variable,
)
from core.phase3_services import (
    dispatch_due, enqueue, policy_resolve, queue_fail, queue_get, queue_list,
    queue_retry, queue_status, recover_expired_leases,
)

ALL_PERMS = (
    "nfsen.read", "nfsen.write", "templates.read", "templates.write",
    "templates.dry_run", "templates.execute", "templates.approve",
    "policies.read", "policies.write", "audit.read", "services.read",
    "services.write", "admins.manage",
)

BODY = """configure terminal
policy-map {{policy_name}}
 class class-default
  police {{rate_bps}} {{burst_bytes}} conform-action transmit exceed-action drop
 exit
 exit
interface {{interface}}
service-policy output {{policy_name}}
exit
end
write memory
"""
DECLARED = ["policy_name", "rate_bps", "burst_bytes", "interface"]
VARIABLES = {
    "policy_name": "AUTODS-THR-TEST",
    "rate_bps": 100000000,
    "burst_bytes": 12500000,
    "interface": "GigabitEthernet0/1",
}


def make_admin(username, email, password="Correct-Horse-1"):
    admin = Admin(username=username, email=email, full_name=username.title(), is_active=True)
    admin.set_password(password)
    admin.full_clean(exclude=["uuid"])
    admin.save()
    return admin


def ensure_role(code):
    role, _ = Roles.objects.get_or_create(code=code, defaults={"name_en": code})
    return role


def grant_all(role):
    for code in ALL_PERMS:
        perm, _ = Permissions.objects.get_or_create(code=code, defaults={"description": code})
        RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)


def login_json(identifier, password):
    from core.tests.helpers import solve_captcha

    client = Client()
    payload = {"identifier": identifier, "password": password}
    # Captcha is ON by default: solve it like the login page does.
    solved = solve_captcha(client)
    if solved:
        payload["captcha_challenge_id"], payload["captcha_answer"] = solved
    response = client.post(
        "/api/v1/auth/login",
        payload,
        content_type="application/json",
    )
    return client, response


class BasePhase3(TestCase):

    def setUp(self):
        # Fresh 60/min IP/user throttle budget per test (the limiter is
        # in-memory and shared across the whole test process).
        reset_rate_limits()
    password = "Correct-Horse-1"

    @classmethod
    def setUpTestData(cls):
        cls.creator = make_admin("p3creator", "p3creator@autods.test", cls.password)
        cls.approver = make_admin("p3approver", "p3approver@autods.test", cls.password)
        role_super = ensure_role("super_admin")
        role_admin = ensure_role("admin")
        grant_all(role_super)
        grant_all(role_admin)
        AdminRoles.objects.create(admin_id=cls.creator, role_id=role_super)
        AdminRoles.objects.create(admin_id=cls.approver, role_id=role_admin)
        cls.device = Devices.objects.create(
            uuid=uuid.uuid4().bytes, name="mock-rtr-01",
            mgmt_ip=socket.inet_pton(socket.AF_INET, "127.0.0.1"),
            device_type="cisco_ios", is_active=True,
        )
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="p3-src-01",
            collector_host="127.0.0.1", collector_port=2055,
            flow_version="v9", data_root="/tmp/phase3-mock",
            is_active=True,
        )
        cls.group = CustomerGroups.objects.create(name="p3-group")
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=991001,
            customer_type="unknown", display_name="Phase3 Test Customer",
        )
        cls.service = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-990001",
            whmcs_service_id=991001, customer_id=cls.customer,
            customer_group_id=cls.group, nfsen_source_id=cls.source,
            package="lab", status="active", monthly_quota_bytes=100 * 1024 ** 3,
            billing_cycle="monthly", period_start=timezone.now(),
            period_end=timezone.now() + timedelta(days=30),
        )

    def token(self, admin=None):
        admin = admin or self.creator
        _, response = login_json(admin.username, self.password)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["token"]

    def headers(self, admin=None):
        return {"HTTP_AUTHORIZATION": "Bearer " + self.token(admin)}

    def create_source(self, name="p3-src-api", **extra):
        payload = {
            "name": name, "collector_host": "127.0.0.1",
            "collector_port": 2055, "flow_version": "v9",
            "data_root": "/tmp/phase3-mock",
        }
        payload.update(extra)
        response = Client().post(
            "/api/v1/nfsen-sources/create", payload,
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["id"]

    def create_template(self, name="P3_TEMPLATE", admin=None):
        response = Client().post(
            "/api/v1/command-templates/create",
            {"name": name, "purpose": "phase3 lab throttle",
             "body": BODY, "variables": DECLARED},
            content_type="application/json", **self.headers(admin),
        )
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["id"]

    def dry_run(self, template_id, version=1, admin=None):
        return Client().post(
            "/api/v1/command-templates/%d/versions/%d/dry-run" % (template_id, version),
            {"device_id": self.device.id, "variables": VARIABLES},
            content_type="application/json", **self.headers(admin),
        )

    def approve(self, template_id, version=1):
        return Client().post(
            "/api/v1/command-templates/%d/versions/%d/approve" % (template_id, version),
            {}, content_type="application/json", **self.headers(self.approver),
        )

    def approved_template(self, name="P3_APPROVED"):
        template_id = self.create_template(name)
        response = self.dry_run(template_id)
        self.assertEqual(response.status_code, 200, response.content)
        response = self.approve(template_id)
        self.assertEqual(response.status_code, 200, response.content)
        return template_id

    def create_policy(self, name="P3_POLICY", **extra):
        payload = {"name": name, "action": "throttle", "quota_percent_trigger": 80}
        payload.update(extra)
        response = Client().post(
            "/api/v1/policies/create", payload,
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["id"]


class EngineTests(TestCase):
    def test_valid_variable_rules(self):
        self.assertEqual(validate_variable("rate_bps", 100000000), 100000000)
        self.assertEqual(validate_variable("vlan_id", 4094), 4094)
        self.assertEqual(validate_variable("direction", "out"), "out")

    def test_invalid_variable_rejected(self):
        with self.assertRaises(TemplateError):
            validate_variable("rate_bps", 1)
        with self.assertRaises(TemplateError):
            validate_variable("unknown_var", "x")

    def test_forbidden_keyword_rejected(self):
        bad = BODY.replace("write memory", "reload\nend\nwrite memory")
        with self.assertRaises(TemplateError):
            validate_body(bad, DECLARED)

    def test_missing_footer_rejected(self):
        with self.assertRaises(TemplateError):
            validate_body(BODY.replace("write memory\n", ""), DECLARED)

    def test_undeclared_placeholder_rejected(self):
        with self.assertRaises(TemplateError):
            validate_body(BODY + "ip address {{secret}}\n", DECLARED)

    def test_render_is_deterministic_and_masked(self):
        text, commands = render(BODY, VARIABLES, DECLARED)
        self.assertIn("police 100000000 12500000", text)
        self.assertNotIn("{{", text)
        self.assertGreaterEqual(len(commands), 5)
        self.assertIn("<redacted>", mask_secrets("password=topsecret"))

    def test_mask_structure_recursive(self):
        masked = mask_structure({"a": ["api_key=abc", 7]})
        self.assertEqual(masked, {"a": ["api_key=<redacted>", 7]})


class NfsenSourceTests(BasePhase3):
    def test_create_update_toggle_delete(self):
        source_id = self.create_source()
        response = Client().patch(
            "/api/v1/nfsen-sources/%d/update" % source_id,
            {"collector_port": 2056}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["collector_port"], 2056)
        response = Client().post(
            "/api/v1/nfsen-sources/%d/toggle" % source_id,
            {"is_active": False}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(response.json()["is_active"])
        response = Client().delete(
            "/api/v1/nfsen-sources/%d/delete" % source_id, **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)

    def test_source_status_and_history_are_mock_only(self):
        response = Client().get(
            "/api/v1/nfsen-sources/%d" % self.source.id, **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertTrue(body["real_nfsen_contacted"] is False)
        self.assertEqual(body["status"]["monitoring"], "mock_only")
        self.assertIsInstance(body["history"], list)

    def test_disable_blocked_by_active_service(self):
        response = Client().post(
            "/api/v1/nfsen-sources/%d/toggle" % self.source.id,
            {"is_active": False}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)
        self.assertIn("ADS-SRV-2026-990001", response.json()["detail"])

    def test_delete_blocked_by_active_service(self):
        response = Client().delete(
            "/api/v1/nfsen-sources/%d/delete" % self.source.id, **self.headers()
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_invalid_port_rejected(self):
        response = Client().post(
            "/api/v1/nfsen-sources/create",
            {"name": "bad-port", "collector_host": "127.0.0.1",
             "collector_port": 70000, "flow_version": "v9",
             "data_root": "/tmp/x"},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_relative_data_root_rejected(self):
        response = Client().post(
            "/api/v1/nfsen-sources/create",
            {"name": "bad-root", "collector_host": "127.0.0.1",
             "flow_version": "v9", "data_root": "relative/path"},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_invalid_flow_version_rejected(self):
        # The version is a dropdown of v9/v5/ipfix (user, 2026-12-07);
        # the backend accepts only those three.
        response = Client().post(
            "/api/v1/nfsen-sources/create",
            {"name": "bad-version", "collector_host": "127.0.0.1",
             "collector_port": 2055, "flow_version": "v10",
             "data_root": "/tmp/x"},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_connection_test_reports_no_credentials_honestly(self):
        # self.source is 127.0.0.1 with no stored SSH credentials, so
        # the real test fails before any socket is opened — HTTP 200
        # with ok=False, never a 500 and never a fake success.
        response = Client().post(
            "/api/v1/nfsen-sources/%d/test-connection" % self.source.id,
            {}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertFalse(body["ok"])
        self.assertIn("no SSH credentials stored", body["error"])

    def test_collect_test_reports_no_services_honestly(self):
        source_id = self.create_source(name="p3-src-empty", collector_port=2059)
        response = Client().post(
            "/api/v1/nfsen-sources/%d/test-pull" % source_id,
            {}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertFalse(body["ok"])
        self.assertEqual(body["services"], 0)
        self.assertIn("no active service", body["error"])

    def test_test_endpoints_404_on_unknown_source(self):
        for path in ("test-connection", "test-pull"):
            response = Client().post(
                "/api/v1/nfsen-sources/999999/%s" % path,
                {}, content_type="application/json", **self.headers(),
            )
            self.assertEqual(response.status_code, 404, response.content)


class TemplateTests(BasePhase3):
    def test_create_and_list_draft(self):
        template_id = self.create_template()
        response = Client().get("/api/v1/command-templates", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        names = [t["name"] for t in response.json()["templates"]]
        self.assertIn("P3_TEMPLATE", names)
        version = CommandTemplateVersions.objects.get(template_id_id=template_id)
        self.assertEqual(version.version, 1)
        self.assertEqual(version.status, "draft")

    def test_update_and_toggle(self):
        template_id = self.create_template("P3_EDIT")
        response = Client().patch(
            "/api/v1/command-templates/%d/update" % template_id,
            {"purpose": "updated purpose"}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["purpose"], "updated purpose")
        response = Client().post(
            "/api/v1/command-templates/%d/toggle" % template_id,
            {"is_active": False}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(response.json()["is_active"])

    def test_add_version(self):
        template_id = self.create_template("P3_VERSION")
        response = Client().post(
            "/api/v1/command-templates/%d/versions" % template_id,
            {"body": BODY, "variables": DECLARED},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["version"], 2)

    def test_forbidden_template_rejected(self):
        bad = BODY.replace("write memory", "reload\nend\nwrite memory")
        response = Client().post(
            "/api/v1/command-templates/create",
            {"name": "P3_BAD", "purpose": "bad", "body": bad, "variables": DECLARED},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_create_rejects_non_cisco_device_type(self):
        # Round 17: templates match devices on device_type, and the
        # system supports exactly one OS family — 'cisco_ios' (DDL
        # ck_command_templates_type, docs/06). A role value or another
        # vendor must be rejected, not stored.
        for bad in ("switch", "router", "juniper"):
            response = Client().post(
                "/api/v1/command-templates/create",
                {"name": "P3_BAD_DT", "purpose": "bad device type",
                 "device_type": bad, "body": BODY, "variables": DECLARED},
                content_type="application/json", **self.headers(),
            )
            self.assertEqual(response.status_code, 400, (bad, response.content))
        response = Client().post(
            "/api/v1/command-templates/create",
            {"name": "P3_GOOD_DT", "purpose": "good device type",
             "device_type": "cisco_ios", "body": BODY, "variables": DECLARED},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["device_type"], "cisco_ios")

    def test_delete(self):
        template_id = self.create_template("P3_DELETE")
        response = Client().delete(
            "/api/v1/command-templates/%d/delete" % template_id, **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNotNone(CommandTemplates.objects.get(id=template_id).deleted_at)

    def test_dry_run_never_sends(self):
        template_id = self.create_template("P3_DRY")
        response = self.dry_run(template_id)
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertFalse(body["sent_to_device"])
        self.assertFalse(body["real_device_contacted"])
        self.assertIn("police 100000000 12500000", body["rendered_text"])
        execution = CommandExecutions.objects.get(id=body["execution_id"])
        self.assertFalse(execution.sent_to_device)
        self.assertEqual(execution.mode, "dry_run")

    def test_dry_run_idempotent(self):
        template_id = self.create_template("P3_DRY_IDEM")
        first = self.dry_run(template_id).json()["execution_id"]
        second = self.dry_run(template_id).json()["execution_id"]
        self.assertEqual(first, second)
        self.assertEqual(
            CommandExecutions.objects.filter(template_version_id__template_id_id=template_id).count(), 1
        )

    def test_approve_requires_dry_run(self):
        template_id = self.create_template("P3_NO_DRY")
        response = self.approve(template_id)
        self.assertEqual(response.status_code, 400, response.content)

    def test_self_approval_allowed(self):
        # Spec point 1: the creator may approve their own version
        # (single-admin setups need no second approver).
        template_id = self.create_template("P3_SELF")
        self.assertEqual(self.dry_run(template_id).status_code, 200)
        response = Client().post(
            "/api/v1/command-templates/%d/versions/1/approve" % template_id,
            {}, content_type="application/json", **self.headers(self.creator),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["status"], "approved")

    def test_approve_success(self):
        template_id = self.create_template("P3_APPROVE")
        self.assertEqual(self.dry_run(template_id).status_code, 200)
        response = self.approve(template_id)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["status"], "approved")


class PolicyTests(BasePhase3):
    def test_create_update_toggle_delete(self):
        policy_id = self.create_policy()
        response = Client().patch(
            "/api/v1/policies/%d/update" % policy_id,
            {"quota_percent_trigger": 90, "alert_thresholds": [80, 95]},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["quota_percent_trigger"], 90)
        self.assertEqual(body["alert_thresholds"], [80, 95])
        response = Client().post(
            "/api/v1/policies/%d/toggle" % policy_id,
            {"is_active": False}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(response.json()["is_active"])
        response = Client().delete(
            "/api/v1/policies/%d/delete" % policy_id, **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)

    def test_assign_service_and_global(self):
        policy_id = self.create_policy()
        response = Client().post(
            "/api/v1/policies/%d/assign" % policy_id,
            {"scope": "user", "scope_id": self.service.id, "priority": 10},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 201, response.content)
        response = Client().post(
            "/api/v1/policies/%d/assign" % policy_id,
            {"scope": "global", "priority": 90},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(
            PolicyAssignments.objects.filter(policy_id_id=policy_id).count(), 2
        )

    def test_unassign(self):
        policy_id = self.create_policy()
        response = Client().post(
            "/api/v1/policies/%d/assign" % policy_id,
            {"scope": "global", "priority": 90},
            content_type="application/json", **self.headers(),
        )
        assignment_id = response.json()["id"]
        response = Client().delete(
            "/api/v1/policies/%d/assign/%d" % (policy_id, assignment_id), **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(PolicyAssignments.objects.filter(id=assignment_id).exists())

    def test_priority_resolution(self):
        low = self.create_policy("P3_LOW")
        high = self.create_policy("P3_HIGH")
        Client().post(
            "/api/v1/policies/%d/assign" % low,
            {"scope": "global", "priority": 80},
            content_type="application/json", **self.headers(),
        )
        Client().post(
            "/api/v1/policies/%d/assign" % high,
            {"scope": "user", "scope_id": self.service.id, "priority": 20},
            content_type="application/json", **self.headers(),
        )
        resolved = policy_resolve(self.service)
        self.assertEqual(resolved["policy_id"], high)
        self.assertEqual(resolved["scope"], "user")

    def test_link_template_version(self):
        template_id = self.approved_template("P3_POLICY_TEMPLATE")
        version = CommandTemplateVersions.objects.get(template_id_id=template_id)
        policy_id = self.create_policy(
            "P3_WITH_TEMPLATE", template_version_id=version.id
        )
        response = Client().get(
            "/api/v1/policies/%d" % policy_id, **self.headers()
        )
        self.assertEqual(response.json()["template_version_id"], version.id)

    def test_unapproved_template_rejected(self):
        template_id = self.create_template("P3_UNPUBLISHED")
        version = CommandTemplateVersions.objects.get(template_id_id=template_id)
        response = Client().post(
            "/api/v1/policies/create",
            {"name": "P3_BAD_TEMPLATE", "action": "throttle",
             "template_version_id": version.id},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_link_nfsen_source_via_services(self):
        policy_id = self.create_policy("P3_SOURCE_POLICY")
        response = Client().post(
            "/api/v1/policies/%d/nfsen-sources" % policy_id,
            {"nfsen_source_id": self.source.id, "priority": 30},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(len(response.json()["assignments"]), 1)
        response = Client().get(
            "/api/v1/nfsen-sources/%d/policies" % self.source.id, **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["policies"][0]["id"], policy_id)

    def test_nfsen_source_without_services_cannot_link(self):
        source_id = self.create_source("p3-empty-source")
        policy_id = self.create_policy("P3_EMPTY_LINK")
        response = Client().post(
            "/api/v1/policies/%d/nfsen-sources" % policy_id,
            {"nfsen_source_id": source_id},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_invalid_alert_threshold_rejected(self):
        response = Client().post(
            "/api/v1/policies/create",
            {"name": "P3_BAD_ALERT", "action": "throttle",
             "alert_thresholds": [77]},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)


class QueueTests(BasePhase3):
    def execute(self, name="P3_QUEUE"):
        template_id = self.approved_template(name)
        response = Client().post(
            "/api/v1/command-templates/%d/versions/1/execute" % template_id,
            {"device_id": self.device.id, "variables": VARIABLES},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 202, response.content)
        return response.json()

    def test_execute_is_sandbox_and_queued(self):
        body = self.execute()
        self.assertFalse(body["sent_to_device"])
        self.assertFalse(body["real_device_contacted"])
        event = queue_get(body["event_id"])
        self.assertEqual(queue_status(event), "pending")
        execution = CommandExecutions.objects.get(id=body["execution_id"])
        self.assertEqual(execution.mode, "sandbox")
        self.assertFalse(execution.sent_to_device)

    def test_unapproved_execute_rejected(self):
        template_id = self.create_template("P3_UNPUBLISHED_EXEC")
        response = Client().post(
            "/api/v1/command-templates/%d/versions/1/execute" % template_id,
            {"device_id": self.device.id, "variables": VARIABLES},
            content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_idempotency_no_duplicate(self):
        template_id = self.approved_template("P3_IDEM")

        def post():
            response = Client().post(
                "/api/v1/command-templates/%d/versions/1/execute" % template_id,
                {"device_id": self.device.id, "variables": VARIABLES},
                content_type="application/json", **self.headers(),
            )
            self.assertIn(response.status_code, (200, 202), response.content)
            return response.json()

        first = post()
        second = post()
        self.assertEqual(first["execution_id"], second["execution_id"])
        self.assertTrue(second["idempotent_replay"])
        self.assertEqual(OutboxEvents.objects.filter(
            aggregate_type="command_execution"
        ).count(), 1)

    @override_settings(DEMO_MODE=True)
    def test_dispatch_dry_run_and_success(self):
        body = self.execute("P3_DISPATCH")
        processed, recovered = dispatch_due()
        self.assertEqual(len(processed), 1)
        event = queue_get(body["event_id"])
        self.assertEqual(queue_status(event), "success")
        self.assertEqual(CommandExecutions.objects.get(
            id=body["execution_id"]).status, "succeeded")

    @override_settings(DEMO_MODE=True)
    def test_retry_after_failure(self):
        body = self.execute("P3_RETRY")
        event = queue_get(body["event_id"])
        queue_fail(event, "mock ssh drop")
        self.assertEqual(queue_status(event), "retry")
        self.assertEqual(int(event.attempts), 1)
        response = Client().post(
            "/api/v1/command-queue/%d/retry" % event.id,
            {}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(queue_status(queue_get(event.id)), "pending")
        dispatch_due()
        self.assertEqual(queue_status(queue_get(event.id)), "success")

    @override_settings(DEMO_MODE=True)
    def test_dead_after_six_failures(self):
        body = self.execute("P3_DEAD")
        event = queue_get(body["event_id"])
        for _ in range(6):
            queue_fail(event, "mock ssh unreachable")
        self.assertEqual(event.status, "dead")
        self.assertEqual(int(event.attempts), 6)
        response = Client().post(
            "/api/v1/command-queue/%d/retry" % event.id,
            {}, content_type="application/json", **self.headers(),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(queue_status(queue_get(event.id)), "pending")

    @override_settings(DEMO_MODE=True)
    def test_crash_recovery_of_stale_lease(self):
        body = self.execute("P3_CRASH")
        event = queue_get(body["event_id"])
        event.status = "running"
        event.lease_until = timezone.now() - timedelta(seconds=5)
        event.save(update_fields=["status", "lease_until"])
        processed, recovered = dispatch_due()
        self.assertEqual(len(recovered), 1)
        self.assertEqual(len(processed), 1)
        self.assertEqual(queue_status(queue_get(event.id)), "success")

    @override_settings(DEMO_MODE=True)
    def test_status_filter_and_no_duplicate_dispatch(self):
        self.execute("P3_FILTER")
        dispatch_due()
        dispatch_due()
        self.assertEqual(len(queue_list("success")), 1)
        self.assertEqual(len(queue_list("pending")), 0)

    def test_dispatch_skipped_in_production(self):
        # DEMO_MODE off (the default): the mock executor must never
        # mark a sandbox execution "succeeded" (user, 2026-12-07).
        body = self.execute("P3_PROD")
        processed, _recovered = dispatch_due()
        self.assertEqual(processed, [])
        self.assertEqual(queue_status(queue_get(body["event_id"])), "pending")
        self.assertEqual(CommandExecutions.objects.get(
            id=body["execution_id"]).status, "pending")


class LogTests(BasePhase3):
    def test_audit_logs_searchable_and_secret_free(self):
        template_id = self.create_template("P3_AUDIT")
        response = Client().get(
            "/api/v1/audit-logs?action=template.created", **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        rows = response.json()["logs"]
        self.assertGreaterEqual(len(rows), 1)
        self.assertTrue(all("password" not in str(row).lower() for row in rows))

    def test_system_logs_searchable(self):
        self.create_source("p3-log-source")
        response = Client().get(
            "/api/v1/system-logs?component=api", **self.headers()
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertGreaterEqual(len(response.json()["logs"]), 1)

    def test_mask_secrets_never_leaks(self):
        text = "api_key=SUPERSECRET123 password=hunter2"
        masked = mask_secrets(text)
        self.assertNotIn("SUPERSECRET123", masked)
        self.assertNotIn("hunter2", masked)


class PermissionTests(BasePhase3):
    def test_unauthenticated_denied(self):
        response = Client().get("/api/v1/nfsen-sources")
        self.assertEqual(response.status_code, 403, response.content)

    def test_missing_permission_denied(self):
        limited = make_admin("p3limited", "p3limited@autods.test", self.password)
        role, _ = Roles.objects.get_or_create(
            code="p3_reader", defaults={"name_en": "p3 reader"}
        )
        AdminRoles.objects.create(admin_id=limited, role_id=role)
        response = Client().get(
            "/api/v1/policies", **{"HTTP_AUTHORIZATION": "Bearer " + self.token(limited)}
        )
        self.assertEqual(response.status_code, 403, response.content)
