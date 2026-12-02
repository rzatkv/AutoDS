// Weather location pickers (user, 2026-12-02): cascading Country →
// Province → City dropdowns (bundled offline dataset, no typing, no
// live search), Profile save + clear flows, Settings default save
// flow, and the mock preferences / weather-default endpoints.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { apiGet, apiPut } from '../api'
import { LocationCascade } from '../components/LocationCascade'
import { strings, t } from '../i18n'
import {
  formatWeatherLocation, localizeCityName, localizeCountryName,
} from '../locationPrefs'
import { resetMockRound } from '../mockData'

// Live layer: stubbed like the other suites — the mock feed is served
// synchronously, so assertions are deterministic.
vi.mock('../live/useLiveData', () => import('./live-stub'))

function loginAsAdmin() {
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem(
    'autods.user',
    JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
  )
}

function pickCascade(
  ids: { country: string; province: string; city: string },
  countryCode: string, provinceName: string, cityName: string,
) {
  fireEvent.change(screen.getByTestId(ids.country), { target: { value: countryCode } })
  fireEvent.change(screen.getByTestId(ids.province), { target: { value: provinceName } })
  fireEvent.change(screen.getByTestId(ids.city), { target: { value: cityName } })
}

const PROFILE_IDS = {
  country: 'profile-weather-country',
  province: 'profile-weather-province',
  city: 'profile-weather-city',
}
const SETTINGS_IDS = {
  country: 'default-weather-country',
  province: 'default-weather-province',
  city: 'default-weather-city',
}

