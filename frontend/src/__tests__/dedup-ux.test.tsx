import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'
import { apiDelete, apiGet, apiPost, apiPut } from '../api'
import { getLiveCanned, resetLiveCanned } from '../cannedData'
import { cannedGet, resetCannedRound } from '../cannedData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
  resetLiveCanned()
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

/** Click the table row containing the given text. */
function clickRowWith(text: string, scope?: HTMLElement) {
  const cell = scope ? within(scope).getByText(text) : screen.getByText(text)
  const row = cell.closest('tr')
  expect(row).not.toBeNull()
  fireEvent.click(row as HTMLElement)
}

describe('dedup-ux §1: mock merge', () => {
  it('the cannedData module still serves the seeded live feed', () => {
    const summary = getLiveCanned('/usage/summary') as { quota_bytes: number; used_bytes: number }
    expect(summary.quota_bytes).toBe(1024 * 1024 ** 3)
    expect(summary.used_bytes).toBe(329853488332)
  })

  it('the live /services feed merges services created after seeding', () => {
    const before = getLiveCanned('/services') as { services: Array<{ public_id: string }> }
    expect(before.services.length).toBe(6)
    cannedGet('/services', { package: 'DS-MANUAL-32', monthly_quota_gb: 32, customer: '', status: 'active', origin: 'manual' })
    const after = getLiveCanned('/services') as { services: Array<{ public_id: string }> }
    expect(after.services.map((s) => s.public_id)).toContain('ADS-SRV-2026-000007')
  })

  it('manual services are removed by resetCannedRound', () => {
    cannedGet('/services', { package: 'DS-MANUAL-32', monthly_quota_gb: 32, origin: 'manual' })
    expect((cannedGet('/services') as { services: unknown[] }).services.length).toBe(7)
    resetCannedRound()
    expect((cannedGet('/services') as { services: unknown[] }).services.length).toBe(6)
  })

  it('reports export returns scoped rows and a csv body', () => {
    const result = cannedGet('/reports/export?scope=service:ADS-SRV-2026-000001&format=csv') as {
      format: string; rows: Array<{ service: string }>; csv: string
    }
    expect(result.format).toBe('csv')
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0].service).toBe('ADS-SRV-2026-000001')
    expect(result.csv).toContain('ADS-SRV-2026-000001')
  })

  it('sent-log returns actually-sent rows and filters by channel', () => {
    const all = cannedGet('/notifications/sent-log') as { items: Array<{ server: string; owner: string; channel: string; time: string; status: string }> }
    expect(all.items.length).toBeGreaterThan(0)
    for (const item of all.items) {
      expect(item.server).toBeTruthy()
      expect(item.owner).toBeTruthy()
      expect(['email', 'sms']).toContain(item.channel)
      expect(item.time).toBeTruthy()
      expect(['sent', 'failed']).toContain(item.status)
    }
    const sms = cannedGet('/notifications/sent-log?channel=sms') as { items: Array<{ channel: string }> }
    expect(sms.items.length).toBeGreaterThan(0)
    expect(sms.items.every((item) => item.channel === 'sms')).toBe(true)
  })

  it('activity-log merges audit + system logs and filters by type and text', () => {
    const all = cannedGet('/activity-log') as { items: Array<{ type: string }> }
    expect(all.items.some((item) => item.type === 'audit')).toBe(true)
    expect(all.items.some((item) => item.type === 'system')).toBe(true)
    const system = cannedGet('/activity-log?type=system') as { items: Array<{ type: string }> }
    expect(system.items.every((item) => item.type === 'system')).toBe(true)
    const found = cannedGet('/activity-log?q=policy_toggle') as { items: Array<{ action: string }> }
    expect(found.items.length).toBe(1)
    expect(found.items[0].action).toBe('policy_toggle')
  })

  it('manual service CRUD through the mock API', async () => {
    const created = await apiPost<{ service: { id: number; public_id: string; origin: string } }>('/services', {
      package: 'DS-MANUAL-99', monthly_quota_gb: 64, customer: 'demo-customer-01', status: 'active', origin: 'manual',
    })
    expect(created.data.service.origin).toBe('manual')
    const id = created.data.service.id
    const updated = await apiPut<{ service: { package: string } }>(`/services/${id}`, { package: 'DS-MANUAL-100' })
    expect(updated.data.service.package).toBe('DS-MANUAL-100')
    await apiDelete(`/services/${id}`)
    const list = cannedGet('/services') as { services: Array<{ id: number }> }
    expect(list.services.some((s) => s.id === id)).toBe(false)
  })

  it('device CRUD + shells through the mock API', async () => {
    const created = await apiPost<{ device: { id: number; hostname: string } }>('/devices/create', {
      hostname: 'dev-test-01', role: 'router', address: '10.200.0.99', status: 'active',
    })
    const id = created.data.device.id
    const shells = await apiGet<{ shells: Array<{ name: string }> }>(`/devices/${id}/shells`)
    expect(shells.data.shells.length).toBeGreaterThan(0)
    const updated = await apiPut<{ device: { hostname: string } }>(`/devices/${id}`, { hostname: 'dev-test-02' })
    expect(updated.data.device.hostname).toBe('dev-test-02')
    await apiDelete(`/devices/${id}`)
    const list = cannedGet('/devices') as { devices: Array<{ id: number }> }
    expect(list.devices.some((d) => d.id === id)).toBe(false)
  })

  it('nfsen source CRUD + shells through the mock API', async () => {
    const created = await apiPost<{ source: { id: number; name: string } }>('/nfsen-sources/create', {
      name: 'lab-src-99', flow_version: 'v9', collector: '10.200.0.99:9995',
    })
    const id = created.data.source.id
    expect((cannedGet('/nfsen-sources') as { sources: Array<{ id: number }> }).sources.some((s) => s.id === id)).toBe(true)
    const shells = await apiGet<{ shells: Array<{ name: string }> }>(`/nfsen-sources/${id}/shells`)
    expect(shells.data.shells.length).toBeGreaterThan(0)
    await apiPut(`/nfsen-sources/${id}`, { name: 'lab-src-99b' })
    expect((cannedGet('/nfsen-sources') as { sources: Array<{ name: string }> }).sources.some((s) => s.name === 'lab-src-99b')).toBe(true)
    await apiDelete(`/nfsen-sources/${id}`)
    expect((cannedGet('/nfsen-sources') as { sources: Array<{ id: number }> }).sources.some((s) => s.id === id)).toBe(false)
  })

  it('template CRUD + toggle + model/action filter through the mock API', async () => {
    const created = await apiPost<{ template: { id: number; model: string; action: string; enabled: boolean } }>('/command-templates/create', {
      name: 'AUTODS-TEST', model: 'cisco_ios', action: 'throttle', content: 'tc test',
    })
    const id = created.data.template.id
    expect(created.data.template.enabled).toBe(true)
    const filtered = cannedGet('/command-templates?action=suspend') as { templates: Array<{ action: string }> }
    expect(filtered.templates.length).toBe(1)
    expect(filtered.templates[0].action).toBe('suspend')
    const toggled = await apiPost<{ enabled: boolean }>(`/command-templates/${id}/toggle`, {})
    expect(toggled.data.enabled).toBe(false)
    const putBack = await apiPut<{ template: { enabled: boolean } }>(`/command-templates/${id}`, { enabled: true })
    expect(putBack.data.template.enabled).toBe(true)
    await apiDelete(`/command-templates/${id}`)
    expect((cannedGet('/command-templates') as { templates: Array<{ id: number }> }).templates.some((t) => t.id === id)).toBe(false)
  })

  it('policy assignments + effective-action precedence through the mock API', async () => {
    // Service 3 has a seeded service-level assignment (suspend).
    const own = await apiGet<{ level: string; action: string }>(`/services/3/effective-action`)
    expect(own.data.level).toBe('service')
    expect(own.data.action).toBe('suspend')
    // Service 1 inherits گروه الف's default policy سهمیه ۱۰۰٪.
    const group = await apiGet<{ level: string; policy: { name: string } | null }>(`/services/1/effective-action`)
    expect(group.data.level).toBe('group')
    expect(group.data.policy?.name).toBe('سهمیه ۱۰۰٪')
    // A new product-group assignment for policy 1.
    const assigned = await apiPost<{ assignment: { scope: string; scope_id: string } }>('/policies/1/assignments', {
      scope: 'product_group', scope_id: '2', action: 'throttle',
    })
    expect(assigned.data.assignment.scope).toBe('product_group')
    const list = cannedGet('/policies/1/assignments') as { assignments: Array<{ scope: string }> }
    expect(list.assignments.some((a) => a.scope === 'product_group')).toBe(true)
  })
})

