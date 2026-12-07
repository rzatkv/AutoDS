import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { apiPut } from '../api'
import { registerCustomLanguage, unregisterCustomLanguage } from '../i18n'
import { resetCannedRound } from '../cannedData'

// Live layer: stubbed like the other suites — the mock feed is served
// synchronously, so brand assertions are deterministic.
vi.mock('../live/useLiveData', () => import('./live-stub'))

const FA_DEFAULT = 'سامانه پایش ترافیک AutoDS'
const EN_DEFAULT = 'AutoDS Traffic Monitoring System'

function loginAsAdmin() {
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem(
    'autods.user',
    JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }),
  )
}

function brandText(): string | null {
  return document.querySelector('.layout-brand .gradient-text')?.textContent ?? null
}

beforeEach(() => {
  resetCannedRound()
  window.localStorage.clear()
  document.title = ''
})

afterEach(() => {
  unregisterCustomLanguage('de')
})

describe('panel display name (round 3, item J)', () => {
  it('defaults: fa UI shows the fa display name in the brand and the browser title', () => {
    loginAsAdmin()
    window.location.hash = '#/dashboard'
    render(<App />)
    expect(brandText()).toBe(FA_DEFAULT)
    expect(document.title).toBe(FA_DEFAULT)
  })

  it('defaults: en UI shows the en display name in the brand and the browser title', () => {
    loginAsAdmin()
    window.localStorage.setItem('autods.lang', 'en')
    window.location.hash = '#/dashboard'
    render(<App />)
    expect(brandText()).toBe(EN_DEFAULT)
    expect(document.title).toBe(EN_DEFAULT)
  })

  it('defaults: the login page shows the fa display name', () => {
    window.location.hash = '#/login'
    render(<App />)
    expect(document.querySelector('.login-form h1')?.textContent).toBe(FA_DEFAULT)
    expect(document.title).toBe(FA_DEFAULT)
  })

  it('setting custom names updates the displayed brand and title, per locale', async () => {
    await apiPut('/settings/site/update', {
      panel_name_fa: 'پنل آزمایشی',
      panel_name_en: 'Test Panel',
    })
    loginAsAdmin()
    window.location.hash = '#/dashboard'
    const { unmount } = render(<App />)
    expect(brandText()).toBe('پنل آزمایشی')
    expect(document.title).toBe('پنل آزمایشی')
    unmount()

    // Same stored names, English UI: the en name shows.
    window.localStorage.setItem('autods.lang', 'en')
    render(<App />)
    expect(brandText()).toBe('Test Panel')
    expect(document.title).toBe('Test Panel')
  })

  it('a non-fa locale also shows the en name (not just English)', async () => {
    await apiPut('/settings/site/update', {
      panel_name_fa: 'پنل آزمایشی',
      panel_name_en: 'Test Panel',
    })
    registerCustomLanguage('de', 'Deutsch', 'ltr', { dashboard: 'Instrumententafel' })
    loginAsAdmin()
    window.localStorage.setItem('autods.lang', 'de')
    window.location.hash = '#/dashboard'
    render(<App />)
    expect(brandText()).toBe('Test Panel')
    expect(document.title).toBe('Test Panel')
  })

  it('empty names fall back to the built-in defaults', async () => {
    await apiPut('/settings/site/update', {
      panel_name_fa: 'پنل آزمایشی',
      panel_name_en: 'Test Panel',
    })
    await apiPut('/settings/site/update', { panel_name_fa: '', panel_name_en: '' })
    loginAsAdmin()
    window.location.hash = '#/dashboard'
    render(<App />)
    expect(brandText()).toBe(FA_DEFAULT)
    expect(document.title).toBe(FA_DEFAULT)
  })

  it('the About page shows the custom panel name', async () => {
    await apiPut('/settings/site/update', {
      panel_name_fa: 'پنل آزمایشی',
      panel_name_en: 'Test Panel',
    })
    loginAsAdmin()
    window.location.hash = '#/about'
    render(<App />)
    expect(document.querySelector('.about-hero h1')?.textContent).toBe('پنل آزمایشی')
  })

  it('the Settings panel-name section saves both names', async () => {
    loginAsAdmin()
    window.location.hash = '#/settings'
    const { unmount } = render(<App />)
    await waitFor(() => expect(screen.getByTestId('panel-name-section')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('panel-name-fa'), { target: { value: 'پنل آزمایشی' } })
    fireEvent.change(screen.getByTestId('panel-name-en'), { target: { value: 'Test Panel' } })
    fireEvent.click(screen.getByTestId('panel-name-save'))
    await waitFor(() => expect(screen.getByTestId('panel-name-saved')).toBeInTheDocument())
    // The stored names drive the brand on the next render.
    unmount()
    window.location.hash = '#/dashboard'
    render(<App />)
    expect(brandText()).toBe('پنل آزمایشی')
  })
})
