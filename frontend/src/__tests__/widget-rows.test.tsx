import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { apiPut } from '../api'
import { mockGet, resetMockRound } from '../mockData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

// Spy on the write calls (the read path stays real: useLiveData reads
// mockGet directly, so list data comes from the mock fallback shapes).
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return {
    ...actual,
    apiPost: vi.fn(async () => ({ data: { status: 'ok' }, source: 'mock' as const })),
    apiPut: vi.fn(async () => ({ data: { status: 'ok' }, source: 'mock' as const })),
    apiDelete: vi.fn(async () => ({ data: { status: 'ok' }, source: 'mock' as const })),
  }
})

beforeEach(() => {
  resetMockRound()
  vi.clearAllMocks()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'demo@autods.local' }))
})

function renderAuthed(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

describe('widget rows (user, 2026-11-30): capped lists + Widget Settings', () => {
  it('settings shows the Widget Settings section with the default 5 rows', async () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('settings-tab-widgets'))
    await waitFor(() => expect(screen.getByTestId('widget-settings-section')).toBeInTheDocument())
    expect(screen.getByTestId('widget-rows-visible')).toHaveValue(5)
  })

  it('saving 4 rows calls PUT /settings/widgets/update with rows_visible 4', async () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('settings-tab-widgets'))
    await waitFor(() => expect(screen.getByTestId('widget-rows-visible')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('widget-rows-visible'), { target: { value: '4' } })
    fireEvent.click(screen.getByTestId('widget-settings-save'))
    await waitFor(() => expect(screen.getByTestId('widget-settings-saved')).toBeInTheDocument())
    expect(apiPut).toHaveBeenCalledWith('/settings/widgets/update', { rows_visible: 4 })
  })

  it('mock widgets endpoint clamps 1..20 and persists the choice to localStorage', () => {
    expect(mockGet('/settings/widgets')).toEqual({ rows_visible: 5 })
    expect(mockGet('/settings/widgets/update', { rows_visible: 4 })).toEqual({ rows_visible: 4 })
    expect(window.localStorage.getItem('autods.widget.rows')).toBe('4')
    expect(mockGet('/settings/widgets')).toEqual({ rows_visible: 4 })
    expect(mockGet('/settings/widgets/update', { rows_visible: 99 })).toEqual({ rows_visible: 20 })
    expect(mockGet('/settings/widgets/update', { rows_visible: 0 })).toEqual({ rows_visible: 1 })
  })

  it('dashboard lists carry the capped-scroll class and reports renders all rows', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('alerts-widget')).toBeInTheDocument())
    for (const id of ['usage-widget', 'alerts-widget', 'service-status-widget', 'reports-widget']) {
      const card = screen.getByTestId(id)
      const list = card.querySelector('.widget-list-scroll')
      expect(list, `${id} has a capped list`).not.toBeNull()
    }
    // Reports no longer slices to 5: every mock row renders, the cap
    // (not the slice) limits what is visible. jsdom has no layout, so
    // no max-height is set here — the pixel proof lives in the
    // Playwright probe, not in this suite.
    const reportRows = screen.getByTestId('reports-widget').querySelectorAll('li')
    expect(reportRows.length).toBeGreaterThan(5)
    const seriesRows = screen.getByTestId('series-list').querySelectorAll('li')
    expect(seriesRows.length).toBe(14)
    expect(screen.getByTestId('series-list').classList.contains('widget-list-scroll')).toBe(true)
  })
})