describe('dedup-ux §2: dashboard absorbs usage + analyzer', () => {
  it('shows the hourly chart and high-usage table on the dashboard (widgets round)', async () => {
    // Widgets round (user correction 2026-11-30): the analyzer/peak/
    // series blocks are gone — the hourly chart + high-usage table
    // replace them; the usage series itself still lives in the mock.
    await renderWithTable('dashboard', 'high-usage-table')
    expect(screen.getByTestId('hourly-traffic-chart')).toBeInTheDocument()
    expect(screen.getByTestId('high-usage-table')).toHaveTextContent('ADS-SRV-2026-000001')
  })
})

describe('dedup-ux §3: reports list + export', () => {
  it('exports a service-scoped json report', async () => {
    renderAuthed('reports')
    await waitFor(() => expect(screen.getByTestId('reports-table')).toBeInTheDocument())
    // Popups round: the export panel opens as a modal now.
    fireEvent.click(screen.getByTestId('report-export-open'))
    await waitFor(() => expect(screen.getByTestId('report-export-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('report-scope-kind'), { target: { value: 'service' } })
    fireEvent.change(screen.getByTestId('report-scope-id'), { target: { value: 'ADS-SRV-2026-000001' } })
    fireEvent.click(screen.getByTestId('export-json'))
    await waitFor(() => expect(screen.getByTestId('export-result')).toHaveTextContent('mock:json'))
  })
})

describe('dedup-ux §4: notifications sent-log', () => {
  it('lists sent notifications and filters by channel', async () => {
    await renderWithTable('notifications', 'notifications-table')
    const table = screen.getByTestId('notifications-table')
    expect(table).toHaveTextContent('ADS-SRV-2026-000003')
    expect(table).toHaveTextContent('customer03@example.test')
    fireEvent.change(screen.getByTestId('sent-filter-channel'), { target: { value: 'sms' } })
    await waitFor(() => expect(screen.getByTestId('notifications-table')).not.toHaveTextContent('email'))
    expect(screen.getByTestId('notifications-table')).toHaveTextContent('پیامک')
  })

  it('regression (round 17 group B, item 4): channel filter offers telegram + webhook, and filters by them', async () => {
    // The <select> offered only email/sms while CHANNEL_LABEL already
    // mapped all four channels the system supports. The sent log holds
    // no telegram/webhook deliveries yet (the backend logs only
    // email/sms deliveries there), so those filters correctly narrow
    // to the empty state instead of showing unfiltered rows.
    await renderWithTable('notifications', 'notifications-table')
    const select = screen.getByTestId('sent-filter-channel')
    expect(select).toHaveTextContent('تلگرام')
    expect(select).toHaveTextContent('وب‌هوک')
    fireEvent.change(select, { target: { value: 'telegram' } })
    await waitFor(() => expect(screen.getByTestId('notifications-table-empty')).toBeInTheDocument())
    fireEvent.change(select, { target: { value: 'webhook' } })
    await waitFor(() => expect(screen.getByTestId('notifications-table-empty')).toBeInTheDocument())
    fireEvent.change(select, { target: { value: 'email' } })
    await waitFor(() => expect(screen.getByTestId('notifications-table')).toBeInTheDocument())
    expect(screen.getByTestId('notifications-table').querySelectorAll('tbody tr').length).toBe(5)
  })
})

describe('dedup-ux §5: activity history', () => {
  it('shows the new title and filters system entries', async () => {
    await renderWithTable('audit', 'audit-table')
    expect(screen.getAllByText('تاریخچه عملکرد').length).toBeGreaterThan(0)
    fireEvent.change(screen.getByTestId('activity-filter-type'), { target: { value: 'system' } })
    await waitFor(() => expect(screen.getByTestId('audit-table')).toHaveTextContent('جمع‌آوری مصرف به پایان رسید'))
    expect(screen.getByTestId('audit-table')).not.toHaveTextContent('policy_toggle')
  })

  it('filters by text search', async () => {
    await renderWithTable('audit', 'audit-table')
    fireEvent.change(screen.getByTestId('activity-filter-q'), { target: { value: 'policy_toggle' } })
    await waitFor(() => expect(screen.getByTestId('audit-table')).toHaveTextContent('تغییر وضعیت سیاست'))
    expect(screen.getByTestId('audit-table')).not.toHaveTextContent('جمع‌آوری مصرف به پایان رسید')
  })
})

describe('dedup-ux §6: services manual CRUD', () => {
  it('creates a manual service, badges it, edits and deletes it', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('service-manual-create'))
    expect(screen.getByTestId('service-manual-modal')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('service-manual-package'), { target: { value: 'DS-MANUAL-99' } })
    fireEvent.change(screen.getByTestId('service-manual-quota'), { target: { value: '64' } })
    // Customer + router device are dropdowns now (user, 2026-12-01):
    // the customer value is the WHMCS client id, the device the hostname.
    await waitFor(() => expect(screen.getByTestId('service-manual-customer')).toHaveTextContent('مشتری نمایشی ۰۱'))
    fireEvent.change(screen.getByTestId('service-manual-customer'), { target: { value: '810001' } })
    expect(screen.getByTestId('service-manual-customer')).toHaveValue('810001')
    await waitFor(() => expect(screen.getByTestId('service-manual-router')).toHaveTextContent('srv-01'))
    fireEvent.change(screen.getByTestId('service-manual-router'), { target: { value: 'srv-01' } })
    expect(screen.getByTestId('service-manual-router')).toHaveValue('srv-01')
    fireEvent.click(screen.getByTestId('service-manual-submit'))
    await waitFor(() => expect(screen.getByTestId('service-created')).toHaveTextContent('ADS-SRV-2026-000007'))
    expect(screen.getByTestId('services-table')).toHaveTextContent('DS-MANUAL-99')
    expect(screen.getByTestId('service-origin-7')).toHaveTextContent('سرویس دستی')
    expect(screen.getByTestId('service-origin-1')).toHaveTextContent('سرویس WHMCS')
    // Edit it.
    fireEvent.click(screen.getByTestId('service-edit-7'))
    fireEvent.change(screen.getByTestId('service-edit-package'), { target: { value: 'DS-MANUAL-100' } })
    fireEvent.click(screen.getByTestId('service-edit-submit'))
    await waitFor(() => expect(screen.getByTestId('service-notice')).toHaveTextContent('سرویس به‌روز شد'))
    expect(screen.getByTestId('services-table')).toHaveTextContent('DS-MANUAL-100')
    // Delete it (confirm dialog first).
    fireEvent.click(screen.getByTestId('service-delete-7'))
    expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('services-table')).not.toHaveTextContent('DS-MANUAL-100'))
  })
})

