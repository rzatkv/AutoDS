import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { apiDelete, apiPost, apiPut } from '../api'
import { resetCannedRound } from '../cannedData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

// Spy on the write calls (the read path stays real: useLiveData reads
// cannedGet directly, so list data comes from the mock fallback shapes).
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return {
    ...actual,
    apiPost: vi.fn(async () => ({ data: { status: 'ok' }, source: 'canned' as const })),
    apiPut: vi.fn(async () => ({ data: { status: 'ok' }, source: 'canned' as const })),
    apiDelete: vi.fn(async () => ({ data: { status: 'ok' }, source: 'canned' as const })),
  }
})

beforeEach(() => {
  resetCannedRound()
  vi.clearAllMocks()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'canned@autods.local' }))
})

function renderAuthed(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

describe('dedup-ux (C): settings integrations', () => {
  it('renders Telegram, SMS, webhooks, social login, captcha and languages sections', async () => {
    renderAuthed('settings')
    // Popups round: sections live behind tabs now — open each tab and
    // check its section renders (site settings live in General).
    for (const [tab, id] of [
      ['telegram', 'telegram-settings-section'],
      ['sms', 'sms-settings-section'],
      ['webhooks', 'webhooks-settings-section'],
      ['social', 'social-login-settings-section'],
      ['captcha', 'captcha-settings-section'],
      ['languages', 'languages-section'],
      ['email', 'email-settings-section'],
      ['general', 'site-settings-section'],
    ] as const) {
      fireEvent.click(screen.getByTestId(`settings-tab-${tab}`))
      await waitFor(() => expect(screen.getByTestId(id)).toBeInTheDocument())
    }
    // Secrets are never prefilled: the token inputs stay empty.
    fireEvent.click(screen.getByTestId('settings-tab-telegram'))
    await waitFor(() => expect(screen.getByTestId('telegram-settings-section')).toBeInTheDocument())
    expect(screen.getByTestId('telegram-bot-token')).toHaveValue('')
    fireEvent.click(screen.getByTestId('settings-tab-sms'))
    await waitFor(() => expect(screen.getByTestId('sms-settings-section')).toBeInTheDocument())
    expect(screen.getByTestId('sms-api-key')).toHaveValue('')
    fireEvent.click(screen.getByTestId('settings-tab-webhooks'))
    await waitFor(() => expect(screen.getByTestId('webhooks-settings-section')).toBeInTheDocument())
    expect(screen.getByTestId('webhook-outbound-secret')).toHaveValue('')
  })

  it('captcha: custom provider shows LMP models, reCAPTCHA v2 shows site key', async () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('settings-tab-captcha'))
    await waitFor(() => expect(screen.getByTestId('captcha-settings-section')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('captcha-provider'), { target: { value: 'custom' } })
    expect(screen.getByTestId('captcha-models')).toBeInTheDocument()
    expect(screen.getByTestId('captcha-model-math')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('captcha-provider'), { target: { value: 'recaptcha_v2' } })
    expect(screen.getByTestId('captcha-site-key')).toBeInTheDocument()
  })

  it('saving telegram settings calls the backend update path without the token when empty', async () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('settings-tab-telegram'))
    await waitFor(() => expect(screen.getByTestId('telegram-settings-section')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('telegram-chat-id'), { target: { value: '12345' } })
    fireEvent.click(screen.getByTestId('telegram-settings-save'))
    await waitFor(() => expect(apiPut).toHaveBeenCalledWith(
      '/settings/telegram/update', expect.objectContaining({ chat_id: '12345' }),
    ))
    expect(apiPut).toHaveBeenCalledWith(
      '/settings/telegram/update', expect.not.objectContaining({ bot_token: expect.anything() }),
    )
  })

  it('languages: fa/en seeded with zero missing keys; a custom language can be added', async () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('settings-tab-languages'))
    await waitFor(() => expect(screen.getByTestId('languages-section')).toBeInTheDocument())
    expect(screen.getByTestId('language-fa')).toBeInTheDocument()
    expect(screen.getByTestId('language-en')).toBeInTheDocument()
    expect(screen.getByTestId('language-missing-fa')).toHaveTextContent('0')
    expect(screen.getByTestId('language-missing-en')).toHaveTextContent('0')
    // Built-ins cannot be deleted.
    expect(screen.queryByTestId('language-delete-fa')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('language-add'))
    expect(screen.getByTestId('language-form-modal')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('language-code'), { target: { value: 'de' } })
    fireEvent.change(screen.getByTestId('language-name'), { target: { value: 'Deutsch' } })
    fireEvent.click(screen.getByTestId('language-form-submit'))
    await waitFor(() => expect(apiPost).toHaveBeenCalledWith(
      '/languages/create', expect.objectContaining({ code: 'de', name: 'Deutsch' }),
    ))
    await waitFor(() => expect(screen.getByTestId('language-de')).toBeInTheDocument())
    // A fresh custom language starts with no translated strings, so the
    // parity check reports missing keys (never zero by accident).
    expect(screen.getByTestId('language-missing-de')).not.toHaveTextContent(': 0')
  })
})

