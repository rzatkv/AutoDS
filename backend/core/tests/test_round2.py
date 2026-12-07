"""Tests for the 2026-11-30 combined round (backend): reports export
filters/JSON (§3), sent-notification log (§4), activity history (§5),
service manual CRUD (§6), device CRUD + shells (§7/§8/§9), policy scopes
(§10), roles CRUD (§11), integration settings (§12), languages (§13),
OpenAPI schema (§15), theme preferences (§17), connected accounts (§18).

No test contacts NfSen, a device, WHMCS, or any real notification channel.
"""
import socket
import uuid
from datetime import datetime, timedelta, timezone as dt_timezone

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

from core.models import NotificationDelivery
from core.models_generated import (
    Customers,
    Devices,
    NetworkPolicies,
    NfsenSources,
    PolicyAssignments,
    Roles,
    Services,
    TrafficDailyUsage,
)
from core.rate_limit import reset_rate_limits

ALL_PERMS = (
    "services.read", "services.write", "usage.read", "usage.write",
    "reports.read", "nfsen.read", "nfsen.write", "policies.read",
    "policies.write", "settings.manage", "templates.read",
    "templates.write", "audit.read", "roles.read", "roles.write",
)
PERIOD_START = datetime(2026, 11, 1, tzinfo=dt_timezone.utc)
PERIOD_END = datetime(2026, 12, 1, tzinfo=dt_timezone.utc)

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

_whmcs_counter = [831000]


def _next_whmcs():
    _whmcs_counter[0] += 1
    return _whmcs_counter[0]


class BaseRound2(TestCase):

    def setUp(self):
        reset_rate_limits()
        self.client = auth_client("r2admin")

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("r2admin")
        super_admin_with_perms(cls.admin, ALL_PERMS)
        cls.source = NfsenSources.objects.create(
            uuid=uuid.uuid4().bytes, name="r2-src", collector_host="127.0.0.1",
            flow_version="v9", data_root="/tmp/r2-mock", sampling_rate=1,
            is_active=True,
        )
        cls.customer = Customers.objects.create(
            uuid=uuid.uuid4().bytes, whmcs_client_id=830001,
            customer_type="unknown", display_name="R2 Customer",
        )
        cls.service = Services.objects.create(
            uuid=uuid.uuid4().bytes, public_id="ADS-SRV-2026-830001",
            whmcs_service_id=830001, customer_id=cls.customer,
            nfsen_source_id=cls.source, package="lab", status="active",
            monthly_quota_bytes=100 * 1024 ** 3, billing_cycle="monthly",
            period_start=PERIOD_START, period_end=PERIOD_END,
        )
        TrafficDailyUsage.objects.create(
            service_id=cls.service, period_start=PERIOD_START.date(),
            bytes_in=10, bytes_out=20,
        )

    def make_service_payload(self, whmcs_id=None):
        return {
            "whmcs_service_id": whmcs_id or _next_whmcs(),
            "client_id": 830001,
            "package": "manual-lab",
            "monthly_quota_bytes": 50 * 1024 ** 3,
            "billing_cycle": "monthly",
            "period_start": PERIOD_START.isoformat(),
            "period_end": PERIOD_END.isoformat(),
            "next_due_date": "2026-12-01",
            "nfsen_source_id": uuid_str(self.source.uuid),
        }

    def make_policy(self, name, action="throttle"):
        resp = self.client.post(
            "/api/v1/policies/create",
            {"name": name, "action": action},
            content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)
        return NetworkPolicies.objects.get(name=name)


# ---------------------------------------------------------------- §3 ----

