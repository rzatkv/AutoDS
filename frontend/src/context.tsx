import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { dirFor, isCustomLanguage, registerCustomLanguage, type Lang } from './i18n'
import { applyResolvedTheme, initialTheme, syncThemeFromServer, type Theme } from './theme'
import { getStoredCalendarSystem, loadCalendarSystemFromServer, saveCalendarSystem } from './calendarPrefs'
import { type CalendarSystem } from './calendar'
import { apiGet, apiPost, clearToken, getToken, setToken } from './api'

const LANG_KEY = 'autods.lang'

/** Sync the canned layer's language (canned-data mode only): the
 * canned layer is loaded dynamically, so the sync is fire-and-forget.
 * In the server build the flag is statically false and the import is
 * dropped entirely. */
function syncCannedLang(lang: Lang): void {
  // Inline env gate (see api.ts cannedGet): the bundler folds this to a
  // dead branch in the server build, dropping the canned chunk.
  if (import.meta.env.VITE_CANNED_DATA === 'false') return
  void import('./cannedData').then((m) => m.setCannedLang(lang)).catch(() => undefined)
}

function initialLang(): Lang {
  const stored = window.localStorage.getItem(LANG_KEY)
  const lang = stored ? stored : 'fa'
  // Canned-data language (round 3): the canned layer localizes display
  // strings at the cannedGet boundary, so sync its language here at
  // boot and on every switch (setLangAndSyncCanned below) — the sync
  // itself is async (dynamic import), but it starts before any live
  // tick can read a stale language.
  syncCannedLang(lang)
  return lang
}

export type Route =
  | 'login' | 'dashboard' | 'services'
  | 'reports' | 'profile' | 'nfsen' | 'templates' | 'policies'
  | 'customers' | 'service-groups' | 'devices' | 'admins' | 'settings'
  | 'notifications' | 'audit' | 'reset-password' | 'api-docs'
  | 'sent-notifications' | 'purchased-traffic' | 'customer-groups'
  | 'device-actions' | 'consumed-traffic' | 'action-logs'
  | 'about' | 'downloads' | 'usage-guide' | 'roles' | 'admin-sessions'

export type LoggedInUser = {
  username: string
  role?: string
  email?: string
}

type AppState = {
  lang: Lang
  setLang: (lang: Lang) => void
  dir: 'rtl' | 'ltr'
  theme: Theme
  toggleTheme: () => void
  route: Route
  navigate: (route: Route) => void
  authenticated: boolean
  user: LoggedInUser | null
  signIn: (token: string, user: LoggedInUser) => void
  signOut: () => void
  /** Header calendar popover (user, 2026-11-30): the active calendar
   * system, persisted per admin (server in real mode, localStorage in
   * canned-data mode — see calendarPrefs.ts). */
  calendarSystem: CalendarSystem
  setCalendarSystem: (system: CalendarSystem) => void
  /** WHMCS SSO client mode: only this service is visible, read-only. */
  ssoService: string | null
}

const AppContext = createContext<AppState | null>(null)

const USER_KEY = 'autods.user'
const SSO_SERVICE_KEY = 'autods.sso_service'

const ALL_ROUTES: Route[] = [
  'login', 'dashboard', 'services',
  'reports', 'profile', 'nfsen', 'templates', 'policies',
  'customers', 'service-groups', 'devices', 'admins', 'settings',
  'notifications', 'audit', 'reset-password', 'api-docs',
  'sent-notifications', 'purchased-traffic', 'customer-groups',
  'device-actions', 'consumed-traffic', 'action-logs',
  'about', 'downloads', 'usage-guide', 'roles', 'admin-sessions',
]

function routeFromHash(): Route {
  // The reset page carries its token in the hash query
  // (#/reset-password?token=...): split it off before matching.
  const value = window.location.hash.replace('#/', '').split('?')[0] as Route
  // Unknown or empty hash lands on the login page — including in
  // canned-data mode (the 2026-11-29 redirect: the canned build boots
  // to the login page, never straight into the dashboard).
  return ALL_ROUTES.includes(value) ? value : 'login'
}

/** WHMCS SSO token from the iframe link (#/services?sso=<token>). */
function ssoFromHash(): string | null {
  const query = window.location.hash.split('?')[1] || ''
  return new URLSearchParams(query).get('sso')
}

