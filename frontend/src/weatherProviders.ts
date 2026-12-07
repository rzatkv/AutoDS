// Multi-provider weather layer for the seasonal + weather-driven
// background (user, 2026-12-02): several weather providers — free (no
// key) and keyed — selectable system-wide in Settings (the Settings UI
// + backend own the selection UI and the key storage); the per-admin
// city still decides WHERE the weather is for (see locationPrefs.ts).
//
// The key NEVER reaches the browser in real mode: the frontend never
// calls a provider directly. It calls the backend proxy
// GET /weather/current (which does the provider calls + fallback chain
// server-side) and POST /settings/weather/test for the connection test.
// In canned-data mode there is no backend, so the frontend calls
// Open-Meteo directly (free, no key); a keyed provider in the canned
// build returns deterministic canned data instead — no real key, no
// real call.
import { apiGet, apiPost, isCannedDataMode } from './api'
import { loadWeather } from './useWeather'
import {
  fetchCurrentWeather,
  type WeatherKind,
  type WeatherLocation,
  type WeatherState,
} from './weather'

export type WeatherProviderId = 'open-meteo' | 'openweathermap' | 'weatherapi'

export interface WeatherProviderInfo {
  id: WeatherProviderId
  name: string
  needsKey: boolean
  website: string
}

export const WEATHER_PROVIDERS: WeatherProviderInfo[] = [
  { id: 'open-meteo', name: 'Open-Meteo', needsKey: false, website: 'https://open-meteo.com' },
  { id: 'openweathermap', name: 'OpenWeatherMap', needsKey: true, website: 'https://openweathermap.org' },
  { id: 'weatherapi', name: 'WeatherAPI', needsKey: true, website: 'https://www.weatherapi.com' },
]

const WEATHER_KINDS: readonly string[] = ['clear', 'cloudy', 'rain', 'snow', 'thunder', 'fog']

function isWeatherKind(value: unknown): value is WeatherKind {
  return typeof value === 'string' && (WEATHER_KINDS as readonly string[]).includes(value)
}

/** True when the value is one of the known provider ids. */
export function isWeatherProviderId(value: unknown): value is WeatherProviderId {
  return WEATHER_PROVIDERS.some((p) => p.id === value)
}

export interface WeatherProviderConfig {
  provider: WeatherProviderId
  apiKey: string | null
}

/**
 * The apiKey field is ONLY used for the canned-data path and for SENDING
 * a newly entered key to the backend on save (owned by the Settings
 * agent). A stored key is never read back from the server — the server
 * only returns has_key / key_hint — so a config loaded from the server
 * always carries apiKey: null.
 */
export const DEFAULT_PROVIDER_CONFIG: WeatherProviderConfig = {
  provider: 'open-meteo',
  apiKey: null,
}

const PROVIDER_CONFIG_KEY = 'autods.weather.provider'

function validConfig(value: unknown): WeatherProviderConfig | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (!isWeatherProviderId(v.provider)) return null
  return {
    provider: v.provider,
    apiKey: typeof v.apiKey === 'string' ? v.apiKey : null,
  }
}

/** Stored provider config (localStorage), or the Open-Meteo default. */
export function getStoredProviderConfig(): WeatherProviderConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_PROVIDER_CONFIG }
  try {
    const raw = window.localStorage.getItem(PROVIDER_CONFIG_KEY)
    if (!raw) return { ...DEFAULT_PROVIDER_CONFIG }
    return validConfig(JSON.parse(raw)) ?? { ...DEFAULT_PROVIDER_CONFIG }
  } catch {
    return { ...DEFAULT_PROVIDER_CONFIG }
  }
}

/** Persist the provider config locally (canned-data source of truth). */
export function saveProviderConfigLocal(config: WeatherProviderConfig): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(
    PROVIDER_CONFIG_KEY,
    JSON.stringify({ provider: config.provider, apiKey: config.apiKey ?? null }),
  )
}

/**
 * Pull the system provider config from the server
 * (GET /settings/weather/provider → { provider, has_key, key_hint }).
 * Returns null in canned-data mode (localStorage is the source there) and on
 * any failure or unknown provider id. The key itself is never
 * returned, so apiKey is always null here.
 */
export async function loadProviderConfigFromServer(): Promise<WeatherProviderConfig | null> {
  if (isCannedDataMode()) return null
  try {
    const { data } = await apiGet<{
      provider?: unknown
      has_key?: unknown
      key_hint?: unknown
    }>('/settings/weather/provider')
    if (!isWeatherProviderId(data?.provider)) return null
    return { provider: data.provider, apiKey: null }
  } catch {
    return null
  }
}

/**
 * Effective config: server first in real mode, localStorage otherwise
 * (and as the fallback when the server has nothing stored yet).
 */
