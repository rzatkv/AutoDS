import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { resetCannedRound } from '../cannedData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

function renderAt(route: string, lang: 'fa' | 'en') {
  window.localStorage.setItem('autods.lang', lang)
  window.location.hash = `#/${route}`
  render(<App />)
}

beforeEach(() => {
  resetCannedRound()
  vi.clearAllMocks()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'canned@autods.local' }))
})

describe('language purity (remaining pages): code values render through i18n', () => {
  it('fa notifications: channel codes render as Persian labels', async () => {
    renderAt('notifications', 'fa')
    await waitFor(() => expect(screen.getByTestId('notifications-table')).toBeInTheDocument())
    const table = screen.getByTestId('notifications-table')
    expect(table).toHaveTextContent('رایانامه')
    expect(table).toHaveTextContent('پیامک')
    expect(table).not.toHaveTextContent('email')
    expect(table).not.toHaveTextContent('sms')
    expect(screen.getByTestId('sent-filter-channel')).toHaveTextContent('رایانامه')
    expect(screen.getByTestId('sent-filter-channel')).toHaveTextContent('پیامک')
  })

  it('en notifications: channel codes render as English labels', async () => {
    renderAt('notifications', 'en')
    await waitFor(() => expect(screen.getByTestId('notifications-table')).toBeInTheDocument())
    const table = screen.getByTestId('notifications-table')
    expect(table).toHaveTextContent('Email')
    expect(table).toHaveTextContent('SMS')
    expect(screen.getByTestId('sent-filter-channel')).toHaveTextContent('Email')
    expect(screen.getByTestId('sent-filter-channel')).toHaveTextContent('SMS')
  })

  it('fa audit log: type, action, level and system user render as Persian labels', async () => {
    renderAt('audit', 'fa')
    await waitFor(() => expect(screen.getByTestId('audit-table')).toBeInTheDocument())
    const table = screen.getByTestId('audit-table')
    expect(table).toHaveTextContent('حسابرسی')
    expect(table).toHaveTextContent('سیستم')
    expect(table).toHaveTextContent('ورود')
    expect(table).toHaveTextContent('اطلاع')
    expect(table).toHaveTextContent('هشدار')
    expect(screen.getByTestId('activity-filter-type')).toHaveTextContent('حسابرسی')
    expect(screen.getByTestId('activity-filter-type')).toHaveTextContent('سیستم')
  })

  it('en audit log: type, action, level and system user render as English labels', async () => {
    renderAt('audit', 'en')
    await waitFor(() => expect(screen.getByTestId('audit-table')).toBeInTheDocument())
    const table = screen.getByTestId('audit-table')
    expect(table).toHaveTextContent('Audit')
    expect(table).toHaveTextContent('System')
    expect(table).toHaveTextContent('Login')
    expect(table).toHaveTextContent('Info')
    expect(table).toHaveTextContent('Warning')
    expect(screen.getByTestId('activity-filter-type')).toHaveTextContent('Audit')
    expect(screen.getByTestId('activity-filter-type')).toHaveTextContent('System')
  })

  it('fa downloads: module-log categories render as Persian labels', async () => {
    renderAt('downloads', 'fa')
    await waitFor(() => expect(screen.getByTestId('module-logs-table')).toBeInTheDocument())
    const table = screen.getByTestId('module-logs-table')
    expect(table).toHaveTextContent('خریدها')
    expect(table).toHaveTextContent('مصرف')
    expect(table).toHaveTextContent('کیف پول')
    expect(screen.getByTestId('module-logs-filter')).toHaveTextContent('خریدها')
    expect(screen.getByTestId('module-logs-filter')).toHaveTextContent('وب‌هوک')
  })

  it('en downloads: module-log categories render as English labels', async () => {
    renderAt('downloads', 'en')
    await waitFor(() => expect(screen.getByTestId('module-logs-table')).toBeInTheDocument())
    const table = screen.getByTestId('module-logs-table')
    expect(table).toHaveTextContent('Purchases')
    expect(table).toHaveTextContent('Usage')
    expect(table).toHaveTextContent('Wallet')
    expect(screen.getByTestId('module-logs-filter')).toHaveTextContent('Purchases')
    expect(screen.getByTestId('module-logs-filter')).toHaveTextContent('Webhook')
  })

  it('fa admins: role code renders as the localized role name in the table and the form chips', async () => {
    renderAt('admins', 'fa')
    await waitFor(() => expect(screen.getByTestId('admins-table')).toBeInTheDocument())
    expect(screen.getByTestId('admins-table')).toHaveTextContent('مدیر ارشد')
    expect(screen.getByTestId('admins-table')).not.toHaveTextContent('super_admin')
    fireEvent.click(screen.getByTestId('admin-add'))
    await waitFor(() => expect(screen.getByTestId('admin-role-super_admin')).toBeInTheDocument())
    expect(screen.getByTestId('admin-role-super_admin')).toHaveTextContent('مدیر ارشد')
    expect(screen.getByTestId('admin-role-operator')).toHaveTextContent('اپراتور')
  })

  it('en admins: role code renders as the localized role name', async () => {
    renderAt('admins', 'en')
    await waitFor(() => expect(screen.getByTestId('admins-table')).toBeInTheDocument())
    expect(screen.getByTestId('admins-table')).toHaveTextContent('Super Admin')
    expect(screen.getByTestId('admins-table')).not.toHaveTextContent('super_admin')
  })

  it('fa profile: role code renders as the Persian role name', async () => {
    renderAt('profile', 'fa')
    await waitFor(() => expect(screen.getByTestId('profile-card')).toBeInTheDocument())
    const card = screen.getByTestId('profile-card')
    expect(card).toHaveTextContent('مدیر ارشد')
    expect(card).not.toHaveTextContent('super_admin')
  })

  it('en profile: role code renders as the English role name', async () => {
    renderAt('profile', 'en')
    await waitFor(() => expect(screen.getByTestId('profile-card')).toBeInTheDocument())
    const card = screen.getByTestId('profile-card')
    expect(card).toHaveTextContent('Super Admin')
    expect(card).not.toHaveTextContent('super_admin')
  })

  it('roles: the role-code placeholder stays a Latin snake_case code example', async () => {
    renderAt('roles', 'fa')
    await waitFor(() => expect(screen.getByTestId('role-add')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('role-add'))
    await waitFor(() => expect(screen.getByTestId('role-code')).toBeInTheDocument())
    expect(screen.getByTestId('role-code')).toHaveAttribute('placeholder', 'support_agent')
  })
})
