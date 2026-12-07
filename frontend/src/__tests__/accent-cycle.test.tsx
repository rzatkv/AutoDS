// Accent cycle (user, 2026-12-07): the ONLY animation left in AutoDS,
// fixed always-on — no settings, no parts, no scope. AccentCycle
// assigns each accent host a random slot and the marks NEVER move:
// the old slide-off/gone/land scheduler was removed 2026-12-07
// with every other animation, and the only motion left is the marks'
// slow COLOUR drift (CSS hue-rotate, styles.css @keyframes
// accent-hue). A stale localStorage animation dict must not change
// anything, because nothing reads it any more.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { AccentCycle } from '../components/AccentCycle'

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  })
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
  delete document.documentElement.dataset.season
})

describe('accent cycle is fixed always-on (user, 2026-12-07)', () => {
  it('enrolls hosts with a random slot and never moves them', () => {
    const host = document.createElement('button')
    host.className = 'btn-primary'
    host.textContent = 'Save'
    document.body.appendChild(host)
    const { unmount } = render(<AccentCycle season="autumn" />)
    expect(document.documentElement.dataset.season).toBe('autumn')
    const slot = host.getAttribute('data-accent-slot')
    expect(slot).not.toBeNull()
    expect(['0', '1', '2', '3']).toContain(slot)
    // 60s of ticks: no phase class ever appears and the slot never
    // re-rolls — the marks sit still; only their colour cycles (CSS).
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(1000)
      expect(host.classList.contains('accent-leaving')).toBe(false)
      expect(host.classList.contains('accent-gone')).toBe(false)
      expect(host.classList.contains('accent-landing')).toBe(false)
      expect(host.getAttribute('data-accent-slot')).toBe(slot)
    }
    expect(document.querySelectorAll('.accent-leaving, .accent-gone, .accent-landing').length).toBe(0)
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
    // Slots are assigned despite the stored OFFs, and nothing ever moves.
    expect(host.getAttribute('data-accent-slot')).not.toBeNull()
    vi.advanceTimersByTime(60000)
    expect(document.querySelectorAll('.accent-leaving, .accent-gone, .accent-landing').length).toBe(0)
    unmount()
  })

  it('the only accent animation in CSS is the colour-only hue cycle', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8')
    expect(css).toContain('@keyframes accent-hue')
    expect(css).toContain('animation: accent-hue 24s ease-in-out infinite alternate;')
    for (const gone of [
      'accent-slide-off',
      'accent-land',
      'accent-leaving',
      'accent-gone',
      'accent-landing',
    ]) {
      expect(css, `${gone} must be gone`).not.toContain(gone)
    }
    // No other keyframes survive anywhere in the frontend CSS.
    const keyframes = [...css.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/g)].map((m) => m[1])
    expect(keyframes).toEqual(['accent-hue'])
    const loginCss = readFileSync(join(process.cwd(), 'src/login.css'), 'utf8')
    expect(loginCss).not.toContain('@keyframes')
    expect(loginCss).not.toContain('animation:')
  })
})
