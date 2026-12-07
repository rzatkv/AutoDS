"""Round tests — email/site settings, service groups, policy steps,
routers, customers, identifier-only create, WHMCS SSO, identifier-only
WHMCS create (docs: 2026-11-29 round brief).

No test contacts NfSen, a device, WHMCS, or any real SMTP server: mail
goes through Django's locmem backend via override_settings, and the
SMTP-failure test points at a closed localhost port.

Test-env note: this module follows the repo's patched test-header pattern
(env-based DB config, repo-relative paths from ``__file__``): the DB password
comes from ``AUTODS_DB_PASSWORD`` first, then the lab secrets file
(``database/.secrets/autods_dev.env`` in the repo or ``/app``).
"""
import base64
import hashlib
import hmac as hmac_mod
import json
import os
import socket
import sys
import time
import uuid
from datetime import date, datetime, timezone as dt_timezone

from core.tests.helpers import ensure_test_env, solve_captcha, uuid_str  # noqa: E402

ensure_test_env()

from django.core import mail
from django.test import Client, TestCase, override_settings
from core.rate_limit import reset_rate_limits

from core.crypto import decrypt, encrypt
from core.models import Admin, EmailSettings, SiteSettings
from core.models_generated import (
    AdminRoles,
    ApiKeys,
    CommandTemplates,
    CommandTemplateVersions,
    Customers,
    Devices,
    NetworkPolicies,
    NfsenSources,
    Permissions,
    PolicyAssignments,
    RolePermissions,
    Roles,
    Services,
    TrafficMonthlyUsage,
    TrafficPeriodUsage,
)

PERMS = (
    "services.read", "services.write", "nfsen.read", "nfsen.write",
    "policies.read", "policies.write", "settings.manage", "usage.read",
)
PERIOD_START = datetime(2026, 11, 1, tzinfo=dt_timezone.utc)
PERIOD_END = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)


def make_admin(username, password="Check-It-99"):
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


def login_json(username, password="Check-It-99"):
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


class BaseRound(TestCase):

    def setUp(self):
        reset_rate_limits()
        self.password = "Check-It-99"

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("roundadmin")
        role = Roles.objects.get_or_create(code="super_admin", defaults={"name_en": "super admin"})[0]
        role.name_fa = role.name_fa or "مدیر کل"
        role.save(update_fields=["name_fa"])
        grant_all(role)
        AdminRoles.objects.create(admin_id=cls.admin, role_id=role)
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="round-src", collector_host="127.0.0.1",
            flow_version="v9", data_root="/tmp/round-mock", sampling_rate=1, is_active=True,
        )
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=810001,
            customer_type="unknown", display_name="Round Customer",
            email="round@example.test",
        )

    def headers(self):
        response = login_json(self.admin.username, self.password)
        self.assertEqual(response.status_code, 200, response.content)
        return {"HTTP_AUTHORIZATION": "Bearer " + response.json()["token"]}

    def make_service(self, whmcs_id, customer=None, status="active", quota=1000, used=300):
        svc = Services.objects.create(
            uuid=uuid.uuid4().bytes,
            public_id="ADS-SRV-2026-%06d" % whmcs_id,
            whmcs_service_id=whmcs_id, customer_id=customer or self.customer,
            nfsen_source_id=self.source, package="lab", status=status,
            monthly_quota_bytes=quota,
            billing_cycle="monthly",
            period_start=PERIOD_START, period_end=PERIOD_END,
            next_due_date=date(2026, 12, 1),
        )
        TrafficPeriodUsage.objects.create(
            service_id=svc, period_start=PERIOD_START, period_end=PERIOD_END,
            quota_bytes=quota, used_bytes=used, adjust_bytes=0,
        )
        return svc

    def make_policy(self, name, action="throttle"):
        return NetworkPolicies.objects.create(
            name=name, action=action, quota_percent_trigger=100, is_active=True,
        )


# ---------------------------------------------------------------- settings --

