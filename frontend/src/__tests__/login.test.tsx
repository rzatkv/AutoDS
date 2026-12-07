import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { CANNED_LOGIN_EMAIL, cannedPassword } from '../cannedData'

// Live layer: stubbed like frontend.test.tsx — the real hook polls
// every 5s, which would make dashboard assertions flaky.
vi.mock('../live/useLiveData', () => import('./live-stub'))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function renderDemo(route: string) {
  vi.stubEnv('VITE_CANNED_DATA', '')
  window.location.hash = '#/' + route
  return render(<App />)
}

describe('demo login page (2026-11-29 redirect)', () => {
  it('lands on the login page from an empty hash in demo mode', () => {
    vi.stubEnv('VITE_CANNED_DATA', '')
    window.location.hash = ''
    render(<App />)
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('dashboard-summary')).not.toBeInTheDocument()
  })

  it('redirects an unauthenticated demo visit to the dashboard back to login', () => {
    renderDemo('dashboard')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('dashboard-summary')).not.toBeInTheDocument()
  })

  it('renders the hero, the glass form, language/theme controls and the shown demo credentials', () => {
    renderDemo('login')
    expect(document.querySelector('.login-hero')).not.toBeNull()
    expect(document.querySelector('.login-hero-slides')).not.toBeNull()
    expect(document.querySelector('.login-hero-dots')).not.toBeNull()
    expect(document.querySelector('.login-form')).not.toBeNull()
    expect(screen.getByTestId('language-toggle')).toBeInTheDocument()
    expect(screen.getByTestId('theme-toggle')).toBeInTheDocument()
    const demo = screen.getByTestId('canned-credentials')
    expect(demo).toHaveTextContent(CANNED_LOGIN_EMAIL)
    expect(demo).toHaveTextContent(cannedPassword())
    expect(demo).toHaveTextContent('canned@autods.local')
    expect(demo).toHaveTextContent('canned1234')
  })

  it('hero slides are static: no auto-rotation, dots still switch manually', () => {
    // Login hero rotation was removed with every other animation
    // (user, 2026-12-07): the slides only change on a dot click.
    vi.useFakeTimers()
    try {
      renderDemo('login')
      const active = () => document.querySelector('.login-hero-slide.active')?.textContent ?? ''
      const first = active()
      expect(first).toContain('مصرف ترافیک را زنده ببینید')
      act(() => { vi.advanceTimersByTime(30000) })
      expect(active()).toBe(first)
      const dots = document.querySelectorAll('.login-hero-dot')
      expect(dots.length).toBe(4)
      fireEvent.click(dots[2])
      expect(active()).not.toBe(first)
      expect(active()).toContain('سیاست‌ها و دستورها')
    } finally {
      vi.useRealTimers()
    }
  })

  it('has no weather pill on the login page (full pre-seasonal revert, 2026-12-07)', () => {
    // The login-page weather pill was seasonal-era UI (round 14); the
    // pre-seasonal login has no weather element at all.
    renderDemo('login')
    expect(screen.queryByTestId('login-weather-pill')).not.toBeInTheDocument()
  })

  it('pre-fills the demo credentials like LMP’s demo login', () => {
    renderDemo('login')
    expect(screen.getByTestId('login-username')).toHaveValue(CANNED_LOGIN_EMAIL)
    expect(screen.getByTestId('login-password')).toHaveValue(cannedPassword())
  })

  it('opens the dashboard with the demo credentials', async () => {
    renderDemo('login')
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
    expect(window.localStorage.getItem('autods.token')).toBe('canned-token')
  })

  it('shows a clear error for wrong credentials and stays on the login page', async () => {
    renderDemo('login')
    fireEvent.change(screen.getByTestId('login-username'), { target: { value: 'wrong@autods.local' } })
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'wrongpass' } })
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('login-error')).toBeInTheDocument())
    expect(screen.getByTestId('login-error')).toHaveTextContent('نام کاربری یا رمز عبور نادرست است')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('dashboard-summary')).not.toBeInTheDocument()
    expect(window.localStorage.getItem('autods.token')).toBeNull()
  })

  it('has no “Enter the demo” button anywhere', () => {
    renderDemo('login')
    expect(screen.queryByText(/enter the demo/i)).not.toBeInTheDocument()
    expect(screen.queryByTestId('demo-login')).not.toBeInTheDocument()
    expect(screen.queryByTestId('demo-enter')).not.toBeInTheDocument()
    for (const button of screen.queryAllByRole('button')) {
      expect(button.textContent || '').not.toMatch(/enter the demo/i)
    }
    expect(document.body.textContent || '').not.toMatch(/enter the demo/i)
  })

  it('switches the login labels to English with the language toggle', () => {
    renderDemo('login')
    // Language is a globe menu — open it and pick English.
    fireEvent.click(screen.getByTestId('language-toggle'))
    fireEvent.click(screen.getByTestId('language-option-en'))
    expect(screen.getByTestId('login-submit')).toHaveTextContent('Sign in')
    expect(screen.getByTestId('canned-credentials')).toHaveTextContent('Use these credentials to sign in:')
  })

  it('returns to the login page on sign-out in demo mode', async () => {
    renderDemo('login')
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    // Logout lives in the profile menu, not the topbar.
    fireEvent.click(screen.getByTestId('profile-menu-button'))
    fireEvent.click(screen.getByTestId('logout'))
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
  })
})
