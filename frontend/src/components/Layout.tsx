import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Bell, BookOpen, Check, ChevronDown, ClipboardList, Cpu, Download, FileText, Globe, History, Info, KeyRound, Layers, LayoutDashboard, LogOut, Mail, MonitorSmartphone, Moon, Radio, ScrollText, Server, Settings, ShieldCheck, SlidersHorizontal, Sun, User, Users, Wallet, X } from 'lucide-react'
import { useApp, type Route } from '../context'
import { usePermissions } from '../pages/RolesPage'
import { isDemoMode } from '../config'
import { formatDateTimeInSystem, listCustomLanguages, t, type Lang, type TranslationKey } from '../i18n'
import { LiveBadge } from '../live/LiveBadge'
import { useLive } from '../live/LiveProvider'
import {
  THEME_CHANGE_EVENT, applyThemeFull, initialCustom, initialMode,
  initialPreset, initialTheme, resolveMode, type Theme, type ThemeMode,
} from '../theme'
import { SEVERITY_LABEL, useLiveQuery } from './widgets'
import { AlertDetailModal } from './Modal'
import { CalendarButton } from './CalendarPopover'
import type { Alert, ServiceItem } from '../mockData'

/**
 * App shell: glass sidebar
 * with accordion nav groups, sticky glass topbar (hamburger + global
 * search + demo badge + live badge + bell + theme
 * toggle + language menu + preset picker + profile menu), the page
 * content as the only scroll region, a mobile drawer (≤1024px) with
 * backdrop, and a mobile bottom nav with a sliding pill.
 *
 * LMP parity notes (2026-11-29):
 * - Every nav link and group button carries one 18px lucide icon
 *   (LMP v3.0.4: lucide-react is the single icon source); the bottom
 *   nav uses 20px icons. The old text-only nav is gone.
 * - No page title in the topbar (LMP v2.3.0 spec: "no page title in
 *   header — page heading below suffices"); pages carry their own
 *   PageIntro heading. The freed space is the global search, like LMP.
 * - All topbar controls are exactly 38px (LMP v3.0.12 slice B) so
 *   every glyph shares one center line.
 * - The theme toggle is LMP's animated sun/moon icon button cycling
 *   light → dark → auto (not a text button, not a light/dark flip).
 * - Language is LMP's globe icon + dropdown with a ✓ on the active
 *   language (not an EN/FA text toggle).
 * - Profile is LMP's avatar + dropdown (Profile, Settings, Logout),
 *   not a username chip + logout text button.
 *
 * Groups (LMP v3.0.6 rationale — ask "what IS this?" per item):
 * Overview = read-only monitoring; Services = the service domain
 * (services, detail, devices, NfSen servers); Management = the
 * take-action areas (templates, policies, admins, system log).
 * Settings and Profile are top-level links, like LMP's Settings.
 */
type NavItem = { route: Route; labelKey: TranslationKey }
type NavGroup = { id: string; labelKey: TranslationKey; icon: ReactNode; routes: Route[]; items: NavItem[] }

/** One 18px lucide icon per route — the single icon source, like LMP. */
const ROUTE_ICONS: Record<Route, ReactNode> = {
  login: <User size={18} />,
  dashboard: <LayoutDashboard size={18} />,
  services: <Server size={18} />,
  reports: <FileText size={18} />,
  profile: <User size={18} />,
  nfsen: <Radio size={18} />,
  templates: <ClipboardList size={18} />,
  policies: <ShieldCheck size={18} />,
  customers: <Users size={18} />,
  'service-groups': <Layers size={18} />,
  devices: <Cpu size={18} />,
  admins: <Users size={18} />,
  'admin-sessions': <MonitorSmartphone size={18} />,
  settings: <Settings size={18} />,
  'api-docs': <FileText size={18} />,
  notifications: <Bell size={18} />,
  audit: <ScrollText size={18} />,
  'sent-notifications': <Mail size={18} />,
  'purchased-traffic': <Wallet size={18} />,
  'customer-groups': <Users size={18} />,
  'device-actions': <ClipboardList size={18} />,
  'consumed-traffic': <History size={18} />,
  'action-logs': <ScrollText size={18} />,
  roles: <KeyRound size={18} />,
  about: <Info size={18} />,
  downloads: <Download size={18} />,
  'usage-guide': <BookOpen size={18} />,
  // Public route, never in the nav — the Record still needs the key.
  'reset-password': <KeyRound size={18} />,
}

