// Multi-provider weather Settings (user, 2026-12-02): provider
// select + keyed key input + masked saved key + test connection, and
// the mock provider / test / current endpoints. Demo/mock mode uses
// mock data — no real keys.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { apiGet, apiPost, apiPut } from '../api'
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

function renderSettings() {
  loginAsAdmin()
  window.location.hash = '#/settings?tab=general'
  render(<App />)
  return waitFor(() => expect(screen.getByTestId('weather-provider-section')).toBeInTheDocument())
}

beforeEach(() => {
  resetMockRound()
  window.localStorage.clear()
})

describe('Settings weather provider', () => {
  it('defaults to the free provider with no key input shown', async () => {
    await renderSettings()
    const select = screen.getByTestId('weather-provider-select') as HTMLSelectElement
    expect(select.value).toBe('open-meteo')
    expect(screen.queryByTestId('weather-provider-key')).not.toBeInTheDocument()
    expect(screen.getByTestId('weather-provider-section')).toHaveTextContent('اگر ارائه‌دهنده انتخاب‌شده پاسخ ندهد')
  })

  it('a keyed provider shows the key input; saving stores it masked (last 4 only)', async () => {
    await renderSettings()
    fireEvent.change(screen.getByTestId('weather-provider-select'), { target: { value: 'openweathermap' } })
    const keyInput = screen.getByTestId('weather-provider-key') as HTMLInputElement
    expect(keyInput.type).toBe('password')
    fireEvent.change(keyInput, { target: { value: 'sk-test-key-1234' } })
    fireEvent.click(screen.getByTestId('weather-provider-save'))
    await waitFor(() => expect(screen.getByTestId('weather-provider-saved')).toBeInTheDocument())
    expect(screen.getByTestId('weather-provider-key-saved')).toHaveTextContent('••••1234')
    expect(screen.getByTestId('weather-provider-section').textContent).not.toContain('sk-test-key-1234')
    const stored = await apiGet<{ provider: string; has_key: boolean; key_hint: string }>('/settings/weather/provider')
    expect(stored.data.provider).toBe('openweathermap')
    expect(stored.data.has_key).toBe(true)
    expect(stored.data.key_hint).toBe('••••1234')
  })

  it('saving with an empty key field keeps the stored key', async () => {
    await apiPut('/settings/weather/provider', { provider: 'weatherapi', api_key: 'wa-key-9999' })
    await renderSettings()
    const select = screen.getByTestId('weather-provider-select') as HTMLSelectElement
    expect(select.value).toBe('weatherapi')
    expect(screen.getByTestId('weather-provider-key-saved')).toHaveTextContent('••••9999')
    fireEvent.click(screen.getByTestId('weather-provider-save'))
    await waitFor(() => expect(screen.getByTestId('weather-provider-saved')).toBeInTheDocument())
    const stored = await apiGet<{ has_key: boolean; key_hint: string }>('/settings/weather/provider')
    expect(stored.data.has_key).toBe(true)
    expect(stored.data.key_hint).toBe('••••9999')
  })

  it('save dispatches the provider-change event', async () => {
    await renderSettings()
    const events: Event[] = []
    const listener = (event: Event) => { events.push(event) }
    window.addEventListener('autods-weather-provider-change', listener)
    try {
      fireEvent.change(screen.getByTestId('weather-provider-select'), { target: { value: 'weatherapi' } })
      fireEvent.change(screen.getByTestId('weather-provider-key'), { target: { value: 'wa-key-9999' } })
      fireEvent.click(screen.getByTestId('weather-provider-save'))
      await waitFor(() => expect(screen.getByTestId('weather-provider-saved')).toBeInTheDocument())
      expect(events.length).toBe(1)
    } finally {
      window.removeEventListener('autods-weather-provider-change', listener)
    }
  })

  it('test connection shows success with kind, temperature and city', async () => {
    await renderSettings()
    fireEvent.click(screen.getByTestId('weather-provider-test'))
    await waitFor(() => expect(screen.getByTestId('weather-provider-test-result')).toBeInTheDocument())
    const result = screen.getByTestId('weather-provider-test-result')
    expect(result).toHaveTextContent('اتصال برقرار شد')
    expect(result).toHaveTextContent('صاف')
    expect(result).toHaveTextContent('22°')
    // City-name localization (user, 2026-12-02): the fa UI shows the
    // Persian city name — the API still returns the Latin 'Tehran'
    // (see the mock-endpoint test below); only the display localizes.
    expect(result).toHaveTextContent('تهران')
    expect(result).not.toHaveTextContent('Tehran')
  })
})

describe('mock weather provider endpoints', () => {
  it('GET /settings/weather/provider returns the free default without a key', async () => {
    const { data } = await apiGet<{ provider: string; has_key: boolean; key_hint: string | null }>(
      '/settings/weather/provider')
    expect(data).toEqual({ provider: 'open-meteo', has_key: false, key_hint: null })
  })

  it('PUT persists the provider; omitted api_key keeps the key, empty clears it', async () => {
    await apiPut('/settings/weather/provider', { provider: 'openweathermap', api_key: 'sk-test-key-1234' })
    const kept = await apiPut<{ has_key: boolean; key_hint: string }>(
      '/settings/weather/provider', { provider: 'weatherapi' })
    expect(kept.data.has_key).toBe(true)
    expect(kept.data.key_hint).toBe('••••1234')
    const cleared = await apiPut<{ has_key: boolean; key_hint: string | null }>(
      '/settings/weather/provider', { provider: 'open-meteo', api_key: '' })
    expect(cleared.data.has_key).toBe(false)
    expect(cleared.data.key_hint).toBeNull()
  })

  it('PUT rejects an unknown provider', async () => {
    await expect(apiPut('/settings/weather/provider', { provider: 'darksky' })).rejects.toThrow()
  })

  it('POST /settings/weather/test returns mock success for the default city', async () => {
    const { data } = await apiPost<{ ok: boolean; kind: string; temperature_c: number; city: string }>(
      '/settings/weather/test', {})
    expect(data).toEqual({ ok: true, kind: 'clear', temperature_c: 22, city: 'Tehran' })
  })

  it('GET /weather/current returns a mock live payload', async () => {
    const { data } = await apiGet<{
      kind: string; wind_speed_kmh: number; wind_direction_deg: number; temperature_c: number
      provider: string; fallback_used: boolean; source: string
    }>('/weather/current?latitude=35.6892&longitude=51.389')
    expect(data.kind).toBe('clear')
    expect(data.wind_speed_kmh).toBe(5.1)
    expect(data.wind_direction_deg).toBe(266)
    expect(data.temperature_c).toBe(22)
    expect(data.provider).toBe('open-meteo')
    expect(data.fallback_used).toBe(false)
    expect(data.source).toBe('live')
  })
})
