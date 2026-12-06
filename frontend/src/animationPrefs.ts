// Per-admin animation-part toggles (user, 2026-12-04): which parts
// of the seasonal/live-weather scene animate, one boolean per part,
// all default ON. Stored server-side in the same preferences row as
// the theme (GET/PUT /users/me/preferences, field animation_parts)
// in real mode, and in localStorage in demo/mock mode — the same
// split as calendarPrefs.ts (§3.1 of the animation-settings design).
// Server wins after login; demo stays session-local. Mirrors
// calendarPrefs.ts line-for-line in structure; do not merge the two
// modules — separate concern, separate key, same shape.
//
// ANIMATION SCOPE (user, 2026-12-06): animation_scope "global" |
// "per_admin" (default "global") decides whose parts apply — the one
// shared global set for EVERYONE, or each admin's own set. Only an
// admin may change the scope (settings.manage on the server). The
// server resolves GET /users/me/preferences to the EFFECTIVE parts
// (global set when scope is global, else the caller's own set) and
// routes a parts PUT the same way; a scope-only PUT touches neither
// parts store. In demo/mock mode the same resolution happens locally
// from three localStorage keys (scope + global parts + personal
// parts), so flipping the scope back restores the other set.
import { apiGet, apiPut, getToken, isMockMode } from './api'
import { getStoredCalendarSystem } from './calendarPrefs'
import { isDemoMode } from './config'
import type { TranslationKey } from './i18n'
import { getCurrentThemePrefs } from './theme'

const ANIMATION_PARTS_KEY = 'autods.animation.parts'
const ANIMATION_SCOPE_KEY = 'autods.animation.scope'
const ANIMATION_GLOBAL_PARTS_KEY = 'autods.animation.parts.global'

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
  'accentCycle',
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
  accentCycle: true,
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
  accentCycle: 'animationPartAccentCycle',
  loginOrbs: 'animationPartLoginOrbs',
  loginHero: 'animationPartLoginHero',
}

export type AnimationScope = 'global' | 'per_admin'

export const DEFAULT_ANIMATION_SCOPE: AnimationScope = 'global'

/** Unknown / non-string scope degrades to the global default, never throws. */
export function validAnimationScope(value: unknown): AnimationScope {
  return value === 'global' || value === 'per_admin' ? value : DEFAULT_ANIMATION_SCOPE
}

export function getStoredAnimationScope(): AnimationScope {
  if (typeof window === 'undefined') return DEFAULT_ANIMATION_SCOPE
  try {
    return validAnimationScope(window.localStorage.getItem(ANIMATION_SCOPE_KEY))
  } catch {
    return DEFAULT_ANIMATION_SCOPE
  }
}

function readPartsKey(key: string): AnimationParts {
  if (typeof window === 'undefined') return { ...DEFAULT_ANIMATION_PARTS }
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return { ...DEFAULT_ANIMATION_PARTS }
    return validAnimationParts(JSON.parse(raw)) ?? { ...DEFAULT_ANIMATION_PARTS }
  } catch {
    // Corrupt stored JSON falls back to all-true, never throws.
    return { ...DEFAULT_ANIMATION_PARTS }
  }
}

function writePartsKey(key: string, parts: AnimationParts): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(key, JSON.stringify(parts))
  }
}

/** The shared global set (admin-edited in global scope). */
export function getStoredGlobalAnimationParts(): AnimationParts {
  return readPartsKey(ANIMATION_GLOBAL_PARTS_KEY)
}

/** Resolve the effective parts for a scope: the global set when the
 * scope is global, else the caller's own (personal) set. */
export function resolveAnimationParts(
  scope: AnimationScope,
  globalParts: AnimationParts,
  personalParts: AnimationParts,
): AnimationParts {
  return scope === 'global' ? { ...globalParts } : { ...personalParts }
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
  return readPartsKey(ANIMATION_PARTS_KEY)
}

function serverSyncAllowed(): boolean {
  if (typeof window === 'undefined') return false
  if (isDemoMode() || isMockMode()) return false
  return getToken() !== null
}

/** Pull the server animation parts; null when unavailable (demo/mock
 * mode, no token, fetch failure) — the local value stays untouched. */
export async function loadAnimationPartsFromServer(): Promise<AnimationParts | null> {
  const settings = await loadAnimationSettingsFromServer()
  return settings ? settings.parts : null
}

/** Pull the server animation scope + EFFECTIVE parts; null when
 * unavailable (demo/mock mode, no token, fetch failure) — the local
 * values stay untouched. */
export async function loadAnimationSettingsFromServer(): Promise<{ scope: AnimationScope; parts: AnimationParts } | null> {
  if (!serverSyncAllowed()) return null
  try {
    const { data } = await apiGet<{ animation_scope?: unknown; animation_parts?: unknown }>('/users/me/preferences')
    const parts = validAnimationParts(data?.animation_parts)
    if (!parts) return null
    return { scope: validAnimationScope(data?.animation_scope), parts }
  } catch {
    return null
  }
}

/** Persist the parts: localStorage always (demo fallback), plus a
 * server PUT with the FULL preferences object in real mode — theme +
 * calendar + animation — or the backend 400s (theme_mode and
 * theme_preset are required on every PUT). In global scope the local
 * write goes to the global key (the admin edits the shared set); the
 * server routes the PUT the same way, so no scope is sent here. */
export function saveAnimationParts(parts: AnimationParts, scope: AnimationScope = 'per_admin'): void {
  writePartsKey(scope === 'global' ? ANIMATION_GLOBAL_PARTS_KEY : ANIMATION_PARTS_KEY, parts)
  if (!serverSyncAllowed()) return
  const prefs = {
    ...getCurrentThemePrefs(),
    calendar_system: getStoredCalendarSystem(),
    animation_parts: parts,
  }
  apiPut('/users/me/preferences', prefs).catch(() => undefined)
}

/** Persist a scope flip: localStorage always, plus a server PUT with
 * the FULL preferences object in real mode — theme + calendar +
 * animation_scope, WITHOUT animation_parts, so flipping the scope
 * never clobbers the target set (both sets are preserved server-side
 * too). Non-admin callers must not reach this (the server rejects a
 * scope change without settings.manage). Returns a promise that
 * resolves once the server PUT settles (immediately in demo/mock
 * mode), so the caller can reload the effective parts afterwards
 * without racing the PUT. */
export function saveAnimationScope(scope: AnimationScope): Promise<void> {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(ANIMATION_SCOPE_KEY, scope)
  }
  if (!serverSyncAllowed()) return Promise.resolve()
  const prefs = {
    ...getCurrentThemePrefs(),
    calendar_system: getStoredCalendarSystem(),
    animation_scope: scope,
  }
  return apiPut('/users/me/preferences', prefs).then(() => undefined).catch(() => undefined)
}

/** Read the stored parts, flip one, save, return the next value.
 * `scope` routes the write (global key vs personal key); the
 * effective parts the caller passes in are the ones that change. */
export function setAnimationPart(part: AnimationPartId, on: boolean, scope: AnimationScope = 'per_admin'): AnimationParts {
  const current = scope === 'global' ? getStoredGlobalAnimationParts() : getStoredAnimationParts()
  const next: AnimationParts = { ...current, [part]: on }
  saveAnimationParts(next, scope)
  return next
}
