import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { dirFor, isCustomLanguage, registerCustomLanguage, type Lang } from './i18n'
import { applyResolvedTheme, initialTheme, syncThemeFromServer, type Theme } from './theme'
import { getStoredCalendarSystem, loadCalendarSystemFromServer, saveCalendarSystem } from './calendarPrefs'
import { getStoredAnimationParts, loadAnimationPartsFromServer, saveAnimationParts, type AnimationPartId, type AnimationParts } from './animationPrefs'
import { type CalendarSystem } from './calendar'
import { apiGet, apiPost, clearToken, getToken, setToken } from './api'
import { setMockDemoLang } from './mockData'

const LANG_KEY = 'autods.lang'

function initialLang(): Lang {
  const stored = window.localStorage.getItem(LANG_KEY)
  const lang = stored ? stored : 'fa'
  // Demo-data language (round 3): the mock localizes display strings at
  // the mockGet boundary, so sync its language here at boot and on every
  // switch (setLangAndSyncMock below) — synchronously, so no live tick
  // can read a stale language between the switch and the localStorage
  // write in the effect below.
  setMockDemoLang(lang)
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
   * demo/mock mode — see calendarPrefs.ts). */
  calendarSystem: CalendarSystem
  setCalendarSystem: (system: CalendarSystem) => void
  /** Animation settings (user, 2026-12-04): per-admin on/off per
   * scene part, persisted per admin (server in real mode,
   * localStorage in demo/mock mode — see animationPrefs.ts). */
  animationParts: AnimationParts
  setAnimationPart: (part: AnimationPartId, on: boolean) => void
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
  // Unknown or empty hash lands on the login page — including in demo
  // mode (the 2026-11-29 redirect: the demo boots to the login page,
  // never straight into the dashboard).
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
 * auto-sign-in — demo mode included (the 2026-11-29 redirect removed
 * the demo direct-boot: the demo login page is the entry point).
 * Idempotent, so StrictMode's double-invoked initializer is harmless.
 */
function initialSession(): { authenticated: boolean; user: LoggedInUser | null } {
  const token = getToken()
  return { authenticated: token !== null, user: token ? restoreUser() : null }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initialLang)
  // Demo-data language (round 3): the mock localizes display strings at
  // the mockGet boundary — keep its language in sync synchronously on
  // every switch, so no live tick can read a stale language. The
  // localStorage effect below is the backstop for switches that bypass
  // this wrapper (e.g. the custom-language fallback).
  const setLangAndSyncMock = useCallback((next: Lang) => {
    setMockDemoLang(next)
    setLang(next)
  }, [])
  const [langVersion, setLangVersion] = useState(0)
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const [calendarSystem, setCalendarSystemState] = useState<CalendarSystem>(getStoredCalendarSystem)
  const [animationParts, setAnimationPartsState] = useState<AnimationParts>(getStoredAnimationParts)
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
    // Backstop for language switches that bypass setLangAndSyncMock
    // (e.g. the custom-language fallback below): the mock's language
    // must never disagree with the UI language.
    setMockDemoLang(lang)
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
  // Same for the calendar system (header popover, user 2026-11-30)
  // and the animation parts (user, 2026-12-04).
  useEffect(() => {
    if (initialSession().authenticated) {
      void syncThemeFromServer()
      void loadCalendarSystemFromServer().then((system) => {
        if (system) setCalendarSystemState(system)
      })
      void loadAnimationPartsFromServer().then((parts) => {
        if (parts) setAnimationPartsState(parts)
      })
    }
  }, [])

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const value = useMemo<AppState>(() => ({
    lang,
    setLang: setLangAndSyncMock,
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
      // §17: the server theme wins after login (no-op in demo/mock mode).
      void syncThemeFromServer()
      void loadCalendarSystemFromServer().then((system) => {
        if (system) setCalendarSystemState(system)
      })
      void loadAnimationPartsFromServer().then((parts) => {
        if (parts) setAnimationPartsState(parts)
      })
    },
    signOut: () => {
      clearToken()
      window.localStorage.removeItem(USER_KEY)
      window.localStorage.removeItem(SSO_SERVICE_KEY)
      setSsoService(null)
      setUser(null)
      setAuthenticated(false)
      window.location.hash = '/login'
      setRoute('login')
    },
    ssoService,
    calendarSystem,
    setCalendarSystem: (system: CalendarSystem) => {
      setCalendarSystemState(system)
      saveCalendarSystem(system)
    },
    animationParts,
    setAnimationPart: (part: AnimationPartId, on: boolean) => {
      const next: AnimationParts = { ...animationParts, [part]: on }
      setAnimationPartsState(next)
      saveAnimationParts(next)
    },
  }), [lang, setLangAndSyncMock, langVersion, theme, route, authenticated, user, ssoService, calendarSystem, animationParts])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp must be used inside AppProvider')
  return context
}