class EmailSettingsTests(BaseRound):

    def test_get_empty_is_unconfigured_and_password_never_returned(self):
        response = self.client.get("/api/v1/settings/email", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertFalse(data["configured"])
        self.assertFalse(data["smtp_password_set"])
        self.assertNotIn("smtp_password", data)
        self.assertNotIn("smtp_password_enc", data)

    def test_put_valid_stores_encrypted_password_and_get_stays_masked(self):
        response = self.client.put(
            "/api/v1/settings/email/update",
            {"smtp_host": "smtp.example.test", "smtp_port": 587,
             "smtp_username": "mailer", "smtp_password": "s3cret-value",
             "from_address": "noreply@example.test", "from_name": "AutoDS",
             "use_tls": True, "use_ssl": False, "timeout_seconds": 30},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertTrue(data["configured"])
        self.assertTrue(data["smtp_password_set"])
        self.assertNotIn("smtp_password", data)
        cfg = EmailSettings.objects.get(id=1)
        self.assertEqual(decrypt(bytes(cfg.smtp_password_enc)).decode(), "s3cret-value")
        again = self.client.get("/api/v1/settings/email", **self.headers())
        self.assertNotIn("s3cret-value", again.content.decode())

    def test_put_without_password_keeps_stored_password(self):
        self.client.put(
            "/api/v1/settings/email/update",
            {"smtp_host": "smtp.example.test", "from_address": "noreply@example.test",
             "smtp_password": "keep-me"},
            content_type="application/json", **self.headers())
        self.client.put(
            "/api/v1/settings/email/update",
            {"smtp_host": "smtp2.example.test", "from_address": "noreply@example.test"},
            content_type="application/json", **self.headers())
        cfg = EmailSettings.objects.get(id=1)
        self.assertEqual(decrypt(bytes(cfg.smtp_password_enc)).decode(), "keep-me")
        self.assertEqual(cfg.smtp_host, "smtp2.example.test")

    def test_put_rejects_tls_and_ssl_together(self):
        response = self.client.put(
            "/api/v1/settings/email/update",
            {"smtp_host": "smtp.example.test", "from_address": "noreply@example.test",
             "use_tls": True, "use_ssl": True},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_put_rejects_host_without_from_address(self):
        response = self.client.put(
            "/api/v1/settings/email/update",
            {"smtp_host": "smtp.example.test"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_put_rejects_bad_from_address_and_port(self):
        for body in (
            {"smtp_host": "smtp.example.test", "from_address": "not-an-email"},
            {"smtp_host": "smtp.example.test", "from_address": "a@example.test",
             "smtp_port": 70000},
        ):
            response = self.client.put(
                "/api/v1/settings/email/update", body,
                content_type="application/json", **self.headers())
            self.assertEqual(response.status_code, 400, response.content)

    def test_anonymous_is_403_and_unprivileged_is_403(self):
        # Plain with_perm answers 403 for anonymous (the codebase's
        # established behaviour for these views; see test_auth_api).
        response = self.client.get("/api/v1/settings/email")
        self.assertEqual(response.status_code, 403)
        viewer = make_admin("roundviewer")
        role = Roles.objects.get_or_create(
            code="viewer",
            defaults={"name_en": "viewer", "name_fa": "بیننده"})[0]
        AdminRoles.objects.create(admin_id=viewer, role_id=role)
        login = login_json("roundviewer")
        self.assertEqual(login.status_code, 200, login.content)
        headers = {"HTTP_AUTHORIZATION": "Bearer " + login.json()["token"]}
        response = self.client.get("/api/v1/settings/email", **headers)
        self.assertEqual(response.status_code, 403, response.content)

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_test_endpoint_sends_when_configured(self):
        self.client.put(
            "/api/v1/settings/email/update",
            {"smtp_host": "smtp.example.test", "smtp_port": 587,
             "from_address": "noreply@example.test"},
            content_type="application/json", **self.headers())
        response = self.client.post(
            "/api/v1/settings/email/test", {"to": "admin@example.test"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["status"], "sent")
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, ["admin@example.test"])
        self.assertNotIn("s3cret", mail.outbox[0].body)

    def test_test_endpoint_400_when_unconfigured(self):
        response = self.client.post(
            "/api/v1/settings/email/test", {"to": "admin@example.test"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)

    def test_test_endpoint_502_on_smtp_failure(self):
        # Closed localhost port: connection refused immediately, no network.
        # The test runner forces EMAIL_BACKEND to locmem, so force the real
        # SMTP backend for this one call (otherwise the failure path is
        # untestable through the view).
        from unittest import mock

        from django.core import mail as djmail

        real_get_connection = djmail.get_connection

        def smtp_get_connection(*args, **kwargs):
            kwargs["backend"] = "django.core.mail.backends.smtp.EmailBackend"
            return real_get_connection(*args, **kwargs)

        self.client.put(
            "/api/v1/settings/email/update",
            {"smtp_host": "127.0.0.1", "smtp_port": 1, "timeout_seconds": 5,
             "from_address": "noreply@example.test"},
            content_type="application/json", **self.headers())
        with mock.patch("core.services_round.get_connection", smtp_get_connection):
            response = self.client.post(
                "/api/v1/settings/email/test", {"to": "admin@example.test"},
                content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 502, response.content)
        self.assertIn("detail", response.json())


class SiteSettingsTests(BaseRound):

    def test_put_normalises_trailing_slash(self):
        response = self.client.put(
            "/api/v1/settings/site/update",
            {"panel_domain": "https://panel.example.test/"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["panel_domain"], "https://panel.example.test")
        cfg = SiteSettings.objects.get(id=1)
        self.assertEqual(cfg.panel_domain, "https://panel.example.test")

    def test_put_rejects_bad_domains(self):
        for bad in ("panel.example.test", "ftp://panel.example.test",
                    "https://user:pass@panel.example.test",
                    "https://panel.example.test/?x=1",
                    "https://panel.example.test/#frag"):
            response = self.client.put(
                "/api/v1/settings/site/update", {"panel_domain": bad},
                content_type="application/json", **self.headers())
            self.assertEqual(response.status_code, 400, response.content)

    def test_put_empty_clears_domain(self):
        self.client.put(
            "/api/v1/settings/site/update",
            {"panel_domain": "https://panel.example.test"},
            content_type="application/json", **self.headers())
        response = self.client.put(
            "/api/v1/settings/site/update", {"panel_domain": ""},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["panel_domain"], "")

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_reset_link_uses_configured_domain(self):
        self.client.put(
            "/api/v1/settings/site/update",
            {"panel_domain": "https://panel.example.test"},
            content_type="application/json", **self.headers())
        self.client.put(
            "/api/v1/settings/email/update",
            {"smtp_host": "smtp.example.test", "from_address": "noreply@example.test"},
            content_type="application/json", **self.headers())
        response = self.client.post(
            "/api/v1/auth/password/forgot",
            {"email": "roundadmin@autods.test"},
            content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn(
            "https://panel.example.test/#/reset-password?token=",
            mail.outbox[0].body)

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_reset_without_smtp_sends_nothing_but_stays_200(self):
        response = self.client.post(
            "/api/v1/auth/password/forgot",
            {"email": "roundadmin@autods.test"},
            content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(len(mail.outbox), 0)

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_reset_unknown_email_sends_nothing(self):
        self.client.put(
            "/api/v1/settings/email/update",
            {"smtp_host": "smtp.example.test", "from_address": "noreply@example.test"},
            content_type="application/json", **self.headers())
        response = self.client.post(
            "/api/v1/auth/password/forgot",
            {"email": "nobody@example.test"},
            content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(len(mail.outbox), 0)

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_reset_link_falls_back_to_request_host_when_unset(self):
        self.client.put(
            "/api/v1/settings/email/update",
            {"smtp_host": "smtp.example.test", "from_address": "noreply@example.test"},
            content_type="application/json", **self.headers())
        response = self.client.post(
            "/api/v1/auth/password/forgot",
            {"email": "roundadmin@autods.test"},
            content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("/#/reset-password?token=", mail.outbox[0].body)
        self.assertIn("http://testserver", mail.outbox[0].body)


class GeneralSettingsTests(BaseRound):
    """General tab (GET/POST /settings): the bare settings path the
    SettingsPage General tab calls (2026-12-07)."""

    def test_get_returns_defaults_when_never_saved(self):
        response = self.client.get("/api/v1/settings", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["site_name"], "AutoDS")
        self.assertEqual(response.json()["default_quota_gb"], 1024)
        self.assertEqual(response.json()["language"], "fa")

    def test_post_persists_and_get_reads_back(self):
        response = self.client.post(
            "/api/v1/settings", {"site_name": "Panel X"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["site_name"], "Panel X")
        again = self.client.get("/api/v1/settings", **self.headers())
        self.assertEqual(again.json()["site_name"], "Panel X")
        # Untouched fields keep their defaults.
        self.assertEqual(again.json()["default_quota_gb"], 1024)

    def test_post_rejects_bad_values(self):
        response = self.client.post(
            "/api/v1/settings", {"default_quota_gb": -1},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 400, response.content)


# ------------------------------------------------------------------- groups --

class ServiceGroupTests(BaseRound):

    def test_create_list_and_duplicate_name(self):
        response = self.client.post(
            "/api/v1/service-groups/create",
            {"name": "Gold", "description": "top tier"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["name"], "Gold")
        dup = self.client.post(
            "/api/v1/service-groups/create", {"name": "Gold"},
            content_type="application/json", **self.headers())
        self.assertEqual(dup.status_code, 409, dup.content)
        listing = self.client.get("/api/v1/service-groups", **self.headers())
        self.assertEqual(listing.status_code, 200, listing.content)
        self.assertEqual([g["name"] for g in listing.json()["groups"]], ["Gold"])

    def test_member_moves_between_groups(self):
        svc = self.make_service(810101)
        gold = self.client.post(
            "/api/v1/service-groups/create", {"name": "Gold"},
            content_type="application/json", **self.headers()).json()
        silver = self.client.post(
            "/api/v1/service-groups/create", {"name": "Silver"},
            content_type="application/json", **self.headers()).json()
        add = self.client.post(
            "/api/v1/service-groups/%d/members" % gold["id"],
            {"service_id": uuid_str(svc.uuid)},
            content_type="application/json", **self.headers())
        self.assertEqual(add.status_code, 200, add.content)
        self.assertEqual(add.json()["member_count"], 1)
        move = self.client.post(
            "/api/v1/service-groups/%d/members" % silver["id"],
            {"service_id": uuid_str(svc.uuid)},
            content_type="application/json", **self.headers())
        self.assertEqual(move.status_code, 200, move.content)
        gold_after = self.client.get(
            "/api/v1/service-groups/%d" % gold["id"], **self.headers()).json()["group"]
        self.assertEqual(gold_after["member_count"], 0)
        silver_after = self.client.get(
            "/api/v1/service-groups/%d" % silver["id"], **self.headers()).json()["group"]
        self.assertEqual(silver_after["member_count"], 1)

    def test_remove_non_member_is_404_and_terminated_cannot_join(self):
        svc = self.make_service(810102, status="terminated")
        group = self.client.post(
            "/api/v1/service-groups/create", {"name": "Gold"},
            content_type="application/json", **self.headers()).json()
        add = self.client.post(
            "/api/v1/service-groups/%d/members" % group["id"],
            {"service_id": uuid_str(svc.uuid)},
            content_type="application/json", **self.headers())
        self.assertEqual(add.status_code, 422, add.content)
        live = self.make_service(810103)
        remove = self.client.delete(
            "/api/v1/service-groups/%d/members/%s" % (group["id"], uuid_str(live.uuid)),
            **self.headers())
        self.assertEqual(remove.status_code, 404, remove.content)

    def test_update_default_policy_and_delete(self):
        policy = self.make_policy("Quota-100", action="custom")
        group = self.client.post(
            "/api/v1/service-groups/create", {"name": "Gold"},
            content_type="application/json", **self.headers()).json()
        updated = self.client.patch(
            "/api/v1/service-groups/%d/update" % group["id"],
            {"default_policy_id": policy.id},
            content_type="application/json", **self.headers())
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertEqual(updated.json()["default_policy_id"], policy.id)
        self.assertEqual(updated.json()["default_policy_name"], "Quota-100")
        deleted = self.client.delete(
            "/api/v1/service-groups/%d/delete" % group["id"], **self.headers())
        self.assertEqual(deleted.status_code, 200, deleted.content)
        gone = self.client.get(
            "/api/v1/service-groups/%d" % group["id"], **self.headers())
        self.assertEqual(gone.status_code, 404, gone.content)

    def test_effective_action_precedence(self):
        svc = self.make_service(810104)
        url = "/api/v1/services/%s/effective-action" % uuid_str(svc.uuid)
        self.assertEqual(
            self.client.get(url, **self.headers()).json()["level"], "none")
        # Level 3: inherited global policy.
        global_policy = self.make_policy("Global-100", action="throttle")
        PolicyAssignments.objects.create(
            policy_id=global_policy, scope="global", scope_id=None, priority=50)
        got = self.client.get(url, **self.headers()).json()
        self.assertEqual(got["level"], "inherited")
        self.assertEqual(got["policy"]["name"], "Global-100")
        # Level 2: group default beats the inherited policy.
        group_policy = self.make_policy("Group-100", action="custom")
        group = self.client.post(
            "/api/v1/service-groups/create",
            {"name": "Gold", "default_policy_id": group_policy.id},
            content_type="application/json", **self.headers()).json()
        self.client.post(
            "/api/v1/service-groups/%d/members" % group["id"],
            {"service_id": uuid_str(svc.uuid)},
            content_type="application/json", **self.headers())
        got = self.client.get(url, **self.headers()).json()
        self.assertEqual(got["level"], "group")
        self.assertEqual(got["policy"]["name"], "Group-100")
        self.assertEqual(got["group"]["name"], "Gold")
        # Level 1: the service's own action beats the group action.
        own_policy = self.make_policy("Own-100", action="throttle")
        PolicyAssignments.objects.create(
            policy_id=own_policy, scope="user", scope_id=svc.id, priority=50)
        got = self.client.get(url, **self.headers()).json()
        self.assertEqual(got["level"], "service")
        self.assertEqual(got["policy"]["name"], "Own-100")

    def test_effective_action_includes_ordered_steps(self):
        svc = self.make_service(810105)
        policy = self.make_policy("Steps-100", action="throttle")
        PolicyAssignments.objects.create(
            policy_id=policy, scope="user", scope_id=svc.id, priority=50)
        for kind, extra in (("notify", {"channel": "email"}),
                            ("throttle", {}), ("suspend", {})):
            body = {"kind": kind}
            body.update(extra)
            created = self.client.post(
                "/api/v1/policies/%d/steps/create" % policy.id, body,
                content_type="application/json", **self.headers())
            self.assertEqual(created.status_code, 201, created.content)
        url = "/api/v1/services/%s/effective-action" % uuid_str(svc.uuid)
        got = self.client.get(url, **self.headers()).json()
        self.assertEqual(
            [s["kind"] for s in got["steps"]], ["notify", "throttle", "suspend"])
        self.assertEqual(got["steps"][0]["channel"], "email")


class PolicyStepTests(BaseRound):

    def setUp(self):
        super().setUp()
        self.policy = self.make_policy("Steps-Policy")

    def test_shell_requires_template_and_notify_requires_channel(self):
        for body in ({"kind": "shell"},
                     {"kind": "notify"},
                     {"kind": "suspend", "channel": "email"},
                     {"kind": "throttle", "template_version_id": 1}):
            response = self.client.post(
                "/api/v1/policies/%d/steps/create" % self.policy.id, body,
                content_type="application/json", **self.headers())
            self.assertEqual(response.status_code, 400, response.content)

    def test_create_list_update_delete(self):
        template = CommandTemplates.objects.create(
            uuid=uuid.uuid4().bytes, name="ROUND-SUSPEND", purpose="round test",
            device_type="cisco_ios", is_active=True)
        version = CommandTemplateVersions.objects.create(
            template_id=template, version=1, body="shutdown {{service_id}}",
            body_sha256="0" * 64, variables_json=["service_id"],
            status="approved")
        created = self.client.post(
            "/api/v1/policies/%d/steps/create" % self.policy.id,
            {"kind": "shell", "template_version_id": version.id,
             "params": {"interface": "Gi0/1"}},
            content_type="application/json", **self.headers())
        self.assertEqual(created.status_code, 201, created.content)
        self.assertEqual(created.json()["step_order"], 1)
        listed = self.client.get(
            "/api/v1/policies/%d/steps" % self.policy.id, **self.headers())
        self.assertEqual(len(listed.json()["steps"]), 1)
        # Changing the kind to notify clears the template and requires a channel.
        updated = self.client.patch(
            "/api/v1/policies/%d/steps/%d" % (self.policy.id, created.json()["id"]),
            {"kind": "notify", "channel": "telegram"},
            content_type="application/json", **self.headers())
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertIsNone(updated.json()["template_version_id"])
        self.assertEqual(updated.json()["channel"], "telegram")
        deleted = self.client.delete(
            "/api/v1/policies/%d/steps/%d/delete" % (self.policy.id, created.json()["id"]),
            **self.headers())
        self.assertEqual(deleted.status_code, 200, deleted.content)


# ------------------------------------------------------------------ routers --

class RouterTests(BaseRound):

    def test_create_router_with_profile_and_list(self):
        response = self.client.post(
            "/api/v1/devices/create",
            {"name": "rtr-01", "mgmt_ip": "10.200.0.11", "mgmt_port": 22,
             "ios_version": "15.2", "model": "Cisco ISR 4451",
             "netflow_version": "v9", "export_destination": "10.200.0.20:2055",
             "sampling_rate": 100, "ssh_username_ref": "vault:netflow-ssh",
             "ssh_key_ref": "vault:netflow-key"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()
        self.assertEqual(data["device_type"], "cisco_ios")
        self.assertEqual(data["router_profile"]["model"], "Cisco ISR 4451")
        self.assertEqual(data["router_profile"]["export_destination"], "10.200.0.20:2055")
        self.assertTrue(data["credential_set"] is False)
        dup = self.client.post(
            "/api/v1/devices/create",
            {"name": "rtr-01", "mgmt_ip": "10.200.0.12"},
            content_type="application/json", **self.headers())
        self.assertEqual(dup.status_code, 409, dup.content)
        listing = self.client.get("/api/v1/devices/routers", **self.headers())
        self.assertEqual(listing.status_code, 200, listing.content)
        self.assertEqual(len(listing.json()["routers"]), 1)
        combined = self.client.get("/api/v1/sources", **self.headers())
        self.assertEqual(combined.status_code, 200, combined.content)
        self.assertEqual(len(combined.json()["nfsen_sources"]), 1)
        self.assertEqual(len(combined.json()["routers"]), 1)

    def test_device_role_dropdown_roundtrip(self):
        # Role (user, 2026-12-01): a device is created with a role
        # picked from a dropdown (router/switch/firewall/ilo/monitor).
        # The role is its own column — device_type stays the OS family
        # ('cisco_ios') the command templates match on.
        created = self.client.post(
            "/api/v1/devices/create",
            {"name": "fw-01", "mgmt_ip": "10.200.0.14", "role": "firewall"},
            content_type="application/json", **self.headers())
        self.assertEqual(created.status_code, 201, created.content)
        self.assertEqual(created.json()["role"], "firewall")
        self.assertEqual(created.json()["device_type"], "cisco_ios")
        defaulted = self.client.post(
            "/api/v1/devices/create",
            {"name": "rtr-09", "mgmt_ip": "10.200.0.19"},
            content_type="application/json", **self.headers())
        self.assertEqual(defaulted.status_code, 201, defaulted.content)
        self.assertEqual(defaulted.json()["role"], "router")
        bad = self.client.post(
            "/api/v1/devices/create",
            {"name": "bad-01", "mgmt_ip": "10.200.0.21", "role": "toaster"},
            content_type="application/json", **self.headers())
        self.assertEqual(bad.status_code, 400, bad.content)
        updated = self.client.put(
            "/api/v1/devices/%s" % created.json()["id"],
            {"role": "switch"},
            content_type="application/json", **self.headers())
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertEqual(updated.json()["role"], "switch")
        self.assertEqual(updated.json()["device_type"], "cisco_ios")

    def test_device_update_rejects_non_cisco_device_type(self):
        # Round 17: device_type is the OS family and the system supports
        # exactly one — 'cisco_ios' (DDL ck_devices_type, docs/06).
        # The update serializer used to be a plain CharField, so PUT
        # accepted ANY string and stored it verbatim — a role value
        # ("switch") or another vendor ("juniper") silently broke
        # template matching for the edited device (templates match on
        # device_type) and router-profile creation afterwards.
        created = self.client.post(
            "/api/v1/devices/create",
            {"name": "rtr-dt", "mgmt_ip": "10.200.0.22"},
            content_type="application/json", **self.headers())
        self.assertEqual(created.status_code, 201, created.content)
        device_id = created.json()["id"]
        for bad in ("switch", "router", "juniper", "arista_eos"):
            rejected = self.client.put(
                "/api/v1/devices/%s" % device_id,
                {"device_type": bad},
                content_type="application/json", **self.headers())
            self.assertEqual(rejected.status_code, 400, (bad, rejected.content))
        # The stored value is untouched by the rejected updates.
        fetched = self.client.get(
            "/api/v1/devices/%s" % device_id, **self.headers())
        self.assertEqual(fetched.status_code, 200, fetched.content)
        self.assertEqual(fetched.json()["device_type"], "cisco_ios")
        # The one supported value is still accepted.
        ok = self.client.put(
            "/api/v1/devices/%s" % device_id,
            {"device_type": "cisco_ios"},
            content_type="application/json", **self.headers())
        self.assertEqual(ok.status_code, 200, ok.content)
        self.assertEqual(ok.json()["device_type"], "cisco_ios")

    def test_create_router_rejects_bad_ip_and_destination(self):
        bad_ip = self.client.post(
            "/api/v1/devices/create",
            {"name": "rtr-bad", "mgmt_ip": "not-an-ip"},
            content_type="application/json", **self.headers())
        self.assertEqual(bad_ip.status_code, 400, bad_ip.content)
        bad_dest = self.client.post(
            "/api/v1/devices/create",
            {"name": "rtr-bad2", "mgmt_ip": "10.200.0.11",
             "export_destination": "10.200.0.20:70000"},
            content_type="application/json", **self.headers())
        self.assertEqual(bad_dest.status_code, 400, bad_dest.content)

    def test_router_profile_update(self):
        created = self.client.post(
            "/api/v1/devices/create",
            {"name": "rtr-02", "mgmt_ip": "10.200.0.12"},
            content_type="application/json", **self.headers()).json()
        updated = self.client.put(
            "/api/v1/devices/%s/router-profile" % created["id"],
            {"model": "Cisco 7606", "netflow_version": "ipfix",
             "export_destination": "10.200.0.21:2055", "sampling_rate": 10},
            content_type="application/json", **self.headers())
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertEqual(updated.json()["model"], "Cisco 7606")
        self.assertEqual(updated.json()["netflow_version"], "ipfix")
        missing = self.client.put(
            "/api/v1/devices/%s/router-profile" % uuid_str(uuid.uuid4().bytes),
            {"model": "x"}, content_type="application/json", **self.headers())
        self.assertEqual(missing.status_code, 404, missing.content)


# ---------------------------------------------------------------- customers --

class CustomerTests(BaseRound):

    def test_list_aggregates_services_and_usage(self):
        self.make_service(810201, quota=1000, used=300)
        self.make_service(810202, quota=2000, used=500)
        response = self.client.get("/api/v1/customers", **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        rows = response.json()["customers"]
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row["whmcs_client_id"], 810001)
        self.assertEqual(row["service_count"], 2)
        self.assertEqual(row["total_quota_bytes"], 3000)
        self.assertEqual(row["used_bytes"], 800)
        self.assertEqual(row["used_percent"], 26.7)

    def test_detail_includes_services_with_usage_and_group(self):
        svc = self.make_service(810203, quota=1000, used=250)
        group = self.client.post(
            "/api/v1/service-groups/create", {"name": "Gold"},
            content_type="application/json", **self.headers()).json()
        self.client.post(
            "/api/v1/service-groups/%d/members" % group["id"],
            {"service_id": uuid_str(svc.uuid)},
            content_type="application/json", **self.headers())
        response = self.client.get(
            "/api/v1/customers/%d" % self.customer.id, **self.headers())
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["customer"]
        self.assertEqual(len(data["services"]), 1)
        item = data["services"][0]
        self.assertEqual(item["public_id"], svc.public_id)
        self.assertEqual(item["used_bytes"], 250)
        self.assertEqual(item["used_percent"], 25.0)
        self.assertEqual(item["service_group"], "Gold")

    def test_customers_are_read_only(self):
        # Superseded by the 2026-11-30 round 3 (§3): customers are now
        # manually addable/editable/deletable (delete via popup
        # confirmation). The unknown-id 404 still holds.
        response = self.client.post(
            "/api/v1/customers", {"full_name": "Manual"},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 201, response.content)
        response = self.client.get("/api/v1/customers/999999", **self.headers())
        self.assertEqual(response.status_code, 404, response.content)


# ------------------------------------------------------- identifier create --

class IdentifierCreateTests(BaseRound):

    def test_identifier_only_create(self):
        response = self.client.post(
            "/api/v1/services/identifier",
            {"whmcs_service_id": 810301, "whmcs_client_id": 810001},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()
        self.assertEqual(data["status"], "pending")
        self.assertEqual(data["package"], "unassigned")
        self.assertEqual(data["monthly_quota_bytes"], 1)
        self.assertEqual(data["interfaces"], [])
        self.assertEqual(data["ip_ranges"], [])
        self.assertTrue(data["public_id"].startswith("ADS-SRV-"))

    def test_identifier_duplicate_is_409(self):
        body = {"whmcs_service_id": 810302, "whmcs_client_id": 810001}
        first = self.client.post(
            "/api/v1/services/identifier", body,
            content_type="application/json", **self.headers())
        self.assertEqual(first.status_code, 201, first.content)
        second = self.client.post(
            "/api/v1/services/identifier", body,
            content_type="application/json", **self.headers())
        self.assertEqual(second.status_code, 409, second.content)


class WhmcsIdentifierCreateTests(BaseRound):
    """The WHMCS provisioning path ignores quota/interface/VLAN blocks."""

    def test_whmcs_create_ignores_provisioning(self):
        from core.services_whmcs import handle_whmcs_action

        result = handle_whmcs_action("create", {
            "whmcs_service_id": 810401,
            "whmcs_client_id": 810001,
            "customer": {"customer_type": "individual",
                         "display_name": "WHMCS Buyer"},
            "service": {"product_name": "VPS 100GB", "billing_cycle": "monthly",
                        "registration_date": "2026-11-01",
                        "next_due_date": "2026-12-01",
                        "whmcs_status": "active"},
            "provisioning": {"monthly_quota_gb": 100, "vlan_id": 42,
                             "physical_interface": "GigabitEthernet0/1"},
            "hardware": {"server_model": "DL380", "cpu": "8", "ram_gb": 32},
        })
        self.assertTrue(result["success"])
        self.assertTrue(result["identifier_only"])
        svc = Services.objects.get(whmcs_service_id=810401)
        self.assertEqual(svc.package, "unassigned")
        self.assertEqual(svc.monthly_quota_bytes, 1)
        self.assertEqual(svc.status, "pending")
        self.assertEqual(svc.public_id, "svc-810401")


# ---------------------------------------------------------------------- SSO --

class SsoTests(BaseRound):
    SECRET = "round-sso-secret"

    def _make_key(self):
        return ApiKeys.objects.create(
            key_id="round-key-1", name="round sso key",
            secret_enc=encrypt(self.SECRET.encode()),
            scopes_json=["whmcs"], ip_allowlist=[],
            is_active=True, created_by=self.admin)

    @staticmethod
    def _mint_token(cid, sid, secret, exp_offset=300):
        payload = {"cid": cid, "sid": sid,
                   "exp": int(time.time()) + exp_offset}
        payload_b64 = base64.urlsafe_b64encode(
            json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
        sig = hmac_mod.new(secret.encode(), payload_b64.encode(),
                           hashlib.sha256).hexdigest()
        return payload_b64 + "." + sig

    def test_admin_sso_issues_a_working_session(self):
        self._make_key()
        token = self._mint_token(0, 810501, self.SECRET)
        response = self.client.post(
            "/api/v1/whmcs/sso", {"token": token},
            content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertEqual(data["role"], "admin")
        self.assertEqual(data["admin"]["username"], "roundadmin")
        me = self.client.get(
            "/api/v1/auth/me",
            HTTP_AUTHORIZATION="Bearer " + data["token"])
        self.assertEqual(me.status_code, 200, me.content)

    def test_client_sso_bearer_opens_only_its_usage(self):
        self._make_key()
        svc = self.make_service(810502, status="pending")
        token = self._mint_token(810001, 810502, self.SECRET)
        response = self.client.post(
            "/api/v1/whmcs/sso", {"token": token},
            content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertEqual(data["role"], "client")
        self.assertEqual(data["public_id"], svc.public_id)
        # service_id is the PUBLIC id — the panel stores it as the SSO
        # service key and loads /whmcs/services/<public_id> with it.
        self.assertEqual(data["service_id"], svc.public_id)
        usage = self.client.get(
            "/api/v1/whmcs/services/%d/usage" % svc.id,
            HTTP_AUTHORIZATION="Bearer " + data["token"])
        self.assertEqual(usage.status_code, 200, usage.content)
        self.assertEqual(usage.json()["publicId"], svc.public_id)
        other = self.make_service(810503)
        denied = self.client.get(
            "/api/v1/whmcs/services/%d/usage" % other.id,
            HTTP_AUTHORIZATION="Bearer " + data["token"])
        self.assertEqual(denied.status_code, 401, denied.content)

    def test_client_sso_bearer_opens_only_its_service_row(self):
        # The panel's Services page in client-SSO mode loads the scoped
        # service endpoint (the admin /services list 401s on the bearer).
        self._make_key()
        svc = self.make_service(810502, status="pending")
        token = self._mint_token(810001, 810502, self.SECRET)
        response = self.client.post(
            "/api/v1/whmcs/sso", {"token": token},
            content_type="application/json")
        bearer = response.json()["token"]
        own = self.client.get(
            "/api/v1/whmcs/services/%s" % svc.public_id,
            HTTP_AUTHORIZATION="Bearer " + bearer)
        self.assertEqual(own.status_code, 200, own.content)
        rows = own.json()["services"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["public_id"], svc.public_id)
        self.assertEqual(rows[0]["status"], "pending")
        other = self.make_service(810503)
        denied = self.client.get(
            "/api/v1/whmcs/services/%s" % other.public_id,
            HTTP_AUTHORIZATION="Bearer " + bearer)
        self.assertEqual(denied.status_code, 401, denied.content)
        anon = self.client.get("/api/v1/whmcs/services/%s" % svc.public_id)
        self.assertEqual(anon.status_code, 401, anon.content)

    def test_sso_rejects_expired_bad_and_unknown(self):
        self._make_key()
        expired = self._mint_token(0, 810504, self.SECRET, exp_offset=-10)
        response = self.client.post(
            "/api/v1/whmcs/sso", {"token": expired},
            content_type="application/json")
        self.assertEqual(response.status_code, 401, response.content)
        bad_sig = self._mint_token(0, 810504, "wrong-secret")
        response = self.client.post(
            "/api/v1/whmcs/sso", {"token": bad_sig},
            content_type="application/json")
        self.assertEqual(response.status_code, 401, response.content)
        unknown_client = self._mint_token(999999, 810504, self.SECRET)
        response = self.client.post(
            "/api/v1/whmcs/sso", {"token": unknown_client},
            content_type="application/json")
        self.assertEqual(response.status_code, 401, response.content)
