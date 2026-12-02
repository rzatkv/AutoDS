// Per-admin weather location persistence (user, 2026-12-02): the
// admin's own city + country (weather is per-admin) is stored
// server-side in the same preferences row as the theme and the calendar
// system (GET/PUT /users/me/preferences, fields weather_city,
// weather_country, weather_latitude, weather_longitude) in real mode,
// and in localStorage in demo/mock mode — the same split as
// calendarPrefs.ts. Server wins after login; demo stays session-local.
//
// The Settings default city + country (set by the main admin) lives in
// localStorage only here; the Settings section agent owns the PUT
// /settings/weather/update call that persists it server-side.
import { apiGet, apiPut, getToken, isMockMode } from './api'
import { isDemoMode } from './config'
import { getCurrentThemePrefs } from './theme'
import { getStoredCalendarSystem } from './calendarPrefs'
import { TEHRAN_LOCATION, type WeatherLocation } from './weather'

const PROFILE_LOCATION_KEY = 'autods.weather.profile'
const DEFAULT_LOCATION_KEY = 'autods.weather.default'

function validLocation(value: unknown): WeatherLocation | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (
    typeof v.city !== 'string' ||
    typeof v.country !== 'string' ||
    typeof v.latitude !== 'number' ||
    typeof v.longitude !== 'number' ||
    !Number.isFinite(v.latitude) ||
    !Number.isFinite(v.longitude) ||
    v.latitude < -90 ||
    v.latitude > 90 ||
    v.longitude < -180 ||
    v.longitude > 180
  ) {
    return null
  }
  return {
    city: v.city,
    country: v.country,
    latitude: v.latitude,
    longitude: v.longitude,
  }
}

function readStored(key: string): WeatherLocation | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    return validLocation(JSON.parse(raw))
  } catch {
    return null
  }
}

function writeStored(key: string, loc: WeatherLocation | null): void {
  if (typeof window === 'undefined') return
  if (loc === null) window.localStorage.removeItem(key)
  else window.localStorage.setItem(key, JSON.stringify(loc))
}

function serverSyncAllowed(): boolean {
  if (typeof window === 'undefined') return false
  if (isDemoMode() || isMockMode()) return false
  return getToken() !== null
}

function locationToPrefs(loc: WeatherLocation | null): Record<string, unknown> {
  return {
    ...getCurrentThemePrefs(),
    calendar_system: getStoredCalendarSystem(),
    weather_city: loc?.city ?? null,
    weather_country: loc?.country ?? null,
    weather_latitude: loc?.latitude ?? null,
    weather_longitude: loc?.longitude ?? null,
  }
}

/** The admin's own stored city, or null when none is set. */
export function getStoredProfileLocation(): WeatherLocation | null {
  return readStored(PROFILE_LOCATION_KEY)
}

/** Local-only cache of the profile location (used after a server sync
 * so the value survives without a PUT back to the server). */
export function cacheProfileLocation(loc: WeatherLocation | null): void {
  writeStored(PROFILE_LOCATION_KEY, loc)
}

/**
 * Persist the admin's own city: localStorage always (demo fallback),
 * plus a server PUT with the full preferences object in real mode.
 * Passing null clears the stored city (falls back to the default).
 */
export function saveProfileLocation(loc: WeatherLocation | null): void {
  writeStored(PROFILE_LOCATION_KEY, loc)
  if (!serverSyncAllowed()) return
  apiPut('/users/me/preferences', locationToPrefs(loc)).catch(() => undefined)
}

/** Pull the server profile location; null when unavailable (demo/mock
 * mode, no token, fetch failure, or no location stored server-side) —
 * the local value stays untouched. */
export async function loadProfileLocationFromServer(): Promise<WeatherLocation | null> {
  if (!serverSyncAllowed()) return null
  try {
    const { data } = await apiGet<{
      weather_city?: unknown
      weather_country?: unknown
      weather_latitude?: unknown
      weather_longitude?: unknown
    }>('/users/me/preferences')
    return validLocation({
      city: data?.weather_city,
      country: data?.weather_country,
      latitude: data?.weather_latitude,
      longitude: data?.weather_longitude,
    })
  } catch {
    return null
  }
}

/** The main admin's default city (Settings), localStorage only. */
export function getStoredDefaultLocation(): WeatherLocation | null {
  return readStored(DEFAULT_LOCATION_KEY)
}

/** Store the Settings default city (localStorage only; the Settings
 * section agent owns the server-side PUT). */
export function saveDefaultLocation(loc: WeatherLocation | null): void {
  writeStored(DEFAULT_LOCATION_KEY, loc)
}

/**
 * Effective location: the admin's own city wins, then the Settings
 * default, then Tehran when no city is set anywhere (user, 2026-12-02).
 */
export function resolveLocation(
  profile: WeatherLocation | null,
  def: WeatherLocation | null,
): WeatherLocation {
  return profile ?? def ?? TEHRAN_LOCATION
}
