import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'
import { dirFor, formatBytes, t } from '../i18n'
import { apiGet, apiPost } from '../api'
import { usedPercentOf, type ServiceItem } from '../domain'
import { cannedGet, peakAnalysis, topConsumers, TOTAL_QUOTA_BYTES, TOTAL_USED_BYTES } from '../cannedData'
import { Chart } from '../components/Chart'
import { solveLoginCaptcha } from './login-helpers'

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

/** Language is a globe menu, not a text toggle — open the
 * menu and pick a language. */
function chooseLanguage(code: 'fa' | 'en') {
  fireEvent.click(screen.getByTestId('language-toggle'))
  fireEvent.click(screen.getByTestId(`language-option-${code}`))
}

/** Logout lives in the profile menu, not the topbar. */
function openProfileMenu() {
  fireEvent.click(screen.getByTestId('profile-menu-button'))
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

  it('has no registration page: an unknown register hash lands on login', () => {
    renderRoute('register')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('register-page')).not.toBeInTheDocument()
  })

  it('renders dashboard with exactly the six widgets (widgets round)', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('service-status-widget')).toBeInTheDocument())
    for (const id of ['recent-customers-widget', 'high-usage-widget', 'active-devices-widget', 'last-packages-widget', 'hourly-traffic-widget']) {
      expect(screen.getByTestId(id)).toBeInTheDocument()
    }
    // The old usage-chart, alerts and news widgets are gone entirely.
    expect(screen.queryByTestId('usage-widget')).not.toBeInTheDocument()
    expect(screen.queryByTestId('alerts-widget')).not.toBeInTheDocument()
    expect(screen.queryByTestId('reports-widget')).not.toBeInTheDocument()
    expect(screen.queryByTestId('dashboard-chart')).not.toBeInTheDocument()
    expect(screen.queryByTestId('analyzer-table')).not.toBeInTheDocument()
  })

  it('renders services page', async () => {
    await renderWithTable('services', 'services-table')
  })

  it('services table sits inside a constrained .table-wrap in a .col-span-full grid item', async () => {
    await renderWithTable('services', 'services-table')
    const table = screen.getByTestId('services-table')
    const wrapper = table.closest('.table-wrap')
    expect(wrapper).not.toBeNull()
    // The wrapper must be inside the full-width grid item whose
    // min-width:0 rule (see theme.test.tsx structural checks) lets it
    // shrink to the track instead of blowing out past the viewport.
    expect(wrapper!.closest('.col-span-full')).not.toBeNull()
    expect(wrapper!.closest('.page-grid')).not.toBeNull()
  })

  it('renders the hourly traffic chart on the dashboard, with the dashboard widgets', async () => {
    // Widgets round: the hourly chart (00:00 -> now) replaces the old
    // usage series + analyzer on the dashboard.
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('hourly-traffic-chart')).toBeInTheDocument())
    expect(screen.getByTestId('service-status-widget')).toBeInTheDocument()
    expect(screen.getByTestId('high-usage-widget')).toBeInTheDocument()
  })

  it('renders reports page', async () => {
    renderAuthed('reports')
    await waitFor(() => expect(screen.getByTestId('reports-table')).toBeInTheDocument())
    // Popups round: the export panel opens as a modal now.
    fireEvent.click(screen.getByTestId('report-export-open'))
    await waitFor(() => expect(screen.getByTestId('report-export-modal')).toBeInTheDocument())
    expect(screen.getByTestId('export-json')).toBeInTheDocument()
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
    await solveLoginCaptcha()
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    expect(window.localStorage.getItem('autods.token')).toBe('canned-token')
  })

  it('shows error for failed login in real API mode', async () => {
    vi.stubEnv('VITE_CANNED_DATA', 'false')
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false, status: 401, json: async () => ({}),
    })) as unknown as typeof fetch)
    renderRoute('login')
    fireEvent.change(screen.getByTestId('login-username'), { target: { value: 'admin' } })
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'secret' } })
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('login-error')).toBeInTheDocument())
  })

  it('login page offers demo login only, with no signup link', () => {
    vi.stubEnv('VITE_CANNED_DATA', '')
    renderRoute('login')
    expect(screen.queryByTestId('go-register')).not.toBeInTheDocument()
    expect(screen.getByTestId('login-submit')).toBeInTheDocument()
    expect(screen.getByTestId('canned-credentials')).toBeInTheDocument()
  })

  it('services page has no stray details button below the table', async () => {
    await renderWithTable('services', 'services-table')
    expect(screen.queryByTestId('service-detail-link')).not.toBeInTheDocument()
    // The per-row edit buttons inside the table are still there.
    expect(screen.getAllByTestId(/^service-edit-\d+$/).length).toBeGreaterThan(0)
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

  it('shows the hourly traffic chart from 00:00 through the current hour', async () => {
    // Widgets round: granularity switching is gone with the analyzer;
    // the dashboard chart is the hourly bar chart for today.
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('hourly-traffic-chart')).toBeInTheDocument())
    const expected = new Date().getHours() + 1
    expect(within(screen.getByTestId('hourly-traffic-chart')).getAllByTestId('chart-point')).toHaveLength(expected)
  })

  it('exports json report', async () => {
    renderAuthed('reports')
    fireEvent.click(screen.getByTestId('report-export-open'))
    await waitFor(() => expect(screen.getByTestId('report-export-modal')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('export-json'))
    await waitFor(() => expect(screen.getByTestId('export-result')).toHaveTextContent('mock:json'))
  })

  it('exports csv report', async () => {
    renderAuthed('reports')
    fireEvent.click(screen.getByTestId('report-export-open'))
    await waitFor(() => expect(screen.getByTestId('report-export-modal')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('export-csv'))
    await waitFor(() => expect(screen.getByTestId('export-result')).toHaveTextContent('mock:csv'))
  })

  it('runs mock dry run without real command', async () => {
    renderAuthed('templates')
    // The dry-run runs the selected shell: pick one first (row click
    // opens its edit popup; closing it keeps the selection).
    fireEvent.click(screen.getByText('AUTODS-THROTTLE'))
    fireEvent.click(screen.getByTestId('modal-close'))
    expect(screen.queryByTestId('template-edit-modal')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('template-dry-run'))
    await waitFor(() => expect(screen.getByTestId('dry-run-result')).toBeInTheDocument())
    expect(screen.getByTestId('dry-run-result')).toHaveTextContent('mock')
  })

  it('logs out back to login page', () => {
    // A signed-in user record, like a real login leaves behind — the
    // profile menu (which holds logout) only renders when user exists.
    window.localStorage.setItem('autods.user', JSON.stringify({ username: 'test-user', email: 'test@autods.local', role: 'admin' }))
    renderAuthed('dashboard')
    openProfileMenu()
    fireEvent.click(screen.getByTestId('logout'))
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(window.localStorage.getItem('autods.token')).toBeNull()
  })
})

