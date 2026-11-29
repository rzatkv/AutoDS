import { AppProvider, useApp } from './context'
import { isDemoMode } from './config'
import { LiveProvider } from './live/LiveProvider'
import { Layout } from './components/Layout'
import {
  DashboardPage, LoginPage, RegisterPage, ServicesPage, UsagePage,
  ReportsPage, ProfilePage, NfsenPage, TemplatesPage, PoliciesPage,
} from './pages'
import {
  AdminsPage, AnalyzerPage, AuditLogPage, DevicesPage, NotificationsPage,
  ServiceDetailPage, SettingsPage, SystemLogPage,
} from './pages-extra'

function CurrentPage() {
  const { route, authenticated } = useApp()
  // Demo mode never shows the login/register screens (context maps those
  // routes to the dashboard already; this is the belt-and-braces guard).
  const effectiveRoute = isDemoMode() && (route === 'login' || route === 'register')
    ? 'dashboard'
    : route
  if (effectiveRoute === 'login') return <LoginPage />
  if (effectiveRoute === 'register') return <RegisterPage />
  // Auth guard: unauthenticated users always land on the login page.
  if (!authenticated) return <LoginPage />
  const content = () => {
    switch (effectiveRoute) {
      case 'services': return <ServicesPage />
      case 'service-detail': return <ServiceDetailPage />
      case 'usage': return <UsagePage />
      case 'analyzer': return <AnalyzerPage />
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
        <CurrentPage />
      </AppProvider>
    </LiveProvider>
  )
}
