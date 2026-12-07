// Weather location leftovers (full pre-seasonal revert, 2026-12-07):
// the Profile + Settings weather UI is gone — this file asserts that
// absence. What stays tested: the cascading Country → Province →
// City picker component itself (bundled offline dataset, no typing,
// no live search), city/country name localization, and the mock
// preferences / weather-default endpoints.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { apiGet, apiPut } from '../api'
import { LocationCascade } from '../components/LocationCascade'
import { strings, t } from '../i18n'
import {
  formatWeatherLocation, localizeCityName, localizeCountryName,
} from '../locationPrefs'
import { resetCannedRound } from '../cannedData'

// Live layer: stubbed like the other suites — the mock feed is served
// synchronously, so assertions are deterministic.
vi.mock('../live/useLiveData', () => import('./live-stub'))

function loginAsAdmin() {
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem(
    'autods.user',
    JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }),
  )
}

beforeEach(() => {
  resetCannedRound()
  window.localStorage.clear()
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
      // Persian strings — place names come from the dataset / geocoding,
      // not i18n. The one exception is the acronym API in
      // weatherProviderApiKey («کلید API»): established acronyms already
      // appear in the Persian UI (apiDocs «مستندات API»,
      // smtpNotConfigured «SMTP …»), so the rule covers English words,
      // not acronyms.
      const stripped = entry.fa.replace(/\bAPI\b/g, '')
      expect(stripped, `${key} fa must be pure Persian`).not.toMatch(/[A-Za-z]/)
    }
    expect(t('fa', 'weatherLocation')).toBe('موقعیت آب‌وهوا')
    expect(t('en', 'weatherLocation')).toBe('Weather location')
  })
})

describe('city / country name localization', () => {
  it('localizes the Tehran fallback both ways', () => {
    expect(formatWeatherLocation(
      { city: 'Tehran', country: 'Iran', latitude: 35.6892, longitude: 51.389 }, 'fa',
    )).toBe('تهران، ایران')
    expect(formatWeatherLocation(
      { city: 'Tehran', country: 'Iran', latitude: 35.6892, longitude: 51.389 }, 'en',
    )).toBe('Tehran, Iran')
  })

  it('localizes known cities in both directions (Latin pick ↔ Persian pick)', () => {
    expect(localizeCityName('Paris', 'fa')).toBe('پاریس')
    expect(localizeCityName('پاریس', 'en')).toBe('Paris')
    expect(localizeCityName('Berlin', 'fa')).toBe('برلین')
    expect(localizeCityName('Mashhad', 'fa')).toBe('مشهد')
    expect(localizeCityName('مشهد', 'en')).toBe('Mashhad')
    expect(localizeCountryName('Iran', 'fa')).toBe('ایران')
    expect(localizeCountryName('ایران', 'en')).toBe('Iran')
    expect(localizeCountryName('France', 'fa')).toBe('فرانسه')
    expect(formatWeatherLocation(
      { city: 'Paris', country: 'France', latitude: 48.8566, longitude: 2.3522 }, 'fa',
    )).toBe('پاریس، فرانسه')
    expect(formatWeatherLocation(
      { city: 'پاریس', country: 'فرانسه', latitude: 48.8566, longitude: 2.3522 }, 'en',
    )).toBe('Paris, France')
  })

  it('leaves unknown cities untouched and handles a missing country', () => {
    expect(localizeCityName('Xyzqville', 'fa')).toBe('Xyzqville')
    expect(localizeCityName('Xyzqville', 'en')).toBe('Xyzqville')
    expect(localizeCountryName('Xyzqland', 'fa')).toBe('Xyzqland')
    expect(formatWeatherLocation(
      { city: 'Xyzqville', country: '', latitude: 0, longitude: 0 }, 'fa',
    )).toBe('Xyzqville')
  })

  it('is case-insensitive for Latin names', () => {
    expect(localizeCityName('TEHRAN', 'fa')).toBe('تهران')
    expect(localizeCityName('tehran', 'fa')).toBe('تهران')
    expect(localizeCountryName('iran', 'fa')).toBe('ایران')
  })
})

