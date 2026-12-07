// Multi-provider weather layer (user, 2026-12-02): provider
// registry, stored config, demo-path fallback (Open-Meteo direct,
// keyed providers mocked), backend-proxy mapping, test-helper reason
// mapping, and provider-change refetch through the hook.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import {
  getStoredProviderConfig,
  loadEffectiveProviderConfig,
  loadProviderConfigFromServer,
  loadWeatherWithFallback,
  saveProviderConfigLocal,
  testWeatherProvider,
  WEATHER_PROVIDER_CHANGE_EVENT,
  WEATHER_PROVIDERS,
  type WeatherProviderConfig,
} from '../weatherProviders'
import { TEHRAN_LOCATION, type WeatherLocation } from '../weather'
import { useWeather } from '../useWeather'

const apiMocks = vi.hoisted(() => ({
  isCannedDataMode: true,
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}))

// Only the api layer is stubbed; the real season/location helpers and
// the real Open-Meteo fetch mapping (via stubbed global fetch) stay
// intact, so the demo path is exercised end to end.
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return {
    ...actual,
    isCannedDataMode: () => apiMocks.isCannedDataMode,
    apiGet: apiMocks.apiGet,
    apiPost: apiMocks.apiPost,
  }
})

const TEHRAN: WeatherLocation = TEHRAN_LOCATION
const PARIS: WeatherLocation = { city: 'Paris', country: 'France', latitude: 48.8566, longitude: 2.3522 }

const fetchMock = vi.fn()

function okWeatherResponse(current: Record<string, unknown>) {
  return { ok: true, json: async () => ({ current }) }
}

const LIVE_TEHRAN = {
  temperature_2m: 12.2, weather_code: 1, wind_speed_10m: 5.1, wind_direction_10m: 266,
}

beforeEach(() => {
  apiMocks.isCannedDataMode = true
  apiMocks.apiGet.mockReset()
  apiMocks.apiPost.mockReset()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  window.localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  window.localStorage.clear()
})

describe('WEATHER_PROVIDERS registry', () => {
  it('lists exactly the three providers with key requirements and sites', () => {
    expect(WEATHER_PROVIDERS).toEqual([
      { id: 'open-meteo', name: 'Open-Meteo', needsKey: false, website: 'https://open-meteo.com' },
      { id: 'openweathermap', name: 'OpenWeatherMap', needsKey: true, website: 'https://openweathermap.org' },
      { id: 'weatherapi', name: 'WeatherAPI', needsKey: true, website: 'https://www.weatherapi.com' },
    ])
  })
})

describe('stored provider config', () => {
  it('defaults to Open-Meteo with no key', () => {
    expect(getStoredProviderConfig()).toEqual({ provider: 'open-meteo', apiKey: null })
  })

  it('round-trips a keyed provider + key through localStorage', () => {
    const config: WeatherProviderConfig = { provider: 'weatherapi', apiKey: 'demo-key-123' }
    saveProviderConfigLocal(config)
    expect(getStoredProviderConfig()).toEqual(config)
    expect(window.localStorage.getItem('autods.weather.provider')).toBe(JSON.stringify(config))
  })

  it('falls back to the default on invalid JSON, unknown provider, or non-string key', () => {
    window.localStorage.setItem('autods.weather.provider', '{not json')
    expect(getStoredProviderConfig()).toEqual({ provider: 'open-meteo', apiKey: null })
    window.localStorage.setItem('autods.weather.provider', JSON.stringify({ provider: 'darksky', apiKey: null }))
    expect(getStoredProviderConfig()).toEqual({ provider: 'open-meteo', apiKey: null })
    window.localStorage.setItem(
      'autods.weather.provider',
      JSON.stringify({ provider: 'openweathermap', apiKey: 42 }),
    )
    expect(getStoredProviderConfig()).toEqual({ provider: 'openweathermap', apiKey: null })
  })
})

