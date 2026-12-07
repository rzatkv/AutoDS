import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { resetCannedTwoFa } from '../cannedData'
import { CANNED_LOGIN_EMAIL, cannedPassword } from '../cannedData'
import { solveLoginCaptcha } from './login-helpers'

// Live layer: stubbed like frontend.test.tsx — the real hook polls
// every 5s, which would make dashboard assertions flaky.
vi.mock('../live/useLiveData', () => import('./live-stub'))
// jsdom has no canvas: stub the QR encoder (real browsers render it).
vi.mock('qrcode', () => ({ default: { toDataURL: async () => 'data:image/png;base64,FAKEQR' } }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  resetCannedTwoFa()
})

function renderDemo(route: string) {
  vi.stubEnv('VITE_CANNED_DATA', '')
  window.location.hash = '#/' + route
  return render(<App />)
}

function goTo(route: string) {
  window.location.hash = '#/' + route
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

async function loginDemo() {
  renderDemo('login')
  await solveLoginCaptcha()
  fireEvent.click(screen.getByTestId('login-submit'))
  await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
}

async function enableTwoFaDemo() {
  goTo('profile')
  await waitFor(() => expect(screen.getByTestId('twofa-section')).toBeInTheDocument())
  fireEvent.click(screen.getByTestId('twofa-setup-start'))
  await waitFor(() => expect(screen.getByTestId('twofa-qr')).toBeInTheDocument())
  fireEvent.change(screen.getByTestId('twofa-verify-code'), { target: { value: '123456' } })
  fireEvent.click(screen.getByTestId('twofa-verify-submit'))
  await waitFor(() => expect(screen.getByTestId('twofa-recovery-codes')).toBeInTheDocument())
  fireEvent.click(screen.getByTestId('twofa-codes-saved'))
}

describe('demo login with 2FA off (parity guard)', () => {
  it('logs in without a code and never shows the 2FA step', async () => {
    await loginDemo()
    expect(screen.queryByTestId('login-2fa-step')).not.toBeInTheDocument()
  })
})

describe('profile 2FA setup (demo)', () => {
  it('shows the section as disabled with a setup button', async () => {
    await loginDemo()
    goTo('profile')
    await waitFor(() => expect(screen.getByTestId('twofa-section')).toBeInTheDocument())
    expect(screen.getByTestId('twofa-section')).toHaveTextContent('غیرفعال')
    expect(screen.getByTestId('twofa-setup-start')).toBeInTheDocument()
  })

  it('setup shows QR + manual secret, verify enables 2FA and shows 8 recovery codes once', async () => {
    await loginDemo()
    goTo('profile')
    await waitFor(() => expect(screen.getByTestId('twofa-section')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('twofa-setup-start'))
    await waitFor(() => expect(screen.getByTestId('twofa-qr')).toBeInTheDocument())
    expect(screen.getByTestId('twofa-secret')).toHaveTextContent('JBSWY3DPEHPK3PXP')
    fireEvent.change(screen.getByTestId('twofa-verify-code'), { target: { value: '123456' } })
    fireEvent.click(screen.getByTestId('twofa-verify-submit'))
    await waitFor(() => expect(screen.getByTestId('twofa-recovery-codes')).toBeInTheDocument())
    const codes = screen.getByTestId('twofa-recovery-codes')
    expect(codes.querySelectorAll('code')).toHaveLength(8)
    expect(screen.getByTestId('twofa-section')).toHaveTextContent('فعال')
    // Codes are shown once: dismissing hides them.
    fireEvent.click(screen.getByTestId('twofa-codes-saved'))
    expect(screen.queryByTestId('twofa-recovery-codes')).not.toBeInTheDocument()
  })

  it('rejects a short code without calling the API', async () => {
    await loginDemo()
    goTo('profile')
    await waitFor(() => expect(screen.getByTestId('twofa-section')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('twofa-setup-start'))
    await waitFor(() => expect(screen.getByTestId('twofa-qr')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('twofa-verify-code'), { target: { value: '123' } })
    fireEvent.click(screen.getByTestId('twofa-verify-submit'))
    await waitFor(() => expect(screen.getByTestId('twofa-error')).toBeInTheDocument())
    expect(screen.queryByTestId('twofa-recovery-codes')).not.toBeInTheDocument()
  })

  it('disable needs password + code and flips the status back', async () => {
    await loginDemo()
    await enableTwoFaDemo()
    fireEvent.change(screen.getByTestId('twofa-disable-password'), { target: { value: cannedPassword() } })
    fireEvent.change(screen.getByTestId('twofa-disable-code'), { target: { value: '123456' } })
    fireEvent.click(screen.getByTestId('twofa-disable-submit'))
    await waitFor(() => expect(screen.getByTestId('twofa-section')).toHaveTextContent('غیرفعال'))
  })

  it('regenerate replaces the backup codes', async () => {
    await loginDemo()
    await enableTwoFaDemo()
    fireEvent.change(screen.getByTestId('twofa-regen-code'), { target: { value: '123456' } })
    fireEvent.click(screen.getByTestId('twofa-regen-submit'))
    await waitFor(() => expect(screen.getByTestId('twofa-recovery-codes')).toBeInTheDocument())
    const codes = screen.getByTestId('twofa-recovery-codes')
    expect(codes.querySelectorAll('code')).toHaveLength(8)
    expect(codes).toHaveTextContent('1000000008')
  })
})

describe('login second step (demo, 2FA on)', () => {
  it('asks for a code after the password and signs in with it', async () => {
    await loginDemo()
    await enableTwoFaDemo()
    // Back to the login page (same render; the login route always
    // shows the form even while authenticated).
    goTo('login')
    await waitFor(() => expect(screen.getByTestId('login-username')).toHaveValue(CANNED_LOGIN_EMAIL))
    await solveLoginCaptcha()
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('login-2fa-step')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('login-2fa-code'), { target: { value: '123456' } })
    fireEvent.click(screen.getByTestId('login-2fa-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
  })

  it('accepts a backup code from the 2FA step', async () => {
    await loginDemo()
    goTo('profile')
    await waitFor(() => expect(screen.getByTestId('twofa-section')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('twofa-setup-start'))
    await waitFor(() => expect(screen.getByTestId('twofa-qr')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('twofa-verify-code'), { target: { value: '123456' } })
    fireEvent.click(screen.getByTestId('twofa-verify-submit'))
    await waitFor(() => expect(screen.getByTestId('twofa-recovery-codes')).toBeInTheDocument())
    const firstCode = screen.getByTestId('twofa-recovery-codes').querySelector('code')?.textContent || ''
    expect(firstCode).toMatch(/^\d{10}$/)
    fireEvent.click(screen.getByTestId('twofa-codes-saved'))
    goTo('login')
    await waitFor(() => expect(screen.getByTestId('login-username')).toHaveValue(CANNED_LOGIN_EMAIL))
    await solveLoginCaptcha()
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('login-2fa-step')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('login-2fa-toggle'))
    fireEvent.change(screen.getByTestId('login-2fa-code'), { target: { value: firstCode } })
    fireEvent.click(screen.getByTestId('login-2fa-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
  })
})
