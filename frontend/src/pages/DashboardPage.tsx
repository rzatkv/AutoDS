import { Chart } from '../components/Chart'
import { AlertDetailModal, AlertsListModal, ServiceDetailModal } from '../components/Modal'
import { AlertsWidget, Card, ReportsWidget, ServiceStatusWidget, UsageChart, UsageWidget, useCappedList, useLiveQuery, useWidgetRows } from '../components/widgets'
import { useApp } from '../context'
import { formatBytes, t } from '../i18n'
import { type Alert, type ServiceItem } from '../mockData'
import { DataTable, EmptyState, LoadState, PageIntro } from './shared'
import { Bell, Server, ShieldCheck, ShieldOff, TrendingUp } from 'lucide-react'
import { useState } from 'react'


export function DashboardPage() {
  const { lang, navigate } = useApp()
  const series = useLiveQuery<{ rows: Array<{ period: string; bytes_total: number }> }>(
    '/usage/series?granularity=daily', { rows: [] },
  )
  const services = useLiveQuery<{ services: ServiceItem[] }>('/services', { services: [] })
  const alerts = useLiveQuery<{ alerts: Alert[] }>('/usage/alerts', { alerts: [] })
  const [alertsOpen, setAlertsOpen] = useState(false)
  const [selectedAlert, setSelectedAlert] = useState<Alert | null>(null)
  // Usage analyzer, absorbed here (dedup-ux round §2): the standalone
  // Usage page and the analyzer inside Reports are gone — the series
  // with its granularity switch and the peak + top-consumers analysis
  // live on the dashboard, on the one page, with no tab strip.
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily')
  const analyzerSeries = useLiveQuery<{ rows: Array<{ period: string; bytes_total: number }> }>(
    `/usage/series?granularity=${granularity}`, { rows: [] },
  )
  const consumers = useLiveQuery<{ rows: Array<{ public_id: string; bytes_total: number }> }>(
    '/reports/top-consumers', { rows: [] },
  )
  const peak = useLiveQuery<{ peak_period: string; peak_bytes: number }>(
    '/reports/peak-analysis', { peak_period: '', peak_bytes: 0 },
  )
  const [selectedService, setSelectedService] = useState<ServiceItem | null>(null)
  // Widget row cap (user, 2026-11-30): the analyzer series list and the
  // top-consumers table cap at the admin-chosen row count, the rest
  // scrolling inside — same as the four card widgets above.
  const widgetRows = useWidgetRows()
  const seriesCap = useCappedList<HTMLUListElement>(widgetRows, analyzerSeries.data.rows.length)
  const tableCap = useCappedList<HTMLDivElement>(widgetRows, consumers.data.rows.length, 'tbody tr')
  return (
    <>
      <PageIntro title={t(lang, 'dashboard')} note={t(lang, 'mockOnly')} />
      {/* LMP gradient summary cards (Dashboard.css v3.0.5): a 44px
          gradient icon chip, a muted label, a big number and a large
          decorative icon — NOT the plain stat-list rows this used to
          be. Pinned full-width at the top of the dashboard, above the
          chart, like LMP. The cards are buttons: alerts opens the
          alerts popup, the others jump to the services page. */}
      <div className="dashboard-summary col-span-full" data-testid="dashboard-summary">
        {([
          { tone: 'violet', icon: <Server size={20} />, label: t(lang, 'services'), value: services.data.services.length, testId: 'summary-services', action: () => navigate('services') },
          { tone: 'rose', icon: <Bell size={20} />, label: t(lang, 'alerts'), value: alerts.data.alerts.length, testId: 'summary-alerts', action: () => setAlertsOpen(true) },
          { tone: 'green', icon: <ShieldCheck size={20} />, label: t(lang, 'active'), value: services.data.services.filter((s) => s.status === 'active').length, testId: 'summary-active', action: () => navigate('services') },
          { tone: 'blue', icon: <ShieldOff size={20} />, label: t(lang, 'suspended'), value: services.data.services.filter((s) => s.status !== 'active').length, testId: 'summary-suspended', action: () => navigate('services') },
        ] as const).map((box) => (
          <button key={box.label} type="button" data-testid={box.testId}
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
      {alertsOpen && (
        <AlertsListModal
          alerts={alerts.data.alerts}
          onClose={() => setAlertsOpen(false)}
          onSelect={(alert) => { setAlertsOpen(false); setSelectedAlert(alert) }}
        />
      )}
      {selectedAlert && <AlertDetailModal alert={selectedAlert} onClose={() => setSelectedAlert(null)} />}
      <Card title={t(lang, 'usageTrend')} icon={<TrendingUp size={16} />} testId="dashboard-chart-card" wide>
        <LoadState loading={series.loading} error={series.error} onRetry={series.retry} />
        {!series.loading && !series.error && (
          <Chart
            data={series.data.rows.map((row) => ({ label: row.period.slice(5), value: row.bytes_total }))}
            type="area"
            height={150}
            testId="dashboard-chart"
            formatValue={(value) => formatBytes(value, lang)}
          />
        )}
      </Card>
      <UsageWidget />
      <AlertsWidget />
      <ServiceStatusWidget />
      <ReportsWidget />
      <div className="col-span-full glass-card chart-card">
        <h3 className="chart-title">{t(lang, 'usageTrend')}</h3>
        <div className="chip-row">
          {(['daily', 'weekly', 'monthly'] as const).map((value) => (
            <button key={value} type="button" data-testid={`granularity-${value}`}
              aria-pressed={granularity === value}
              onClick={() => setGranularity(value)}
              className={`chip${granularity === value ? ' active' : ''}`}>
              {granularity === value && <span aria-hidden="true">✓ </span>}
              {t(lang, value)}
            </button>
          ))}
        </div>
        <LoadState loading={analyzerSeries.loading} error={analyzerSeries.error} onRetry={analyzerSeries.retry} />
        {!analyzerSeries.loading && !analyzerSeries.error && (
          <>
            <UsageChart rows={analyzerSeries.data.rows} testId="usage-chart" />
            <ul ref={seriesCap.ref} style={seriesCap.style} data-testid="series-list" className="stat-list widget-list-scroll">
              {analyzerSeries.data.rows.map((row) => (
                <li key={row.period} className="stat-row">
                  <span>{row.period}</span><span>{formatBytes(row.bytes_total, lang)}</span>
                </li>
              ))}
            </ul>
            {analyzerSeries.data.rows.length === 0 && <EmptyState />}
          </>
        )}
      </div>
      <Card title={t(lang, 'peakDay')} testId="peak-card">
        <LoadState loading={peak.loading} error={peak.error} onRetry={peak.retry} />
        {!peak.loading && !peak.error && peak.data.peak_period && (
          <p data-testid="reports-peak" className="peak-line">
            {peak.data.peak_period}: {formatBytes(peak.data.peak_bytes, lang)}
          </p>
        )}
      </Card>
      <div ref={tableCap.ref} style={tableCap.style} data-testid="analyzer-table-wrap" className="col-span-full widget-list-scroll">
        <LoadState loading={consumers.loading} error={consumers.error} onRetry={consumers.retry} />
        {!consumers.loading && !consumers.error && (
          <DataTable
            rows={consumers.data.rows.map((row) => ({
              [t(lang, 'service')]: row.public_id,
              [t(lang, 'used')]: formatBytes(row.bytes_total, lang),
            }))}
            testId="analyzer-table"
            caption={t(lang, 'analyzer')}
            onRowClick={(row) => {
              const service = services.data.services.find(
                (item) => item.public_id === row[t(lang, 'service')],
              )
              if (service) setSelectedService(service)
            }}
          />
        )}
      </div>
      {selectedService && <ServiceDetailModal service={selectedService} onClose={() => setSelectedService(null)} />}
    </>
  )
}
