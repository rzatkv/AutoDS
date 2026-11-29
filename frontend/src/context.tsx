import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { dirFor, type Lang } from './i18n'
import { applyTheme, initialTheme, type Theme } from './theme'
import { clearToken, getToken, setToken } from './api'
import { DEMO_TOKEN, DEMO_USER, isDemoMode } from './config'

export type Route =
  | 'login' | 'register' | 'dashboard' | 'services' | 'usage'
  | 'reports' | 'profile' | 'nfsen' | 'templates' | 'policies'
  | 'service-detail' | 'analyzer' | 'devices' | 'admins' | 'settings'
  | 'notifications' | 'audit' | 'system-log'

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
}

const AppContext = createContext<AppState | null>(null)

const USER_KEY = 'autods.user'

const ALL_ROUTES: Route[] = [
  'login', 'register', 'dashboard', 'services', 'usage',
  'reports', 'profile', 'nfsen', 'templates', 'policies',
  'service-detail', 'analyzer', 'devices', 'admins', 'settings',
  'notifications', 'audit', 'system-log',
]

const DEMO_USER_STATE: LoggedInUser = {
  username: DEMO_USER.username,
  role: DEMO_USER.role,
  email: DEMO_USER.email,
}

function routeFromHash(): Route {
  const value = window.location.hash.replace('#/', '') as Route
  const route = ALL_ROUTES.includes(value) ? value : (isDemoMode() ? 'dashboard' : 'login')
  // Demo mode has no login screen: login/register routes land on the dashboard.
  if (isDemoMode() && (route === 'login' || route === 'register')) return 'dashboard'
  return route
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
 * Initial session. In demo mode the app auto-authenticates as the demo
 * user on boot (mock token, no login screen); otherwise a stored token
 * restores the session, or the user is anonymous.
 * Idempotent, so StrictMode's double-invoked initializer is harmless.
 */
function initialSession(): { authenticated: boolean; user: LoggedInUser | null } {
  if (isDemoMode()) {
    if (!getToken()) setToken(DEMO_TOKEN)
    return { authenticated: true, user: DEMO_USER_STATE }
  }
  const token = getToken()
  return { authenticated: token !== null, user: token ? restoreUser() : null }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>('fa')
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const [route, setRoute] = useState<Route>(routeFromHash)
  const [authenticated, setAuthenticated] = useState<boolean>(() => initialSession().authenticated)
  const [user, setUser] = useState<LoggedInUser | null>(() => initialSession().user)

  useEffect(() => {
    const root = document.documentElement
    root.lang = lang
    root.dir = dirFor(lang)
  }, [lang])

  useEffect(() => applyTheme(theme), [theme])

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Demo boot: a login/register/empty hash is rewritten to the dashboard
  // (the route state already maps it; this keeps the URL honest too).
  useEffect(() => {
    if (!isDemoMode()) return
    const hash = window.location.hash.replace('#/', '')
    if (hash === '' || hash === 'login' || hash === 'register') {
      window.location.hash = '/dashboard'
    }
  }, [])

  const value = useMemo<AppState>(() => ({
    lang,
    setLang,
    dir: dirFor(lang),
    theme,
    toggleTheme: () => setTheme((current) => (current === 'dark' ? 'light' : 'dark')),
    route,
    navigate: (next: Route) => {
      const target = isDemoMode() && (next === 'login' || next === 'register') ? 'dashboard' : next
      window.location.hash = '/'+target
      setRoute(target)
    },
    authenticated,
    user,
    signIn: (token: string, nextUser: LoggedInUser) => {
      setToken(token)
      window.localStorage.setItem(USER_KEY, JSON.stringify(nextUser))
      setUser(nextUser)
      setAuthenticated(true)
    },
    signOut: () => {
      // Demo mode has no login to go back to: sign-out returns to the
      // dashboard as the demo user instead of showing a login screen.
      if (isDemoMode()) {
        setToken(DEMO_TOKEN)
        window.localStorage.setItem(USER_KEY, JSON.stringify(DEMO_USER_STATE))
        setUser(DEMO_USER_STATE)
        setAuthenticated(true)
        window.location.hash = '/dashboard'
        setRoute('dashboard')
        return
      }
      clearToken()
      window.localStorage.removeItem(USER_KEY)
      setUser(null)
      setAuthenticated(false)
      window.location.hash = '/login'
      setRoute('login')
    },
  }), [lang, theme, route, authenticated, user])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp must be used inside AppProvider')
  return context
}
