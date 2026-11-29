import { AppProvider, useApp } from './context'
import { Layout } from './components/Layout'
import {
  DashboardPage, LoginPage, RegisterPage, ServicesPage, UsagePage,
  ReportsPage, ProfilePage, NfsenPage, TemplatesPage, PoliciesPage,
} from './pages'

function CurrentPage() {
  const { route } = useApp()
  if (route === 'login') return <LoginPage />
  if (route === 'register') return <RegisterPage />
  const content = () => {
    switch (route) {
      case 'services': return <ServicesPage />
      case 'usage': return <UsagePage />
      case 'reports': return <ReportsPage />
      case 'profile': return <ProfilePage />
      case 'nfsen': return <NfsenPage />
      case 'templates': return <TemplatesPage />
      case 'policies': return <PoliciesPage />
      default: return <DashboardPage />
    }
  }
  return <Layout>{content()}</Layout>
}

export default function App() {
  return (
    <AppProvider>
      <CurrentPage />
    </AppProvider>
  )
}
