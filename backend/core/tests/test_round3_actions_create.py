"""Round 3 items 3 + 8 (backend): action create endpoints as the new
DeviceActionsPage modals call them — POST /policies/create and
POST /command-templates/create, valid + invalid input.

No backend change was needed: both endpoints already accept the exact
payloads the frontend sends. These tests pin that wiring so a future
serializer change cannot silently break the create modals.
"""
from core.tests.helpers import (
    auth_client,
    ensure_test_env,
    make_admin,
    super_admin_with_perms,
)
from core.rate_limit import reset_rate_limits

ensure_test_env()

from django.test import TestCase


class ActionCreateTests(TestCase):

    def setUp(self):
        reset_rate_limits()
        self.client = auth_client("r3cadmin")

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("r3cadmin")
        super_admin_with_perms(cls.admin, [
            "policies.read", "policies.write",
            "templates.read", "templates.write",
        ])

    # ------------------------------------------------------------ policies --

    def test_create_policy_with_frontend_payload(self):
        """The policy modal posts {name, action, quota_percent_trigger,
        is_active}: 201, and the new policy shows in GET /policies."""
        response = self.client.post(
            "/api/v1/policies/create",
            {"name": "R3C-Quota-90", "action": "block_internet",
             "quota_percent_trigger": 90, "is_active": True},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(body["name"], "R3C-Quota-90")
        self.assertEqual(body["action"], "block_internet")
        self.assertEqual(body["quota_percent_trigger"], 90)
        self.assertTrue(body["is_active"])
        listing = self.client.get("/api/v1/policies")
        self.assertEqual(listing.status_code, 200, listing.content)
        self.assertTrue(any(
            p["name"] == "R3C-Quota-90"
            for p in listing.json()["policies"]
        ))

    def test_create_policy_defaults_trigger_and_active(self):
        """Only name + action: trigger defaults to 100, active to True."""
        response = self.client.post(
            "/api/v1/policies/create",
            {"name": "R3C-Default", "action": "throttle"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["quota_percent_trigger"], 100)
        self.assertTrue(response.json()["is_active"])

    def test_create_policy_rejects_template_action(self):
        """'suspend' is a template action, not a policy action
        (POLICY_ACTIONS = throttle / block_internet /
        shutdown_interface / custom): the modal only offers the valid
        four, and the backend rejects anything else."""
        response = self.client.post(
            "/api/v1/policies/create",
            {"name": "R3C-Bad-Action", "action": "suspend",
             "quota_percent_trigger": 80},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_create_policy_rejects_out_of_range_trigger(self):
        for trigger in (0, 101):
            response = self.client.post(
                "/api/v1/policies/create",
                {"name": "R3C-Bad-Trigger", "action": "throttle",
                 "quota_percent_trigger": trigger},
                content_type="application/json",
            )
            self.assertEqual(response.status_code, 400, response.content)

    def test_create_policy_rejects_missing_name(self):
        response = self.client.post(
            "/api/v1/policies/create",
            {"action": "throttle", "quota_percent_trigger": 80},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400, response.content)

    # ----------------------------------------------------------- templates --

    def test_create_template_with_frontend_payload(self):
        """The template modal posts {name, purpose, device_model, action,
        body}: 201, and the new template shows in GET /command-templates."""
        response = self.client.post(
            "/api/v1/command-templates/create",
            {"name": "R3C-NEW", "purpose": "round 3 lab suspend",
             "device_model": "cisco_ios", "action": "suspend",
             "body": "configure terminal\ninterface {interface}\n"
                     "shutdown\nexit\nend\nwrite memory"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(body["name"], "R3C-NEW")
        self.assertEqual(body["action"], "suspend")
        listing = self.client.get("/api/v1/command-templates")
        self.assertEqual(listing.status_code, 200, listing.content)
        self.assertTrue(any(
            t["name"] == "R3C-NEW"
            for t in listing.json()["templates"]
        ))

    def test_create_template_rejects_missing_purpose(self):
        response = self.client.post(
            "/api/v1/command-templates/create",
            {"name": "R3C-NO-PURPOSE", "device_model": "cisco_ios",
             "action": "notify", "body": "echo hi"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_create_template_rejects_non_cisco_body(self):
        """A shell-style body (like the demo mock's tc commands) is
        rejected by the real backend: a template body must end with
        'end' then 'write memory' (rule D-09)."""
        response = self.client.post(
            "/api/v1/command-templates/create",
            {"name": "R3C-TC", "purpose": "tc style body",
             "device_model": "cisco_ios", "action": "suspend",
             "body": "tc qdisc add dev {iface} root netem loss 100%"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_create_template_rejects_bad_name(self):
        for name in ("1R3C", "R3C BAD", "x"):
            response = self.client.post(
                "/api/v1/command-templates/create",
                {"name": name, "purpose": "bad name",
                 "device_model": "cisco_ios", "action": "notify",
                 "body": "echo hi"},
                content_type="application/json",
            )
            self.assertEqual(response.status_code, 400, response.content)
