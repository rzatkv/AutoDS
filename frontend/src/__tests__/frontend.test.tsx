import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { dirFor, formatBytes, t } from '../i18n'
import { apiGet, apiPost } from '../api'
import { mockGet, peakAnalysis, topConsumers, usedPercentOf, TOTAL_QUOTA_BYTES, TOTAL_USED_BYTES, type ServiceItem } from '../mockData'
import { Chart } from '../components/Chart'

// Live layer: the real useLiveData() exists (src/live/useLiveData.ts),
// but tests stub it (see ./live-stub.ts) — the real hook fetches
// asynchronously and polls every 5s, advancing the simulated feed,
// which would make assertions on exact values flaky. The stub serves
// the mock feed synchronously with the same contract:
// useLiveData(path) returns { data, source, lastUpdated, live, refresh }.
// LiveProvider/LiveBadge are real and are NOT mocked.
vi.mock('../live/useLiveData', () => import('./live-stub'))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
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

describe('rendering all pages', () => {
  it('renders login page', () => {
    renderRoute('login')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
  })

  it('renders register page', () => {
    renderRoute('register')
    expect(screen.getByTestId('register-page')).toBeInTheDocument()
  })

  it('renders dashboard with all four widgets', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('usage-widget')).toBeInTheDocument())
    expect(screen.getByTestId('alerts-widget')).toBeInTheDocument()
    expect(screen.getByTestId('service-status-widget')).toBeInTheDocument()
    expect(screen.getByTestId('reports-widget')).toBeInTheDocument()
  })

  it('renders services page', async () => {
    await renderWithTable('services', 'services-table')
  })

  it('renders usage page', () => {
    renderAuthed('usage')
    expect(screen.getByTestId('usage-widget')).toBeInTheDocument()
    expect(screen.getByTestId('alerts-widget')).toBeInTheDocument()
  })

  it('renders reports page', () => {
    renderAuthed('reports')
    expect(screen.getByTestId('reports-widget')).toBeInTheDocument()
  })

  it('renders profile page', () => {
    renderAuthed('profile')
    expect(screen.getByTestId('profile-card')).toBeInTheDocument()
  })

  it('renders nfsen source page', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
  })

  it('renders command template page', async () => {
    await renderWithTable('templates', 'templates-table')
  })

  it('renders policy page', async () => {
    await renderWithTable('policies', 'policies-table')
  })
})

