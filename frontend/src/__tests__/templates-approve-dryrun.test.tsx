import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { cannedGet, resetCannedRound } from '../cannedData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
})

/** Render a protected route as an authenticated user (token in storage). */
async function renderWithTable(route: string, testId: string) {
  window.localStorage.setItem('autods.token', 'test-token')
  window.location.hash = '#/' + route
  render(<App />)
  await waitFor(() => expect(screen.getByTestId(testId)).toBeInTheDocument())
}

function openEditByName(name: string) {
  fireEvent.click(screen.getByText(name))
  expect(screen.getByTestId('template-edit-modal')).toBeInTheDocument()
}

describe('templates: approve version from the panel (2026-12-02)', () => {
  it('edit popup of a draft shell shows the approve button and its draft status', async () => {
    await renderWithTable('templates', 'templates-table')
    openEditByName('AUTODS-NOTIFY')
    expect(screen.getByTestId('template-edit-version-status')).toHaveTextContent('پیش‌نویس')
    expect(screen.getByTestId('template-edit-approve')).toBeInTheDocument()
    expect(screen.getByTestId('template-edit-approve')).toHaveTextContent('تایید نسخه')
  })

  it('approving a draft sets it approved in the UI and in the mock, and the button goes away', async () => {
    await renderWithTable('templates', 'templates-table')
    openEditByName('AUTODS-NOTIFY')
    fireEvent.click(screen.getByTestId('template-edit-approve'))
    await waitFor(() => expect(screen.getByTestId('template-notice')).toHaveTextContent('نسخه تایید شد'))
    expect(screen.getByTestId('template-edit-version-status')).toHaveTextContent('تاییدشده')
    expect(screen.queryByTestId('template-edit-approve')).not.toBeInTheDocument()
    const { templates } = cannedGet('/command-templates') as {
      templates: Array<{ id: number; status: string }>
    }
    expect(templates.find((t) => t.id === 4)?.status).toBe('approved')
  })

  it('edit popup of an approved shell shows no approve button', async () => {
    await renderWithTable('templates', 'templates-table')
    openEditByName('AUTODS-THROTTLE')
    expect(screen.getByTestId('template-edit-version-status')).toHaveTextContent('تاییدشده')
    expect(screen.queryByTestId('template-edit-approve')).not.toBeInTheDocument()
  })

  it('create popup has no approve button (the version does not exist yet)', async () => {
    await renderWithTable('templates', 'templates-table')
    fireEvent.click(screen.getByTestId('template-create'))
    expect(screen.getByTestId('template-create-modal')).toBeInTheDocument()
    expect(screen.queryByTestId('template-edit-approve')).not.toBeInTheDocument()
    expect(screen.queryByTestId('template-edit-version-status')).not.toBeInTheDocument()
  })

  it('self-approval end to end: the same session creates a draft and approves it', async () => {
    await renderWithTable('templates', 'templates-table')
    fireEvent.click(screen.getByTestId('template-create'))
    fireEvent.change(screen.getByTestId('template-create-name'), { target: { value: 'AUTODS-SELF' } })
    fireEvent.change(screen.getByTestId('template-create-purpose'), { target: { value: 'self approval shell' } })
    fireEvent.change(screen.getByTestId('template-create-variables'), { target: { value: 'service_id' } })
    fireEvent.change(screen.getByTestId('template-create-content'), { target: { value: 'tc class change dev {iface}' } })
    fireEvent.click(screen.getByTestId('template-create-submit'))
    await waitFor(() => expect(screen.getByTestId('template-notice')).toHaveTextContent('قالب ایجاد شد'))
    // The new shell is a draft; the same user approves it.
    openEditByName('AUTODS-SELF')
    expect(screen.getByTestId('template-edit-version-status')).toHaveTextContent('پیش‌نویس')
    fireEvent.click(screen.getByTestId('template-edit-approve'))
    await waitFor(() => expect(screen.getByTestId('template-notice')).toHaveTextContent('نسخه تایید شد'))
    expect(screen.getByTestId('template-edit-version-status')).toHaveTextContent('تاییدشده')
    const { templates } = cannedGet('/command-templates') as {
      templates: Array<{ name: string; status: string }>
    }
    expect(templates.find((t) => t.name === 'AUTODS-SELF')?.status).toBe('approved')
  })
})

describe('templates: dry-run runs the selected shell (2026-12-02)', () => {
  it('toolbar dry-run is disabled with a hint when nothing is selected', async () => {
    await renderWithTable('templates', 'templates-table')
    expect(screen.getByTestId('template-dry-run')).toBeDisabled()
    expect(screen.getByTestId('template-dry-run-hint')).toBeInTheDocument()
    expect(screen.getByTestId('template-dry-run-hint')).toHaveTextContent('اول یک شل را انتخاب کنید')
  })

  it('toolbar dry-run runs the selected shell, not template 1', async () => {
    await renderWithTable('templates', 'templates-table')
    fireEvent.click(screen.getByText('AUTODS-SUSPEND'))
    expect(screen.getByTestId('template-edit-modal')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('modal-close'))
    await waitFor(() => expect(screen.queryByTestId('template-edit-modal')).not.toBeInTheDocument())
    fireEvent.click(screen.getByTestId('template-dry-run'))
    await waitFor(() => expect(screen.getByTestId('dry-run-result')).toBeInTheDocument())
    const result = screen.getByTestId('dry-run-result')
    expect(result).toHaveTextContent('AUTODS-SUSPEND')
    expect(result).not.toHaveTextContent('AUTODS-THROTTLE')
  })

  it('edit popup dry-run runs the shell being edited', async () => {
    await renderWithTable('templates', 'templates-table')
    openEditByName('AUTODS-RESUME')
    fireEvent.click(screen.getByTestId('template-edit-dry-run'))
    await waitFor(() => expect(screen.getByTestId('dry-run-result')).toBeInTheDocument())
    expect(screen.getByTestId('dry-run-result')).toHaveTextContent('AUTODS-RESUME')
    // The edit popup is still open underneath the result modal.
    expect(screen.getByTestId('template-edit-modal')).toBeInTheDocument()
  })

  it('mock dry-run simulates the requested template and rejects an unknown one', () => {
    const suspend = cannedGet('/command-templates/2/versions/2/dry-run', {}) as { rendered_text: string }
    expect(suspend.rendered_text).toContain('AUTODS-SUSPEND')
    expect(suspend.rendered_text).toContain('v2')
    expect(suspend.rendered_text).not.toContain('AUTODS-THROTTLE')
    expect(() => cannedGet('/command-templates/999/versions/1/dry-run', {}))
      .toThrow('API 404: template not found')
  })
})
