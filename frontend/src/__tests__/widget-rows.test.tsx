import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { apiPut } from '../api'
import { cannedGet, resetCannedRound } from '../cannedData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

// Spy on the write calls (the read path stays real: useLiveData reads
// cannedGet directly, so list data comes from the mock fallback shapes).
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return {
    ...actual,
    apiPost: vi.fn(async () => ({ data: { status: 'ok' }, source: 'canned' as const })),
    apiPut: vi.fn(async () => ({ data: { status: 'ok' }, source: 'canned' as const })),
    apiDelete: vi.fn(async () => ({ data: { status: 'ok' }, source: 'canned' as const })),
  }
})

beforeEach(() => {
  resetCannedRound()
  vi.clearAllMocks()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'canned@autods.local' }))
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
    expect(cannedGet('/settings/widgets')).toEqual({ rows_visible: 5 })
    expect(cannedGet('/settings/widgets/update', { rows_visible: 4 })).toEqual({ rows_visible: 4 })
    expect(window.localStorage.getItem('autods.widget.rows')).toBe('4')
    expect(cannedGet('/settings/widgets')).toEqual({ rows_visible: 4 })
    expect(cannedGet('/settings/widgets/update', { rows_visible: 99 })).toEqual({ rows_visible: 20 })
    expect(cannedGet('/settings/widgets/update', { rows_visible: 0 })).toEqual({ rows_visible: 1 })
  })

  it('dashboard lists carry the capped-scroll class', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('service-status-widget')).toBeInTheDocument())
    for (const id of ['service-status-widget', 'recent-customers-widget', 'high-usage-widget', 'active-devices-widget', 'last-packages-widget']) {
      const card = screen.getByTestId(id)
      const list = card.querySelector('.widget-list-scroll')
      expect(list, `${id} has a capped list`).not.toBeNull()
    }
    // The high-usage table renders all 6 mock services; the cap (not
    // a slice) limits what is visible. jsdom has no layout, so no
    // max-height is set here — the pixel proof lives in the Playwright
    // probe, not in this suite.
    const rows = screen.getByTestId('high-usage-table').querySelectorAll('tbody tr')
    expect(rows.length).toBe(6)
  })
})
