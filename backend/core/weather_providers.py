"""Multi-provider live weather (user, 2026-12-02): the backend proxy
for the seasonal/live-weather background.

Architecture: the browser NEVER calls a keyed provider directly and
NEVER receives the full API key. The frontend calls GET
/weather/current and this module calls the provider server-side with
the stored key (AES-256-GCM encrypted at rest, core.crypto — same
pattern as the SMTP password).

Providers: 'open-meteo' (free, no key), 'openweathermap' (keyed),
'weatherapi' (keyed). Fallback chain for the proxy: the selected
provider -> Open-Meteo (free) -> season-only marker (the app never
breaks). The test endpoint calls ONLY the selected provider (no
fallback) so a bad key is reported honestly.

All provider calls use stdlib urllib (like core.auth_social_captcha)
with an 8s timeout. ``opener`` is injectable (a callable like
urlopen) so tests can stub the network without touching the code.
"""
import json
import urllib.error
import urllib.parse
import urllib.request

WEATHER_PROVIDERS = ("open-meteo", "openweathermap", "weatherapi")
PROVIDER_TIMEOUT_SECONDS = 8

OPEN_METEO_FORECAST = "https://api.open-meteo.com/v1/forecast"
OPENWEATHERMAP_CURRENT = "https://api.openweathermap.org/data/2.5/weather"
WEATHERAPI_CURRENT = "https://api.weatherapi.com/v1/current.json"

# WMO weather codes -> kind (mirrors frontend/src/weather.ts).
_RAIN_CODES = {51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82}
_SNOW_CODES = {71, 73, 75, 77, 85, 86}
_THUNDER_CODES = {95, 96, 99}

# WeatherAPI condition codes -> kind (spec, 2026-12-02).
_WEATHERAPI_CLOUDY = {1003, 1006, 1009}
_WEATHERAPI_FOG = {1030, 1135, 1140}
_WEATHERAPI_RAIN = {1063, 1150, 1153, 1180, 1183, 1186, 1189, 1192, 1195,
                    1198, 1201, 1240, 1243, 1246}
_WEATHERAPI_SNOW = {1066, 1069, 1072, 1114, 1117, 1204, 1207, 1210, 1213,
                    1216, 1219, 1222, 1225, 1237, 1255, 1258, 1261, 1264}
_WEATHERAPI_THUNDER = {1087, 1273, 1276, 1279, 1282}


class WeatherProviderError(Exception):
    """A provider call failed. ``reason`` is one of the test-endpoint
    reasons: 'invalid-key' (provider HTTP 401/403), 'unreachable'
    (network/timeout), 'unknown' (anything else)."""

    def __init__(self, reason, message=""):
        super().__init__(message or reason)
        self.reason = reason


def weather_code_to_kind(code):
    """WMO weather code -> kind (mirrors frontend/src/weather.ts)."""
    if code in (0, 1):
        return "clear"
    if code in (2, 3):
        return "cloudy"
    if code in (45, 48):
        return "fog"
    if code in _RAIN_CODES:
        return "rain"
    if code in _SNOW_CODES:
        return "snow"
    if code in _THUNDER_CODES:
        return "thunder"
    return "clear"


def openweathermap_id_to_kind(weather_id):
    """OpenWeatherMap condition id -> kind (spec, 2026-12-02)."""
    if 200 <= weather_id < 300:
        return "thunder"
    if 300 <= weather_id < 400 or 500 <= weather_id < 600:
        return "rain"
    if 600 <= weather_id < 700:
        return "snow"
    if 700 <= weather_id < 800:
        return "fog"
    if weather_id == 800:
        return "clear"
    if 801 <= weather_id <= 804:
        return "cloudy"
    return "clear"


def weatherapi_code_to_kind(code):
    """WeatherAPI condition code -> kind (spec, 2026-12-02)."""
    if code == 1000:
        return "clear"
    if code in _WEATHERAPI_CLOUDY:
        return "cloudy"
    if code in _WEATHERAPI_FOG:
        return "fog"
    if code in _WEATHERAPI_RAIN:
        return "rain"
    if code in _WEATHERAPI_SNOW:
        return "snow"
    if code in _WEATHERAPI_THUNDER:
        return "thunder"
    return "clear"


def _fetch_json(url, opener=None):
    """GET a JSON payload. HTTP 401/403 -> invalid-key; network/timeout
    -> unreachable; any other failure -> unknown. The URL (which may
    carry an API key in its query string) is NEVER included in the
    raised message — keys must not leak into logs or error responses."""
    opener = opener or urllib.request.urlopen
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    try:
        with opener(request, timeout=PROVIDER_TIMEOUT_SECONDS) as response:
            raw = response.read()
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            raise WeatherProviderError("invalid-key", "provider rejected the API key")
        raise WeatherProviderError("unknown", "provider HTTP %s" % exc.code)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise WeatherProviderError("unreachable", "provider unreachable: %s" % exc.__class__.__name__)
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise WeatherProviderError("unknown", "provider returned malformed JSON")
    if not isinstance(payload, dict):
        raise WeatherProviderError("unknown", "provider returned a non-object payload")
    return payload


def _num(value, default=None):
    return value if isinstance(value, (int, float)) and value == value else default