beforeEach(() => {
  resetMockRound()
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

describe('Profile weather location', () => {
  it('shows the Tehran fallback in Persian in the fa UI', () => {
    loginAsAdmin()
    window.location.hash = '#/profile'
    render(<App />)
    expect(screen.getByTestId('profile-weather-section')).toBeInTheDocument()
    // Bug 1 (user, 2026-12-02): the fallback used to render the Latin
    // «Tehran, Iran» in the Persian UI — it must be «تهران، ایران».
    expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('تهران، ایران')
    expect(screen.getByTestId('profile-weather-current')).not.toHaveTextContent('Tehran, Iran')
    expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('پیش‌فرض: تهران، ایران')
    // Save starts disabled: no city picked yet.
    expect(screen.getByTestId('profile-weather-save')).toBeDisabled()
  })

  it('shows the Tehran fallback in Latin in the en UI', () => {
    loginAsAdmin()
    window.localStorage.setItem('autods.lang', 'en')
    window.location.hash = '#/profile'
    render(<App />)
    expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('Tehran, Iran')
    expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('Default: Tehran, Iran')
    expect(screen.getByTestId('profile-weather-current')).not.toHaveTextContent('تهران')
  })

  it('save persists the picked city, confirms, and dispatches the location-change event', async () => {
    loginAsAdmin()
    window.location.hash = '#/profile'
    const events: Event[] = []
    const listener = (event: Event) => { events.push(event) }
    window.addEventListener('autods-weather-location-change', listener)
    try {
      render(<App />)
      pickCascade(PROFILE_IDS, 'FR', 'Île-de-France', 'Paris')
      expect(screen.getByTestId('profile-weather-save')).not.toBeDisabled()
      fireEvent.click(screen.getByTestId('profile-weather-save'))
      await waitFor(() => expect(screen.getByTestId('profile-weather-saved')).toBeInTheDocument())
      expect(JSON.parse(window.localStorage.getItem('autods.weather.profile') || 'null')).toEqual({
        city: 'Paris', country: 'France', latitude: 48.8566, longitude: 2.3522,
      })
      expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('پاریس، فرانسه')
      expect(screen.getByTestId('profile-weather-current')).not.toHaveTextContent('Paris, France')
      expect(events.length).toBe(1)
    } finally {
      window.removeEventListener('autods-weather-location-change', listener)
    }
  })

  it('clear removes the profile city and falls back to Tehran', async () => {
    loginAsAdmin()
    window.location.hash = '#/profile'
    render(<App />)
    pickCascade(PROFILE_IDS, 'IR', 'Tehran', 'Tehran')
    fireEvent.click(screen.getByTestId('profile-weather-save'))
    await waitFor(() => expect(screen.getByTestId('profile-weather-saved')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('profile-weather-clear'))
    await waitFor(() => expect(window.localStorage.getItem('autods.weather.profile')).toBeNull())
    expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('تهران، ایران')
    expect(screen.getByTestId('profile-weather-current')).not.toHaveTextContent('Tehran, Iran')
  })

  it('a saved city shows Persian in fa and Latin in en', async () => {
    loginAsAdmin()
    window.location.hash = '#/profile'
    render(<App />)
    pickCascade(PROFILE_IDS, 'IR', 'Tehran', 'Tehran')
    fireEvent.click(screen.getByTestId('profile-weather-save'))
    await waitFor(() => expect(screen.getByTestId('profile-weather-saved')).toBeInTheDocument())
    expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('تهران، ایران')
    fireEvent.click(screen.getByTestId('language-toggle'))
    await waitFor(() => expect(screen.getByTestId('language-option-en')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('language-option-en'))
    await waitFor(() => expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('Tehran, Iran'))
    expect(screen.getByTestId('profile-weather-current')).not.toHaveTextContent('تهران')
    fireEvent.click(screen.getByTestId('language-toggle'))
    await waitFor(() => expect(screen.getByTestId('language-option-fa')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('language-option-fa'))
    await waitFor(() => expect(screen.getByTestId('profile-weather-current')).toHaveTextContent('تهران، ایران'))
  })
})

describe('Settings default weather location', () => {
  function renderSettings() {
    loginAsAdmin()
    window.location.hash = '#/settings?tab=general'
    render(<App />)
    return waitFor(() => expect(screen.getByTestId('default-weather-section')).toBeInTheDocument())
  }

  it('reads the current default on mount (Tehran initially, Persian in fa UI)', async () => {
    await renderSettings()
    await waitFor(() => expect(screen.getByTestId('default-weather-current')).toHaveTextContent('تهران، ایران'))
    expect(screen.getByTestId('default-weather-current')).not.toHaveTextContent('Tehran, Iran')
    // The cascade preselects the stored default.
    expect((screen.getByTestId('default-weather-country') as HTMLSelectElement).value).toBe('IR')
    expect((screen.getByTestId('default-weather-province') as HTMLSelectElement).value).toBe('Tehran')
    expect((screen.getByTestId('default-weather-city') as HTMLSelectElement).value).toBe('Tehran')
  })

  it('reads the current default in Latin in the en UI', async () => {
    loginAsAdmin()
    window.localStorage.setItem('autods.lang', 'en')
    window.location.hash = '#/settings?tab=general'
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('default-weather-section')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByTestId('default-weather-current')).toHaveTextContent('Tehran, Iran'))
    expect(screen.getByTestId('default-weather-current')).not.toHaveTextContent('تهران')
  })

  it('save persists the picked city server-side (mock), confirms, and dispatches the event', async () => {
    const events: Event[] = []
    const listener = (event: Event) => { events.push(event) }
    window.addEventListener('autods-weather-location-change', listener)
    try {
      await renderSettings()
      pickCascade(SETTINGS_IDS, 'DE', 'Berlin', 'Berlin')
      fireEvent.click(screen.getByTestId('default-weather-save'))
      await waitFor(() => expect(screen.getByTestId('default-weather-saved')).toBeInTheDocument())
      const stored = await apiGet<{ city: string; country: string }>('/settings/weather')
      expect(stored.data.city).toBe('Berlin')
      expect(stored.data.country).toBe('Germany')
      expect(JSON.parse(window.localStorage.getItem('autods.weather.default') || 'null')).toEqual({
        city: 'Berlin', country: 'Germany', latitude: 52.52, longitude: 13.405,
      })
      expect(screen.getByTestId('default-weather-current')).toHaveTextContent('برلین، آلمان')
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
