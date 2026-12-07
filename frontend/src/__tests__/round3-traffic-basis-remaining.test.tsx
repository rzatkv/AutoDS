import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { cannedGet, resetCannedRound, resolveCannedTrafficBasis } from '../cannedData'
import { resetLiveCanned } from '../cannedData'

// Round 3, worker B — traffic basis cascade + remaining traffic
// (user, 2026-12-01): basis controls at service / customer /
// service-group / customer-group level, the system-wide default in
// Settings, the resolved basis wherever usage is shown, and the
// purchased / used / remaining block in the service-details popup.
// Same live stub as the other suites.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
  resetLiveCanned()
})

function renderRoute(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

function renderAuthed(route: string) {
  window.localStorage.setItem('autods.token', 'test-token')
  return renderRoute(route)
}

async function renderWithTable(route: string, testId: string) {
  renderAuthed(route)
  await waitFor(() => expect(screen.getByTestId(testId)).toBeInTheDocument())
}

// formatBytes renders Persian digits in fa (the test default lang).
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
function latin(text: string | null): string {
  return (text ?? '').replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d))).replace('٫', '.')
}

type ServiceRow = {
  id: number; public_id: string; quota_direction?: string | null
  traffic_basis?: { basis: string; resolved_from: string; direction: string }
  used_bytes?: number; monthly_quota_bytes?: number; remaining_bytes?: number
}

function servicesFromMock(): ServiceRow[] {
  return (cannedGet('/services') as { services: ServiceRow[] }).services
}

describe('round 3 worker B: traffic basis cascade in the mock', () => {
  it('resolves the basis per service (explicit / customer / group / system default)', () => {
    const services = servicesFromMock()
    const byId = new Map(services.map((s) => [s.id, s]))
    // svc1 'total' -> both, from the service itself.
    expect(byId.get(1)?.traffic_basis).toMatchObject({ basis: 'both', resolved_from: 'service' })
    // svc2 'in' -> download, from the service itself.
    expect(byId.get(2)?.traffic_basis).toMatchObject({ basis: 'download', resolved_from: 'service' })
    // svc3 inherit_customer -> customer 03 is 'both'.
    expect(byId.get(3)?.traffic_basis).toMatchObject({ basis: 'both', resolved_from: 'customer' })
    // svc4 inherit_group but in NO group -> the default (both).
    expect(byId.get(4)?.traffic_basis).toMatchObject({ basis: 'both', resolved_from: 'default' })
    // Inherit-from-group WITH membership: service 1 is in گروه الف ('upload').
    expect(resolveCannedTrafficBasis({
      id: 1, public_id: 'ADS-SRV-2026-000001', status: 'active', package: 'DS-PRO-256',
      monthly_quota_bytes: 1, quota_direction: 'inherit_group',
    })).toMatchObject({ basis: 'upload', resolved_from: 'service_group' })
    // svc5 null -> system default (service group) -> no membership -> default both.
    expect(byId.get(5)?.traffic_basis).toMatchObject({ basis: 'both', resolved_from: 'default' })
    // svc6 'out' -> upload, from the service itself.
    expect(byId.get(6)?.traffic_basis).toMatchObject({ basis: 'upload', resolved_from: 'service' })
  })

  it('remaining is purchased minus used on every mock row', () => {
    for (const service of servicesFromMock()) {
      expect(service.remaining_bytes).toBe(
        Math.max(0, (service.monthly_quota_bytes ?? 0) - (service.used_bytes ?? 0)))
    }
  })
})

