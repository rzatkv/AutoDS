import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { dirFor, type Lang } from './i18n'
import { applyTheme, initialTheme, type Theme } from './theme'
import { clearToken, getToken, setToken } from './api'

export type Route =
  | 'login' | 'register' | 'dashboard' | 'services' | 'usage'
  | 'reports' | 'profile' | 'nfsen' | 'templates' | 'policies'
  | 'service-detail' | 'analyzer' | 'devices' | 'admins' | 'settings'
  | 'notifications' | 'audit' | 'system-log'

export type LoggedInUser = {
  username: string
  role?: string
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

function routeFromHash(): Route {
  const value = window.location.hash.replace('#/', '') as Route
  return ALL_ROUTES.includes(value) ? value : 'login'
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

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>('fa')
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const [route, setRoute] = useState<Route>(routeFromHash)
  // A stored token restores the session on load; without it the user is anonymous.
  const [authenticated, setAuthenticated] = useState<boolean>(() => getToken() !== null)
  const [user, setUser] = useState<LoggedInUser | null>(() => (getToken() ? restoreUser() : null))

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

  const value = useMemo<AppState>(() => ({
    lang,
    setLang,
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
    },
    signOut: () => {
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
