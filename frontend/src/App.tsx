import { useEffect } from 'react'
import { AppProvider, useApp } from './context'
import { LiveProvider } from './live/LiveProvider'
import { Layout, usePanelName } from './components/Layout'
import { LoginPage } from './components/LoginPage'
import { ResetPasswordPage } from './components/ResetPasswordPage'
import {
  AboutPage, ActionLogsPage, AdminsPage, ApiDocsPage, AuditLogPage, ConsumedTrafficPage,
  CustomerGroupsPage, CustomersPage, DashboardPage, DeviceActionsPage, DevicesPage,
  DownloadsPage, NfsenPage, NotificationsPage, PoliciesPage, ProfilePage, PurchasedTrafficPage,
  ReportsPage, SentNotificationsPage, ServiceGroupsPage, ServicesPage, SettingsPage,
  TemplatesPage, UsageGuidePage, RolesPage,
} from './pages'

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
        {/* App-wide animated background (styles.css .app-bg): fixed
            aurora blobs behind the glass UI on every page. The login
            page adds its own drifting orbs on top of this layer. */}
        <div className="app-bg" data-testid="app-background" aria-hidden="true">
          <span className="app-bg-blob app-bg-blob-1" />
          <span className="app-bg-blob app-bg-blob-2" />
          <span className="app-bg-blob app-bg-blob-3" />
        </div>
        <CurrentPage />
      </AppProvider>
    </LiveProvider>
  )
}