const GROUPS: NavGroup[] = [
  {
    id: 'customers', labelKey: 'navCustomers', icon: <Users size={18} />,
    routes: ['customers', 'purchased-traffic', 'customer-groups', 'sent-notifications'],
    items: [
      { route: 'customers', labelKey: 'customers' },
      { route: 'purchased-traffic', labelKey: 'purchasedTraffic' },
      { route: 'customer-groups', labelKey: 'customerGroups' },
      { route: 'sent-notifications', labelKey: 'sentNotifications' },
    ],
  },
  {
    id: 'services', labelKey: 'navServicesGroup', icon: <Server size={18} />,
    routes: ['services', 'service-groups'],
    items: [
      { route: 'services', labelKey: 'services' },
      { route: 'service-groups', labelKey: 'serviceGroups' },
    ],
  },
  {
    id: 'devices', labelKey: 'navDevices', icon: <Cpu size={18} />,
    routes: ['devices', 'device-actions', 'nfsen', 'consumed-traffic', 'action-logs'],
    items: [
      { route: 'devices', labelKey: 'devices' },
      { route: 'device-actions', labelKey: 'deviceActions' },
      { route: 'nfsen', labelKey: 'nfsenServers' },
      { route: 'consumed-traffic', labelKey: 'consumedTraffic' },
      { route: 'action-logs', labelKey: 'actionLogs' },
    ],
  },
  {
    id: 'overview', labelKey: 'navOverview', icon: <LayoutDashboard size={18} />,
    routes: ['reports', 'notifications', 'audit'],
    items: [
      { route: 'reports', labelKey: 'reports' },
      { route: 'notifications', labelKey: 'notifications' },
      { route: 'audit', labelKey: 'activityHistory' },
    ],
  },
  {
    id: 'management', labelKey: 'navManagement', icon: <SlidersHorizontal size={18} />,
    routes: ['templates', 'policies', 'admins', 'roles', 'admin-sessions'],
    items: [
      { route: 'templates', labelKey: 'commandTemplates' },
      { route: 'policies', labelKey: 'policies' },
      { route: 'admins', labelKey: 'admins' },
      { route: 'roles', labelKey: 'roles' },
      // Admin sessions (round 18): admin-only — the sidebar and the
      // global search both hide it from non-admins (see the filters
      // below); the page itself denies non-admins too.
      { route: 'admin-sessions', labelKey: 'adminSessions' },
    ],
  },
]

// Profile is NOT in the sidebar any more (widgets round): the page
// and route stay, reachable from the header avatar dropdown.
const TOP_LEVEL: NavItem[] = [
  { route: 'dashboard', labelKey: 'dashboard' },
  { route: 'settings', labelKey: 'settings' },
  { route: 'api-docs', labelKey: 'apiDocs' },
  { route: 'downloads', labelKey: 'downloads' },
  { route: 'usage-guide', labelKey: 'usageGuide' },
  { route: 'about', labelKey: 'about' },
]

/** Mobile bottom nav (LMP v2.3, ≤1024px only): the five most-used sections. */
const BOTTOM_NAV: NavItem[] = [
  { route: 'dashboard', labelKey: 'dashboard' },
  { route: 'services', labelKey: 'services' },
  { route: 'reports', labelKey: 'reports' },
  { route: 'notifications', labelKey: 'notifications' },
  { route: 'settings', labelKey: 'settings' },
]

/** Dismiss on outside tap / Escape — LMP's shared useDismiss hook,
 * inlined here (Layout owns three dropdowns; the bell's portaled panel
 * uses its own two-ref variant below). */