def fetch_open_meteo(latitude, longitude, opener=None):
    """Current weather from Open-Meteo (free, no key) — same params as
    the frontend core (frontend/src/weather.ts fetchCurrentWeather)."""
    url = (
        "%s?latitude=%s&longitude=%s"
        "&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m"
        "&timezone=auto" % (
            OPEN_METEO_FORECAST,
            urllib.parse.quote(str(latitude)),
            urllib.parse.quote(str(longitude)),
        )
    )
    payload = _fetch_json(url, opener=opener)
    current = payload.get("current")
    if not isinstance(current, dict) or not isinstance(current.get("weather_code"), (int, float)):
        raise WeatherProviderError("unknown", "Open-Meteo response missing current weather_code")
    return {
        "kind": weather_code_to_kind(int(current["weather_code"])),
        "wind_speed_kmh": _num(current.get("wind_speed_10m"), 0) or 0,
        "wind_direction_deg": _num(current.get("wind_direction_10m"), 0) or 0,
        "temperature_c": _num(current.get("temperature_2m")),
    }


def fetch_openweathermap(latitude, longitude, api_key, opener=None):
    """Current weather from OpenWeatherMap (keyed). Wind comes back in
    m/s and is converted to km/h (x3.6)."""
    if not api_key:
        raise WeatherProviderError("invalid-key", "no OpenWeatherMap API key stored")
    url = (
        "%s?lat=%s&lon=%s&appid=%s&units=metric" % (
            OPENWEATHERMAP_CURRENT,
            urllib.parse.quote(str(latitude)),
            urllib.parse.quote(str(longitude)),
            urllib.parse.quote(str(api_key)),
        )
    )
    payload = _fetch_json(url, opener=opener)
    weather = payload.get("weather")
    if not isinstance(weather, list) or not weather or not isinstance(weather[0].get("id"), (int, float)):
        raise WeatherProviderError("unknown", "OpenWeatherMap response missing weather id")
    wind = payload.get("wind") if isinstance(payload.get("wind"), dict) else {}
    speed_ms = _num(wind.get("speed"), 0) or 0
    main = payload.get("main") if isinstance(payload.get("main"), dict) else {}
    return {
        "kind": openweathermap_id_to_kind(int(weather[0]["id"])),
        "wind_speed_kmh": round(speed_ms * 3.6, 1),
        "wind_direction_deg": _num(wind.get("deg"), 0) or 0,
        "temperature_c": _num(main.get("temp")),
    }


def fetch_weatherapi(latitude, longitude, api_key, opener=None):
    """Current weather from WeatherAPI (keyed)."""
    if not api_key:
        raise WeatherProviderError("invalid-key", "no WeatherAPI key stored")
    url = (
        "%s?key=%s&q=%s,%s&aqi=no" % (
            WEATHERAPI_CURRENT,
            urllib.parse.quote(str(api_key)),
            urllib.parse.quote(str(latitude)),
            urllib.parse.quote(str(longitude)),
        )
    )
    payload = _fetch_json(url, opener=opener)
    current = payload.get("current")
    if not isinstance(current, dict) or not isinstance(
            (current.get("condition") or {}).get("code"), (int, float)):
        raise WeatherProviderError("unknown", "WeatherAPI response missing current condition code")
    return {
        "kind": weatherapi_code_to_kind(int(current["condition"]["code"])),
        "wind_speed_kmh": _num(current.get("wind_kph"), 0) or 0,
        "wind_direction_deg": _num(current.get("wind_degree"), 0) or 0,
        "temperature_c": _num(current.get("temp_c")),
    }


_FETCHERS = {
    "open-meteo": lambda lat, lon, key, opener: fetch_open_meteo(lat, lon, opener=opener),
    "openweathermap": fetch_openweathermap,
    "weatherapi": fetch_weatherapi,
}


def fetch_provider_only(provider, api_key, latitude, longitude, opener=None):
    """One provider, no fallback — used by the connection test so a bad
    key is reported honestly instead of being masked by Open-Meteo."""
    if provider not in _FETCHERS:
        raise WeatherProviderError("unknown", "unknown weather provider")
    return _FETCHERS[provider](latitude, longitude, api_key, opener)


def fetch_current_weather(provider, api_key, latitude, longitude, opener=None):
    """Proxy fetch with the fallback chain: selected provider ->
    Open-Meteo (free) -> season-only marker. Returns (result, provider,
    fallback_used). ``result`` is the normalized live dict, or the
    season-only marker (kind 'clear' as a neutral placeholder — the
    frontend season-only state uses the same placeholder and ignores
    the kind, wind and temperature; see frontend/src/useWeather.ts
    seasonOnlyState)."""
    if provider in _FETCHERS and provider != "open-meteo":
        try:
            return fetch_provider_only(provider, api_key, latitude, longitude, opener), provider, False
        except WeatherProviderError:
            pass  # fall through to Open-Meteo, then season-only
    try:
        return fetch_open_meteo(latitude, longitude, opener), "open-meteo", provider != "open-meteo"
    except WeatherProviderError:
        return {
            "kind": "clear",
            "wind_speed_kmh": 0,
            "wind_direction_deg": 0,
            "temperature_c": None,
        }, "none", True
