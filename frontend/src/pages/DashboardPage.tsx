import {
  ActiveDevicesWidget, HighUsageWidget, HourlyTrafficWidget, LastPackagesWidget,
  RecentCustomersWidget, ServiceStatusWidget, WidgetShell, useDashboardLayout,
  useLiveQuery,
} from '../components/widgets'
import { useApp } from '../context'
import { isCannedDataMode } from '../config'
import { t } from '../i18n'
import { type DashboardWidgetId } from '../dashboardLayout'
import { PageIntro } from './shared'
import { Gauge, Package, Server, ShieldCheck, ShieldOff, Users } from 'lucide-react'
import type { ReactNode } from 'react'

/** Dashboard (widgets round, user 2026-11-30): EXACTLY 4 stat cards and
 * EXACTLY 6 widgets — nothing else. The old usage-chart, alerts and
 * news widgets are gone entirely (user correction «فقط ویجت ها و کارت
 * هایی که گفتم رو بزار»); the old analyzer/peak/top-consumers blocks
 * are gone too — the hourly chart replaces them. Widgets reorder by
 * pointer-dragging the grip, resize by pointer-dragging the corner
 * handle (width commits as a 1-or-2-column span, height as pixels —
 * the backend's size contract), and collapse from the chevron; the
 * layout persists per admin (GET/PUT /dashboard/layout, localStorage
 * fallback). */
export function DashboardPage() {
  const { lang, navigate } = useApp()
  const stats = useLiveQuery<{
    active_services: number
    inactive_services: number
    active_customers_with_active_service: number
    customers_with_expired_or_deleted_service: number
  }>('/dashboard/stats', {
    active_services: 0, inactive_services: 0,
    active_customers_with_active_service: 0, customers_with_expired_or_deleted_service: 0,
  })
  const layout = useDashboardLayout()
  const widgetBody: Record<DashboardWidgetId, ReactNode> = {
    'service-status': <ServiceStatusWidget />,
    'recent-customers': <RecentCustomersWidget />,
    'high-usage': <HighUsageWidget />,
    'active-devices': <ActiveDevicesWidget />,
    'last-packages': <LastPackagesWidget />,
    'hourly-traffic': <HourlyTrafficWidget />,
  }
  const widgetTitle: Record<DashboardWidgetId, string> = {
    'service-status': t(lang, 'serviceStatusGroups'),
    'recent-customers': t(lang, 'recentCustomers'),
    'high-usage': t(lang, 'highUsageServices'),
    'active-devices': t(lang, 'activeDevices'),
    'last-packages': t(lang, 'lastActivatedPackages'),
    'hourly-traffic': t(lang, 'hourlyTraffic'),
  }
  const widgetIcon: Record<DashboardWidgetId, ReactNode> = {
    'service-status': <Server size={16} />,
    'recent-customers': <Users size={16} />,
    'high-usage': <Gauge size={16} />,
    'active-devices': <Server size={16} />,
    'last-packages': <Package size={16} />,
    'hourly-traffic': <Gauge size={16} />,
  }
  return (
    <>
      <PageIntro title={t(lang, 'dashboard')} note={isCannedDataMode() ? t(lang, 'cannedOnly') : undefined} />
      <div className="dashboard-summary col-span-full" data-testid="dashboard-summary">
        {([
          { tone: 'green', icon: <Server size={20} />, label: t(lang, 'totalActiveServices'), value: stats.data.active_services, testId: 'summary-active-services', action: () => navigate('services') },
          { tone: 'rose', icon: <ShieldOff size={20} />, label: t(lang, 'totalInactiveServices'), value: stats.data.inactive_services, testId: 'summary-inactive-services', action: () => navigate('services') },
          { tone: 'violet', icon: <Users size={20} />, label: t(lang, 'activeCustomersWithService'), value: stats.data.active_customers_with_active_service, testId: 'summary-active-customers', action: () => navigate('customers') },
          { tone: 'blue', icon: <ShieldCheck size={20} />, label: t(lang, 'customersExpiredOrDeleted'), value: stats.data.customers_with_expired_or_deleted_service, testId: 'summary-expired-customers', action: () => navigate('customers') },
        ] as const).map((box) => (
          <button key={box.testId} type="button" data-testid={box.testId}
            className={`summary-box summary-box--${box.tone}`} onClick={box.action}>
            <span className="summary-icon">{box.icon}</span>
            <span className="summary-text">
              <h2>{box.label}</h2>
              <p>{box.value}</p>
            </span>
            <span className="summary-deco" aria-hidden="true">{box.icon}</span>
          </button>
        ))}
      </div>
      <div className="col-span-full dashboard-widgets" data-testid="dashboard-widgets">
        {layout.layout.order.map((id) => {
          const widgetId = id as DashboardWidgetId
          if (!widgetBody[widgetId]) return null
          return (
            <WidgetShell
              key={widgetId}
              id={widgetId}
              title={widgetTitle[widgetId]}
              icon={widgetIcon[widgetId]}
              testId={`widget-${widgetId}`}
              layout={layout}
              onCollapse={layout.setCollapsed}
              onSizeChange={layout.setSize}
              onDragStart={layout.onDragStart}
              onDragEnd={layout.onDragEnd}
              onDropOn={layout.onDropOn}
              onDragOverWidget={layout.onDragOverWidget}
            >
              {widgetBody[widgetId]}
            </WidgetShell>
          )
        })}
      </div>
    </>
  )
}
