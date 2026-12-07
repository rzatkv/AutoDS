import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { ANIMATION_PARTS } from '../animationPrefs'
import { resetMockRound, setMockCurrentMe } from '../mockData'

// Animation settings (user, 2026-12-04): the Settings > animations
// tab renders one instant-apply checkbox per scene part (10 toggles),
// flipping one persists it to localStorage in demo/mock mode and
// publishes data-anim-<part>="0"/"1" on <html> — the contract the
// scene agent reads.
// Scope (user, 2026-12-06): an admin-only switch at the top of the
// section picks 'global' (one shared set for everyone, the default)
// or 'per_admin' (each admin's own set). In global mode a non-admin
// sees the toggles disabled with the global note; an admin in global
// mode edits the shared set. The accents/accentCycle matrix is
// covered at the bottom: accents OFF strips every slot, accents ON
// + cycle OFF leaves marks static, both ON runs the living cycle.
vi.mock('../live/useLiveData', () => import('./live-stub'))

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
  vi.clearAllMocks()
  resetMockRound()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'demo@autods.local' }))
})

function renderAuthed(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

async function openAnimationsTab() {
  renderAuthed('settings')
  fireEvent.click(screen.getByTestId('settings-tab-animations'))
  await waitFor(() => expect(screen.getByTestId('animation-settings-section')).toBeInTheDocument())
}

describe('animation settings tab (user, 2026-12-04)', () => {
  it('renders all 10 toggles, all checked by default', async () => {
    await openAnimationsTab()
    for (const part of ANIMATION_PARTS) {
      const box = screen.getByTestId(`animation-${part}`) as HTMLInputElement
      expect(box.type).toBe('checkbox')
      expect(box.checked).toBe(true)
    }
    expect(ANIMATION_PARTS).toContain('accentCycle')
    // The tab is deep-linkable and persisted like every other tab.
    expect(window.location.hash).toBe('#/settings?tab=animations')
    expect(window.localStorage.getItem('autods.settings.tab')).toBe('animations')
  })

  it('flipping a toggle persists it and publishes data-anim-* on <html>', async () => {
    await openAnimationsTab()
    const sway = screen.getByTestId('animation-sway') as HTMLInputElement
    fireEvent.click(sway)
    expect(sway.checked).toBe(false)
    // Default scope is global and the demo user is the admin, so the
    // flip edits the SHARED set (global key), not the personal one.
    const stored = JSON.parse(window.localStorage.getItem('autods.animation.parts.global') || '{}')
    expect(stored.sway).toBe(false)
    expect(stored.clouds).toBe(true)
    expect(window.localStorage.getItem('autods.animation.parts')).toBeNull()
    await waitFor(() => expect(document.documentElement.getAttribute('data-anim-sway')).toBe('0'))
    expect(document.documentElement.getAttribute('data-anim-clouds')).toBe('1')
    expect(document.documentElement.getAttribute('data-anim-accentCycle')).toBe('1')
    expect(document.documentElement.getAttribute('data-anim-loginHero')).toBe('1')
  })

  it('deep link #/settings?tab=animations opens the tab directly', async () => {
    renderAuthed('settings?tab=animations')
    await waitFor(() => expect(screen.getByTestId('animation-settings-section')).toBeInTheDocument())
    expect(screen.getByTestId('animation-sway')).toBeInTheDocument()
  })
})

describe('animation scope switch (user, 2026-12-06)', () => {
  it('renders for the admin, global checked by default', async () => {
    await openAnimationsTab()
    const global = screen.getByTestId('animation-scope-global') as HTMLInputElement
    const perAdmin = screen.getByTestId('animation-scope-per-admin') as HTMLInputElement
    expect(global.type).toBe('radio')
    expect(global.checked).toBe(true)
    expect(perAdmin.checked).toBe(false)
  })

  it('admin flips to per_admin: toggles stay enabled and write the personal set', async () => {
    await openAnimationsTab()
    fireEvent.click(screen.getByTestId('animation-scope-per-admin'))
    await waitFor(() => expect(window.localStorage.getItem('autods.animation.scope')).toBe('per_admin'))
    await waitFor(() => expect((screen.getByTestId('animation-scope-per-admin') as HTMLInputElement).checked).toBe(true))
    const sway = screen.getByTestId('animation-sway') as HTMLInputElement
    expect(sway.disabled).toBe(false)
    fireEvent.click(sway)
    expect(sway.checked).toBe(false)
    const stored = JSON.parse(window.localStorage.getItem('autods.animation.parts') || '{}')
    expect(stored.sway).toBe(false)
    // Flipping back to global restores the shared set (sway ON there).
    fireEvent.click(screen.getByTestId('animation-scope-global'))
    await waitFor(() => expect(window.localStorage.getItem('autods.animation.scope')).toBe('global'))
    await waitFor(() => expect((screen.getByTestId('animation-sway') as HTMLInputElement).checked).toBe(true))
  })

  it('non-admin in global mode: no scope switch, toggles disabled, global note shown', async () => {
    setMockCurrentMe(['viewer'], [])
    window.localStorage.setItem('autods.user', JSON.stringify({ username: 'viewer', role: 'viewer', email: 'viewer@autods.local' }))
    await openAnimationsTab()
    expect(screen.queryByTestId('animation-scope-global')).toBeNull()
    expect(screen.queryByTestId('animation-scope-per-admin')).toBeNull()
    expect(screen.getByTestId('animation-global-note')).toBeInTheDocument()
    for (const part of ANIMATION_PARTS) {
      expect((screen.getByTestId(`animation-${part}`) as HTMLInputElement).disabled).toBe(true)
    }
  })

  it('non-admin in per_admin mode: toggles enabled, no note, still no scope switch', async () => {
    setMockCurrentMe(['viewer'], [])
    window.localStorage.setItem('autods.user', JSON.stringify({ username: 'viewer', role: 'viewer', email: 'viewer@autods.local' }))
    window.localStorage.setItem('autods.animation.scope', 'per_admin')
    await openAnimationsTab()
    expect(screen.queryByTestId('animation-scope-global')).toBeNull()
    expect(screen.queryByTestId('animation-global-note')).toBeNull()
    const sway = screen.getByTestId('animation-sway') as HTMLInputElement
    expect(sway.disabled).toBe(false)
    fireEvent.click(sway)
    expect(sway.checked).toBe(false)
    expect(JSON.parse(window.localStorage.getItem('autods.animation.parts') || '{}').sway).toBe(false)
  })

  it('admin with no login-time role but server super_admin: toggles enabled in global mode', async () => {
    // 2026-12-07: the real login response carries no role, so the
    // stored user has no role at all — the lock must follow the
    // server's /auth/me roles, not localStorage.
    setMockCurrentMe(['super_admin'], ['settings.manage'])
    window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', email: 'demo@autods.local' }))
    await openAnimationsTab()
    await waitFor(() => expect((screen.getByTestId('animation-sway') as HTMLInputElement).disabled).toBe(false))
    expect(screen.queryByTestId('animation-global-note')).toBeNull()
    const sway = screen.getByTestId('animation-sway') as HTMLInputElement
    fireEvent.click(sway)
    expect(sway.checked).toBe(false)
  })

  it('stale localStorage super_admin role does not unlock when the server says otherwise', async () => {
    setMockCurrentMe([], [])
    window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'demo@autods.local' }))
    await openAnimationsTab()
    await waitFor(() => expect(screen.getByTestId('animation-global-note')).toBeInTheDocument())
    for (const part of ANIMATION_PARTS) {
      expect((screen.getByTestId(`animation-${part}`) as HTMLInputElement).disabled).toBe(true)
    }
  })
})

