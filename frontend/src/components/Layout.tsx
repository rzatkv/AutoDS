import { useEffect, useState, type ReactNode } from 'react'
import { useApp, type Route } from '../context'
import { isDemoMode } from '../config'
import { t, type TranslationKey } from '../i18n'
import { ThemePicker } from './ThemePicker' // THEME PORT: LMP 40-preset picker (see theme.ts)
import { InstallButton } from '../pwa/InstallButton'
import { LiveBadge } from '../live/LiveBadge'
import { useLive } from '../live/LiveProvider'

/**
 * App shell mirrored on LicenseManagerPro's Layout.js: glass sidebar
 * with accordion nav groups, sticky glass topbar (hamburger + demo
 * badge + live badge + install button + language/theme/profile
 * controls), the page content as the only scroll region, a mobile
 * drawer (≤1024px) with backdrop, and a mobile bottom nav.
 *
 * Groups (LMP v3.0.6 rationale — ask "what IS this?" per item):
 * Overview = read-only monitoring; Services = the service domain
 * (services, detail, devices, NfSen sources); Management = the
 * take-action areas (templates, policies, admins, system log).
 * Settings and Profile are top-level links, like LMP's Settings.
 */
type NavItem = { route: Route; labelKey: TranslationKey }
type NavGroup = { id: string; labelKey: TranslationKey; routes: Route[]; items: NavItem[] }

const GROUPS: NavGroup[] = [
  {
    id: 'overview', labelKey: 'navOverview',
    routes: ['dashboard', 'usage', 'analyzer', 'reports', 'notifications', 'audit'],
    items: [
      { route: 'dashboard', labelKey: 'dashboard' },
      { route: 'usage', labelKey: 'usageAlerts' },
      { route: 'analyzer', labelKey: 'analyzer' },
      { route: 'reports', labelKey: 'reports' },
      { route: 'notifications', labelKey: 'notifications' },
      { route: 'audit', labelKey: 'auditLog' },
    ],
  },
  {
    id: 'services', labelKey: 'navServicesGroup',
    routes: ['services', 'service-detail', 'devices', 'nfsen'],
    items: [
      { route: 'services', labelKey: 'services' },
      { route: 'service-detail', labelKey: 'serviceDetail' },
      { route: 'devices', labelKey: 'devices' },
      { route: 'nfsen', labelKey: 'nfsenSources' },
    ],
  },
  {
    id: 'management', labelKey: 'navManagement',
    routes: ['templates', 'policies', 'admins', 'system-log'],
    items: [
      { route: 'templates', labelKey: 'commandTemplates' },
      { route: 'policies', labelKey: 'policies' },
      { route: 'admins', labelKey: 'adminsRoles' },
      { route: 'system-log', labelKey: 'systemLog' },
    ],
  },
]

const TOP_LEVEL: NavItem[] = [
  { route: 'settings', labelKey: 'settings' },
  { route: 'profile', labelKey: 'profile' },
]

/** Mobile bottom nav (LMP v2.3, ≤1024px only): the five most-used sections. */
const BOTTOM_NAV: NavItem[] = [
  { route: 'dashboard', labelKey: 'dashboard' },
  { route: 'services', labelKey: 'services' },
  { route: 'usage', labelKey: 'usageAlerts' },
  { route: 'notifications', labelKey: 'notifications' },
  { route: 'settings', labelKey: 'settings' },
]