describe('dedup-ux §7: devices CRUD + shells', () => {
  it('creates, edits, shows shells for and deletes a device', async () => {
    await renderWithTable('devices', 'devices-table')
    fireEvent.click(screen.getByTestId('device-create'))
    // Role is a dropdown now (user, 2026-12-01): router/switch/
    // firewall/ilo/monitor, defaulting to router.
    expect(screen.getByTestId('device-create-role')).toHaveValue('router')
    fireEvent.change(screen.getByTestId('device-create-role'), { target: { value: 'firewall' } })
    fireEvent.change(screen.getByTestId('device-create-hostname'), { target: { value: 'dev-test-01' } })
    fireEvent.change(screen.getByTestId('device-create-address'), { target: { value: '10.200.0.99' } })
    fireEvent.click(screen.getByTestId('device-create-submit'))
    await waitFor(() => expect(screen.getByTestId('device-notice')).toHaveTextContent('دستگاه ایجاد شد'))
    expect(screen.getByTestId('devices-table')).toHaveTextContent('dev-test-01')
    expect(screen.getByTestId('device-edit-7').closest('tr')).toHaveTextContent('دیوار آتش')
    fireEvent.click(screen.getByTestId('device-shells-7'))
    await waitFor(() => expect(screen.getByTestId('device-shells-modal')).toBeInTheDocument())
    expect(screen.getByTestId('device-shells-content')).toHaveTextContent('AUTODS-THROTTLE')
    fireEvent.click(screen.getByTestId('modal-close'))
    fireEvent.click(screen.getByTestId('device-edit-7'))
    fireEvent.change(screen.getByTestId('device-edit-hostname'), { target: { value: 'dev-test-02' } })
    fireEvent.click(screen.getByTestId('device-edit-submit'))
    await waitFor(() => expect(screen.getByTestId('devices-table')).toHaveTextContent('dev-test-02'))
    fireEvent.click(screen.getByTestId('device-delete-7'))
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('devices-table')).not.toHaveTextContent('dev-test-02'))
  })
})

