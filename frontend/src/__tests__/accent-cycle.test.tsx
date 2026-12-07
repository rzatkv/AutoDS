// Accent marks REMOVED (user, 2026-12-07 — leaves still on the
// buttons): the seasonal accent-marks system is gone — no leaf/snow/
// fruit/blossom ::after marks on buttons, cards or nav, no slot
// scheduler, no html[data-season] publishing, no accent-hue colour
// cycle. The background is plain/static now, exactly like the
// pre-seasonal state. Nothing in the frontend reads or writes
// animation keys any more.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as accentModule from '../components/AccentCycle'

describe('accent marks removed (user, 2026-12-07)', () => {
  it('the AccentCycle component is gone (removal stub only)', () => {
    expect('AccentCycle' in accentModule).toBe(false)
    expect('ACCENT_HOSTS' in accentModule).toBe(false)
  })

  it('no mark or animation CSS survives in styles.css', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8')
    for (const gone of [
      'data-season',
      'data-accent-slot',
      'season-accent-img',
      'accent-hue',
      'accent-slide-off',
      'accent-land',
      'accent-leaving',
      'accent-gone',
      'accent-landing',
    ]) {
      expect(css, `${gone} must be gone`).not.toContain(gone)
    }
    // No keyframes and no animation declarations at all.
    const keyframes = [...css.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/g)].map((m) => m[1])
    expect(keyframes).toEqual([])
    expect(css).not.toContain('animation:')
  })

  it('login.css has no animations either', () => {
    const loginCss = readFileSync(join(process.cwd(), 'src/login.css'), 'utf8')
    expect(loginCss).not.toContain('@keyframes')
    expect(loginCss).not.toContain('animation:')
  })
})
