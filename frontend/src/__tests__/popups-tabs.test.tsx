import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { resetMockPassword, resetMockTwoFa } from '../mockData'
import { DEMO_PASSWORD } from '../components/LoginPage'
import { t } from '../i18n'

// Popups + Settings-tabs round (user, 2026-11-30): change-password and
// 2FA activation open as portaled modals (LMP parity), the policy /
// customer / service-group details and the report export open as
// modals, and Settings is split into tabs. Geometry (centring, sizes,
// 1280/360) is measured by the Playwright probe, not jsdom — jsdom
// has no layout, so these tests assert presence, flow and persistence.

// Live layer: stubbed like frontend.test.tsx — the real hook polls
// every 5s, which would make assertions flaky.
vi.mock('../live/useLiveData', () => import('./live-stub'))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  resetMockTwoFa()
  resetMockPassword()
  window.localStorage.clear()
})

function renderRoute(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

/** Render a protected route as an authenticated user (token in storage). */
function renderAuthed(route: string) {
  window.localStorage.setItem('autods.token', 'test-token')
  return renderRoute(route)
}

async function renderWithTable(route: string, testId: string) {
  renderAuthed(route)
  await waitFor(() => expect(screen.getByTestId(testId)).toBeInTheDocument())
}

function goTo(route: string) {
  window.location.hash = '#/' + route
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

async function loginDemo() {
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  window.location.hash = '#/login'
  render(<App />)
  fireEvent.click(screen.getByTestId('login-submit'))
  await waitFor(() => expect(screen.getByTestId('main-nav')).toBeInTheDocument())
}

function clickRowWith(text: string) {
  const cell = screen.getByText(text)
  const row = cell.closest('tr')
  expect(row).not.toBeNull()
  fireEvent.click(row as HTMLElement)
}

describe('change-password popup', () => {
  it('trigger card sits in the profile grid cell; the form opens as a modal and submits', async () => {
    await loginDemo()
    goTo('profile')
    await waitFor(() => expect(screen.getByTestId('change-password-section')).toBeInTheDocument())
    // The form fields are NOT on the page until the popup opens.
    expect(screen.queryByTestId('change-current')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('change-password-open'))
    await waitFor(() => expect(screen.getByTestId('change-password-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('change-current'), { target: { value: DEMO_PASSWORD } })
    fireEvent.change(screen.getByTestId('change-new'), { target: { value: 'NewPassword123' } })
    fireEvent.change(screen.getByTestId('change-confirm'), { target: { value: 'NewPassword123' } })
    fireEvent.click(screen.getByTestId('change-submit'))
    await waitFor(() => expect(screen.getByTestId('change-ok')).toBeInTheDocument())
    // Escape closes the popup.
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('change-password-modal')).not.toBeInTheDocument()
  })
})

describe('2FA activation popup', () => {
  it('setup opens as a modal (not an inline panel) and closes cleanly', async () => {
    await loginDemo()
    goTo('profile')
    await waitFor(() => expect(screen.getByTestId('twofa-section')).toBeInTheDocument())
    expect(screen.queryByTestId('twofa-qr')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('twofa-setup-start'))
    await waitFor(() => expect(screen.getByTestId('twofa-setup-modal')).toBeInTheDocument())
    expect(screen.getByTestId('twofa-qr')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('modal-close'))
    expect(screen.queryByTestId('twofa-setup-modal')).not.toBeInTheDocument()
    expect(screen.queryByTestId('twofa-qr')).not.toBeInTheDocument()
  })
})

describe('row-detail and export modals', () => {
  it('policy detail opens as ONE modal with steps + assignments (no separate raw-row popup)', async () => {
    await renderWithTable('policies', 'policies-table')
    clickRowWith('Quota-100')
    await waitFor(() => expect(screen.getByTestId('policy-detail-modal')).toBeInTheDocument())
    expect(screen.getByTestId('policy-steps-table')).toBeInTheDocument()
    expect(screen.getByTestId('policy-assignments-table')).toBeInTheDocument()
    expect(screen.queryByTestId('row-detail-modal')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('modal-close'))
    expect(screen.queryByTestId('policy-detail-modal')).not.toBeInTheDocument()
  })

  it('customer services open as a modal, not an inline panel', async () => {
    await renderWithTable('customers', 'customers-table')
    fireEvent.click(screen.getByText('Demo Customer 01'))
    await waitFor(() => expect(screen.getByTestId('customer-detail-modal')).toBeInTheDocument())
    expect(screen.getByTestId('customer-services-table')).toHaveTextContent('ADS-SRV-2026-000001')
    fireEvent.click(screen.getByTestId('modal-close'))
    expect(screen.queryByTestId('customer-detail-modal')).not.toBeInTheDocument()
  })

  it('service-group members open as a modal, not an inline panel', async () => {
    await renderWithTable('service-groups', 'groups-table')
    fireEvent.click(screen.getByText('Group-A'))
    await waitFor(() => expect(screen.getByTestId('group-detail-modal')).toBeInTheDocument())
    expect(screen.getByTestId('group-members-table')).toHaveTextContent('ADS-SRV-2026-000001')
    expect(screen.getByTestId('effective-action')).toHaveTextContent('Quota-100')
    fireEvent.click(screen.getByTestId('modal-close'))
    expect(screen.queryByTestId('group-detail-modal')).not.toBeInTheDocument()
  })

  it('report export opens as a modal and exports', async () => {
    renderAuthed('reports')
    await waitFor(() => expect(screen.getByTestId('reports-table')).toBeInTheDocument())
    expect(screen.queryByTestId('export-json')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('report-export-open'))
    await waitFor(() => expect(screen.getByTestId('report-export-modal')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('export-json'))
    await waitFor(() => expect(screen.getByTestId('export-result')).toHaveTextContent('mock:json'))
  })
})

describe('settings tabs', () => {
  it('shows only the General tab first; switching tabs shows each section', async () => {
    renderAuthed('settings')
    await waitFor(() => expect(screen.getByTestId('settings-form')).toBeInTheDocument())
    expect(screen.getByTestId('settings-tab-general')).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByTestId('email-settings-section')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('settings-tab-email'))
    await waitFor(() => expect(screen.getByTestId('email-settings-section')).toBeInTheDocument())
    expect(screen.getByTestId('settings-tab-email')).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByTestId('settings-form')).not.toBeInTheDocument()
  })

  it('persists the active tab in localStorage and in the ?tab= hash', async () => {
    renderAuthed('settings')
    await waitFor(() => expect(screen.getByTestId('settings-form')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('settings-tab-widgets'))
    await waitFor(() => expect(screen.getByTestId('widget-settings-section')).toBeInTheDocument())
    expect(window.localStorage.getItem('autods.settings.tab')).toBe('widgets')
    expect(window.location.hash).toContain('?tab=widgets')
  })

  it('deep link ?tab=email opens the email tab directly', async () => {
    renderAuthed('settings?tab=email')
    await waitFor(() => expect(screen.getByTestId('email-settings-section')).toBeInTheDocument())
    expect(screen.getByTestId('settings-tab-email')).toHaveAttribute('aria-selected', 'true')
  })

  it('new tab labels have fa + en strings', () => {
    expect(t('fa', 'settingsTabGeneral')).toBe('عمومی')
    expect(t('en', 'settingsTabGeneral')).toBe('General')
    expect(t('fa', 'settingsTabSecurity')).toBe('امنیت')
    expect(t('en', 'settingsTabSecurity')).toBe('Security')
  })
})
