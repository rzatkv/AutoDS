import type { ReactNode } from 'react'
import { useApp, type Route } from '../context'
import { t, type TranslationKey } from '../i18n'
import { ThemePicker } from './ThemePicker' // THEME PORT: LMP 40-preset picker (see theme.ts)

const navItems: Array<{ route: Route; labelKey: TranslationKey }> = [
  { route: 'dashboard', labelKey: 'dashboard' },
  { route: 'services', labelKey: 'services' },
  { route: 'service-detail', labelKey: 'serviceDetail' },
  { route: 'usage', labelKey: 'usageAlerts' },
  { route: 'analyzer', labelKey: 'analyzer' },
  { route: 'reports', labelKey: 'reports' },
  { route: 'devices', labelKey: 'devices' },
  { route: 'nfsen', labelKey: 'nfsenSources' },
  { route: 'templates', labelKey: 'commandTemplates' },
  { route: 'policies', labelKey: 'policies' },
  { route: 'notifications', labelKey: 'notifications' },
  { route: 'admins', labelKey: 'adminsRoles' },
  { route: 'audit', labelKey: 'auditLog' },
  { route: 'system-log', labelKey: 'systemLog' },
  { route: 'settings', labelKey: 'settings' },
  { route: 'profile', labelKey: 'profile' },
]

export function LanguageToggle() {
  const { lang, setLang } = useApp()
  return (
    <button
      type="button"
      data-testid="language-toggle"
      aria-label={t(lang, 'language')}
      onClick={() => setLang(lang === 'fa' ? 'en' : 'fa')}
      className="rounded-lg border border-slate-300 px-3 py-1 text-sm dark:border-slate-600"
    >
      {lang === 'fa' ? 'EN' : 'FA'}
    </button>
  )
}

export function ThemeToggle() {
  const { lang, theme, toggleTheme } = useApp()
  return (
    <button
      type="button"
      data-testid="theme-toggle"
      aria-label={t(lang, 'theme')}
      onClick={toggleTheme}
      className="rounded-lg border border-slate-300 px-3 py-1 text-sm dark:border-slate-600"
    >
      {theme === 'dark' ? t(lang, 'light') : t(lang, 'dark')}
    </button>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  const { lang, route, navigate, signOut } = useApp()
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 md:flex">
      <aside className="w-full border-b border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900 md:w-64 md:shrink-0 md:border-b-0 md:border-e md:p-5">
        <div className="mb-5 flex items-center justify-between">
          <span className="gradient-text text-lg font-bold">{t(lang, 'appName')}</span>
        </div>
        <nav data-testid="main-nav" className="flex flex-wrap gap-1 md:block md:space-y-1">
          {navItems.map((item) => (
            <button
              key={item.route}
              type="button"
              data-testid={`nav-${item.route}`}
              onClick={() => navigate(item.route)}
              className={`w-full rounded-lg px-3 py-2 text-start text-sm hover:bg-brand-50 dark:hover:bg-slate-800 ${
                route === item.route ? 'bg-brand-100 font-semibold text-brand-700 dark:bg-slate-800' : ''
              }`}
            >
              {t(lang, item.labelKey)}
            </button>
          ))}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <h1 data-testid="page-title" className="text-base font-semibold">
            {t(lang, navItems.find((item) => item.route === route)?.labelKey || 'dashboard')}
          </h1>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <ThemeToggle />
            {/* THEME PORT: LMP-style preset picker — one place, reachable from every page. */}
            <ThemePicker />
            <button
              type="button"
              data-testid="logout"
              onClick={signOut}
              className="rounded-lg bg-slate-900 px-3 py-1 text-sm text-white dark:bg-slate-100 dark:text-slate-900"
            >
              {t(lang, 'logout')}
            </button>
          </div>
        </header>
        <main className="flex-1 p-4 md:p-6">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">{children}</div>
        </main>
      </div>
    </div>
  )
}
