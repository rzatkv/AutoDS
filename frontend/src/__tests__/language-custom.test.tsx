import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { dirFor, registerCustomLanguage, t, unregisterCustomLanguage } from '../i18n'
import { resetCannedRound } from '../cannedData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
  vi.clearAllMocks()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'canned@autods.local' }))
})

afterEach(() => {
  unregisterCustomLanguage('de')
  unregisterCustomLanguage('ar')
})

describe('dedup-ux (C): custom languages in the header toggle', () => {
  it('t() reads custom strings, falls back to fa for missing keys, dirFor honours custom direction', () => {
    registerCustomLanguage('ar', 'العربية', 'rtl', { dashboard: 'لوحة التحكم' })
    expect(t('ar', 'dashboard')).toBe('لوحة التحكم')
    expect(t('ar', 'services')).toBe(t('fa', 'services'))
    expect(dirFor('ar')).toBe('rtl')
    registerCustomLanguage('de', 'Deutsch', 'ltr', { dashboard: 'Instrumententafel' })
    expect(t('de', 'dashboard')).toBe('Instrumententafel')
    expect(dirFor('de')).toBe('ltr')
    unregisterCustomLanguage('de')
    expect(t('de', 'dashboard')).toBe(t('fa', 'dashboard'))
  })

  it('a language added in Settings appears in the header toggle and can be selected', async () => {
    window.location.hash = '#/settings'
    render(<App />)
    fireEvent.click(screen.getByTestId('settings-tab-languages'))
    await waitFor(() => expect(screen.getByTestId('languages-section')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('language-add'))
    fireEvent.change(screen.getByTestId('language-code'), { target: { value: 'de' } })
    fireEvent.change(screen.getByTestId('language-name'), { target: { value: 'Deutsch' } })
    fireEvent.click(screen.getByTestId('language-form-submit'))
    await waitFor(() => expect(screen.getByTestId('language-de')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('language-toggle'))
    await waitFor(() => expect(screen.getByTestId('language-option-de')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('language-option-de'))
    await waitFor(() => expect(document.documentElement.lang).toBe('de'))
    expect(document.documentElement.dir).toBe('ltr')
    expect(window.localStorage.getItem('autods.lang')).toBe('de')
  })

  it('selecting a registered custom language renders its strings', async () => {
    registerCustomLanguage('de', 'Deutsch', 'ltr', { dashboard: 'Instrumententafel' })
    window.location.hash = '#/dashboard'
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('main-nav')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('language-toggle'))
    await waitFor(() => expect(screen.getByTestId('language-option-de')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('language-option-de'))
    await waitFor(() => expect(document.documentElement.lang).toBe('de'))
    expect(screen.getByTestId('main-nav')).toHaveTextContent('Instrumententafel')
  })
})
