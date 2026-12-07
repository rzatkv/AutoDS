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

describe('actions list tabs round (user, 2026-12-01)', () => {
  it('shows one tab per list with its own table, policies first', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    expect(screen.getByTestId('device-actions-tab-policies')).toHaveTextContent('سیاست‌ها · 4')
    expect(screen.getByTestId('device-actions-tab-templates')).toHaveTextContent('قالب‌های دستور · 4')
    // Only the active tab's table is rendered — no stacked tables.
    expect(screen.getByTestId('device-actions-table')).toBeInTheDocument()
    expect(screen.queryByTestId('device-actions-templates')).not.toBeInTheDocument()
    expect(screen.getByTestId('device-actions-table')).toHaveTextContent('سهمیه ۸۰٪')
  })

  it('switching to the templates tab shows only the templates table', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-tab-templates'))
    await waitFor(() => expect(screen.getByTestId('device-actions-templates')).toBeInTheDocument())
    expect(screen.queryByTestId('device-actions-table')).not.toBeInTheDocument()
    expect(screen.getByTestId('device-actions-templates')).toHaveTextContent('AUTODS-SUSPEND')
    expect(screen.getByTestId('device-actions-templates')).not.toHaveTextContent('سهمیه ۸۰٪')
  })

  it('search filters rows inside the active tab', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.click(screen.getByTestId('device-actions-tab-templates'))
    await waitFor(() => expect(screen.getByTestId('device-actions-templates')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('device-actions-search'), { target: { value: 'AUTODS-NOTIFY' } })
    await waitFor(() => expect(screen.getByTestId('device-actions-templates')).toHaveTextContent('AUTODS-NOTIFY'))
    expect(screen.getByTestId('device-actions-templates')).not.toHaveTextContent('AUTODS-SUSPEND')
    fireEvent.change(screen.getByTestId('device-actions-search'), { target: { value: 'no-such-action' } })
    await waitFor(() => expect(screen.getByTestId('device-actions-empty')).toBeInTheDocument())
  })

  it('action filter narrows the policies tab to one action', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.change(screen.getByTestId('device-actions-filter-action'), { target: { value: 'notify' } })
    await waitFor(() => expect(screen.getByTestId('device-actions-table')).toHaveTextContent('پنجرهٔ شبانه'))
    expect(screen.getByTestId('device-actions-table')).not.toHaveTextContent('سهمیه ۸۰٪')
  })

  it('status filter shows only inactive rows in the active tab', async () => {
    await renderWithTable('device-actions', 'device-actions-table')
    fireEvent.change(screen.getByTestId('device-actions-filter-status'), { target: { value: 'inactive' } })
    await waitFor(() => expect(screen.getByTestId('device-actions-table')).toHaveTextContent('پنجرهٔ شبانه'))
    expect(screen.getByTestId('device-actions-table')).not.toHaveTextContent('سهمیه ۸۰٪')
    // A disabled policy reads غیرفعال now, not معلق.
    expect(screen.getByTestId('device-actions-table')).toHaveTextContent('غیرفعال')
  })
})
