// GPS auto-detect (user, 2026-12-02, Profile only): the Detect button
// reads the browser GPS (prompt only on tap), reverse-geocodes via
// Nominatim (free, no key), fills the cascading dropdowns, SAVES the
// location and shows the confirmation. Any failure shows a translated
// message and saves nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { getGpsCoordinates, reverseGeocode } from '../reverseGeocode'
import { resetMockRound } from '../mockData'

// Live layer: stubbed like the other suites.
vi.mock('../live/useLiveData', () => import('./live-stub'))

function loginAsAdmin() {
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem(
    'autods.user',
    JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
  )
}

function renderProfile() {
  loginAsAdmin()
  window.location.hash = '#/profile'
  render(<App />)
  return waitFor(() => expect(screen.getByTestId('profile-weather-section')).toBeInTheDocument())
}

type GeoResult =
  | { ok: true; latitude: number; longitude: number }
  | { ok: false; code: number }

function mockGeolocation(result: GeoResult) {
  const getCurrentPosition = vi.fn(
    (success: (p: { coords: { latitude: number; longitude: number } }) => void,
     error: (e: { code: number }) => void) => {
      if (result.ok) success({ coords: { latitude: result.latitude, longitude: result.longitude } })
      else error({ code: result.code })
    },
  )
  Object.defineProperty(window.navigator, 'geolocation', {
    value: { getCurrentPosition }, configurable: true,
  })
  return getCurrentPosition
}

/** Nominatim stub: canned fa address for Tehran; everything else fails. */
function mockNominatim(faAddress: Record<string, string>) {
  const fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input)
    if (url.includes('nominatim.openstreetmap.org')) {
      return { ok: true, json: async () => ({ address: faAddress }) }
    }
    // Other fetches (Open-Meteo in useWeather) fail offline — the app
    // falls back to season-only, deterministically.
    return Promise.reject(new Error('offline'))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const TEHRAN_FA = {
  country: 'ایران', state: 'استان تهران', city: 'تهران', country_code: 'ir',
}

beforeEach(() => {
  resetMockRound()
  window.localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  Object.defineProperty(window.navigator, 'geolocation', {
    value: undefined, configurable: true,
  })
})

describe('reverseGeocode + getGpsCoordinates helpers', () => {
  it('reverseGeocode returns the fa place (city/state/country)', async () => {
    mockNominatim(TEHRAN_FA)
    const place = await reverseGeocode(35.6892, 51.389)
    expect(place).toEqual({
      country: 'ایران', state: 'استان تهران', city: 'تهران', countryCode: 'ir',
    })
  })

  it('reverseGeocode returns null when the service fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
    expect(await reverseGeocode(35.6892, 51.389)).toBeNull()
  })

  it('reverseGeocode falls back to English names when fa has no city', async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url.includes('accept-language=fa')) {
        return { ok: true, json: async () => ({ address: { country: 'ایران', state: 'استان تهران', country_code: 'ir' } }) }
      }
      return { ok: true, json: async () => ({ address: { country: 'Iran', state: 'Tehran', city: 'Tehran', country_code: 'ir' } }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    expect(await reverseGeocode(35.6892, 51.389)).toEqual({
      country: 'Iran', state: 'Tehran', city: 'Tehran', countryCode: 'ir',
    })
  })

  it('getGpsCoordinates reports denied / timeout / unsupported distinctly', async () => {
    mockGeolocation({ ok: false, code: 1 })
    expect(await getGpsCoordinates()).toEqual({ ok: false, reason: 'denied' })
    mockGeolocation({ ok: false, code: 3 })
    expect(await getGpsCoordinates()).toEqual({ ok: false, reason: 'timeout' })
    mockGeolocation({ ok: false, code: 2 })
    expect(await getGpsCoordinates()).toEqual({ ok: false, reason: 'unavailable' })
    Object.defineProperty(window.navigator, 'geolocation', {
      value: undefined, configurable: true,
    })
    expect(await getGpsCoordinates()).toEqual({ ok: false, reason: 'unsupported' })
  })
})

