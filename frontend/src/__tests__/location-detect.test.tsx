// GPS helpers + their removal test: the Profile GPS auto-detect UI
// was seasonal-era (user, 2026-12-02) and is gone in the full
// pre-seasonal revert (2026-12-07). The reverseGeocode /
// getGpsCoordinates helpers still exist as dead modules and keep
// their unit tests; the profile page itself must show no weather
// location section and no GPS detect button.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { getGpsCoordinates, reverseGeocode } from '../reverseGeocode'
import { resetCannedRound } from '../cannedData'

// Live layer: stubbed like the other suites.
vi.mock('../live/useLiveData', () => import('./live-stub'))

function loginAsAdmin() {
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem(
    'autods.user',
    JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }),
  )
}

function renderProfile() {
  loginAsAdmin()
  window.location.hash = '#/profile'
  render(<App />)
  return waitFor(() => expect(screen.getByTestId('profile-card')).toBeInTheDocument())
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
  resetCannedRound()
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

describe('Profile GPS auto-detect is gone (full pre-seasonal revert, 2026-12-07)', () => {
  it('profile page has no weather location section and no GPS detect button', async () => {
    await renderProfile()
    expect(screen.queryByTestId('profile-weather-section')).not.toBeInTheDocument()
    expect(screen.queryByTestId('profile-weather-detect')).not.toBeInTheDocument()
  })
})
