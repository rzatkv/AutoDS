"""Tests for the REMOVAL of animation settings from the API (2026-12-07).

User order 2026-12-07 ~12:48 Tehran (launch day): the animation
settings are gone from the API surface entirely —

  * GET /api/v1/users/me/preferences returns NO animation_scope or
    animation_parts keys.
  * PUT /users/me/preferences carrying animation_scope or
    animation_parts is rejected with 400 (for every admin, whatever
    their permissions — there is no scope mechanism left to gate).
  * No other endpoint reads or writes them. The stored columns
    (SiteSettings.animation_scope / animation_parts_global,
    AdminPreference.animation_parts) stay in the DB DORMANT and
    unwired: a GET/PUT must leave their stored values untouched.
  * The light accent colour cycle is now fixed and always-on,
    frontend-only; the backend has no animation settings at all.

No test contacts NfSen, a device, WHMCS, or any real notification channel.
"""
from core.tests.helpers import (
    auth_client,
    ensure_test_env,
    grant_perms,
    make_admin,
    super_admin_with_perms,
)

ensure_test_env()

from django.test import TestCase

from core.models import AdminPreference, SiteSettings
from core.models_generated import AdminRoles, RolePermissions, Roles
from core.rate_limit import reset_rate_limits

PREFERENCE_KEYS = {
    "admin_id", "theme_mode", "theme_preset", "theme_custom",
    "calendar_system", "weather_city", "weather_country",
    "weather_latitude", "weather_longitude",
}


def _payload(**extra):
    body = {"theme_mode": "auto", "theme_preset": "default",
            "theme_custom": {}}
    body.update(extra)
    return body


class AnimationRemovedFromApiTests(TestCase):

    @classmethod
    def setUpTestData(cls):
        cls.boss = make_admin("anim_boss")
        super_admin_with_perms(cls.boss, (
            "services.read", "settings.manage"))
        # A plain admin with NO settings.manage permission, on its own
        # role (the shared super_admin role must not leak the perm).
        cls.viewer = make_admin("anim_viewer")
        role = Roles.objects.get_or_create(
            code="anim_plain", defaults={"name_en": "plain"})[0]
        grant_perms(role, ["services.read"])
        AdminRoles.objects.create(admin_id=cls.viewer, role_id=role)

    def setUp(self):
        # The global in-memory IP/user throttle (60/min) is shared across
        # test cases; reset it so each test starts with a fresh budget.
        reset_rate_limits()
        self.boss_client = auth_client("anim_boss")
        self.viewer_client = auth_client("anim_viewer")

    def _get(self, client=None):
        return (client or self.boss_client).get(
            "/api/v1/users/me/preferences")

    def _put(self, client=None, **extra):
        return (client or self.boss_client).put(
            "/api/v1/users/me/preferences", _payload(**extra),
            content_type="application/json")

    def _site(self):
        site, _ = SiteSettings.objects.get_or_create(id=1, defaults={})
        return site

    # ---------------------------------------------------------- GET ----

    def test_get_returns_no_animation_keys(self):
        for client in (self.boss_client, self.viewer_client):
            data = self._get(client).json()
            self.assertNotIn("animation_scope", data)
            self.assertNotIn("animation_parts", data)
            self.assertEqual(set(data), PREFERENCE_KEYS)

    def test_get_still_returns_theme_calendar_weather(self):
        data = self._get().json()
        self.assertEqual(data["theme_mode"], "auto")
        self.assertEqual(data["theme_preset"], "default")
        self.assertEqual(data["calendar_system"], "jalali")

    # ---------------------------------------------------------- PUT ----

    def test_put_with_animation_parts_400(self):
        bad = self._put(animation_parts={"sway": False})
        self.assertEqual(bad.status_code, 400, bad.content)
        # A settings.manage admin gets the same 400 — there is no
        # scope mechanism left to gate.
        bad_viewer = self._put(self.viewer_client,
                               animation_parts={"accents": False})
        self.assertEqual(bad_viewer.status_code, 400, bad_viewer.content)

    def test_put_with_animation_scope_400(self):
        bad = self._put(animation_scope="per_admin")
        self.assertEqual(bad.status_code, 400, bad.content)
        bad_global = self._put(animation_scope="global")
        self.assertEqual(bad_global.status_code, 400, bad_global.content)
        bad_viewer = self._put(self.viewer_client,
                               animation_scope="per_admin")
        self.assertEqual(bad_viewer.status_code, 400, bad_viewer.content)

    def test_put_with_both_animation_keys_400(self):
        bad = self._put(animation_scope="global",
                        animation_parts={"sway": False})
        self.assertEqual(bad.status_code, 400, bad.content)

    def test_rejected_animation_put_changes_nothing(self):
        before = self._get().json()
        self._put(animation_parts={"sway": False})
        self._put(animation_scope="per_admin")
        self.assertEqual(self._get().json(), before)

    def test_plain_put_without_animation_keys_still_works(self):
        put = self._put(theme_mode="dark")
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(put.json()["theme_mode"], "dark")
        self.assertNotIn("animation_scope", put.json())
        self.assertNotIn("animation_parts", put.json())
        self.assertEqual(self._get().json()["theme_mode"], "dark")

    # ------------------------------------------------------ dormant ----

    def test_dormant_columns_untouched_by_get_and_put(self):
        site = self._site()
        site.animation_scope = "per_admin"
        site.animation_parts_global = {"sway": True, "accents": False}
        site.save()
        pref, _ = AdminPreference.objects.get_or_create(admin=self.boss)
        pref.animation_parts = {"sway": True}
        pref.save()
        self._get()
        self._put(theme_mode="dark")
        site.refresh_from_db()
        self.assertEqual(site.animation_scope, "per_admin")
        self.assertEqual(site.animation_parts_global,
                         {"sway": True, "accents": False})
        pref.refresh_from_db()
        self.assertEqual(pref.animation_parts, {"sway": True})


