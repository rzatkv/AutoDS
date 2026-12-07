import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { resetCannedRound, resetCannedWidgetsRound } from '../cannedData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
  resetCannedWidgetsRound()
})

function renderAuthed(route: string) {
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }))
  window.location.hash = '#/' + route
  return render(<App />)
}

describe('GAP 4: separate Roles page', () => {
  it('has a Roles entry in the Management sidebar group and loads the page from it', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('main-nav')).toBeInTheDocument())
    expect(screen.getByTestId('nav-roles')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('nav-roles'))
    await waitFor(() => expect(screen.getByTestId('roles-section')).toBeInTheDocument())
    expect(screen.getByTestId('roles-list')).toBeInTheDocument()
    expect(screen.getByTestId('role-super_admin')).toBeInTheDocument()
    expect(screen.getByTestId('role-operator')).toBeInTheDocument()
    expect(screen.getByTestId('role-viewer')).toBeInTheDocument()
  })

  it('renders the roles route directly', async () => {
    renderAuthed('roles')
    await waitFor(() => expect(screen.getByTestId('roles-list')).toBeInTheDocument())
    expect(screen.getByTestId('role-add')).toBeInTheDocument()
  })

  it('creates a role in demo mode with a permission chip', async () => {
    renderAuthed('roles')
    await waitFor(() => expect(screen.getByTestId('roles-list')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('role-add'))
    await waitFor(() => expect(screen.getByTestId('role-form-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('role-code'), { target: { value: 'support_agent' } })
    fireEvent.change(screen.getByTestId('role-name-en'), { target: { value: 'Support Agent' } })
    fireEvent.change(screen.getByTestId('role-name-fa'), { target: { value: 'پشتیبان' } })
    fireEvent.click(screen.getByTestId('role-perm-services.read'))
    fireEvent.click(screen.getByTestId('role-form-submit'))
    await waitFor(() => expect(screen.getByTestId('roles-notice')).toHaveTextContent('نقش ایجاد شد'))
    expect(screen.getByTestId('role-support_agent')).toBeInTheDocument()
    expect(screen.getByTestId('role-support_agent')).toHaveTextContent('1 دسترسی‌ها')
  })

  it('creates then edits the created role in demo mode (regression: fake Date.now() id broke the edit)', async () => {
    renderAuthed('roles')
    await waitFor(() => expect(screen.getByTestId('roles-list')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('role-add'))
    await waitFor(() => expect(screen.getByTestId('role-form-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('role-code'), { target: { value: 'fresh_agent' } })
    fireEvent.change(screen.getByTestId('role-name-en'), { target: { value: 'Fresh Agent' } })
    fireEvent.change(screen.getByTestId('role-name-fa'), { target: { value: 'تازه' } })
    fireEvent.click(screen.getByTestId('role-form-submit'))
    await waitFor(() => expect(screen.getByTestId('roles-notice')).toHaveTextContent('نقش ایجاد شد'))
    expect(screen.getByTestId('role-fresh_agent')).toBeInTheDocument()
    // Edit the role that was just created: its id must be the server's,
    // otherwise PUT /roles/<id> fails with "role not found" and the
    // modal stays open on the error.
    fireEvent.click(screen.getByTestId('role-edit-fresh_agent'))
    await waitFor(() => expect(screen.getByTestId('role-form-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('role-name-fa'), { target: { value: 'تازه ۲' } })
    fireEvent.click(screen.getByTestId('role-form-submit'))
    await waitFor(() => expect(screen.getByTestId('roles-notice')).toHaveTextContent('نقش به‌روز شد'))
    expect(screen.queryByTestId('role-form-modal')).not.toBeInTheDocument()
    expect(screen.getByTestId('role-fresh_agent')).toHaveTextContent('تازه ۲')
    fireEvent.click(screen.getByTestId('role-delete-fresh_agent'))
    await waitFor(() => expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('roles-notice')).toHaveTextContent('نقش حذف شد'))
    expect(screen.queryByTestId('role-fresh_agent')).not.toBeInTheDocument()
  })

  it('edits a role in demo mode', async () => {
    renderAuthed('roles')
    await waitFor(() => expect(screen.getByTestId('roles-list')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('role-edit-operator'))
    await waitFor(() => expect(screen.getByTestId('role-form-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('role-name-en'), { target: { value: 'Operator 2' } })
    fireEvent.change(screen.getByTestId('role-name-fa'), { target: { value: 'اپراتور ۲' } })
    fireEvent.click(screen.getByTestId('role-form-submit'))
    await waitFor(() => expect(screen.getByTestId('roles-notice')).toHaveTextContent('نقش به‌روز شد'))
    expect(screen.getByTestId('role-operator')).toHaveTextContent('اپراتور ۲')
  })

  it('deletes a role in demo mode after confirmation', async () => {
    renderAuthed('roles')
    await waitFor(() => expect(screen.getByTestId('roles-list')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('role-delete-viewer'))
    await waitFor(() => expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('roles-notice')).toHaveTextContent('نقش حذف شد'))
    expect(screen.queryByTestId('role-viewer')).not.toBeInTheDocument()
    expect(screen.getByTestId('role-operator')).toBeInTheDocument()
  })

  it('does not offer delete for the default super_admin role', async () => {
    renderAuthed('roles')
    await waitFor(() => expect(screen.getByTestId('roles-list')).toBeInTheDocument())
    expect(screen.getByTestId('role-super_admin')).toBeInTheDocument()
    expect(screen.queryByTestId('role-delete-super_admin')).not.toBeInTheDocument()
    expect(screen.getByTestId('role-delete-operator')).toBeInTheDocument()
  })

  it('Admins page still works and no longer carries the roles section', async () => {
    renderAuthed('admins')
    await waitFor(() => expect(screen.getByTestId('admins-table')).toBeInTheDocument())
    expect(screen.queryByTestId('roles-section')).not.toBeInTheDocument()
    expect(screen.queryByTestId('role-add')).not.toBeInTheDocument()
  })
})

describe('GAP 6: Actions list page is functional', () => {
  it('has manage buttons that navigate to device shells and templates', async () => {
    renderAuthed('device-actions')
    await waitFor(() => expect(screen.getByTestId('device-actions-table')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('device-actions-manage-shells'))
    await waitFor(() => expect(screen.getByTestId('devices-table')).toBeInTheDocument())
    window.location.hash = '#/device-actions'
    await waitFor(() => expect(screen.getByTestId('device-actions-table')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('device-actions-manage-templates'))
    await waitFor(() => expect(screen.getByTestId('templates-table')).toBeInTheDocument())
  })

  it('per-row manage buttons open full management modals for policies and templates', async () => {
    // Round 3 item 3 clarification: the manage buttons no longer
    // navigate away — they open the full management modal (edit every
    // field, enable/disable, delete with confirm) in place.
    renderAuthed('device-actions')
    await waitFor(() => expect(screen.getByTestId('device-actions-table')).toBeInTheDocument())
    expect(screen.getByTestId('device-actions-policy-manage-1')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('device-actions-policy-manage-1'))
    await waitFor(() => expect(screen.getByTestId('device-actions-policy-manage-modal')).toBeInTheDocument())
    expect(screen.getByTestId('device-actions-policy-manage-name')).toBeInTheDocument()
    expect(screen.getByTestId('device-actions-policy-manage-toggle')).toBeInTheDocument()
    expect(screen.getByTestId('device-actions-policy-manage-delete')).toBeInTheDocument()
    window.location.hash = '#/device-actions'
    await waitFor(() => expect(screen.getByTestId('device-actions-table')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('device-actions-tab-templates'))
    await waitFor(() => expect(screen.getByTestId('device-actions-templates')).toBeInTheDocument())
    expect(screen.getByTestId('device-actions-template-manage-1')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('device-actions-template-manage-1'))
    await waitFor(() => expect(screen.getByTestId('device-actions-template-manage-modal')).toBeInTheDocument())
    expect(screen.getByTestId('device-actions-template-manage-content')).toBeInTheDocument()
    expect(screen.getByTestId('device-actions-template-manage-variables')).toBeInTheDocument()
    expect(screen.getByTestId('device-actions-template-manage-toggle')).toBeInTheDocument()
    expect(screen.getByTestId('device-actions-template-manage-delete')).toBeInTheDocument()
  })
})
