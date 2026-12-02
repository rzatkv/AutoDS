// Weather location pickers (user, 2026-12-02): CitySearch debounce /
// select / failure note, Profile save + clear flows, Settings default
// save flow, and the mock preferences / weather-default endpoints.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { apiGet, apiPut } from '../api'
import { CitySearch } from '../components/CitySearch'
import { strings, t } from '../i18n'
import { resetMockRound } from '../mockData'
import type { CitySuggestion } from '../weather'

// Live layer: stubbed like the other suites — the mock feed is served
// synchronously, so assertions are deterministic.
vi.mock('../live/useLiveData', () => import('./live-stub'))

const { mockSearchCities } = vi.hoisted(() => ({
  mockSearchCities: vi.fn(async (_query: string, _lang?: 'fa' | 'en'): Promise<CitySuggestion[]> => []),
}))
// Only the geocoding call is stubbed; the real season/location helpers
// (TEHRAN_LOCATION, resolveLocation, …) stay intact for the pages.
vi.mock('../weather', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../weather')>()
  return { ...actual, searchCities: mockSearchCities }
})

const PARIS: CitySuggestion = {
  name: 'Paris', country: 'France', countryCode: 'FR', latitude: 48.8566, longitude: 2.3522,
}
const BERLIN: CitySuggestion = {
  name: 'Berlin', country: 'Germany', countryCode: 'DE', latitude: 52.52, longitude: 13.405,
}

function loginAsAdmin() {
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem(
    'autods.user',
    JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
  )
}

async function searchFor(inputTestId: string, query: string) {
  fireEvent.change(screen.getByTestId(inputTestId), { target: { value: query } })
  await waitFor(() => expect(screen.getByTestId('city-search-option')).toBeInTheDocument(), { timeout: 3000 })
}

