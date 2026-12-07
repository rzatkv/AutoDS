// Multi-provider weather Settings — REMOVED in the full pre-seasonal
// revert (2026-12-07): the provider select + key input + test UI is
// gone, and this file asserts that absence. What stays tested: the
// mock provider / test / current endpoints. Demo/mock mode uses mock
// data — no real keys.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { apiGet, apiPost, apiPut } from '../api'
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

function renderSettings() {
  loginAsAdmin()
  window.location.hash = '#/settings?tab=general'
  render(<App />)
  return waitFor(() => expect(screen.getByTestId('settings-admins-link')).toBeInTheDocument())
}

beforeEach(() => {
  resetCannedRound()
  window.localStorage.clear()
})

describe('weather provider UI is gone (full pre-seasonal revert, 2026-12-07)', () => {
  it('settings page has no weather provider section', async () => {
    await renderSettings()
    expect(screen.queryByTestId('weather-provider-section')).not.toBeInTheDocument()
    expect(screen.queryByTestId('weather-provider-select')).not.toBeInTheDocument()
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
