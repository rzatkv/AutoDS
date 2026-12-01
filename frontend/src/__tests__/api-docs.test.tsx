import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'
import { resetMockRound } from '../mockData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetMockRound()
  vi.clearAllMocks()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem(
    'autods.user',
    JSON.stringify({ username: 'demo', role: 'super_admin', email: 'demo@autods.local' }),
  )
})

function renderAuthed(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

function openTab(tab: string) {
  fireEvent.click(screen.getByTestId(`api-docs-tab-${tab}`))
}

function clickLang(containerTestId: string, label: string) {
  fireEvent.click(within(screen.getByTestId(containerTestId)).getByText(label))
}

// Price/money words must never appear in the docs (amounts belong only in
// the WHMCS module). Word boundaries keep "activate" (…actiVATe…) out.
const NO_PRICE = /تومان|ریال|قیمت|amount|currency|\bprice\b|\bVAT\b/i

describe('api docs page (LMP-style UI, AutoDS content)', () => {
  it('renders all five tabs and switches between them', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    // Default tab is auth.
    expect(screen.getByTestId('api-docs-auth')).toBeInTheDocument()
    for (const [tab, section] of [
      ['endpoints', 'api-docs-endpoints'],
      ['samples', 'api-docs-samples'],
      ['webhooks', 'api-docs-webhooks'],
      ['guides', 'api-docs-guides'],
      ['auth', 'api-docs-auth'],
    ] as const) {
      openTab(tab)
      expect(screen.getByTestId(section)).toBeInTheDocument()
    }
  })

  it('auth tab: JWT login sample has a real body, no duplicated /api/v1, copy works', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('docs-auth-login-sample')).toBeInTheDocument())
    const sample = screen.getByTestId('docs-auth-login-sample')
    expect(sample.textContent).toMatch(/demo@autods\.local/)
    expect(sample.textContent).toMatch(/https:\/\/autods\.example\.com\/api\/v1\/auth\/login/)
    expect(sample.textContent).not.toMatch(/\/api\/v1\/api\/v1/)
    // Every sample carries a copy button with "Copied" feedback.
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const copyBtn = within(sample).getByTestId('docs-copy-button')
    fireEvent.click(copyBtn)
    await waitFor(() => expect(copyBtn.className).toMatch(/copied/))
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('demo@autods.local'))
    // All four auth sub-views render.
    for (const view of ['apiKeys', 'moduleAuth', 'moduleSigning'] as const) {
      fireEvent.click(within(screen.getByTestId('api-docs-auth-views')).getByText(
        view === 'apiKeys' ? 'کلیدهای وب‌سرویس' : view === 'moduleAuth' ? 'احراز هویت ماژول' : 'ساختن امضا',
      ))
    }
    expect(screen.getByTestId('docs-signing-sample').textContent).toMatch(/HMAC/i)
  })

  it('endpoints tab: paginated, searchable, per-endpoint samples in all 5 languages', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    openTab('endpoints')
    expect(screen.getByTestId('api-docs-count')).toHaveTextContent('196')
    // jsdom viewport → 6 rows per page.
    expect(screen.getAllByTestId('api-docs-route-row')).toHaveLength(6)
    fireEvent.change(screen.getByTestId('api-docs-search'), { target: { value: 'activity-log' } })
    const rows = screen.getAllByTestId('api-docs-route-row')
    expect(rows.length).toBeGreaterThanOrEqual(1)
    fireEvent.click(rows[0])
    await waitFor(() => expect(screen.getByTestId('api-docs-endpoint-sample')).toBeInTheDocument())
    const sample = screen.getByTestId('docs-endpoint-sample')
    expect(sample.textContent).toMatch(/https:\/\/autods\.example\.com\/api\/v1\/activity-log/)
    expect(sample.textContent).not.toMatch(/\/api\/v1\/api\/v1/)
    // Same endpoint in every language.
    clickLang('api-docs-endpoint-langs', 'Python')
    expect(screen.getByTestId('docs-endpoint-sample').textContent).toMatch(/import requests/)
    clickLang('api-docs-endpoint-langs', 'PHP')
    expect(screen.getByTestId('docs-endpoint-sample').textContent).toMatch(/<\?php/)
    clickLang('api-docs-endpoint-langs', 'Go')
    expect(screen.getByTestId('docs-endpoint-sample').textContent).toMatch(/package main/)
    clickLang('api-docs-endpoint-langs', 'JavaScript')
    expect(screen.getByTestId('docs-endpoint-sample').textContent).toMatch(/fetch\(/)
    // Pager moves to the next page.
    fireEvent.change(screen.getByTestId('api-docs-search'), { target: { value: '' } })
    fireEvent.click(screen.getByText('بعدی'))
    expect(screen.getAllByTestId('api-docs-route-row')).toHaveLength(6)
  })

  it('samples tab: every op renders a real body in every language', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    openTab('samples')
    const opButtons = within(screen.getByTestId('api-docs-sample-ops')).getAllByRole('button')
    expect(opButtons).toHaveLength(6)
    const expected: RegExp[] = [
      /demo@autods\.local/,
      /monthly_quota_bytes/,
      /services\/\{service_id\}/,
      /suspend/,
      /edge-router-01/,
      /\/api\/v1\/usage\/summary/,
    ]
    for (let i = 0; i < 6; i++) {
      fireEvent.click(opButtons[i])
      const sample = screen.getByTestId('docs-op-sample')
      expect(sample.textContent).toMatch(expected[i])
      expect(sample.textContent).not.toMatch(/\/api\/v1\/api\/v1/)
      // No empty {} bodies: every write op carries real fields.
      if (i === 1 || i === 4) {
        expect(sample.textContent).not.toMatch(/-d '\{\}'/)
      }
      // Every language renders the same op.
      for (const langLabel of ['Python', 'JavaScript', 'PHP', 'Go']) {
        clickLang('api-docs-sample-langs', langLabel)
        const again = screen.getByTestId('docs-op-sample')
        expect(again.textContent).not.toMatch(/\/api\/v1\/api\/v1/)
        expect(again.textContent!.length).toBeGreaterThan(40)
      }
      clickLang('api-docs-sample-langs', 'cURL')
    }
  })

  it('webhooks tab: payloads, 8-language verify, live delivery log', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    openTab('webhooks')
    expect(screen.getByTestId('docs-webhook-outbound-payload').textContent).toMatch(/usage\.push/)
    expect(screen.getByTestId('docs-webhook-outbound-payload').textContent).toMatch(/ADS-SRV-2026-000001/)
    expect(screen.getByTestId('api-docs-webhooks').textContent).toMatch(
      /https:\/\/whmcs\.example\.com\/hooks\/autods/,
    )
    fireEvent.click(within(screen.getByTestId('api-docs-webhook-views')).getByText('تأیید امضا'))
    clickLang('api-docs-verify-langs', 'Ruby')
    expect(screen.getByTestId('docs-webhook-verify-sample').textContent).toMatch(/OpenSSL::HMAC/)
    clickLang('api-docs-verify-langs', 'Java')
    expect(screen.getByTestId('docs-webhook-verify-sample').textContent).toMatch(/HmacSHA256/)
    clickLang('api-docs-verify-langs', 'C#')
    expect(screen.getByTestId('docs-webhook-verify-sample').textContent).toMatch(/HMACSHA256/)
    fireEvent.click(within(screen.getByTestId('api-docs-webhook-views')).getByText('گزارش تحویل'))
    await waitFor(() =>
      expect(screen.getAllByTestId('docs-webhook-delivery-row').length).toBeGreaterThan(0),
    )
  })

  it('guides tab: quickstart, WHMCS and webhooks guides with samples', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    openTab('guides')
    expect(screen.getByTestId('docs-guide-login-sample').textContent).toMatch(/demo@autods\.local/)
    clickLang('api-docs-guide-langs', 'Go')
    expect(screen.getByTestId('docs-guide-login-sample').textContent).toMatch(/package main/)
    fireEvent.click(within(screen.getByTestId('api-docs-guide-views')).getByText('ماژول WHMCS'))
    expect(screen.getByTestId('docs-guide-whmcs-sample').textContent).toMatch(/X-AutoDS-Signature/)
    expect(screen.getByTestId('docs-guide-whmcs-sample').textContent).toMatch(/whmcs_service_id/)
    fireEvent.click(within(screen.getByTestId('api-docs-guide-views')).getByText('وب‌هوک‌ها'))
    expect(screen.getByTestId('docs-guide-webhook-payload').textContent).toMatch(/usage\.push/)
  })

  it('contains no price or money strings on any tab', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    for (const tab of ['auth', 'endpoints', 'samples', 'webhooks', 'guides'] as const) {
      openTab(tab)
      expect(document.body.textContent).not.toMatch(NO_PRICE)
    }
  })
})
