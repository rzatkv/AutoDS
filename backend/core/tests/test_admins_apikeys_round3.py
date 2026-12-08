"""Tests for round 3 items 9 + 10 (backend): granular admin permissions
and API-key secret handling.

Item 9: admin create/update/delete enforce admins.create / admins.update
/ admins.delete (with `admins.manage` implying all three); without the
permission the endpoint rejects with 403. Item 10: the API-key create
endpoint returns the secret exactly once, the list never returns full
secrets, and revoke works — all gated on settings.manage.

No real secrets anywhere: the created-key secret is read back from the
create response itself and asserted absent from the list response.
"""
from datetime import datetime, timedelta, timezone as dt_timezone

from core.tests.helpers import (
    auth_client,
    ensure_test_env,
    grant_perms,
    make_admin,
)

ensure_test_env()

from django.test import TestCase

from core.models_generated import AdminRoles, ApiKeys, Roles
from core.rate_limit import reset_rate_limits

PW = "Long-Enough-99"


def _admin_with_role(username, role_code, perms):
    admin = make_admin(username)
    role = Roles.objects.get_or_create(
        code=role_code, defaults={"name_en": role_code.replace("_", " ")})[0]
    grant_perms(role, perms)
    AdminRoles.objects.create(admin_id=admin, role_id=role)
    return admin


