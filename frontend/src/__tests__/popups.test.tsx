import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'

// Same live stub as the other suites (see ./live-stub.ts).
vi.mock('../live/useLiveData', () => import('./live-stub'))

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

/** Click the table row containing the given text (DataTable rows open
 * a detail popup when clicked). */
function clickRowWith(text: string, scope?: HTMLElement) {
  const cell = scope ? within(scope).getByText(text) : screen.getByText(text)
  const row = cell.closest('tr')
  expect(row).not.toBeNull()
  fireEvent.click(row as HTMLElement)
}

describe('service edit popup', () => {
  it('opens from the services edit button and shows package, quota and status', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('service-edit-1'))
    const modal = screen.getByTestId('service-edit-modal')
    expect(modal).toHaveTextContent('ADS-SRV-2026-000001')
    // Package/customer are form inputs — assert their values, not text.
    expect(screen.getByTestId('service-edit-package')).toHaveValue('DS-PRO-256')
    expect(screen.getByTestId('service-edit-customer')).toHaveValue('demo-customer-01')
  })

  it('opens from a row click and closes with the × button', async () => {
    await renderWithTable('services', 'services-table')
    clickRowWith('ADS-SRV-2026-000002')
    expect(screen.getByTestId('service-edit-modal')).toHaveTextContent('ADS-SRV-2026-000002')
    fireEvent.click(screen.getByTestId('modal-close'))
    expect(screen.queryByTestId('service-edit-modal')).not.toBeInTheDocument()
  })

  it('closes with Escape', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('service-edit-1'))
    expect(screen.getByTestId('service-edit-modal')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('service-edit-modal')).not.toBeInTheDocument()
  })

  it('closes with a backdrop click', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('service-edit-1'))
    expect(screen.getByTestId('service-edit-modal')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('modal-backdrop'))
    expect(screen.queryByTestId('service-edit-modal')).not.toBeInTheDocument()
  })

  it('opens the services page from the dashboard service-status widget group', async () => {
    // Widgets round: the widget groups services by status; a group row
    // navigates to the services page (no per-service detail modal).
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('service-status-widget')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('service-status-group-active'))
    await waitFor(() => expect(screen.getByTestId('services-table')).toBeInTheDocument())
  })

  it('opens the services page from the dashboard high-usage row', async () => {
    await renderWithTable('dashboard', 'high-usage-table')
    clickRowWith('ADS-SRV-2026-000001', screen.getByTestId('high-usage-table'))
    await waitFor(() => expect(screen.getByTestId('services-table')).toBeInTheDocument())
  })

  it('offers no link to the removed service-detail page from the popup', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('service-edit-1'))
    expect(screen.queryByTestId('service-modal-full-page')).not.toBeInTheDocument()
  })
})

describe('alert popups', () => {
  it('opens an alert detail popup from the topbar bell panel', async () => {
    // Widgets round: the dashboard alerts widget and the summary alerts
    // card are gone; alerts live in the topbar bell.
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('notifications-bell'))
    await waitFor(() => expect(screen.getByTestId('notif-panel')).toBeInTheDocument())
    fireEvent.click(screen.getAllByTestId('notif-item')[0])
    expect(screen.getByTestId('alert-detail-modal')).toHaveTextContent('ADS-SRV-2026-000003')
    fireEvent.click(screen.getByTestId('modal-close'))
    expect(screen.queryByTestId('alert-detail-modal')).not.toBeInTheDocument()
  })

  it('opens an alert detail popup from the topbar bell', async () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('notifications-bell'))
    fireEvent.click(screen.getAllByTestId('notif-item')[0])
    expect(screen.getByTestId('alert-detail-modal')).toBeInTheDocument()
    expect(screen.queryByTestId('notif-panel')).not.toBeInTheDocument()
  })
})

describe('confirm dialogs for destructive actions', () => {
  it('policy disable asks for confirmation; cancel aborts, confirm disables', async () => {
    await renderWithTable('policies', 'policies-table')
    fireEvent.click(screen.getByTestId('policy-toggle'))
    expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'))
    expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument()
    expect(screen.queryByTestId('policy-disabled')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('policy-toggle'))
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('policy-disabled')).toBeInTheDocument())
  })

  it('nfsen disable asks for confirmation first', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('nfsen-disable'))
    expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument())
  })
})