describe('loadProviderConfigFromServer', () => {
  it('returns null in mock mode without calling the API', async () => {
    apiMocks.isCannedDataMode = true
    await expect(loadProviderConfigFromServer()).resolves.toBeNull()
    expect(apiMocks.apiGet).not.toHaveBeenCalled()
  })

  it('maps the server response and never returns a key', async () => {
    apiMocks.isCannedDataMode = false
    apiMocks.apiGet.mockResolvedValue({
      data: { provider: 'weatherapi', has_key: true, key_hint: '••••4242' },
      source: 'api',
    })
    await expect(loadProviderConfigFromServer()).resolves.toEqual({ provider: 'weatherapi', apiKey: null })
    expect(apiMocks.apiGet).toHaveBeenCalledWith('/settings/weather/provider')
  })

  it('returns null on API failure or an unknown provider id', async () => {
    apiMocks.isCannedDataMode = false
    apiMocks.apiGet.mockRejectedValue(new Error('API 500'))
    await expect(loadProviderConfigFromServer()).resolves.toBeNull()
    apiMocks.apiGet.mockResolvedValue({ data: { provider: 'darksky', has_key: false }, source: 'api' })
    await expect(loadProviderConfigFromServer()).resolves.toBeNull()
  })
})

describe('loadEffectiveProviderConfig', () => {
  it('uses localStorage in mock mode', async () => {
    saveProviderConfigLocal({ provider: 'openweathermap', apiKey: null })
    await expect(loadEffectiveProviderConfig()).resolves.toEqual({ provider: 'openweathermap', apiKey: null })
    expect(apiMocks.apiGet).not.toHaveBeenCalled()
  })

  it('prefers the server in real mode, localStorage when the server has nothing', async () => {
    apiMocks.isCannedDataMode = false
    saveProviderConfigLocal({ provider: 'weatherapi', apiKey: null })
    apiMocks.apiGet.mockResolvedValue({
      data: { provider: 'openweathermap', has_key: true },
      source: 'api',
    })
    await expect(loadEffectiveProviderConfig()).resolves.toEqual({ provider: 'openweathermap', apiKey: null })
    apiMocks.apiGet.mockRejectedValue(new Error('API 404'))
    await expect(loadEffectiveProviderConfig()).resolves.toEqual({ provider: 'weatherapi', apiKey: null })
  })
})

