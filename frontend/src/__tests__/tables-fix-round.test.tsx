import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { formatDate, formatDateInSystem, formatDateTime, formatDateTimeInSystem } from '../i18n'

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

describe('tables fix round: safe date helpers', () => {
  it('formatDateTime never renders "Invalid Date"', () => {
    expect(formatDateTime('', 'fa')).toBe('—')
    expect(formatDateTime(undefined, 'fa')).toBe('—')
    expect(formatDateTime('not-a-date', 'en')).toBe('—')
    // Gregorian system: the Gregorian year shows, never raw ISO.
    expect(formatDateTimeInSystem('2026-11-24T09:00:00Z', 'gregorian', 'en')).toContain('2026')
    expect(formatDateTimeInSystem('2026-11-24T09:00:00Z', 'gregorian', 'en')).not.toContain('T09:00')
    // Jalali (the default system): the same instant shows converted.
    expect(formatDateTime('2026-11-24T09:00:00Z', 'en')).toContain('Azar')
    expect(formatDateTimeInSystem('2026-11-24T09:00:00Z', 'jalali', 'fa')).toContain('آذر')
  })

  it('formatDate never crashes on a missing value', () => {
    expect(formatDate(null)).toBe('—')
    expect(formatDate(undefined)).toBe('—')
    // A date-time value shows its date part in the chosen system now,
    // not the raw Gregorian slice.
    expect(formatDateInSystem('2026-11-30T10:00:00Z', 'gregorian', 'en')).toBe('30 November 2026')
    expect(formatDate('2026-11-30T10:00:00Z')).toBe('۹ آذر ۱۴۰۵')
    expect(formatDateInSystem('2026-11-30', 'hijri', 'en')).toContain('1448')
  })
})

describe('tables fix round: actions column', () => {
  it('customers action cells carry the actions-cell class (room for two buttons)', async () => {
    await renderWithTable('customers', 'customers-table')
    const cell = screen.getByTestId('customer-edit-1').closest('td')
    expect(cell).not.toBeNull()
    expect(cell as HTMLElement).toHaveClass('actions-cell')
  })

  it('services action cells carry the actions-cell class', async () => {
    await renderWithTable('services', 'services-table')
    const cell = screen.getByTestId('service-edit-1').closest('td')
    expect(cell).not.toBeNull()
    expect(cell as HTMLElement).toHaveClass('actions-cell')
  })
})

describe('tables fix round: disable confirms name their target', () => {
  it('nfsen disable names the first source', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('nfsen-disable'))
    expect(screen.getByTestId('confirm-dialog')).toHaveTextContent('lab-src-01')
  })

  it('policy disable names the first policy', async () => {
    await renderWithTable('policies', 'policies-table')
    fireEvent.click(screen.getByTestId('policy-toggle'))
    expect(screen.getByTestId('confirm-dialog')).toHaveTextContent('سهمیه ۸۰٪')
  })
})

describe('tables fix round: service-group edit feedback', () => {
  it('editing a group shows "updated", not the created message in the error style', async () => {
    await renderWithTable('service-groups', 'groups-table')
    fireEvent.click(screen.getByText('گروه الف'))
    await waitFor(() => expect(screen.getByTestId('group-detail-modal')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('group-edit'))
    await waitFor(() => expect(screen.getByTestId('group-edit-modal')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('group-edit-submit'))
    await waitFor(() => expect(screen.getByTestId('group-updated')).toBeInTheDocument())
    expect(screen.queryByTestId('group-error')).not.toBeInTheDocument()
  })
})

describe('tables fix round: reports export', () => {
  it('the export modal has no dead format dropdown; JSON export still works', async () => {
    renderAuthed('reports')
    await waitFor(() => expect(screen.getByTestId('report-export-open')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('report-export-open'))
    expect(screen.getByTestId('report-export-modal')).toBeInTheDocument()
    expect(screen.queryByTestId('report-format')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('export-json'))
    await waitFor(() => expect(screen.getByTestId('export-result')).toBeInTheDocument())
  })
})

describe('tables fix round: localized times in log tables', () => {
  it('policies table shows Persian labels, not raw API keys', async () => {
    await renderWithTable('policies', 'policies-table')
    const table = screen.getByTestId('policies-table')
    expect(table).toHaveTextContent('سهمیه ۸۰٪')
    expect(table).not.toHaveTextContent('quota_percent_trigger')
    expect(table).not.toHaveTextContent('is_active')
    expect(table.querySelector('thead')).toHaveTextContent('آستانه')
  })

  it('executions table on the action-logs page shows Persian labels and localized time', async () => {
    await renderWithTable('action-logs', 'command-executions-table')
    const table = screen.getByTestId('command-executions-table')
    expect(table).toHaveTextContent('rtr-edge-01')
    expect(table).not.toHaveTextContent('created_at')
    expect(table).not.toHaveTextContent('2026-11-26T09:44:00Z')
    expect(table.querySelector('thead')).toHaveTextContent('زمان')
  })

  it('audit table shows localized times, not raw ISO strings', async () => {
    await renderWithTable('audit', 'audit-table')
    const table = screen.getByTestId('audit-table')
    expect(table).not.toHaveTextContent('2026-11-24T09:00:00Z')
    expect(table).not.toHaveTextContent('T09:00')
  })

  it('notifications table shows translated status and localized time', async () => {
    await renderWithTable('notifications', 'notifications-table')
    const table = screen.getByTestId('notifications-table')
    expect(table).toHaveTextContent('ارسال شد')
    expect(table).not.toHaveTextContent('2026-11-21T10:00:00Z')
  })
})
