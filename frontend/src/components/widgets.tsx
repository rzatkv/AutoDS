import type { ReactNode } from 'react'
import { useState } from 'react'
import { Bell, FileText, Gauge, Server } from 'lucide-react'
import { formatBytes, t } from '../i18n'
import { useApp } from '../context'
import { usedPercentOf, type Alert, type ServiceItem, type UsageSummary } from '../mockData'
import { Chart } from './Chart'
import { AlertDetailModal, ServiceDetailModal } from './Modal'
// Live layer (src/live): useLiveData(path) returns
// { data, source, lastUpdated, live, refresh, error } — data is T | null
// until the first fetch. A failed fetch keeps the old data and reports
// `error`, so the UI shows the retry banner instead of loading forever.
import { useLiveData } from '../live/useLiveData'

/**
 * Shared live-data query for pages: the live hook's data (or the
 * fallback while the first fetch is still in flight), a loading flag
 * and a retry that re-runs the live refresh.
 */
export function useLiveQuery<T>(path: string, fallback: T) {
  const { data, refresh, error } = useLiveData(path) as {
    data: unknown
    refresh: () => void
    error?: string | null
  }
  const resolved = (data as T | undefined | null) ?? fallback
  // Real-backend list endpoints return the paginated envelope
  // {data: [...], next_cursor} while the mock contract is {<name>: [...]}.
  // Adapt the envelope into the fallback's single list key, so consumers
  // never see `undefined` (GlobalSearch / ServicesPage crashed on it the
  // first time the real backend returned 200 with the envelope shape).
  let adapted = resolved
  if (resolved && typeof resolved === 'object' && !Array.isArray(resolved)) {
    const rec = resolved as unknown as Record<string, unknown>
    const fb = fallback as unknown as Record<string, unknown>
    const listKeys = Object.keys(fb).filter((k) => Array.isArray(fb[k]))
    if (listKeys.length === 1 && rec[listKeys[0]] === undefined && Array.isArray(rec.data)) {
      adapted = { ...(fb as object), [listKeys[0]]: rec.data } as T
    }
  }
  return {
    data: adapted,
    loading: data == null && !error,
    error: error ?? null,
    retry: refresh,
  }
}

/** Glass card with an LMP-style centred title: a 28px gradient icon
 * chip + the title text (LMP Dashboard.css .chart-card h3). The icon
 * is optional so plain cards keep working. */
export function Card({ title, icon, children, testId, wide }: {
  title: string
  icon?: ReactNode
  children: ReactNode
  testId?: string
  wide?: boolean
}) {
  return (
    <section
      data-testid={testId}
      className={`glass-card chart-card${wide ? ' chart-card-wide' : ''}`}
    >
      <h3 className="chart-title">
        {icon && <span className="chart-title-icon">{icon}</span>}
        <span className="chart-title-label">{title}</span>
      </h3>
      {children}
    </section>
  )
}

/** Status pill in LMP's style (status-pill + status-*). */
export function StatusPill({ status, label }: { status: string; label: string }) {
  const tone = status === 'active'
    ? 'status-active'
    : status === 'suspended' || status === 'inactive'
      ? 'status-inactive'
      : status === 'failed' || status === 'error'
        ? 'status-expired'
        : 'status-revoked'
  return (
    <span className={`status-pill ${tone}`}>
      <span className="pulse-dot" aria-hidden="true" />
      {label}
    </span>
  )
}

function severityTone(severity: Alert['severity']): string {
  if (severity === 'critical') return 'status-expired'
  if (severity === 'warning') return 'status-revoked'
  return 'status-inactive'
}

