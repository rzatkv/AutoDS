import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { cannedGet, resetCannedRound, resetCannedWidgetsRound, setCannedCurrentMe } from '../cannedData'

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

function openSettingsTab(tab: string, sectionId: string) {
  renderAuthed('settings')
  fireEvent.click(screen.getByTestId(`settings-tab-${tab}`))
  return waitFor(() => expect(screen.getByTestId(sectionId)).toBeInTheDocument())
}

describe('round 3 item 9: admins CRUD with permissions', () => {
  it('super_admin sees the create button and creates an admin', async () => {
    renderAuthed('admins')
    await waitFor(() => expect(screen.getByTestId('admins-table')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('admin-add'))
    await waitFor(() => expect(screen.getByTestId('admin-form-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('admin-username'), { target: { value: 'newop' } })
    fireEvent.change(screen.getByTestId('admin-email'), { target: { value: 'newop@autods.local' } })
    fireEvent.change(screen.getByTestId('admin-full-name'), { target: { value: 'New Op' } })
    fireEvent.change(screen.getByTestId('admin-password'), { target: { value: 'Long-Enough-99' } })
    fireEvent.click(screen.getByTestId('admin-role-operator'))
    fireEvent.click(screen.getByTestId('admin-form-submit'))
    await waitFor(() => expect(screen.getByTestId('admins-notice')).toHaveTextContent('مدیر ایجاد شد'))
    expect(screen.getByTestId('admins-table')).toHaveTextContent('newop')
  })

  it('edits an admin in demo mode', async () => {
    renderAuthed('admins')
    await waitFor(() => expect(screen.getByTestId('admins-table')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('admin-edit-2'))
    await waitFor(() => expect(screen.getByTestId('admin-form-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('admin-full-name'), { target: { value: 'Ops Two' } })
    fireEvent.click(screen.getByTestId('admin-form-submit'))
    await waitFor(() => expect(screen.getByTestId('admins-notice')).toHaveTextContent('مدیر به‌روز شد'))
    const admins = (cannedGet('/admins') as { admins: Array<{ id: number; full_name: string }> }).admins
    expect(admins.find((a) => a.id === 2)?.full_name).toBe('Ops Two')
  })

  it('deletes an admin in demo mode after confirmation', async () => {
    renderAuthed('admins')
    await waitFor(() => expect(screen.getByTestId('admins-table')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('admin-delete-5'))
    await waitFor(() => expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('admins-notice')).toHaveTextContent('مدیر حذف شد'))
    expect(screen.getByTestId('admins-table')).not.toHaveTextContent('auditor')
  })

  it('hides create and disables edit/delete for an admin without the permissions', async () => {
    setCannedCurrentMe(['operator'], [])
    renderAuthed('admins')
    await waitFor(() => expect(screen.getByTestId('admins-table')).toBeInTheDocument())
    expect(screen.queryByTestId('admin-add')).not.toBeInTheDocument()
    expect(screen.getByTestId('admin-edit-2')).toBeDisabled()
    expect(screen.getByTestId('admin-delete-2')).toBeDisabled()
    expect(screen.getByTestId('admin-edit-2').getAttribute('title')).toBe('دسترسی لازم را ندارید')
    // The mock enforces the same gating server-side-style.
    expect(() => cannedGet('/admins/create', {
      username: 'x', email: 'x@autods.test', full_name: 'X',
      password: 'Long-Enough-99', role_codes: [],
    })).toThrow('API 403')
    expect(() => cannedGet('/admins/2', { _method: 'DELETE' })).toThrow('API 403')
    expect(() => cannedGet('/admins/2/update', { full_name: 'X' })).toThrow('API 403')
  })

  it('shows the controls when the granular permissions are granted', async () => {
    setCannedCurrentMe(['operator'], ['admins.create', 'admins.update', 'admins.delete'])
    renderAuthed('admins')
    await waitFor(() => expect(screen.getByTestId('admins-table')).toBeInTheDocument())
    expect(screen.getByTestId('admin-add')).toBeInTheDocument()
    expect(screen.getByTestId('admin-edit-2')).not.toBeDisabled()
    expect(screen.getByTestId('admin-delete-2')).not.toBeDisabled()
  })
})

describe('round 3 item 10: settings API keys modal', () => {
  it('creates a key in the modal and shows the secret once with a copy button', async () => {
    await openSettingsTab('api-keys', 'api-keys-section')
    expect(screen.queryByTestId('api-key-create-modal')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('api-key-create-open'))
    await waitFor(() => expect(screen.getByTestId('api-key-create-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('api-key-name'), { target: { value: 'Round3 key' } })
    fireEvent.click(screen.getByTestId('api-key-scope-usage.read'))
    fireEvent.click(screen.getByTestId('api-key-create-submit'))
    await waitFor(() => expect(screen.getByTestId('api-key-secret')).toBeInTheDocument())
    const secretText = screen.getByTestId('api-key-secret').textContent ?? ''
    expect(secretText).toMatch(/autods_live_/)
    // The modal shows the new key's FULL Key ID too, copyable — the
    // WHMCS module needs the whole ID, not the old 16-char prefix
    // (user, 2026-12-08: a partial ID 401s with "unknown api key").
    const createdId = screen.getByTestId('api-key-created-id')
    expect(createdId.textContent).toMatch(/ak_[0-9a-f]{24}/)
    expect(createdId.textContent).not.toContain('…')
    const createdIdMatch = createdId.textContent?.match(/ak_[0-9a-f]{24}/)?.[0] ?? ''
    expect(screen.getByTestId('api-key-copy-created-id')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('api-key-copy-created-id'))
    await waitFor(() => expect(screen.getByTestId('api-key-copy-created-id')).toHaveTextContent('کپی شد'))
    expect(screen.getByTestId('api-key-copy-secret')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('api-key-copy-secret'))
    await waitFor(() => expect(screen.getByTestId('api-key-copy-secret')).toHaveTextContent('کپی شد'))
    // Closing discards the once-only secret; the list never shows it.
    fireEvent.click(screen.getByTestId('api-key-secret-done'))
    await waitFor(() => expect(screen.queryByTestId('api-key-secret')).not.toBeInTheDocument())
    expect(screen.getByTestId('api-keys-table')).toHaveTextContent('Round3 key')
    expect(screen.getByTestId('api-keys-table').textContent).not.toContain(secretText)
    // ...but the list DOES show the new key's full ID, copyable.
    expect(screen.getByTestId('api-key-id-2')).toHaveTextContent(createdIdMatch)
    expect(screen.getByTestId('api-key-id-2').textContent).not.toContain('…')
  })

  it('shows the FULL key ID in its own column with a copy button (user, 2026-12-08)', async () => {
    await openSettingsTab('api-keys', 'api-keys-section')
    // The demo key's FULL public ID — no 16-char prefix, no ellipsis.
    const cell = screen.getByTestId('api-key-id-1')
    expect(cell).toHaveTextContent('ak_9f2c4a7e1b3d4f6a8c0e2b4d')
    expect(cell.textContent).not.toContain('…')
    expect(cell.textContent).not.toContain('WHMCS')
    expect(screen.getByTestId('api-key-copy-id-1')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('api-key-copy-id-1'))
    await waitFor(() => expect(screen.getByTestId('api-key-copy-id-1')).toHaveTextContent('کپی شد'))
    // ...and the name cell holds only the name, no ID fragment.
    const firstRowName = screen.getByTestId('api-keys-table').querySelector('tbody tr td')
    expect(firstRowName?.textContent).toBe('WHMCS محیط واقعی')
    expect(firstRowName?.textContent).not.toContain('ak_')
    // The list still never shows the full secret.
    expect(screen.getByTestId('api-keys-table').textContent).not.toMatch(/autods_live_[A-Za-z0-9]{16,}/)
  })

  it('revokes a key after confirmation', async () => {
    await openSettingsTab('api-keys', 'api-keys-section')
    fireEvent.click(screen.getByTestId('api-key-revoke-1'))
    await waitFor(() => expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('api-key-notice')).toHaveTextContent('کلید ابطال شد'))
    // Revoking the only key leaves the list empty (empty state, no table).
    expect(screen.getByTestId('api-keys-empty')).toBeInTheDocument()
    expect(screen.queryByTestId('api-keys-table')).not.toBeInTheDocument()
  })

  it('rotates a key and shows the new secret once in the modal', async () => {
    await openSettingsTab('api-keys', 'api-keys-section')
    fireEvent.click(screen.getByTestId('api-key-rotate-1'))
    await waitFor(() => expect(screen.getByTestId('api-key-secret')).toBeInTheDocument())
    expect(screen.getByTestId('api-key-secret')).toHaveTextContent('autods_live_')
    // Rotating mints a NEW key: the modal shows its full ID too.
    expect(screen.getByTestId('api-key-created-id')).toHaveTextContent(/ak_[0-9a-f]{24}/)
    expect(screen.getByTestId('api-key-notice')).toHaveTextContent('کلید چرخش شد')
  })
})