function useDismissOnOutsideOrEscape(
  enabled: boolean,
  ref: RefObject<HTMLElement>,
  onDismiss: () => void,
) {
  useEffect(() => {
    if (!enabled) return
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onDismiss()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [enabled, ref, onDismiss])
}

/** Language menu (LMP LanguageMenu.js): a globe icon button opening a
 * dropdown of the available languages, with a ✓ on the active one. */
export function LanguageToggle() {
  const { lang, setLang } = useApp()
  const [open, setOpen] = useState(false)
  const [customVersion, setCustomVersion] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  useDismissOnOutsideOrEscape(open, rootRef, () => setOpen(false))
  // Re-read the managed list when a custom language is registered or
  // removed (Settings, or the boot fetch in context.tsx).
  useEffect(() => {
    const onChange = () => setCustomVersion((value) => value + 1)
    window.addEventListener('autods-language-change', onChange)
    return () => window.removeEventListener('autods-language-change', onChange)
  }, [])
  const options: { code: Lang; name: string }[] = [
    { code: 'fa', name: 'فارسی' },
    { code: 'en', name: 'English' },
    ...listCustomLanguages().map((language) => ({ code: language.code as Lang, name: language.name })),
  ]
  void customVersion
  return (
    <div className="language-menu" ref={rootRef}>
      <button
        type="button"
        data-testid="language-toggle"
        className="language-menu-button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t(lang, 'language')}
        title={t(lang, 'language')}
      >
        <Globe size={18} aria-hidden="true" />
      </button>
      {open && (
        <div className="language-menu-dropdown" role="menu">
          {options.map((option) => (
            <button
              key={option.code}
              type="button"
              role="menuitemradio"
              aria-checked={lang === option.code}
              data-testid={`language-option-${option.code}`}
              className={lang === option.code ? 'active' : ''}
              onClick={() => { setLang(option.code); setOpen(false) }}
            >
              <span className="language-menu-name">{option.name}</span>
              <span className="language-menu-check" aria-hidden="true">{lang === option.code ? <Check size={16} aria-hidden="true" /> : null}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Animated light/dark/auto toggle (LMP ThemeToggle.js): one click
 * cycles the mode; the sun/moon icons cross-fade and rotate via CSS,
 * and an "A" badge marks auto mode. The mode lives in theme.ts
 * (applyThemeFull); this button re-reads it on the theme-change event
 * so the picker and the toggle never disagree. */
export function ThemeToggle() {
  const { lang } = useApp()
  const [mode, setMode] = useState<ThemeMode>(() => initialMode())
  const [resolved, setResolved] = useState<Theme>(() => initialTheme())
  useEffect(() => {
    const sync = () => {
      setMode(initialMode())
      setResolved(initialTheme())
    }
    window.addEventListener(THEME_CHANGE_EVENT, sync)
    return () => window.removeEventListener(THEME_CHANGE_EVENT, sync)
  }, [])
  const cycle = () => {
    const next: ThemeMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'auto' : 'light'
    applyThemeFull(next, initialPreset(), initialCustom())
    setMode(next)
    setResolved(resolveMode(next))
  }
  const label = mode === 'auto' ? t(lang, 'auto') : mode === 'dark' ? t(lang, 'dark') : t(lang, 'light')
  return (
    <button
      type="button"
      data-testid="theme-toggle"
      className={`theme-toggle theme-toggle-${resolved}`}
      onClick={cycle}
      title={`${t(lang, 'theme')}: ${label}`}
      aria-label={`${t(lang, 'theme')}: ${label}`}
    >
      <span className="theme-toggle-track">
        <Sun className="theme-toggle-sun" size={18} />
        <Moon className="theme-toggle-moon" size={18} />
      </span>
      {mode === 'auto' && <span className="theme-toggle-auto">A</span>}
    </button>
  )
}

type SearchItem = { group: 'pages' | 'services'; title: string; sub: string; route: Route }

/** Global search in the header (LMP GlobalSearch.js): searches pages
 * and services in one box. Dropdown results, click navigates,
 * keyboard navigable (↑/↓ + Enter + Esc). AutoDS has no /search API —
 * the index is local: nav pages + the live service list. */
export function GlobalSearch() {
  const { lang, navigate } = useApp()
  const { isAdmin } = usePermissions()
  const { data: svcData } = useLiveQuery<{ services: ServiceItem[] }>('/services', { services: [] })
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  useDismissOnOutsideOrEscape(open, rootRef, () => setOpen(false))

  const pages: SearchItem[] = [
    ...GROUPS.flatMap((group) =>
      group.items
        // Admin sessions is admin-only: never a search result for
        // anyone who cannot open the page.
        .filter((item) => item.route !== 'admin-sessions' || isAdmin)
        .map((item) => ({
          group: 'pages' as const,
          title: t(lang, item.labelKey),
          sub: t(lang, group.labelKey),
          route: item.route,
        })),
    ),
    ...TOP_LEVEL.map((item) => ({
      group: 'pages' as const,
      title: t(lang, item.labelKey),
      sub: t(lang, item.labelKey),
      route: item.route,
    })),
  ]
  const services: SearchItem[] = svcData.services.map((service) => ({
    group: 'services' as const,
    title: service.public_id,
    sub: [service.customer, service.package].filter(Boolean).join(' · '),
    route: 'services' as Route,
  }))
  const q = query.trim().toLowerCase()
  const flat: SearchItem[] =
    q.length >= 2
      ? [...pages, ...services].filter(
          (item) => item.title.toLowerCase().includes(q) || item.sub.toLowerCase().includes(q),
        )
      : []
  const grouped: SearchItem[] = [
    ...flat.filter((item) => item.group === 'pages'),
    ...flat.filter((item) => item.group === 'services'),
  ]

  const go = (item: SearchItem) => {
    setOpen(false)
    setQuery('')
    navigate(item.route)
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      setOpen(false)
      setQuery('')
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((a) => (grouped.length ? Math.min(a + 1, grouped.length - 1) : 0))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (event.key === 'Enter' && grouped.length && grouped[active]) {
      event.preventDefault()
      go(grouped[active])
    }
  }

  const showDropdown = open && q.length >= 2
  return (
    <div className="global-search" ref={rootRef} data-testid="global-search">
      <div className="global-search-box">
        <span className="global-search-icon" aria-hidden="true">⌕</span>
        <input
          type="search"
          data-testid="global-search-input"
          value={query}
          placeholder={t(lang, 'searchPlaceholder')}
          aria-label={t(lang, 'searchPlaceholder')}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); setActive(0) }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        {query && (
          <button
            type="button"
            className="global-search-clear"
            data-testid="global-search-clear"
            aria-label={t(lang, 'close')}
            onClick={() => { setQuery(''); setActive(0) }}
          ><X size={16} aria-hidden="true" /></button>
        )}
      </div>
      {showDropdown && (
        <div className="global-search-dropdown" role="listbox">
          {grouped.length === 0 && (
            <div className="global-search-empty">{t(lang, 'noResults')}</div>
          )}
          {(['pages', 'services'] as const).map((group) => {
            const items = grouped.filter((item) => item.group === group)
            if (items.length === 0) return null
            return (
              <div key={group} className="global-search-group">
                <div className="global-search-group-label">
                  {group === 'pages' ? t(lang, 'searchPages') : t(lang, 'searchServices')}
                </div>
                {items.map((item) => {
                  const idx = grouped.indexOf(item)
                  return (
                    <button
                      key={`${item.group}-${item.title}`}
                      type="button"
                      role="option"
                      aria-selected={idx === active}
                      data-testid="global-search-item"
                      className={`global-search-item${idx === active ? ' active' : ''}`}
                      onMouseEnter={() => setActive(idx)}
                      onClick={() => go(item)}
                    >
                      <span className="global-search-item-icon" aria-hidden="true">
                        {item.group === 'pages' ? <FileText size={16} /> : <Server size={16} />}
                      </span>
                      <span className="global-search-item-text">
                        <span className="global-search-item-title">{item.title}</span>
                        {item.sub && <span className="global-search-item-sub">{item.sub}</span>}
                      </span>
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function severityDot(severity: Alert['severity']): string {
  if (severity === 'critical') return 'notif-error'
  if (severity === 'warning') return 'notif-warning'
  return 'notif-success'
}

/** Bell icon in the topbar with an unread-count badge and a dropdown
 * panel (LMP NotificationsBell.js). The panel is portaled to
 * document.body and clamped inside the viewport — the topbar's
 * backdrop-filter makes it the containing block for fixed descendants,
 * so an absolutely-positioned panel would land offset and clip.
 * Alerts come from the live /usage/alerts feed (same source as the
 * AlertsWidget); read state is local only. */
export function NotificationsBell() {
  const { lang, calendarSystem, navigate } = useApp()
  const { data } = useLiveQuery<{ alerts: Alert[] }>('/usage/alerts', { alerts: [] })
  const [open, setOpen] = useState(false)
  const [readIds, setReadIds] = useState<ReadonlySet<number>>(new Set())
  const [ringing, setRinging] = useState(false)
  const [selectedAlert, setSelectedAlert] = useState<Alert | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [panelStyle, setPanelStyle] = useState<CSSProperties | null>(null)

  const alerts = data.alerts ?? []
  const unread = alerts.filter((alert) => !readIds.has(alert.id))

  useEffect(() => {
    if (!open) return
    const place = () => {
      const btn = btnRef.current
      if (!btn) return
      const rect = btn.getBoundingClientRect()
      const width = Math.min(360, window.innerWidth - 16)
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
      setPanelStyle({ left: `${left}px`, top: `${rect.bottom + 8}px`, width: `${width}px` })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  // Dismiss on outside tap / Escape. The panel is portaled, so it is
  // NOT inside wrapperRef — clicks inside it are checked against the
  // panel element itself.
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (wrapperRef.current?.contains(target)) return
      if (panelRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const markAllRead = () => setReadIds(new Set(alerts.map((alert) => alert.id)))
  const openAlert = (alert: Alert) => {
    setReadIds((prev) => new Set(prev).add(alert.id))
    setOpen(false)
    setSelectedAlert(alert)
  }

  return (
    <div className="notif-bell" ref={wrapperRef}>
      <button
        type="button"
        data-testid="notifications-bell"
        className={`notif-bell-btn${ringing ? ' bell-ringing' : ''}`}
        ref={btnRef}
        aria-label={t(lang, 'notifications')}
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value)
          setRinging(true)
          window.setTimeout(() => setRinging(false), 600)
        }}
      >
        <Bell size={20} />
        {unread.length > 0 && (
          <span key={unread.length} className="notif-badge" data-testid="notif-badge">
            {unread.length > 9 ? '9+' : unread.length}
          </span>
        )}
      </button>
      {open && createPortal(
        <div
          className="notif-panel"
          role="menu"
          ref={panelRef}
          data-testid="notif-panel"
          style={panelStyle || undefined}
        >
          <div className="notif-panel-head">
            <strong>{t(lang, 'notifications')}</strong>
            <button type="button" className="notif-mark-all" data-testid="notif-mark-all" onClick={markAllRead}>
              {t(lang, 'markAllRead')}
            </button>
          </div>
          {alerts.length === 0 ? (
            <p className="notif-empty">{t(lang, 'noNotifications')}</p>
          ) : (
            <ul className="notif-list">
              {alerts.map((alert) => (
                <li key={alert.id}>
                  <button
                    type="button"
                    data-testid="notif-item"
                    className={`notif-item${readIds.has(alert.id) ? '' : ' unread'}`}
                    onClick={() => openAlert(alert)}
                  >
                    <span className={`notif-dot ${severityDot(alert.severity)}`} />
                    <span className="notif-text">
                      <span className="notif-title">
                        {alert.threshold_percent}% · {alert.service_public_id}
                      </span>
                      <span className="notif-message">{t(lang, SEVERITY_LABEL[alert.severity])}</span>
                      <span className="notif-time">
                        {formatDateTimeInSystem(alert.triggered_at, calendarSystem, lang)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="notif-view-all"
            data-testid="notif-view-all"
            onClick={() => { setOpen(false); navigate('notifications') }}
          >
            {t(lang, 'viewAll')}
          </button>
        </div>,
        document.body,
      )}
      {selectedAlert && <AlertDetailModal alert={selectedAlert} onClose={() => setSelectedAlert(null)} />}
    </div>
  )
}

/** Header profile menu (LMP ProfileMenu.js): avatar (initials) with a
 * dropdown — Profile, Settings, Logout — plus a head row with the
 * name, email and role. */
export function ProfileMenu() {
  const { lang, navigate, signOut, user } = useApp()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useDismissOnOutsideOrEscape(open, rootRef, () => setOpen(false))

  if (!user) return null
  const name = user.username || user.email || '?'
  const initials =
    name
      .split(/[@\s._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join('') || '?'
  const role = user.role ?? ''

  return (
    <div className="profile-menu" ref={rootRef}>
      <button
        type="button"
        data-testid="profile-menu-button"
        className="profile-menu-button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={name}
        title={name}
      >
        <span className="profile-menu-avatar profile-menu-initials" aria-hidden="true">{initials}</span>
      </button>
      {open && (
        <div className="profile-menu-dropdown" role="menu">
          <div className="profile-menu-head">
            <span className="profile-menu-avatar profile-menu-initials" aria-hidden="true">{initials}</span>
            <div className="profile-menu-head-text">
              <span className="profile-menu-name">{name}</span>
              {user.email && <span className="profile-menu-email">{user.email}</span>}
              {role && <span className="profile-menu-role">{role}</span>}
            </div>
          </div>
          <button
            type="button"
            role="menuitem"
            data-testid="profile-menu-profile"
            onClick={() => { setOpen(false); navigate('profile') }}
          >
            <User size={16} aria-hidden="true" /> {t(lang, 'profile')}
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="profile-menu-settings"
            onClick={() => { setOpen(false); navigate('settings') }}
          >
            <Settings size={16} aria-hidden="true" /> {t(lang, 'settings')}
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="logout"
            className="profile-menu-logout"
            onClick={() => { setOpen(false); signOut() }}
          >
            <LogOut size={16} aria-hidden="true" /> {t(lang, 'logout')}
          </button>
        </div>
      )}
    </div>
  )
}

/** Panel display name (round 3, item J): the admin-set name from the
 * public GET /settings/panel-name, resolved per locale — the fa name
 * only when the UI is Persian, the en name for every other locale
 * (user, 2026-12-01 ~12:02). While the fetch is pending or fails, the
 * built-in display name (i18n appName) shows, so the brand never
 * renders empty. The server already resolves empty stored values to
 * the defaults; the fallback here covers the pre-fetch state. */
export function usePanelName(): string {
  const { lang } = useApp()
  const { data } = useLiveQuery<{ panel_name_fa: string; panel_name_en: string }>(
    '/settings/panel-name', { panel_name_fa: '', panel_name_en: '' },
  )
  const custom = lang === 'fa' ? data.panel_name_fa : data.panel_name_en
  return (custom || '').trim() || t(lang, 'appName')
}

export function Layout({ children }: { children: ReactNode }) {
  const { lang, route, navigate } = useApp()
  const { isAdmin } = usePermissions()
  const panelName = usePanelName()
  const { lastUpdated, live } = useLive()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const NAV_GROUPS_KEY = 'autods.nav.groups'
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem(NAV_GROUPS_KEY)
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {}
    } catch {
      return {}
    }
  })
  const toggleGroup = (id: string, open: boolean) => {
    setOpenGroups((prev) => {
      const next = { ...prev, [id]: open }
      try { window.localStorage.setItem(NAV_GROUPS_KEY, JSON.stringify(next)) } catch { /* non-browser */ }
      return next
    })
  }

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

  // Telegram-style bottom nav (LMP v3.0.5): a sliding pill highlights
  // the active item. Measured with getBoundingClientRect (direction-safe
  // in RTL — offsetLeft is not), re-measured on navigation, language
  // change and resize; the pill animates with a CSS transition.
  const bottomNavRef = useRef<HTMLElement>(null)
  const [navPill, setNavPill] = useState({ left: 0, width: 0, visible: false })
  useLayoutEffect(() => {
    const measure = () => {
      const nav = bottomNavRef.current
      if (!nav) return
      const active = nav.querySelector('.layout-bottomnav-link.active')
      if (!active) {
        setNavPill((value) => (value.visible ? { ...value, visible: false } : value))
        return
      }
      const navRect = nav.getBoundingClientRect()
      const rect = (active as HTMLElement).getBoundingClientRect()
      setNavPill({ left: rect.left - navRect.left + 6, width: Math.max(0, rect.width - 12), visible: true })
    }
    measure()
    const timer = window.setTimeout(measure, 300) // after fonts settle
    window.addEventListener('resize', measure)
    return () => { window.clearTimeout(timer); window.removeEventListener('resize', measure) }
  }, [route, lang])

  const navLink = (item: NavItem, sublink = false) => (
    <button
      key={item.route}
      type="button"
      data-testid={`nav-${item.route}`}
      onClick={() => { navigate(item.route); setSidebarOpen(false) }}
      className={`layout-nav-link${sublink ? ' layout-nav-sublink' : ''}${route === item.route ? ' active' : ''}`}
    >
      <span className="layout-nav-icon">{ROUTE_ICONS[item.route]}</span>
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
          <X size={16} aria-hidden="true" />
        </button>
        <div className="layout-brand">
          <img className="layout-brand-logo" src={`${import.meta.env.BASE_URL}logo.svg`} alt="AutoDS" />
          <span className="gradient-text">{panelName}</span>
        </div>
        <nav data-testid="main-nav">
          {/* Dashboard always first, above all collapsible groups. */}
          {navLink(TOP_LEVEL[0])}
          {GROUPS.map((group) => {
            // Admin sessions is admin-only: the link never renders for
            // anyone who cannot open the page.
            const items = group.items.filter((item) => item.route !== 'admin-sessions' || isAdmin)
            if (items.length === 0) return null
            const open = isGroupOpen(group.id)
            const active = activeGroup?.id === group.id
            return (
              <div key={group.id} className="layout-nav-group">
                <button
                  type="button"
                  className={`layout-nav-group-btn${open ? ' open' : ''}${active ? ' active-group' : ''}`}
                  aria-expanded={open}
                  onClick={() => toggleGroup(group.id, !open)}
                >
                  <span className="layout-nav-icon">{group.icon}</span>
                  <span>{t(lang, group.labelKey)}</span>
                  <ChevronDown size={16} className="layout-nav-chevron" aria-hidden="true" />
                </button>
                <div className={`layout-nav-submenu${open ? ' open' : ''}`}>
                  {items.map((item) => navLink(item, true))}
                </div>
              </div>
            )
          })}
          {TOP_LEVEL.slice(1).map((item) => navLink(item))}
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
          <div className="layout-search">
            <GlobalSearch />
          </div>
          <div className="layout-topbar-right">
            {isDemoMode() && (
              <span data-testid="demo-badge" className="layout-demo-badge">{t(lang, 'demo')}</span>
            )}
            <LiveBadge
              labels={{ live: t(lang, 'live'), updated: t(lang, 'lastUpdated') }}
              lastUpdated={lastUpdated}
              live={live}
              lang={lang}
            />
            <div dir="ltr" className="header-cal-bell-group">
              <CalendarButton />
              <NotificationsBell />
            </div>
            <ThemeToggle />
            <LanguageToggle />
            <ProfileMenu />
          </div>
        </header>
        <main className="layout-content">
          <div className="page-enter">
            <div data-testid="page-grid" className="page-grid grid grid-cols-1 gap-4 lg:grid-cols-2">{children}</div>
          </div>
        </main>
      </div>
      <nav className="layout-bottomnav" aria-label={t(lang, 'menu')} ref={bottomNavRef}>
        {navPill.visible && (
          <span className="layout-bottomnav-indicator" aria-hidden="true" style={{ transform: `translateX(${navPill.left}px)`, width: navPill.width }} />
        )}
        {BOTTOM_NAV.map((item) => (
          <button
            key={item.route}
            type="button"
            data-testid={`nav-bottom-${item.route}`}
            onClick={() => navigate(item.route)}
            className={`layout-bottomnav-link${route === item.route ? ' active' : ''}`}
          >
            <span className="layout-bottomnav-icon">{ROUTE_ICONS[item.route]}</span>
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
