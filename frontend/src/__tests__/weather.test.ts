// Weather/season core (user, 2026-12-02): season logic, WMO mapping,
// location resolution, Open-Meteo fetch mapping + fallback.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import {
  getSeason,
  searchCities,
  TEHRAN_LOCATION,
  fetchCurrentWeather,
  weatherCodeToKind,
  WEATHER_REFRESH_MS,
  type WeatherLocation,
} from '../weather'
import { resolveLocation } from '../locationPrefs'
import { loadWeather, useWeather } from '../useWeather'

const TEHRAN: WeatherLocation = TEHRAN_LOCATION
const SYDNEY: WeatherLocation = { city: 'Sydney', country: 'Australia', latitude: -33.8688, longitude: 151.2093 }
const QUITO: WeatherLocation = { city: 'Quito', country: 'Ecuador', latitude: -0.1807, longitude: -78.4678 }

function dateInMonth(monthIndex: number): Date {
  return new Date(2026, monthIndex, 15)
}

describe('getSeason', () => {
  it('northern hemisphere: all 12 months incl. boundaries', () => {
    // 15th of each month: Mar 15 is still winter, Jun 15 still spring,
    // Sep 15 still summer, Dec 15 still autumn (astronomical seasons).
    const expected = [
      'winter', 'winter', 'winter', 'spring', 'spring', 'spring',
      'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn',
    ] as const
    for (let m = 0; m < 12; m++) {
      expect(getSeason(35.6892, dateInMonth(m)), `month ${m + 1}`).toBe(expected[m])
    }
    // Boundary days (user, 2026-12-02): Dec 2 / Azar 11 is autumn.
    expect(getSeason(35.6892, new Date(2026, 11, 2))).toBe('autumn')
    expect(getSeason(35.6892, new Date(2026, 11, 21))).toBe('autumn')
    expect(getSeason(35.6892, new Date(2026, 11, 22))).toBe('winter')
    expect(getSeason(35.6892, new Date(2026, 2, 20))).toBe('winter')
    expect(getSeason(35.6892, new Date(2026, 2, 21))).toBe('spring')
    expect(getSeason(35.6892, new Date(2026, 5, 21))).toBe('spring')
    expect(getSeason(35.6892, new Date(2026, 5, 22))).toBe('summer')
    expect(getSeason(35.6892, new Date(2026, 8, 22))).toBe('summer')
    expect(getSeason(35.6892, new Date(2026, 8, 23))).toBe('autumn')
    expect(getSeason(35.6892, new Date(2026, 1, 28))).toBe('winter')
    expect(getSeason(35.6892, new Date(2026, 10, 30))).toBe('autumn')
    expect(getSeason(35.6892, new Date(2026, 5, 1))).toBe('spring')
    expect(getSeason(35.6892, new Date(2026, 8, 1))).toBe('summer')
  })

  it('southern hemisphere: inverted, all 12 months', () => {
    const expected = [
      'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn',
      'winter', 'winter', 'winter', 'spring', 'spring', 'spring',
    ] as const
    for (let m = 0; m < 12; m++) {
      expect(getSeason(-33.8688, dateInMonth(m)), `month ${m + 1}`).toBe(expected[m])
    }
    // Sydney in June is winter, in December summer (inverted).
    expect(getSeason(SYDNEY.latitude, new Date(2026, 5, 22))).toBe('winter')
    expect(getSeason(SYDNEY.latitude, new Date(2026, 11, 25))).toBe('summer')
    // Boundary days, inverted: Jun 15 is autumn, Dec 15 is spring.
    expect(getSeason(-33.8688, new Date(2026, 5, 15))).toBe('autumn')
    expect(getSeason(-33.8688, new Date(2026, 11, 15))).toBe('spring')
    expect(getSeason(-33.8688, new Date(2026, 2, 1))).toBe('summer')
    expect(getSeason(-33.8688, new Date(2026, 5, 1))).toBe('autumn')
  })

  it('near-equator follows hemisphere by sign (deterministic)', () => {
    expect(getSeason(0, dateInMonth(0))).toBe('winter') // lat 0 → northern
    expect(getSeason(5, dateInMonth(6))).toBe('summer')
    expect(getSeason(-5, dateInMonth(6))).toBe('winter')
    expect(getSeason(QUITO.latitude, dateInMonth(0))).toBe('summer')
    expect(getSeason(9.9, dateInMonth(11))).toBe('autumn') // Dec 15 → autumn
    expect(getSeason(-9.9, dateInMonth(11))).toBe('spring')
  })

  it('defaults to today without throwing', () => {
    expect(['spring', 'summer', 'autumn', 'winter']).toContain(getSeason(35.6892))
  })
})