describe('dedup-ux §8: NfSen servers table (no connection-type column, no source shells)', () => {
  it('shows the servers table and edits/deletes a server (shells live on Devices)', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    const table = screen.getByTestId('nfsen-table')
    expect(table).toHaveTextContent('lab-src-01')
    expect(table).toHaveTextContent('127.0.0.1')
    expect(table).toHaveTextContent('2055')
    // The old combined sources page is gone: no connection-type
    // column and no per-source shells modal on #/nfsen.
    expect(table).not.toHaveTextContent('NetFlow')
    expect(screen.queryByTestId('source-shells-1')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('source-edit-1'))
    fireEvent.change(screen.getByTestId('source-edit-name'), { target: { value: 'lab-src-01-edited' } })
    fireEvent.click(screen.getByTestId('source-edit-submit'))
    await waitFor(() => expect(screen.getByTestId('nfsen-table')).toHaveTextContent('lab-src-01-edited'))
    fireEvent.click(screen.getByTestId('source-delete-3'))
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('nfsen-table')).not.toHaveTextContent('edge-src-01'))
  })
})

describe('dedup-ux §9: templates per model + action', () => {
  it('creates a template and toggles it; one table lists every shell', async () => {
    await renderWithTable('templates', 'templates-table')
    fireEvent.click(screen.getByTestId('template-create'))
    fireEvent.change(screen.getByTestId('template-create-name'), { target: { value: 'AUTODS-TEST' } })
    fireEvent.change(screen.getByTestId('template-create-content'), { target: { value: 'tc test' } })
    fireEvent.click(screen.getByTestId('template-create-submit'))
    await waitFor(() => expect(screen.getByTestId('template-notice')).toHaveTextContent('قالب ایجاد شد'))
    expect(screen.getByTestId('templates-table')).toHaveTextContent('AUTODS-TEST')
    // Toggle the throttle template off: its button flips to enable.
    fireEvent.click(screen.getByTestId('template-toggle-1'))
    await waitFor(() => expect(screen.getByTestId('template-toggle-1')).toHaveTextContent('فعال‌سازی'))
    // Templates redesign (2026-12-02): a single table lists all
    // shells — no model/action filters and no action tabs.
    expect(screen.queryByTestId('template-action-filter')).not.toBeInTheDocument()
    expect(screen.queryByTestId('template-model-filter')).not.toBeInTheDocument()
    expect(screen.queryByTestId('template-action-tab-all')).not.toBeInTheDocument()
    expect(screen.getByTestId('templates-table')).toHaveTextContent('AUTODS-SUSPEND')
    expect(screen.getByTestId('templates-table')).toHaveTextContent('AUTODS-THROTTLE')
  })
})

