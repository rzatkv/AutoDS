import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { strings } from '../i18n'
import { resetCannedRound } from '../cannedData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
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

describe('round: NfSen servers (routers live on Devices)', () => {
  it('shows the NfSen servers table (name, host, port, status, last pull)', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    const table = screen.getByTestId('nfsen-table')
    expect(table).toHaveTextContent('lab-src-01')
    expect(table).toHaveTextContent('127.0.0.1')
    expect(table).toHaveTextContent('2055')
    // The old combined sources page is gone: no routers section and no
    // per-source traffic column on #/nfsen.
    expect(screen.queryByTestId('routers-table')).not.toBeInTheDocument()
    expect(table).not.toHaveTextContent('128.0 GB')
  })

  it('shows routers on the Devices page, not on the NfSen page', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    expect(screen.queryByTestId('routers-table')).not.toBeInTheDocument()
    // Routers are devices now: navigate to Devices and the router-role
    // device is listed there.
    window.location.hash = '#/devices'
    await waitFor(() => expect(screen.getByTestId('devices-table')).toBeInTheDocument())
    expect(screen.getByTestId('devices-table')).toHaveTextContent('srv-01')
    expect(screen.getByTestId('devices-table')).toHaveTextContent('روتر')
  })

  it('adds a router (device) from the Devices page', async () => {
    await renderWithTable('devices', 'devices-table')
    fireEvent.click(screen.getByTestId('device-create'))
    expect(screen.getByTestId('device-create-modal')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('device-create-role'), { target: { value: 'router' } })
    fireEvent.change(screen.getByTestId('device-create-hostname'), { target: { value: 'rtr-test-01' } })
    fireEvent.change(screen.getByTestId('device-create-address'), { target: { value: '10.200.0.99' } })
    fireEvent.click(screen.getByTestId('device-create-submit'))
    await waitFor(() => expect(screen.getByTestId('device-notice')).toBeInTheDocument())
    expect(screen.getByTestId('devices-table')).toHaveTextContent('rtr-test-01')
  })
})

describe('round: customers (WHMCS source)', () => {
  it('lists customers with quota usage and drills into services', async () => {
    await renderWithTable('customers', 'customers-table')
    expect(screen.getByTestId('customers-table')).toHaveTextContent('مشتری نمایشی ۰۱')
    expect(screen.getByTestId('customers-table')).toHaveTextContent('810001')
    fireEvent.click(screen.getByText('مشتری نمایشی ۰۱'))
    await waitFor(() => expect(screen.getByTestId('customer-services-table')).toBeInTheDocument())
    expect(screen.getByTestId('customer-services-table')).toHaveTextContent('ADS-SRV-2026-000001')
  })
})