describe('user interaction', () => {
  it('logs in and navigates to dashboard', async () => {
    renderRoute('login')
    fireEvent.change(screen.getByTestId('login-username'), { target: { value: 'admin' } })
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'secret' } })
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('usage-widget')).toBeInTheDocument())
    expect(window.localStorage.getItem('autods.token')).toBe('mock-token')
  })

  it('shows error for failed login in real API mode', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'false')
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false, status: 401, json: async () => ({}),
    })) as unknown as typeof fetch)
    renderRoute('login')
    fireEvent.change(screen.getByTestId('login-username'), { target: { value: 'admin' } })
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'secret' } })
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('login-error')).toBeInTheDocument())
  })

  it('navigates from login to register', () => {
    renderRoute('login')
    fireEvent.click(screen.getByTestId('go-register'))
    expect(screen.getByTestId('register-page')).toBeInTheDocument()
  })

  it('submits registration request', async () => {
    renderRoute('register')
    fireEvent.change(screen.getByTestId('register-username'), { target: { value: 'newadmin' } })
    fireEvent.change(screen.getByTestId('register-email'), { target: { value: 'a@b.test' } })
    fireEvent.change(screen.getByTestId('register-fullName'), { target: { value: 'New Admin' } })
    fireEvent.change(screen.getByTestId('register-password'), { target: { value: 'Pass-1234' } })
    fireEvent.change(screen.getByTestId('register-confirm'), { target: { value: 'Pass-1234' } })
    fireEvent.click(screen.getByTestId('register-submit'))
    await waitFor(() => expect(screen.getByTestId('register-success')).toBeInTheDocument())
  })

  it('rejects mismatched registration passwords', async () => {
    renderRoute('register')
    fireEvent.change(screen.getByTestId('register-username'), { target: { value: 'newadmin' } })
    fireEvent.change(screen.getByTestId('register-email'), { target: { value: 'a@b.test' } })
    fireEvent.change(screen.getByTestId('register-fullName'), { target: { value: 'New Admin' } })
    fireEvent.change(screen.getByTestId('register-password'), { target: { value: 'Pass-1234' } })
    fireEvent.change(screen.getByTestId('register-confirm'), { target: { value: 'Other-1234' } })
    fireEvent.click(screen.getByTestId('register-submit'))
    expect(screen.getByTestId('register-mismatch')).toBeInTheDocument()
  })

  it('shows an error when registration fails in real API mode', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'false')
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch)
    renderRoute('register')
    fireEvent.change(screen.getByTestId('register-username'), { target: { value: 'newadmin' } })
    fireEvent.change(screen.getByTestId('register-email'), { target: { value: 'a@b.test' } })
    fireEvent.change(screen.getByTestId('register-fullName'), { target: { value: 'New Admin' } })
    fireEvent.change(screen.getByTestId('register-password'), { target: { value: 'Pass-1234' } })
    fireEvent.change(screen.getByTestId('register-confirm'), { target: { value: 'Pass-1234' } })
    fireEvent.click(screen.getByTestId('register-submit'))
    await waitFor(() => expect(screen.getByTestId('register-error')).toBeInTheDocument())
  })

  it('filters services by public id', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.change(screen.getByTestId('service-search'), { target: { value: '000002' } })
    expect(screen.getByText('ADS-SRV-2026-000002')).toBeInTheDocument()
  })

  it('shows no results instead of loading for an empty service search', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.change(screen.getByTestId('service-search'), { target: { value: 'zzz-no-such' } })
    expect(screen.getByTestId('services-table-empty')).toBeInTheDocument()
  })

  it('switches usage granularity', () => {
    renderAuthed('usage')
    fireEvent.click(screen.getByTestId('granularity-weekly'))
    expect(screen.getByTestId('granularity-weekly')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('granularity-daily')).toHaveAttribute('aria-pressed', 'false')
  })

  it('exports json report', async () => {
    renderAuthed('reports')
    fireEvent.click(screen.getByTestId('export-json'))
    await waitFor(() => expect(screen.getByTestId('export-result')).toHaveTextContent('mock:json'))
  })

  it('exports csv report', async () => {
    renderAuthed('reports')
    fireEvent.click(screen.getByTestId('export-csv'))
    await waitFor(() => expect(screen.getByTestId('export-result')).toHaveTextContent('mock:csv'))
  })

  it('runs mock dry run without real command', async () => {
    renderAuthed('templates')
    fireEvent.click(screen.getByTestId('template-dry-run'))
    await waitFor(() => expect(screen.getByTestId('dry-run-result')).toBeInTheDocument())
    expect(screen.getByTestId('dry-run-result')).toHaveTextContent('mock')
  })

  it('logs out back to login page', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('logout'))
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(window.localStorage.getItem('autods.token')).toBeNull()
  })
})

describe('language and direction', () => {
  it('toggles language fa -> en', () => {
    renderAuthed('dashboard')
    expect(screen.getByTestId('language-toggle')).toHaveTextContent('EN')
    fireEvent.click(screen.getByTestId('language-toggle'))
    expect(screen.getByTestId('language-toggle')).toHaveTextContent('FA')
  })

  it('sets document direction to rtl for Persian', () => {
    renderAuthed('dashboard')
    expect(document.documentElement.dir).toBe('rtl')
    expect(document.documentElement.lang).toBe('fa')
  })

  it('switches direction to ltr for English', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('language-toggle'))
    expect(document.documentElement.dir).toBe('ltr')
    expect(document.documentElement.lang).toBe('en')
  })

  it('translates navigation labels on language change', () => {
    renderAuthed('dashboard')
    expect(screen.getByTestId('nav-services')).toHaveTextContent('سرویس‌ها')
    fireEvent.click(screen.getByTestId('language-toggle'))
    expect(screen.getByTestId('nav-services')).toHaveTextContent('Services')
  })

  it('translates widget titles on language change', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('usage-widget')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('language-toggle'))
    expect(screen.getByTestId('usage-widget')).toHaveTextContent('Usage')
  })

  it('dirFor maps languages correctly', () => {
    expect(dirFor('fa')).toBe('rtl')
    expect(dirFor('en')).toBe('ltr')
  })

  it('t returns the requested translation', () => {
    expect(t('fa', 'dashboard')).toBe('داشبورد')
    expect(t('en', 'dashboard')).toBe('Dashboard')
  })
})

