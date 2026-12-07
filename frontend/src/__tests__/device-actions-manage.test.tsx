import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { resetLiveCanned } from '../cannedData'
import { resetCannedRound } from '../cannedData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
  resetLiveCanned()
})

/** Render a protected route as an authenticated user (token in storage). */
async function renderWithTable(route: string, testId: string) {
  window.localStorage.setItem('autods.token', 'test-token')
  window.location.hash = '#/' + route
  render(<App />)
  await waitFor(() => expect(screen.getByTestId(testId)).toBeInTheDocument())
}

describe('round 3 item 3 clarification — full manage on the device-actions page', () => {
  it('edits a policy: name, action, trigger and linked template version', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-policy-manage-1'))
    expect(screen.getByTestId('device-actions-policy-manage-modal')).toBeInTheDocument()
    // Prefilled from the row.
    expect(screen.getByTestId('device-actions-policy-manage-name') as HTMLInputElement).toHaveValue('سهمیه ۸۰٪')
    expect(screen.getByTestId('device-actions-policy-manage-trigger') as HTMLInputElement).toHaveValue(80)
    fireEvent.change(screen.getByTestId('device-actions-policy-manage-name'), { target: { value: 'Quota-81' } })
    fireEvent.change(screen.getByTestId('device-actions-policy-manage-action'), { target: { value: 'block_internet' } })
    fireEvent.change(screen.getByTestId('device-actions-policy-manage-trigger'), { target: { value: '81' } })
    fireEvent.change(screen.getByTestId('device-actions-policy-manage-template-version'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('device-actions-policy-manage-submit'))
    await waitFor(() => expect(screen.getByTestId('device-actions-table')).toHaveTextContent('Quota-81'))
    expect(screen.getByTestId('device-actions-table')).toHaveTextContent('قطع اینترنت')
    expect(screen.getByTestId('device-actions-table')).toHaveTextContent('81%')
    expect(screen.getByTestId('device-actions-table')).not.toHaveTextContent('سهمیه ۸۰٪')
    expect(screen.getByTestId('device-actions-notice')).toBeInTheDocument()
  })

  it('toggles a policy off and back on from its manage modal', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-policy-manage-1'))
    const checkbox = screen.getByTestId('device-actions-policy-manage-active') as HTMLInputElement
    expect(checkbox).toBeChecked()
    fireEvent.click(screen.getByTestId('device-actions-policy-manage-toggle'))
    await waitFor(() => expect(
      screen.getByTestId('device-actions-policy-manage-active') as HTMLInputElement,
    ).not.toBeChecked())
    // Toggling twice flips back — the modal must not reuse the stale row.
    fireEvent.click(screen.getByTestId('device-actions-policy-manage-toggle'))
    await waitFor(() => expect(
      screen.getByTestId('device-actions-policy-manage-active') as HTMLInputElement,
    ).toBeChecked())
    // The list reflects the final state (still active).
    fireEvent.click(screen.getByTestId('device-actions-policy-manage-submit'))
    await waitFor(() => expect(screen.getByTestId('device-actions-table')).toHaveTextContent('سهمیه ۸۰٪'))
  })

  it('deletes a policy only after confirming, and the confirm names it', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-policy-manage-2'))
    fireEvent.click(screen.getByTestId('device-actions-policy-manage-delete'))
    expect(screen.getByTestId('confirm-dialog')).toHaveTextContent('سهمیه ۹۵٪')
    // Cancel keeps the row.
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'))
    expect(screen.getByTestId('device-actions-table')).toHaveTextContent('سهمیه ۹۵٪')
    fireEvent.click(screen.getByTestId('device-actions-policy-manage-delete'))
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('device-actions-table')).not.toHaveTextContent('سهمیه ۹۵٪'))
    expect(screen.getByTestId('device-actions-tab-policies')).toHaveTextContent('· 3')
    expect(screen.getByTestId('device-actions-notice')).toBeInTheDocument()
  })

  it('edits a template: shell content and variables', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-tab-templates'))
    fireEvent.click(screen.getByTestId('device-actions-template-manage-1'))
    expect(screen.getByTestId('device-actions-template-manage-modal')).toBeInTheDocument()
    expect(screen.getByTestId('device-actions-template-manage-content') as HTMLTextAreaElement)
      .toHaveValue('tc class change dev {iface} parent 1: classid 1:10 htb rate 10mbit ceil 10mbit # service {service_id}')
    expect(screen.getByTestId('device-actions-template-manage-variables') as HTMLInputElement)
      .toHaveValue('service_id, quota_bytes')
    fireEvent.change(screen.getByTestId('device-actions-template-manage-content'), { target: { value: 'tc class updated' } })
    fireEvent.change(screen.getByTestId('device-actions-template-manage-variables'), { target: { value: 'interface, rate_bps' } })
    fireEvent.click(screen.getByTestId('device-actions-template-manage-submit'))
    await waitFor(() => expect(screen.getByTestId('device-actions-notice')).toBeInTheDocument())
    // Reopening shows the saved content and variables.
    fireEvent.click(screen.getByTestId('device-actions-template-manage-1'))
    expect(screen.getByTestId('device-actions-template-manage-content') as HTMLTextAreaElement)
      .toHaveValue('tc class updated')
    expect(screen.getByTestId('device-actions-template-manage-variables') as HTMLInputElement)
      .toHaveValue('interface, rate_bps')
  })

  it('toggles a template on from its manage modal', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-tab-templates'))
    fireEvent.click(screen.getByTestId('device-actions-template-manage-4'))
    expect(screen.getByTestId('device-actions-template-manage-active') as HTMLInputElement).not.toBeChecked()
    fireEvent.click(screen.getByTestId('device-actions-template-manage-toggle'))
    await waitFor(() => expect(
      screen.getByTestId('device-actions-template-manage-active') as HTMLInputElement,
    ).toBeChecked())
  })

  it('deletes a template only after confirming', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-tab-templates'))
    fireEvent.click(screen.getByTestId('device-actions-template-manage-3'))
    fireEvent.click(screen.getByTestId('device-actions-template-manage-delete'))
    expect(screen.getByTestId('confirm-dialog')).toHaveTextContent('AUTODS-RESUME')
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('device-actions-templates')).not.toHaveTextContent('AUTODS-RESUME'))
    expect(screen.getByTestId('device-actions-tab-templates')).toHaveTextContent('· 3')
  })
})

