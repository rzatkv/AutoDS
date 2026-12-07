// Live-weather hook for the seasonal + weather-driven background
// (user, 2026-12-02). Resolves the admin's city (own profile city,
// else the Settings default, else Tehran), fetches live weather for
// the system-selected provider, and refreshes every
// WEATHER_REFRESH_MS. On ANY failure (provider unreachable from Iran,
// timeout, bad payload, backend proxy down) it falls back to a
// season-only state — the background always has a season and the app
// never breaks. Never throws.
//
// Provider-aware: in real mode the frontend never calls a provider
// directly — it calls the backend proxy GET /weather/current, which
// does the provider calls + fallback chain server-side (see
// weatherProviders.ts). In canned-data mode it fetches via
// loadWeatherWithFallback (Open-Meteo direct, keyed providers canned).
//
// The hook refetches immediately when the admin saves a new city: the
// Profile/Settings save dispatches a `autods-weather-location-change`
// window event (see WEATHER_LOCATION_CHANGE_EVENT). It refetches the
// same way when the provider changes in Settings (the Settings save
// dispatches `autods-weather-provider-change`, see
// WEATHER_PROVIDER_CHANGE_EVENT).
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiGet, isCannedDataMode } from './api'
import {
  fetchCurrentWeather,
  getSeason,
  WEATHER_REFRESH_MS,
  type Season,
  type WeatherKind,
  type WeatherLocation,
  type WeatherState,
} from './weather'
import {
  getStoredProviderConfig,
  loadEffectiveProviderConfig,
  loadWeatherWithFallback,
  WEATHER_PROVIDER_CHANGE_EVENT,
  type WeatherProviderConfig,
} from './weatherProviders'
import {
  cacheProfileLocation,
  getStoredDefaultLocation,
  getStoredProfileLocation,
  loadProfileLocationFromServer,
  resolveLocation,
} from './locationPrefs'

/** Dispatched on window after the admin saves a new weather city, so
 * the background refetches immediately instead of waiting for the
 * next 45-minute refresh. */
export const WEATHER_LOCATION_CHANGE_EVENT = 'autods-weather-location-change'

export function seasonOnlyState(location: WeatherLocation): WeatherState {
  return {
    kind: 'clear',
    windSpeedKmh: 0,
    windDirectionDeg: 0,
    temperatureC: null,
    location,
    source: 'season-only',
    fetchedAt: Date.now(),
    provider: 'none',
    fallbackUsed: true,
  }
}

/**
 * Pure, unit-testable loader: live weather for a location, or the
 * season-only fallback on any failure. Never throws.
 */
export async function loadWeather(location: WeatherLocation): Promise<WeatherState> {
  try {
    const live = await fetchCurrentWeather(location)
    return { ...live, location, source: 'live', fetchedAt: Date.now() }
  } catch {
    return seasonOnlyState(location)
  }
}

/** Retry delays after a failed live-weather fetch (round 14, worker
 * 2): 5s, then 15s, then 45s — three retries after the initial
 * attempt before the hook settles on season-only until the next
 * 45-minute refresh. Exported for the tests. */
export const WEATHER_RETRY_DELAYS_MS = [5000, 15000, 45000]

function resolveStoredLocation(): WeatherLocation {
  return resolveLocation(getStoredProfileLocation(), getStoredDefaultLocation())
}

const BACKEND_KINDS: readonly string[] = ['clear', 'cloudy', 'rain', 'snow', 'thunder', 'fog']

/**
 * Real-mode fetch through the backend proxy
 * (GET /weather/current?latitude=..&longitude=..). The backend does
 * the provider calls + fallback chain server-side and returns
 * snake_case { kind, wind_speed_kmh, wind_direction_deg,
 * temperature_c, provider, fallback_used, source }. Never throws:
 * any failure (proxy down, bad payload) falls back to season-only.
 */
async function fetchBackendWeather(location: WeatherLocation): Promise<WeatherState> {
  try {
    const { data } = await apiGet<{
      kind?: unknown
      wind_speed_kmh?: unknown
      wind_direction_deg?: unknown
      temperature_c?: unknown
      provider?: unknown
      fallback_used?: unknown
      source?: unknown
    }>(
      `/weather/current?latitude=${location.latitude}&longitude=${location.longitude}`,
    )
    const kind: WeatherKind =
      typeof data?.kind === 'string' && (BACKEND_KINDS as readonly string[]).includes(data.kind)
        ? (data.kind as WeatherKind)
        : 'clear'
    const source: 'live' | 'season-only' = data?.source === 'live' ? 'live' : 'season-only'
    const provider =
      data?.provider === 'open-meteo' ||
      data?.provider === 'openweathermap' ||
      data?.provider === 'weatherapi' ||
      data?.provider === 'none'
        ? data.provider
        : source === 'live'
          ? 'open-meteo'
          : 'none'
    return {
      kind,
      windSpeedKmh: typeof data?.wind_speed_kmh === 'number' ? data.wind_speed_kmh : 0,
      windDirectionDeg: typeof data?.wind_direction_deg === 'number' ? data.wind_direction_deg : 0,
      temperatureC: typeof data?.temperature_c === 'number' ? data.temperature_c : null,
      location,
      source,
      fetchedAt: Date.now(),
      provider,
      fallbackUsed: data?.fallback_used === true || source === 'season-only',
    }
  } catch {
    return seasonOnlyState(location)
  }
}