describe('round: service groups', () => {
  it('lists groups, shows members and the effective action', async () => {
    await renderWithTable('service-groups', 'groups-table')
    expect(screen.getByTestId('groups-table')).toHaveTextContent('گروه الف')
    fireEvent.click(screen.getByText('گروه الف'))
    await waitFor(() => expect(screen.getByTestId('group-members-table')).toBeInTheDocument())
    expect(screen.getByTestId('group-members-table')).toHaveTextContent('ADS-SRV-2026-000001')
    // First member's effective action: گروه الف's default policy سهمیه ۱۰۰٪.
    expect(screen.getByTestId('effective-action')).toHaveTextContent('سهمیه ۱۰۰٪')
  })

  it('creates a group and adds + removes a member', async () => {
    await renderWithTable('service-groups', 'groups-table')
    fireEvent.click(screen.getByTestId('group-create'))
    fireEvent.change(screen.getByTestId('group-create-name'), { target: { value: 'Group-Test' } })
    fireEvent.click(screen.getByTestId('group-create-submit'))
    await waitFor(() => expect(screen.getByTestId('group-created')).toBeInTheDocument())
    expect(screen.getByTestId('groups-table')).toHaveTextContent('Group-Test')

    fireEvent.click(screen.getByText('گروه الف'))
    await waitFor(() => expect(screen.getByTestId('group-members-table')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('member-service-id'), { target: { value: '4' } })
    fireEvent.click(screen.getByTestId('member-add'))
    await waitFor(() => expect(screen.getByTestId('group-members-table')).toHaveTextContent('ADS-SRV-2026-000004'))
    fireEvent.click(screen.getByTestId('member-remove-4'))
    await waitFor(() => expect(screen.getByTestId('group-members-table')).not.toHaveTextContent('ADS-SRV-2026-000004'))
  })
})

describe('round: exhaustion actions (policy steps)', () => {
  it('shows ordered steps for a policy and adds + deletes one', async () => {
    await renderWithTable('policies', 'policies-table')
    fireEvent.click(screen.getByText('سهمیه ۱۰۰٪'))
    await waitFor(() => expect(screen.getByTestId('policy-steps-table')).toBeInTheDocument())
    const table = screen.getByTestId('policy-steps-table')
    expect(table).toHaveTextContent('اطلاع‌رسانی')
    expect(table).toHaveTextContent('شل')
    expect(table).toHaveTextContent('تعلیق')
    // Add a throttle step at the end.
    fireEvent.change(screen.getByTestId('step-kind'), { target: { value: 'throttle' } })
    fireEvent.click(screen.getByTestId('step-add'))
    await waitFor(() => expect(screen.getByTestId('policy-steps-table')).toHaveTextContent('محدودیت'))
    // Delete the suspend step.
    fireEvent.click(screen.getByTestId('step-delete-7'))
    await waitFor(() => expect(screen.getByTestId('policy-steps-table')).not.toHaveTextContent('تعلیق'))
  })
})

describe('round: shells library', () => {
  it('shows templates with target device on one table, no execution log', async () => {
    await renderWithTable('templates', 'templates-table')
    expect(screen.getByTestId('templates-table')).toHaveTextContent('AUTODS-THROTTLE')
    expect(screen.getByTestId('templates-table')).toHaveTextContent('cisco_ios')
    // Templates redesign (2026-12-02): one table, no filters/tabs, and
    // the execution log moved to the action-logs page.
    expect(screen.queryByTestId('shell-executions-table')).not.toBeInTheDocument()
    expect(screen.queryByTestId('template-model-filter')).not.toBeInTheDocument()
    expect(screen.queryByTestId('template-action-filter')).not.toBeInTheDocument()
    expect(screen.queryByTestId('template-action-tab-all')).not.toBeInTheDocument()
  })
})

describe('round: identifier-only service create', () => {
  it('creates only the identifier and reports it', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('service-create'))
    expect(screen.getByTestId('service-create-modal')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('service-create-whmcs-service'), { target: { value: '810401' } })
    fireEvent.change(screen.getByTestId('service-create-whmcs-client'), { target: { value: '810001' } })
    fireEvent.click(screen.getByTestId('service-create-submit'))
    await waitFor(() => expect(screen.getByTestId('service-created')).toBeInTheDocument())
    expect(screen.getByTestId('service-created')).toHaveTextContent('ADS-SRV-2026-000007')
  })
})

describe('round: email + site settings', () => {
  it('saves SMTP settings and sends a test email', async () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('settings-tab-email'))
    await waitFor(() => expect(screen.getByTestId('email-settings-form')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('email-smtp-host'), { target: { value: 'smtp.example.test' } })
    fireEvent.change(screen.getByTestId('email-from-address'), { target: { value: 'noreply@example.test' } })
    fireEvent.click(screen.getByTestId('email-settings-save'))
    await waitFor(() => expect(screen.getByTestId('email-settings-saved')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('email-test-to'), { target: { value: 'admin@example.test' } })
    fireEvent.click(screen.getByTestId('email-test-send'))
    await waitFor(() => expect(screen.getByTestId('email-test-result')).toHaveTextContent('ایمیل آزمایشی فرستاده شد'))
  })

  it('saves the panel domain and shows what it affects', async () => {
    renderAuthed('settings')
    await waitFor(() => expect(screen.getByTestId('site-settings-form')).toBeInTheDocument())
    expect(screen.getByTestId('site-domain-example')).toHaveTextContent('https://rzatkv.github.io/AutoDS/')
    fireEvent.change(screen.getByTestId('site-domain-input'), { target: { value: 'https://panel.example.com' } })
    fireEvent.click(screen.getByTestId('site-domain-save'))
    await waitFor(() => expect(screen.getByTestId('site-domain-saved')).toBeInTheDocument())
    expect(screen.getByTestId('site-domain-example')).toHaveTextContent('https://panel.example.com/#/reset-password?token=')
  })
})

