import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { setMockShapes } from './live-shapes'

// Black-page sweep (user, 2026-12-08): the Admins page went black
// because GET /admins returns a bare JSON array while useLiveQuery
// only adapted the {data: [...]} envelope — data.admins was undefined
// and `data.admins.length` crashed React with no error boundary
// anywhere. The Downloads page crashed the same way: GET
// /whmcs/module/logs returns {items: [...]}, the page expects
// {logs: [...]}, and `logs.data.logs.length` was unguarded. The
// purchased-traffic and action-log tables silently showed empty for
// the same {items} mismatch (they guard with ?? []). These tests
// render the pages against the REAL backend shapes, so a shape
// regression can never again pass silently in canned mode (the canned
// layer returns keyed objects for all four paths).
vi.mock('../live/useLiveData', () => import('./live-shapes-stub'))

beforeEach(() => {
  setMockShapes({})
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }))
})

function renderAuthed(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

const ADMINS_BARE_ARRAY = [
  { id: 1, username: 'rzatkv', email: 'rzatkv@icloud.com', full_name: 'Reza Karimi', is_active: true, totp_enabled: false, last_login_at: null, roles: ['super_admin'] },
  { id: 2, username: 'ops2', email: 'ops2@autods.local', full_name: 'Ops Two', is_active: true, totp_enabled: false, last_login_at: null, roles: ['operator'] },
]

describe('black-page sweep: real backend list shapes', () => {
  it('Admins page renders the bare-array /admins response (was: black page)', async () => {
    setMockShapes({ '/admins': ADMINS_BARE_ARRAY })
    renderAuthed('admins')
    await waitFor(() => expect(screen.getByTestId('admins-table')).toBeInTheDocument())
    expect(screen.getByTestId('admins-table')).toHaveTextContent('rzatkv')
    expect(screen.getByTestId('admins-table')).toHaveTextContent('ops2')
  })

  it('Downloads page renders {items} module logs (was: black page)', async () => {
    setMockShapes({
      '/whmcs/module/info': { version: '1.1.6', filename: 'autods-whmcs-module-1.1.6.zip', name: 'AutoDS Traffic WHMCS Module' },
      '/whmcs/module/logs': { items: [
        { id: 1, category: 'purchase', message: 'Traffic purchased for svc-1', created_at: '2026-12-08T10:00:00Z' },
        { id: 2, category: 'error', message: 'Shape failed on router-1', created_at: '2026-12-08T10:05:00Z' },
      ] },
    })
    renderAuthed('downloads')
    await waitFor(() => expect(screen.getByTestId('module-logs-table')).toBeInTheDocument())
    expect(screen.getByTestId('module-logs-table')).toHaveTextContent('Traffic purchased for svc-1')
    expect(screen.getByTestId('module-logs-table')).toHaveTextContent('Shape failed on router-1')
  })

  it('Purchased traffic renders {items} rows instead of an empty table', async () => {
    setMockShapes({
      '/traffic/purchased': { items: [
        { id: 1, package: 'PKG-STD', customer: 'Acme', service_public_id: 'svc-1', purchased_at: '2026-12-08T09:00:00Z', status: 'active' },
      ] },
    })
    renderAuthed('purchased-traffic')
    await waitFor(() => expect(screen.getByTestId('purchased-traffic-table')).toBeInTheDocument())
    expect(screen.getByTestId('purchased-traffic-table')).toHaveTextContent('PKG-STD')
  })

  it('Action logs render {items} rows instead of an empty table', async () => {
    setMockShapes({
      '/actions/log': { items: [
        { id: 1, action: 'shape', device: 'router-1', service: 'svc-1', status: 'ok', created_at: '2026-12-08T09:00:00Z' },
      ] },
      '/command-executions': { executions: [] },
    })
    renderAuthed('action-logs')
    await waitFor(() => expect(screen.getByTestId('action-logs-table')).toBeInTheDocument())
    expect(screen.getByTestId('action-logs-table')).toHaveTextContent('router-1')
  })

  it('useLiveQuery adapts every list shape and never yields undefined', async () => {
    const { useLiveQuery } = await import('../components/widgets')
    function Probe({ path, fallback }: { path: string; fallback: unknown }) {
      const { data } = useLiveQuery(path, fallback)
      return <div data-testid="probe">{JSON.stringify(data)}</div>
    }
    setMockShapes({
      '/probe/bare': [{ id: 1 }, { id: 2 }],
      '/probe/items': { items: [{ id: 3 }] },
      '/probe/envelope': { data: [{ id: 4 }], next_cursor: null },
      '/probe/null-list': { rows: null },
      '/probe/ok': { rows: [{ id: 5 }] },
    })
    const { rerender } = render(<Probe path="/probe/bare" fallback={{ rows: [] }} />)
    expect(screen.getByTestId('probe')).toHaveTextContent(JSON.stringify({ rows: [{ id: 1 }, { id: 2 }] }))
    rerender(<Probe path="/probe/items" fallback={{ rows: [] }} />)
    expect(screen.getByTestId('probe')).toHaveTextContent(JSON.stringify({ rows: [{ id: 3 }] }))
    rerender(<Probe path="/probe/envelope" fallback={{ rows: [] }} />)
    expect(screen.getByTestId('probe')).toHaveTextContent(JSON.stringify({ rows: [{ id: 4 }] }))
    rerender(<Probe path="/probe/null-list" fallback={{ rows: [] }} />)
    expect(screen.getByTestId('probe')).toHaveTextContent(JSON.stringify({ rows: [] }))
    rerender(<Probe path="/probe/ok" fallback={{ rows: [] }} />)
    expect(screen.getByTestId('probe')).toHaveTextContent(JSON.stringify({ rows: [{ id: 5 }] }))
  })

  it('a dead session routes to the login page', async () => {
    setMockShapes({ '/admins': ADMINS_BARE_ARRAY })
    renderAuthed('admins')
    await waitFor(() => expect(screen.getByTestId('admins-table')).toBeInTheDocument())
    window.dispatchEvent(new Event('autods-session-expired'))
    await waitFor(() => expect(screen.getByTestId('login-page')).toBeInTheDocument())
    expect(window.localStorage.getItem('autods.token')).toBeNull()
  })
})

describe('ErrorBoundary (last-resort guard, never the fix itself)', () => {
  function Boom(): never {
    throw new Error('boom')
  }

  it('shows a reload card instead of a black page when a child crashes', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      render(
        <ErrorBoundary lang="fa">
          <Boom />
        </ErrorBoundary>,
      )
    } finally {
      err.mockRestore()
    }
    expect(screen.getByTestId('render-error')).toBeInTheDocument()
    expect(screen.getByTestId('render-error-reload')).toBeInTheDocument()
  })
})