export function useWeather(): { season: Season; weather: WeatherState; loading: boolean } {
  const [location, setLocation] = useState<WeatherLocation>(() => resolveStoredLocation())
  const [weather, setWeather] = useState<WeatherState>(() => seasonOnlyState(resolveStoredLocation()))
  const [loading, setLoading] = useState(true)
  const locationRef = useRef(location)
  locationRef.current = location
  const abortRef = useRef<AbortController | null>(null)
  // Retry-after-failure (round 14, worker 2): a failed live fetch must
  // NOT be the last word — the first load is exactly when a transient
  // Open-Meteo / proxy failure is most likely, and the old code waited
  // the full 45-minute refresh before trying again. After a
  // season-only result the fetch is retried at 5s / 15s / 45s (then it
  // settles until the next 45-minute refresh). A live result, a new
  // location, or a provider change resets the sequence.
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const retryAttemptRef = useRef(0)
  const retryLocationRef = useRef('')
  const clearRetry = useCallback(() => {
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
  }, [])
  // Current provider config (localStorage in canned-data mode, server in
  // real mode). A ref so the stable refresh callback always sees the
  // latest config without re-subscribing the interval / listeners.
  const configRef = useRef<WeatherProviderConfig>(getStoredProviderConfig())

  /** After a season-only (failed) result, schedule the next retry
   * with backoff; a live result resets the sequence. No-op once the
   * three delays are exhausted. */
  const maybeRetry = useCallback((loc: WeatherLocation, source: 'live' | 'season-only') => {
    if (source === 'live') {
      retryAttemptRef.current = 0
      return
    }
    const key = `${loc.latitude},${loc.longitude}`
    if (retryLocationRef.current !== key) {
      retryLocationRef.current = key
      retryAttemptRef.current = 0
    }
    const attempt = retryAttemptRef.current
    if (attempt < WEATHER_RETRY_DELAYS_MS.length) {
      retryAttemptRef.current = attempt + 1
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null
        void refreshRef.current(loc)
      }, WEATHER_RETRY_DELAYS_MS[attempt])
    }
  }, [])

  const refresh = useCallback(async (loc: WeatherLocation) => {
    abortRef.current?.abort()
    clearRetry()
    const controller = new AbortController()
    abortRef.current = controller
    try {
      // Real mode: backend proxy (keys never reach the browser).
      // Canned-data mode: Open-Meteo direct, keyed providers canned.
      // Neither path throws — both fall back to season-only internally.
      const state = isCannedDataMode()
        ? await loadWeatherWithFallback(loc, configRef.current)
        : await fetchBackendWeather(loc)
      if (!controller.signal.aborted) {
        setWeather(state)
        maybeRetry(loc, state.source)
      }
    } catch {
      if (!controller.signal.aborted) {
        setWeather(seasonOnlyState(loc))
        maybeRetry(loc, 'season-only')
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setLoading(false)
    }
  }, [clearRetry, maybeRetry])

  // Latest refresh, so a retry timer never calls a stale closure.
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh

  // Mount: server sync (server wins after login) for both the location
  // and the provider config, then the first fetch.
  useEffect(() => {
    let cancelled = false
    const initial = resolveStoredLocation()
    setLocation(initial)
    void (async () => {
      const [serverLoc, serverConfig] = await Promise.all([
        loadProfileLocationFromServer(),
        loadEffectiveProviderConfig(),
      ])
      if (cancelled) return
      configRef.current = serverConfig
      if (serverLoc) {
        cacheProfileLocation(serverLoc)
        setLocation(serverLoc)
        await refresh(serverLoc)
      } else {
        await refresh(initial)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [refresh])

  // Refresh every WEATHER_REFRESH_MS.
  useEffect(() => {
    const timer = setInterval(() => {
      void refresh(locationRef.current)
    }, WEATHER_REFRESH_MS)
    return () => clearInterval(timer)
  }, [refresh])

  // Refetch immediately after the admin saves a new city.
  useEffect(() => {
    const onChange = () => {
      const next = resolveStoredLocation()
      setLocation(next)
      retryAttemptRef.current = 0
      void refresh(next)
    }
    window.addEventListener(WEATHER_LOCATION_CHANGE_EVENT, onChange)
    return () => window.removeEventListener(WEATHER_LOCATION_CHANGE_EVENT, onChange)
  }, [refresh])

  // Refetch immediately after the provider changes in Settings.
  useEffect(() => {
    const onProviderChange = () => {
      void (async () => {
        configRef.current = await loadEffectiveProviderConfig()
        retryAttemptRef.current = 0
        void refresh(locationRef.current)
      })()
    }
    window.addEventListener(WEATHER_PROVIDER_CHANGE_EVENT, onProviderChange)
    return () => window.removeEventListener(WEATHER_PROVIDER_CHANGE_EVENT, onProviderChange)
  }, [refresh])

  // Abort any in-flight fetch and cancel a pending retry on unmount.
  useEffect(() => () => {
    abortRef.current?.abort()
    clearRetry()
  }, [clearRetry])

  return { season: getSeason(location.latitude), weather, loading }
}
