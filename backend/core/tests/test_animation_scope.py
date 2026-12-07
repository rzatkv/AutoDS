"""Tests for the animation scope mode + accentCycle toggle (2026-12-06).

Backend contract (GET/PUT /api/v1/users/me/preferences):
  * ``animation_parts`` gains the 10th part ``accentCycle`` (all 10
    default ON).
  * ``animation_scope`` is "global" (default, fresh DB) or "per_admin",
    stored on the SiteSettings singleton (id=1).
  * Global scope: the effective parts come from
    SiteSettings.animation_parts_global and EVERY admin sees them; a
    settings.manage admin's PUT writes that shared store.
  * Per-admin scope: the effective parts come from the admin's own
    AdminPreference row (the old behaviour).
  * Only a settings.manage admin may change the scope (403 otherwise);
    a bad scope value is 400; unknown part keys / non-boolean values
    are still 400. A scope change WITHOUT parts touches neither parts
    store, and flipping the scope preserves both configs.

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
from core.services_new import ANIMATION_PART_IDS, DEFAULT_ANIMATION_PARTS

ALL_PARTS = dict(DEFAULT_ANIMATION_PARTS)


def _payload(**extra):
    body = {"theme_mode": "auto", "theme_preset": "default",
            "theme_custom": {}}
    body.update(extra)
    return body


class AnimationScopeTests(TestCase):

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

    # ------------------------------------------------------- defaults ----

    def test_scope_defaults_to_global_and_accent_cycle_present(self):
        data = self._get().json()
        self.assertEqual(data["animation_scope"], "global")
        self.assertEqual(data["animation_parts"], ALL_PARTS)
        self.assertIn("accentCycle", ANIMATION_PART_IDS)
        self.assertTrue(data["animation_parts"]["accentCycle"])

    def test_accent_cycle_accepted_in_put_and_returned_in_get(self):
        put = self._put(animation_parts={"accentCycle": False})
        self.assertEqual(put.status_code, 200, put.content)
        self.assertFalse(put.json()["animation_parts"]["accentCycle"])
        self.assertTrue(put.json()["animation_parts"]["accents"])
        again = self._get().json()
        self.assertFalse(again["animation_parts"]["accentCycle"])
        # Global scope: the shared store holds it, the own row is
        # untouched.
        self.assertFalse(self._site().animation_parts_global["accentCycle"])
        pref = AdminPreference.objects.get(admin=self.boss)
        self.assertNotIn("accentCycle", pref.animation_parts)

    def test_unknown_part_still_400(self):
        bad = self._put(animation_parts={"nope": True})
        self.assertEqual(bad.status_code, 400, bad.content)
        bad_value = self._put(animation_parts={"accentCycle": "yes"})
        self.assertEqual(bad_value.status_code, 400, bad_value.content)

    # ---------------------------------------------------------- scope ----

    def test_scope_validation_bad_value_400(self):
        bad = self._put(animation_scope="everyone")
        self.assertEqual(bad.status_code, 400, bad.content)
        self.assertEqual(self._get().json()["animation_scope"], "global")

    def test_non_privileged_scope_change_403(self):
        denied = self._put(self.viewer_client, animation_scope="per_admin")
        self.assertEqual(denied.status_code, 403, denied.content)
        self.assertEqual(self._get().json()["animation_scope"], "global")
        # The viewer's own parts PUT is still allowed (it just routes
        # to their own row — see test_non_privileged_parts below).

    def test_scope_change_without_parts_touches_neither_store(self):
        # Seed a global config first.
        self.assertEqual(
            self._put(animation_parts={"sway": False}).status_code, 200)
        self.assertFalse(self._site().animation_parts_global["sway"])
        # Flip the scope alone: neither store changes.
        flipped = self._put(animation_scope="per_admin")
        self.assertEqual(flipped.status_code, 200, flipped.content)
        self.assertEqual(flipped.json()["animation_scope"], "per_admin")
        self.assertFalse(self._site().animation_parts_global["sway"])
        pref = AdminPreference.objects.get(admin=self.boss)
        self.assertNotIn("sway", pref.animation_parts)
        # Flip back alone: still untouched.
        back = self._put(animation_scope="global")
        self.assertEqual(back.status_code, 200, back.content)
        self.assertFalse(self._site().animation_parts_global["sway"])
        self.assertFalse(back.json()["animation_parts"]["sway"])

    # -------------------------------------------------------- routing ----

    def test_global_mode_routing_shared_store_seen_by_other_admin(self):
        put = self._put(animation_parts={"sway": False, "aurora": False})
        self.assertEqual(put.status_code, 200, put.content)
        site = self._site()
        self.assertFalse(site.animation_parts_global["sway"])
        self.assertFalse(site.animation_parts_global["aurora"])
        pref = AdminPreference.objects.get(admin=self.boss)
        self.assertNotIn("sway", pref.animation_parts)
        # A DIFFERENT admin sees the same global parts.
        other = self._get(self.viewer_client).json()
        self.assertEqual(other["animation_scope"], "global")
        self.assertFalse(other["animation_parts"]["sway"])
        self.assertFalse(other["animation_parts"]["aurora"])
        self.assertTrue(other["animation_parts"]["clouds"])

    def test_per_admin_routing_own_row_only(self):
        self.assertEqual(
            self._put(animation_scope="per_admin").status_code, 200)
        put = self._put(animation_parts={"clouds": False})
        self.assertEqual(put.status_code, 200, put.content)
        self.assertFalse(put.json()["animation_parts"]["clouds"])
        pref = AdminPreference.objects.get(admin=self.boss)
        self.assertFalse(pref.animation_parts["clouds"])
        site = self._site()
        self.assertNotIn("clouds", site.animation_parts_global)
        # Another admin still sees all-ON parts.
        other = self._get(self.viewer_client).json()
        self.assertEqual(other["animation_scope"], "per_admin")
        self.assertTrue(other["animation_parts"]["clouds"])

    def test_non_privileged_parts_in_global_mode_go_to_own_row(self):
        # The viewer has no settings.manage: their PUT is accepted but
        # must NOT touch the shared store — it lands on their own row,
        # invisible while the scope is global.
        put = self._put(self.viewer_client, animation_parts={"aurora": False})
        self.assertEqual(put.status_code, 200, put.content)
        # In global mode the viewer still sees the shared (all-ON) set.
        self.assertTrue(put.json()["animation_parts"]["aurora"])
        self.assertNotIn("aurora", self._site().animation_parts_global)
        pref = AdminPreference.objects.get(admin=self.viewer)
        self.assertFalse(pref.animation_parts["aurora"])
        # Flip to per_admin: the viewer's stored choice surfaces.
        self.assertEqual(
            self._put(animation_scope="per_admin").status_code, 200)
        mine = self._get(self.viewer_client).json()
        self.assertFalse(mine["animation_parts"]["aurora"])
        self.assertTrue(mine["animation_parts"]["clouds"])

    def test_scope_change_and_parts_in_same_payload_resolve_after_flip(self):
        # Flip global -> per_admin AND send parts: the parts must land
        # on the own row (the resolved scope), not the shared store.
        put = self._put(animation_scope="per_admin",
                        animation_parts={"sway": False})
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(put.json()["animation_scope"], "per_admin")
        self.assertFalse(put.json()["animation_parts"]["sway"])
        self.assertNotIn("sway", self._site().animation_parts_global)
        self.assertFalse(
            AdminPreference.objects.get(admin=self.boss)
            .animation_parts["sway"])
        # Flip back per_admin -> global AND send parts: the parts must
        # land on the shared store this time.
        put = self._put(animation_scope="global",
                        animation_parts={"sway": False, "clouds": False})
        self.assertEqual(put.status_code, 200, put.content)
        self.assertFalse(self._site().animation_parts_global["sway"])
        self.assertFalse(self._site().animation_parts_global["clouds"])
        # The own row still holds the earlier per-admin value.
        self.assertFalse(
            AdminPreference.objects.get(admin=self.boss)
            .animation_parts["sway"])

    def test_scope_flip_preserves_both_configs(self):
        # Global config: sway OFF.
        self._put(animation_parts={"sway": False})
        # Flip to per_admin and set a personal config: clouds OFF.
        self._put(animation_scope="per_admin")
        self._put(animation_parts={"clouds": False})
        mine = self._get().json()
        self.assertTrue(mine["animation_parts"]["sway"])
        self.assertFalse(mine["animation_parts"]["clouds"])
        # Flip back to global: the global config is intact.
        back = self._put(animation_scope="global").json()
        self.assertFalse(back["animation_parts"]["sway"])
        self.assertTrue(back["animation_parts"]["clouds"])
        # And flip once more: the personal config is intact too.
        again = self._put(animation_scope="per_admin").json()
        self.assertTrue(again["animation_parts"]["sway"])
        self.assertFalse(again["animation_parts"]["clouds"])

    # ---------------------------------------------------------- merge ----

    def test_effective_parts_merge_drops_unknown_and_non_bool(self):
        # Hand-craft a dirty global store straight in the DB.
        site = self._site()
        site.animation_parts_global = {
            "sway": False, "bogus": True, "clouds": "yes",
            "accentCycle": False}
        site.save()
        data = self._get().json()
        self.assertFalse(data["animation_parts"]["sway"])
        self.assertFalse(data["animation_parts"]["accentCycle"])
        self.assertTrue(data["animation_parts"]["clouds"])
        self.assertNotIn("bogus", data["animation_parts"])
        # Same merge for the per-admin store.
        self._put(animation_scope="per_admin")
        pref = AdminPreference.objects.get(admin=self.boss)
        pref.animation_parts = {"aurora": False, "nope": True,
                                "sway": 1}
        pref.save()
        data = self._get().json()
        self.assertFalse(data["animation_parts"]["aurora"])
        self.assertTrue(data["animation_parts"]["sway"])
        self.assertNotIn("nope", data["animation_parts"])

    def test_invalid_stored_scope_degrades_to_global(self):
        site = self._site()
        site.animation_scope = "bogus"
        site.animation_parts_global = {"sway": False}
        site.save()
        data = self._get().json()
        self.assertEqual(data["animation_scope"], "global")
        self.assertFalse(data["animation_parts"]["sway"])


class InstallerAdminNoRoleTests(TestCase):
    """An admin created the way the installer creates one — username /
    email / password only, NO roles at all — must not be able to change
    the global scope, and a parts PUT must not move the shared global
    store (2026-12-07: this was the live bug — everything ON and
    unchangeable in global mode)."""

    @classmethod
    def setUpTestData(cls):
        cls.bare = make_admin("anim_bare")

    def setUp(self):
        # Same shared-throttle reset as AnimationScopeTests above.
        reset_rate_limits()
        self.bare_client = auth_client("anim_bare")

    def _get(self, client=None):
        return (client or self.bare_client).get(
            "/api/v1/users/me/preferences")

    def _put(self, client=None, **extra):
        return (client or self.bare_client).put(
            "/api/v1/users/me/preferences", _payload(**extra),
            content_type="application/json")

    def _site(self):
        site, _ = SiteSettings.objects.get_or_create(id=1, defaults={})
        return site

    def test_roleless_admin_scope_change_403(self):
        denied = self._put(animation_scope="per_admin")
        self.assertEqual(denied.status_code, 403, denied.content)
        self.assertEqual(self._get().json()["animation_scope"], "global")

    def test_roleless_admin_parts_put_leaves_global_store_untouched(self):
        put = self._put(animation_parts={"sway": False})
        self.assertEqual(put.status_code, 200, put.content)
        # The PUT was accepted but routed to the invisible own row.
        self.assertNotIn("sway", self._site().animation_parts_global)
        # GET in global mode still shows the shared all-ON set.
        self.assertTrue(put.json()["animation_parts"]["sway"])
        self.assertTrue(self._get().json()["animation_parts"]["sway"])
        pref = AdminPreference.objects.get(admin=self.bare)
        self.assertFalse(pref.animation_parts["sway"])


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
