// Accent colour cycle ONLY (user, 2026-12-07 ~21:12): the light, slow
// accent-colour drift is back — and ONLY this. The accent gradient
// itself drifts in hue (±16°, 24s); there are still no seasonal
// marks (no ::after marks, no data-season, no slot scheduler), no
// weather, no aurora blobs, no seasonal scene. The background stays
// plain/static. The cycle is fixed always-on: no settings UI, no
// toggle, no per-admin choice. Nothing in the frontend reads or
// writes animation keys.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AccentCycle } from '../components/AccentCycle'

describe('accent colour cycle only (user, 2026-12-07)', () => {
  it('the AccentCycle component mounts, publishes data-accent-cycle, renders nothing', () => {
    const { container, unmount } = render(<AccentCycle />)
    expect(container).toBeEmptyDOMElement()
    expect(document.documentElement.dataset.accentCycle).toBe('on')
    // And still no marks system: no slots, no season.
    expect(document.querySelectorAll('[data-accent-slot]').length).toBe(0)
    expect(document.documentElement.dataset.season).toBeFalsy()
    unmount()
    expect(document.documentElement.dataset.accentCycle).toBeFalsy()
  })

  it('styles.css has ONLY the accent-hue cycle — no marks, no season, no other motion', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8')
    for (const gone of [
      'data-season',
      'data-accent-slot',
      'season-accent-img',
      'accent-slide-off',
      'accent-land',
      'accent-leaving',
      'accent-gone',
      'accent-landing',
      'app-bg-blob',
    ]) {
      expect(css, `${gone} must be gone`).not.toContain(gone)
    }
    // The cycle itself is present: the keyframes and the 24s drift.
    expect(css).toContain('@keyframes accent-hue')
    expect(css).toContain('animation: accent-hue 24s ease-in-out infinite alternate')
    // accent-hue is the ONLY keyframe, and every animation
    // declaration is either the cycle or the reduced-motion off.
    const keyframes = [...css.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/g)].map((m) => m[1])
    expect(keyframes).toEqual(['accent-hue'])
    const animations = [...css.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1].trim())
    expect(animations.length).toBeGreaterThan(0)
    for (const decl of animations) {
      expect(decl === 'none' || decl.startsWith('accent-hue'), `unexpected animation: ${decl}`).toBe(true)
    }
    expect(animations.some((decl) => decl.startsWith('accent-hue'))).toBe(true)
  })

  it('login.css has no animations either', () => {
    const loginCss = readFileSync(join(process.cwd(), 'src/login.css'), 'utf8')
    expect(loginCss).not.toContain('@keyframes')
    expect(loginCss).not.toContain('animation:')
  })
})
