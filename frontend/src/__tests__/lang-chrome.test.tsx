import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { resetCannedRound, resetCannedTwoFa } from '../cannedData'

// Language-purity sweep (user, 2026-12-02) — SETTINGS / LOGIN / LAYOUT /
// DOCS chrome: every user-facing string in these areas must render
// through i18n in BOTH fa and en. Language is set via localStorage
// 'autods.lang' before render (context.tsx initialLang reads it).
// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))
// jsdom has no canvas: stub the QR encoder (real browsers render it).
vi.mock('qrcode', () => ({ default: { toDataURL: async () => 'data:image/png;base64,FAKEQR' } }))

beforeEach(() => {
  resetCannedRound()
  resetCannedTwoFa()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'canned@autods.local' }))
})

function renderLang(lang: 'fa' | 'en', route: string) {
  window.localStorage.setItem('autods.lang', lang)
  window.location.hash = `#/${route}`
  return render(<App />)
}

describe('lang-chrome: about credits', () => {
  it.each([['fa', 'ساخته شده با', 'توسط'], ['en', 'Built with', 'by']] as const)(
    'credits line is translated in %s (name kept as-is)',
    async (lang, builtWith, by) => {
      renderLang(lang, 'about')
      await waitFor(() => expect(screen.getByTestId('about-tabs')).toBeInTheDocument())
      fireEvent.click(screen.getByTestId('about-tab-credits'))
      const credit = screen.getByTestId('about-credit')
      expect(credit).toHaveTextContent(builtWith)
      expect(credit).toHaveTextContent(by)
      expect(credit).toHaveTextContent('Reza Karimi')
    },
  )
})

describe('lang-chrome: alert severity', () => {
  it.each([['fa', 'اطلاع'], ['en', 'Info']] as const)(
    'bell panel and alert detail show the translated severity in %s, never the raw code',
    async (lang, label) => {
      renderLang(lang, 'dashboard')
      await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
      fireEvent.click(screen.getByTestId('notifications-bell'))
      await waitFor(() => expect(screen.getByTestId('notif-panel')).toBeInTheDocument())
      const first = screen.getAllByTestId('notif-item')[0]
      expect(first).toHaveTextContent(label)
      fireEvent.click(first)
      const modal = screen.getByTestId('alert-detail-modal')
      expect(modal).toHaveTextContent(label)
      expect(modal).toHaveTextContent('ADS-SRV-2026-000003')
      if (lang === 'fa') expect(modal.textContent).not.toMatch(/\binfo\b/i)
    },
  )
})

describe('lang-chrome: device type', () => {
  it.each([['fa', 'روتر', 'router'], ['en', 'Router', 'روتر']] as const)(
    'active-devices widget shows the translated device type in %s',
    async (lang, label, absent) => {
      renderLang(lang, 'dashboard')
      await waitFor(() => expect(screen.getByTestId('active-devices-widget')).toBeInTheDocument())
      const widget = screen.getByTestId('active-devices-widget')
      expect(widget).toHaveTextContent(label)
      expect(widget.textContent).not.toContain(absent)
    },
  )
})

describe('lang-chrome: theme preset names', () => {
  it.each([['fa', 'اقیانوسی', 'پیش‌فرض', 'Ocean'], ['en', 'Ocean', 'Default', 'اقیانوسی']] as const)(
    'theme picker shows translated preset names in %s',
    async (lang, ocean, fallback, absent) => {
      renderLang(lang, 'settings')
      await waitFor(() => expect(screen.getByTestId('theme-picker')).toBeInTheDocument())
      const picker = screen.getByTestId('theme-picker')
      expect(picker).toHaveTextContent(ocean)
      expect(picker).toHaveTextContent(fallback)
      expect(picker.textContent).not.toContain(absent)
    },
  )
})

describe('lang-chrome: chart aria-label', () => {
  it.each([['fa', 'نمودار'], ['en', 'Chart']] as const)(
    'hourly chart svg carries the translated aria-label in %s',
    async (lang, label) => {
      renderLang(lang, 'dashboard')
      await waitFor(() => expect(screen.getByTestId('hourly-traffic-chart')).toBeInTheDocument())
      await waitFor(() => expect(
        screen.getByTestId('hourly-traffic-chart').querySelector('svg'),
      ).not.toBeNull())
      expect(
        screen.getByTestId('hourly-traffic-chart').querySelector('svg'),
      ).toHaveAttribute('aria-label', label)
    },
  )
})

describe('lang-chrome: 2FA QR alt text', () => {
  it.each([['fa', 'کد QR'], ['en', 'QR code']] as const)(
    'setup QR image has the translated alt text in %s',
    async (lang, alt) => {
      renderLang(lang, 'profile')
      await waitFor(() => expect(screen.getByTestId('twofa-section')).toBeInTheDocument())
      fireEvent.click(screen.getByTestId('twofa-setup-start'))
      await waitFor(() => expect(screen.getByTestId('twofa-qr')).toBeInTheDocument())
      expect(screen.getByTestId('twofa-qr')).toHaveAttribute('alt', alt)
    },
  )
})

describe('lang-chrome: managed-language direction', () => {
  it.each([['fa', 'راست‌به‌چپ', 'rtl'], ['en', 'Right-to-left', 'راست‌به‌چپ']] as const)(
    'languages list shows the translated direction in %s, never the raw code',
    async (lang, label, absent) => {
      renderLang(lang, 'settings')
      fireEvent.click(screen.getByTestId('settings-tab-languages'))
      await waitFor(() => expect(screen.getByTestId('languages-section')).toBeInTheDocument())
      const row = screen.getByTestId('language-fa')
      expect(row).toHaveTextContent(label)
      expect(row.textContent).not.toContain(absent)
    },
  )
})

describe('lang-chrome: api-docs webhook deliveries', () => {
  it.each([
    ['fa', 'گزارش تحویل', 'خروجی', 'تحویل شد', 'outbound'],
    ['en', 'Delivery log', 'Outbound', 'Delivered', 'خروجی'],
  ] as const)(
    'deliveries table shows translated direction and status in %s',
    async (lang, deliveriesTab, direction, status, absent) => {
      renderLang(lang, 'api-docs')
      await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
      fireEvent.click(screen.getByTestId('api-docs-tab-webhooks'))
      fireEvent.click(screen.getByText(deliveriesTab))
      await waitFor(() => expect(screen.getAllByTestId('docs-webhook-delivery-row').length).toBeGreaterThan(0))
      const first = screen.getAllByTestId('docs-webhook-delivery-row')[0]
      expect(first).toHaveTextContent(direction)
      expect(first).toHaveTextContent(status)
      expect(first.textContent).not.toContain(absent)
    },
  )
})

describe('lang-chrome: login page labels', () => {
  it.each([
    ['fa', 'ورود', 'مدیریت ترافیک سرورهای اختصاصی', 'Sign in'],
    ['en', 'Sign in', 'Dedicated-server traffic management', 'ورود'],
  ] as const)(
    'login page renders its own bilingual labels in %s with no leak from the other language',
    async (lang, signIn, subtitle, absent) => {
      renderLang(lang, 'login')
      await waitFor(() => expect(screen.getByTestId('login-form')).toBeInTheDocument())
      expect(screen.getByTestId('login-submit')).toHaveTextContent(signIn)
      expect(screen.getByTestId('login-form')).toHaveTextContent(subtitle)
      expect(screen.getByTestId('login-form').textContent).not.toContain(absent)
    },
  )
})