describe('weatherCodeToKind', () => {
  it('maps every listed WMO code', () => {
    const cases: Array<[number, ReturnType<typeof weatherCodeToKind>]> = [
      [0, 'clear'], [1, 'clear'],
      [2, 'cloudy'], [3, 'cloudy'],
      [45, 'fog'], [48, 'fog'],
      [51, 'rain'], [53, 'rain'], [55, 'rain'], [56, 'rain'], [57, 'rain'],
      [61, 'rain'], [63, 'rain'], [65, 'rain'], [66, 'rain'], [67, 'rain'],
      [80, 'rain'], [81, 'rain'], [82, 'rain'],
      [71, 'snow'], [73, 'snow'], [75, 'snow'], [77, 'snow'], [85, 'snow'], [86, 'snow'],
      [95, 'thunder'], [96, 'thunder'], [99, 'thunder'],
    ]
    for (const [code, kind] of cases) {
      expect(weatherCodeToKind(code), `code ${code}`).toBe(kind)
    }
  })

  it('unknown codes fall back to clear', () => {
    for (const code of [4, 10, 44, 49, 50, 58, 70, 76, 83, 84, 90, 100, -1, 999]) {
      expect(weatherCodeToKind(code), `code ${code}`).toBe('clear')
    }
  })
})

describe('resolveLocation', () => {
  const def: WeatherLocation = { city: 'Paris', country: 'France', latitude: 48.8566, longitude: 2.3522 }
  const profile: WeatherLocation = { city: 'Berlin', country: 'Germany', latitude: 52.52, longitude: 13.405 }

  it('profile > default > Tehran', () => {
    expect(resolveLocation(profile, def)).toBe(profile)
    expect(resolveLocation(null, def)).toBe(def)
    expect(resolveLocation(null, null)).toBe(TEHRAN_LOCATION)
    expect(resolveLocation(profile, null)).toBe(profile)
  })
})

describe('fetchCurrentWeather', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  function okResponse(current: Record<string, unknown>) {
    return { ok: true, json: async () => ({ current }) }
  }

  it('maps a live Open-Meteo payload (Tehran, verified live 2026-12-02: code 1, 12.2C, wind 5.1 km/h from 266 deg)', async () => {
    fetchMock.mockResolvedValue(okResponse({
      temperature_2m: 12.2, weather_code: 1, wind_speed_10m: 5.1, wind_direction_10m: 266,
    }))
    const result = await fetchCurrentWeather(TEHRAN)
    expect(result).toEqual({ kind: 'clear', windSpeedKmh: 5.1, windDirectionDeg: 266, temperatureC: 12.2 })
    const url = String(fetchMock.mock.calls[0][0])
    expect(url).toBe(
      'https://api.open-meteo.com/v1/forecast?latitude=35.6892&longitude=51.389' +
      '&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m&timezone=auto',
    )
  })

  it('maps rain / snow / thunder / fog codes from the payload', async () => {
    const cases: Array<[number, string]> = [[65, 'rain'], [75, 'snow'], [95, 'thunder'], [45, 'fog'], [3, 'cloudy']]
    for (const [code, kind] of cases) {
      fetchMock.mockResolvedValue(okResponse({
        temperature_2m: 3, weather_code: code, wind_speed_10m: 20, wind_direction_10m: 90,
      }))
      await expect(fetchCurrentWeather(SYDNEY)).resolves.toMatchObject({ kind })
    }
  })

  it('throws on non-OK status, missing weather_code, and network failure', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    await expect(fetchCurrentWeather(TEHRAN)).rejects.toThrow('500')
    fetchMock.mockResolvedValue(okResponse({ temperature_2m: 10 }))
    await expect(fetchCurrentWeather(TEHRAN)).rejects.toThrow('weather_code')
    fetchMock.mockRejectedValue(new Error('offline'))
    await expect(fetchCurrentWeather(TEHRAN)).rejects.toThrow('offline')
  })

  it('throws after the 8s timeout when fetch hangs', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      })
    }))
    const pending = fetchCurrentWeather(TEHRAN)
    const assertion = expect(pending).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(8000)
    await assertion
  })

  it('forwards an external abort signal', async () => {
    const controller = new AbortController()
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      })
    }))
    const pending = fetchCurrentWeather(TEHRAN, controller.signal)
    controller.abort()
    await expect(pending).rejects.toThrow()
  })
})