describe('theme', () => {
  it('defaults to light mode', () => {
    renderAuthed('dashboard')
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('toggles dark mode on', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement).toHaveClass('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('toggles dark mode off', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('theme-toggle'))
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('persists theme in localStorage', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(window.localStorage.getItem('autods.theme')).toBe('dark')
  })

  it('restores persisted dark theme', () => {
    window.localStorage.setItem('autods.theme', 'dark')
    renderAuthed('dashboard')
    expect(document.documentElement).toHaveClass('dark')
  })
})

describe('responsive layout', () => {
  it('uses a responsive grid on the dashboard', () => {
    renderAuthed('dashboard')
    expect(screen.getByTestId('page-grid')).toHaveClass('lg:grid-cols-2')
  })

  it('uses the LMP app shell (sidebar + topbar + content)', () => {
    renderAuthed('dashboard')
    expect(document.querySelector('.layout-sidebar')).not.toBeNull()
    expect(document.querySelector('.layout-topbar')).not.toBeNull()
    expect(document.querySelector('.layout-content')).not.toBeNull()
    expect(screen.getByTestId('main-nav')).toBeInTheDocument()
  })

  it('shows the live badge in the header', () => {
    renderAuthed('dashboard')
    expect(screen.getByTestId('live-badge')).toBeInTheDocument()
    expect(screen.getByTestId('live-badge')).toHaveTextContent('زنده')
  })

  it('shows no demo badge outside demo mode', () => {
    renderAuthed('dashboard')
    expect(screen.queryByTestId('demo-badge')).not.toBeInTheDocument()
  })

  it('formats bytes with Persian digits for fa and Latin digits for en', () => {
    expect(formatBytes(2048, 'fa')).toBe('۲٫۰ KB')
    expect(formatBytes(2048, 'en')).toBe('2.0 KB')
  })
})

describe('mock API connection', () => {
  it('marks responses as mock source', async () => {
    const response = await apiGet('/usage/summary')
    expect(response.source).toBe('mock')
    expect(response.data).toHaveProperty('used_percent')
  })

  it('returns usage summary fields only', async () => {
    const response = await apiGet<{ public_id: string; used_percent: number }>('/usage/summary')
    expect(response.data.public_id).toBeTruthy()
    expect(response.data.used_percent).toBeGreaterThanOrEqual(0)
  })

  it('returns alerts with allowed severities', async () => {
    const response = await apiGet<{ alerts: Array<{ severity: string }> }>('/usage/alerts')
    expect(response.data.alerts.every((alert) =>
      ['info', 'warning', 'critical'].includes(alert.severity))).toBe(true)
  })

  it('does not expose network or secret fields in dashboard mock', async () => {
    const response = await apiGet<Record<string, unknown>>('/usage/dashboard')
    const text = JSON.stringify(response.data)
    for (const forbidden of ['mgmt_ip', 'ilo_ip', 'password', 'secret', 'nfsen_source_id']) {
      expect(text).not.toContain(forbidden)
    }
  })
})

describe('auth token and guard', () => {
  it('stores the login token and shows the logged-in username on the profile', async () => {
    renderRoute('login')
    fireEvent.change(screen.getByTestId('login-username'), { target: { value: 'admin' } })
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'secret' } })
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('usage-widget')).toBeInTheDocument())
    expect(window.localStorage.getItem('autods.token')).toBe('mock-token')
    fireEvent.click(screen.getByTestId('nav-profile'))
    expect(screen.getByTestId('profile-card')).toHaveTextContent('admin')
    expect(screen.getByTestId('profile-card')).not.toHaveTextContent('super_admin')
  })

  it('redirects unauthenticated users from the dashboard to login', () => {
    renderRoute('dashboard')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('usage-widget')).not.toBeInTheDocument()
  })

  it('redirects unauthenticated users from the usage page to login', () => {
    renderRoute('usage')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
  })

  it('sends the stored token as an Authorization header in real API mode', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'false')
    window.localStorage.setItem('autods.token', 'test-token')
    let capturedInit: { headers?: Record<string, string> } | undefined
    const fetchMock = vi.fn(async (_url: string, init?: { headers?: Record<string, string> }) => {
      capturedInit = init
      return { ok: true, json: async () => ({ used_percent: 30 }) }
    })
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    await apiGet('/usage/summary')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedInit?.headers?.Authorization).toBe('Bearer test-token')
  })

  it('restores the session from a stored token on load', () => {
    renderAuthed('dashboard')
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
    expect(screen.getByTestId('main-nav')).toBeInTheDocument()
  })

  it('shows language and theme toggles on the login page', () => {
    renderRoute('login')
    expect(screen.getByTestId('language-toggle')).toBeInTheDocument()
    expect(screen.getByTestId('theme-toggle')).toBeInTheDocument()
  })
})

