import type { ReactNode } from 'react'
import { formatBytes, t } from '../i18n'
import { useApp } from '../context'
import { useApiGet } from '../hooks'
import type { Alert, UsageSummary } from '../mockData'

export function Card({ title, children, testId }: {
  title: string
  children: ReactNode
  testId?: string
}) {
  return (
    <section
      data-testid={testId}
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900"
    >
      <h3 className="mb-3 text-sm font-semibold text-slate-700 dark:text-slate-200">{title}</h3>
      {children}
    </section>
  )
}

export function UsageWidget() {
  const { lang } = useApp()
  const { data } = useApiGet<UsageSummary>('/usage/summary', {
    service_id: 0, public_id: '', quota_bytes: 0, used_bytes: 0,
    remaining_bytes: 0, used_percent: 0, is_incomplete: false,
  })
  return (
    <Card title={t(lang, 'usage')} testId="usage-widget">
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <dt className="text-slate-500">{t(lang, 'used')}</dt>
        <dd data-testid="usage-used" className="font-semibold">{formatBytes(data.used_bytes, lang)}</dd>
        <dt className="text-slate-500">{t(lang, 'remaining')}</dt>
        <dd className="font-semibold">{formatBytes(data.remaining_bytes, lang)}</dd>
        <dt className="text-slate-500">{t(lang, 'usedPercent')}</dt>
        <dd data-testid="usage-percent" className="font-semibold">{data.used_percent}%</dd>
      </dl>
      <div className="mt-3 h-2 w-full overflow-hidden rounded bg-slate-100 dark:bg-slate-700">
        <div
          role="progressbar"
          aria-label={t(lang, 'usedPercent')}
          aria-valuenow={Math.min(100, data.used_percent)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-full bg-brand-500"
          style={{ width: `${Math.min(100, data.used_percent)}%` }}
        />
      </div>
    </Card>
  )
}

export function AlertsWidget() {
  const { lang } = useApp()
  const { data } = useApiGet<{ alerts: Alert[] }>('/usage/alerts', { alerts: [] })
  return (
    <Card title={t(lang, 'alerts')} testId="alerts-widget">
      {data.alerts.length === 0 ? (
        <p data-testid="no-alerts" className="text-sm text-slate-500">{t(lang, 'noAlerts')}</p>
      ) : (
        <ul className="space-y-2">
          {data.alerts.map((alert) => (
            <li key={alert.id} data-testid={`alert-${alert.threshold_percent}`}
              className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800">
              <span>{alert.threshold_percent}%</span>
              <span className={`rounded px-2 py-0.5 text-xs ${
                alert.severity === 'critical' ? 'bg-rose-100 text-rose-700' :
                alert.severity === 'warning' ? 'bg-amber-100 text-amber-700' :
                'bg-sky-100 text-sky-700'
              }`}>{alert.severity}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

export function ServiceStatusWidget() {
  const { lang } = useApp()
  const { data } = useApiGet<{ services: Array<{ public_id: string; status: string }> }>(
    '/services', { services: [] },
  )
  return (
    <Card title={t(lang, 'serviceStatus')} testId="service-status-widget">
      <ul className="space-y-2">
        {data.services.map((service) => (
          <li key={service.public_id} className="flex justify-between text-sm">
            <span className="font-mono text-xs">{service.public_id}</span>
            <span className={service.status === 'active'
              ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600'}>
              {t(lang, service.status === 'active' ? 'active' : 'suspended')}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

export type ChartRow = { period: string; bytes_total: number }

/** Dependency-free SVG bar chart for usage series. */
export function UsageChart({ rows, testId }: { rows: ChartRow[]; testId?: string }) {
  const { lang } = useApp()
  const width = 560
  const height = 180
  const padding = 8
  const max = Math.max(1, ...rows.map((row) => row.bytes_total))
  const slot = rows.length > 0 ? (width - padding * 2) / rows.length : 0
  const barWidth = Math.max(4, slot * 0.6)
  return (
    <div data-testid={testId || 'usage-chart'} className="overflow-x-auto">
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">{t(lang, 'noResults')}</p>
      ) : (
        <svg
          role="img"
          aria-label={t(lang, 'usage')}
          viewBox={`0 0 ${width} ${height}`}
          className="min-w-full"
        >
          {rows.map((row, index) => {
            const barHeight = (row.bytes_total / max) * (height - 40)
            const x = padding + index * slot + (slot - barWidth) / 2
            const y = height - 24 - barHeight
            return (
              <g key={row.period}>
                <title>{`${row.period}: ${formatBytes(row.bytes_total, lang)}`}</title>
                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={barHeight}
                  rx={3}
                  className="fill-brand-500"
                />
                <text x={x + barWidth / 2} y={height - 8} textAnchor="middle" fontSize={10} className="fill-slate-500">
                  {row.period}
                </text>
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}

export function ReportsWidget() {
  const { lang } = useApp()
  const { data } = useApiGet<{ rows: Array<{ period: string; bytes_total: number }> }>(
    '/reports/usage', { rows: [] },
  )
  return (
    <Card title={t(lang, 'reports')} testId="reports-widget">
      <ul className="space-y-1">
        {data.rows.slice(0, 5).map((row) => (
          <li key={row.period} className="flex justify-between text-sm">
            <span>{row.period}</span>
            <span>{formatBytes(row.bytes_total, lang)}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}