class ExportTests(BaseRound2):

    def test_get_json_export(self):
        resp = self.client.get(
            "/api/v1/reports/export?type=traffic&format=json")
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        self.assertEqual(body["format"], "json")
        self.assertEqual(body["row_count"], len(body["rows"]))
        self.assertTrue(any(
            r["group"] == uuid_str(self.service.uuid) for r in body["rows"]))

    def test_get_csv_export(self):
        # NOTE: GET uses `output=` — DRF treats `?format=csv` as a
        # renderer override and 404s (no CSV renderer exists).
        resp = self.client.get(
            "/api/v1/reports/export?type=traffic&output=csv")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertIn("text/csv", resp["Content-Type"])
        self.assertIn("group,bytes_in,bytes_out,bytes_total",
                      resp.content.decode())

    def test_export_scope_single_service(self):
        other = self.client.post(
            "/api/v1/services", self.make_service_payload(),
            content_type="application/json")
        self.assertEqual(other.status_code, 201, other.content)
        resp = self.client.get(
            "/api/v1/reports/export?type=top_consumers&format=json"
            "&service_id=" + uuid_str(self.service.uuid))
        self.assertEqual(resp.status_code, 200, resp.content)
        rows = resp.json()["rows"]
        self.assertEqual(
            [r["service_id"] for r in rows], [uuid_str(self.service.uuid)])

    def test_post_json_export_keeps_operation_contract(self):
        resp = self.client.post(
            "/api/v1/reports/export",
            {"type": "traffic", "format": "json"},
            content_type="application/json")
        self.assertEqual(resp.status_code, 202, resp.content)
        op = self.client.get(resp.json()["status_url"])
        self.assertEqual(op.status_code, 200, op.content)
        self.assertIn("data", op.json()["result"])

    def test_export_date_range_filters_audit(self):
        resp = self.client.get(
            "/api/v1/reports/export?type=audit&format=json"
            "&from=2100-01-01T00:00:00Z&to=2100-12-31T00:00:00Z")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["rows"], [])


# ---------------------------------------------------------------- §4 ----

class SentNotificationsTests(BaseRound2):

    def _make_delivery(self, channel="email", active=True):
        return NotificationDelivery.objects.create(
            service=self.service, customer=self.customer, channel=channel,
            title="quota warning", status="sent", is_active=active)

    def test_lists_active_only(self):
        self._make_delivery("email", active=True)
        self._make_delivery("sms", active=False)
        resp = self.client.get("/api/v1/notifications/sent")
        self.assertEqual(resp.status_code, 200, resp.content)
        rows = resp.json()["data"]
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row["channel"], "email")
        self.assertEqual(row["service_id"], uuid_str(self.service.uuid))
        self.assertEqual(row["owner"], "R2 Customer")
        self.assertEqual(row["status"], "sent")
        self.assertIn("sent_at", row)

    def test_channel_filter(self):
        self._make_delivery("email")
        self._make_delivery("sms")
        resp = self.client.get("/api/v1/notifications/sent?channel=sms")
        rows = resp.json()["data"]
        self.assertEqual([r["channel"] for r in rows], ["sms"])


# ---------------------------------------------------------------- §5 ----

class ActivityLogTests(BaseRound2):

    def test_merges_audit_and_system(self):
        from core.models_generated import AuditLogs, SystemLogs
        AuditLogs.objects.create(
            actor_type="admin", actor_id=self.admin.id,
            action="r2.test_action", object_type="service",
            object_id=str(self.service.id))
        SystemLogs.objects.create(
            level="info", component="api", message="r2 system note")
        resp = self.client.get("/api/v1/activity-log")
        self.assertEqual(resp.status_code, 200, resp.content)
        rows = resp.json()["data"]
        kinds = {(r["type"], r.get("action") or r.get("message"))
                 for r in rows}
        self.assertIn(("audit", "r2.test_action"), kinds)
        self.assertIn(("system", "r2 system note"), kinds)

    def test_type_and_text_filters(self):
        resp = self.client.get("/api/v1/activity-log?type=system&q=zzz-no-match")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["data"], [])


# ------------------------------------------------------------- §6/§7 ----

