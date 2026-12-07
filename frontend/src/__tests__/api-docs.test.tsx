import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'
import { resetCannedRound } from '../cannedData'
import { API_ROUTES_SNAPSHOT } from '../apiSnapshot'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
  vi.clearAllMocks()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem(
    'autods.user',
    JSON.stringify({ username: 'demo', role: 'super_admin', email: 'canned@autods.local' }),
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
      ['examples', 'api-docs-examples'],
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
    await waitFor(() => expect(screen.getByTestId('docs-auth-login-example')).toBeInTheDocument())
    const sample = screen.getByTestId('docs-auth-login-example')
    expect(sample.textContent).toMatch(/admin@example\.com/)
    expect(sample.textContent).toMatch(/https:\/\/autods\.example\.com\/api\/v1\/auth\/login/)
    expect(sample.textContent).not.toMatch(/\/api\/v1\/api\/v1/)
    // Every sample carries a copy button with "Copied" feedback.
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const copyBtn = within(sample).getByTestId('docs-copy-button')
    fireEvent.click(copyBtn)
    await waitFor(() => expect(copyBtn.className).toMatch(/copied/))
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('admin@example.com'))
    // All four auth sub-views render.
    for (const view of ['apiKeys', 'moduleAuth', 'moduleSigning'] as const) {
      fireEvent.click(within(screen.getByTestId('api-docs-auth-views')).getByText(
        view === 'apiKeys' ? 'کلیدهای وب‌سرویس' : view === 'moduleAuth' ? 'احراز هویت ماژول' : 'ساختن امضا',
      ))
    }
    expect(screen.getByTestId('docs-signing-example').textContent).toMatch(/HMAC/i)
  })

  it('auth tab: API-keys view documents create (secret-once) and revoke', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    fireEvent.click(within(screen.getByTestId('api-docs-auth-views')).getByText('کلیدهای وب‌سرویس'))
    const create = screen.getByTestId('docs-apikeys-create-example')
    expect(create.textContent).toMatch(/\/api\/v1\/settings\/api-keys/)
    expect(create.textContent).toMatch(/scopes/)
    expect(create.textContent).not.toMatch(/\/api\/v1\/api\/v1/)
    // The secret is returned only in the create response — a clearly
    // fake placeholder, never a real secret.
    expect(screen.getByTestId('docs-apikeys-create-response').textContent).toMatch(
      /secret-shown-once/,
    )
    const revoke = screen.getByTestId('docs-apikeys-delete-example')
    expect(revoke.textContent).toMatch(/DELETE/)
    expect(revoke.textContent).toMatch(/api-keys\/\{key_id\}/)
    expect(screen.getByTestId('docs-apikeys-delete-response').textContent).toMatch(/"deleted"/)
  })

  it('endpoints tab: paginated, searchable, per-endpoint samples in all 5 languages', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    openTab('endpoints')
    // Cleanup round (2026-12-01): 251 routes (was 260; −8 dead, −1 GitHub).
    // Weather location + multi-provider weather (2026-12-02): +6 → 257.
    // Active sessions, Telegram-style (round 18): +6 → 263.
    expect(screen.getByTestId('api-docs-count')).toHaveTextContent('263')
    // jsdom viewport → 6 rows per page.
    expect(screen.getAllByTestId('api-docs-route-row')).toHaveLength(6)
    fireEvent.change(screen.getByTestId('api-docs-search'), { target: { value: 'activity-log' } })
    const rows = screen.getAllByTestId('api-docs-route-row')
    expect(rows.length).toBeGreaterThanOrEqual(1)
    fireEvent.click(rows[0])
    await waitFor(() => expect(screen.getByTestId('api-docs-endpoint-example')).toBeInTheDocument())
    const sample = screen.getByTestId('docs-endpoint-example')
    expect(sample.textContent).toMatch(/https:\/\/autods\.example\.com\/api\/v1\/activity-log/)
    expect(sample.textContent).not.toMatch(/\/api\/v1\/api\/v1/)
    // Same endpoint in every language.
    clickLang('api-docs-endpoint-langs', 'Python')
    expect(screen.getByTestId('docs-endpoint-example').textContent).toMatch(/import requests/)
    clickLang('api-docs-endpoint-langs', 'PHP')
    expect(screen.getByTestId('docs-endpoint-example').textContent).toMatch(/<\?php/)
    clickLang('api-docs-endpoint-langs', 'Go')
    expect(screen.getByTestId('docs-endpoint-example').textContent).toMatch(/package main/)
    clickLang('api-docs-endpoint-langs', 'JavaScript')
    expect(screen.getByTestId('docs-endpoint-example').textContent).toMatch(/fetch\(/)
    // Pager moves to the next page.
    fireEvent.change(screen.getByTestId('api-docs-search'), { target: { value: '' } })
    fireEvent.click(screen.getByText('بعدی'))
    expect(screen.getAllByTestId('api-docs-route-row')).toHaveLength(6)
  })

  it('endpoints tab: round-3 routes are searchable, and the seized PATCH shows its body', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    openTab('endpoints')
    const search = screen.getByTestId('api-docs-search')
    const countFor = (q: string) => {
      fireEvent.change(search, { target: { value: q } })
      return screen.getByTestId('api-docs-count').textContent
    }
    expect(countFor('provision')).toBe('2')
    expect(countFor('test-connection')).toBe('2')
    expect(countFor('default-traffic-basis')).toBe('2')
    expect(countFor('panel-name')).toBe('1')
    expect(countFor('api-keys')).toBe('3')
    expect(countFor('action-shells')).toBe('5')
    expect(countFor('whmcs/service-groups')).toBe('1')
    expect(countFor('whmcs/devices')).toBe('1')
    expect(countFor('webhooks/inbound')).toBe('1')
    // The seized flow: PATCH /services/{service_id} carries status +
    // seized_reason, and the response shows the resolved basis.
    fireEvent.change(search, { target: { value: 'services/{service_id}' } })
    const rows = screen.getAllByTestId('api-docs-route-row')
    // Sorted by (path, method): DELETE, GET, PATCH, PUT on the bare path.
    fireEvent.click(rows[2])
    await waitFor(() => expect(screen.getByTestId('api-docs-endpoint-example')).toBeInTheDocument())
    const sample = screen.getByTestId('docs-endpoint-example')
    expect(sample.textContent).toMatch(/PATCH/)
    expect(sample.textContent).toMatch(/seized_reason/)
    expect(screen.getByTestId('docs-endpoint-response').textContent).toMatch(/resolved_from/)
  })

  it('snapshot covers every round-3 endpoint in code (no documented fiction, no silent gap)', async () => {
    const has = (method: string, path: string) =>
      API_ROUTES_SNAPSHOT.some((r) => r.method === method && r.path === path)
    // Task-listed endpoints, verified against the backend URL configs.
    const required: [string, string][] = [
      ['POST', '/api/v1/services/{service_id}/provision'],
      ['POST', '/api/v1/whmcs/services/{service_id}/provision'],
      ['POST', '/api/v1/devices/{device_id}/test-connection'],
      ['POST', '/api/v1/devices/test-connection'],
      ['GET', '/api/v1/service-groups'],
      ['GET', '/api/v1/whmcs/service-groups'],
      ['GET', '/api/v1/settings/default-traffic-basis'],
      ['PUT', '/api/v1/settings/default-traffic-basis'],
      ['GET', '/api/v1/nfsen-sources'],
      ['GET', '/api/v1/nfsen-sources/{source_id}/health'],
      ['GET', '/api/v1/nfsen/consumed'],
      ['POST', '/api/v1/policies/create'],
      ['PATCH', '/api/v1/policies/{policy_id}/update'],
      ['POST', '/api/v1/policies/{policy_id}/toggle'],
      ['DELETE', '/api/v1/policies/{policy_id}/delete'],
      ['POST', '/api/v1/command-templates/create'],
      ['PATCH', '/api/v1/command-templates/{template_id}/update'],
      ['POST', '/api/v1/command-templates/{template_id}/toggle'],
      ['DELETE', '/api/v1/command-templates/{template_id}/delete'],
      ['GET', '/api/v1/admins'],
      ['POST', '/api/v1/admins/create'],
      ['PUT', '/api/v1/admins/{admin_id}/update'],
      ['DELETE', '/api/v1/admins/{admin_id}'],
      ['GET', '/api/v1/settings/api-keys'],
      ['POST', '/api/v1/settings/api-keys'],
      ['DELETE', '/api/v1/settings/api-keys/{key_id}'],
      ['GET', '/api/v1/devices/{device_id}/action-shells'],
      ['POST', '/api/v1/devices/{device_id}/action-shells'],
      ['PUT', '/api/v1/devices/{device_id}/action-shells/{shell_id}'],
      ['DELETE', '/api/v1/devices/{device_id}/action-shells/{shell_id}'],
      ['PATCH', '/api/v1/services/{service_id}'],
      ['GET', '/api/v1/whmcs/services/{service_id}/admin'],
      ['GET', '/api/v1/settings/panel-name'],
      ['PUT', '/api/v1/settings/site/update'],
      ['POST', '/api/v1/services/{service_id}/release'],
      ['POST', '/api/v1/services/{service_id}/quota-check'],
      ['GET', '/api/v1/dashboard/stats'],
      ['GET', '/api/v1/dashboard/layout'],
      ['PUT', '/api/v1/dashboard/layout'],
      ['GET', '/api/v1/customer-groups'],
      ['POST', '/api/v1/customer-groups'],
      ['PUT', '/api/v1/customer-groups/{group_id}'],
      ['DELETE', '/api/v1/customer-groups/{group_id}'],
      ['POST', '/api/v1/customers'],
      ['PUT', '/api/v1/customers/{customer_id}'],
      ['DELETE', '/api/v1/customers/{customer_id}'],
      ['POST', '/api/v1/customers/{customer_id}/actions'],
      ['POST', '/api/v1/services/{service_id}/actions'],
      ['POST', '/api/v1/service-groups/{group_id}/actions'],
      ['GET', '/api/v1/traffic/purchased'],
      ['GET', '/api/v1/traffic/records'],
      ['GET', '/api/v1/actions/log'],
      ['GET', '/api/v1/whmcs/devices'],
      ['POST', '/api/v1/whmcs/services/{service_id}/service-group'],
      ['POST', '/api/v1/whmcs/services/{service_id}/shape-check'],
      ['GET', '/api/v1/whmcs/services/{service_id}/logs'],
      ['GET', '/api/v1/whmcs/module/packages'],
      ['POST', '/api/v1/whmcs/module/packages'],
      ['PUT', '/api/v1/whmcs/module/packages/{package_id}'],
      ['DELETE', '/api/v1/whmcs/module/packages/{package_id}'],
      ['GET', '/api/v1/whmcs/module/settings'],
      ['PUT', '/api/v1/whmcs/module/settings'],
      ['GET', '/api/v1/whmcs/module/logs'],
      ['GET', '/api/v1/settings/widgets'],
      ['PUT', '/api/v1/settings/widgets'],
      ['GET', '/api/v1/settings/sync-interval'],
      ['PUT', '/api/v1/settings/sync-interval'],
      ['GET', '/api/v1/settings/webhooks/deliveries'],
      ['POST', '/api/v1/settings/webhooks/test-send'],
      ['PUT', '/api/v1/settings/webhooks'],
      ['POST', '/api/v1/webhooks/inbound'],
      // Weather location + multi-provider weather (2026-12-02).
      ['GET', '/api/v1/settings/weather'],
      ['PUT', '/api/v1/settings/weather/update'],
      ['GET', '/api/v1/settings/weather/provider'],
      ['PUT', '/api/v1/settings/weather/provider'],
      ['POST', '/api/v1/settings/weather/test'],
      ['GET', '/api/v1/weather/current'],
      // Active sessions, Telegram-style (round 18).
      ['GET', '/api/v1/auth/sessions'],
      ['DELETE', '/api/v1/auth/sessions/{session_key}'],
      ['POST', '/api/v1/auth/sessions/terminate-others'],
      ['GET', '/api/v1/auth/sessions/admin'],
      ['DELETE', '/api/v1/auth/sessions/admin/{session_key}'],
      ['POST', '/api/v1/auth/sessions/admin/terminate-user'],
    ]
    for (const [method, path] of required) {
      expect(has(method, path), `${method} ${path} must be in the snapshot`).toBe(true)
    }
    // Two pre-existing snapshot errors, fixed in this round: the
    // template detail view is GET-only (update/delete are /update and
    // /delete), and captcha challenge is POST, not GET.
    expect(has('DELETE', '/api/v1/command-templates/{template_id}')).toBe(false)
    expect(has('PATCH', '/api/v1/command-templates/{template_id}')).toBe(false)
    expect(has('GET', '/api/v1/auth/captcha/challenge')).toBe(false)
    expect(has('POST', '/api/v1/auth/captcha/challenge')).toBe(true)
    // No duplicate rows.
    const keys = API_ROUTES_SNAPSHOT.map((r) => `${r.method} ${r.path}`)
    expect(new Set(keys).size).toBe(keys.length)
    expect(API_ROUTES_SNAPSHOT.length).toBe(263)
  })

  it('samples tab: every op renders a real body in every language', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    openTab('examples')
    const opButtons = within(screen.getByTestId('api-docs-example-ops')).getAllByRole('button')
    expect(opButtons).toHaveLength(10)
    const expected: RegExp[] = [
      /admin@example\.com/,
      /monthly_quota_bytes/,
      /services\/\{service_id\}/,
      /suspend/,
      /edge-router-01/,
      /\/api\/v1\/usage\/summary/,
      /provision/,
      /test-connection/,
      /settings\/api-keys/,
      /default-traffic-basis/,
    ]
    for (let i = 0; i < 10; i++) {
      fireEvent.click(opButtons[i])
      const sample = screen.getByTestId('docs-op-example')
      expect(sample.textContent).toMatch(expected[i])
      expect(sample.textContent).not.toMatch(/\/api\/v1\/api\/v1/)
      // No empty {} bodies: every write op with a body carries real fields.
      // (Provision, index 6, takes no body by design.)
      if (i === 1 || i === 4 || i === 7 || i === 8 || i === 9) {
        expect(sample.textContent).not.toMatch(/-d '\{\}'/)
      }
      // Every language renders the same op.
      for (const langLabel of ['Python', 'JavaScript', 'PHP', 'Go']) {
        clickLang('api-docs-example-langs', langLabel)
        const again = screen.getByTestId('docs-op-example')
        expect(again.textContent).not.toMatch(/\/api\/v1\/api\/v1/)
        expect(again.textContent!.length).toBeGreaterThan(40)
      }
      clickLang('api-docs-example-langs', 'cURL')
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
    expect(screen.getByTestId('docs-webhook-verify-example').textContent).toMatch(/OpenSSL::HMAC/)
    clickLang('api-docs-verify-langs', 'Java')
    expect(screen.getByTestId('docs-webhook-verify-example').textContent).toMatch(/HmacSHA256/)
    clickLang('api-docs-verify-langs', 'C#')
    expect(screen.getByTestId('docs-webhook-verify-example').textContent).toMatch(/HMACSHA256/)
    fireEvent.click(within(screen.getByTestId('api-docs-webhook-views')).getByText('گزارش تحویل'))
    await waitFor(() =>
      expect(screen.getAllByTestId('docs-webhook-delivery-row').length).toBeGreaterThan(0),
    )
  })

  it('guides tab: quickstart, WHMCS and webhooks guides with samples', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    openTab('guides')
    expect(screen.getByTestId('docs-guide-login-example').textContent).toMatch(/admin@example\.com/)
    clickLang('api-docs-guide-langs', 'Go')
    expect(screen.getByTestId('docs-guide-login-example').textContent).toMatch(/package main/)
    fireEvent.click(within(screen.getByTestId('api-docs-guide-views')).getByText('ماژول WHMCS'))
    expect(screen.getByTestId('docs-guide-whmcs-example').textContent).toMatch(/X-AutoDS-Signature/)
    expect(screen.getByTestId('docs-guide-whmcs-example').textContent).toMatch(/whmcs_service_id/)
    // Round 3: the module's provision button (HMAC, same signing scheme).
    expect(screen.getByTestId('docs-guide-whmcs-provision-example').textContent).toMatch(
      /X-AutoDS-Signature/,
    )
    expect(screen.getByTestId('docs-guide-whmcs-provision-example').textContent).toMatch(/provision/)
    expect(screen.getByTestId('docs-guide-whmcs-provision-example').textContent).toMatch(
      /shaped_bandwidth_mbps/,
    )
    fireEvent.click(within(screen.getByTestId('api-docs-guide-views')).getByText('وب‌هوک‌ها'))
    expect(screen.getByTestId('docs-guide-webhook-payload').textContent).toMatch(/usage\.push/)
  })

  it('regression (round 17 group B, item 2): Purpose column shows localized text, never backend operation IDs', async () => {
    // The Purpose column rendered row.summary verbatim — the backend
    // operation ID (e.g. "actions_log_view") — in BOTH languages.
    // It must show proper Persian in fa and proper English in en.
    const { API_PURPOSE, purposeFor } = await import('../apiPurpose')
    // Every snapshot route has a purpose entry (keyed by METHOD + path).
    for (const row of API_ROUTES_SNAPSHOT) {
      const entry = API_PURPOSE[`${row.method} ${row.path}`]
      expect(entry, `${row.method} ${row.path} must have a purpose entry`).toBeDefined()
      expect(entry.fa).not.toMatch(/_/)
      expect(entry.fa).toMatch(/[\u0600-\u06FF]/)
      expect(entry.en).not.toMatch(/_/)
      expect(entry.en).not.toMatch(/[\u0600-\u06FF]/)
      expect(purposeFor(row, 'fa')).toBe(entry.fa)
      expect(purposeFor(row, 'en')).toBe(entry.en)
    }
    // Rendered fa UI: the first page of Purpose cells is Persian.
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    openTab('endpoints')
    const rows = screen.getAllByTestId('api-docs-route-row')
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      const purpose = row.children[2]?.textContent ?? ''
      expect(purpose).not.toMatch(/_/)
      expect(purpose).toMatch(/[\u0600-\u06FF]/)
    }
    // The Purpose text is searchable in both languages.
    fireEvent.change(screen.getByTestId('api-docs-search'), { target: { value: 'ورود به حساب' } })
    expect(screen.getByTestId('api-docs-count').textContent).toBe('1')
    fireEvent.change(screen.getByTestId('api-docs-search'), { target: { value: 'Current account details' } })
    expect(screen.getByTestId('api-docs-count').textContent).toBe('1')
  })

  it('contains no price or money strings on any tab', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    for (const tab of ['auth', 'endpoints', 'examples', 'webhooks', 'guides'] as const) {
      openTab(tab)
      expect(document.body.textContent).not.toMatch(NO_PRICE)
    }
  })

  it('regression (round 3, item 12): the docs page constrains its own width so the tabs cannot blow out on a phone', async () => {
    // Root cause: .docs-page has `margin: 0 auto`, and auto inline
    // margins on a grid item cancel stretch sizing, so the page sized
    // to its max-content width (longest <pre> code line, ~584px at
    // 412px) and the Webhooks/Guides tabs spilled off-screen left in
    // RTL with no scroll path. jsdom does no layout, so this test
    // guards the fix itself — width: 100% restores track sizing — and
    // the Playwright probe (e2e/api-docs-tabs.probe.spec.ts) asserts
    // the real bounding boxes at 412px and 360px.
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    const page = screen.getByTestId('api-docs-page')
    expect(page.style.width).toBe('100%')
    expect(page.style.minWidth).toBe('0')
    // The code samples must not force ancestors wide either.
    for (const sample of screen.getAllByTestId('docs-auth-login-example')) {
      expect(sample.style.minWidth).toBe('0')
      expect(sample.querySelector('pre')?.style.minWidth).toBe('0')
    }
  })
})
