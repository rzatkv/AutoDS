import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { cannedGet, resetCannedRound, setCannedLang } from '../cannedData'

// Demo-data language (round 3, user 2026-12-02): seed/demo data is
// bilingual — every display string carries fa/en variants and the mock
// localizes at the cannedGet boundary, so the fa UI shows Persian data
// and the en UI shows the English variants. Same live stub as the
// other suites: mock data served synchronously.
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

describe('canned data is bilingual (fa/en)', () => {
  it('cannedGet localizes template purposes per language', () => {
    window.localStorage.setItem('autods.lang', 'fa')
    const fa = cannedGet('/command-templates') as { templates: Array<{ purpose: string }> }
    expect(fa.templates.map((t) => t.purpose)).toEqual([
      'محدودیت سهمیه', 'تعلیق سهمیه', 'از سرگیری سهمیه', 'اطلاع‌رسانی سهمیه',
    ])
    window.localStorage.setItem('autods.lang', 'en')
    const en = cannedGet('/command-templates') as { templates: Array<{ purpose: string }> }
    expect(en.templates.map((t) => t.purpose)).toEqual([
      'quota throttle', 'quota suspend', 'quota resume', 'quota notice',
    ])
  })

  it('cannedGet localizes log messages and customer names per language', () => {
    window.localStorage.setItem('autods.lang', 'fa')
    const faLogs = cannedGet('/system-logs') as { logs: Array<{ message: string }> }
    expect(faLogs.logs[0].message).toBe('جمع‌آوری مصرف به پایان رسید')
    const faCustomers = cannedGet('/customers') as { customers: Array<{ display_name: string; full_name: string }> }
    expect(faCustomers.customers[0].display_name).toBe('مشتری نمایشی ۰۱')
    expect(faCustomers.customers[0].full_name).toBe('مشتری نمایشی ۰۱')
    window.localStorage.setItem('autods.lang', 'en')
    const enLogs = cannedGet('/system-logs') as { logs: Array<{ message: string }> }
    expect(enLogs.logs[0].message).toBe('usage collection finished')
    const enCustomers = cannedGet('/customers') as { customers: Array<{ display_name: string }> }
    expect(enCustomers.customers[0].display_name).toBe('Demo Customer 01')
  })

  it('cannedGet keeps IDs, codes, emails and units untouched in both languages', () => {
    for (const lang of ['fa', 'en'] as const) {
      window.localStorage.setItem('autods.lang', lang)
      const customers = cannedGet('/customers') as { customers: Array<{ email: string; whmcs_client_id: number }> }
      expect(customers.customers[0].email).toBe('customer01@example.test')
      expect(customers.customers[0].whmcs_client_id).toBe(810001)
      const templates = cannedGet('/command-templates') as { templates: Array<{ name: string; model: string }> }
      expect(templates.templates[0].name).toBe('AUTODS-THROTTLE')
      expect(templates.templates[0].model).toBe('cisco_ios')
    }
  })

  it('fa templates: purpose column shows Persian purposes', async () => {
    renderAt('templates', 'fa')
    await waitFor(() => expect(screen.getByTestId('templates-table')).toBeInTheDocument())
    const table = screen.getByTestId('templates-table')
    expect(table).toHaveTextContent('محدودیت سهمیه')
    expect(table).toHaveTextContent('تعلیق سهمیه')
    expect(table).toHaveTextContent('از سرگیری سهمیه')
    expect(table).toHaveTextContent('اطلاع‌رسانی سهمیه')
    expect(table).not.toHaveTextContent('quota throttle')
    expect(table).not.toHaveTextContent('quota suspend')
  })

  it('en templates: purpose column shows the English purposes', async () => {
    renderAt('templates', 'en')
    await waitFor(() => expect(screen.getByTestId('templates-table')).toBeInTheDocument())
    const table = screen.getByTestId('templates-table')
    expect(table).toHaveTextContent('quota throttle')
    expect(table).toHaveTextContent('quota suspend')
    expect(table).toHaveTextContent('quota resume')
    expect(table).toHaveTextContent('quota notice')
    expect(table).not.toHaveTextContent('محدودیت سهمیه')
  })

  it('fa policies: names show Persian', async () => {
    renderAt('policies', 'fa')
    await waitFor(() => expect(screen.getByTestId('policies-table')).toBeInTheDocument())
    const table = screen.getByTestId('policies-table')
    expect(table).toHaveTextContent('سهمیه ۸۰٪')
    expect(table).toHaveTextContent('سهمیه ۹۵٪')
    expect(table).toHaveTextContent('سهمیه ۱۰۰٪')
    expect(table).toHaveTextContent('پنجرهٔ شبانه')
    expect(table).not.toHaveTextContent('Quota-80')
    expect(table).not.toHaveTextContent('Night-Window')
  })

  it('en policies: names show English', async () => {
    renderAt('policies', 'en')
    await waitFor(() => expect(screen.getByTestId('policies-table')).toBeInTheDocument())
    const table = screen.getByTestId('policies-table')
    expect(table).toHaveTextContent('Quota-80')
    expect(table).toHaveTextContent('Night-Window')
    expect(table).not.toHaveTextContent('سهمیه ۸۰٪')
  })

  it('fa customers: names show Persian', async () => {
    renderAt('customers', 'fa')
    await waitFor(() => expect(screen.getByTestId('customers-table')).toBeInTheDocument())
    const table = screen.getByTestId('customers-table')
    expect(table).toHaveTextContent('مشتری نمایشی ۰۱')
    expect(table).toHaveTextContent('مشتری نمایشی ۰۶')
    expect(table).not.toHaveTextContent('Demo Customer 01')
  })

  it('en customers: names show English', async () => {
    renderAt('customers', 'en')
    await waitFor(() => expect(screen.getByTestId('customers-table')).toBeInTheDocument())
    const table = screen.getByTestId('customers-table')
    expect(table).toHaveTextContent('Demo Customer 01')
    expect(table).not.toHaveTextContent('مشتری نمایشی ۰۱')
  })

  it('fa audit log: system-log messages and targets show Persian', async () => {
    renderAt('audit', 'fa')
    await waitFor(() => expect(screen.getByTestId('audit-table')).toBeInTheDocument())
    const table = screen.getByTestId('audit-table')
    expect(table).toHaveTextContent('جمع‌آوری مصرف به پایان رسید')
    expect(table).toHaveTextContent('سهمیه ۸۰٪')
    expect(table).not.toHaveTextContent('usage collection finished')
    expect(table).not.toHaveTextContent('Quota-80')
  })

  it('en audit log: system-log messages show English', async () => {
    renderAt('audit', 'en')
    await waitFor(() => expect(screen.getByTestId('audit-table')).toBeInTheDocument())
    const table = screen.getByTestId('audit-table')
    expect(table).toHaveTextContent('usage collection finished')
    expect(table).not.toHaveTextContent('جمع‌آوری مصرف به پایان رسید')
  })

  it('fa downloads: WHMCS log messages show Persian', async () => {
    renderAt('downloads', 'fa')
    await waitFor(() => expect(screen.getByTestId('module-logs-table')).toBeInTheDocument())
    const table = screen.getByTestId('module-logs-table')
    expect(table).toHaveTextContent('مشتری ۰۱ بستهٔ DS-PRO-256 را خرید')
    expect(table).toHaveTextContent('دریافت مصرف NfSen به پایان رسید: ۳ منبع')
    expect(table).not.toHaveTextContent('Customer 01 bought DS-PRO-256')
    expect(table).not.toHaveTextContent('NfSen usage pull finished')
  })

  it('en downloads: WHMCS log messages show English', async () => {
    renderAt('downloads', 'en')
    await waitFor(() => expect(screen.getByTestId('module-logs-table')).toBeInTheDocument())
    const table = screen.getByTestId('module-logs-table')
    expect(table).toHaveTextContent('Customer 01 bought DS-PRO-256')
    expect(table).toHaveTextContent('NfSen usage pull finished: 3 sources')
    expect(table).not.toHaveTextContent('مشتری ۰۱ بستهٔ DS-PRO-256 را خرید')
  })

  it('fa service groups: names and descriptions show Persian', async () => {
    renderAt('service-groups', 'fa')
    await waitFor(() => expect(screen.getByTestId('groups-table')).toBeInTheDocument())
    const table = screen.getByTestId('groups-table')
    expect(table).toHaveTextContent('گروه الف')
    expect(table).toHaveTextContent('سرویس‌های پرمصرف')
    expect(table).not.toHaveTextContent('Group-A')
    expect(table).not.toHaveTextContent('High-traffic services')
  })

  it('fa customer groups: names and descriptions show Persian', async () => {
    renderAt('customer-groups', 'fa')
    await waitFor(() => expect(screen.getByTestId('customer-groups-table')).toBeInTheDocument())
    const table = screen.getByTestId('customer-groups-table')
    expect(table).toHaveTextContent('ویژه')
    expect(table).toHaveTextContent('مشتریان باارزش')
    expect(table).not.toHaveTextContent('High-value customers')
  })

  it('fa purchased traffic: customer names show Persian', async () => {
    renderAt('purchased-traffic', 'fa')
    await waitFor(() => expect(screen.getByTestId('purchased-traffic-table')).toBeInTheDocument())
    const table = screen.getByTestId('purchased-traffic-table')
    expect(table).toHaveTextContent('مشتری نمایشی ۰۱')
    expect(table).not.toHaveTextContent('Demo Customer 01')
  })

  it('fa dashboard: recent-customers widget shows Persian names', async () => {
    renderAt('dashboard', 'fa')
    await waitFor(() => expect(screen.getByTestId('recent-customers-widget')).toBeInTheDocument())
    const widget = screen.getByTestId('recent-customers-widget')
    expect(widget).toHaveTextContent('مشتری نمایشی ۰۶')
    expect(widget).toHaveTextContent('مشتری نمایشی ۰۲')
    expect(widget).not.toHaveTextContent('Demo Customer 06')
    expect(widget).not.toHaveTextContent('Demo Customer 02')
  })

  it('cannedGet localizes the Quota-50 audit message per language', () => {
    // setCannedLang (not localStorage): earlier tests in this file
    // mount the App, which syncs the module-level mock language and
    // that takes precedence over localStorage in currentMockLang().
    setCannedLang('fa')
    const fa = cannedGet('/system-logs') as { logs: Array<{ message: string }> }
    expect(fa.logs[4].message).toBe('سیاست سهمیه ۵۰٪ ارزیابی شد: ۳ تطابق')
    setCannedLang('en')
    const en = cannedGet('/system-logs') as { logs: Array<{ message: string }> }
    expect(en.logs[4].message).toBe('policy Quota-50 evaluated: 3 matches')
    setCannedLang('fa')
  })

  it('cannedGet localizes dashboard widget customer names per language', () => {
    setCannedLang('fa')
    const faHigh = cannedGet('/dashboard/high-usage-services') as { services: Array<{ customer: string }> }
    expect(faHigh.services.map((s) => s.customer)).toContain('مشتری نمایشی ۰۱')
    expect(faHigh.services.map((s) => s.customer).join(' ')).not.toContain('demo-customer-')
    const faLast = cannedGet('/dashboard/last-activated-packages') as { packages: Array<{ customer: string }> }
    expect(faLast.packages.map((p) => p.customer)).toContain('مشتری نمایشی ۰۱')
    expect(faLast.packages.map((p) => p.customer).join(' ')).not.toContain('Demo Customer')
    setCannedLang('en')
    const enHigh = cannedGet('/dashboard/high-usage-services') as { services: Array<{ customer: string }> }
    expect(enHigh.services.map((s) => s.customer)).toContain('Demo Customer 01')
    const enLast = cannedGet('/dashboard/last-activated-packages') as { packages: Array<{ customer: string }> }
    expect(enLast.packages.map((p) => p.customer)).toContain('Demo Customer 01')
    setCannedLang('fa')
  })

  it('fa audit log: Quota-50 message shows the Persian policy name', async () => {
    renderAt('audit', 'fa')
    await waitFor(() => expect(screen.getByTestId('audit-table')).toBeInTheDocument())
    const table = screen.getByTestId('audit-table')
    expect(table).toHaveTextContent('سیاست سهمیه ۵۰٪ ارزیابی شد')
    expect(table).not.toHaveTextContent('Quota-50')
  })

  it('en audit log: Quota-50 message shows the English policy name', async () => {
    renderAt('audit', 'en')
    await waitFor(() => expect(screen.getByTestId('audit-table')).toBeInTheDocument())
    const table = screen.getByTestId('audit-table')
    expect(table).toHaveTextContent('policy Quota-50 evaluated: 3 matches')
    expect(table).not.toHaveTextContent('سهمیه ۵۰٪')
  })

  it('fa dashboard: high-usage and last-packages widgets show Persian customer names', async () => {
    renderAt('dashboard', 'fa')
    await waitFor(() => expect(screen.getByTestId('high-usage-widget')).toBeInTheDocument())
    const high = screen.getByTestId('high-usage-widget')
    expect(high).toHaveTextContent('مشتری نمایشی ۰۱')
    expect(high).not.toHaveTextContent('demo-customer-01')
    await waitFor(() => expect(screen.getByTestId('last-packages-widget')).toBeInTheDocument())
    const last = screen.getByTestId('last-packages-widget')
    expect(last).toHaveTextContent('مشتری نمایشی ۰۱')
    expect(last).not.toHaveTextContent('Demo Customer 01')
  })

  it('en dashboard: high-usage and last-packages widgets show English customer names', async () => {
    renderAt('dashboard', 'en')
    await waitFor(() => expect(screen.getByTestId('high-usage-widget')).toBeInTheDocument())
    const high = screen.getByTestId('high-usage-widget')
    expect(high).toHaveTextContent('Demo Customer 01')
    expect(high).not.toHaveTextContent('مشتری نمایشی ۰۱')
    await waitFor(() => expect(screen.getByTestId('last-packages-widget')).toBeInTheDocument())
    const last = screen.getByTestId('last-packages-widget')
    expect(last).toHaveTextContent('Demo Customer 01')
    expect(last).not.toHaveTextContent('مشتری نمایشی ۰۱')
  })

  it('switching language fa -> en re-renders the demo data in English', async () => {
    renderAt('customers', 'fa')
    await waitFor(() => expect(screen.getByTestId('customers-table')).toBeInTheDocument())
    expect(screen.getByTestId('customers-table')).toHaveTextContent('مشتری نمایشی ۰۱')
    // Header language menu: switch to English (the mock language is
    // synced synchronously by the context, so the next render already
    // serves English data — no reload, no navigation needed).
    fireEvent.click(screen.getByTestId('language-toggle'))
    await waitFor(() => expect(screen.getByTestId('language-option-en')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('language-option-en'))
    await waitFor(() => expect(screen.getByTestId('customers-table')).toHaveTextContent('Demo Customer 01'))
    expect(screen.getByTestId('customers-table')).not.toHaveTextContent('مشتری نمایشی ۰۱')
  })
})