describe('language and direction', () => {
  it('shows a globe language menu with a check on the active language', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('language-toggle'))
    expect(screen.getByTestId('language-option-fa')).toHaveTextContent('فارسی')
    // The active-language mark is now a lucide Check SVG, not a '✓' character.
    expect(screen.getByTestId('language-option-fa').querySelector('svg')).not.toBeNull()
    expect(screen.getByTestId('language-option-en').querySelector('svg')).toBeNull()
    expect(screen.getByTestId('language-option-en')).toHaveTextContent('English')
  })

  it('switches language fa -> en from the menu', () => {
    renderAuthed('dashboard')
    expect(screen.getByTestId('nav-services')).toHaveTextContent('سرویس‌ها')
    chooseLanguage('en')
    expect(screen.getByTestId('nav-services')).toHaveTextContent('Services')
    chooseLanguage('fa')
    expect(screen.getByTestId('nav-services')).toHaveTextContent('سرویس‌ها')
  })

  it('sets document direction to rtl for Persian', () => {
    renderAuthed('dashboard')
    expect(document.documentElement.dir).toBe('rtl')
    expect(document.documentElement.lang).toBe('fa')
  })

  it('switches direction to ltr for English', () => {
    renderAuthed('dashboard')
    chooseLanguage('en')
    expect(document.documentElement.dir).toBe('ltr')
    expect(document.documentElement.lang).toBe('en')
  })

  it('translates navigation labels on language change', () => {
    renderAuthed('dashboard')
    expect(screen.getByTestId('nav-services')).toHaveTextContent('سرویس‌ها')
    chooseLanguage('en')
    expect(screen.getByTestId('nav-services')).toHaveTextContent('Services')
  })

  it('translates widget titles on language change', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('widget-service-status')).toBeInTheDocument())
    chooseLanguage('en')
    // The single title lives on the WidgetShell, not the inner Card.
    expect(screen.getByTestId('widget-service-status')).toHaveTextContent('Service status')
    expect(screen.getByTestId('service-status-widget').querySelector('.chart-title')).toBeNull()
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
  it('defaults to dark mode', () => {
    renderAuthed('dashboard')
    expect(document.documentElement).toHaveClass('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('toggles dark mode off', () => {
    renderAuthed('dashboard')
    // Mounted mode is dark; one click cycles to auto, which resolves
    // to light here.
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement).not.toHaveClass('dark')
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('cycles back to dark', () => {
    renderAuthed('dashboard')
    // dark -> auto (light) -> light -> dark.
    fireEvent.click(screen.getByTestId('theme-toggle'))
    fireEvent.click(screen.getByTestId('theme-toggle'))
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement).toHaveClass('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('persists theme in localStorage', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(window.localStorage.getItem('autods.theme')).toBe('light')
  })

  it('restores persisted dark theme', () => {
    window.localStorage.setItem('autods.theme', 'dark')
    renderAuthed('dashboard')
    expect(document.documentElement).toHaveClass('dark')
  })
})

