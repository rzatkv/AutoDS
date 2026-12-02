"""Weather location tests — per-admin profile city (GET/PUT
/users/me/preferences, weather_* fields) and the Settings default city
(GET /settings/weather, PUT /settings/weather/update).

The profile city lives on the AdminPreference row (same row as the
theme + calendar system); the default lives on the site-settings
singleton (SiteSettings.weather_*, Tehran by default). The default
endpoints are admin-only (settings.manage), like the site settings.

Test-env note: same patched test-header pattern as test_panel_name.py.
"""
from core.tests.helpers import ensure_test_env, solve_captcha  # noqa: E402

ensure_test_env()

from django.test import Client, TestCase  # noqa: E402
from core.rate_limit import reset_rate_limits  # noqa: E402
from core.models import Admin, AdminPreference, SiteSettings  # noqa: E402
from core.models_generated import (  # noqa: E402
    AdminRoles,
    Permissions,
    RolePermissions,
    Roles,
)


def make_admin(username, password="Check-It-99"):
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


class WeatherLocationTests(TestCase):

    def setUp(self):
        reset_rate_limits()
        self.password = "Check-It-99"

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("weatheradmin", "Check-It-99")
        role = Roles.objects.get_or_create(
            code="super_admin", defaults={"name_en": "super admin"})[0]
        role.name_fa = role.name_fa or "مدیر کل"
        role.save(update_fields=["name_fa"])
        grant(role, "settings.manage")
        AdminRoles.objects.create(admin_id=cls.admin, role_id=role)
        cls.plain_admin = make_admin("weatherplain", "Check-It-99")
        plain_role = Roles.objects.get_or_create(
            code="weather_plain", defaults={"name_en": "plain"})[0]
        AdminRoles.objects.create(admin_id=cls.plain_admin, role_id=plain_role)

    def headers(self, username="weatheradmin"):
        """Log in and return Bearer <redacted> (SessionAuthentication reads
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

    def test_preferences_default_has_no_profile_city(self):
        headers = self.headers()
        data = Client().get("/api/v1/users/me/preferences", **headers).json()
        self.assertIsNone(data["weather_city"])
        self.assertIsNone(data["weather_country"])
        self.assertIsNone(data["weather_latitude"])
        self.assertIsNone(data["weather_longitude"])

    def test_preferences_round_trip_city(self):
        client = Client()
        headers = self.headers()
        response = client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "auto", "theme_preset": "default", "theme_custom": {},
             "weather_city": "Paris", "weather_country": "France",
             "weather_latitude": 48.8566, "weather_longitude": 2.3522},
            content_type="application/json", **headers)
        self.assertEqual(response.status_code, 200, response.content[:300])
        data = response.json()
        self.assertEqual(data["weather_city"], "Paris")
        self.assertEqual(data["weather_country"], "France")
        self.assertEqual(data["weather_latitude"], 48.8566)
        self.assertEqual(data["weather_longitude"], 2.3522)
        # Stored server-side on the per-admin row.
        pref = AdminPreference.objects.get(admin=self.admin)
        self.assertEqual(pref.weather_city, "Paris")
        # A theme-only save afterwards keeps the city (partial update).
        client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "dark", "theme_preset": "default", "theme_custom": {}},
            content_type="application/json", **headers)
        self.assertEqual(
            Client().get("/api/v1/users/me/preferences", **headers).json()["weather_city"],
            "Paris")

    def test_preferences_null_city_clears_location(self):
        client = Client()
        headers = self.headers()
        client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "auto", "theme_preset": "default", "theme_custom": {},
             "weather_city": "Paris", "weather_country": "France",
             "weather_latitude": 48.8566, "weather_longitude": 2.3522},
            content_type="application/json", **headers)
        response = client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "auto", "theme_preset": "default", "theme_custom": {},
             "weather_city": None, "weather_country": None,
             "weather_latitude": None, "weather_longitude": None},
            content_type="application/json", **headers)
        self.assertEqual(response.status_code, 200, response.content[:300])
        data = response.json()
        self.assertIsNone(data["weather_city"])
        self.assertIsNone(data["weather_latitude"])

    def test_preferences_city_without_coordinates_rejected(self):
        client = Client()
        headers = self.headers()
        response = client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "auto", "theme_preset": "default", "theme_custom": {},
             "weather_city": "Paris", "weather_country": "France"},
            content_type="application/json", **headers)
        self.assertEqual(response.status_code, 400, response.content[:300])

    def test_preferences_bad_latitude_rejected(self):
        client = Client()
        headers = self.headers()
        response = client.put(
            "/api/v1/users/me/preferences",
            {"theme_mode": "auto", "theme_preset": "default", "theme_custom": {},
             "weather_city": "Paris", "weather_country": "France",
             "weather_latitude": 91, "weather_longitude": 2.3522},
            content_type="application/json", **headers)
        self.assertEqual(response.status_code, 400, response.content[:300])

    def test_weather_default_is_tehran_initially(self):
        headers = self.headers()
        data = Client().get("/api/v1/settings/weather", **headers).json()
        self.assertEqual(data["city"], "Tehran")
        self.assertEqual(data["country"], "Iran")
        self.assertEqual(data["latitude"], 35.6892)
        self.assertEqual(data["longitude"], 51.389)

    def test_weather_default_round_trip(self):
        client = Client()
        headers = self.headers()
        response = client.put(
            "/api/v1/settings/weather/update",
            {"city": "Berlin", "country": "Germany",
             "latitude": 52.52, "longitude": 13.405},
            content_type="application/json", **headers)
        self.assertEqual(response.status_code, 200, response.content[:300])
        data = response.json()
        self.assertEqual(data["city"], "Berlin")
        self.assertEqual(data["country"], "Germany")
        self.assertEqual(
            client.get("/api/v1/settings/weather", **headers).json()["city"], "Berlin")
        cfg = SiteSettings.objects.get(id=1)
        self.assertEqual(cfg.weather_city, "Berlin")

    def test_weather_default_requires_coordinates(self):
        client = Client()
        headers = self.headers()
        response = client.put(
            "/api/v1/settings/weather/update",
            {"city": "Berlin", "country": "Germany"},
            content_type="application/json", **headers)
        self.assertEqual(response.status_code, 400, response.content[:300])

    def test_weather_default_requires_admin_perm(self):
        client = Client()
        plain_headers = self.headers("weatherplain")
        response = client.get("/api/v1/settings/weather", **plain_headers)
        self.assertEqual(response.status_code, 403, response.content[:300])
        response = client.put(
            "/api/v1/settings/weather/update",
            {"city": "Berlin", "country": "Germany",
             "latitude": 52.52, "longitude": 13.405},
            content_type="application/json", **plain_headers)
        self.assertEqual(response.status_code, 403, response.content[:300])
