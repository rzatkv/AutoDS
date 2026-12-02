// Seasonal + live-weather core for the weather-driven background
// (user, 2026-12-02): the background follows the season and the live
// weather of the admin's city. Season is computed locally (offline);
// live weather comes from Open-Meteo (free, no API key, CORS open).
// Open-Meteo reachability from Iran is UNVERIFIED, so every consumer
// must treat the live fetch as best-effort: fetchCurrentWeather throws
// on any failure and the caller (useWeather / loadWeather) falls back
// to a season-only state — the app never breaks when the fetch fails.
import type { WeatherProviderId } from './weatherProviders'
export type Season = 'spring' | 'summer' | 'autumn' | 'winter'

/**
 * Season for a latitude on a date. Astronomical seasons, northern
 * hemisphere (user, 2026-12-02): spring Mar 21–Jun 21, summer Jun 22–
 * Sep 22, autumn Sep 23–Dec 21, winter Dec 22–Mar 20 — i.e. by Shamsi
 * month: Farvardin/Ordibehesht/Khordad spring, Tir/Mordad/Shahrivar
 * summer, Mehr/Aban/Azar autumn, Dey/Bahman/Esfand winter (so Dec 2 /
 * Azar 11 is autumn, not winter). Southern hemisphere inverted. Near
 * the equator (|lat| < 10) there is no strong season, but the result
 * still follows the hemisphere by sign so it stays deterministic
 * (lat >= 0 → northern, lat < 0 → southern).
 */
export function getSeason(latitude: number, date: Date = new Date()): Season {
  const month = date.getMonth() // 0 = January
  const day = date.getDate()
  const northern: Season =
    (month === 2 && day >= 21) || month === 3 || month === 4 || (month === 5 && day <= 21)
      ? 'spring'
      : (month === 5 && day >= 22) || month === 6 || month === 7 || (month === 8 && day <= 22)
        ? 'summer'
        : (month === 8 && day >= 23) || month === 9 || month === 10 || (month === 11 && day <= 21)
          ? 'autumn'
          : 'winter'
  if (latitude >= 0) return northern
  // Southern hemisphere: invert.
  return northern === 'winter' ? 'summer'
    : northern === 'spring' ? 'autumn'
    : northern === 'summer' ? 'winter'
    : 'spring'
}

export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'snow' | 'thunder' | 'fog'

const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82])
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86])
const THUNDER_CODES = new Set([95, 96, 99])

/** WMO weather code → kind. Unknown codes fall back to 'clear' (the
 * season-only look) rather than failing. */
export function weatherCodeToKind(code: number): WeatherKind {
  if (code === 0 || code === 1) return 'clear'
  if (code === 2 || code === 3) return 'cloudy'
  if (code === 45 || code === 48) return 'fog'
  if (RAIN_CODES.has(code)) return 'rain'
  if (SNOW_CODES.has(code)) return 'snow'
  if (THUNDER_CODES.has(code)) return 'thunder'
  return 'clear'
}

export interface WeatherLocation {
  city: string
  country: string
  latitude: number
  longitude: number
}

/** Default location when no city is set anywhere (user, 2026-12-02). */
export const TEHRAN_LOCATION: WeatherLocation = {
  city: 'Tehran',
  country: 'Iran',
  latitude: 35.6892,
  longitude: 51.389,
}

export interface WeatherState {
  kind: WeatherKind
  windSpeedKmh: number
  windDirectionDeg: number
  temperatureC: number | null
  location: WeatherLocation
  source: 'live' | 'season-only'
  fetchedAt: number
  /** Provider that supplied the live data ('none' when season-only). */
  provider?: WeatherProviderId | 'none'
  /** True when the configured provider failed and season-only was used. */
  fallbackUsed?: boolean
}

const OPEN_METEO_FORECAST = 'https://api.open-meteo.com/v1/forecast'
const FETCH_TIMEOUT_MS = 8000

/**
 * Current weather for a location from Open-Meteo. Throws on any failure
 * (network, non-OK status, malformed payload, timeout, abort) — the
 * caller falls back to season-only. The 8s timeout is enforced with an
 * AbortController so a hung request cannot stall the UI.
 */
export async function fetchCurrentWeather(
  location: WeatherLocation,
  signal?: AbortSignal,
): Promise<{
  kind: WeatherKind
  windSpeedKmh: number
  windDirectionDeg: number
  temperatureC: number | null
}> {
  const url =
    `${OPEN_METEO_FORECAST}?latitude=${location.latitude}` +
    `&longitude=${location.longitude}` +
    `&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m&timezone=auto`
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) {
      throw new Error(`Open-Meteo forecast ${response.status}`)
    }
    const payload = (await response.json()) as {
      current?: {
        temperature_2m?: unknown
        weather_code?: unknown
        wind_speed_10m?: unknown
        wind_direction_10m?: unknown
      }
    }
    const current = payload?.current
    if (!current || typeof current.weather_code !== 'number') {
      throw new Error('Open-Meteo forecast: missing current weather_code')
    }
    return {
      kind: weatherCodeToKind(current.weather_code),
      windSpeedKmh: typeof current.wind_speed_10m === 'number' ? current.wind_speed_10m : 0,
      windDirectionDeg:
        typeof current.wind_direction_10m === 'number' ? current.wind_direction_10m : 0,
      temperatureC: typeof current.temperature_2m === 'number' ? current.temperature_2m : null,
    }
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
}

export interface CitySuggestion {
  name: string
  country: string
  countryCode: string
  latitude: number
  longitude: number
}

const OPEN_METEO_GEOCODING = 'https://geocoding-api.open-meteo.com/v1/search'

/**
 * City search for the location picker (Open-Meteo geocoding API).
 * Never throws: any failure returns [] so the picker just shows no
 * suggestions instead of breaking.
 */
export async function searchCities(
  query: string,
  lang: 'fa' | 'en' = 'fa',
  signal?: AbortSignal,
): Promise<CitySuggestion[]> {
  const trimmed = query.trim()
  if (!trimmed) return []
  const url =
    `${OPEN_METEO_GEOCODING}?name=${encodeURIComponent(trimmed)}` +
    `&count=8&language=${lang}&format=json`
  try {
    const response = await fetch(url, { signal })
    if (!response.ok) return []
    const payload = (await response.json()) as {
      results?: Array<{
        name?: unknown
        country?: unknown
        country_code?: unknown
        latitude?: unknown
        longitude?: unknown
      }>
    }
    if (!Array.isArray(payload?.results)) return []
    return payload.results
      .filter(
        (r): r is { name: string; latitude: number; longitude: number } & Record<string, unknown> =>
          typeof r?.name === 'string' &&
          typeof r?.latitude === 'number' &&
          typeof r?.longitude === 'number',
      )
      .map((r) => ({
        name: r.name,
        country: typeof r.country === 'string' ? r.country : '',
        countryCode: typeof r.country_code === 'string' ? r.country_code : '',
        latitude: r.latitude,
        longitude: r.longitude,
      }))
  } catch {
    return []
  }
}

/** Live-weather refresh cadence (45 minutes). */
export const WEATHER_REFRESH_MS = 45 * 60 * 1000