describe('dedup-ux (C): roles like LMP', () => {
  it('shows the seeded roles and creates a role', async () => {
    renderAuthed('roles')
    await waitFor(() => expect(screen.getByTestId('roles-section')).toBeInTheDocument())
    // The mock seeds the three built-in roles (super_admin/operator/viewer).
    expect(screen.getByTestId('role-super_admin')).toBeInTheDocument()
    expect(screen.getByTestId('role-operator')).toBeInTheDocument()
    expect(screen.getByTestId('role-viewer')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('role-add'))
    expect(screen.getByTestId('role-form-modal')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('role-code'), { target: { value: 'support_agent' } })
    fireEvent.change(screen.getByTestId('role-name-en'), { target: { value: 'Support agent' } })
    fireEvent.click(screen.getByTestId('role-form-submit'))
    await waitFor(() => expect(apiPost).toHaveBeenCalledWith(
      '/roles/create', expect.objectContaining({ code: 'support_agent' }),
    ))
    await waitFor(() => expect(screen.getByTestId('role-support_agent')).toBeInTheDocument())
  })

  it('deletes a created role through the confirm dialog', async () => {
    renderAuthed('roles')
    await waitFor(() => expect(screen.getByTestId('roles-section')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('role-add'))
    fireEvent.change(screen.getByTestId('role-code'), { target: { value: 'temp_role' } })
    fireEvent.click(screen.getByTestId('role-form-submit'))
    await waitFor(() => expect(screen.getByTestId('role-temp_role')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('role-delete-temp_role'))
    expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(apiDelete).toHaveBeenCalledWith(expect.stringContaining('/roles/')))
    await waitFor(() => expect(screen.queryByTestId('role-temp_role')).not.toBeInTheDocument())
  })
})

describe('dedup-ux (C): profile — connected accounts under 2FA', () => {
  it('orders profile card, 2FA, connected accounts, change password', async () => {
    renderAuthed('profile')
    await waitFor(() => expect(screen.getByTestId('connected-accounts-section')).toBeInTheDocument())
    const order = ['profile-card', 'twofa-section', 'connected-accounts-section', 'change-password-section']
    const positions = order.map((id) => document.body.innerHTML.indexOf(`data-testid="${id}"`))
    positions.forEach((pos) => expect(pos).toBeGreaterThan(-1))
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
  })

  it('links Telegram in demo mode and shows it connected', async () => {
    renderAuthed('profile')
    await waitFor(() => expect(screen.getByTestId('connected-accounts-section')).toBeInTheDocument())
    expect(screen.getByTestId('link-telegram')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('link-telegram'))
    await waitFor(() => expect(apiPost).toHaveBeenCalledWith(
      '/users/me/connected-accounts/telegram/link', expect.anything(),
    ))
    await waitFor(() => expect(screen.getByTestId('unlink-telegram')).toBeInTheDocument())
    expect(screen.getByTestId('connected-accounts-section')).toHaveTextContent('متصل است')
  })
})

describe('dedup-ux (C): API docs page', () => {
  it('renders the snapshot routes, is reachable from the nav, and searches', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    expect(screen.getByTestId('nav-api-docs')).toBeInTheDocument()
    // Default tab is auth now — the route list lives on the endpoints tab
    // and is paginated (jsdom viewport → 6 rows per page).
    fireEvent.click(screen.getByTestId('api-docs-tab-endpoints'))
    // Cleanup round (2026-12-01): snapshot is the backend route table —
    // 251 routes (was 260; −8 dead endpoints, −1 GitHub login).
    // Weather location + multi-provider weather (2026-12-02): +6 → 257.
    // Active sessions (round 18, 2026-12-06): +6 → 263.
    expect(screen.getByTestId('api-docs-count')).toHaveTextContent('263')
    expect(screen.getAllByTestId('api-docs-route-row')).toHaveLength(6)
    fireEvent.change(screen.getByTestId('api-docs-search'), { target: { value: '/roles/create' } })
    expect(screen.getAllByTestId('api-docs-route-row')).toHaveLength(1)
    fireEvent.change(screen.getByTestId('api-docs-search'), { target: { value: 'zzz-no-such-route' } })
    expect(screen.getByTestId('api-docs-empty')).toBeInTheDocument()
  })
})
