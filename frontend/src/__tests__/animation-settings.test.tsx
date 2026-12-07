// Animation settings REMOVED (user, 2026-12-07 ~12:48): there is no
// animation section in Settings any more — no part toggles, no scope
// radios, no lock note, not even a single accentCycle toggle. The
// accent gradient's slow colour cycle is fixed always-on (see
// accent-cycle.test.tsx); nothing in the frontend reads or writes
// animation parts any more. These tests assert the absence: no
// 'animations' tab, no section, and a stale ?tab=animations link or
// stored tab degrades to the general tab. No accent marks slot
// anywhere — the marks system is gone (user, 2026-12-07).
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { resetCannedRound } from '../cannedData'

vi.mock('../live/useLiveData', () => import('./live-stub'))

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
  vi.clearAllMocks()
  resetCannedRound()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'canned@autods.local' }))
})

function renderAuthed(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

describe('animation settings are gone (user, 2026-12-07)', () => {
  it('the Settings page has no animations tab and no animation section', async () => {
    renderAuthed('settings')
    await waitFor(() => expect(screen.getByTestId('settings-tab-general')).toBeInTheDocument())
    expect(screen.queryByTestId('settings-tab-animations')).toBeNull()
    expect(screen.queryByTestId('animation-settings-section')).toBeNull()
    expect(screen.queryByTestId('animation-scope-global')).toBeNull()
    expect(screen.queryByTestId('animation-scope-per-admin')).toBeNull()
    expect(screen.queryByTestId('animation-global-note')).toBeNull()
    expect(screen.queryByTestId('animation-accent-cycle')).toBeNull()
    expect(document.body.textContent || '').not.toMatch(/تنظیمات انیمیشن/)
  })

  it('a stale ?tab=animations deep link degrades to the general tab', async () => {
    renderAuthed('settings?tab=animations')
    await waitFor(() => expect(screen.getByTestId('settings-tab-general')).toBeInTheDocument())
    expect(screen.queryByTestId('animation-settings-section')).toBeNull()
    expect(window.localStorage.getItem('autods.settings.tab')).not.toBe('animations')
  })

  it('a stale stored animations tab degrades to the general tab', async () => {
    window.localStorage.setItem('autods.settings.tab', 'animations')
    renderAuthed('settings')
    await waitFor(() => expect(screen.getByTestId('settings-tab-general')).toBeInTheDocument())
    expect(screen.queryByTestId('animation-settings-section')).toBeNull()
  })

  it('no accent marks are slotted on render — the marks system is removed', async () => {
    // Stale stored animation keys must not resurrect the marks.
    window.localStorage.setItem('autods.animation.parts', JSON.stringify({
      sway: false, clouds: false, particles: false, precipitation: false,
      aurora: false, celestial: false, accents: false, accentCycle: false,
      loginOrbs: false, loginHero: false,
    }))
    window.localStorage.setItem('autods.animation.scope', 'per_admin')
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    expect(document.querySelectorAll('[data-accent-slot]').length).toBe(0)
    expect(document.documentElement.dataset.season).toBeFalsy()
  })

  it('no animation key is read or written: toggling nothing leaves no animation localStorage keys', async () => {
    renderAuthed('settings')
    await waitFor(() => expect(screen.getByTestId('settings-tab-general')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('settings-tab-general'))
    expect(window.localStorage.getItem('autods.animation.parts')).toBeNull()
    expect(window.localStorage.getItem('autods.animation.parts.global')).toBeNull()
    expect(window.localStorage.getItem('autods.animation.scope')).toBeNull()
  })
})
