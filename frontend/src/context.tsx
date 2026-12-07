import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { dirFor, isCustomLanguage, registerCustomLanguage, type Lang } from './i18n'
import { applyResolvedTheme, initialTheme, syncThemeFromServer, type Theme } from './theme'
import { getStoredCalendarSystem, loadCalendarSystemFromServer, saveCalendarSystem } from './calendarPrefs'
import { getStoredAnimationParts, getStoredAnimationScope, getStoredGlobalAnimationParts, loadAnimationSettingsFromServer, resolveAnimationParts, saveAnimationParts, saveAnimationScope, type AnimationPartId, type AnimationParts, type AnimationScope } from './animationPrefs'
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
   * localStorage in demo/mock mode — see animationPrefs.ts).
   * Scope (user, 2026-12-06): 'global' (default) means the ONE
   * shared set applies to everyone; 'per_admin' means each admin's
   * own set. Only an admin may change the scope; in global mode a
   * non-admin's toggles are locked (isAnimationLocked). */
  animationParts: AnimationParts
  setAnimationPart: (part: AnimationPartId, on: boolean) => void
  animationScope: AnimationScope
  setAnimationScope: (scope: AnimationScope) => void
  /** False when scope is global and the current user is not an admin
   * — the Settings toggles render disabled with the global note. */
  isAnimationLocked: boolean
  canEditAnimationParts: boolean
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
  const [animationParts, setAnimationPartsState] = useState<AnimationParts>(() =>
    resolveAnimationParts(getStoredAnimationScope(), getStoredGlobalAnimationParts(), getStoredAnimationParts()))
  const [animationScope, setAnimationScopeState] = useState<AnimationScope>(getStoredAnimationScope)
  // Server roles/permissions of the current admin (GET /auth/me) — the
  // animation lock must follow these, not the login-time user.role
  // (see loadMeRoles below).
  const [meRoles, setMeRoles] = useState<string[]>([])
  const [mePermissions, setMePermissions] = useState<string[]>([])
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

  // Animation scope (user, 2026-12-06): pull scope + EFFECTIVE parts
  // from the server in real mode; in demo/mock mode resolve locally
  // from the three stored keys (scope + global parts + personal
  // parts). Used on mount, after sign-in, and after a scope flip.
  const loadAnimationSettings = useCallback(async () => {
    const fromServer = await loadAnimationSettingsFromServer()
    if (fromServer) {
      setAnimationScopeState(fromServer.scope)
      setAnimationPartsState(fromServer.parts)
      return
    }
    const scope = getStoredAnimationScope()
    setAnimationScopeState(scope)
    setAnimationPartsState(resolveAnimationParts(scope, getStoredGlobalAnimationParts(), getStoredAnimationParts()))
  }, [])
  // Pull the current admin's roles/permissions from the server (GET
  // /auth/me). Used on mount, after sign-in, and after a scope flip —
  // same moments as loadAnimationSettings. In demo/mock mode the mock
  // answers roles ['super_admin'], so the demo admin stays unlocked.
  const loadMeRoles = useCallback(async () => {
    try {
      const { data } = await apiGet<{ roles?: unknown; permissions?: unknown }>('/auth/me')
      const roles = Array.isArray(data?.roles) ? data.roles.filter((r): r is string => typeof r === 'string') : []
      const perms = Array.isArray(data?.permissions) ? data.permissions.filter((p): p is string => typeof p === 'string') : []
      setMeRoles(roles)
      setMePermissions(perms)
    } catch {
      // Fail closed: keep the previous roles (possibly none), so the
      // animation toggles stay locked rather than wrongly editable.
    }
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
  // and the animation scope + parts (user, 2026-12-04 / 2026-12-06).
  useEffect(() => {
    if (initialSession().authenticated) {
      void syncThemeFromServer()
      void loadCalendarSystemFromServer().then((system) => {
        if (system) setCalendarSystemState(system)
      })
      void loadAnimationSettings()
      void loadMeRoles()
    }
  }, [loadAnimationSettings, loadMeRoles])

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Animation edit right (2026-12-07): settings.manage holders edit the
  // shared set in global mode; everyone else sees locked toggles + note.
  const canManageAnimation = meRoles.includes('super_admin') || mePermissions.includes('settings.manage')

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
      void loadAnimationSettings()
      void loadMeRoles()
    },
    signOut: () => {
      clearToken()
      window.localStorage.removeItem(USER_KEY)
      window.localStorage.removeItem(SSO_SERVICE_KEY)
      setSsoService(null)
      setUser(null)
      setMeRoles([])
      setMePermissions([])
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
      // Route the write by scope: in global mode the admin edits the
      // shared global set (global key locally; the server routes the
      // PUT the same way); in per_admin mode the caller's own set.
      saveAnimationParts(next, animationScope)
    },
    animationScope,
    setAnimationScope: (scope: AnimationScope) => {
      setAnimationScopeState(scope)
      // Await the scope PUT before reloading, so the reload reads the
      // new scope (in demo/mock mode the PUT is a no-op and the local
      // resolve runs immediately).
      void saveAnimationScope(scope).then(() => loadAnimationSettings())
    },
    // Locked when the scope is global and the current admin may not
    // manage settings. The gate follows the SERVER's roles/permissions
    // (GET /auth/me via loadMeRoles) — NOT the login-time user.role
    // from localStorage: the real login response carries no role, so
    // user.role is undefined and the toggles locked for everyone,
    // super admin included. Same gate as the backend: settings.manage,
    // with super_admin implying every permission (see usePermissions).
    isAnimationLocked: animationScope === 'global' && !canManageAnimation,
    canEditAnimationParts: !(animationScope === 'global' && !canManageAnimation),
  }), [lang, setLangAndSyncMock, langVersion, theme, route, authenticated, user, ssoService, calendarSystem, animationParts, animationScope, loadAnimationSettings, meRoles, mePermissions, loadMeRoles, canManageAnimation])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp must be used inside AppProvider')
  return context
}