class ServiceDeviceCrudTests(BaseRound2):

    def test_manual_service_create_update_delete(self):
        created = self.client.post(
            "/api/v1/services", self.make_service_payload(),
            content_type="application/json")
        self.assertEqual(created.status_code, 201, created.content)
        body = created.json()
        self.assertEqual(body["origin"], "whmcs")
        sid = body["id"]
        patched = self.client.patch(
            "/api/v1/services/" + sid, {"package": "manual-lab-v2"},
            content_type="application/json")
        self.assertEqual(patched.status_code, 200, patched.content)
        self.assertEqual(patched.json()["package"], "manual-lab-v2")
        deleted = self.client.delete("/api/v1/services/" + sid)
        self.assertEqual(deleted.status_code, 200, deleted.content)
        after = self.client.get("/api/v1/services/" + sid)
        self.assertEqual(after.status_code, 200, after.content)
        self.assertEqual(after.json()["status"], "terminated")

    def test_device_crud_and_connection_type(self):
        created = self.client.post(
            "/api/v1/devices/create",
            {"name": "r2-rtr-1", "mgmt_ip": "10.0.0.9",
             "model": "ISR4331", "ios_version": "16.9"},
            content_type="application/json")
        self.assertEqual(created.status_code, 201, created.content)
        dev_id = created.json()["id"]
        self.assertEqual(created.json()["connection_type"], "ssh")
        updated = self.client.patch(
            "/api/v1/devices/" + dev_id, {"ios_version": "17.3"},
            content_type="application/json")
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertEqual(updated.json()["ios_version"], "17.3")
        shells = self.client.get("/api/v1/devices/%s/shells" % dev_id)
        self.assertEqual(shells.status_code, 200, shells.content)
        self.assertEqual(shells.json()["templates"], [])
        deleted = self.client.delete("/api/v1/devices/" + dev_id)
        self.assertEqual(deleted.status_code, 200, deleted.content)
        gone = self.client.get("/api/v1/devices/" + dev_id)
        self.assertEqual(gone.status_code, 404, gone.content)


class ManualCreateTests(BaseRound2):
    """§6 follow-up: POST /services with origin="manual" accepts package
    + quota + customer only; ids and the 30-day period are server-side."""

    def test_manual_create_by_customer_name_bytes(self):
        resp = self.client.post(
            "/api/v1/services",
            {"origin": "manual", "package": "manual-10g",
             "monthly_quota_bytes": 10 * 1024 ** 3,
             "customer_name": "R2 Manual Customer"},
            content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)
        body = resp.json()
        self.assertEqual(body["origin"], "manual")
        self.assertEqual(body["package"], "manual-10g")
        self.assertEqual(body["monthly_quota_bytes"], 10 * 1024 ** 3)
        self.assertGreaterEqual(body["whmcs_service_id"], 900000000)
        self.assertTrue(body["public_id"].startswith("ADS-SRV-"))
        start = datetime.fromisoformat(body["period_start"])
        end = datetime.fromisoformat(body["period_end"])
        self.assertEqual((end - start).days, 30)
        self.assertEqual(body["billing_cycle"], "monthly")
        self.assertIsNotNone(body["nfsen_source_id"])
        detail = self.client.get("/api/v1/services/" + body["id"])
        self.assertEqual(detail.json()["origin"], "manual")

    def test_manual_create_by_customer_id_and_gb(self):
        resp = self.client.post(
            "/api/v1/services",
            {"origin": "manual", "package": "manual-2g",
             "monthly_quota_gb": 2, "customer_id": 830001,
             "nfsen_source_id": uuid_str(self.source.uuid)},
            content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)
        body = resp.json()
        self.assertEqual(body["monthly_quota_bytes"], 2 * 1024 ** 3)
        self.assertEqual(body["client_id"], 830001)
        self.assertEqual(body["nfsen_source_id"], uuid_str(self.source.uuid))

    def test_manual_create_sentinel_ids_increase(self):
        first = self.client.post(
            "/api/v1/services",
            {"origin": "manual", "package": "m1",
             "monthly_quota_bytes": 1024, "customer_name": "R2 Manual A"},
            content_type="application/json").json()
        second = self.client.post(
            "/api/v1/services",
            {"origin": "manual", "package": "m2",
             "monthly_quota_bytes": 1024, "customer_name": "R2 Manual A"},
            content_type="application/json").json()
        self.assertGreater(second["whmcs_service_id"],
                           first["whmcs_service_id"])
        # Same customer name reuses the same customer row.
        self.assertEqual(second["client_id"], first["client_id"])

    def test_manual_create_validation(self):
        no_quota = self.client.post(
            "/api/v1/services",
            {"origin": "manual", "package": "m1",
             "customer_name": "R2 Manual B"},
            content_type="application/json")
        self.assertEqual(no_quota.status_code, 400, no_quota.content)
        no_customer = self.client.post(
            "/api/v1/services",
            {"origin": "manual", "package": "m1",
             "monthly_quota_bytes": 1024},
            content_type="application/json")
        self.assertEqual(no_customer.status_code, 400, no_customer.content)


# ------------------------------------------------------------- §8/§9 ----