describe('round 3 worker B: traffic basis cascade in the UI', () => {
  it('services table shows the resolved basis per service', async () => {
    await renderWithTable('services', 'services-table')
    expect(screen.getByTestId('service-basis-1')).toHaveTextContent('دانلود + آپلود')
    expect(screen.getByTestId('service-basis-2')).toHaveTextContent('دانلود')
    expect(screen.getByTestId('service-basis-3')).toHaveTextContent('دانلود + آپلود')
    expect(screen.getByTestId('service-basis-3')).toHaveAttribute('title', 'تنظیم مشتری')
    // svc4 inherits from its group but belongs to no group -> default both.
    expect(screen.getByTestId('service-basis-4')).toHaveTextContent('دانلود + آپلود')
    expect(screen.getByTestId('service-basis-4')).toHaveAttribute('title', 'پیش‌فرض (دانلود + آپلود)')
    expect(screen.getByTestId('service-basis-5')).toHaveTextContent('دانلود + آپلود')
    expect(screen.getByTestId('service-basis-6')).toHaveTextContent('آپلود')
  })

  it('service edit form saves an explicit basis and the resolved basis updates', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('service-edit-5'))
    await waitFor(() => expect(screen.getByTestId('service-edit-modal')).toBeInTheDocument())
    // svc5 starts on the system default (empty select value).
    expect(screen.getByTestId('service-edit-basis')).toHaveValue('')
    fireEvent.change(screen.getByTestId('service-edit-basis'), { target: { value: 'in' } })
    fireEvent.click(screen.getByTestId('service-edit-submit'))
    await waitFor(() => expect(screen.getByTestId('service-basis-5')).toHaveTextContent('دانلود'))
    const svc5 = servicesFromMock().find((s) => s.id === 5)
    expect(svc5?.quota_direction).toBe('in')
    expect(svc5?.traffic_basis).toMatchObject({ basis: 'download', resolved_from: 'service' })
  })

  it('manual create form defaults to the system default and saves a basis', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('service-manual-create'))
    await waitFor(() => expect(screen.getByTestId('service-manual-modal')).toBeInTheDocument())
    expect(screen.getByTestId('service-manual-basis')).toHaveValue('')
    fireEvent.change(screen.getByTestId('service-manual-customer'), { target: { value: '810001' } })
    fireEvent.change(screen.getByTestId('service-manual-basis'), { target: { value: 'out' } })
    fireEvent.click(screen.getByTestId('service-manual-submit'))
    await waitFor(() => expect(screen.getByTestId('service-created')).toBeInTheDocument())
    const created = servicesFromMock().filter((s) => s.id > 6)
    expect(created.length).toBeGreaterThan(0)
    expect(created[created.length - 1].quota_direction).toBe('out')
    expect(created[created.length - 1].traffic_basis).toMatchObject({ basis: 'upload', resolved_from: 'service' })
  })

  it('service details popup shows purchased, used, remaining and the basis', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('service-edit-1'))
    await waitFor(() => expect(screen.getByTestId('service-edit-modal')).toBeInTheDocument())
    const block = screen.getByTestId('service-remaining-block')
    expect(block).toBeInTheDocument()
    // svc1: purchased 256 GiB, used 80 GiB -> remaining 176 GiB.
    expect(latin(screen.getByTestId('service-remaining-purchased').textContent)).toContain('256.0 GB')
    expect(latin(screen.getByTestId('service-remaining-used').textContent)).toContain('80.0 GB')
    expect(latin(screen.getByTestId('service-remaining-value').textContent)).toContain('176.0 GB')
    expect(screen.getByTestId('service-remaining-basis')).toHaveTextContent('دانلود + آپلود')
    expect(screen.getByTestId('service-remaining-basis')).toHaveTextContent('تنظیم سرویس')
  })

  it('customer edit form saves a traffic basis', async () => {
    await renderWithTable('customers', 'customers-table')
    fireEvent.click(screen.getByTestId('customer-edit-1'))
    await waitFor(() => expect(screen.getByTestId('customer-form-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('customer-form-basis'), { target: { value: 'upload' } })
    fireEvent.click(screen.getByTestId('customer-form-submit'))
    await waitFor(() => expect(screen.getByTestId('customer-basis-1')).toHaveTextContent('آپلود'))
    const customers = (cannedGet('/customers') as { customers: Array<{ id: number; traffic_basis?: string }> }).customers
    expect(customers.find((c) => c.id === 1)?.traffic_basis).toBe('upload')
  })

  it('service-group edit form saves a traffic basis', async () => {
    await renderWithTable('service-groups', 'groups-table')
    fireEvent.click(screen.getByText('گروه الف'))
    await waitFor(() => expect(screen.getByTestId('group-detail-modal')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('group-edit'))
    await waitFor(() => expect(screen.getByTestId('group-edit-modal')).toBeInTheDocument())
    expect(screen.getByTestId('group-edit-basis')).toHaveValue('upload')
    fireEvent.change(screen.getByTestId('group-edit-basis'), { target: { value: 'download' } })
    fireEvent.click(screen.getByTestId('group-edit-submit'))
    await waitFor(() => expect(screen.getByTestId('group-updated')).toBeInTheDocument())
    const groups = (cannedGet('/service-groups') as { groups: Array<{ id: number; traffic_basis?: string }> }).groups
    expect(groups.find((g) => g.id === 1)?.traffic_basis).toBe('download')
  })

  it('customer-group edit form saves a traffic basis', async () => {
    await renderWithTable('customer-groups', 'customer-groups-table')
    fireEvent.click(screen.getByTestId('customer-group-edit-1'))
    await waitFor(() => expect(screen.getByTestId('customer-group-modal')).toBeInTheDocument())
    expect(screen.getByTestId('customer-group-basis')).toHaveValue('download')
    fireEvent.change(screen.getByTestId('customer-group-basis'), { target: { value: 'upload' } })
    fireEvent.click(screen.getByTestId('customer-group-submit'))
    await waitFor(() => expect(screen.getByTestId('customer-group-basis-1')).toHaveTextContent('آپلود'))
    const groups = (cannedGet('/customer-groups') as { groups: Array<{ id: number; traffic_basis?: string }> }).groups
    expect(groups.find((g) => g.id === 1)?.traffic_basis).toBe('upload')
  })

  it('settings sync tab changes the system default basis and the cascade follows', async () => {
    // An earlier test in this file set svc5's basis explicitly; put it
    // back on the system default so this test sees the default resolve.
    cannedGet('/services/5', { quota_direction: null })
    expect(servicesFromMock().find((s) => s.id === 5)?.quota_direction).toBeNull()
    window.localStorage.setItem('autods.token', 'test-token')
    window.location.hash = '#/settings?tab=sync'
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('default-traffic-basis-section')).toBeInTheDocument())
    expect(screen.getByTestId('default-traffic-basis')).toHaveValue('service_group')
    fireEvent.change(screen.getByTestId('default-traffic-basis'), { target: { value: 'download' } })
    fireEvent.click(screen.getByTestId('default-traffic-basis-save'))
    await waitFor(() => expect(screen.getByTestId('default-traffic-basis-saved')).toBeInTheDocument())
    expect((cannedGet('/settings/default-traffic-basis') as { default_traffic_basis: string }).default_traffic_basis)
      .toBe('download')
    // svc5 has no explicit basis: it now resolves from the new default.
    const svc5 = servicesFromMock().find((s) => s.id === 5)
    expect(svc5?.traffic_basis).toMatchObject({ basis: 'download', resolved_from: 'system_default' })
  })
})