describe('accents / accentCycle matrix (WeatherBackground split, 2026-12-06)', () => {
  const slotted = () => document.querySelectorAll('[data-accent-slot]').length
  const phased = () => document.querySelectorAll('.accent-leaving, .accent-gone, .accent-landing').length

  it('accents ON + cycle ON lives, cycle OFF freezes static, accents OFF strips every slot', async () => {
    // The cycle's phase machine is clocked on performance.now(), so
    // the fake clock must cover performance too — otherwise the
    // settled-until deadlines (real now + 2–30s) never arrive while
    // the fake timers advance.
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance', 'queueMicrotask'],
    })
    try {
      renderAuthed('settings?tab=animations')
      // No waitFor under fake timers: the section renders
      // synchronously (the live stub serves mock data at once).
      expect(screen.getByTestId('animation-settings-section')).toBeInTheDocument()
      // Both ON (defaults): the scatter assigns slots at once…
      expect(slotted()).toBeGreaterThan(0)
      // …and the 700ms tick eventually moves a host into a phase
      // (first settled-until is 2–30s out; step 1s at a time).
      let lived = false
      for (let i = 0; i < 40 && !lived; i++) {
        act(() => { vi.advanceTimersByTime(1000) })
        lived = phased() > 0
      }
      expect(lived).toBe(true)
      // Cycle OFF: cleanup strips the phase classes, slots stay,
      // and no new phase ever starts (advance 30s of ticks).
      fireEvent.click(screen.getByTestId('animation-accentCycle'))
      expect(phased()).toBe(0)
      expect(slotted()).toBeGreaterThan(0)
      act(() => { vi.advanceTimersByTime(30000) })
      expect(phased()).toBe(0)
      expect(slotted()).toBeGreaterThan(0)
      // Accents OFF: the scatter strips every slot — no mark can
      // survive accents-off.
      fireEvent.click(screen.getByTestId('animation-accents'))
      expect(slotted()).toBe(0)
      expect(phased()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