class AdminPermissionsTests(TestCase):

    @classmethod
    def setUpTestData(cls):
        cls.boss = _admin_with_role(
            "boss9", "super_admin", ["admins.manage", "settings.manage"])
        cls.staff = _admin_with_role(
            "staffer9", "staff_role", ["services.read"])
        cls.creator = _admin_with_role(
            "creator9", "creator_role", ["admins.create"])
        cls.updater = _admin_with_role(
            "updater9", "updater_role", ["admins.update"])
        cls.deleter = _admin_with_role(
            "deleter9", "deleter_role", ["admins.delete"])
        cls.victim = make_admin("victim9")

    def setUp(self):
        reset_rate_limits()
        self.boss_c = auth_client("boss9")
        self.staff_c = auth_client("staffer9")
        self.creator_c = auth_client("creator9")
        self.updater_c = auth_client("updater9")
        self.deleter_c = auth_client("deleter9")

    def _create_payload(self, username):
        return {
            "username": username, "email": username + "@autods.test",
            "full_name": username.title(), "password": PW, "role_codes": [],
        }

    # -- create ------------------------------------------------------
    def test_create_without_permission_403(self):
        r = self.staff_c.post("/api/v1/admins/create",
                              self._create_payload("nope9"),
                              content_type="application/json")
        self.assertEqual(r.status_code, 403, r.content)

    def test_create_with_admins_create_201(self):
        r = self.creator_c.post("/api/v1/admins/create",
                                self._create_payload("made9"),
                                content_type="application/json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()["username"], "made9")

    def test_create_with_admins_manage_201(self):
        # admins.manage implies admins.create.
        r = self.boss_c.post("/api/v1/admins/create",
                             self._create_payload("madebymgr9"),
                             content_type="application/json")
        self.assertEqual(r.status_code, 201, r.content)

    def test_create_with_update_only_403(self):
        r = self.updater_c.post("/api/v1/admins/create",
                                self._create_payload("nope10"),
                                content_type="application/json")
        self.assertEqual(r.status_code, 403, r.content)

    # -- update ------------------------------------------------------
    def test_update_without_permission_403(self):
        r = self.staff_c.put(
            "/api/v1/admins/%d/update" % self.victim.id,
            {"full_name": "Hacked"}, content_type="application/json")
        self.assertEqual(r.status_code, 403, r.content)

    def test_update_with_admins_update_200(self):
        r = self.updater_c.put(
            "/api/v1/admins/%d/update" % self.victim.id,
            {"full_name": "Victim Renamed"}, content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["full_name"], "Victim Renamed")

    def test_update_with_create_only_403(self):
        r = self.creator_c.put(
            "/api/v1/admins/%d/update" % self.victim.id,
            {"full_name": "Hacked"}, content_type="application/json")
        self.assertEqual(r.status_code, 403, r.content)

    def test_update_with_admins_manage_200(self):
        r = self.boss_c.put(
            "/api/v1/admins/%d/update" % self.victim.id,
            {"full_name": "Victim By Boss"}, content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)

    def test_deactivate_with_update_only_200(self):
        target = make_admin("deact9")
        r = self.updater_c.post(
            "/api/v1/admins/%d/deactivate" % target.id,
            content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)

    # -- delete ------------------------------------------------------
    def test_delete_without_permission_403(self):
        r = self.staff_c.delete("/api/v1/admins/%d" % self.victim.id)
        self.assertEqual(r.status_code, 403, r.content)

    def test_delete_with_admins_delete_200_and_gone_from_list(self):
        target = make_admin("gone9")
        r = self.deleter_c.delete("/api/v1/admins/%d" % target.id)
        self.assertEqual(r.status_code, 200, r.content)
        ids = [a["id"] for a in self.boss_c.get("/api/v1/admins").json()["admins"]]
        self.assertNotIn(target.id, ids)

    def test_delete_with_admins_manage_200(self):
        target = make_admin("gonebymgr9")
        r = self.boss_c.delete("/api/v1/admins/%d" % target.id)
        self.assertEqual(r.status_code, 200, r.content)

    def test_delete_self_409(self):
        r = self.deleter_c.delete("/api/v1/admins/%d" % self.deleter.id)
        self.assertEqual(r.status_code, 409, r.content)

    def test_delete_last_super_admin_409(self):
        # boss9 is the only super_admin; even a deleter cannot remove them.
        r = self.deleter_c.delete("/api/v1/admins/%d" % self.boss.id)
        self.assertEqual(r.status_code, 409, r.content)

    def test_delete_unknown_admin_404(self):
        r = self.boss_c.delete("/api/v1/admins/999999")
        self.assertEqual(r.status_code, 404, r.content)


class ApiKeyPermissionTests(TestCase):
    """Item 10: secret shown once, list never leaks it, revoke works,
    all gated on settings.manage."""

    @classmethod
    def setUpTestData(cls):
        cls.boss = _admin_with_role(
            "keyboss", "super_admin", ["admins.manage", "settings.manage"])
        cls.staff = _admin_with_role(
            "keystaff", "staff_role", ["services.read"])

    def setUp(self):
        reset_rate_limits()
        self.boss_c = auth_client("keyboss")
        self.staff_c = auth_client("keystaff")

    def test_create_returns_secret_once_and_list_never_shows_it(self):
        created = self.boss_c.post("/api/v1/settings/api-keys", {
            "name": "test-whmcs-key", "scopes": ["whmcs"],
            "expires_at": (datetime.now(dt_timezone.utc)
                           + timedelta(days=30)).isoformat(),
        }, content_type="application/json")
        self.assertEqual(created.status_code, 201, created.content)
        secret = created.json()["secret"]
        self.assertTrue(secret.startswith("test-secret-")
                        or len(secret) > 20)
        listed = self.boss_c.get("/api/v1/settings/api-keys")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(len(listed.json()["keys"]), 1)
        self.assertNotIn(secret, listed.text)
        for key in listed.json()["keys"]:
            self.assertNotIn("secret", key)

    def test_create_stores_gregorian_expiry_unchanged(self):
        # Date-picker spec (user, 2026-12-02): dates are STORED as
        # Gregorian. A Gregorian ISO expiry posted by the panel must
        # come back — response and DB row — as that same Gregorian
        # date, never reinterpreted into another calendar.
        created = self.boss_c.post("/api/v1/settings/api-keys", {
            "name": "gregorian-expiry", "scopes": ["whmcs"],
            "expires_at": "2030-06-15T00:00:00Z",
        }, content_type="application/json")
        self.assertEqual(created.status_code, 201, created.content)
        self.assertEqual(created.json()["expires_at"][:10], "2030-06-15")
        row = ApiKeys.objects.get(id=created.json()["id"])
        self.assertEqual(str(row.expires_at.date()), "2030-06-15")

    def test_create_without_settings_manage_403(self):
        r = self.staff_c.post("/api/v1/settings/api-keys", {
            "name": "nope", "scopes": ["whmcs"],
        }, content_type="application/json")
        self.assertEqual(r.status_code, 403, r.content)

    def test_revoke_works_and_requires_permission(self):
        created = self.boss_c.post("/api/v1/settings/api-keys", {
            "name": "revoke-me", "scopes": ["whmcs"],
        }, content_type="application/json")
        self.assertEqual(created.status_code, 201, created.content)
        key_id = created.json()["id"]
        denied = self.staff_c.delete("/api/v1/settings/api-keys/%d" % key_id)
        self.assertEqual(denied.status_code, 403, denied.content)
        gone = self.boss_c.delete("/api/v1/settings/api-keys/%d" % key_id)
        self.assertEqual(gone.status_code, 200, gone.content)
        self.assertEqual(
            self.boss_c.get("/api/v1/settings/api-keys").json()["keys"], [])
