import { beforeEach, describe, expect, it } from 'vitest'
import { mockGet, resetMockRound } from '../mockData'
import {
  DEFAULT_ANIMATION_PARTS,
  DEFAULT_ANIMATION_SCOPE,
  getStoredAnimationParts,
  getStoredAnimationScope,
  getStoredGlobalAnimationParts,
  resolveAnimationParts,
  saveAnimationParts,
  saveAnimationScope,
  validAnimationParts,
  validAnimationScope,
} from '../animationPrefs'

// Animation settings (user, 2026-12-04): the per-admin
// animation_parts preference (9 parts, all default ON) must
// round-trip through the demo mock — PUT then GET returns the same
// values — mirroring GET/PUT /users/me/preferences in real mode,
// and must survive a reload via localStorage in demo/mock mode.
beforeEach(() => {
  resetMockRound()
  window.localStorage.removeItem('autods.animation.parts')
  window.localStorage.removeItem('autods.animation.parts.global')
  window.localStorage.removeItem('autods.animation.scope')
})

type Prefs = { animation_parts?: Record<string, unknown>; animation_scope?: unknown }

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

  it('accentCycle is a part, default ON, and round-trips through the mock', () => {
    expect(DEFAULT_ANIMATION_PARTS.accentCycle).toBe(true)
    const prefs = mockGet('/users/me/preferences') as Prefs
    expect(prefs.animation_parts?.accentCycle).toBe(true)
    const saved = mockGet('/users/me/preferences', {
      theme_mode: 'dark',
      theme_preset: 'ocean',
      theme_custom: {},
      animation_parts: { ...DEFAULT_ANIMATION_PARTS, accentCycle: false },
    }) as Prefs
    expect(saved.animation_parts?.accentCycle).toBe(false)
    expect(saved.animation_parts?.accents).toBe(true)
  })
})

describe('animation scope (user, 2026-12-06)', () => {
  it('defaults to global scope', () => {
    expect(DEFAULT_ANIMATION_SCOPE).toBe('global')
    expect(getStoredAnimationScope()).toBe('global')
    expect((mockGet('/users/me/preferences') as Prefs).animation_scope).toBe('global')
  })

  it('validAnimationScope accepts global/per_admin, anything else degrades to global', () => {
    expect(validAnimationScope('global')).toBe('global')
    expect(validAnimationScope('per_admin')).toBe('per_admin')
    expect(validAnimationScope('everyone')).toBe('global')
    expect(validAnimationScope(undefined)).toBe('global')
    expect(validAnimationScope(null)).toBe('global')
    expect(validAnimationScope(42)).toBe('global')
  })

  it('resolveAnimationParts picks the global set in global scope, the personal set otherwise', () => {
    const globalParts = { ...DEFAULT_ANIMATION_PARTS, sway: false }
    const personalParts = { ...DEFAULT_ANIMATION_PARTS, clouds: false }
    expect(resolveAnimationParts('global', globalParts, personalParts)).toEqual(globalParts)
    expect(resolveAnimationParts('per_admin', globalParts, personalParts)).toEqual(personalParts)
  })

  it('saveAnimationScope persists locally; saveAnimationParts routes by scope', () => {
    saveAnimationScope('per_admin')
    expect(window.localStorage.getItem('autods.animation.scope')).toBe('per_admin')
    expect(getStoredAnimationScope()).toBe('per_admin')
    saveAnimationParts({ ...DEFAULT_ANIMATION_PARTS, sway: false }, 'global')
    expect(getStoredGlobalAnimationParts().sway).toBe(false)
    expect(getStoredAnimationParts().sway).toBe(true)
    saveAnimationParts({ ...DEFAULT_ANIMATION_PARTS, clouds: false }, 'per_admin')
    expect(getStoredAnimationParts().clouds).toBe(false)
    expect(getStoredGlobalAnimationParts().clouds).toBe(true)
  })

  it('mock: a scope flip preserves both sets (flip back restores)', () => {
    const full = (parts: Record<string, unknown>) => ({
      theme_mode: 'dark', theme_preset: 'ocean', theme_custom: {}, animation_parts: parts,
    })
    const scopeOnly = (scope: string) => ({
      theme_mode: 'dark', theme_preset: 'ocean', theme_custom: {}, animation_scope: scope,
    })
    // Global scope (default): sway off goes to the global store.
    mockGet('/users/me/preferences', full({ ...DEFAULT_ANIMATION_PARTS, sway: false }))
    expect((mockGet('/users/me/preferences') as Prefs).animation_parts?.sway).toBe(false)
    // Flip to per_admin with no parts: GET returns the personal set (all ON).
    mockGet('/users/me/preferences', scopeOnly('per_admin'))
    const perAdmin = mockGet('/users/me/preferences') as Prefs
    expect(perAdmin.animation_scope).toBe('per_admin')
    expect(perAdmin.animation_parts).toEqual(DEFAULT_ANIMATION_PARTS)
    // Personal: clouds off goes to the personal store.
    mockGet('/users/me/preferences', full({ ...DEFAULT_ANIMATION_PARTS, clouds: false }))
    expect((mockGet('/users/me/preferences') as Prefs).animation_parts?.clouds).toBe(false)
    // Flip back to global: the global set is restored (sway off, clouds ON).
    mockGet('/users/me/preferences', scopeOnly('global'))
    const back = mockGet('/users/me/preferences') as Prefs
    expect(back.animation_scope).toBe('global')
    expect(back.animation_parts?.sway).toBe(false)
    expect(back.animation_parts?.clouds).toBe(true)
  })

  it('mock: an invalid scope value is ignored', () => {
    mockGet('/users/me/preferences', {
      theme_mode: 'dark', theme_preset: 'ocean', theme_custom: {}, animation_scope: 'everyone',
    })
    expect((mockGet('/users/me/preferences') as Prefs).animation_scope).toBe('global')
  })
})
