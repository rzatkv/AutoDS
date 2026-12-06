import { useEffect } from 'react'
import { ANIMATION_PARTS } from './animationPrefs'
import { AppProvider, useApp } from './context'
import { LiveProvider } from './live/LiveProvider'
import { Layout, usePanelName } from './components/Layout'
import { LoginPage } from './components/LoginPage'
import { ResetPasswordPage } from './components/ResetPasswordPage'
import WeatherBackground, { getWeatherDisplayKind } from './components/WeatherBackground'
import { useWeather } from './useWeather'
import type { Season, WeatherState } from './weather'
import {
  AboutPage, ActionLogsPage, AdminSessionsPage, AdminsPage, ApiDocsPage, AuditLogPage, ConsumedTrafficPage,
  CustomerGroupsPage, CustomersPage, DashboardPage, DeviceActionsPage, DevicesPage,
  DownloadsPage, NfsenPage, NotificationsPage, PoliciesPage, ProfilePage, PurchasedTrafficPage,
  ReportsPage, SentNotificationsPage, ServiceGroupsPage, ServicesPage, SettingsPage,
  TemplatesPage, UsageGuidePage, RolesPage,
} from './pages'

function CurrentPage({ weather }: { weather: WeatherState }) {
  const { route, authenticated } = useApp()
  // Browser title follows the panel display name + locale (round 3,
  // item J): the fa name for the Persian UI, the en name for every
  // other locale. Runs on every page, including the login page.
  const panelName = usePanelName()
  useEffect(() => {
    document.title = panelName
  }, [panelName])
  if (route === 'login') return <LoginPage weather={weather} />
  // The reset page is public (the user arrives from the emailed link
  // without a session); it must render before the auth guard.
  if (route === 'reset-password') return <ResetPasswordPage />
  // Auth guard: unauthenticated users always land on the login page —
  // including in demo mode (the 2026-11-29 redirect: no direct boot).
  if (!authenticated) return <LoginPage />
  const content = () => {
    switch (route) {
      case 'services': return <ServicesPage />
      case 'customers': return <CustomersPage />
      case 'sent-notifications': return <SentNotificationsPage />
      case 'purchased-traffic': return <PurchasedTrafficPage />
      case 'customer-groups': return <CustomerGroupsPage />
      case 'service-groups': return <ServiceGroupsPage />
      case 'reports': return <ReportsPage />
      case 'devices': return <DevicesPage />
      case 'device-actions': return <DeviceActionsPage />
      case 'consumed-traffic': return <ConsumedTrafficPage />
      case 'action-logs': return <ActionLogsPage />
      case 'profile': return <ProfilePage />
      case 'about': return <AboutPage />
      case 'downloads': return <DownloadsPage />
      case 'usage-guide': return <UsageGuidePage />
      case 'nfsen': return <NfsenPage />
      case 'templates': return <TemplatesPage />
      case 'policies': return <PoliciesPage />
      case 'notifications': return <NotificationsPage />
      case 'admins': return <AdminsPage />
      case 'admin-sessions': return <AdminSessionsPage />
      case 'roles': return <RolesPage />
      case 'audit': return <AuditLogPage />
      case 'settings': return <SettingsPage />
      case 'api-docs': return <ApiDocsPage />
      default: return <DashboardPage />
    }
  }
  return <Layout>{content()}</Layout>
}

export default function App() {
  return (
    <LiveProvider>
      <AppProvider>
        <AppShell />
      </AppProvider>
    </LiveProvider>
  )
}

/**
 * Owns the single `useWeather()` call (it used to live in
 * AppBackground): the background scene AND the login-page weather
 * pill read the same weather state, so the pill never triggers its
 * own fetch and never disagrees with the scene.
 */
function AppShell() {
  const { season, weather } = useWeather()
  return (
    <>
      <AppBackground season={season} weather={weather} />
      <CurrentPage weather={weather} />
    </>
  )
}

/** Seasonal + live-weather background (user, 2026-12-02). Lives under
 * AppProvider so it can read the route. The scene renders on ALL pages
 * INCLUDING login: the login container is transparent with a
 * translucent hero-gradient wash (login.css), so the trees show around
 * the form/hero, never over it (the login orbs stay as-is). The layer
 * sits in the existing `.app-bg` div (fixed, z-index 0,
 * pointer-events none, aria-hidden) behind the `.layout` shell.
 *
 * Animation settings (user, 2026-12-04) — THE CONTRACT the scene
 * reads: (a) `animationParts` is passed as a prop to
 * `WeatherBackground`; (b) every part is published on `<html>` as
 * `data-anim-<part>` = "1" when ON, "0" when OFF, for ALL 10 parts.
 * The scene only READS these attributes, never sets them; this
 * component is the single writer. */
function AppBackground({ season, weather }: { season: Season; weather: WeatherState }) {
  const { animationParts } = useApp()
  useEffect(() => {
    const root = document.documentElement
    for (const part of ANIMATION_PARTS) {
      root.setAttribute(`data-anim-${part}`, animationParts[part] ? '1' : '0')
    }
  }, [animationParts])
  return (
    <div
      className="app-bg"
      data-testid="app-background"
      data-season={season}
      data-weather={getWeatherDisplayKind(weather)}
      aria-hidden="true"
    >
      <WeatherBackground season={season} weather={weather} animationParts={animationParts} />
    </div>
  )
}