export function UsageWidget() {
  const { lang } = useApp()
  const { data } = useLiveQuery<UsageSummary>('/usage/summary', {
    service_id: 0, public_id: 'ALL', quota_bytes: 0, used_bytes: 0,
    remaining_bytes: 0, used_percent: 0, is_incomplete: false,
  })
  return (
    <Card title={t(lang, 'usage')} icon={<Gauge size={16} />} testId="usage-widget">
      <dl className="stat-list">
        <div className="stat-row">
          <dt>{t(lang, 'totalQuota')}</dt>
          <dd data-testid="usage-quota">{formatBytes(data.quota_bytes, lang)}</dd>
        </div>
        <div className="stat-row">
          <dt>{t(lang, 'used')}</dt>
          <dd data-testid="usage-used">{formatBytes(data.used_bytes, lang)}</dd>
        </div>
        <div className="stat-row">
          <dt>{t(lang, 'remaining')}</dt>
          <dd>{formatBytes(data.remaining_bytes, lang)}</dd>
        </div>
        <div className="stat-row">
          <dt>{t(lang, 'usedPercent')}</dt>
          <dd data-testid="usage-percent">{data.used_percent}%</dd>
        </div>
      </dl>
      <div className="progress-track">
        <div
          role="progressbar"
          aria-label={t(lang, 'usedPercent')}
          aria-valuenow={Math.min(100, data.used_percent)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="progress-fill"
          style={{ width: `${Math.min(100, data.used_percent)}%` }}
        />
      </div>
    </Card>
  )
}

export function AlertsWidget() {
  const { lang } = useApp()
  const { data } = useLiveQuery<{ alerts: Alert[] }>('/usage/alerts', { alerts: [] })
  const [selected, setSelected] = useState<Alert | null>(null)
  return (
    <Card title={t(lang, 'alerts')} icon={<Bell size={16} />} testId="alerts-widget">
      {data.alerts.length === 0 ? (
        <p data-testid="no-alerts" className="dashboard-empty">{t(lang, 'noAlerts')}</p>
      ) : (
        <ul className="alert-list">
          {data.alerts.map((alert) => (
            <li key={alert.id}>
              <button
                type="button"
                data-testid={`alert-${alert.threshold_percent}`}
                className="alert-row alert-row-btn"
                onClick={() => setSelected(alert)}
              >
                <span>{alert.threshold_percent}% · {alert.service_public_id}</span>
                <span className={`status-pill ${severityTone(alert.severity)}`}>{alert.severity}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && <AlertDetailModal alert={selected} onClose={() => setSelected(null)} />}
    </Card>
  )
}

export function ServiceStatusWidget() {
  const { lang } = useApp()
  const { data } = useLiveQuery<{ services: ServiceItem[] }>(
    '/services', { services: [] },
  )
  const [selected, setSelected] = useState<ServiceItem | null>(null)
  return (
    <Card title={t(lang, 'serviceStatus')} icon={<Server size={16} />} testId="service-status-widget">
      <ul className="service-status-list">
        {data.services.map((service) => (
          <li key={service.public_id}>
            <button
              type="button"
              data-testid={`service-status-${service.id}`}
              className="service-status-row service-status-row-btn"
              onClick={() => setSelected(service)}
            >
              <span className="key-cell">{service.public_id}</span>
              <span className="service-status-used">
                {formatBytes(service.used_bytes ?? 0, lang)} / {formatBytes(service.monthly_quota_bytes, lang)}
                {' · '}{usedPercentOf(service)}%
              </span>
              <StatusPill
                status={service.status}
                label={t(lang, service.status === 'active' ? 'active' : 'suspended')}
              />
            </button>
          </li>
        ))}
      </ul>
      {selected && <ServiceDetailModal service={selected} onClose={() => setSelected(null)} />}
    </Card>
  )
}

export type ChartRow = { period: string; bytes_total: number }

/** Usage series chart — the shared Chart in bar form (LMP bar style). */
export function UsageChart({ rows, testId }: { rows: ChartRow[]; testId?: string }) {
  const { lang } = useApp()
  return (
    <Chart
      data={rows.map((row) => ({ label: row.period, value: row.bytes_total }))}
      type="bar"
      testId={testId || 'usage-chart'}
      formatValue={(value) => formatBytes(value, lang)}
    />
  )
}

export function ReportsWidget() {
  const { lang } = useApp()
  const { data } = useLiveQuery<{ rows: Array<{ period: string; bytes_total: number }> }>(
    '/reports/usage', { rows: [] },
  )
  return (
    <Card title={t(lang, 'reports')} icon={<FileText size={16} />} testId="reports-widget">
      <ul className="stat-list">
        {data.rows.slice(0, 5).map((row) => (
          <li key={row.period} className="stat-row">
            <span>{row.period}</span>
            <span>{formatBytes(row.bytes_total, lang)}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}