describe('usage granularity and chart', () => {
  it('shows different series data for weekly than for daily', async () => {
    renderAuthed('usage')
    await waitFor(() => expect(screen.getByTestId('series-list')).toHaveTextContent('2026-11-18'))
    fireEvent.click(screen.getByTestId('granularity-weekly'))
    await waitFor(() => expect(screen.getByTestId('series-list')).toHaveTextContent('2026-W47'))
    expect(screen.getByTestId('series-list')).not.toHaveTextContent('2026-11-18')
  })

  it('shows different series data for monthly than for daily', async () => {
    renderAuthed('usage')
    await waitFor(() => expect(screen.getByTestId('series-list')).toHaveTextContent('2026-11-18'))
    fireEvent.click(screen.getByTestId('granularity-monthly'))
    await waitFor(() => expect(screen.getByTestId('series-list')).toHaveTextContent('2026-11'))
    expect(screen.getByTestId('series-list')).not.toHaveTextContent('2026-11-18')
  })

  it('renders an SVG usage chart', async () => {
    renderAuthed('usage')
    await waitFor(() => expect(screen.getByTestId('usage-chart')).toBeInTheDocument())
    expect(screen.getByTestId('usage-chart').querySelector('svg')).not.toBeNull()
  })

  it('exposes the usage progress bar with ARIA values', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('usage-widget')).toBeInTheDocument())
    const bar = screen.getByRole('progressbar')
    expect(bar).toHaveAttribute('aria-valuenow', '30')
    expect(bar).toHaveAttribute('aria-valuemax', '100')
  })
})

describe('loading and error states', () => {
  it('shows an error banner when the API fails in real mode', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'false')
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch)
    renderAuthed('services')
    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument())
    expect(screen.queryByTestId('services-table')).not.toBeInTheDocument()
  })
})

describe('new wireframe pages', () => {
  it('renders the service detail page', async () => {
    renderAuthed('service-detail')
    await waitFor(() => expect(screen.getByTestId('service-usage-chart')).toBeInTheDocument())
    expect(screen.getByText('ADS-SRV-2026-000001')).toBeInTheDocument()
  })

  it('renders the analyzer page', async () => {
    await renderWithTable('analyzer', 'analyzer-table')
    expect(screen.getByTestId('analyzer-peak')).toBeInTheDocument()
  })

  it('renders the devices page', async () => {
    await renderWithTable('devices', 'devices-table')
    expect(screen.getByText('srv-01')).toBeInTheDocument()
  })

  it('renders the admins and roles page', async () => {
    await renderWithTable('admins', 'admins-table')
    expect(screen.getByText('ops')).toBeInTheDocument()
  })

  it('renders the settings page', async () => {
    renderAuthed('settings')
    await waitFor(() => expect(screen.getByTestId('settings-form')).toBeInTheDocument())
  })

  it('renders the notifications page', async () => {
    await renderWithTable('notifications', 'notifications-table')
    expect(screen.getByTestId('notification-channels-table')).toBeInTheDocument()
  })

  it('renders the audit log page', async () => {
    await renderWithTable('audit', 'audit-table')
    expect(screen.getByText('policy_toggle')).toBeInTheDocument()
  })

  it('renders the system log page', async () => {
    await renderWithTable('system-log', 'system-table')
    expect(screen.getByText('usage collection finished')).toBeInTheDocument()
  })

  it('shows the new pages in the main navigation', () => {
    renderAuthed('dashboard')
    for (const route of ['service-detail', 'analyzer', 'devices', 'admins', 'settings', 'notifications', 'audit', 'system-log']) {
      expect(screen.getByTestId(`nav-${route}`)).toBeInTheDocument()
    }
  })
})