class ShellsAndSourcesTests(BaseRound2):

    def _make_template(self, name, model="", action=""):
        resp = self.client.post(
            "/api/v1/command-templates/create",
            {"name": name, "purpose": "r2 shell", "body": BODY,
             "variables": DECLARED, "device_model": model, "action": action},
            content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)
        return resp.json()

    def test_template_model_action_fields_and_lookup(self):
        tpl = self._make_template("R2_TPL_A", model="ISR4331",
                                  action="throttle")
        self.assertEqual(tpl["device_model"], "ISR4331")
        self.assertEqual(tpl["action"], "throttle")
        self._make_template("R2_TPL_B", model="ISR4431", action="throttle")
        resp = self.client.get(
            "/api/v1/command-templates?model=ISR4331&action=throttle")
        self.assertEqual(resp.status_code, 200, resp.content)
        names = [t["name"] for t in resp.json()["templates"]]
        self.assertEqual(names, ["R2_TPL_A"])

    def test_device_shells_match_router_model(self):
        self._make_template("R2_TPL_C", model="ISR4331", action="throttle")
        self._make_template("R2_TPL_D", model="ISR4431", action="throttle")
        self._make_template("R2_TPL_E", model="", action="throttle")
        dev = self.client.post(
            "/api/v1/devices/create",
            {"name": "r2-rtr-2", "mgmt_ip": "10.0.0.10",
             "model": "ISR4331"},
            content_type="application/json").json()
        resp = self.client.get(
            "/api/v1/devices/%s/shells?action=throttle" % dev["id"])
        self.assertEqual(resp.status_code, 200, resp.content)
        names = sorted(t["name"] for t in resp.json()["templates"])
        self.assertEqual(names, ["R2_TPL_C", "R2_TPL_E"])

    def test_sources_connection_types(self):
        resp = self.client.get("/api/v1/nfsen-sources")
        self.assertEqual(resp.status_code, 200, resp.content)
        row = [s for s in resp.json()["sources"]
               if s["name"] == "r2-src"][0]
        self.assertEqual(row["connection_type"], "netflow")
        resp = self.client.get("/api/v1/sources")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(
            resp.json()["nfsen_sources"][0]["connection_type"], "netflow")
        shells = self.client.get(
            "/api/v1/nfsen-sources/%s/shells" % uuid_str(self.source.uuid))
        self.assertEqual(shells.status_code, 200, shells.content)
        self.assertEqual(shells.json()["templates"], [])


# ------------------------------------------------------------ §10/§11 ----

