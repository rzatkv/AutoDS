import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { mockGet, resetMockRound } from '../mockData'

// Live layer: stubbed like login.test.tsx.
vi.mock('../live/useLiveData', () => import('./live-stub'))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  resetMockRound()
})

function renderLogin(demo = true) {
  vi.stubEnv('VITE_DEMO_MODE', demo ? 'true' : 'false')
  window.location.hash = '#/login'
  return render(<App />)
}

function enableCustomCaptcha() {
  mockGet('/settings/captcha/update', { enabled: true, provider: 'custom', custom_models: ['math'] })
}

function disableCaptcha() {
  // Captcha is ON by default (custom): tests asserting "no challenge"
  // must turn it off first.
  mockGet('/settings/captcha/update', { enabled: false, provider: 'off', custom_models: [] })
}

function solveQuestion(text: string): string {
  const m = text.match(/(\d+)\s*([+-])\s*(\d+)\s*=\s*\?/)
  if (!m) throw new Error(`unparsable challenge: ${text}`)
  const a = Number(m[1])
  const b = Number(m[3])
  return String(m[2] === '+' ? a + b : a - b)
}

describe('social login on the login page (GAP 1)', () => {
  it('shows Telegram + Google + GitHub buttons in demo mode and no captcha when disabled', async () => {
    disableCaptcha()
    renderLogin()
    await waitFor(() => expect(screen.getByTestId('login-social-telegram')).toBeInTheDocument())
    expect(screen.getByTestId('login-social-google')).toBeInTheDocument()
    expect(screen.getByTestId('login-social-github')).toBeInTheDocument()
    expect(screen.queryByTestId('login-captcha')).not.toBeInTheDocument()
    expect(screen.queryByTestId('login-social-unavailable')).not.toBeInTheDocument()
  })

  it('signs in as the demo user via the Telegram button (mock social login)', async () => {
    renderLogin()
    await waitFor(() => expect(screen.getByTestId('login-social-telegram')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('login-social-telegram'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
  })

  it('signs in as the demo user via the Google button (mock social login)', async () => {
    renderLogin()
    await waitFor(() => expect(screen.getByTestId('login-social-google')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('login-social-google'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
  })

  it('signs in as the demo user via the GitHub button (mock social login; live-check defect, 2026-12-01)', async () => {
    renderLogin()
    await waitFor(() => expect(screen.getByTestId('login-social-github')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('login-social-github'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
  })

  it('shows the "not configured" state when nothing is configured (non-demo)', async () => {
    renderLogin(false)
    await waitFor(() => expect(screen.getByTestId('login-social-unavailable')).toBeInTheDocument())
    expect(screen.queryByTestId('login-social-telegram')).not.toBeInTheDocument()
    expect(screen.queryByTestId('login-social-google')).not.toBeInTheDocument()
    expect(screen.queryByTestId('login-social-github')).not.toBeInTheDocument()
  })

  it('GitHub OAuth callback with a matching state signs in (demo mock; live-check defect, 2026-12-01)', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true')
    window.sessionStorage.setItem('autods-oauth-state', 'github:login:abc123nonce')
    window.location.hash = '#/login?code=test-code&state=github:login:abc123nonce'
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
  })

  it('GitHub OAuth callback with a mismatched state is refused', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true')
    window.sessionStorage.setItem('autods-oauth-state', 'github:login:other-nonce')
    window.location.hash = '#/login?code=test-code&state=github:login:abc123nonce'
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('login-social-error')).toBeInTheDocument())
    expect(screen.queryByTestId('dashboard-summary')).not.toBeInTheDocument()
  })
})

describe('captcha on the login page (GAP 2)', () => {
  it('shows a custom challenge when enabled and refuses a wrong answer', async () => {
    enableCustomCaptcha()
    renderLogin()
    await waitFor(() => expect(screen.getByTestId('login-captcha-question')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('login-captcha-answer'), { target: { value: 'wrong' } })
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('login-captcha-error')).toBeInTheDocument())
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('dashboard-summary')).not.toBeInTheDocument()
  })

  it('signs in when the custom challenge is solved', async () => {
    enableCustomCaptcha()
    renderLogin()
    await waitFor(() => expect(screen.getByTestId('login-captcha-question')).toBeInTheDocument())
    // A wrong attempt consumes the challenge; the page mints a fresh one.
    fireEvent.change(screen.getByTestId('login-captcha-answer'), { target: { value: 'wrong' } })
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('login-captcha-error')).toBeInTheDocument())
    const question = await waitFor(() => {
      const q = screen.getByTestId('login-captcha-question').textContent || ''
      expect(q).toMatch(/\d+\s*[+-]\s*\d+\s*=\s*\?/)
      return q
    })
    fireEvent.change(screen.getByTestId('login-captcha-answer'), { target: { value: solveQuestion(question) } })
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
  })

  it('mints a fresh challenge from the refresh button', async () => {
    enableCustomCaptcha()
    renderLogin()
    await waitFor(() => expect(screen.getByTestId('login-captcha-question')).toBeInTheDocument())
    const first = screen.getByTestId('login-captcha-question').textContent
    let changed = false
    for (let i = 0; i < 5 && !changed; i++) {
      fireEvent.click(screen.getByTestId('login-captcha-refresh'))
      await waitFor(() => expect(screen.getByTestId('login-captcha-question')).toBeInTheDocument())
      changed = screen.getByTestId('login-captcha-question').textContent !== first
    }
    expect(changed).toBe(true)
  })

  it('shows no challenge when captcha is disabled', async () => {
    disableCaptcha()
    renderLogin()
    await waitFor(() => expect(screen.getByTestId('login-social-telegram')).toBeInTheDocument())
    expect(screen.queryByTestId('login-captcha')).not.toBeInTheDocument()
  })
})