describe('demo mode', () => {
  it('boots straight to the dashboard with no login screen and no demo button', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true')
    renderRoute('login')
    expect(screen.getByTestId('usage-widget')).toBeInTheDocument()
    expect(screen.getByTestId('dashboard-chart')).toBeInTheDocument()
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
    expect(screen.queryByTestId('demo-login')).not.toBeInTheDocument()
    expect(screen.getByTestId('demo-badge')).toBeInTheDocument()
    expect(window.localStorage.getItem('autods.token')).toBe('mock-token')
  })

  it('boots to the dashboard from an empty hash in demo mode', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true')
    window.location.hash = ''
    render(<App />)
    expect(screen.getByTestId('usage-widget')).toBeInTheDocument()
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
  })

  it('sign-out in demo mode returns to the dashboard, not the login page', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true')
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('logout'))
    expect(screen.getByTestId('usage-widget')).toBeInTheDocument()
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
    expect(window.localStorage.getItem('autods.token')).toBe('mock-token')
  })

  it('demo user sees their username and email on the profile page', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true')
    renderRoute('dashboard')
    fireEvent.click(screen.getByTestId('nav-profile'))
    expect(screen.getByTestId('profile-card')).toHaveTextContent('demo')
    expect(screen.getByTestId('profile-card')).toHaveTextContent('demo@autods.local')
    expect(screen.getByTestId('profile-card')).toHaveTextContent('super_admin')
  })

  it('non-demo login has no demo button, hint or badge', () => {
    renderRoute('login')
    expect(screen.getByTestId('login-page')).toHaveClass('login-container')
    expect(document.querySelector('.login-hero')).not.toBeNull()
    expect(screen.queryByTestId('demo-login')).not.toBeInTheDocument()
    expect(screen.queryByTestId('demo-hint')).not.toBeInTheDocument()
    expect(screen.queryByTestId('demo-badge')).not.toBeInTheDocument()
  })
})

