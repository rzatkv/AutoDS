import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { resetLiveMock } from '../live/liveMock'
import { resetMockRound } from '../mockData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetMockRound()
  resetLiveMock()
})

/** Render a protected route as an authenticated user (token in storage). */
async function renderWithTable(route: string, testId: string) {
  window.localStorage.setItem('autods.token', 'test-token')
  window.location.hash = '#/' + route
  render(<App />)
  await waitFor(() => expect(screen.getByTestId(testId)).toBeInTheDocument())
}

describe('round 3 item 3 — create actions on the device-actions page', () => {
  it('creates a new policy and shows it in the policies list immediately', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-create-policy'))
    expect(screen.getByTestId('device-actions-policy-create-modal')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('device-actions-policy-create-name'), { target: { value: 'Quota-90' } })
    fireEvent.change(screen.getByTestId('device-actions-policy-create-action'), { target: { value: 'block_internet' } })
    fireEvent.change(screen.getByTestId('device-actions-policy-create-trigger'), { target: { value: '90' } })
    fireEvent.click(screen.getByTestId('device-actions-policy-create-submit'))
    await waitFor(() => expect(screen.getByTestId('device-actions-table')).toHaveTextContent('Quota-90'))
    expect(screen.getByTestId('device-actions-table')).toHaveTextContent('block_internet')
    expect(screen.getByTestId('device-actions-table')).toHaveTextContent('90%')
    expect(screen.getByTestId('device-actions-tab-policies')).toHaveTextContent('· 5')
    expect(screen.getByTestId('device-actions-notice')).toBeInTheDocument()
  })

  it('creates a new command template and jumps to its action tab', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-create-template'))
    expect(screen.getByTestId('device-actions-template-create-modal')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('device-actions-template-create-name'), { target: { value: 'AUTODS-NEW' } })
    fireEvent.change(screen.getByTestId('device-actions-template-create-content'), { target: { value: 'tc test' } })
    fireEvent.change(screen.getByTestId('device-actions-template-create-action'), { target: { value: 'suspend' } })
    fireEvent.click(screen.getByTestId('device-actions-template-create-submit'))
    await waitFor(() => expect(screen.getByTestId('device-actions-templates')).toHaveTextContent('AUTODS-NEW'))
    // Creation switches to the templates tab and the created action's tab.
    expect(screen.getByTestId('template-action-tab-suspend')).toHaveClass('active')
    expect(screen.getByTestId('device-actions-templates')).toHaveTextContent('AUTODS-SUSPEND')
    expect(screen.getByTestId('device-actions-templates')).not.toHaveTextContent('AUTODS-THROTTLE')
    expect(screen.getByTestId('device-actions-tab-templates')).toHaveTextContent('· 5')
  })

  it('policy create offers only the backend policy actions', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-create-policy'))
    const select = screen.getByTestId('device-actions-policy-create-action') as HTMLSelectElement
    const values = Array.from(select.options).map((option) => option.value)
    expect(values).toEqual(['throttle', 'block_internet', 'shutdown_interface', 'custom'])
  })
})

describe('round 3 item 8 — command templates tabbed by action', () => {
  it('device-actions templates tab groups templates by action with counts', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-tab-templates'))
    await waitFor(() => expect(screen.getByTestId('device-actions-templates')).toBeInTheDocument())
    expect(screen.getByTestId('template-action-tab-all')).toHaveTextContent('· 4')
    expect(screen.getByTestId('template-action-tab-throttle')).toHaveTextContent('· 1')
    expect(screen.getByTestId('template-action-tab-suspend')).toHaveTextContent('· 1')
    expect(screen.getByTestId('template-action-tab-resume')).toHaveTextContent('· 1')
    expect(screen.getByTestId('template-action-tab-notify')).toHaveTextContent('· 1')
    // All tab shows every template.
    expect(screen.getByTestId('device-actions-templates')).toHaveTextContent('AUTODS-THROTTLE')
    expect(screen.getByTestId('device-actions-templates')).toHaveTextContent('AUTODS-NOTIFY')
    // Switching to one action tab shows only that action's templates.
    fireEvent.click(screen.getByTestId('template-action-tab-suspend'))
    await waitFor(() => expect(screen.getByTestId('device-actions-templates')).toHaveTextContent('AUTODS-SUSPEND'))
    expect(screen.getByTestId('device-actions-templates')).not.toHaveTextContent('AUTODS-THROTTLE')
    expect(screen.getByTestId('device-actions-templates')).not.toHaveTextContent('AUTODS-NOTIFY')
  })

  it('templates page groups templates by action with counts and switching', async () => {
    await renderWithTable('templates', 'templates-table')
    expect(screen.getByTestId('template-action-tab-all')).toHaveTextContent('· 4')
    expect(screen.getByTestId('template-action-tab-throttle')).toHaveTextContent('· 1')
    expect(screen.getByTestId('template-action-tab-notify')).toHaveTextContent('· 1')
    expect(screen.getByTestId('templates-table')).toHaveTextContent('AUTODS-THROTTLE')
    fireEvent.click(screen.getByTestId('template-action-tab-throttle'))
    await waitFor(() => expect(screen.getByTestId('templates-table')).toHaveTextContent('AUTODS-THROTTLE'))
    expect(screen.getByTestId('templates-table')).not.toHaveTextContent('AUTODS-SUSPEND')
    expect(screen.getByTestId('templates-table')).not.toHaveTextContent('AUTODS-NOTIFY')
    // The action filter select drives the same tab state.
    fireEvent.change(screen.getByTestId('template-action-filter'), { target: { value: 'resume' } })
    await waitFor(() => expect(screen.getByTestId('templates-table')).toHaveTextContent('AUTODS-RESUME'))
    expect(screen.getByTestId('templates-table')).not.toHaveTextContent('AUTODS-THROTTLE')
    expect(screen.getByTestId('template-action-tab-resume')).toHaveClass('active')
  })

  it('creating a template on the templates page shows it in the all tab', async () => {
    await renderWithTable('templates', 'templates-table')
    fireEvent.click(screen.getByTestId('template-create'))
    fireEvent.change(screen.getByTestId('template-create-name'), { target: { value: 'AUTODS-RESUME2' } })
    fireEvent.change(screen.getByTestId('template-create-content'), { target: { value: 'tc resume' } })
    fireEvent.change(screen.getByTestId('template-create-action'), { target: { value: 'resume' } })
    fireEvent.click(screen.getByTestId('template-create-submit'))
    await waitFor(() => expect(screen.getByTestId('templates-table')).toHaveTextContent('AUTODS-RESUME2'))
    // Creation lands back on the all tab so the new row is visible at once.
    expect(screen.getByTestId('template-action-tab-all')).toHaveClass('active')
    expect(screen.getByTestId('template-action-tab-resume')).toHaveTextContent('· 2')
  })
})