describe('round 3 item 3 clarification — CRUD on the standalone pages', () => {
  it('edits a policy on the policies page', async () => {
    await renderWithTable('policies', 'policies-table')
    fireEvent.click(screen.getByTestId('policy-edit-1'))
    expect(screen.getByTestId('policy-edit-modal')).toBeInTheDocument()
    expect(screen.getByTestId('policy-edit-name') as HTMLInputElement).toHaveValue('سهمیه ۸۰٪')
    fireEvent.change(screen.getByTestId('policy-edit-name'), { target: { value: 'Quota-80-edited' } })
    fireEvent.change(screen.getByTestId('policy-edit-trigger'), { target: { value: '85' } })
    fireEvent.click(screen.getByTestId('policy-edit-submit'))
    await waitFor(() => expect(screen.getByTestId('policies-table')).toHaveTextContent('Quota-80-edited'))
    expect(screen.getByTestId('policies-table')).toHaveTextContent('85%')
  })

  it('deletes a policy on the policies page after confirming', async () => {
    await renderWithTable('policies', 'policies-table')
    fireEvent.click(screen.getByTestId('policy-delete-2'))
    expect(screen.getByTestId('confirm-dialog')).toHaveTextContent('سهمیه ۹۵٪')
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'))
    expect(screen.getByTestId('policies-table')).toHaveTextContent('سهمیه ۹۵٪')
    fireEvent.click(screen.getByTestId('policy-delete-2'))
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('policies-table')).not.toHaveTextContent('سهمیه ۹۵٪'))
  })

  it('toggles a policy on the policies page', async () => {
    await renderWithTable('policies', 'policies-table')
    // پنجرهٔ شبانه starts inactive, so its row button offers enable;
    // after toggling it must offer disable instead (language-agnostic:
    // the label itself changes).
    const before = screen.getByTestId('policy-toggle-4').textContent
    fireEvent.click(screen.getByTestId('policy-toggle-4'))
    await waitFor(() => expect(screen.getByTestId('policy-toggle-4').textContent).not.toBe(before))
    // The stored state flipped: reopening the edit form shows active.
    fireEvent.click(screen.getByTestId('policy-edit-4'))
    expect(screen.getByTestId('policy-edit-active') as HTMLInputElement).toBeChecked()
  })

  it('edits a template variables on the templates page', async () => {
    await renderWithTable('templates', 'templates-table')
    fireEvent.click(screen.getByTestId('template-edit-1'))
    expect(screen.getByTestId('template-edit-modal')).toBeInTheDocument()
    expect(screen.getByTestId('template-edit-variables') as HTMLInputElement)
      .toHaveValue('service_id, quota_bytes')
    fireEvent.change(screen.getByTestId('template-edit-variables'), { target: { value: 'interface, vlan_id' } })
    fireEvent.click(screen.getByTestId('template-edit-submit'))
    await waitFor(() => expect(screen.getByTestId('template-notice')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('template-edit-1'))
    expect(screen.getByTestId('template-edit-variables') as HTMLInputElement)
      .toHaveValue('interface, vlan_id')
  })
})