function restoreUser(): LoggedInUser | null {
  try {
    const raw = window.localStorage.getItem(USER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as LoggedInUser
    return parsed && typeof parsed.username === 'string' ? parsed : null
  } catch {
    return null
  }
}

/**
 * Initial session. A stored token restores the session; otherwise the
 * user is anonymous and lands on the login page. There is no
 * auto-sign-in — canned-data mode included (the 2026-11-29 redirect
 * removed the canned direct-boot: the canned login page is the entry
 * point).
 * Idempotent, so StrictMode's double-invoked initializer is harmless.
 */
function initialSession(): { authenticated: boolean; user: LoggedInUser | null } {
  const token = getToken()
  return { authenticated: token !== null, user: token ? restoreUser() : null }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initialLang)
  // Canned-data language (round 3): the canned layer localizes display
  // strings at the cannedGet boundary — keep its language in sync on
  // every switch, so no live tick can read a stale language. The
  // localStorage effect below is the backstop for switches that bypass
  // this wrapper (e.g. the custom-language fallback).
  const setLangAndSyncCanned = useCallback((next: Lang) => {
    syncCannedLang(next)
    setLang(next)
  }, [])
  const [langVersion, setLangVersion] = useState(0)
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const [calendarSystem, setCalendarSystemState] = useState<CalendarSystem>(getStoredCalendarSystem)
  const [route, setRoute] = useState<Route>(routeFromHash)
  const [authenticated, setAuthenticated] = useState<boolean>(() => initialSession().authenticated)
  const [user, setUser] = useState<LoggedInUser | null>(() => initialSession().user)
  const [ssoService, setSsoService] = useState<string | null>(() => window.localStorage.getItem(SSO_SERVICE_KEY))

  // WHMCS SSO (2026-11-29): the module iframe links here with
  // ?sso=<signed token>. Exchange it once for a scoped bearer; a client
  // token sees only its own service. An invalid token lands on login.
  useEffect(() => {
    const token = ssoFromHash()
    if (!token || getToken()) return
    let cancelled = false
    apiPost<{ token: string; service_id?: string }>('/whmcs/sso', { token })
      .then((response) => {
        if (cancelled) return
        setToken(response.data.token)
        const ssoUser: LoggedInUser = { username: 'whmcs-client', role: 'client' }
        window.localStorage.setItem(USER_KEY, JSON.stringify(ssoUser))
        setUser(ssoUser)
        setAuthenticated(true)
        if (response.data.service_id) {
          window.localStorage.setItem(SSO_SERVICE_KEY, response.data.service_id)
          setSsoService(response.data.service_id)
        }
        window.location.hash = '/services'
        setRoute('services')
      })
      .catch(() => {
        if (cancelled) return
        window.location.hash = '/login'
        setRoute('login')
      })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.lang = lang
    root.dir = dirFor(lang)
  }, [lang, langVersion])

  useEffect(() => {
    window.localStorage.setItem(LANG_KEY, lang)
    // Backstop for language switches that bypass setLangAndSyncCanned
    // (e.g. the custom-language fallback below): the canned layer's
    // language must never disagree with the UI language.
    syncCannedLang(lang)
  }, [lang])

  // §13: managed languages — fetch the list once at boot (when a token
  // exists) and register every custom language so the header toggle
  // offers it; a fetch failure leaves fa/en only. Also listen for
  // register/unregister events (e.g. a language deleted in Settings):
  // if the active language was unregistered, fall back to fa.
  useEffect(() => {
    if (initialSession().authenticated) {
      apiGet<{ languages?: Array<{ code: string; name: string; direction: string; strings?: Record<string, string> }> }>('/languages')
        .then((response) => {
          for (const language of response.data.languages ?? []) {
            if (language.code === 'fa' || language.code === 'en') continue
            if (language.direction !== 'rtl' && language.direction !== 'ltr') continue
            registerCustomLanguage(language.code, language.name, language.direction, language.strings ?? {})
          }
        })
        .catch(() => undefined)
    }
    const onChange = () => {
      setLangVersion((value) => value + 1)
      setLang((current) => (
        current !== 'fa' && current !== 'en' && !isCustomLanguage(current) ? 'fa' : current
      ))
    }
    window.addEventListener('autods-language-change', onChange)
    return () => window.removeEventListener('autods-language-change', onChange)
  }, [])

  // Re-apply the resolved theme on mount / when it changes — DOM only.
  // This MUST NOT persist the resolved value (see applyResolvedTheme):
  // the old applyTheme() call here overwrote a stored 'auto' mode with
  // the resolved light/dark on every boot.
  useEffect(() => applyResolvedTheme(theme), [theme])

  // §17: boot with a stored token — pull the server theme (the
  // applyTheme effect above runs first with the local theme; the fetch
  // overwrites it when it resolves, so the server wins cross-device).
  // Same for the calendar system (header popover, user 2026-11-30).
  useEffect(() => {
    if (initialSession().authenticated) {
      void syncThemeFromServer()
      void loadCalendarSystemFromServer().then((system) => {
        if (system) setCalendarSystemState(system)
      })
    }
  }, [])

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Shared sign-out (also used by the dead-session listener below).
  const doSignOut = useCallback(() => {
    clearToken()
    window.localStorage.removeItem(USER_KEY)
    window.localStorage.removeItem(SSO_SERVICE_KEY)
    setSsoService(null)
    setUser(null)
    setAuthenticated(false)
    window.location.hash = '/login'
    setRoute('login')
  }, [])

  // Dead session (black-page follow-up, user 2026-12-08): api.ts fires
  // this event on a 401 outside the login/reset pages. Signing out here
  // keeps the React auth state consistent — a bare hash change would
  // leave `authenticated` stale-true and the next navigation would
  // render a page whose fetches all 401 again.
  useEffect(() => {
    window.addEventListener('autods-session-expired', doSignOut)
    return () => window.removeEventListener('autods-session-expired', doSignOut)
  }, [doSignOut])

  const value = useMemo<AppState>(() => ({
    lang,
    setLang: setLangAndSyncCanned,
    dir: dirFor(lang),
    theme,
    toggleTheme: () => setTheme((current) => (current === 'dark' ? 'light' : 'dark')),
    route,
    navigate: (next: Route) => {
      window.location.hash = '/'+next
      setRoute(next)
    },
    authenticated,
    user,
    signIn: (token: string, nextUser: LoggedInUser) => {
      setToken(token)
      window.localStorage.setItem(USER_KEY, JSON.stringify(nextUser))
      setUser(nextUser)
      setAuthenticated(true)
      // §17: the server theme wins after login (no-op in canned-data mode).
      void syncThemeFromServer()
      void loadCalendarSystemFromServer().then((system) => {
        if (system) setCalendarSystemState(system)
      })
    },
    signOut: doSignOut,
    ssoService,
    calendarSystem,
    setCalendarSystem: (system: CalendarSystem) => {
      setCalendarSystemState(system)
      saveCalendarSystem(system)
    },
  }), [lang, setLangAndSyncCanned, langVersion, theme, route, authenticated, user, ssoService, calendarSystem])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp must be used inside AppProvider')
  return context
}
