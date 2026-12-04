// Per-admin animation-part toggles (user, 2026-12-04): which parts
// of the seasonal/live-weather scene animate, one boolean per part,
// all default ON. Stored server-side in the same preferences row as
// the theme (GET/PUT /users/me/preferences, field animation_parts)
// in real mode, and in localStorage in demo/mock mode — the same
// split as calendarPrefs.ts (§3.1 of the animation-settings design).
// Server wins after login; demo stays session-local. Mirrors
// calendarPrefs.ts line-for-line in structure; do not merge the two
// modules — separate concern, separate key, same shape.
import { apiGet, apiPut, getToken, isMockMode } from './api'
import { getStoredCalendarSystem } from './calendarPrefs'
import { isDemoMode } from './config'
import type { TranslationKey } from './i18n'
import { getCurrentThemePrefs } from './theme'

const ANIMATION_PARTS_KEY = 'autods.animation.parts'

// Canonical part list (animation-parts audit, 2026-12-04): the real
// animation parts of the scene. Micro-animations (LiveBadge ping,
// status pulse dots, page/card entrance, modal pops) stay always-on —
// cheap functional feedback, not scene animation — so they have no
// toggle here.
export const ANIMATION_PARTS = [
  'sway',
  'clouds',
  'particles',
  'precipitation',
  'aurora',
  'celestial',
  'accents',
  'loginOrbs',
  'loginHero',
] as const

export type AnimationPartId = (typeof ANIMATION_PARTS)[number]

export type AnimationParts = Record<AnimationPartId, boolean>

export const DEFAULT_ANIMATION_PARTS: AnimationParts = {
  sway: true,
  clouds: true,
  particles: true,
  precipitation: true,
  aurora: true,
  celestial: true,
  accents: true,
  loginOrbs: true,
  loginHero: true,
}

/** i18n label key per part (animationPart<Part> in i18n.ts). */
export const ANIMATION_PART_LABELS: Record<AnimationPartId, TranslationKey> = {
  sway: 'animationPartSway',
  clouds: 'animationPartClouds',
  particles: 'animationPartParticles',
  precipitation: 'animationPartPrecipitation',
  aurora: 'animationPartAurora',
  celestial: 'animationPartCelestial',
  accents: 'animationPartAccents',
  loginOrbs: 'animationPartLoginOrbs',
  loginHero: 'animationPartLoginHero',
}

function isAnimationPartId(value: string): value is AnimationPartId {
  return (ANIMATION_PARTS as readonly string[]).includes(value)
}

/** Merge a stored value over the all-true defaults; unknown keys and
 * non-boolean values are ignored, a non-object returns null (caller
 * falls back to all-true, never throws). */
export function validAnimationParts(value: unknown): AnimationParts | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const out: AnimationParts = { ...DEFAULT_ANIMATION_PARTS }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (isAnimationPartId(key) && typeof entry === 'boolean') out[key] = entry
  }
  return out
}

export function getStoredAnimationParts(): AnimationParts {
  if (typeof window === 'undefined') return { ...DEFAULT_ANIMATION_PARTS }
  try {
    const raw = window.localStorage.getItem(ANIMATION_PARTS_KEY)
    if (!raw) return { ...DEFAULT_ANIMATION_PARTS }
    return validAnimationParts(JSON.parse(raw)) ?? { ...DEFAULT_ANIMATION_PARTS }
  } catch {
    // Corrupt stored JSON falls back to all-true, never throws.
    return { ...DEFAULT_ANIMATION_PARTS }
  }
}

function serverSyncAllowed(): boolean {
  if (typeof window === 'undefined') return false
  if (isDemoMode() || isMockMode()) return false
  return getToken() !== null
}

/** Pull the server animation parts; null when unavailable (demo/mock
 * mode, no token, fetch failure) — the local value stays untouched. */
export async function loadAnimationPartsFromServer(): Promise<AnimationParts | null> {
  if (!serverSyncAllowed()) return null
  try {
    const { data } = await apiGet<{ animation_parts?: unknown }>('/users/me/preferences')
    return validAnimationParts(data?.animation_parts)
  } catch {
    return null
  }
}

/** Persist the parts: localStorage always (demo fallback), plus a
 * server PUT with the FULL preferences object in real mode — theme +
 * calendar + animation — or the backend 400s (theme_mode and
 * theme_preset are required on every PUT). */
export function saveAnimationParts(parts: AnimationParts): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(ANIMATION_PARTS_KEY, JSON.stringify(parts))
  }
  if (!serverSyncAllowed()) return
  const prefs = {
    ...getCurrentThemePrefs(),
    calendar_system: getStoredCalendarSystem(),
    animation_parts: parts,
  }
  apiPut('/users/me/preferences', prefs).catch(() => undefined)
}

/** Read the stored parts, flip one, save, return the next value. */
export function setAnimationPart(part: AnimationPartId, on: boolean): AnimationParts {
  const next: AnimationParts = { ...getStoredAnimationParts(), [part]: on }
  saveAnimationParts(next)
  return next
}