describe('LocationCascade', () => {
  it('province and city start disabled; country lists Iran first', () => {
    render(<LocationCascade lang="fa" onSelect={() => undefined} />)
    expect(screen.getByTestId('location-province-select')).toBeDisabled()
    expect(screen.getByTestId('location-city-select')).toBeDisabled()
    const country = screen.getByTestId('location-country-select')
    expect(country).toHaveTextContent('ایران')
    expect(country).not.toHaveTextContent('Iran')
  })

  it('country -> province -> city loads each level and reports coordinates', () => {
    const onSelect = vi.fn()
    render(<LocationCascade lang="en" onSelect={onSelect} />)
    fireEvent.change(screen.getByTestId('location-country-select'), { target: { value: 'IR' } })
    expect(screen.getByTestId('location-province-select')).not.toBeDisabled()
    expect(screen.getByTestId('location-province-select')).toHaveTextContent('Tehran')
    expect(screen.getByTestId('location-city-select')).toBeDisabled()
    fireEvent.change(screen.getByTestId('location-province-select'), { target: { value: 'Tehran' } })
    expect(screen.getByTestId('location-city-select')).not.toBeDisabled()
    expect(screen.getByTestId('location-city-select')).toHaveTextContent('Tehran')
    fireEvent.change(screen.getByTestId('location-city-select'), { target: { value: 'Tehran' } })
    expect(onSelect).toHaveBeenCalledWith({
      city: 'Tehran', country: 'Iran', latitude: 35.6892, longitude: 51.389,
    })
  })

  it('changing the country resets province/city; changing the province resets the city', () => {
    const onSelect = vi.fn()
    const onClear = vi.fn()
    render(<LocationCascade lang="en" onSelect={onSelect} onClear={onClear} />)
    fireEvent.change(screen.getByTestId('location-country-select'), { target: { value: 'IR' } })
    fireEvent.change(screen.getByTestId('location-province-select'), { target: { value: 'Tehran' } })
    fireEvent.change(screen.getByTestId('location-city-select'), { target: { value: 'Tehran' } })
    expect(onSelect).toHaveBeenCalledTimes(1)
    fireEvent.change(screen.getByTestId('location-province-select'), { target: { value: 'Isfahan' } })
    expect((screen.getByTestId('location-city-select') as HTMLSelectElement).value).toBe('')
    expect(onClear).toHaveBeenCalled()
    fireEvent.change(screen.getByTestId('location-city-select'), { target: { value: 'Isfahan' } })
    expect(onSelect).toHaveBeenCalledWith({
      city: 'Isfahan', country: 'Iran', latitude: 32.6572, longitude: 51.6776,
    })
    fireEvent.change(screen.getByTestId('location-country-select'), { target: { value: 'FR' } })
    expect((screen.getByTestId('location-province-select') as HTMLSelectElement).value).toBe('')
    expect((screen.getByTestId('location-city-select') as HTMLSelectElement).value).toBe('')
    expect(screen.getByTestId('location-province-select')).toHaveTextContent('Île-de-France')
    expect(screen.getByTestId('location-province-select')).not.toHaveTextContent('Tehran')
  })

  it('labels are Persian in fa and Latin in en', () => {
    const { rerender } = render(<LocationCascade lang="fa" onSelect={() => undefined} />)
    fireEvent.change(screen.getByTestId('location-country-select'), { target: { value: 'FR' } })
    expect(screen.getByTestId('location-province-select')).toHaveTextContent('ایل-دو-فرانس')
    fireEvent.change(screen.getByTestId('location-province-select'), { target: { value: 'Île-de-France' } })
    expect(screen.getByTestId('location-city-select')).toHaveTextContent('پاریس')
    rerender(<LocationCascade lang="en" onSelect={() => undefined} />)
    expect(screen.getByTestId('location-city-select')).toHaveTextContent('Paris')
    expect(screen.getByTestId('location-city-select')).not.toHaveTextContent('پاریس')
  })

  it('preselects from value and clears when value becomes null', () => {
    const { rerender } = render(
      <LocationCascade
        lang="en"
        value={{ city: 'Paris', country: 'France', latitude: 48.8566, longitude: 2.3522 }}
        onSelect={() => undefined}
      />,
    )
    expect((screen.getByTestId('location-country-select') as HTMLSelectElement).value).toBe('FR')
    expect((screen.getByTestId('location-province-select') as HTMLSelectElement).value).toBe('Île-de-France')
    expect((screen.getByTestId('location-city-select') as HTMLSelectElement).value).toBe('Paris')
    rerender(<LocationCascade lang="en" value={null} onSelect={() => undefined} />)
    expect((screen.getByTestId('location-country-select') as HTMLSelectElement).value).toBe('')
    expect((screen.getByTestId('location-province-select') as HTMLSelectElement).value).toBe('')
    expect((screen.getByTestId('location-city-select') as HTMLSelectElement).value).toBe('')
  })

  it('has no free-text input anywhere in the picker', () => {
    const { container } = render(<LocationCascade lang="fa" onSelect={() => undefined} />)
    expect(container.querySelectorAll('input')).toHaveLength(0)
    expect(container.querySelectorAll('select')).toHaveLength(3)
  })
})

describe('weather UI is gone (full pre-seasonal revert, 2026-12-07)', () => {
  it('profile page has no weather location section', async () => {
    loginAsAdmin()
    window.location.hash = '#/profile'
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('profile-card')).toBeInTheDocument())
    expect(screen.queryByTestId('profile-weather-section')).not.toBeInTheDocument()
    expect(screen.queryByTestId('profile-weather-detect')).not.toBeInTheDocument()
  })

  it('settings page has no weather sections', async () => {
    loginAsAdmin()
    window.location.hash = '#/settings?tab=general'
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('settings-admins-link')).toBeInTheDocument())
    expect(screen.queryByTestId('default-weather-section')).not.toBeInTheDocument()
    expect(screen.queryByTestId('weather-provider-section')).not.toBeInTheDocument()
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