describe('loadWeatherWithFallback (demo path)', () => {
  it('returns deterministic mock data for a keyed provider without fetching', async () => {
    const state = await loadWeatherWithFallback(TEHRAN, { provider: 'openweathermap', apiKey: null })
    expect(state).toMatchObject({
      kind: 'clear', windSpeedKmh: 10, windDirectionDeg: 90, temperatureC: 22,
      location: TEHRAN, source: 'live', provider: 'openweathermap', fallbackUsed: false,
    })
    expect(typeof state.fetchedAt).toBe('number')
    expect(fetchMock).not.toHaveBeenCalled()
    const apiState = await loadWeatherWithFallback(PARIS, { provider: 'weatherapi', apiKey: 'unused' })
    expect(apiState).toMatchObject({ provider: 'weatherapi', source: 'live', temperatureC: 22 })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('delegates Open-Meteo to the direct fetch and tags provider/fallback', async () => {
    fetchMock.mockResolvedValue(okWeatherResponse(LIVE_TEHRAN))
    const live = await loadWeatherWithFallback(TEHRAN, { provider: 'open-meteo', apiKey: null })
    expect(live).toMatchObject({
      kind: 'clear', windSpeedKmh: 5.1, windDirectionDeg: 266, temperatureC: 12.2,
      source: 'live', provider: 'open-meteo', fallbackUsed: false,
    })
    expect(String(fetchMock.mock.calls[0][0])).toContain('api.open-meteo.com/v1/forecast')
  })

  it('falls back to season-only with provider none when the fetch fails', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    const state = await loadWeatherWithFallback(TEHRAN, { provider: 'open-meteo', apiKey: null })
    expect(state).toMatchObject({
      kind: 'clear', windSpeedKmh: 0, windDirectionDeg: 0, temperatureC: null,
      source: 'season-only', provider: 'none', fallbackUsed: true,
    })
  })
})

describe('testWeatherProvider', () => {
  describe('real mode (backend test endpoint)', () => {
    beforeEach(() => {
      apiMocks.isCannedDataMode = false
    })

    it('maps a successful backend test response', async () => {
      apiMocks.apiPost.mockResolvedValue({
        data: { ok: true, kind: 'rain', temperature_c: 18, city: 'Paris' },
        source: 'api',
      })
      await expect(
        testWeatherProvider({ provider: 'openweathermap', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: true, kind: 'rain', temperatureC: 18, city: 'Paris' })
      expect(apiMocks.apiPost).toHaveBeenCalledWith('/settings/weather/test', {})
    })

    it('maps a 200 response with {ok:false} to the backend reason (the backend returns HTTP 200 on a failed test)', async () => {
      apiMocks.apiPost.mockResolvedValue({
        data: { ok: false, reason: 'invalid-key' },
        source: 'api',
      })
      await expect(
        testWeatherProvider({ provider: 'openweathermap', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: false, reason: 'invalid-key' })
      apiMocks.apiPost.mockResolvedValue({
        data: { ok: false, reason: 'unreachable' },
        source: 'api',
      })
      await expect(
        testWeatherProvider({ provider: 'openweathermap', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: false, reason: 'unreachable' })
      apiMocks.apiPost.mockResolvedValue({
        data: { ok: false, reason: 'weird-reason' },
        source: 'api',
      })
      await expect(
        testWeatherProvider({ provider: 'openweathermap', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: false, reason: 'unknown' })
    })

    it('maps 401/403 to invalid-key, network throws to unreachable, other errors to unknown', async () => {
      apiMocks.apiPost.mockRejectedValue(new Error('API 401: invalid key'))
      await expect(
        testWeatherProvider({ provider: 'weatherapi', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: false, reason: 'invalid-key' })
      apiMocks.apiPost.mockRejectedValue(new Error('API 403: forbidden'))
      await expect(
        testWeatherProvider({ provider: 'weatherapi', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: false, reason: 'invalid-key' })
      apiMocks.apiPost.mockRejectedValue(new TypeError('Failed to fetch'))
      await expect(
        testWeatherProvider({ provider: 'weatherapi', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: false, reason: 'unreachable' })
      apiMocks.apiPost.mockRejectedValue(new Error('API 500: boom'))
      await expect(
        testWeatherProvider({ provider: 'weatherapi', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: false, reason: 'unknown' })
    })
  })

  describe('demo/mock mode', () => {
    it('keyed providers succeed with mock data and no fetch', async () => {
      await expect(
        testWeatherProvider({ provider: 'weatherapi', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: true, kind: 'clear', temperatureC: 22, city: 'Paris' })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('open-meteo does a real direct fetch and reports the live kind', async () => {
      fetchMock.mockResolvedValue(okWeatherResponse({
        temperature_2m: 7, weather_code: 65, wind_speed_10m: 14, wind_direction_10m: 200,
      }))
      await expect(
        testWeatherProvider({ provider: 'open-meteo', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: true, kind: 'rain', temperatureC: 7, city: 'Paris' })
    })

    it('open-meteo maps a 401 response to invalid-key and a network throw to unreachable', async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 401, json: async () => ({}) })
      await expect(
        testWeatherProvider({ provider: 'open-meteo', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: false, reason: 'invalid-key' })
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
      await expect(
        testWeatherProvider({ provider: 'open-meteo', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: false, reason: 'unreachable' })
      fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
      await expect(
        testWeatherProvider({ provider: 'open-meteo', apiKey: null }, PARIS),
      ).resolves.toEqual({ ok: false, reason: 'unknown' })
    })
  })
})

describe('useWeather provider awareness', () => {
  function mockBackendRoutes(currentPayload: Record<string, unknown> | Error) {
    apiMocks.apiGet.mockImplementation(async (path: string) => {
      if (path === '/users/me/preferences') {
        return {
          data: {
            weather_city: 'Tehran', weather_country: 'Iran',
            weather_latitude: 35.6892, weather_longitude: 51.389,
          },
          source: 'api' as const,
        }
      }
      if (path === '/settings/weather/provider') {
        return { data: { provider: 'openweathermap', has_key: true }, source: 'api' as const }
      }
      if (path.startsWith('/weather/current')) {
        if (currentPayload instanceof Error) throw currentPayload
        return { data: currentPayload, source: 'api' as const }
      }
      throw new Error(`unexpected apiGet ${path}`)
    })
  }

  it('maps the backend proxy response in real mode', async () => {
    apiMocks.isCannedDataMode = false
    window.localStorage.setItem('autods.token', 'test-token')
    mockBackendRoutes({
      kind: 'rain', wind_speed_kmh: 14, wind_direction_deg: 200, temperature_c: 9,
      provider: 'openweathermap', fallback_used: false, source: 'live',
    })
    const { result, unmount } = renderHook(() => useWeather())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.weather).toMatchObject({
      kind: 'rain', windSpeedKmh: 14, windDirectionDeg: 200, temperatureC: 9,
      source: 'live', provider: 'openweathermap', fallbackUsed: false,
    })
    expect(result.current.weather.location.city).toBe('Tehran')
    expect(apiMocks.apiGet).toHaveBeenCalledWith(
      '/weather/current?latitude=35.6892&longitude=51.389',
    )
    unmount()
  })

  it('falls back to season-only when the backend proxy fails, and coerces unknown kinds', async () => {
    apiMocks.isCannedDataMode = false
    window.localStorage.setItem('autods.token', 'test-token')
    mockBackendRoutes(new Error('API 502: bad gateway'))
    const { result, unmount } = renderHook(() => useWeather())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.weather).toMatchObject({
      kind: 'clear', source: 'season-only', provider: 'none', fallbackUsed: true,
    })
    unmount()

    mockBackendRoutes({
      kind: 'hail', wind_speed_kmh: 3, wind_direction_deg: 10, temperature_c: null,
      provider: 'none', fallback_used: true, source: 'season-only',
    })
    const second = renderHook(() => useWeather())
    await waitFor(() => expect(second.result.current.loading).toBe(false))
    expect(second.result.current.weather).toMatchObject({
      kind: 'clear', source: 'season-only', provider: 'none', fallbackUsed: true,
    })
    second.unmount()
  })

  it('refetches on provider change in mock mode (keyed mock, then back to Open-Meteo)', async () => {
    fetchMock.mockResolvedValue(okWeatherResponse(LIVE_TEHRAN))
    const { result, unmount } = renderHook(() => useWeather())
    await waitFor(() => expect(result.current.weather.source).toBe('live'))
    expect(result.current.weather.provider).toBe('open-meteo')
    const fetchCallsAfterMount = fetchMock.mock.calls.length
    expect(fetchCallsAfterMount).toBeGreaterThan(0)

    act(() => {
      saveProviderConfigLocal({ provider: 'weatherapi', apiKey: null })
      window.dispatchEvent(new Event(WEATHER_PROVIDER_CHANGE_EVENT))
    })
    await waitFor(() => expect(result.current.weather.provider).toBe('weatherapi'))
    expect(result.current.weather).toMatchObject({
      kind: 'clear', temperatureC: 22, windSpeedKmh: 10, source: 'live', fallbackUsed: false,
    })
    // Keyed demo path is mock data: no new direct fetch.
    expect(fetchMock.mock.calls.length).toBe(fetchCallsAfterMount)

    act(() => {
      saveProviderConfigLocal({ provider: 'open-meteo', apiKey: null })
      window.dispatchEvent(new Event(WEATHER_PROVIDER_CHANGE_EVENT))
    })
    await waitFor(() => expect(result.current.weather.provider).toBe('open-meteo'))
    expect(fetchMock.mock.calls.length).toBeGreaterThan(fetchCallsAfterMount)
    expect(result.current.weather.temperatureC).toBe(12.2)
    unmount()
  })
})
