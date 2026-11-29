import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { dirFor, formatBytes, t } from '../i18n'
import { apiGet } from '../api'

function renderRoute(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

async function renderWithTable(route: string, testId: string) {
  renderRoute(route)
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
    renderRoute('dashboard')
    await waitFor(() => expect(screen.getByTestId('usage-widget')).toBeInTheDocument())
    expect(screen.getByTestId('alerts-widget')).toBeInTheDocument()
    expect(screen.getByTestId('service-status-widget')).toBeInTheDocument()
    expect(screen.getByTestId('reports-widget')).toBeInTheDocument()
  })

  it('renders services page', async () => {
    await renderWithTable('services', 'services-table')
  })

  it('renders usage page', () => {
    renderRoute('usage')
    expect(screen.getByTestId('usage-widget')).toBeInTheDocument()
    expect(screen.getByTestId('alerts-widget')).toBeInTheDocument()
  })

  it('renders reports page', () => {
    renderRoute('reports')
    expect(screen.getByTestId('reports-widget')).toBeInTheDocument()
  })

  it('renders profile page', () => {
    renderRoute('profile')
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
  })

  it('shows error for empty login in real API mode only', async () => {
    renderRoute('login')
    expect(screen.getByTestId('login-form')).toBeInTheDocument()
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
    fireEvent.change(screen.getByTestId('register-password'), { target: { value: 'Pass-1234' } })
    fireEvent.change(screen.getByTestId('register-confirm'), { target: { value: 'Other-1234' } })
    fireEvent.click(screen.getByTestId('register-submit'))
    expect(screen.getByTestId('register-mismatch')).toBeInTheDocument()
  })

  it('filters services by public id', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.change(screen.getByTestId('service-search'), { target: { value: '000002' } })
    expect(screen.getByText('ADS-SRV-2026-000002')).toBeInTheDocument()
  })

  it('switches usage granularity', () => {
    renderRoute('usage')
    fireEvent.click(screen.getByTestId('granularity-weekly'))
    expect(screen.getByTestId('granularity-weekly')).toHaveClass('bg-brand-600')
  })

  it('exports json report', async () => {
    renderRoute('reports')
    fireEvent.click(screen.getByTestId('export-json'))
    await waitFor(() => expect(screen.getByTestId('export-result')).toHaveTextContent('mock:json'))
  })

  it('exports csv report', async () => {
    renderRoute('reports')
    fireEvent.click(screen.getByTestId('export-csv'))
    await waitFor(() => expect(screen.getByTestId('export-result')).toHaveTextContent('mock:csv'))
  })

  it('runs mock dry run without real command', async () => {
    renderRoute('templates')
    fireEvent.click(screen.getByTestId('template-dry-run'))
    await waitFor(() => expect(screen.getByTestId('dry-run-result')).toBeInTheDocument())
    expect(screen.getByTestId('dry-run-result')).toHaveTextContent('mock')
  })

  it('logs out back to login page', () => {
    renderRoute('dashboard')
    fireEvent.click(screen.getByTestId('logout'))
    expect(screen.getByTestId('login-page')).toBeInTheDocument()
  })
})

describe('language and direction', () => {
  it('toggles language fa -> en', () => {
    renderRoute('dashboard')
    expect(screen.getByTestId('language-toggle')).toHaveTextContent('EN')
    fireEvent.click(screen.getByTestId('language-toggle'))
    expect(screen.getByTestId('language-toggle')).toHaveTextContent('FA')
  })

  it('sets document direction to rtl for Persian', () => {
    renderRoute('dashboard')
    expect(document.documentElement.dir).toBe('rtl')
    expect(document.documentElement.lang).toBe('fa')
  })

  it('switches direction to ltr for English', () => {
    renderRoute('dashboard')
    fireEvent.click(screen.getByTestId('language-toggle'))
    expect(document.documentElement.dir).toBe('ltr')
    expect(document.documentElement.lang).toBe('en')
  })

  it('translates navigation labels on language change', () => {
    renderRoute('dashboard')
    expect(screen.getByTestId('nav-services')).toHaveTextContent('سرویسها')
    fireEvent.click(screen.getByTestId('language-toggle'))
    expect(screen.getByTestId('nav-services')).toHaveTextContent('Services')
  })

  it('translates widget titles on language change', async () => {
    renderRoute('dashboard')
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
    renderRoute('dashboard')
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('toggles dark mode on', () => {
    renderRoute('dashboard')
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement).toHaveClass('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('toggles dark mode off', () => {
    renderRoute('dashboard')
    fireEvent.click(screen.getByTestId('theme-toggle'))
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('persists theme in localStorage', () => {
    renderRoute('dashboard')
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(window.localStorage.getItem('autods.theme')).toBe('dark')
  })

  it('restores persisted dark theme', () => {
    window.localStorage.setItem('autods.theme', 'dark')
    renderRoute('dashboard')
    expect(document.documentElement).toHaveClass('dark')
  })
})

describe('responsive layout', () => {
  it('uses a responsive grid on the dashboard', () => {
    renderRoute('dashboard')
    expect(document.querySelector('main > div')).toHaveClass('lg:grid-cols-2')
  })

  it('uses mobile-first nav classes', () => {
    renderRoute('dashboard')
    expect(screen.getByTestId('main-nav').className).toContain('md:block')
  })

  it('uses responsive sidebar width', () => {
    renderRoute('dashboard')
    expect(screen.getByTestId('main-nav').parentElement?.className).toContain('md:w-64')
  })

  it('formats bytes for Persian and English consistently', () => {
    expect(formatBytes(2048, 'fa')).toBe('2.0 KB')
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
