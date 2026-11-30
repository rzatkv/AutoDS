import type { CSSProperties, ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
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

/** Dashboard widget row cap (user, 2026-11-30): list widgets show this
 * many rows, the rest scrolls inside the widget. Admin-controllable via
 * Settings → «تنظیمات ویجت‌ها» (GET/PUT /settings/widgets), default 5.
 * Clamped to 1..20 so a bad value can never hide a list entirely or
 * uncap it. Read with the same live query as every other widget, so a
 * save in Settings applies on the next dashboard mount / live tick. */
export const DEFAULT_WIDGET_ROWS = 5
export const MAX_WIDGET_ROWS = 20

export function useWidgetRows(): number {
  const { data } = useLiveQuery<{ rows_visible: number }>('/settings/widgets', {
    rows_visible: DEFAULT_WIDGET_ROWS,
  })
  const rows = Math.floor(data.rows_visible ?? DEFAULT_WIDGET_ROWS)
  if (!Number.isFinite(rows)) return DEFAULT_WIDGET_ROWS
  return Math.min(MAX_WIDGET_ROWS, Math.max(1, rows))
}

/** Caps a list container at exactly `rows` visible rows: measures the
 * bottom of the Nth row with getBoundingClientRect and sets a max-height
 * to it, so the Nth row ends exactly at the container's bottom edge and
 * anything beyond it scrolls inside (see .widget-list-scroll). The Nth
 * row is measured directly — NOT extrapolated from a row pitch — because
 * rows can have mixed heights (e.g. service-status rows wrap to one or
 * two lines by content: measured 70px vs 38px in en, where a pitch
 * extrapolation overshot the real 5-row height and disabled scrolling).
 * `itemCount` re-triggers the measure when async data arrives; a
 * ResizeObserver on the container AND its rows re-measures on font /
 * wrap changes. `rowSelector` measures inner rows instead of direct
 * children (e.g. 'tbody tr' for a table wrapped in .table-wrap).
 * Returns a ref + style for the container; when there are no more than
 * `rows` rows (or nothing is measurable yet, or jsdom where layout is
 * 0) no style is set and the list renders uncapped. */
export function useCappedList<T extends HTMLElement>(rows: number, itemCount: number, rowSelector?: string) {
  const ref = useRef<T | null>(null)
  const [cap, setCap] = useState<number | undefined>(undefined)
  useEffect(() => {
    const el = ref.current
    if (!el || itemCount === 0) { setCap(undefined); return }
    const measure = () => {
      const container = el.getBoundingClientRect()
      const nodes = rowSelector
        ? Array.from(el.querySelectorAll(rowSelector))
        : Array.from(el.children)
      const visible = (nodes as HTMLElement[]).filter((n) => n.getBoundingClientRect().height > 0)
      // Nothing beyond the cap to hide — leave the list uncapped.
      if (visible.length <= rows) { setCap(undefined); return }
      const nth = visible[rows - 1].getBoundingClientRect()
      if (nth.height <= 0) return
      // Border-box max-height: Nth row bottom (incl. any chrome above
      // it, e.g. a table caption + header) relative to the container top.
      setCap(Math.round(nth.bottom - container.top))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    const nodes = rowSelector ? el.querySelectorAll(rowSelector) : el.children
    Array.from(nodes).forEach((n) => ro.observe(n as Element))
    return () => ro.disconnect()
  }, [rows, itemCount, rowSelector])
  const style: CSSProperties | undefined = cap === undefined
    ? undefined
    : { maxHeight: `${cap}px`, overflowY: 'auto' as const }
  return { ref, style }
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
  const rows = useWidgetRows()
  const cap = useCappedList<HTMLDListElement>(rows, 4)
  return (
    <Card title={t(lang, 'usage')} icon={<Gauge size={16} />} testId="usage-widget">
      <dl ref={cap.ref} style={cap.style} className="stat-list widget-list-scroll">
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
  const rows = useWidgetRows()
  const cap = useCappedList<HTMLUListElement>(rows, data.alerts.length)
  return (
    <Card title={t(lang, 'alerts')} icon={<Bell size={16} />} testId="alerts-widget">
      {data.alerts.length === 0 ? (
        <p data-testid="no-alerts" className="dashboard-empty">{t(lang, 'noAlerts')}</p>
      ) : (
        <ul ref={cap.ref} style={cap.style} className="alert-list widget-list-scroll">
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
  const rows = useWidgetRows()
  const cap = useCappedList<HTMLUListElement>(rows, data.services.length)
  return (
    <Card title={t(lang, 'serviceStatus')} icon={<Server size={16} />} testId="service-status-widget">
      <ul ref={cap.ref} style={cap.style} className="service-status-list widget-list-scroll">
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
  const rows = useWidgetRows()
  const cap = useCappedList<HTMLUListElement>(rows, data.rows.length)
  return (
    <Card title={t(lang, 'reports')} icon={<FileText size={16} />} testId="reports-widget">
      <ul ref={cap.ref} style={cap.style} className="stat-list widget-list-scroll">
        {data.rows.map((row) => (
          <li key={row.period} className="stat-row">
            <span>{row.period}</span>
            <span>{formatBytes(row.bytes_total, lang)}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}