describe('dedup-ux §10: policy scoping', () => {
  it('shows assignments, adds a product-group one and checks the effective action', async () => {
    await renderWithTable('policies', 'policies-table')
    clickRowWith('سهمیه ۱۰۰٪')
    await waitFor(() => expect(screen.getByTestId('policy-assignments-table')).toBeInTheDocument())
    // Seeded service-level assignment for service 3.
    expect(screen.getByTestId('policy-assignments-table')).toHaveTextContent('تعلیق')
    fireEvent.click(screen.getByTestId('modal-close'))
    // Popups round: closing the policy modal unmounts the assign form —
    // reopen the same policy to continue the assignment flow.
    clickRowWith('سهمیه ۱۰۰٪')
    await waitFor(() => expect(screen.getByTestId('policy-assignments-table')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('assign-scope'), { target: { value: 'product_group' } })
    fireEvent.change(screen.getByTestId('assign-scope-id'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('assign-add'))
    await waitFor(() => expect(screen.getByTestId('assignment-created')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('effective-service-id'), { target: { value: '3' } })
    fireEvent.click(screen.getByTestId('effective-check'))
    await waitFor(() => expect(screen.getByTestId('policy-effective-action')).toHaveTextContent('سرویس'))
    expect(screen.getByTestId('policy-effective-action')).toHaveTextContent('تعلیق')
  })
})
