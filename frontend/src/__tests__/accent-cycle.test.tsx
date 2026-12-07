// Accent cycle (user, 2026-12-07): the ONLY animation left in AutoDS,
// fixed always-on — no settings, no parts, no scope. AccentCycle
// assigns each accent host a random slot and runs the slow living
// cycle (first landing ~15s or later, never before ~10s). A stale
// localStorage animation dict must not change anything, because
// nothing reads it any more.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { AccentCycle } from '../components/AccentCycle'

beforeEach(() => {
  // Fake performance too: the scheduler's deadlines run on
  // performance.now(), so the cycle only advances under fake
  // timers if the clock is faked as well.
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
  })
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
  delete document.documentElement.dataset.season
})

describe('accent cycle is fixed always-on (user, 2026-12-07)', () => {
  it('enrolls hosts with a random slot and cycles leaving → gone → landing → settled', () => {
    const host = document.createElement('button')
    host.className = 'btn-primary'
    host.textContent = 'Save'
    document.body.appendChild(host)
    const { unmount } = render(<AccentCycle season="autumn" />)
    expect(document.documentElement.dataset.season).toBe('autumn')
    const slot = host.getAttribute('data-accent-slot')
    expect(slot).not.toBeNull()
    expect(['0', '1', '2', '3']).toContain(slot)
    // Advance one tick at a time until the expected phase shows —
    // the settled/gone waits are random (10–30s / 4–12s), so a fixed
    // jump can land in any phase.
    const advanceUntil = (cond: () => boolean, maxMs: number) => {
      let advanced = 0
      while (!cond() && advanced < maxMs) {
        vi.advanceTimersByTime(700)
        advanced += 700
      }
      expect(cond()).toBe(true)
    }
    // First settled wait is 10–30s (slow by order), then it slides off.
    advanceUntil(() => host.classList.contains('accent-leaving'), 40000)
    // Slide-off takes 1.3s; then the mark is gone.
    vi.advanceTimersByTime(2000)
    expect(host.classList.contains('accent-leaving')).toBe(false)
    expect(host.classList.contains('accent-gone')).toBe(true)
    // Gone 4–12s; then a new mark lands (at a valid slot).
    advanceUntil(() => host.classList.contains('accent-landing'), 20000)
    expect(host.classList.contains('accent-gone')).toBe(false)
    expect(['0', '1', '2', '3']).toContain(host.getAttribute('data-accent-slot'))
    // Landing takes 0.9s; then it settles again, mark visible.
    vi.advanceTimersByTime(1500)
    expect(host.classList.contains('accent-landing')).toBe(false)
    expect(host.classList.contains('accent-gone')).toBe(false)
    expect(host.classList.contains('accent-leaving')).toBe(false)
    unmount()
  })

  it('the first landing never happens before ~10s (slow and subtle)', () => {
    const host = document.createElement('button')
    host.className = 'btn-primary'
    document.body.appendChild(host)
    const { unmount } = render(<AccentCycle season="autumn" />)
    // 10s of ticks: the first settled wait alone is 10–30s, so no
    // host can have left, let alone landed, yet.
    vi.advanceTimersByTime(10000)
    expect(host.classList.contains('accent-leaving')).toBe(false)
    expect(host.classList.contains('accent-gone')).toBe(false)
    expect(host.classList.contains('accent-landing')).toBe(false)
    expect(host.getAttribute('data-accent-slot')).not.toBeNull()
    unmount()
  })

  it('enrolls hosts added later (navigation) via MutationObserver', async () => {
    const { unmount } = render(<AccentCycle season="autumn" />)
    const host = document.createElement('button')
    host.className = 'btn-ghost'
    document.body.appendChild(host)
    await vi.advanceTimersByTimeAsync(0)
    expect(host.getAttribute('data-accent-slot')).not.toBeNull()
    unmount()
  })

  it('does not start under prefers-reduced-motion', () => {
    const spy = vi.spyOn(window, 'matchMedia').mockImplementation(
      (q) =>
        ({
          matches: q === '(prefers-reduced-motion: reduce)',
          media: q,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as unknown as MediaQueryList,
    )
    const host = document.createElement('button')
    host.className = 'btn-primary'
    document.body.appendChild(host)
    const { unmount } = render(<AccentCycle season="autumn" />)
    expect(host.getAttribute('data-accent-slot')).toBeNull()
    unmount()
    spy.mockRestore()
  })

  it('a stale stored animation dict cannot disable it — nothing reads animation keys', () => {
    // Pre-removal leftovers: all parts OFF, both scopes, both keys.
    window.localStorage.setItem('autods.animation.parts', JSON.stringify({
      sway: false, clouds: false, particles: false, precipitation: false,
      aurora: false, celestial: false, accents: false, accentCycle: false,
      loginOrbs: false, loginHero: false,
    }))
    window.localStorage.setItem('autods.animation.parts.global', JSON.stringify({
      sway: false, clouds: false, particles: false, precipitation: false,
      aurora: false, celestial: false, accents: false, accentCycle: false,
      loginOrbs: false, loginHero: false,
    }))
    window.localStorage.setItem('autods.animation.scope', 'per_admin')
    const host = document.createElement('button')
    host.className = 'btn-primary'
    document.body.appendChild(host)
    const { unmount } = render(<AccentCycle season="autumn" />)
    // Slots are assigned and the cycle runs despite the stored OFFs.
    expect(host.getAttribute('data-accent-slot')).not.toBeNull()
    let lived = false
    for (let i = 0; i < 60 && !lived; i++) {
      vi.advanceTimersByTime(1000)
      lived = document.querySelectorAll('.accent-leaving, .accent-gone, .accent-landing').length > 0
    }
    expect(lived).toBe(true)
    unmount()
  })
})