export async function loadEffectiveProviderConfig(): Promise<WeatherProviderConfig> {
  const stored = getStoredProviderConfig()
  if (isCannedDataMode()) return stored
  return (await loadProviderConfigFromServer()) ?? stored
}

/** Deterministic canned weather for a keyed provider: no real key,
 * no real call — the canned build just needs a plausible live-looking state. */
export const CANNED_KEYED_WEATHER = {
  kind: 'clear' as WeatherKind,
  windSpeedKmh: 10,
  windDirectionDeg: 90,
  temperatureC: 22,
}

/**
 * Canned-data-mode loader (the hook uses the backend proxy in real mode
 * instead). Keyed provider → deterministic canned data above; Open-Meteo
 * → the existing loadWeather (direct fetch + season-only fallback).
 * Never throws.
 */
export async function loadWeatherWithFallback(
  location: WeatherLocation,
  config: WeatherProviderConfig,
): Promise<WeatherState> {
  if (config.provider !== 'open-meteo') {
    return {
      ...CANNED_KEYED_WEATHER,
      location,
      source: 'live',
      fetchedAt: Date.now(),
      provider: config.provider,
      fallbackUsed: false,
    }
  }
  const state = await loadWeather(location)
  return {
    ...state,
    provider: state.source === 'live' ? 'open-meteo' : 'none',
    fallbackUsed: state.source !== 'live',
  }
}

export type WeatherProviderTestResult =
  | { ok: true; kind: WeatherKind; temperatureC: number | null; city: string }
  | { ok: false; reason: 'invalid-key' | 'unreachable' | 'unknown' }

/**
 * Map a thrown error onto a test reason. fetchCurrentWeather throws
 * `Open-Meteo forecast <status>` on a non-OK response, so the status
 * is recoverable from the message; the backend proxy (apiPost) throws
 * `API <status>: <detail>`. Network failures surface as a TypeError
 * (real fetch) or an 'offline'-style message.
 */
function reasonFromError(error: unknown): 'invalid-key' | 'unreachable' | 'unknown' {
  const message = error instanceof Error ? error.message : String(error)
  if (/\b401\b|\b403\b/.test(message)) return 'invalid-key'
  if (
    error instanceof TypeError ||
    /failed to fetch|network|timeout|abort|offline|not reachable/i.test(message)
  ) {
    return 'unreachable'
  }
  return 'unknown'
}

/**
 * Test the configured provider for a location. REAL mode: the backend
 * tests the stored key server-side (POST /settings/weather/test) and
 * the response is mapped onto kind / temperature / city. CANNED-DATA
 * mode: Open-Meteo → a real direct fetch (a genuine reachability
 * proof); keyed → canned success, no call. Never throws.
 */
export async function testWeatherProvider(
  config: WeatherProviderConfig,
  location: WeatherLocation,
): Promise<WeatherProviderTestResult> {
  if (!isCannedDataMode()) {
    try {
      const { data } = await apiPost<{
        ok?: unknown
        kind?: unknown
        temperature_c?: unknown
        temperatureC?: unknown
        city?: unknown
        reason?: unknown
      }>('/settings/weather/test', {})
      // The backend returns HTTP 200 with {ok:false, reason} on a
      // failed test (see backend core/services_round.py
      // test_weather_provider) — a 2xx alone is NOT success.
      if (data?.ok === false) {
        const reason = data?.reason
        return {
          ok: false,
          reason:
            reason === 'invalid-key' || reason === 'unreachable' || reason === 'unknown'
              ? reason
              : 'unknown',
        }
      }
      return {
        ok: true,
        kind: isWeatherKind(data?.kind) ? data.kind : 'clear',
        temperatureC:
          typeof data?.temperature_c === 'number'
            ? data.temperature_c
            : typeof data?.temperatureC === 'number'
              ? data.temperatureC
              : null,
        city: typeof data?.city === 'string' && data.city ? data.city : location.city,
      }
    } catch (error) {
      return { ok: false, reason: reasonFromError(error) }
    }
  }
  if (config.provider !== 'open-meteo') {
    return { ok: true, kind: 'clear', temperatureC: 22, city: location.city }
  }
  try {
    const live = await fetchCurrentWeather(location)
    return { ok: true, kind: live.kind, temperatureC: live.temperatureC, city: location.city }
  } catch (error) {
    return { ok: false, reason: reasonFromError(error) }
  }
}

/** Dispatched on window after the provider is changed in Settings, so
 * the background refetches immediately instead of waiting for the
 * next 45-minute refresh (same pattern as
 * WEATHER_LOCATION_CHANGE_EVENT in useWeather.ts). */
export const WEATHER_PROVIDER_CHANGE_EVENT = 'autods-weather-provider-change'
