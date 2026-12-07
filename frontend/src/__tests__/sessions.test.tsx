import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { cannedGet, resetCannedRound, setCannedCurrentMe } from '../cannedData'
import { parseUserAgent } from '../utils/parseUserAgent'
import { fetchAdminSessions, fetchOwnSessions, normalizeSessionList } from '../sessions'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
})

function renderAuthed(route: string, role = 'super_admin') {
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', email: 'canned@autods.local', role }))
  window.location.hash = '#/' + route
  return render(<App />)
}

describe('round 18: User-Agent parser', () => {
  it('parses Windows Chrome / macOS Safari / Android Chrome / Linux Firefox', () => {
    expect(parseUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    )).toEqual({ platform: 'Windows', browser: 'Chrome', deviceLabel: 'Windows • Chrome' })
    expect(parseUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_2) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
    ).deviceLabel).toBe('macOS • Safari')
    expect(parseUserAgent(
      'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    ).deviceLabel).toBe('Android • Chrome')
    expect(parseUserAgent(
      'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
    ).deviceLabel).toBe('Linux • Firefox')
  })

  it('prefers Edge / Opera / Samsung Internet over the embedded Chrome token', () => {
    expect(parseUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    ).browser).toBe('Edge')
    expect(parseUserAgent(
      'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 SamsungBrowser/27.0',
    ).browser).toBe('Samsung Internet')
  })

  it('detects iOS and returns Unknown for empty input', () => {
    expect(parseUserAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
    ).deviceLabel).toBe('iOS • Safari')
    expect(parseUserAgent('')).toEqual({ platform: 'Unknown', browser: 'Unknown', deviceLabel: 'Unknown' })
    expect(parseUserAgent(undefined).deviceLabel).toBe('Unknown')
  })
})

describe('round 18: demo-mock sessions contract', () => {
  it('seeds four own sessions with one current and one location-less', () => {
    const { sessions } = cannedGet('/auth/sessions') as { sessions: Array<Record<string, unknown>> }
    expect(sessions).toHaveLength(4)
    expect(sessions.filter((s) => s.is_current)).toHaveLength(1)
    expect(sessions.find((s) => s.id === 'sess-current')?.device).toBe('Windows • Chrome')
    // The macOS session has no location — the UI must show its IP only.
    expect(sessions.find((s) => s.id === 'sess-mac')?.location).toBeNull()
  })

  it('terminating one own session removes it from the mock state', () => {
    cannedGet('/auth/sessions/sess-android', { _method: 'DELETE' })
    const { sessions } = cannedGet('/auth/sessions') as { sessions: Array<{ id: string }> }
    expect(sessions.map((s) => s.id)).not.toContain('sess-android')
    expect(sessions).toHaveLength(3)
  })

  it('terminate-others keeps only the current session', () => {
    cannedGet('/auth/sessions/terminate-others', {})
    const { sessions } = cannedGet('/auth/sessions') as { sessions: Array<{ id: string; is_current: boolean }> }
    expect(sessions).toHaveLength(1)
    expect(sessions[0].is_current).toBe(true)
  })

  it('admin list seeds six sessions across five users and ?user= filters', () => {
    const all = cannedGet('/auth/sessions/admin') as { sessions: Array<{ user: { username: string } }> }
    expect(all.sessions).toHaveLength(6)
    expect(new Set(all.sessions.map((s) => s.user.username)).size).toBe(5)
    const ops = cannedGet('/auth/sessions/admin?user=ops') as { sessions: Array<{ id: string }> }
    expect(ops.sessions.map((s) => s.id).sort()).toEqual(['sess-ops-1', 'sess-ops-2'])
    const none = cannedGet('/auth/sessions/admin?user=nope') as { sessions: unknown[] }
    expect(none.sessions).toHaveLength(0)
  })

  it('admin terminate-one and terminate-user remove from the mock state', () => {
    cannedGet('/auth/sessions/admin/sess-viewer-1', { _method: 'DELETE' })
    cannedGet('/auth/sessions/admin/terminate-user', { user_id: 2 })
    const { sessions } = cannedGet('/auth/sessions/admin') as { sessions: Array<{ id: string }> }
    expect(sessions.map((s) => s.id)).not.toContain('sess-viewer-1')
    expect(sessions.map((s) => s.id)).not.toContain('sess-ops-1')
    expect(sessions.map((s) => s.id)).not.toContain('sess-ops-2')
    expect(sessions).toHaveLength(3)
  })

  it('admin mutations reject a non-admin mock-side (server-style)', () => {
    setCannedCurrentMe(['operator'], [])
    expect(() => cannedGet('/auth/sessions/admin/sess-ops-1', { _method: 'DELETE' })).toThrow('API 403')
    expect(() => cannedGet('/auth/sessions/admin/terminate-user', { user_id: 2 })).toThrow('API 403')
  })

  it('normalizeSessionList accepts a bare array, {sessions} and {data}', () => {
    const row = { id: 'x', device: 'Windows • Chrome' }
    expect(normalizeSessionList([row])).toEqual([row])
    expect(normalizeSessionList({ sessions: [row] })).toEqual([row])
    expect(normalizeSessionList({ data: [row] })).toEqual([row])
    expect(normalizeSessionList(null)).toEqual([])
  })

  it('fetch helpers call the contract endpoints', async () => {
    const own = await fetchOwnSessions()
    expect(own).toHaveLength(4)
    const admin = await fetchAdminSessions('ops')
    expect(admin.map((s) => s.id).sort()).toEqual(['sess-ops-1', 'sess-ops-2'])
  })
})

