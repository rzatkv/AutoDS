import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { resetCannedPassword, resetCannedSecurity, resetCannedTwoFa, seedCannedBannedIp } from '../cannedData'
import { CANNED_LOGIN_EMAIL, cannedPassword } from '../cannedData'
import { solveLoginCaptcha } from './login-helpers'

// Live layer: stubbed like frontend.test.tsx — the real hook polls
// every 5s, which would make dashboard assertions flaky.
vi.mock('../live/useLiveData', () => import('./live-stub'))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  resetCannedTwoFa()
  resetCannedPassword()
  resetCannedSecurity()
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

async function fillChange(current: string, next: string, confirm: string) {
  // Popups round: the form lives in a modal now — open it first.
  fireEvent.click(screen.getByTestId('change-password-open'))
  await waitFor(() => expect(screen.getByTestId('change-password-modal')).toBeInTheDocument())
  fireEvent.change(screen.getByTestId('change-current'), { target: { value: current } })
  fireEvent.change(screen.getByTestId('change-new'), { target: { value: next } })
  fireEvent.change(screen.getByTestId('change-confirm'), { target: { value: confirm } })
  fireEvent.click(screen.getByTestId('change-submit'))
}

describe('change password (demo)', () => {
  it('rejects a wrong current password', async () => {
    await loginDemo()
    goTo('profile')
    await waitFor(() => expect(screen.getByTestId('change-password-section')).toBeInTheDocument())
    await fillChange('totally-wrong-1', 'New-Password-99', 'New-Password-99')
    await waitFor(() => expect(screen.getByTestId('change-error')).toBeInTheDocument())
  })

  it('rejects a weak new password and a mismatched confirmation', async () => {
    await loginDemo()
    goTo('profile')
    await waitFor(() => expect(screen.getByTestId('change-password-section')).toBeInTheDocument())
    await fillChange(cannedPassword(), 'short', 'short')
    await waitFor(() => expect(screen.getByTestId('change-error')).toBeInTheDocument())
    await fillChange(cannedPassword(), 'New-Password-99', 'Other-Password-99')
    await waitFor(() => expect(screen.getByTestId('change-error')).toBeInTheDocument())
  })

  it('changes the password and the demo login follows the new one', async () => {
    await loginDemo()
    goTo('profile')
    await waitFor(() => expect(screen.getByTestId('change-password-section')).toBeInTheDocument())
    await fillChange(cannedPassword(), 'New-Password-99', 'New-Password-99')
    await waitFor(() => expect(screen.getByTestId('change-ok')).toBeInTheDocument())
    // Sign out (topbar) and back in: the old password fails, the new one works.
    goTo('login')
    await waitFor(() => expect(screen.getByTestId('login-password')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: cannedPassword() } })
    await solveLoginCaptcha()
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('login-error')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'New-Password-99' } })
    // The failed attempt consumed the challenge; the page mints a fresh one.
    await solveLoginCaptcha()
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
  })
})