class PolicyScopeRoleTests(BaseRound2):

    def test_new_scopes_and_precedence(self):
        svc = self.service
        url = "/api/v1/services/%s/effective-action" % uuid_str(svc.uuid)
        inherited = self.make_policy("R2-Inherited")
        PolicyAssignments.objects.create(
            policy_id=inherited, scope="global", scope_id=None, priority=50)
        group_policy = self.make_policy("R2-Group")
        group = self.client.post(
            "/api/v1/service-groups/create",
            {"name": "R2Gold", "default_policy_id": group_policy.id},
            content_type="application/json").json()
        self.client.post(
            "/api/v1/service-groups/%d/members" % group["id"],
            {"service_id": uuid_str(svc.uuid)},
            content_type="application/json")
        got = self.client.get(url).json()
        self.assertEqual(got["level"], "group")
        # New scope 'service_group' assignment beats inherited too.
        sg_policy = self.make_policy("R2-ServiceGroup")
        resp = self.client.post(
            "/api/v1/policies/%d/assign" % sg_policy.id,
            {"scope": "service_group", "scope_id": group["id"],
             "priority": 10},
            content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)
        # New scope 'service' assignment wins over everything.
        own = self.make_policy("R2-Own")
        resp = self.client.post(
            "/api/v1/policies/%d/assign" % own.id,
            {"scope": "service", "scope_id": svc.id, "priority": 50},
            content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)
        got = self.client.get(url).json()
        self.assertEqual(got["level"], "service")
        self.assertEqual(got["policy"]["name"], "R2-Own")
        # New scope 'customer' (single user) is accepted.
        cust = self.make_policy("R2-Customer")
        resp = self.client.post(
            "/api/v1/policies/%d/assign" % cust.id,
            {"scope": "customer", "scope_id": self.customer.id,
             "priority": 50},
            content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)

    def test_roles_crud_and_gating(self):
        created = self.client.post(
            "/api/v1/roles/create",
            {"code": "r2_viewer", "name_en": "R2 Viewer",
             "name_fa": "بیننده", "permissions": ["services.read"]},
            content_type="application/json")
        self.assertEqual(created.status_code, 201, created.content)
        role_id = created.json()["id"]
        self.assertEqual(created.json()["permissions"], ["services.read"])
        listed = self.client.get("/api/v1/roles")
        self.assertIn("r2_viewer", [r["code"] for r in listed.json()["roles"]])
        perms = self.client.get("/api/v1/permissions")
        self.assertIn("roles.read", [p["code"] for p in perms.json()["permissions"]])
        updated = self.client.put(
            "/api/v1/roles/%d" % role_id,
            {"name_en": "R2 Viewer 2", "permissions": ["services.read", "usage.read"]},
            content_type="application/json")
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertEqual(updated.json()["name_en"], "R2 Viewer 2")
        # An admin without roles.write is refused.
        viewer = make_admin("r2viewer")
        from core.models_generated import AdminRoles
        role = Roles.objects.get_or_create(
            code="r2_plain", defaults={"name_en": "plain"})[0]
        grant_perms(role, ["services.read"])
        AdminRoles.objects.create(admin_id=viewer, role_id=role)
        vclient = auth_client("r2viewer")
        denied = vclient.post(
            "/api/v1/roles/create",
            {"code": "r2_nope", "name_en": "Nope", "name_fa": "نه"},
            content_type="application/json")
        self.assertEqual(denied.status_code, 403, denied.content)
        deleted = self.client.delete("/api/v1/roles/%d/delete" % role_id)
        self.assertEqual(deleted.status_code, 200, deleted.content)

    def test_super_admin_role_cannot_be_deleted(self):
        super_admin = Roles.objects.get(code="super_admin")
        denied = self.client.delete(
            "/api/v1/roles/%d/delete" % super_admin.id)
        self.assertEqual(denied.status_code, 403, denied.content)
        self.assertTrue(
            Roles.objects.filter(code="super_admin").exists())


# ------------------------------------------------------------ §12/§13 ----