describe('rich mock data', () => {
  it('mock seeds several services, sources, templates and policies', async () => {
    const services = await apiGet<{ services: Array<unknown> }>('/services')
    expect(services.data.services.length).toBeGreaterThanOrEqual(5)
    const sources = await apiGet<{ sources: Array<unknown> }>('/nfsen-sources')
    expect(sources.data.sources.length).toBeGreaterThanOrEqual(3)
    const templates = await apiGet<{ templates: Array<unknown> }>('/command-templates')
    expect(templates.data.templates.length).toBeGreaterThanOrEqual(3)
    const policies = await apiGet<{ policies: Array<unknown> }>('/policies')
    expect(policies.data.policies.length).toBeGreaterThanOrEqual(3)
    const devices = await apiGet<{ devices: Array<unknown> }>('/devices')
    expect(devices.data.devices.length).toBeGreaterThanOrEqual(5)
    const admins = await apiGet<{ admins: Array<unknown> }>('/admins')
    expect(admins.data.admins.length).toBeGreaterThanOrEqual(4)
    const audit = await apiGet<{ logs: Array<unknown> }>('/audit-logs')
    expect(audit.data.logs.length).toBeGreaterThanOrEqual(5)
    const system = await apiGet<{ logs: Array<unknown> }>('/system-logs')
    expect(system.data.logs.length).toBeGreaterThanOrEqual(5)
    const history = await apiGet<{ history: Array<unknown> }>('/notifications/history')
    expect(history.data.history.length).toBeGreaterThanOrEqual(5)
    const channels = await apiGet<{ channels: Array<unknown> }>('/notifications/channels')
    expect(channels.data.channels.length).toBeGreaterThanOrEqual(3)
    const consumers = await apiGet<{ rows: Array<unknown> }>('/reports/top-consumers')
    expect(consumers.data.rows.length).toBeGreaterThanOrEqual(3)
  })

  it('mock dry-run returns rendered text mentioning mock', async () => {
    const response = await apiPost<{ rendered_text: string }>('/command-templates/1/versions/1/dry-run', {})
    expect(response.data.rendered_text).toContain('mock')
  })

  it('mock write actions return an ok status instead of a list payload', async () => {
    const created = await apiPost<{ status: string }>('/nfsen-sources/create', {})
    expect(created.data.status).toBe('ok')
    const toggled = await apiPost<{ status: string }>('/policies/1/toggle', { is_active: false })
    expect(toggled.data.status).toBe('ok')
  })

  it('mock never returns undefined lists for an unknown path', async () => {
    const response = await apiGet<Record<string, unknown>>('/no-such-endpoint')
    for (const key of ['rows', 'services', 'alerts', 'devices', 'logs', 'history']) {
      expect(response.data[key]).toEqual([])
    }
  })

  it('daily series has more than a week of points', async () => {
    const response = await apiGet<{ rows: Array<{ period: string }> }>('/usage/series?granularity=daily')
    expect(response.data.rows.length).toBeGreaterThanOrEqual(10)
  })
})

describe('formatBytes', () => {
  it('formats the headline total as 307.2 GB', () => {
    expect(formatBytes(329853488332, 'en')).toBe('307.2 GB')
    expect(formatBytes(329853488332, 'fa')).toBe('۳۰۷٫۲ GB')
  })

  it('formats the headline quota as 1.0 TB', () => {
    expect(formatBytes(1099511627776, 'en')).toBe('1.0 TB')
  })

  it('formats the peak day as 136.0 GB', () => {
    expect(formatBytes(145980211200, 'en')).toBe('136.0 GB')
  })

  it('formats small values with one decimal', () => {
    expect(formatBytes(1536, 'en')).toBe('1.5 KB')
    expect(formatBytes(0, 'en')).toBe('0 B')
  })

  it('shows formatted bytes in the services table', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('language-toggle'))
    expect(screen.getByTestId('services-table')).toHaveTextContent('80.0 GB')
    expect(screen.getByTestId('services-table')).toHaveTextContent('320.0 GB')
  })

  it('shows formatted bytes in the NfSen table', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('language-toggle'))
    expect(screen.getByTestId('nfsen-table')).toHaveTextContent('128.0 GB')
    expect(screen.getByTestId('nfsen-table')).toHaveTextContent('76.8 GB')
  })
})

describe('SVG chart', () => {
  const points = [
    { label: '11-18', value: 100 },
    { label: '11-19', value: 200 },
    { label: '11-20', value: 150 },
  ]

  it('renders one series point per datum for a line chart', () => {
    render(<Chart data={points} type="line" testId="test-chart" />)
    expect(screen.getByTestId('test-chart').querySelector('svg')).not.toBeNull()
    expect(screen.getAllByTestId('chart-point')).toHaveLength(3)
  })

  it('renders an area chart with a gradient fill and points', () => {
    render(<Chart data={points} type="area" testId="test-area" />)
    expect(screen.getAllByTestId('chart-point')).toHaveLength(3)
    expect(screen.getByTestId('test-area').querySelector('path')).not.toBeNull()
  })

  it('renders one bar per datum for a bar chart', () => {
    render(<Chart data={points} type="bar" testId="test-bar" />)
    expect(screen.getAllByTestId('chart-point')).toHaveLength(3)
  })

  it('renders no points for empty data', () => {
    render(<Chart data={[]} testId="test-empty" />)
    expect(screen.queryByTestId('chart-point')).not.toBeInTheDocument()
    expect(screen.getByTestId('test-empty')).toHaveTextContent('—')
  })

  it('plots the real daily series on the dashboard', () => {
    renderAuthed('dashboard')
    expect(screen.getByTestId('dashboard-chart')).toBeInTheDocument()
    expect(screen.getAllByTestId('chart-point')).toHaveLength(14)
  })
})