describe('round 18: Profile active-sessions section', () => {
  it('renders the seeded list, marks the current device, shows IP-only where location is null', async () => {
    renderAuthed('profile')
    await waitFor(() => expect(screen.getByTestId('active-sessions-list')).toBeInTheDocument())
    const rows = screen.getAllByTestId('active-session-row')
    expect(rows).toHaveLength(4)
    expect(screen.getByTestId('active-sessions-list')).toHaveTextContent('این دستگاه')
    // macOS row: location null → IP shown, no location text after it.
    const macRow = rows.find((row) => row.textContent?.includes('macOS • Safari'))
    expect(macRow).toBeDefined()
    expect(macRow?.textContent).toContain('91.98.77.10')
    expect(macRow?.textContent).not.toContain('تهران')
    expect(macRow?.textContent).not.toContain('اصفهان')
  })

  it('terminate-one removes the row after confirmation', async () => {
    renderAuthed('profile')
    await waitFor(() => expect(screen.getByTestId('active-sessions-list')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('session-terminate-sess-android'))
    await waitFor(() => expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('active-sessions-notice')).toHaveTextContent('نشست پایان یافت'))
    expect(screen.getAllByTestId('active-session-row')).toHaveLength(3)
    expect(screen.getByTestId('active-sessions-list')).not.toHaveTextContent('Android • Chrome')
  })

  it('terminate-others leaves only the current session', async () => {
    renderAuthed('profile')
    await waitFor(() => expect(screen.getByTestId('active-sessions-list')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('sessions-terminate-others'))
    await waitFor(() => expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('active-sessions-notice')).toHaveTextContent('همه‌ی نشست‌های دیگر پایان یافتند'))
    const rows = screen.getAllByTestId('active-session-row')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent('این دستگاه')
    // Nothing left to terminate → the button is gone.
    expect(screen.queryByTestId('sessions-terminate-others')).not.toBeInTheDocument()
  })

  it('terminating the current session logs the user out', async () => {
    renderAuthed('profile')
    await waitFor(() => expect(screen.getByTestId('active-sessions-list')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('session-terminate-sess-current'))
    await waitFor(() => expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument())
    // The confirm warns this is the current session.
    expect(screen.getByTestId('confirm-dialog')).toHaveTextContent('از حساب خارج می‌شوید')
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('login-page')).toBeInTheDocument())
    expect(window.localStorage.getItem('autods.token')).toBeNull()
  })
})

describe('round 18: admin sessions page', () => {
  it('lists all users sessions and filters by user search', async () => {
    renderAuthed('admin-sessions')
    await waitFor(() => expect(screen.getByTestId('admin-sessions-table')).toBeInTheDocument())
    expect(screen.getAllByTestId('admin-session-row')).toHaveLength(6)
    expect(screen.getByTestId('admin-sessions-table')).toHaveTextContent('ops')
    fireEvent.change(screen.getByTestId('admin-sessions-search'), { target: { value: 'ops' } })
    await waitFor(() => expect(screen.getAllByTestId('admin-session-row')).toHaveLength(2))
    fireEvent.change(screen.getByTestId('admin-sessions-search'), { target: { value: 'nope' } })
    await waitFor(() => expect(screen.getByTestId('admin-sessions-empty')).toBeInTheDocument())
  })

  it('admin terminate-one removes the row after confirmation', async () => {
    renderAuthed('admin-sessions')
    await waitFor(() => expect(screen.getByTestId('admin-sessions-table')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('admin-session-terminate-sess-viewer-1'))
    await waitFor(() => expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('admin-sessions-notice')).toHaveTextContent('نشست پایان یافت'))
    expect(screen.getAllByTestId('admin-session-row')).toHaveLength(5)
    expect(screen.getByTestId('admin-sessions-table')).not.toHaveTextContent('viewer')
  })

  it('admin terminate-user removes all sessions of that user', async () => {
    renderAuthed('admin-sessions')
    await waitFor(() => expect(screen.getByTestId('admin-sessions-table')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('admin-session-terminate-user-sess-ops-1'))
    await waitFor(() => expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('admin-sessions-notice')).toHaveTextContent('همه‌ی نشست‌های کاربر پایان یافتند'))
    expect(screen.getAllByTestId('admin-session-row')).toHaveLength(4)
    expect(screen.getByTestId('admin-sessions-table')).not.toHaveTextContent('ops')
  })

  it('non-admin cannot reach the page and sees no nav link', async () => {
    setCannedCurrentMe(['operator'], [])
    renderAuthed('admin-sessions', 'operator')
    await waitFor(() => expect(screen.getByTestId('admin-sessions-denied')).toBeInTheDocument())
    expect(screen.queryByTestId('admin-sessions-table')).not.toBeInTheDocument()
    expect(screen.queryByTestId('nav-admin-sessions')).not.toBeInTheDocument()
  })

  it('admin sees the nav link', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('nav-admin-sessions')).toBeInTheDocument())
  })
})