beforeEach(() => {
  resetMockRound()
  mockSearchCities.mockReset()
  mockSearchCities.mockResolvedValue([])
  window.localStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('i18n weather* keys', () => {
  it('every weather* key exists in fa and en, and the fa strings are 100% Persian', () => {
    const keys = Object.keys(strings).filter((key) => key.startsWith('weather'))
    expect(keys.length).toBeGreaterThanOrEqual(25)
    for (const key of keys) {
      const entry = strings[key as keyof typeof strings] as { fa: string; en: string }
      expect(entry.fa.length, `${key} fa`).toBeGreaterThan(0)
      expect(entry.en.length, `${key} en`).toBeGreaterThan(0)
      // Language purity (user, 2026-12-02): no Latin letters in the
      // Persian strings — place names come from geocoding, not i18n.
      // The one exception is the acronym API in weatherProviderApiKey
      // («کلید API»): established acronyms already appear in the
      // Persian UI (apiDocs «مستندات API», smtpNotConfigured «SMTP …»),
      // so the rule covers English words, not acronyms.
      const stripped = entry.fa.replace(/\bAPI\b/g, '')
      expect(stripped, `${key} fa must be pure Persian`).not.toMatch(/[A-Za-z]/)
    }
    expect(t('fa', 'weatherLocation')).toBe('موقعیت آب‌وهوا')
    expect(t('en', 'weatherLocation')).toBe('Weather location')
  })
})

describe('CitySearch', () => {
  it('debounces 300ms: no search before the delay, one search after', async () => {
    vi.useFakeTimers()
    render(<CitySearch lang="fa" onSelect={() => undefined} />)
    fireEvent.change(screen.getByTestId('city-search-input'), { target: { value: 'Par' } })
    expect(mockSearchCities).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(299)
    expect(mockSearchCities).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(mockSearchCities).toHaveBeenCalledTimes(1)
    expect(mockSearchCities).toHaveBeenCalledWith('Par', 'fa')
  })

  it('selecting a suggestion calls onSelect with city/country/coordinates', async () => {
    vi.useFakeTimers()
    mockSearchCities.mockResolvedValue([PARIS])
    const onSelect = vi.fn()
    render(<CitySearch lang="en" onSelect={onSelect} />)
    fireEvent.change(screen.getByTestId('city-search-input'), { target: { value: 'Paris' } })
    await vi.advanceTimersByTimeAsync(300)
    fireEvent.click(screen.getByTestId('city-search-option'))
    expect(onSelect).toHaveBeenCalledWith({
      city: 'Paris', country: 'France', latitude: 48.8566, longitude: 2.3522,
    })
  })

  it('empty results for a non-empty query show the unavailable note and report it', async () => {
    vi.useFakeTimers()
    mockSearchCities.mockResolvedValue([])
    const onUnavailable = vi.fn()
    render(<CitySearch lang="fa" onSelect={() => undefined} onUnavailable={onUnavailable} />)
    fireEvent.change(screen.getByTestId('city-search-input'), { target: { value: 'Xyzq' } })
    await vi.advanceTimersByTimeAsync(300)
    // findBy* polls with real timers, which fake timers block — the
    // debounced search has already resolved by now, so assert directly.
    expect(screen.getByTestId('city-search-unavailable')).toHaveTextContent('جستجوی شهر در حال حاضر در دسترس نیست.')
    expect(onUnavailable).toHaveBeenCalledWith(true)
  })

  it('a failed fetch (empty results) never throws and leaves the input usable', async () => {
    vi.useFakeTimers()
    mockSearchCities.mockResolvedValue([])
    render(<CitySearch lang="en" onSelect={() => undefined} />)
    fireEvent.change(screen.getByTestId('city-search-input'), { target: { value: 'Nowhere' } })
    await vi.advanceTimersByTimeAsync(300)
    expect(screen.getByTestId('city-search-input')).toHaveValue('Nowhere')
  })
})

describe('Profile weather location', () => {
  it('shows the Tehran fallback when no profile or default city is set', () => {
    loginAsAdmin()
    window.location.hash = '#/profile'
    render(<App />)
    expect(screen.getByTestId('profile-weather-section')).toBeInTheDocument()
    expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('Tehran, Iran')
    expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('پیش‌فرض: تهران، ایران')
    // Save starts disabled: no suggestion picked yet.
    expect(screen.getByTestId('profile-weather-save')).toBeDisabled()
  })

  it('save persists the picked city, confirms, and dispatches the location-change event', async () => {
    mockSearchCities.mockResolvedValue([PARIS])
    loginAsAdmin()
    window.location.hash = '#/profile'
    const events: Event[] = []
    const listener = (event: Event) => { events.push(event) }
    window.addEventListener('autods-weather-location-change', listener)
    try {
      render(<App />)
      await searchFor('profile-weather-city-search', 'Paris')
      fireEvent.click(screen.getByTestId('city-search-option'))
      expect(screen.getByTestId('profile-weather-save')).not.toBeDisabled()
      fireEvent.click(screen.getByTestId('profile-weather-save'))
      await waitFor(() => expect(screen.getByTestId('profile-weather-saved')).toBeInTheDocument())
      expect(JSON.parse(window.localStorage.getItem('autods.weather.profile') || 'null')).toEqual({
        city: 'Paris', country: 'France', latitude: 48.8566, longitude: 2.3522,
      })
      expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('Paris, France')
      expect(events.length).toBe(1)
    } finally {
      window.removeEventListener('autods-weather-location-change', listener)
    }
  })

  it('clear removes the profile city and falls back to Tehran', async () => {
    mockSearchCities.mockResolvedValue([PARIS])
    loginAsAdmin()
    window.location.hash = '#/profile'
    render(<App />)
    await searchFor('profile-weather-city-search', 'Paris')
    fireEvent.click(screen.getByTestId('city-search-option'))
    fireEvent.click(screen.getByTestId('profile-weather-save'))
    await waitFor(() => expect(screen.getByTestId('profile-weather-saved')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('profile-weather-clear'))
    await waitFor(() => expect(window.localStorage.getItem('autods.weather.profile')).toBeNull())
    expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('Tehran, Iran')
  })

  it('save stays disabled while city search is unavailable', async () => {
    mockSearchCities.mockResolvedValue([])
    loginAsAdmin()
    window.location.hash = '#/profile'
    render(<App />)
    fireEvent.change(screen.getByTestId('profile-weather-city-search'), { target: { value: 'Xyzq' } })
    await waitFor(() => expect(screen.getByTestId('city-search-unavailable')).toBeInTheDocument(), { timeout: 3000 })
    expect(screen.getByTestId('profile-weather-save')).toBeDisabled()
  })
})

describe('Settings default weather location', () => {
  function renderSettings() {
    loginAsAdmin()
    window.location.hash = '#/settings?tab=general'
    render(<App />)
    return waitFor(() => expect(screen.getByTestId('default-weather-section')).toBeInTheDocument())
  }

  it('reads the current default on mount (Tehran initially)', async () => {
    await renderSettings()
    await waitFor(() => expect(screen.getByTestId('default-weather-current')).toHaveTextContent('Tehran, Iran'))
  })

  it('save persists the picked city server-side (mock), confirms, and dispatches the event', async () => {
    mockSearchCities.mockResolvedValue([BERLIN])
    const events: Event[] = []
    const listener = (event: Event) => { events.push(event) }
    window.addEventListener('autods-weather-location-change', listener)
    try {
      await renderSettings()
      await searchFor('default-weather-city-search', 'Berlin')
      fireEvent.click(screen.getByTestId('city-search-option'))
      fireEvent.click(screen.getByTestId('default-weather-save'))
      await waitFor(() => expect(screen.getByTestId('default-weather-saved')).toBeInTheDocument())
      const stored = await apiGet<{ city: string; country: string }>('/settings/weather')
      expect(stored.data.city).toBe('Berlin')
      expect(stored.data.country).toBe('Germany')
      expect(JSON.parse(window.localStorage.getItem('autods.weather.default') || 'null')).toEqual({
        city: 'Berlin', country: 'Germany', latitude: 52.52, longitude: 13.405,
      })
      expect(events.length).toBe(1)
    } finally {
      window.removeEventListener('autods-weather-location-change', listener)
    }
  })
})

describe('mock preferences / weather-default endpoints', () => {
  it('GET /users/me/preferences returns Tehran weather fields by default', async () => {
    const { data } = await apiGet<{
      weather_city: string; weather_country: string; weather_latitude: number; weather_longitude: number
    }>('/users/me/preferences')
    expect(data.weather_city).toBe('Tehran')
    expect(data.weather_country).toBe('Iran')
    expect(data.weather_latitude).toBe(35.6892)
    expect(data.weather_longitude).toBe(51.389)
  })

  it('PUT /users/me/preferences persists weather fields and null clears them', async () => {
    await apiPut('/users/me/preferences', {
      theme_mode: 'auto', theme_preset: 'default', theme_custom: {},
      weather_city: 'Paris', weather_country: 'France', weather_latitude: 48.8566, weather_longitude: 2.3522,
    })
    const { data } = await apiGet<{ weather_city: string }>('/users/me/preferences')
    expect(data.weather_city).toBe('Paris')
    await apiPut('/users/me/preferences', {
      theme_mode: 'auto', theme_preset: 'default', theme_custom: {},
      weather_city: null, weather_country: null, weather_latitude: null, weather_longitude: null,
    })
    const cleared = await apiGet<{ weather_city: string | null }>('/users/me/preferences')
    expect(cleared.data.weather_city).toBeNull()
  })

  it('GET /settings/weather returns Tehran initially; PUT persists the default', async () => {
    const before = await apiGet<{ city: string }>('/settings/weather')
    expect(before.data.city).toBe('Tehran')
    await apiPut('/settings/weather/update', {
      city: 'Berlin', country: 'Germany', latitude: 52.52, longitude: 13.405,
    })
    const after = await apiGet<{ city: string; country: string }>('/settings/weather')
    expect(after.data.city).toBe('Berlin')
    expect(after.data.country).toBe('Germany')
  })

  it('PUT /settings/weather/update rejects a city without coordinates', async () => {
    await expect(apiPut('/settings/weather/update', {
      city: 'Berlin', country: 'Germany',
    })).rejects.toThrow()
  })
})