describe('round: WHMCS SSO', () => {
  it('exchanges a valid sso token and scopes the services list', async () => {
    window.location.hash = '#/services?sso=demo-sso-token'
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('services-table')).toBeInTheDocument())
    expect(window.localStorage.getItem('autods.token')).toBe('canned-token')
    expect(screen.getByTestId('services-table')).toHaveTextContent('ADS-SRV-2026-000001')
    expect(screen.getByTestId('services-table')).not.toHaveTextContent('ADS-SRV-2026-000002')
    expect(screen.queryByTestId('service-create')).not.toBeInTheDocument()
  })

  it('lands on login for an invalid sso token', async () => {
    window.location.hash = '#/services?sso=nope'
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('login-page')).toBeInTheDocument())
  })
})

describe('round: navigation + i18n', () => {
  it('the analyzer route is gone (merged into reports)', () => {
    renderRoute('analyzer')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
  })

  it('every translation key has both fa and en', () => {
    for (const [key, value] of Object.entries(strings)) {
      expect(value.fa, `${key} fa`).toBeTruthy()
      expect(value.en, `${key} en`).toBeTruthy()
    }
  })
})

describe('round: animated background removed + forgot-password popup', () => {
  it('renders NO animated background on the login page (and no login orbs)', () => {
    renderRoute('login')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('app-background')).toBeNull()
    expect(document.querySelector('.app-bg')).toBeNull()
    expect(document.querySelector('.weather-scene')).toBeNull()
    expect(document.querySelector('.login-orbs')).toBeNull()
    // No animation left at all: the accent marks were removed
    // (user, 2026-12-07) — no slots are assigned to any host.
    expect(document.querySelectorAll('[data-accent-slot]').length).toBe(0)
    expect(document.documentElement.dataset.season).toBeFalsy()
  })

  it('renders NO animated background on an app page', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    expect(screen.queryByTestId('app-background')).toBeNull()
    expect(document.querySelector('.app-bg')).toBeNull()
    expect(document.querySelector('.weather-scene')).toBeNull()
    expect(document.querySelectorAll('[data-accent-slot]').length).toBe(0)
    expect(document.documentElement.dataset.season).toBeFalsy()
  })

  it('forgot password opens as a popup over the unchanged login form', () => {
    renderRoute('login')
    fireEvent.click(screen.getByTestId('login-forgot-link'))
    expect(screen.getByTestId('forgot-modal')).toBeInTheDocument()
    // The login page stays put behind the popup: no taller form, no
    // swapped content — the username/password form is still there.
    expect(screen.getByTestId('login-username')).toBeInTheDocument()
    expect(screen.getByTestId('login-submit')).toBeInTheDocument()
  })

  it('forgot popup closes via ×, Escape and backdrop', () => {
    renderRoute('login')
    fireEvent.click(screen.getByTestId('login-forgot-link'))
    fireEvent.click(screen.getByTestId('modal-close'))
    expect(screen.queryByTestId('forgot-modal')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('login-forgot-link'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('forgot-modal')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('login-forgot-link'))
    fireEvent.click(screen.getByTestId('modal-backdrop'))
    expect(screen.queryByTestId('forgot-modal')).not.toBeInTheDocument()
  })

  it('forgot popup still surfaces the demo reset link for the demo email', async () => {
    vi.stubEnv('VITE_CANNED_DATA', '')
    try {
      renderRoute('login')
      fireEvent.click(screen.getByTestId('login-forgot-link'))
      fireEvent.change(screen.getByTestId('forgot-email'), { target: { value: 'canned@autods.local' } })
      fireEvent.click(screen.getByTestId('forgot-submit'))
      await waitFor(() => expect(screen.getByTestId('forgot-sent')).toBeInTheDocument())
      expect(screen.getByTestId('forgot-canned-link')).toBeInTheDocument()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('forgot popup never reveals whether an unknown email exists', async () => {
    vi.stubEnv('VITE_CANNED_DATA', '')
    try {
      renderRoute('login')
      fireEvent.click(screen.getByTestId('login-forgot-link'))
      fireEvent.change(screen.getByTestId('forgot-email'), { target: { value: 'nobody@autods.local' } })
      fireEvent.click(screen.getByTestId('forgot-submit'))
      await waitFor(() => expect(screen.getByTestId('forgot-sent')).toBeInTheDocument())
      expect(screen.queryByTestId('forgot-canned-link')).not.toBeInTheDocument()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
