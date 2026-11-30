import { AppProvider, useApp } from './context'
import { LiveProvider } from './live/LiveProvider'
import { Layout } from './components/Layout'
import { LoginPage } from './components/LoginPage'
import { ResetPasswordPage } from './components/ResetPasswordPage'
import {
  DashboardPage, ServicesPage, UsagePage,
  ReportsPage, ProfilePage, NfsenPage, TemplatesPage, PoliciesPage,
} from './pages'
import {
  AdminsPage, AuditLogPage, CustomersPage, DevicesPage, NotificationsPage,
  ServiceDetailPage, ServiceGroupsPage, SettingsPage, SystemLogPage,
} from './pages-extra'

function CurrentPage() {
  const { route, authenticated } = useApp()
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
      case 'service-detail': return <ServiceDetailPage />
      case 'customers': return <CustomersPage />
      case 'service-groups': return <ServiceGroupsPage />
      case 'usage': return <UsagePage />
      case 'reports': return <ReportsPage />
      case 'devices': return <DevicesPage />
      case 'profile': return <ProfilePage />
      case 'nfsen': return <NfsenPage />
      case 'templates': return <TemplatesPage />
      case 'policies': return <PoliciesPage />
      case 'notifications': return <NotificationsPage />
      case 'admins': return <AdminsPage />
      case 'audit': return <AuditLogPage />
      case 'system-log': return <SystemLogPage />
      case 'settings': return <SettingsPage />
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