class SettingsLanguagesTests(BaseRound2):

    def test_settings_secrets_never_returned(self):
        put = self.client.put(
            "/api/v1/settings/telegram/update",
            {"enabled": True, "chat_id": "12345",
             "bot_token": "SECRET-TOKEN-VALUE"},
            content_type="application/json")
        self.assertEqual(put.status_code, 200, put.content)
        self.assertTrue(put.json()["bot_token_configured"])
        self.assertNotIn("SECRET-TOKEN-VALUE", put.text)
        get = self.client.get("/api/v1/settings/telegram")
        self.assertNotIn("SECRET-TOKEN-VALUE", get.text)
        self.assertNotIn("bot_token", get.text.replace(
            "bot_token_configured", ""))

    def test_sms_webhook_social_captcha_settings(self):
        for url, payload, flag in (
            ("/api/v1/settings/sms/update",
             {"provider": "ippanel", "api_key": "SMS-SECRET"}, "api_key_configured"),
            ("/api/v1/settings/webhooks/update",
             {"url": "https://example.invalid/hook", "events": ["service.created"],
              "secret": "HOOK-SECRET"}, "secret_configured"),
            ("/api/v1/settings/social-login/update",
             {"google_enabled": True, "google_client_id": "cid",
              "google_client_secret": "GOOGLE-SECRET"},
             "google_client_secret_configured"),
            ("/api/v1/settings/captcha/update",
             {"enabled": False, "provider": "recaptcha_v2",
              "recaptcha_site_key": "site-key",
              "recaptcha_secret": "CAPTCHA-SECRET"},
             "recaptcha_secret_configured"),
        ):
            resp = self.client.put(url, payload, content_type="application/json")
            self.assertEqual(resp.status_code, 200, resp.content)
            self.assertTrue(resp.json()[flag])
            self.assertNotIn("SECRET", resp.text)
        bad = self.client.put(
            "/api/v1/settings/webhooks/update",
            {"url": "ftp://example.invalid/hook"},
            content_type="application/json")
        self.assertEqual(bad.status_code, 400, bad.content)

    def test_widget_settings_default_and_clamp(self):
        get = self.client.get("/api/v1/settings/widgets")
        self.assertEqual(get.status_code, 200, get.content)
        self.assertEqual(get.json()["rows_visible"], 5)
        put = self.client.put(
            "/api/v1/settings/widgets/update",
            {"rows_visible": 4},
            content_type="application/json")
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(put.json()["rows_visible"], 4)
        get2 = self.client.get("/api/v1/settings/widgets")
        self.assertEqual(get2.json()["rows_visible"], 4)
        bad = self.client.put(
            "/api/v1/settings/widgets/update",
            {"rows_visible": 99},
            content_type="application/json")
        self.assertEqual(bad.status_code, 400, bad.content)
        bad2 = self.client.put(
            "/api/v1/settings/widgets/update",
            {"rows_visible": 0},
            content_type="application/json")
        self.assertEqual(bad2.status_code, 400, bad2.content)

    def test_languages_seed_and_crud(self):
        resp = self.client.get("/api/v1/languages")
        self.assertEqual(resp.status_code, 200, resp.content)
        langs = {l["code"]: l for l in resp.json()["languages"]}
        self.assertEqual(langs["fa"]["direction"], "rtl")
        self.assertEqual(langs["en"]["direction"], "ltr")
        # Regenerated 2026-11-30 from frontend/src/i18n.ts (was 246 — the
        # seed had gone stale as B/C added keys; see
        # backend/scripts/regenerate_languages_seed.py). Re-regenerated
        # 2026-11-30 by the round-3 frontend work (new dashboard/menus/
        # WHMCS pages added keys): 493 -> 677. 672 after the 2026-12-07
        # removal of the demo-only keys (demo, mockOnly, resetDemoLink,
        # resetDemoHint, linkDemoNote).
        self.assertEqual(len(langs["fa"]["strings"]), 672)
        self.assertEqual(langs["fa"]["strings"]["dashboard"], "داشبورد")
        created = self.client.post(
            "/api/v1/languages/create",
            {"code": "ar", "name": "العربية", "direction": "rtl",
             "strings": {"dashboard": "لوحة القيادة"}},
            content_type="application/json")
        self.assertEqual(created.status_code, 201, created.content)
        updated = self.client.put(
            "/api/v1/languages/ar",
            {"strings": {"dashboard": "لوحة التحكم"}},
            content_type="application/json")
        self.assertEqual(updated.json()["strings"]["dashboard"], "لوحة التحكم")
        deleted = self.client.delete("/api/v1/languages/ar")
        self.assertEqual(deleted.status_code, 200, deleted.content)
        forbidden = self.client.delete("/api/v1/languages/fa")
        self.assertEqual(forbidden.status_code, 403, forbidden.content)


# ------------------------------------------------------------ §15/§17/§18 ----

