// Audit free-text search (round 17 group B, item 3): the search box
// sent `q` straight to the backend, which searches English codes only
// (action / object / message) — so a Persian term for what the fa UI
// displays (e.g. «ورود» for the login action) returned zero rows, and
// an actor name (e.g. "admin") matched nothing either. Persian terms
// now filter client-side against the displayed (translated) text, and
// the backend also matches actor usernames + system levels.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { resetCannedRound } from '../cannedData'

vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
  vi.clearAllMocks()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem(
    'autods.user',
    JSON.stringify({ username: 'demo', role: 'super_admin', email: 'canned@autods.local' }),
  )
})

function rowCount(): number {
  const table = screen.queryByTestId('audit-table')
  if (!table) return 0
  return table.querySelectorAll('tbody tr').length
}

async function openAudit() {
  window.location.hash = '#/audit'
  render(<App />)
  await waitFor(() => expect(screen.getByTestId('audit-table')).toBeInTheDocument())
}

function search(value: string) {
  fireEvent.change(screen.getByTestId('activity-filter-q'), { target: { value } })
}

describe('audit free-text search (round 17 group B, item 3)', () => {
  it('unfiltered shows all 20 mock rows (10 audit + 10 system)', async () => {
    await openAudit()
    expect(rowCount()).toBe(20)
  })

  it('Latin action code still works (q=login finds the 2 login rows)', async () => {
    await openAudit()
    search('login')
    await waitFor(() => expect(rowCount()).toBe(2))
    expect(screen.getByTestId('audit-table').textContent).toMatch(/ورود/)
  })

  it('Persian term finds what the fa UI displays (q=ورود finds the 2 login rows)', async () => {
    await openAudit()
    search('ورود')
    await waitFor(() => expect(rowCount()).toBe(2))
  })

  it('actor name works (q=admin finds the 5 rows by admin)', async () => {
    await openAudit()
    search('admin')
    await waitFor(() => expect(rowCount()).toBe(5))
  })

  it('target text works (q=Quota-80 finds the 1 policy-toggle row)', async () => {
    await openAudit()
    search('Quota-80')
    await waitFor(() => expect(rowCount()).toBe(1))
  })

  it('Persian target text works (q=سهمیه finds the 4 quota rows)', async () => {
    await openAudit()
    search('سهمیه')
    await waitFor(() => expect(rowCount()).toBe(4))
  })

  it('Latin digits match Persian digits in displayed text (q=50 finds the 3 rows showing ۵۰٪)', async () => {
    await openAudit()
    search('50')
    await waitFor(() => expect(rowCount()).toBe(3))
  })

  it('no match shows the empty state', async () => {
    await openAudit()
    search('zzzz-no-such-term')
    await waitFor(() => expect(screen.getByTestId('audit-table-empty')).toBeInTheDocument())
  })
})