class RolelessAdminAnimationTests(TestCase):
    """An admin created the way the installer creates one — username /
    email / password only, NO roles at all — gets 400 (not 403) for
    animation keys, and a plain PUT still works."""

    @classmethod
    def setUpTestData(cls):
        cls.bare = make_admin("anim_bare")

    def setUp(self):
        # Same shared-throttle reset as AnimationRemovedFromApiTests above.
        reset_rate_limits()
        self.bare_client = auth_client("anim_bare")

    def _put(self, **extra):
        return self.bare_client.put(
            "/api/v1/users/me/preferences", _payload(**extra),
            content_type="application/json")

    def test_roleless_admin_animation_keys_400(self):
        self.assertEqual(
            self._put(animation_scope="per_admin").status_code, 400)
        self.assertEqual(
            self._put(animation_parts={"sway": False}).status_code, 400)

    def test_roleless_admin_plain_put_works(self):
        put = self._put(theme_mode="dark")
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(put.json()["theme_mode"], "dark")


class SeedSuperAdminMigrationTests(TestCase):
    """Migration 0030: a fresh DB gets the super_admin role with every
    permission code, and the first admin holds the role when no admin
    holds it yet."""

    def test_seed_assigns_super_admin_to_first_admin(self):
        import importlib

        from django.apps import apps

        first = make_admin("anim_first")
        second = make_admin("anim_second")
        mod = importlib.import_module("core.migrations.0030_seed_super_admin")
        mod.seed(apps, None)
        role = Roles.objects.get(code="super_admin")
        granted = set(RolePermissions.objects.filter(
            role_id=role).values_list("permission_id__code", flat=True))
        for code in mod.PERMISSION_CODES:
            self.assertIn(code, granted)
        self.assertTrue(
            AdminRoles.objects.filter(admin_id=first, role_id=role).exists())
        self.assertFalse(
            AdminRoles.objects.filter(admin_id=second, role_id=role).exists())
        # Idempotent: a second run changes nothing.
        mod.seed(apps, None)
        self.assertEqual(
            AdminRoles.objects.filter(admin_id=first, role_id=role).count(), 1)
