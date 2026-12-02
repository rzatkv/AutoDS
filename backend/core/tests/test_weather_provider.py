"""Multi-provider weather tests (user, 2026-12-02).

Storage: the provider API key is AES-256-GCM encrypted at rest
(core.crypto, same pattern as the SMTP password) and is NEVER
returned in full or logged — GET only exposes has_key + the last-4
hint. The backend proxies keyed providers server-side; the browser
never sees the key.

The network is stubbed by patching core.weather_providers._fetch_json
(the fetchers resolve it from module globals), so no test hits a real
provider.

Test-env note: same patched test-header pattern as test_panel_name.py.
"""
import json
import urllib.error
from unittest import mock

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
from core.weather_providers import (  # noqa: E402
    WeatherProviderError,
    _fetch_json,
    openweathermap_id_to_kind,
    weather_code_to_kind,
    weatherapi_code_to_kind,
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


OPEN_METEO_PAYLOAD = {
    "current": {"temperature_2m": 12.2, "weather_code": 0,
                "wind_speed_10m": 5.1, "wind_direction_10m": 266},
}
OWM_PAYLOAD = {
    "weather": [{"id": 800}],
    "wind": {"speed": 5, "deg": 180},
    "main": {"temp": 18.5},
}
WEATHERAPI_PAYLOAD = {
    "current": {"temp_c": 20.0, "wind_kph": 10.0, "wind_degree": 90,
                "condition": {"code": 1000}},
}


def fake_fetch_json(responses):
    """A _fetch_json stub: ``responses`` maps a URL substring to a
    payload dict or a WeatherProviderError to raise (the real
    _fetch_json's HTTP->reason mapping is covered by the unit tests
    below, which call it with fake openers)."""
    def _fake(url, opener=None):
        for needle, value in responses.items():
            if needle in url:
                if isinstance(value, Exception):
                    raise value
                return value
        raise AssertionError("unexpected provider URL: %s" % url)
    return _fake


class FakeHTTPResponse:
    """Minimal urlopen response for _fetch_json unit tests."""

    def __init__(self, body):
        self._body = body

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def http_error(url, code):
    return urllib.error.HTTPError(url, code, "error", {}, None)


class WeatherProviderTests(TestCase):

    def setUp(self):
        reset_rate_limits()
        self.password = "Check-It-99"

    @classmethod
    def setUpTestData(cls):
        cls.admin = make_admin("wxprovadmin", "Check-It-99")
        role = Roles.objects.get_or_create(
            code="super_admin", defaults={"name_en": "super admin"})[0]
        role.name_fa = role.name_fa or "مدیر کل"
        role.save(update_fields=["name_fa"])
        grant(role, "settings.manage")
        AdminRoles.objects.create(admin_id=cls.admin, role_id=role)
        cls.plain_admin = make_admin("wxprovplain", "Check-It-99")
        plain_role = Roles.objects.get_or_create(
            code="wxprov_plain", defaults={"name_en": "plain"})[0]
        AdminRoles.objects.create(admin_id=cls.plain_admin, role_id=plain_role)

    def headers(self, username="wxprovadmin"):
        client = Client()
        payload = {"identifier": username, "password": self.password}
        solved = solve_captcha(client)
        if solved:
            payload["captcha_challenge_id"], payload["captcha_answer"] = solved
        response = client.post(
            "/api/v1/auth/login", payload, content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content[:300])
        return {"HTTP_AUTHORIZATION": "Bearer " + response.json()["token"]}

    def put_provider(self, body, username="wxprovadmin"):
        return Client().put(
            "/api/v1/settings/weather/provider", body,
            content_type="application/json", **self.headers(username))

    def test_provider_get_default_is_open_meteo_without_key(self):
        data = Client().get(
            "/api/v1/settings/weather/provider", **self.headers()).json()
        self.assertEqual(data, {"provider": "open-meteo", "has_key": False,
                                "key_hint": None})

    def test_provider_put_round_trip_key_is_encrypted_and_masked(self):
        response = self.put_provider(
            {"provider": "openweathermap", "api_key": "sk-test-key-1234"})
        self.assertEqual(response.status_code, 200, response.content[:300])
        data = response.json()
        self.assertEqual(data["provider"], "openweathermap")
        self.assertTrue(data["has_key"])
        self.assertEqual(data["key_hint"], "••••1234")
        # The full key never appears in any response body.
        self.assertNotIn("sk-test-key-1234", response.content.decode())
        self.assertNotIn("sk-test-key-1234",
                         Client().get("/api/v1/settings/weather/provider",
                                      **self.headers()).content.decode())
        # Stored encrypted at rest — the blob is not the cleartext key.
        cfg = SiteSettings.objects.get(id=1)
        self.assertIsNotNone(cfg.weather_api_key_enc)
        self.assertNotEqual(bytes(cfg.weather_api_key_enc), b"sk-test-key-1234")
        self.assertNotIn(b"sk-test-key-1234", bytes(cfg.weather_api_key_enc))

    def test_provider_put_omitted_key_keeps_existing(self):
        self.put_provider({"provider": "openweathermap", "api_key": "sk-test-key-1234"})
        response = self.put_provider({"provider": "weatherapi"})
        self.assertEqual(response.status_code, 200, response.content[:300])
        self.assertEqual(response.json()["provider"], "weatherapi")
        self.assertTrue(response.json()["has_key"])
        self.assertEqual(response.json()["key_hint"], "••••1234")

    def test_provider_put_empty_key_clears(self):
        self.put_provider({"provider": "openweathermap", "api_key": "sk-test-key-1234"})
        response = self.put_provider({"provider": "openweathermap", "api_key": ""})
        self.assertEqual(response.status_code, 200, response.content[:300])
        self.assertFalse(response.json()["has_key"])
        self.assertIsNone(response.json()["key_hint"])
        self.assertIsNone(SiteSettings.objects.get(id=1).weather_api_key_enc)

    def test_provider_put_invalid_provider_rejected(self):
        response = self.put_provider({"provider": "darksky", "api_key": "x"})
        self.assertEqual(response.status_code, 400, response.content[:300])

    def test_provider_endpoints_require_admin_perm(self):
        plain = self.headers("wxprovplain")
        client = Client()
        self.assertEqual(
            client.get("/api/v1/settings/weather/provider", **plain).status_code, 403)
        self.assertEqual(
            client.put("/api/v1/settings/weather/provider",
                       {"provider": "open-meteo"}, content_type="application/json",
                       **plain).status_code, 403)
        self.assertEqual(
            client.post("/api/v1/settings/weather/test", {},
                        content_type="application/json", **plain).status_code, 403)

    @mock.patch("core.weather_providers._fetch_json")
    def test_test_endpoint_success_open_meteo(self, fetch_mock):
        fetch_mock.side_effect = fake_fetch_json(
            {"open-meteo": OPEN_METEO_PAYLOAD})
        response = Client().post(
            "/api/v1/settings/weather/test", {},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content[:300])
        self.assertEqual(response.json(), {
            "ok": True, "kind": "clear", "temperature_c": 12.2, "city": "Tehran"})

    @mock.patch("core.weather_providers._fetch_json")
    def test_test_endpoint_invalid_key_on_401(self, fetch_mock):
        self.put_provider({"provider": "openweathermap", "api_key": "bad-key"})
        fetch_mock.side_effect = fake_fetch_json(
            {"openweathermap": WeatherProviderError("invalid-key")})
        response = Client().post(
            "/api/v1/settings/weather/test", {},
            content_type="application/json", **self.headers())
        self.assertEqual(response.status_code, 200, response.content[:300])
        self.assertEqual(response.json(), {"ok": False, "reason": "invalid-key"})

    @mock.patch("core.weather_providers._fetch_json")
    def test_test_endpoint_unreachable_on_network_error(self, fetch_mock):
        fetch_mock.side_effect = fake_fetch_json(
            {"open-meteo": WeatherProviderError("unreachable")})
        response = Client().post(
            "/api/v1/settings/weather/test", {},
            content_type="application/json", **self.headers())
        self.assertEqual(response.json(), {"ok": False, "reason": "unreachable"})

    @mock.patch("core.weather_providers._fetch_json")
    def test_test_endpoint_uses_default_city(self, fetch_mock):
        cfg = SiteSettings.objects.get_or_create(id=1, defaults={})[0]
        cfg.weather_city = "Berlin"
        cfg.weather_country = "Germany"
        cfg.weather_latitude = 52.52
        cfg.weather_longitude = 13.405
        cfg.save()
        fetch_mock.side_effect = fake_fetch_json(
            {"open-meteo": OPEN_METEO_PAYLOAD})
        response = Client().post(
            "/api/v1/settings/weather/test", {},
            content_type="application/json", **self.headers())
        self.assertEqual(response.json()["city"], "Berlin")

    @mock.patch("core.weather_providers._fetch_json")
    def test_current_proxy_keyed_provider_success(self, fetch_mock):
        self.put_provider({"provider": "openweathermap", "api_key": "sk-test-key-1234"})
        fetch_mock.side_effect = fake_fetch_json({"openweathermap": OWM_PAYLOAD})
        response = Client().get(
            "/api/v1/weather/current?latitude=52.52&longitude=13.405",
            **self.headers())
        self.assertEqual(response.status_code, 200, response.content[:300])
        data = response.json()
        self.assertEqual(data["kind"], "clear")
        self.assertEqual(data["wind_speed_kmh"], 18.0)  # 5 m/s x 3.6
        self.assertEqual(data["wind_direction_deg"], 180)
        self.assertEqual(data["temperature_c"], 18.5)
        self.assertEqual(data["provider"], "openweathermap")
        self.assertFalse(data["fallback_used"])
        self.assertEqual(data["source"], "live")

    @mock.patch("core.weather_providers._fetch_json")
    def test_current_proxy_falls_back_to_open_meteo(self, fetch_mock):
        self.put_provider({"provider": "openweathermap", "api_key": "bad-key"})
        fetch_mock.side_effect = fake_fetch_json({
            "openweathermap": WeatherProviderError("invalid-key"),
            "open-meteo": OPEN_METEO_PAYLOAD,
        })
        response = Client().get(
            "/api/v1/weather/current?latitude=52.52&longitude=13.405",
            **self.headers())
        data = response.json()
        self.assertEqual(data["provider"], "open-meteo")
        self.assertTrue(data["fallback_used"])
        self.assertEqual(data["source"], "live")
        self.assertEqual(data["kind"], "clear")
        self.assertEqual(data["temperature_c"], 12.2)

    @mock.patch("core.weather_providers._fetch_json")
    def test_current_proxy_season_only_when_everything_fails(self, fetch_mock):
        fetch_mock.side_effect = fake_fetch_json({
            "open-meteo": WeatherProviderError("unreachable")})
        response = Client().get(
            "/api/v1/weather/current?latitude=35.6892&longitude=51.389",
            **self.headers())
        data = response.json()
        self.assertEqual(data["provider"], "none")
        self.assertTrue(data["fallback_used"])
        self.assertEqual(data["source"], "season-only")
        self.assertIsNone(data["temperature_c"])

    @mock.patch("core.weather_providers._fetch_json")
    def test_current_proxy_weatherapi_adapter(self, fetch_mock):
        self.put_provider({"provider": "weatherapi", "api_key": "wa-key-9999"})
        fetch_mock.side_effect = fake_fetch_json({"weatherapi": WEATHERAPI_PAYLOAD})
        response = Client().get(
            "/api/v1/weather/current?latitude=35.6892&longitude=51.389",
            **self.headers())
        data = response.json()
        self.assertEqual(data["provider"], "weatherapi")
        self.assertEqual(data["kind"], "clear")
        self.assertEqual(data["wind_speed_kmh"], 10.0)
        self.assertEqual(data["temperature_c"], 20.0)

    def test_current_proxy_requires_auth_and_valid_coords(self):
        client = Client()
        self.assertEqual(
            client.get("/api/v1/weather/current?latitude=1&longitude=2").status_code, 401)
        headers = self.headers()
        self.assertEqual(
            client.get("/api/v1/weather/current", **headers).status_code, 400)
        self.assertEqual(
            client.get("/api/v1/weather/current?latitude=91&longitude=2",
                       **headers).status_code, 400)
        self.assertEqual(
            client.get("/api/v1/weather/current?latitude=abc&longitude=2",
                       **headers).status_code, 400)

    def test_adapter_mappings(self):
        self.assertEqual(weather_code_to_kind(0), "clear")
        self.assertEqual(weather_code_to_kind(3), "cloudy")
        self.assertEqual(weather_code_to_kind(65), "rain")
        self.assertEqual(weather_code_to_kind(75), "snow")
        self.assertEqual(weather_code_to_kind(95), "thunder")
        self.assertEqual(weather_code_to_kind(45), "fog")
        self.assertEqual(weather_code_to_kind(999), "clear")
        self.assertEqual(openweathermap_id_to_kind(211), "thunder")
        self.assertEqual(openweathermap_id_to_kind(501), "rain")
        self.assertEqual(openweathermap_id_to_kind(601), "snow")
        self.assertEqual(openweathermap_id_to_kind(741), "fog")
        self.assertEqual(openweathermap_id_to_kind(800), "clear")
        self.assertEqual(openweathermap_id_to_kind(802), "cloudy")
        self.assertEqual(weatherapi_code_to_kind(1000), "clear")
        self.assertEqual(weatherapi_code_to_kind(1006), "cloudy")
        self.assertEqual(weatherapi_code_to_kind(1135), "fog")
        self.assertEqual(weatherapi_code_to_kind(1183), "rain")
        self.assertEqual(weatherapi_code_to_kind(1213), "snow")
        self.assertEqual(weatherapi_code_to_kind(1276), "thunder")

    def test_fetch_json_maps_http_401_to_invalid_key(self):
        def opener(request, timeout=None):
            raise http_error("https://api.openweathermap.org/x", 401)
        with self.assertRaises(WeatherProviderError) as ctx:
            _fetch_json("https://api.openweathermap.org/x", opener=opener)
        self.assertEqual(ctx.exception.reason, "invalid-key")

    def test_fetch_json_maps_http_403_to_invalid_key(self):
        def opener(request, timeout=None):
            raise http_error("https://api.weatherapi.com/x", 403)
        with self.assertRaises(WeatherProviderError) as ctx:
            _fetch_json("https://api.weatherapi.com/x", opener=opener)
        self.assertEqual(ctx.exception.reason, "invalid-key")

    def test_fetch_json_maps_network_error_to_unreachable(self):
        def opener(request, timeout=None):
            raise urllib.error.URLError("boom")
        with self.assertRaises(WeatherProviderError) as ctx:
            _fetch_json("https://api.open-meteo.com/x", opener=opener)
        self.assertEqual(ctx.exception.reason, "unreachable")

    def test_fetch_json_maps_other_http_errors_to_unknown(self):
        def opener(request, timeout=None):
            raise http_error("https://api.open-meteo.com/x", 500)
        with self.assertRaises(WeatherProviderError) as ctx:
            _fetch_json("https://api.open-meteo.com/x", opener=opener)
        self.assertEqual(ctx.exception.reason, "unknown")

    def test_fetch_json_parses_payload_and_never_leaks_the_url(self):
        def opener(request, timeout=None):
            return FakeHTTPResponse(b'{"current": {"weather_code": 0}}')
        payload = _fetch_json(
            "https://api.openweathermap.org/data/2.5/weather?appid=SECRETKEY",
            opener=opener)
        self.assertEqual(payload, {"current": {"weather_code": 0}})
        # The key must never appear in an error message.
        def failing_opener(request, timeout=None):
            raise http_error("https://x/?appid=SECRETKEY", 401)
        with self.assertRaises(WeatherProviderError) as ctx:
            _fetch_json("https://x/?appid=SECRETKEY", opener=failing_opener)
        self.assertNotIn("SECRETKEY", str(ctx.exception))