describe('create form popup (nfsen source)', () => {
  it('opens the add-source form popup and creates on submit', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('nfsen-add'))
    expect(screen.getByTestId('nfsen-add-modal')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('nfsen-add-name'), { target: { value: 'lab-src-99' } })
    fireEvent.change(screen.getByTestId('nfsen-add-server-address'), { target: { value: '10.200.0.99:9995' } })
    // SSH credentials are required on create (user 2026-12-08).
    fireEvent.change(screen.getByTestId('nfsen-add-ssh-username'), { target: { value: 'nfsen' } })
    fireEvent.change(screen.getByTestId('nfsen-add-ssh-password'), { target: { value: 'hunter2' } })
    fireEvent.click(screen.getByTestId('nfsen-add-submit'))
    await waitFor(() => expect(screen.getByTestId('nfsen-created')).toBeInTheDocument())
    expect(screen.queryByTestId('nfsen-add-modal')).not.toBeInTheDocument()
  })
})

describe('dry-run result popup', () => {
  it('shows the dry-run output in a popup', async () => {
    renderAuthed('templates')
    // Select a shell first — the toolbar dry-run runs the selection.
    fireEvent.click(screen.getByText('AUTODS-THROTTLE'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('template-edit-modal')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('template-dry-run'))
    await waitFor(() => expect(screen.getByTestId('dry-run-result')).toBeInTheDocument())
    expect(screen.getByTestId('dry-run-result')).toHaveTextContent('mock')
    expect(screen.getByTestId('dry-run-modal')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('dry-run-modal')).not.toBeInTheDocument()
  })
})

describe('row detail popups', () => {
  it('opens a device edit popup from the devices table', async () => {
    await renderWithTable('devices', 'devices-table')
    clickRowWith('srv-01')
    const modal = screen.getByTestId('device-edit-modal')
    expect(modal).toHaveTextContent('srv-01')
    // Hostname/address are form inputs — assert their values, not text.
    expect(screen.getByTestId('device-edit-hostname')).toHaveValue('srv-01')
    expect(screen.getByTestId('device-edit-address')).toHaveValue('10.200.0.11')
  })

  it('opens an admin detail popup from the admins table', async () => {
    await renderWithTable('admins', 'admins-table')
    clickRowWith('ops')
    expect(screen.getByTestId('row-detail-modal')).toHaveTextContent('اپراتور')
  })

  it('opens a notification detail popup from the sent-log table', async () => {
    await renderWithTable('notifications', 'notifications-table')
    const table = screen.getByTestId('notifications-table')
    const cell = within(table).getAllByText('ADS-SRV-2026-000003')[0]
    fireEvent.click(cell.closest('tr') as HTMLElement)
    expect(screen.getByTestId('row-detail-modal')).toHaveTextContent('customer03@example.test')
  })

  it('opens an audit log detail popup', async () => {
    await renderWithTable('audit', 'audit-table')
    clickRowWith('تغییر وضعیت سیاست')
    expect(screen.getByTestId('row-detail-modal')).toHaveTextContent('سهمیه ۸۰٪')
  })

  it('opens a system log detail popup from the merged activity history', async () => {
    await renderWithTable('audit', 'audit-table')
    clickRowWith('جمع‌آوری مصرف به پایان رسید')
    expect(screen.getByTestId('row-detail-modal')).toHaveTextContent('جمع‌آوری مصرف به پایان رسید')
  })

  it('opens a template edit popup', async () => {
    await renderWithTable('templates', 'templates-table')
    // Template names also appear in the execution log below — scope the
    // click to the templates table.
    const table = screen.getByTestId('templates-table')
    const cell = within(table).getByText('AUTODS-THROTTLE')
    fireEvent.click(cell.closest('tr') as HTMLElement)
    expect(screen.getByTestId('template-edit-modal')).toHaveTextContent('AUTODS-THROTTLE')
  })

  it('opens a policy detail popup', async () => {
    await renderWithTable('policies', 'policies-table')
    clickRowWith('سهمیه ۸۰٪')
    // Popups round: the raw-row popup and the inline steps/assignments
    // panels merged into ONE policy detail modal.
    expect(screen.getByTestId('policy-detail-modal')).toHaveTextContent('محدودیت')
  })
})

describe('settings save confirmation', () => {
  it('asks for confirmation before saving settings', async () => {
    renderAuthed('settings')
    await waitFor(() => expect(screen.getByTestId('settings-form')).toBeInTheDocument())
    fireEvent.submit(screen.getByTestId('settings-form'))
    expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument()
    expect(screen.queryByTestId('settings-saved')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('settings-saved')).toBeInTheDocument())
  })
})