describe('Profile GPS auto-detect', () => {
  it('does NOT touch geolocation on page load', async () => {
    const getCurrentPosition = mockGeolocation({ ok: true, latitude: 35.6892, longitude: 51.389 })
    mockNominatim(TEHRAN_FA)
    await renderProfile()
    expect(getCurrentPosition).not.toHaveBeenCalled()
    expect(screen.queryByTestId('profile-weather-detected')).not.toBeInTheDocument()
  })

  it('detect fills the dropdowns, saves the GPS location and confirms', async () => {
    mockGeolocation({ ok: true, latitude: 35.6892, longitude: 51.389 })
    mockNominatim(TEHRAN_FA)
    const events: Event[] = []
    const listener = (event: Event) => { events.push(event) }
    window.addEventListener('autods-weather-location-change', listener)
    try {
      await renderProfile()
      fireEvent.click(screen.getByTestId('profile-weather-detect'))
      await waitFor(() => expect(screen.getByTestId('profile-weather-detected')).toBeInTheDocument())
      expect(screen.getByTestId('profile-weather-detected')).toHaveTextContent('موقعیت شما شناسایی و ذخیره شد')
      // GPS coordinates are stored (more precise than the dataset centre).
      expect(JSON.parse(window.localStorage.getItem('autods.weather.profile') || 'null')).toEqual({
        city: 'Tehran', country: 'Iran', latitude: 35.6892, longitude: 51.389,
      })
      expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('تهران، ایران')
      expect((screen.getByTestId('profile-weather-country') as HTMLSelectElement).value).toBe('IR')
      expect((screen.getByTestId('profile-weather-province') as HTMLSelectElement).value).toBe('Tehran')
      expect((screen.getByTestId('profile-weather-city') as HTMLSelectElement).value).toBe('Tehran')
      expect(events.length).toBe(1)
    } finally {
      window.removeEventListener('autods-weather-location-change', listener)
    }
  })

  it('permission denied shows the message and saves nothing', async () => {
    mockGeolocation({ ok: false, code: 1 })
    mockNominatim(TEHRAN_FA)
    await renderProfile()
    fireEvent.click(screen.getByTestId('profile-weather-detect'))
    await waitFor(() => expect(screen.getByTestId('profile-weather-detect-error')).toBeInTheDocument())
    expect(screen.getByTestId('profile-weather-detect-error')).toHaveTextContent('دسترسی به موقعیت رد شد')
    expect(window.localStorage.getItem('autods.weather.profile')).toBeNull()
    expect(screen.queryByTestId('profile-weather-detected')).not.toBeInTheDocument()
  })

  it('reverse-geocode failure shows the message and saves nothing', async () => {
    mockGeolocation({ ok: true, latitude: 35.6892, longitude: 51.389 })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    await renderProfile()
    fireEvent.click(screen.getByTestId('profile-weather-detect'))
    await waitFor(() => expect(screen.getByTestId('profile-weather-detect-error')).toBeInTheDocument())
    expect(screen.getByTestId('profile-weather-detect-error')).toHaveTextContent('تشخیص موقعیت ممکن نشد')
    expect(window.localStorage.getItem('autods.weather.profile')).toBeNull()
  })

  it('a detected city outside the dataset still fills and saves (extra option)', async () => {
    // Roudehen (رودهن) is in Tehran province but not in the dataset.
    mockGeolocation({ ok: true, latitude: 35.7314, longitude: 51.8667 })
    mockNominatim({
      country: 'ایران', state: 'استان تهران', city: 'رودهن', country_code: 'ir',
    })
    await renderProfile()
    fireEvent.click(screen.getByTestId('profile-weather-detect'))
    await waitFor(() => expect(screen.getByTestId('profile-weather-detected')).toBeInTheDocument())
    expect(JSON.parse(window.localStorage.getItem('autods.weather.profile') || 'null')).toEqual({
      city: 'رودهن', country: 'Iran', latitude: 35.7314, longitude: 51.8667,
    })
    expect((screen.getByTestId('profile-weather-country') as HTMLSelectElement).value).toBe('IR')
    expect((screen.getByTestId('profile-weather-province') as HTMLSelectElement).value).toBe('Tehran')
    const citySelect = screen.getByTestId('profile-weather-city') as HTMLSelectElement
    expect(citySelect.value).toBe('رودهن')
    expect(citySelect).toHaveTextContent('رودهن')
  })

  it('detect works in the en UI too (Latin stored names, Latin confirmation)', async () => {
    mockGeolocation({ ok: true, latitude: 35.6892, longitude: 51.389 })
    mockNominatim(TEHRAN_FA)
    window.localStorage.setItem('autods.lang', 'en')
    await renderProfile()
    fireEvent.click(screen.getByTestId('profile-weather-detect'))
    await waitFor(() => expect(screen.getByTestId('profile-weather-detected')).toBeInTheDocument())
    expect(screen.getByTestId('profile-weather-detected')).toHaveTextContent('Your location was detected and saved')
    expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('Tehran, Iran')
  })
})
