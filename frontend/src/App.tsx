import { useEffect } from 'react'
import { AppProvider, useApp } from './context'
import { LiveProvider } from './live/LiveProvider'
import { AccentCycle } from './components/AccentCycle'
import { Layout, usePanelName } from './components/Layout'
import { LoginPage } from './components/LoginPage'
import { ResetPasswordPage } from './components/ResetPasswordPage'
import { useWeather } from './useWeather'
import type { WeatherState } from './weather'
import { DashboardPage } from './pages/DashboardPage'
import { ServicesPage } from './pages/ServicesPage'
import { CustomersPage } from './pages/CustomersPage'
import { SentNotificationsPage } from './pages/SentNotificationsPage'
import { PurchasedTrafficPage } from './pages/PurchasedTrafficPage'
import { CustomerGroupsPage } from './pages/CustomerGroupsPage'
import { ServiceGroupsPage } from './pages/ServiceGroupsPage'
import { ReportsPage } from './pages/ReportsPage'
import { DevicesPage } from './pages/DevicesPage'
import { DeviceActionsPage } from './pages/DeviceActionsPage'
import { ConsumedTrafficPage } from './pages/ConsumedTrafficPage'
import { ActionLogsPage } from './pages/ActionLogsPage'
import { ProfilePage } from './pages/ProfilePage'
import { AboutPage } from './pages/AboutPage'
import { DownloadsPage } from './pages/DownloadsPage'
import { UsageGuidePage } from './pages/UsageGuidePage'
import { NfsenPage } from './pages/NfsenPage'
import { TemplatesPage } from './pages/TemplatesPage'
import { PoliciesPage } from './pages/PoliciesPage'
import { NotificationsPage } from './pages/NotificationsPage'
import { AdminsPage } from './pages/AdminsPage'
import { AdminSessionsPage } from './pages/AdminSessionsPage'
import { RolesPage } from './pages/RolesPage'
import { AuditLogPage } from './pages/AuditLogPage'
import { SettingsPage } from './pages/SettingsPage'
import { ApiDocsPage } from './pages/ApiDocsPage'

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
  return (
    <Layout>
      {content()}
    </Layout>
  )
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
 * Owns the single `useWeather()` call: the login-page weather pill
 * reads the same weather state the app already fetches, so the pill
 * never triggers its own fetch — and the season feeds the accent
 * marks (AccentCycle publishes it on <html> for the accent CSS).
 * There is no animated background any more (user, 2026-12-07): the
 * only animation left is the accent marks' slow colour cycle.
 */
function AppShell() {
  const { season, weather } = useWeather()
  return (
    <>
      <AccentCycle season={season} />
      <CurrentPage weather={weather} />
    </>
  )
}
