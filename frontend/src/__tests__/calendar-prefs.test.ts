import { beforeEach, describe, expect, it } from 'vitest'
import { cannedGet, resetCannedRound } from '../cannedData'

// Date picker (user, 2026-12-02): the per-admin calendar_system
// preference (jalali/gregorian/hijri, default jalali) must round-trip
// through the demo mock — PUT then GET returns the same value —
// mirroring GET/PUT /users/me/preferences in real mode.
beforeEach(() => {
  resetCannedRound()
})

type Prefs = { calendar_system?: unknown }

describe('calendar_system preference round-trips through the demo mock', () => {
  it('defaults to jalali', () => {
    const prefs = cannedGet('/users/me/preferences') as Prefs
    expect(prefs.calendar_system).toBe('jalali')
  })

  it('PUT gregorian then GET returns gregorian', () => {
    const saved = cannedGet('/users/me/preferences', {
      theme_mode: 'dark',
      theme_preset: 'ocean',
      theme_custom: {},
      calendar_system: 'gregorian',
    }) as Prefs
    expect(saved.calendar_system).toBe('gregorian')
    expect((cannedGet('/users/me/preferences') as Prefs).calendar_system).toBe('gregorian')
  })

  it('PUT hijri then GET returns hijri', () => {
    cannedGet('/users/me/preferences', {
      theme_mode: 'dark',
      theme_preset: 'ocean',
      theme_custom: {},
      calendar_system: 'hijri',
    })
    expect((cannedGet('/users/me/preferences') as Prefs).calendar_system).toBe('hijri')
  })

  it('reset restores the jalali default', () => {
    cannedGet('/users/me/preferences', {
      theme_mode: 'dark',
      theme_preset: 'ocean',
      theme_custom: {},
      calendar_system: 'gregorian',
    })
    resetCannedRound()
    expect((cannedGet('/users/me/preferences') as Prefs).calendar_system).toBe('jalali')
  })
})