describe('mock totals reconcile', () => {
  it('per-service used bytes sum exactly to the headline total used', () => {
    const { services } = mockGet('/services') as {
      services: Array<{ used_bytes: number; monthly_quota_bytes: number }>
    }
    const used = services.reduce((sum, s) => sum + s.used_bytes, 0)
    const quota = services.reduce((sum, s) => sum + s.monthly_quota_bytes, 0)
    expect(used).toBe(TOTAL_USED_BYTES)
    expect(used).toBe(329853488332)
    expect(quota).toBe(TOTAL_QUOTA_BYTES)
    expect(quota).toBe(1099511627776)
  })

  it('the usage summary is the headline total, not one service', () => {
    const summary = mockGet('/usage/summary') as {
      quota_bytes: number; used_bytes: number; remaining_bytes: number; used_percent: number
    }
    expect(summary.quota_bytes).toBe(TOTAL_QUOTA_BYTES)
    expect(summary.used_bytes).toBe(TOTAL_USED_BYTES)
    expect(summary.remaining_bytes).toBe(TOTAL_QUOTA_BYTES - TOTAL_USED_BYTES)
    expect(summary.used_percent).toBe(30)
  })

  it('peak analysis is the largest point of the daily series', () => {
    const { rows } = mockGet('/usage/series?granularity=daily') as {
      rows: Array<{ period: string; bytes_total: number }>
    }
    const max = rows.reduce((best, row) => (row.bytes_total > best.bytes_total ? row : best), rows[0])
    const peak = peakAnalysis()
    expect(peak.peak_period).toBe(max.period)
    expect(peak.peak_period).toBe('2026-11-27')
    expect(peak.peak_bytes).toBe(max.bytes_total)
    expect(peak.peak_bytes).toBe(145980211200)
  })

  it('top consumers are the services sorted by used bytes', () => {
    const { services } = mockGet('/services') as {
      services: Array<{ public_id: string; used_bytes: number }>
    }
    const expected = [...services]
      .sort((a, b) => b.used_bytes - a.used_bytes)
      .map((s) => ({ public_id: s.public_id, bytes_total: s.used_bytes }))
    expect(topConsumers()).toEqual(expected)
    expect(topConsumers()[0].public_id).toBe('ADS-SRV-2026-000001')
  })

  it('every alert threshold is one its service has actually crossed', () => {
    const { services } = mockGet('/services') as {
      services: ServiceItem[]
    }
    const { alerts } = mockGet('/usage/alerts') as {
      alerts: Array<{ threshold_percent: number; service_public_id?: string }>
    }
    expect(alerts.length).toBeGreaterThan(0)
    for (const alert of alerts) {
      const service = services.find((s) => s.public_id === alert.service_public_id)
      expect(service).toBeDefined()
      // The app's own derived percent (rounded to one decimal, as shown).
      expect(usedPercentOf(service!)).toBeGreaterThanOrEqual(alert.threshold_percent)
    }
  })

  it('NfSen source traffic sums to the headline total used', () => {
    const { sources } = mockGet('/nfsen-sources') as {
      sources: Array<{ bytes_total: number }>
    }
    expect(sources.reduce((sum, s) => sum + s.bytes_total, 0)).toBe(TOTAL_USED_BYTES)
  })

  it('series have the expected lengths per granularity', async () => {
    for (const [granularity, length] of [['daily', 14], ['weekly', 6], ['monthly', 6]] as const) {
      const response = await apiGet<{ rows: Array<unknown> }>(`/usage/series?granularity=${granularity}`)
      expect(response.data.rows).toHaveLength(length)
    }
  })
})
