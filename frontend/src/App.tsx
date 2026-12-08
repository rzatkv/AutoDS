import { useEffect } from 'react'
import { AppProvider, useApp } from './context'
import { LiveProvider } from './live/LiveProvider'
import { Layout, usePanelName } from './components/Layout'
import { LoginPage } from './components/LoginPage'
import { ResetPasswordPage } from './components/ResetPasswordPage'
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
import { AccentCycle } from './components/AccentCycle'
import { ErrorBoundary } from './components/ErrorBoundary'

function CurrentPage() {
  const { route, authenticated } = useApp()
  // Browser title follows the panel display name + locale (round 3,
  // item J): the fa name for the Persian UI, the en name for every
  // other locale. Runs on every page, including the login page.
  const panelName = usePanelName()
  useEffect(() => {
    document.title = panelName
  }, [panelName])
  if (route === 'login') return <LoginPage />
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
 * Full revert to the pre-seasonal look (user, 2026-12-07): the
 * seasonal/live-weather system is gone — no weather pill, no
 * weather settings, no seasonal scene or accent marks. The login
 * page and settings are exactly like the pre-seasonal state.
 *
 * One thing came back (user, 2026-12-07 ~21:12): the
 * light, slow accent-colour cycle ONLY — <AccentCycle /> publishes
 * html[data-accent-cycle] and the accent gradient drifts in hue.
 * No marks, no season, no blobs, no weather.
 */
function AppShell() {
  // ErrorBoundary is the last-resort guard (black-page fix, user
  // 2026-12-08): it only catches a future render crash so it shows a
  // reload card instead of a black page. The crashes themselves are
  // fixed at the source (useLiveQuery + /admins shape).
  const { lang } = useApp()
  return (
    <>
      <AccentCycle />
      <ErrorBoundary lang={lang}>
        <CurrentPage />
      </ErrorBoundary>
    </>
  )
}