describe('forgot / reset password (demo)', () => {
  it('shows the same sent message for an unknown email, with no demo link', async () => {
    renderDemo('login')
    fireEvent.click(screen.getByTestId('login-forgot-link'))
    fireEvent.change(screen.getByTestId('forgot-email'), { target: { value: 'nobody@autods.local' } })
    fireEvent.click(screen.getByTestId('forgot-submit'))
    await waitFor(() => expect(screen.getByTestId('forgot-sent')).toBeInTheDocument())
    expect(screen.queryByTestId('forgot-canned-link')).not.toBeInTheDocument()
  })

  it('demo email shows the demo reset link; reset works once and the new password logs in', async () => {
    renderDemo('login')
    fireEvent.click(screen.getByTestId('login-forgot-link'))
    fireEvent.change(screen.getByTestId('forgot-email'), { target: { value: CANNED_LOGIN_EMAIL } })
    fireEvent.click(screen.getByTestId('forgot-submit'))
    await waitFor(() => expect(screen.getByTestId('forgot-canned-link')).toBeInTheDocument())
    fireEvent.click(screen.getByText('demo-reset-token-1'))
    await waitFor(() => expect(screen.getByTestId('reset-password-page')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('reset-new'), { target: { value: 'Reset-Password-99' } })
    fireEvent.change(screen.getByTestId('reset-confirm'), { target: { value: 'Reset-Password-99' } })
    fireEvent.click(screen.getByTestId('reset-submit'))
    await waitFor(() => expect(screen.getByTestId('reset-ok')).toBeInTheDocument())
    // Back to login: the new password opens the dashboard.
    fireEvent.click(screen.getByTestId('reset-back-login'))
    await waitFor(() => expect(screen.getByTestId('login-form')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'Reset-Password-99' } })
    await solveLoginCaptcha()
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
  })

  it('reset page without a token shows the invalid message', async () => {
    renderDemo('reset-password')
    await waitFor(() => expect(screen.getByTestId('reset-invalid')).toBeInTheDocument())
    expect(screen.getByTestId('reset-submit')).toBeDisabled()
  })

  it('a used reset token is rejected', async () => {
    renderDemo('login')
    fireEvent.click(screen.getByTestId('login-forgot-link'))
    fireEvent.change(screen.getByTestId('forgot-email'), { target: { value: CANNED_LOGIN_EMAIL } })
    fireEvent.click(screen.getByTestId('forgot-submit'))
    await waitFor(() => expect(screen.getByTestId('forgot-canned-link')).toBeInTheDocument())
    fireEvent.click(screen.getByText('demo-reset-token-1'))
    await waitFor(() => expect(screen.getByTestId('reset-password-page')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('reset-new'), { target: { value: 'Reset-Password-99' } })
    fireEvent.change(screen.getByTestId('reset-confirm'), { target: { value: 'Reset-Password-99' } })
    fireEvent.click(screen.getByTestId('reset-submit'))
    await waitFor(() => expect(screen.getByTestId('reset-ok')).toBeInTheDocument())
    // Same token again on a fresh mount of the reset page: rejected.
    fireEvent.click(screen.getByTestId('reset-back-login'))
    await waitFor(() => expect(screen.getByTestId('login-form')).toBeInTheDocument())
    window.location.hash = '#/reset-password?token=demo-reset-token-1'
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await waitFor(() => expect(screen.getByTestId('reset-password-page')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('reset-new'), { target: { value: 'Another-Pass-99' } })
    fireEvent.change(screen.getByTestId('reset-confirm'), { target: { value: 'Another-Pass-99' } })
    fireEvent.click(screen.getByTestId('reset-submit'))
    await waitFor(() => expect(screen.getByTestId('reset-error')).toBeInTheDocument())
  })
})

describe('sign-in security settings (demo)', () => {
  it('shows the policy form with the defaults and saves new values', async () => {
    await loginDemo()
    goTo('settings')
    await waitFor(() => expect(screen.getByTestId('settings-tab-security')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('settings-tab-security'))
    await waitFor(() => expect(screen.getByTestId('security-section')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByTestId('security-max-failures')).toHaveValue(5))
    expect(screen.getByTestId('security-lock-minutes')).toHaveValue(15)
    expect(screen.getByTestId('security-bans-empty')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('security-max-failures'), { target: { value: '3' } })
    fireEvent.change(screen.getByTestId('security-lock-minutes'), { target: { value: '30' } })
    fireEvent.click(screen.getByTestId('security-save'))
    await waitFor(() => expect(screen.getByTestId('security-ok')).toBeInTheDocument())
    expect(screen.getByTestId('security-max-failures')).toHaveValue(3)
    expect(screen.getByTestId('security-lock-minutes')).toHaveValue(30)
  })

  it('rejects out-of-range values', async () => {
    await loginDemo()
    goTo('settings')
    await waitFor(() => expect(screen.getByTestId('settings-tab-security')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('settings-tab-security'))
    await waitFor(() => expect(screen.getByTestId('security-section')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByTestId('security-max-failures')).toHaveValue(5))
    // 0 is below the input's min=1: native validation blocks the submit,
    // so the save never runs and no success message appears.
    fireEvent.change(screen.getByTestId('security-max-failures'), { target: { value: '0' } })
    expect(screen.getByTestId('security-max-failures')).toBeInvalid()
    fireEvent.click(screen.getByTestId('security-save'))
    expect(screen.queryByTestId('security-ok')).not.toBeInTheDocument()
  })

  it('lists a banned IP and unbans it', async () => {
    seedCannedBannedIp('203.0.113.7')
    await loginDemo()
    goTo('settings')
    await waitFor(() => expect(screen.getByTestId('settings-tab-security')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('settings-tab-security'))
    await waitFor(() => expect(screen.getByTestId('security-ban-row')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('security-unban-203.0.113.7'))
    await waitFor(() => expect(screen.getByTestId('security-bans-empty')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByTestId('security-ok')).toBeInTheDocument())
  })
})