describe('chart axis labels', () => {
  // 14 daily points 11-18..12-01, like the dashboard usage trend.
  const data = Array.from({ length: 14 }, (_, i) => ({
    label: i === 13 ? '12-01' : `11-${String(18 + i).padStart(2, '0')}`,
    value: (i + 1) * 10 * 1024 * 1024 * 1024,
  }))

  it('renders full Y labels on the left and unclipped edge X labels', () => {
    const { container } = render(
      <Chart
        data={data}
        type="area"
        height={200}
        testId="chart"
        formatValue={(v) => `${(v / 1024 ** 3).toFixed(1)} GB`}
      />,
    )
    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    // LTR text layout inside the chart, whatever the page direction.
    expect(svg?.style.direction).toBe('ltr')
    const texts = [...container.querySelectorAll('text.chart-axis')]
    const yLabels = texts.filter((el) => el.textContent?.includes('GB'))
    expect(yLabels).toHaveLength(4)
    for (const el of yLabels) {
      // Left margin, end-anchored: "136.0 GB" fits inside the viewBox.
      expect(el.getAttribute('x')).toBe('56')
      expect(el.getAttribute('text-anchor')).toBe('end')
    }
    const xLabels = texts.filter((el) => !el.textContent?.includes('GB'))
    expect(xLabels[0].textContent).toBe('11-18')
    expect(xLabels[0].getAttribute('text-anchor')).toBe('start')
    expect(xLabels[xLabels.length - 1].textContent).toBe('12-01')
    expect(xLabels[xLabels.length - 1].getAttribute('text-anchor')).toBe('end')
    // The forced last label drops its too-close neighbour ("11-30").
    expect(xLabels.map((el) => el.textContent)).not.toContain('11-30')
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
    expect(screen.queryByTestId('canned-badge')).not.toBeInTheDocument()
  })

  it('formats bytes with Persian digits for fa and Latin digits for en', () => {
    expect(formatBytes(2048, 'fa')).toBe('۲٫۰ KB')
    expect(formatBytes(2048, 'en')).toBe('2.0 KB')
  })
})

