import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { dirFor, type Lang } from './i18n'
import { applyTheme, initialTheme, type Theme } from './theme'

export type Route =
  | 'login' | 'register' | 'dashboard' | 'services' | 'usage'
  | 'reports' | 'profile' | 'nfsen' | 'templates' | 'policies'

type AppState = {
  lang: Lang
  setLang: (lang: Lang) => void
  dir: 'rtl' | 'ltr'
  theme: Theme
  toggleTheme: () => void
  route: Route
  navigate: (route: Route) => void
  authenticated: boolean
  signIn: () => void
  signOut: () => void
}

const AppContext = createContext<AppState | null>(null)

function routeFromHash(): Route {
  const value = window.location.hash.replace('#/', '') as Route
  const allowed: Route[] = [
    'login', 'register', 'dashboard', 'services', 'usage',
    'reports', 'profile', 'nfsen', 'templates', 'policies',
  ]
  return allowed.includes(value) ? value : 'login'
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>('fa')
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const [route, setRoute] = useState<Route>(routeFromHash)
  const [authenticated, setAuthenticated] = useState(false)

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
    signIn: () => setAuthenticated(true),
    signOut: () => {
      setAuthenticated(false)
      window.location.hash = '/login'
      setRoute('login')
    },
  }), [lang, theme, route, authenticated])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp must be used inside AppProvider')
  return context
}
