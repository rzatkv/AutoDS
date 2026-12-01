"""Round 3 item J tests — customisable panel display name.

The name lives on the site-settings singleton (SiteSettings.panel_name_fa
/ panel_name_en), is edited through the admin-only PUT
/settings/site/update, and is read publicly through GET
/settings/panel-name (login page + browser title need it before sign-in).

Resolution rule (user, 2026-12-01 ~12:02): fa locale shows the fa name;
ANY other locale shows the en name. Empty stored values fall back to
the built-in defaults (fa «سامانه پایش ترافیک AutoDS», en "AutoDS
Traffic Monitoring System").

Test-env note: same patched test-header pattern as test_round.py.
"""
from core.tests.helpers import ensure_test_env, solve_captcha  # noqa: E402

ensure_test_env()

from django.test import Client, TestCase  # noqa: E402
from core.rate_limit import reset_rate_limits  # noqa: E402
from core.models import Admin, SiteSettings  # noqa: E402
from core.models_generated import (  # noqa: E402
    AdminRoles,
    Permissions,
    RolePermissions,
    Roles,
)
from core.services_round import (  # noqa: E402
    DEFAULT_PANEL_NAME_EN,
    DEFAULT_PANEL_NAME_FA,
    resolve_panel_name,
)


def make_admin(username, password="<redacted>"):
    admin = Admin(username=username, email=username + "@autods.test",
                  full_name=username.title(), is_active=True)
    admin.set_password(password)
    admin.full_clean(exclude=["uuid"])
    admin.save()
    return admin


def grant(role, *codes):
    for code in codes:
        perm, _ = Permissions.objects.get_or_create(
            code=code, defaults={"description": code})
        RolePermissions.objects.get_or_create(role_id=role, permission_id=perm)


class PanelNameTests(TestCase):

    def setUp(self):
        reset_rate_limits()
        self.password = "Check-It-99"

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("panelnameadmin", "Check-It-99")
        role = Roles.objects.get_or_create(
            code="super_admin", defaults={"name_en": "super admin"})[0]
        role.name_fa = role.name_fa or "مدیر کل"
        role.save(update_fields=["name_fa"])
        grant(role, "settings.manage")
        AdminRoles.objects.create(admin_id=cls.admin, role_id=role)
        cls.plain_admin = make_admin("panelnameplain", "Check-It-99")
        plain_role = Roles.objects.get_or_create(
            code="panel_name_plain", defaults={"name_en": "plain"})[0]
        AdminRoles.objects.create(admin_id=cls.plain_admin, role_id=plain_role)

    def headers(self, username="panelnameadmin"):
        """Log in and return Bearer headers (SessionAuthentication reads
        the Authorization header, not the Django session cookie)."""
        client = Client()
        payload = {"identifier": username, "password": self.password}
        solved = solve_captcha(client)
        if solved:
            payload["captcha_challenge_id"], payload["captcha_answer"] = solved
        response = client.post(
            "/api/v1/auth/login", payload, content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content[:300])
        return {"HTTP_AUTHORIZATION": "Bearer " + response.json()["token"]}

    def test_public_endpoint_returns_defaults_without_auth(self):
        response = Client().get("/api/v1/settings/panel-name")
        self.assertEqual(response.status_code, 200, response.content[:300])
        data = response.json()
        self.assertEqual(data["panel_name_fa"], DEFAULT_PANEL_NAME_FA)
        self.assertEqual(data["panel_name_en"], DEFAULT_PANEL_NAME_EN)

    def test_round_trip_custom_names(self):
        client = Client()
        headers = self.headers()
        response = client.put(
            "/api/v1/settings/site/update",
            {"panel_name_fa": "پنل آزمایشی", "panel_name_en": "Test Panel"},
            content_type="application/json", **headers)
        self.assertEqual(response.status_code, 200, response.content[:300])
        data = response.json()
        self.assertEqual(data["panel_name_fa"], "پنل آزمایشی")
        self.assertEqual(data["panel_name_en"], "Test Panel")
        # The admin GET keeps the stored values; the public endpoint
        # resolves them too.
        self.assertEqual(
            client.get("/api/v1/settings/site", **headers).json()["panel_name_fa"],
            "پنل آزمایشی")
        public = Client().get("/api/v1/settings/panel-name").json()
        self.assertEqual(public["panel_name_fa"], "پنل آزمایشی")
        self.assertEqual(public["panel_name_en"], "Test Panel")
        # Stored server-side: a fresh read of the singleton agrees.
        cfg = SiteSettings.objects.get(id=1)
        self.assertEqual(cfg.panel_name_fa, "پنل آزمایشی")

    def test_empty_names_fall_back_to_defaults(self):
        client = Client()
        headers = self.headers()
        client.put(
            "/api/v1/settings/site/update",
            {"panel_name_fa": "پنل آزمایشی", "panel_name_en": "Test Panel"},
            content_type="application/json", **headers)
        response = client.put(
            "/api/v1/settings/site/update",
            {"panel_name_fa": "  ", "panel_name_en": ""},
            content_type="application/json", **headers)
        self.assertEqual(response.status_code, 200, response.content[:300])
        public = Client().get("/api/v1/settings/panel-name").json()
        self.assertEqual(public["panel_name_fa"], DEFAULT_PANEL_NAME_FA)
        self.assertEqual(public["panel_name_en"], DEFAULT_PANEL_NAME_EN)

    def test_partial_update_keeps_the_other_name(self):
        client = Client()
        headers = self.headers()
        client.put(
            "/api/v1/settings/site/update",
            {"panel_name_fa": "پنل آزمایشی", "panel_name_en": "Test Panel"},
            content_type="application/json", **headers)
        response = client.put(
            "/api/v1/settings/site/update",
            {"panel_name_en": "Renamed Panel"},
            content_type="application/json", **headers)
        self.assertEqual(response.status_code, 200, response.content[:300])
        self.assertEqual(response.json()["panel_name_fa"], "پنل آزمایشی")
        self.assertEqual(response.json()["panel_name_en"], "Renamed Panel")

    def test_overlong_name_rejected(self):
        client = Client()
        headers = self.headers()
        response = client.put(
            "/api/v1/settings/site/update",
            {"panel_name_fa": "x" * 191},
            content_type="application/json", **headers)
        self.assertEqual(response.status_code, 400)

    def test_site_update_requires_settings_manage(self):
        client = Client()
        headers = self.headers("panelnameplain")
        response = client.put(
            "/api/v1/settings/site/update",
            {"panel_name_fa": "پنل آزمایشی"},
            content_type="application/json", **headers)
        self.assertIn(response.status_code, (401, 403))

    def test_resolve_panel_name_locale_rule(self):
        # fa locale -> fa name; ANY other locale -> en name (user,
        # 2026-12-01 ~12:02 — not just English).
        self.assertEqual(
            resolve_panel_name("نام فارسی", "English Name", "fa"), "نام فارسی")
        self.assertEqual(
            resolve_panel_name("نام فارسی", "English Name", "en"), "English Name")
        self.assertEqual(
            resolve_panel_name("نام فارسی", "English Name", "de"), "English Name")
        self.assertEqual(
            resolve_panel_name("نام فارسی", "English Name", "ar"), "English Name")
        # Empty stored values fall back to the built-in defaults.
        self.assertEqual(
            resolve_panel_name("", "", "fa"), DEFAULT_PANEL_NAME_FA)
        self.assertEqual(
            resolve_panel_name("", "", "en"), DEFAULT_PANEL_NAME_EN)
        self.assertEqual(
            resolve_panel_name("  ", "", "de"), DEFAULT_PANEL_NAME_EN)
