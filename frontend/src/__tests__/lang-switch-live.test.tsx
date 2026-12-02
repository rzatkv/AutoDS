// Language switch re-localization (bug 2, user 2026-12-02).
//
// Root cause: mockGet localizes demo display strings at FETCH time, but
// the real useLiveData() only fetched on mount (effect deps [path]) and
// held the snapshot in state — so after a fa→en→fa switch the dashboard
// recent-customer rows kept showing the language fetched at mount until
// the next 5s live tick. The fix re-fetches on language change.
//
// This file deliberately does NOT mock ../live/useLiveData (unlike the
// other suites, whose live-stub re-reads mockGet on every render and
// would pass even without the fix). It uses the real hook, real timers
// and the default 1s waitFor timeout — well under the 5s tick — so a
// pass proves the switch re-localizes immediately, not via a tick.
import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { mockGet, resetMockRound, setMockDemoLang } from '../mockData'
import { resetLiveMock } from '../live/liveMock'

function loginAsAdmin() {
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem(
    'autods.user',
    JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
  )
}

async function switchLanguage(code: 'fa' | 'en') {
  fireEvent.click(screen.getByTestId('language-toggle'))
  await waitFor(() => expect(screen.getByTestId(`language-option-${code}`)).toBeInTheDocument())
  fireEvent.click(screen.getByTestId(`language-option-${code}`))
}

beforeEach(() => {
  resetMockRound()
  resetLiveMock()
  setMockDemoLang('fa')
  window.localStorage.clear()
  window.localStorage.setItem('autods.lang', 'fa')
  loginAsAdmin()
})

describe('mockGet re-localizes after a language switch', () => {
  it('recent-customers names follow fa -> en -> fa via setMockDemoLang', () => {
    // NOTE (previous round): mockGet-level tests after an App mount must
    // use setMockDemoLang() — the module-level mock language takes
    // precedence over localStorage once the App has synced it.
    setMockDemoLang('fa')
    const fa = mockGet('/dashboard/recent-customers') as { customers: Array<{ full_name: string }> }
    expect(fa.customers.map((c) => c.full_name)).toContain('مشتری نمایشی ۰۶')
    expect(fa.customers.map((c) => c.full_name).join(' ')).not.toContain('Demo Customer')
    setMockDemoLang('en')
    const en = mockGet('/dashboard/recent-customers') as { customers: Array<{ full_name: string }> }
    expect(en.customers.map((c) => c.full_name)).toContain('Demo Customer 06')
    expect(en.customers.map((c) => c.full_name).join(' ')).not.toContain('مشتری نمایشی')
    setMockDemoLang('fa')
    const faAgain = mockGet('/dashboard/recent-customers') as { customers: Array<{ full_name: string }> }
    expect(faAgain.customers.map((c) => c.full_name)).toContain('مشتری نمایشی ۰۶')
    expect(faAgain.customers.map((c) => c.full_name).join(' ')).not.toContain('Demo Customer')
  })

  it('high-usage and last-packages customer names follow fa -> en -> fa', () => {
    setMockDemoLang('fa')
    const faHigh = mockGet('/dashboard/high-usage-services') as { services: Array<{ customer: string }> }
    expect(faHigh.services.map((s) => s.customer)).toContain('مشتری نمایشی ۰۱')
    const faLast = mockGet('/dashboard/last-activated-packages') as { packages: Array<{ customer: string }> }
    expect(faLast.packages.map((p) => p.customer)).toContain('مشتری نمایشی ۰۱')
    setMockDemoLang('en')
    const enHigh = mockGet('/dashboard/high-usage-services') as { services: Array<{ customer: string }> }
    expect(enHigh.services.map((s) => s.customer)).toContain('Demo Customer 01')
    const enLast = mockGet('/dashboard/last-activated-packages') as { packages: Array<{ customer: string }> }
    expect(enLast.packages.map((p) => p.customer)).toContain('Demo Customer 01')
    setMockDemoLang('fa')
    const faHighAgain = mockGet('/dashboard/high-usage-services') as { services: Array<{ customer: string }> }
    expect(faHighAgain.services.map((s) => s.customer)).toContain('مشتری نمایشی ۰۱')
  })
})

describe('dashboard re-localizes on language switch without a reload', () => {
  it('fa -> en -> fa: recent-customers rows follow the switch immediately', async () => {
    window.location.hash = '#/dashboard'
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('recent-customers-widget')).toBeInTheDocument())
    const widget = screen.getByTestId('recent-customers-widget')
    await waitFor(() => expect(widget).toHaveTextContent('مشتری نمایشی ۰۶'))
    expect(widget).not.toHaveTextContent('Demo Customer 06')

    await switchLanguage('en')
    // Default waitFor timeout (1s) is well under the 5s live tick: a
    // pass here proves the switch itself re-fetched, not the ticker.
    await waitFor(() => expect(widget).toHaveTextContent('Demo Customer 06'))
    expect(widget).not.toHaveTextContent('مشتری نمایشی ۰۶')

    await switchLanguage('fa')
    await waitFor(() => expect(widget).toHaveTextContent('مشتری نمایشی ۰۶'))
    expect(widget).not.toHaveTextContent('Demo Customer 06')
  })

  it('fa -> en -> fa: high-usage widget customer names follow the switch', async () => {
    window.location.hash = '#/dashboard'
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('high-usage-widget')).toBeInTheDocument())
    const widget = screen.getByTestId('high-usage-widget')
    await waitFor(() => expect(widget).toHaveTextContent('مشتری نمایشی ۰۱'))
    expect(widget).not.toHaveTextContent('Demo Customer 01')

    await switchLanguage('en')
    await waitFor(() => expect(widget).toHaveTextContent('Demo Customer 01'))
    expect(widget).not.toHaveTextContent('مشتری نمایشی ۰۱')

    await switchLanguage('fa')
    await waitFor(() => expect(widget).toHaveTextContent('مشتری نمایشی ۰۱'))
    expect(widget).not.toHaveTextContent('Demo Customer 01')
  })
})
