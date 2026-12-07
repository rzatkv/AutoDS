import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

function openCreate() {
  fireEvent.click(screen.getByTestId('template-create'))
  expect(screen.getByTestId('template-create-modal')).toBeInTheDocument()
}

describe('templates redesign (2026-12-02): popup form, four fields in order', () => {
  it('create popup shows name, purpose, variables, then one large shell textarea', async () => {
    await renderWithTable('templates', 'templates-table')
    openCreate()
    const form = screen.getByTestId('template-create-form')
    const fields = ['template-create-name', 'template-create-purpose', 'template-create-variables', 'template-create-content']
    const elements = fields.map((id) => within(form).getByTestId(id))
    for (let i = 1; i < elements.length; i += 1) {
      expect(elements[i - 1].compareDocumentPosition(elements[i])
        & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    // The shell text is ONE LARGE textarea, commands line by line.
    expect(elements[3].tagName).toBe('TEXTAREA')
    expect(Number((elements[3] as HTMLTextAreaElement).rows)).toBeGreaterThanOrEqual(10)
    // No model/action inputs in the popup any more.
    expect(within(form).queryByTestId('template-create-model')).not.toBeInTheDocument()
    expect(within(form).queryByTestId('template-create-action')).not.toBeInTheDocument()
  })

  it('edit popup shows the same four fields in the same order', async () => {
    await renderWithTable('templates', 'templates-table')
    fireEvent.click(screen.getByText('AUTODS-THROTTLE'))
    expect(screen.getByTestId('template-edit-modal')).toBeInTheDocument()
    const form = screen.getByTestId('template-edit-form')
    const fields = ['template-edit-name', 'template-edit-purpose', 'template-edit-variables', 'template-edit-content']
    const elements = fields.map((id) => within(form).getByTestId(id))
    for (let i = 1; i < elements.length; i += 1) {
      expect(elements[i - 1].compareDocumentPosition(elements[i])
        & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(elements[3].tagName).toBe('TEXTAREA')
  })
})

describe('templates redesign: security analysis at confirm, inside the popup', () => {
  it('saving a shell with a forbidden keyword stays in the popup, names it in red, and does not save', async () => {
    await renderWithTable('templates', 'templates-table')
    openCreate()
    fireEvent.change(screen.getByTestId('template-create-name'), { target: { value: 'AUTODS-BAD' } })
    fireEvent.change(screen.getByTestId('template-create-purpose'), { target: { value: 'bad shell' } })
    fireEvent.change(screen.getByTestId('template-create-variables'), { target: { value: 'service_id' } })
    fireEvent.change(screen.getByTestId('template-create-content'), {
      target: { value: 'configure terminal\nreload\nend\nwrite memory' },
    })
    fireEvent.click(screen.getByTestId('template-create-submit'))
    // Popup stays OPEN and nothing is saved.
    await waitFor(() => expect(screen.getByTestId('template-create-security-error')).toBeInTheDocument())
    expect(screen.getByTestId('template-create-modal')).toBeInTheDocument()
    expect(screen.queryByTestId('template-notice')).not.toBeInTheDocument()
    expect(screen.getByTestId('templates-table')).not.toHaveTextContent('AUTODS-BAD')
    // The error names the flagged command and says it cannot be run
    // on the switch.
    const error = screen.getByTestId('template-create-security-error')
    expect(error).toHaveTextContent('reload')
    expect(error).toHaveTextContent('سوئیچ')
    // The flagged command renders in red in the displayed text.
    const preview = screen.getByTestId('template-create-flagged-preview')
    expect(preview).toHaveTextContent('reload')
    const flaggedWord = preview.querySelector('.template-flagged-word')
    expect(flaggedWord).not.toBeNull()
    expect(flaggedWord).toHaveTextContent('reload')
    // The red styling is a real stylesheet rule, not just a class name.
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8')
    expect(css).toMatch(/\.template-flagged-word\s*\{[^}]*color:\s*#dc2626/)
  })

  it('editing a shell to add a forbidden keyword stays open and does not save', async () => {
    await renderWithTable('templates', 'templates-table')
    fireEvent.click(screen.getByText('AUTODS-THROTTLE'))
    fireEvent.change(screen.getByTestId('template-edit-content'), {
      target: { value: 'configure terminal\nformat flash:\nend\nwrite memory' },
    })
    fireEvent.click(screen.getByTestId('template-edit-submit'))
    await waitFor(() => expect(screen.getByTestId('template-edit-security-error')).toBeInTheDocument())
    expect(screen.getByTestId('template-edit-modal')).toBeInTheDocument()
    expect(screen.getByTestId('template-edit-security-error')).toHaveTextContent('format')
    expect(screen.getByTestId('template-edit-flagged-preview').querySelector('.template-flagged-word'))
      .toHaveTextContent('format')
    // Not saved: the stored shell still has its original body.
    const { templates } = cannedGet('/command-templates') as {
      templates: Array<{ id: number; content: string }>
    }
    expect(templates.find((t) => t.id === 1)?.content).toContain('tc class change')
    // Fixing the text clears the error, and the clean save then works.
    fireEvent.change(screen.getByTestId('template-edit-content'), { target: { value: 'tc class change dev {iface}' } })
    expect(screen.queryByTestId('template-edit-security-error')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('template-edit-submit'))
    await waitFor(() => expect(screen.getByTestId('template-notice')).toBeInTheDocument())
    expect(screen.queryByTestId('template-edit-modal')).not.toBeInTheDocument()
  })

  it('saving a clean shell works', async () => {
    await renderWithTable('templates', 'templates-table')
    openCreate()
    fireEvent.change(screen.getByTestId('template-create-name'), { target: { value: 'AUTODS-CLEAN' } })
    fireEvent.change(screen.getByTestId('template-create-purpose'), { target: { value: 'clean shell' } })
    fireEvent.change(screen.getByTestId('template-create-variables'), { target: { value: 'service_id' } })
    fireEvent.change(screen.getByTestId('template-create-content'), { target: { value: 'tc class change dev {iface}' } })
    fireEvent.click(screen.getByTestId('template-create-submit'))
    await waitFor(() => expect(screen.getByTestId('template-notice')).toHaveTextContent('قالب ایجاد شد'))
    expect(screen.queryByTestId('template-create-modal')).not.toBeInTheDocument()
    expect(screen.getByTestId('templates-table')).toHaveTextContent('AUTODS-CLEAN')
  })

  it('dry-run button still works from the single-table page, on the selected shell', async () => {
    await renderWithTable('templates', 'templates-table')
    // Nothing selected yet: the button is disabled and hints at it —
    // it must NOT silently run template 1.
    expect(screen.getByTestId('template-dry-run')).toBeDisabled()
    expect(screen.getByTestId('template-dry-run-hint')).toHaveTextContent('اول یک شل را انتخاب کنید')
    // Select a shell (row click opens its edit popup); closing the
    // popup keeps the selection, and the toolbar dry-run then runs it.
    fireEvent.click(screen.getByText('AUTODS-THROTTLE'))
    expect(screen.getByTestId('template-edit-modal')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('modal-close'))
    await waitFor(() => expect(screen.queryByTestId('template-edit-modal')).not.toBeInTheDocument())
    expect(screen.getByTestId('template-dry-run')).not.toBeDisabled()
    fireEvent.click(screen.getByTestId('template-dry-run'))
    await waitFor(() => expect(screen.getByTestId('dry-run-result')).toBeInTheDocument())
    expect(screen.getByTestId('dry-run-result')).toHaveTextContent('AUTODS-THROTTLE')
  })
})

describe('templates redesign: executions moved to the action-logs page', () => {
  it('action-logs shows the executions list; templates page does not', async () => {
    await renderWithTable('action-logs', 'command-executions-table')
    const table = screen.getByTestId('command-executions-table')
    expect(table).toHaveTextContent('rtr-edge-01')
    expect(table).toHaveTextContent('AUTODS-THROTTLE')
    expect(table).toHaveTextContent('ADS-SRV-2026-000003')
    // The action-logs list is still there too, above the executions.
    expect(screen.getByTestId('action-logs-table')).toBeInTheDocument()
    window.location.hash = '#/templates'
    await waitFor(() => expect(screen.getByTestId('templates-table')).toBeInTheDocument())
    expect(screen.queryByTestId('command-executions-table')).not.toBeInTheDocument()
    expect(screen.queryByTestId('shell-executions-table')).not.toBeInTheDocument()
  })
})

describe('demo mock: forbidden keywords rejected, self-approval allowed', () => {
  it('mock create rejects a forbidden keyword with a 400 naming it', () => {
    expect(() => cannedGet('/command-templates/create', {
      name: 'AUTODS-BAD', body: 'delete vlan 10', variables: ['service_id'],
    })).toThrow('API 400: forbidden keyword in template body: delete')
  })

  it('mock update rejects a forbidden keyword with a 400 naming it', () => {
    expect(() => cannedGet('/command-templates/1/update', {
      body: 'configure terminal\nerase startup-config',
    })).toThrow('API 400: forbidden keyword in template body: erase')
  })

  it('mock approve allows self-approval (no different-admin rejection)', () => {
    const before = (cannedGet('/command-templates') as {
      templates: Array<{ id: number; status: string }>
    }).templates.find((t) => t.id === 4)
    expect(before?.status).toBe('draft')
    const result = cannedGet('/command-templates/4/versions/3/approve', {}) as {
      status: string; template: { status: string }
    }
    expect(result.status).toBe('approved')
    expect(result.template.status).toBe('approved')
  })
})