describe('mock API connection', () => {
  it('marks responses as mock source', async () => {
    const response = await apiGet('/usage/summary')
    expect(response.source).toBe('canned')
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
    await solveLoginCaptcha()
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    expect(window.localStorage.getItem('autods.token')).toBe('canned-token')
    fireEvent.click(screen.getByTestId('profile-menu-button'))
    fireEvent.click(screen.getByTestId('profile-menu-profile'))
    expect(screen.getByTestId('profile-card')).toHaveTextContent('admin')
    expect(screen.getByTestId('profile-card')).not.toHaveTextContent('super_admin')
  })

  it('redirects unauthenticated users from the dashboard to login', () => {
    renderRoute('dashboard')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('dashboard-summary')).not.toBeInTheDocument()
  })

  it('redirects unauthenticated users from the reports page to login', () => {
    renderRoute('reports')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
  })

  it('sends the stored token as an Authorization header in real API mode', async () => {
    vi.stubEnv('VITE_CANNED_DATA', 'false')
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

describe('hourly traffic chart', () => {
  it('renders an SVG hourly chart with one bar per hour so far today', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('hourly-traffic-chart')).toBeInTheDocument())
    expect(screen.getByTestId('hourly-traffic-chart').querySelector('svg')).not.toBeNull()
    const expected = new Date().getHours() + 1
    expect(within(screen.getByTestId('hourly-traffic-chart')).getAllByTestId('chart-point')).toHaveLength(expected)
  })
})

describe('loading and error states', () => {
  it('shows an error banner when the API fails in real mode', async () => {
    vi.stubEnv('VITE_CANNED_DATA', 'false')
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch)
    renderAuthed('services')
    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument())
    expect(screen.queryByTestId('services-table')).not.toBeInTheDocument()
  })
})

describe('new wireframe pages', () => {
  it('the service-detail route is gone (row click opens the edit modal instead)', async () => {
    // An unknown hash lands on login, like every unknown route.
    renderAuthed('service-detail')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('service-usage-chart')).not.toBeInTheDocument()
  })

  it('renders the high-usage services table on the dashboard', async () => {
    // Widgets round: the analyzer table is gone; the high-usage table
    // replaces it on the dashboard.
    await renderWithTable('dashboard', 'high-usage-table')
    expect(screen.getByTestId('high-usage-table')).toHaveTextContent('ADS-SRV-2026-000003')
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
    // Sent log only — the channels table (deactivated items) is gone.
    expect(screen.queryByTestId('notification-channels-table')).not.toBeInTheDocument()
  })

  it('renders the audit log page', async () => {
    await renderWithTable('audit', 'audit-table')
    expect(screen.getByText('تغییر وضعیت سیاست')).toBeInTheDocument()
  })

  it('renders the merged activity history page (audit + system log)', async () => {
    await renderWithTable('audit', 'audit-table')
    expect(screen.getByText('جمع‌آوری مصرف به پایان رسید')).toBeInTheDocument()
    expect(screen.getByText('تغییر وضعیت سیاست')).toBeInTheDocument()
  })

  it('shows the new pages in the main navigation', () => {
    renderAuthed('dashboard')
    for (const route of ['customers', 'service-groups', 'devices', 'admins', 'settings', 'notifications', 'audit']) {
      expect(screen.getByTestId(`nav-${route}`)).toBeInTheDocument()
    }
    // Deleted pages have no nav entries any more.
    expect(screen.queryByTestId('nav-usage')).not.toBeInTheDocument()
    expect(screen.queryByTestId('nav-service-detail')).not.toBeInTheDocument()
    expect(screen.queryByTestId('nav-system-log')).not.toBeInTheDocument()
  })
})

