import { beforeEach, describe, expect, it } from 'vitest'
import { mockGet, resetMockRound } from '../mockData'
import {
  DEFAULT_ANIMATION_PARTS,
  getStoredAnimationParts,
  saveAnimationParts,
  validAnimationParts,
} from '../animationPrefs'

// Animation settings (user, 2026-12-04): the per-admin
// animation_parts preference (9 parts, all default ON) must
// round-trip through the demo mock — PUT then GET returns the same
// values — mirroring GET/PUT /users/me/preferences in real mode,
// and must survive a reload via localStorage in demo/mock mode.
beforeEach(() => {
  resetMockRound()
  window.localStorage.removeItem('autods.animation.parts')
})

type Prefs = { animation_parts?: Record<string, unknown> }

describe('animation_parts preference round-trips through the demo mock', () => {
  it('defaults to all parts ON', () => {
    const prefs = mockGet('/users/me/preferences') as Prefs
    expect(prefs.animation_parts).toEqual(DEFAULT_ANIMATION_PARTS)
  })

  it('PUT sway off then GET returns sway off, the rest ON', () => {
    const saved = mockGet('/users/me/preferences', {
      theme_mode: 'dark',
      theme_preset: 'ocean',
      theme_custom: {},
      animation_parts: { ...DEFAULT_ANIMATION_PARTS, sway: false, aurora: false },
    }) as Prefs
    expect(saved.animation_parts?.sway).toBe(false)
    expect(saved.animation_parts?.aurora).toBe(false)
    expect(saved.animation_parts?.clouds).toBe(true)
    const again = mockGet('/users/me/preferences') as Prefs
    expect(again.animation_parts?.sway).toBe(false)
    expect(again.animation_parts?.clouds).toBe(true)
  })

  it('reset restores the all-ON default', () => {
    mockGet('/users/me/preferences', {
      theme_mode: 'dark',
      theme_preset: 'ocean',
      theme_custom: {},
      animation_parts: { ...DEFAULT_ANIMATION_PARTS, sway: false },
    })
    resetMockRound()
    expect((mockGet('/users/me/preferences') as Prefs).animation_parts).toEqual(DEFAULT_ANIMATION_PARTS)
  })
})

describe('animationPrefs localStorage fallback', () => {
  it('missing key means all parts ON', () => {
    expect(getStoredAnimationParts()).toEqual(DEFAULT_ANIMATION_PARTS)
  })

  it('save then load round-trips one flipped part', () => {
    saveAnimationParts({ ...DEFAULT_ANIMATION_PARTS, clouds: false })
    const stored = getStoredAnimationParts()
    expect(stored.clouds).toBe(false)
    expect(stored.sway).toBe(true)
    expect(window.localStorage.getItem('autods.animation.parts')).toContain('"clouds":false')
  })

  it('corrupt stored JSON falls back to all-true, never throws', () => {
    window.localStorage.setItem('autods.animation.parts', '{not json')
    expect(getStoredAnimationParts()).toEqual(DEFAULT_ANIMATION_PARTS)
  })

  it('validAnimationParts ignores unknown keys and non-boolean values', () => {
    expect(validAnimationParts({ sway: false, nope: true, clouds: 'yes' })).toEqual({
      ...DEFAULT_ANIMATION_PARTS,
      sway: false,
    })
    expect(validAnimationParts('nope')).toBeNull()
    expect(validAnimationParts(null)).toBeNull()
  })
})
