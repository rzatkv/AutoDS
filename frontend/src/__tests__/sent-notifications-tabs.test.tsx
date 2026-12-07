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

describe('sent-notifications tabs round (user, 2026-12-01)', () => {
  it('shows one tab per channel with its own table, email first', async () => {
    await renderWithTable('sent-notifications', 'sent-notifications-list')
    await waitFor(() => expect(screen.getByTestId('sent-tab-email')).toBeInTheDocument())
    expect(screen.getByTestId('sent-tab-email')).toHaveTextContent('رایانامه · 5')
    expect(screen.getByTestId('sent-tab-sms')).toHaveTextContent('پیامک · 3')
    // Only the active tab's table is rendered — no stacked tables.
    expect(screen.getByTestId('sent-notifications-table-email')).toBeInTheDocument()
    expect(screen.queryByTestId('sent-notifications-table-sms')).not.toBeInTheDocument()
    expect(screen.getByTestId('sent-notifications-table-email')).toHaveTextContent('ADS-SRV-2026-000003')
  })

  it('switching to the sms tab shows only the sms table', async () => {
    await renderWithTable('sent-notifications', 'sent-notifications-list')
    await waitFor(() => expect(screen.getByTestId('sent-tab-sms')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('sent-tab-sms'))
    await waitFor(() => expect(screen.getByTestId('sent-notifications-table-sms')).toBeInTheDocument())
    expect(screen.queryByTestId('sent-notifications-table-email')).not.toBeInTheDocument()
    expect(screen.getByTestId('sent-notifications-table-sms')).toHaveTextContent('ADS-SRV-2026-000004')
    // customer01/customer02 only ever got email — they must not appear here.
    expect(screen.getByTestId('sent-notifications-table-sms')).not.toHaveTextContent('customer01@example.test')
  })

  it('search filters rows inside the active tab', async () => {
    await renderWithTable('sent-notifications', 'sent-notifications-list')
    await waitFor(() => expect(screen.getByTestId('sent-tab-email')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('sent-search'), { target: { value: 'customer03' } })
    await waitFor(() => expect(screen.getByTestId('sent-notifications-table-email')).toHaveTextContent('ADS-SRV-2026-000003'))
    expect(screen.getByTestId('sent-notifications-table-email')).not.toHaveTextContent('ADS-SRV-2026-000005')
    // A query matching nothing in this tab shows the empty state.
    fireEvent.change(screen.getByTestId('sent-search'), { target: { value: 'no-such-owner' } })
    await waitFor(() => expect(screen.getByTestId('sent-notifications-empty')).toBeInTheDocument())
  })

  it('status filter shows only failed rows in the active tab', async () => {
    await renderWithTable('sent-notifications', 'sent-notifications-list')
    await waitFor(() => expect(screen.getByTestId('sent-tab-email')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('sent-filter-status'), { target: { value: 'failed' } })
    await waitFor(() => expect(screen.getByTestId('sent-notifications-table-email')).toHaveTextContent('ADS-SRV-2026-000004'))
    expect(screen.getByTestId('sent-notifications-table-email')).not.toHaveTextContent('ADS-SRV-2026-000003')
  })

  it('date range narrows rows in the active tab', async () => {
    await renderWithTable('sent-notifications', 'sent-notifications-list')
    await waitFor(() => expect(screen.getByTestId('sent-tab-email')).toBeInTheDocument())
    // The from/to fields are date pickers now (default Jalali): pick
    // the day from the popup grid — typing a raw Gregorian ISO string
    // would be read as a Jalali date.
    const from = screen.getByTestId('sent-filter-from')
    fireEvent.focus(from)
    fireEvent.click(screen.getByTestId('sent-filter-from-day-2026-11-24'))
    await waitFor(() => expect(screen.getByTestId('sent-notifications-table-email')).toHaveTextContent('ADS-SRV-2026-000005'))
    expect(screen.getByTestId('sent-notifications-table-email')).not.toHaveTextContent('ADS-SRV-2026-000003')
    const to = screen.getByTestId('sent-filter-to')
    fireEvent.focus(to)
    fireEvent.click(screen.getByTestId('sent-filter-to-day-2026-11-24'))
    await waitFor(() => expect(screen.getByTestId('sent-notifications-table-email')).not.toHaveTextContent('ADS-SRV-2026-000001'))
    expect(screen.getByTestId('sent-notifications-table-email')).toHaveTextContent('ADS-SRV-2026-000005')
  })
})