describe('demo mode', () => {
  // 2026-11-29 redirect: the demo boots to the login page,
  // never straight into the dashboard. The demo credentials on that
  // page (canned@autods.local / canned1234) open the dashboard.
  it('lands on the login page in demo mode and the demo credentials open the dashboard', async () => {
    vi.stubEnv('VITE_CANNED_DATA', '')
    renderRoute('login')
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('dashboard-summary')).not.toBeInTheDocument()
    expect(screen.queryByTestId('demo-login')).not.toBeInTheDocument()
    expect(screen.getByTestId('canned-credentials')).toHaveTextContent('canned@autods.local')
    expect(screen.getByTestId('canned-credentials')).toHaveTextContent('canned1234')
    // Credentials are pre-filled: submit as-is.
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    expect(screen.getByTestId('hourly-traffic-chart')).toBeInTheDocument()
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
    expect(screen.getByTestId('canned-badge')).toBeInTheDocument()
    expect(window.localStorage.getItem('autods.token')).toBe('canned-token')
  })

  it('lands on the login page from an empty hash in demo mode', () => {
    vi.stubEnv('VITE_CANNED_DATA', '')
    window.location.hash = ''
    render(<App />)
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('dashboard-summary')).not.toBeInTheDocument()
  })

  it('sign-out in demo mode returns to the login page', async () => {
    vi.stubEnv('VITE_CANNED_DATA', '')
    renderRoute('login')
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    openProfileMenu()
    fireEvent.click(screen.getByTestId('logout'))
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByTestId('dashboard-summary')).not.toBeInTheDocument()
    expect(window.localStorage.getItem('autods.token')).toBeNull()
  })

  it('demo user sees their username and email on the profile page', async () => {
    vi.stubEnv('VITE_CANNED_DATA', '')
    renderRoute('login')
    fireEvent.click(screen.getByTestId('login-submit'))
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('profile-menu-button'))
    fireEvent.click(screen.getByTestId('profile-menu-profile'))
    expect(screen.getByTestId('profile-card')).toHaveTextContent('demo')
    expect(screen.getByTestId('profile-card')).toHaveTextContent('canned@autods.local')
    expect(screen.getByTestId('profile-card')).toHaveTextContent('مدیر ارشد')
  })

  it('non-demo login has no demo button, hint or badge', () => {
    renderRoute('login')
    expect(screen.getByTestId('login-page')).toHaveClass('login-container')
    expect(document.querySelector('.login-hero')).not.toBeNull()
    expect(screen.queryByTestId('demo-login')).not.toBeInTheDocument()
    expect(screen.queryByTestId('demo-hint')).not.toBeInTheDocument()
    expect(screen.queryByTestId('canned-badge')).not.toBeInTheDocument()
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
    chooseLanguage('en')
    expect(screen.getByTestId('services-table')).toHaveTextContent('80.0 GB')
    expect(screen.getByTestId('services-table')).toHaveTextContent('320.0 GB')
  })

  it('shows the NfSen servers table (name, host, port, status)', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    chooseLanguage('en')
    const table = screen.getByTestId('nfsen-table')
    expect(table).toHaveTextContent('lab-src-01')
    expect(table).toHaveTextContent('127.0.0.1')
    expect(table).toHaveTextContent('2055')
    // The old per-source traffic column is gone (it was mock-derived):
    // the table lists servers only, no formatted byte totals.
    expect(table).not.toHaveTextContent('128.0 GB')
    expect(table).not.toHaveTextContent('76.8 GB')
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

  it('plots the hourly series on the dashboard', () => {
    renderAuthed('dashboard')
    expect(screen.getByTestId('hourly-traffic-chart')).toBeInTheDocument()
    const expected = new Date().getHours() + 1
    expect(within(screen.getByTestId('hourly-traffic-chart')).getAllByTestId('chart-point')).toHaveLength(expected)
  })
})

describe('mock totals reconcile', () => {
  it('per-service used bytes sum exactly to the headline total used', () => {
    const { services } = cannedGet('/services') as {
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
    const summary = cannedGet('/usage/summary') as {
      quota_bytes: number; used_bytes: number; remaining_bytes: number; used_percent: number
    }
    expect(summary.quota_bytes).toBe(TOTAL_QUOTA_BYTES)
    expect(summary.used_bytes).toBe(TOTAL_USED_BYTES)
    expect(summary.remaining_bytes).toBe(TOTAL_QUOTA_BYTES - TOTAL_USED_BYTES)
    expect(summary.used_percent).toBe(30)
  })

  it('peak analysis is the largest point of the daily series', () => {
    const { rows } = cannedGet('/usage/series?granularity=daily') as {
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
    const { services } = cannedGet('/services') as {
      services: Array<{ public_id: string; used_bytes: number }>
    }
    const expected = [...services]
      .sort((a, b) => b.used_bytes - a.used_bytes)
      .map((s) => ({ public_id: s.public_id, bytes_total: s.used_bytes }))
    expect(topConsumers()).toEqual(expected)
    expect(topConsumers()[0].public_id).toBe('ADS-SRV-2026-000001')
  })

  it('every alert threshold is one its service has actually crossed', () => {
    const { services } = cannedGet('/services') as {
      services: ServiceItem[]
    }
    const { alerts } = cannedGet('/usage/alerts') as {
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
    const { sources } = cannedGet('/nfsen-sources') as {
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