class SchemaPreferencesAccountsTests(BaseRound2):

    def test_openapi_schema_lists_new_routes(self):
        resp = self.client.get("/api/v1/openapi.json")
        self.assertEqual(resp.status_code, 200, resp.content)
        # DRF serves the schema as application/vnd.oai.openapi, which
        # the test client's .json() rejects — parse the body directly.
        import json as _json
        paths = _json.loads(resp.content)["paths"]
        for wanted in ("/api/v1/services", "/api/v1/activity-log",
                       "/api/v1/languages", "/api/v1/roles",
                       "/api/v1/notifications/sent",
                       "/api/v1/users/me/preferences",
                       "/api/v1/users/me/connected-accounts",
                       "/api/v1/settings/captcha"):
            self.assertIn(wanted, paths, wanted)
        self.assertGreaterEqual(len(paths), 90)

    def test_preferences_contract(self):
        get = self.client.get("/api/v1/users/me/preferences")
        self.assertEqual(get.status_code, 200, get.content)
        self.assertEqual(get.json()["theme_mode"], "auto")
        self.assertEqual(get.json()["theme_preset"], "default")
        # Header calendar popover (user, 2026-11-30): default Jalali.
        self.assertEqual(get.json()["calendar_system"], "jalali")
        # Animation settings REMOVED from the API (user, 2026-12-07):
        # GET returns no animation keys at all.
        self.assertNotIn("animation_scope", get.json())
        self.assertNotIn("animation_parts", get.json())
        put = self.client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "dark", "theme_preset": "ocean",
             "theme_custom": {"accent": "#123456", "accent2": "#654321",
                              "bg": "#000000", "surface": "#111111"},
             "calendar_system": "gregorian"},
            content_type="application/json")
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(put.json()["theme_preset"], "ocean")
        self.assertEqual(put.json()["calendar_system"], "gregorian")
        # Round-trip: theme + calendar stick.
        again = self.client.get("/api/v1/users/me/preferences")
        self.assertEqual(again.json()["theme_mode"], "dark")
        self.assertEqual(again.json()["calendar_system"], "gregorian")
        # A PUT carrying animation keys is rejected with 400.
        bad_anim = self.client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "dark", "theme_preset": "ocean",
             "theme_custom": {}, "animation_parts": {"sway": False}},
            content_type="application/json")
        self.assertEqual(bad_anim.status_code, 400, bad_anim.content)
        bad_scope = self.client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "dark", "theme_preset": "ocean",
             "theme_custom": {}, "animation_scope": "global"},
            content_type="application/json")
        self.assertEqual(bad_scope.status_code, 400, bad_scope.content)
        # Unknown part id -> 400; non-boolean value -> 400.
        bad_part = self.client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "dark", "theme_preset": "ocean",
             "theme_custom": {}, "animation_parts": {"nope": True}},
            content_type="application/json")
        self.assertEqual(bad_part.status_code, 400, bad_part.content)
        bad_value = self.client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "dark", "theme_preset": "ocean",
             "theme_custom": {}, "animation_parts": {"sway": "yes"}},
            content_type="application/json")
        self.assertEqual(bad_value.status_code, 400, bad_value.content)
        bad_system = self.client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "dark", "theme_preset": "ocean",
             "theme_custom": {}, "calendar_system": "roman"},
            content_type="application/json")
        self.assertEqual(bad_system.status_code, 400, bad_system.content)
        bad_preset = self.client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "dark", "theme_preset": "no-such-preset",
             "theme_custom": {}},
            content_type="application/json")
        self.assertEqual(bad_preset.status_code, 400, bad_preset.content)
        bad_hex = self.client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "dark", "theme_preset": "ocean",
             "theme_custom": {"accent": "not-a-colour"}},
            content_type="application/json")
        self.assertEqual(bad_hex.status_code, 400, bad_hex.content)

    def test_connected_accounts_contract(self):
        resp = self.client.get("/api/v1/users/me/connected-accounts")
        self.assertEqual(resp.status_code, 200, resp.content)
        accounts = {a["provider"]: a for a in resp.json()["accounts"]}
        self.assertFalse(accounts["telegram"]["linked"])
        self.assertFalse(accounts["google"]["linked"])
        linked = self.client.post(
            "/api/v1/users/me/connected-accounts/telegram/link",
            {"handle": "@r2admin"}, content_type="application/json")
        self.assertEqual(linked.status_code, 201, linked.content)
        self.assertTrue(linked.json()["linked"])
        self.assertEqual(linked.json()["handle"], "@r2admin")
        again = self.client.get("/api/v1/users/me/connected-accounts")
        accounts = {a["provider"]: a for a in again.json()["accounts"]}
        self.assertTrue(accounts["telegram"]["linked"])
        unlinked = self.client.delete(
            "/api/v1/users/me/connected-accounts/telegram")
        self.assertEqual(unlinked.status_code, 200, unlinked.content)
        self.assertFalse(unlinked.json()["linked"])
        missing = self.client.delete(
            "/api/v1/users/me/connected-accounts/google")
        self.assertEqual(missing.status_code, 404, missing.content)


# ---------------------------------------------------------------- §1 ----

class ServicesCommonTests(TestCase):

    def test_shared_helpers_roundtrip(self):
        from core.services_common import parse_dt, parse_uuid, uuid_bytes, uuid_str

        raw = uuid.uuid4()
        self.assertEqual(parse_uuid(str(raw)), raw)
        self.assertEqual(uuid_str(uuid_bytes(str(raw))), str(raw))
        self.assertIsNone(parse_uuid("not-a-uuid"))
        parsed = parse_dt("2026-11-30T12:00:00Z")
        self.assertEqual(parsed.year, 2026)
        self.assertIsNone(parse_dt("not-a-date"))