describe('searchCities', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('queries the Open-Meteo geocoding API and maps results', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [
          { name: 'Tehran', country: 'Iran', country_code: 'IR', latitude: 35.6892, longitude: 51.389 },
          { name: 'Tehran', country: 'United States', country_code: 'US', latitude: 33.1, longitude: -96.1 },
        ],
      }),
    })
    const results = await searchCities('تهران', 'fa')
    expect(results).toHaveLength(2)
    expect(results[0]).toEqual({
      name: 'Tehran', country: 'Iran', countryCode: 'IR', latitude: 35.6892, longitude: 51.389,
    })
    const url = String(fetchMock.mock.calls[0][0])
    expect(url).toBe(
      'https://geocoding-api.open-meteo.com/v1/search?name=%D8%AA%D9%87%D8%B1%D8%A7%D9%86&count=8&language=fa&format=json',
    )
  })

  it('returns [] on any failure and never throws', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    await expect(searchCities('Tehran')).resolves.toEqual([])
    fetchMock.mockRejectedValue(new Error('offline'))
    await expect(searchCities('Tehran')).resolves.toEqual([])
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) })
    await expect(searchCities('Tehran')).resolves.toEqual([])
    await expect(searchCities('   ')).resolves.toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(3) // blank query never fetches
  })
})

describe('loadWeather fallback', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('returns live state on success', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        current: { temperature_2m: 12.2, weather_code: 1, wind_speed_10m: 5.1, wind_direction_10m: 266 },
      }),
    })
    const state = await loadWeather(TEHRAN)
    expect(state.source).toBe('live')
    expect(state.kind).toBe('clear')
    expect(state.temperatureC).toBe(12.2)
    expect(state.location).toBe(TEHRAN)
  })

  it('returns the season-only fallback on rejection', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    const state = await loadWeather(TEHRAN)
    expect(state).toMatchObject({
      kind: 'clear', windSpeedKmh: 0, windDirectionDeg: 0, temperatureC: null,
      location: TEHRAN, source: 'season-only',
    })
    expect(typeof state.fetchedAt).toBe('number')
  })

  it('returns the season-only fallback on timeout', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      })
    }))
    const pending = loadWeather(TEHRAN)
    await vi.advanceTimersByTimeAsync(8000)
    const state = await pending
    expect(state.source).toBe('season-only')
    expect(state.kind).toBe('clear')
  })
})

describe('WEATHER_REFRESH_MS', () => {
  it('is 45 minutes', () => {
    expect(WEATHER_REFRESH_MS).toBe(45 * 60 * 1000)
  })
})

describe('useWeather hook', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    window.localStorage.clear()
  })

  it('returns the season and falls back to season-only when the fetch fails', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    const { result, unmount } = renderHook(() => useWeather())
    await waitFor(() => expect(result.current.loading).toBe(false))
    // December in Tehran (northern hemisphere) is winter.
    expect(result.current.season).toBe(getSeason(TEHRAN.latitude, new Date()))
    expect(result.current.weather.source).toBe('season-only')
    expect(result.current.weather.kind).toBe('clear')
    expect(result.current.weather.location).toEqual(TEHRAN_LOCATION)
    unmount()
  })

  it('returns live weather on success and refetches on location change', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        current: { temperature_2m: 12.2, weather_code: 1, wind_speed_10m: 5.1, wind_direction_10m: 266 },
      }),
    })
    const { result, unmount } = renderHook(() => useWeather())
    await waitFor(() => expect(result.current.weather.source).toBe('live'))
    expect(result.current.weather.temperatureC).toBe(12.2)

    const { saveProfileLocation } = await import('../locationPrefs')
    const { WEATHER_LOCATION_CHANGE_EVENT } = await import('../useWeather')
    act(() => {
      saveProfileLocation(SYDNEY)
      window.dispatchEvent(new Event(WEATHER_LOCATION_CHANGE_EVENT))
    })
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0]))
      expect(urls.some((u) => u.includes('latitude=-33.8688'))).toBe(true)
    })
    expect(result.current.weather.location.city).toBe('Sydney')
    unmount()
  })
})