export function LanguageToggle() {
  const { lang, setLang } = useApp()
  return (
    <button
      type="button"
      data-testid="language-toggle"
      aria-label={t(lang, 'language')}
      onClick={() => setLang(lang === 'fa' ? 'en' : 'fa')}
      className="layout-topbar-btn"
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
      className="layout-topbar-btn"
    >
      {theme === 'dark' ? t(lang, 'light') : t(lang, 'dark')}
    </button>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  const { lang, route, navigate, signOut, user } = useApp()
  const { lastUpdated, live } = useLive()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})

  const activeGroup = GROUPS.find((group) => group.routes.includes(route))
  const isGroupOpen = (id: string) =>
    openGroups[id] !== undefined ? openGroups[id] : activeGroup?.id === id

  // The active page's group stays open when navigating to it.
  useEffect(() => {
    if (activeGroup) {
      setOpenGroups((prev) =>
        prev[activeGroup.id] ? prev : { ...prev, [activeGroup.id]: true },
      )
    }
  }, [route]) // eslint-disable-line react-hooks/exhaustive-deps

  // Escape closes the mobile drawer (listener only while it is open).
  useEffect(() => {
    if (!sidebarOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sidebarOpen])

  const navLink = (item: NavItem, sublink = false) => (
    <button
      key={item.route}
      type="button"
      data-testid={`nav-${item.route}`}
      onClick={() => { navigate(item.route); setSidebarOpen(false) }}
      className={`layout-nav-link${sublink ? ' layout-nav-sublink' : ''}${route === item.route ? ' active' : ''}`}
    >
      <span>{t(lang, item.labelKey)}</span>
    </button>
  )

  return (
    <div className="layout">
      <aside className={`layout-sidebar ${sidebarOpen ? 'open' : ''}`}>
        <button
          type="button"
          className="layout-sidebar-close"
          aria-label={t(lang, 'close')}
          onClick={() => setSidebarOpen(false)}
        >
          ×
        </button>
        <div className="layout-brand">
          <span className="layout-brand-mark" aria-hidden="true">A</span>
          <span className="gradient-text">{t(lang, 'appName')}</span>
        </div>
        <nav data-testid="main-nav">
          {GROUPS.map((group) => {
            const open = isGroupOpen(group.id)
            const active = activeGroup?.id === group.id
            return (
              <div key={group.id} className="layout-nav-group">
                <button
                  type="button"
                  className={`layout-nav-group-btn${open ? ' open' : ''}${active ? ' active-group' : ''}`}
                  aria-expanded={open}
                  onClick={() =>
                    setOpenGroups((prev) => ({ ...prev, [group.id]: !open }))
                  }
                >
                  <span>{t(lang, group.labelKey)}</span>
                  <span className="layout-nav-chevron" aria-hidden="true">⌄</span>
                </button>
                <div className={`layout-nav-submenu${open ? ' open' : ''}`}>
                  {group.items.map((item) => navLink(item, true))}
                </div>
              </div>
            )
          })}
          {TOP_LEVEL.map((item) => navLink(item))}
        </nav>
      </aside>
      <div
        className="layout-main"
        onClick={(event) => {
          // Any tap on the content area closes the drawer.
          if (sidebarOpen && !(event.target as HTMLElement).closest('.layout-hamburger')) {
            setSidebarOpen(false)
          }
        }}
      >
        <header className="layout-topbar">
          <button
            type="button"
            className="layout-hamburger"
            aria-label={t(lang, 'menu')}
            onClick={() => setSidebarOpen((value) => !value)}
          >
            <span /><span /><span />
          </button>
          <h1 data-testid="page-title" className="layout-page-title">
            {t(lang, GROUPS.flatMap((g) => g.items).concat(TOP_LEVEL).find((i) => i.route === route)?.labelKey || 'dashboard')}
          </h1>
          <div className="layout-topbar-right">
            {isDemoMode() && (
              <span data-testid="demo-badge" className="layout-demo-badge">{t(lang, 'demo')}</span>
            )}
            <LiveBadge
              labels={{ live: t(lang, 'live'), updated: t(lang, 'lastUpdated') }}
              lastUpdated={lastUpdated}
              live={live}
            />
            <InstallButton />
            <LanguageToggle />
            <ThemeToggle />
            {/* THEME PORT: LMP-style preset picker — one place, reachable from every page. */}
            <ThemePicker />
            {user && (
              <span data-testid="header-user" className="layout-user-chip" title={user.email || user.username}>
                {user.username}
              </span>
            )}
            <button
              type="button"
              data-testid="logout"
              onClick={signOut}
              className="layout-logout-btn"
            >
              {t(lang, 'logout')}
            </button>
          </div>
        </header>
        <main className="layout-content">
          <div className="page-enter">
            <div data-testid="page-grid" className="page-grid grid grid-cols-1 gap-4 lg:grid-cols-2">{children}</div>
          </div>
        </main>
      </div>
      <nav className="layout-bottomnav" aria-label={t(lang, 'menu')}>
        {BOTTOM_NAV.map((item) => (
          <button
            key={item.route}
            type="button"
            data-testid={`nav-bottom-${item.route}`}
            onClick={() => navigate(item.route)}
            className={`layout-bottomnav-link${route === item.route ? ' active' : ''}`}
          >
            <span className="layout-bottomnav-label">{t(lang, item.labelKey)}</span>
          </button>
        ))}
      </nav>
      {sidebarOpen && (
        <div
          className="layout-backdrop"
          role="button"
          aria-label={t(lang, 'close')}
          tabIndex={0}
          onClick={() => setSidebarOpen(false)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') setSidebarOpen(false)
          }}
        />
      )}
    </div>
  )
}
