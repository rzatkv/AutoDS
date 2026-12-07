// Per-admin calendar-system persistence (header calendar popover, user,
// 2026-11-30): the chosen system (Jalali/Gregorian/Hijri, default
// Jalali) is stored server-side in the same preferences row as the theme
// (GET/PUT /users/me/preferences, field calendar_system) in real mode,
// and in localStorage in canned-data mode — the same split as theme.ts
// (§17). Server wins after login; canned-data stays session-local.
import { apiGet, apiPut, getToken, isCannedDataMode } from './api'
import { getCurrentThemePrefs } from './theme'
import { CALENDAR_SYSTEMS, DEFAULT_CALENDAR_SYSTEM, type CalendarSystem } from './calendar'

const CALENDAR_SYSTEM_KEY = 'autods.calendar.system'

export function validCalendarSystem(value: unknown): CalendarSystem | null {
  return typeof value === 'string' && (CALENDAR_SYSTEMS as string[]).includes(value)
    ? (value as CalendarSystem)
    : null
}

export function getStoredCalendarSystem(): CalendarSystem {
  if (typeof window === 'undefined') return DEFAULT_CALENDAR_SYSTEM
  return validCalendarSystem(window.localStorage.getItem(CALENDAR_SYSTEM_KEY))
    ?? DEFAULT_CALENDAR_SYSTEM
}

function serverSyncAllowed(): boolean {
  if (typeof window === 'undefined') return false
  if (isCannedDataMode()) return false
  return getToken() !== null
}

/** Pull the server calendar system; null when unavailable (canned-data
 * mode, no token, fetch failure) — the local value stays untouched. */
export async function loadCalendarSystemFromServer(): Promise<CalendarSystem | null> {
  if (!serverSyncAllowed()) return null
  try {
    const { data } = await apiGet<{ calendar_system?: unknown }>('/users/me/preferences')
    return validCalendarSystem(data?.calendar_system)
  } catch {
    return null
  }
}

/** Persist the chosen system: localStorage always (canned-data fallback), plus
 * a server PUT with the full preferences object in real mode. */
export function saveCalendarSystem(system: CalendarSystem): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(CALENDAR_SYSTEM_KEY, system)
  }
  if (!serverSyncAllowed()) return
  const prefs = { ...getCurrentThemePrefs(), calendar_system: system }
  apiPut('/users/me/preferences', prefs).catch(() => undefined)
}
