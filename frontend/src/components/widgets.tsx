import type { CSSProperties, ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Bell, ChevronDown, ChevronUp, FileText, Gauge, GripVertical } from 'lucide-react'
import { formatBytes, t } from '../i18n'
import { useApp } from '../context'
import { apiPut } from '../api'
import {
  DEFAULT_DASHBOARD_ORDER, serviceStatusGroup,
  type DashboardLayout, type DashboardWidgetId, type ServiceItem, type UsageSummary,
} from '../mockData'
import { type Alert } from '../mockData'
import { Chart } from './Chart'
import { AlertDetailModal } from './Modal'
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

/** Dashboard layout (widgets round, user 2026-11-30): the six widgets
 * are draggable to reorder (mouse drag on the grip), resizable with the
 * mouse (corner handle sets width/height) and collapsible; the layout
 * persists per admin via GET/PUT /dashboard/layout, with a localStorage
 * fallback when the backend has no layout yet. */
const LAYOUT_KEY = 'autods.dashboard.layout'

function defaultLayout(): DashboardLayout {
  return { order: [...DEFAULT_DASHBOARD_ORDER], sizes: {}, collapsed: {} }
}

export function useDashboardLayout() {
  const server = useLiveQuery<DashboardLayout>('/dashboard/layout', defaultLayout())
  const [override, setOverride] = useState<DashboardLayout | null>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const serverLayout = server.data.order.length > 0 ? server.data : defaultLayout()
  // The server layout wins on first load; afterwards the local override
  // (from a drag / resize / collapse in this session) wins, so a live
  // poll tick cannot undo a drag the admin just made.
  const layout = override ?? serverLayout
  const persist = (next: DashboardLayout) => {
    setOverride(next)
    try { window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(next)) } catch { /* non-browser */ }
    void apiPut('/dashboard/layout', next).catch(() => undefined)
  }
  const moveWidget = (id: string, targetId: string) => {
    if (id === targetId) return
    const order = layout.order.filter((entry) => entry !== id)
    const at = order.indexOf(targetId)
    order.splice(at < 0 ? order.length : at, 0, id)
    persist({ ...layout, order })
  }
  const setSize = (id: string, size: { w?: number; h?: number }, commit: boolean) => {
    const next = { ...layout, sizes: { ...layout.sizes, [id]: size } }
    if (commit) persist(next)
    else setOverride(next)
  }
  const setCollapsed = (id: string, collapsed: boolean) => {
    persist({ ...layout, collapsed: { ...layout.collapsed, [id]: collapsed } })
  }
  return {
    layout,
    draggedId,
    onDragStart: (id: string) => setDraggedId(id),
    onDragEnd: () => setDraggedId(null),
    onDropOn: (targetId: string) => {
      if (draggedId) moveWidget(draggedId, targetId)
      setDraggedId(null)
    },
    moveWidget,
    setSize,
    setCollapsed,
  }
}

export type DashboardLayoutApi = ReturnType<typeof useDashboardLayout>

/** One dashboard widget shell: drag grip (reorder), collapse toggle
 * and a mouse resize handle in the corner. Width/height come from the
 * persisted layout; the resize handle measures with real mouse deltas
 * (clientX/clientY), so a Playwright mouse drag changes the geometry. */
export function WidgetShell({ id, title, icon, testId, layout, onCollapse, onSizeChange, onDragStart, onDragEnd, onDropOn, children }: {
  id: DashboardWidgetId
  title: string
  icon?: ReactNode
  testId?: string
  layout: DashboardLayoutApi
  onCollapse: (id: string, collapsed: boolean) => void
  onSizeChange: (id: string, size: { w?: number; h?: number }, commit: boolean) => void
  onDragStart: (id: string) => void
  onDragEnd: () => void
  onDropOn: (targetId: string) => void
  children: ReactNode
}) {
  const { lang } = useApp()
  const collapsed = layout.layout.collapsed[id] ?? false
  const size = layout.layout.sizes[id]
  const sizeRef = useRef(size)
  sizeRef.current = size
  const onResizeMouseDown = (event: React.MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startY = event.clientY
    const startW = size?.w ?? 400
    const startH = size?.h ?? 300
    let current = { w: startW, h: startH }
    const onMove = (ev: MouseEvent) => {
      current = {
        w: Math.min(900, Math.max(280, startW + (ev.clientX - startX))),
        h: Math.min(800, Math.max(180, startH + (ev.clientY - startY))),
      }
      onSizeChange(id, current, false)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      onSizeChange(id, current, true)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  const style: CSSProperties = {}
  if (size?.w) style.width = `${size.w}px`
  if (size?.h) style.height = `${size.h}px`
  return (
    <section
      data-testid={testId ?? `widget-${id}`}
      className="glass-card chart-card widget-shell"
      style={Object.keys(style).length ? style : undefined}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => { event.preventDefault(); onDropOn(id) }}
    >
      <div className="widget-shell-head">
        <span
          className="widget-drag-handle"
          data-testid={`widget-drag-${id}`}
          draggable
          title={t(lang, 'widgetDrag')}
          aria-label={t(lang, 'widgetDrag')}
          onDragStart={(event) => { event.dataTransfer?.setData('text/plain', id); onDragStart(id) }}
          onDragEnd={onDragEnd}
        >
          <GripVertical size={16} aria-hidden="true" />
        </span>
        <h3 className="chart-title">
          {icon && <span className="chart-title-icon">{icon}</span>}
          <span className="chart-title-label">{title}</span>
        </h3>
        <button
          type="button"
          data-testid={`widget-collapse-${id}`}
          className="widget-collapse-btn"
          aria-expanded={!collapsed}
          aria-label={collapsed ? t(lang, 'widgetExpand') : t(lang, 'widgetCollapse')}
          title={collapsed ? t(lang, 'widgetExpand') : t(lang, 'widgetCollapse')}
          onClick={() => onCollapse(id, !collapsed)}
        >
          {collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>
      </div>
      {!collapsed && <div className="widget-shell-body">{children}</div>}
      <span
        className="widget-resize-handle"
        data-testid={`widget-resize-${id}`}
        role="separator"
        aria-label={t(lang, 'widgetResize')}
        title={t(lang, 'widgetResize')}
        onMouseDown={onResizeMouseDown}
      />
    </section>
  )
}

/** Glass card with an LMP-style centred title: a 28px gradient icon
 * chip + the title text (LMP Dashboard.css .chart-card h3). The icon
 * is optional so plain cards keep working. `bare` renders the card
 * WITHOUT its own title — for widgets already wrapped in a WidgetShell,
 * which renders the one title (two titles looked duplicated). */
export function Card({ title, icon, children, testId, wide, bare }: {
  title?: string
  icon?: ReactNode
  children: ReactNode
  testId?: string
  wide?: boolean
  bare?: boolean
}) {
  return (
    <section
      data-testid={testId}
      className={`glass-card chart-card${wide ? ' chart-card-wide' : ''}`}
    >
      {!bare && title && (
        <h3 className="chart-title">
          {icon && <span className="chart-title-icon">{icon}</span>}
          <span className="chart-title-label">{title}</span>
        </h3>
      )}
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

/** Service-status widget (widgets round): services GROUPED BY STATUS
 * with a count per status — active / activating / traffic exhausted
 * (limited) / not renewed. Every group row is clickable and opens the
 * services page. */
const STATUS_GROUP_ORDER = ['active', 'activating', 'exhausted', 'not-renewed'] as const
const STATUS_GROUP_KEY = {
  active: 'active',
  activating: 'statusActivating',
  exhausted: 'statusExhausted',
  'not-renewed': 'statusNotRenewed',
} as const

export function ServiceStatusWidget() {
  const { lang, navigate } = useApp()
  const { data } = useLiveQuery<{ services: ServiceItem[] }>(
    '/services', { services: [] },
  )
  const groups = STATUS_GROUP_ORDER.map((group) => ({
    group,
    count: data.services.filter((service) => serviceStatusGroup(service) === group).length,
    services: data.services.filter((service) => serviceStatusGroup(service) === group),
  }))
  return (
    <Card bare testId="service-status-widget">
      <ul className="service-status-list widget-list-scroll">
        {groups.map(({ group, count, services: members }) => (
          <li key={group}>
            <button
              type="button"
              data-testid={`service-status-group-${group}`}
              className="service-status-row service-status-row-btn"
              onClick={() => navigate('services')}
            >
              <span>{t(lang, STATUS_GROUP_KEY[group])}</span>
              <span data-testid={`service-status-count-${group}`} className="service-status-count">{count}</span>
              <span className="service-status-used">
                {members.slice(0, 3).map((s) => s.public_id).join(' · ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** Recent customers widget (dashboard stats round). */
export function RecentCustomersWidget() {
  const { lang, navigate } = useApp()
  const { data } = useLiveQuery<{ customers: Array<{ id: number; full_name: string; email: string; mobile: string; whmcs_user_id: number; created_at: string }> }>(
    '/dashboard/recent-customers', { customers: [] },
  )
  const rows = useWidgetRows()
  const cap = useCappedList<HTMLUListElement>(rows, data.customers.length)
  return (
    <Card bare testId="recent-customers-widget">
      {data.customers.length === 0 ? (
        <p data-testid="no-recent-customers" className="dashboard-empty">{t(lang, 'noCustomers')}</p>
      ) : (
        <ul ref={cap.ref} style={cap.style} className="stat-list widget-list-scroll">
          {data.customers.map((customer) => (
            <li key={customer.id}>
              <button type="button" data-testid={`recent-customer-${customer.id}`}
                className="service-status-row service-status-row-btn"
                onClick={() => navigate('customers')}>
                <span>{customer.full_name}</span>
                <span className="key-cell">{customer.email}</span>
                <span>{customer.created_at.slice(0, 10)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** High-usage services table widget: public_id, customer, used/quota, %. */
export function HighUsageWidget() {
  const { lang, navigate } = useApp()
  const { data } = useLiveQuery<{ services: Array<{ public_id: string; customer: string; used_bytes: number; monthly_quota_bytes: number; used_percent: number; status: string }> }>(
    '/dashboard/high-usage-services', { services: [] },
  )
  const rows = useWidgetRows()
  const cap = useCappedList<HTMLDivElement>(rows, data.services.length, 'tbody tr')
  return (
    <Card bare testId="high-usage-widget">
      <div ref={cap.ref} style={cap.style} className="widget-list-scroll">
        <table data-testid="high-usage-table">
          <thead>
            <tr>
              <th scope="col">{t(lang, 'service')}</th>
              <th scope="col">{t(lang, 'customer')}</th>
              <th scope="col">{t(lang, 'used')}</th>
              <th scope="col">{t(lang, 'usedPercent')}</th>
            </tr>
          </thead>
          <tbody>
            {data.services.map((service) => (
              <tr key={service.public_id} onClick={() => navigate('services')} className="table-row-clickable">
                <td className="key-cell">{service.public_id}</td>
                <td>{service.customer}</td>
                <td className="nowrap">{formatBytes(service.used_bytes, lang)} / {formatBytes(service.monthly_quota_bytes, lang)}</td>
                <td>{service.used_percent}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

/** Active routers/switches widget. */
export function ActiveDevicesWidget() {
  const { lang, navigate } = useApp()
  const { data } = useLiveQuery<{ devices: Array<{ id: number | string; name: string; type: string; ip: string; status: string }> }>(
    '/dashboard/active-devices', { devices: [] },
  )
  const rows = useWidgetRows()
  const cap = useCappedList<HTMLUListElement>(rows, data.devices.length)
  return (
    <Card bare testId="active-devices-widget">
      {data.devices.length === 0 ? (
        <p data-testid="no-active-devices" className="dashboard-empty">{t(lang, 'noData')}</p>
      ) : (
        <ul ref={cap.ref} style={cap.style} className="stat-list widget-list-scroll">
          {data.devices.map((device) => (
            <li key={device.id}>
              <button type="button" data-testid={`active-device-${device.id}`}
                className="service-status-row service-status-row-btn"
                onClick={() => navigate('devices')}>
                <span>{device.name}</span>
                <span>{device.type}</span>
                <span className="key-cell">{device.ip}</span>
                <StatusPill status="active" label={t(lang, 'active')} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** Last activated traffic packages widget. */
export function LastPackagesWidget() {
  const { lang, navigate } = useApp()
  const { data } = useLiveQuery<{ packages: Array<{ id: number; name: string; customer: string; service_public_id: string; amount: number; currency: string; activated_at: string }> }>(
    '/dashboard/last-activated-packages', { packages: [] },
  )
  const rows = useWidgetRows()
  const cap = useCappedList<HTMLUListElement>(rows, data.packages.length)
  return (
    <Card bare testId="last-packages-widget">
      {data.packages.length === 0 ? (
        <p data-testid="no-last-packages" className="dashboard-empty">{t(lang, 'noData')}</p>
      ) : (
        <ul ref={cap.ref} style={cap.style} className="stat-list widget-list-scroll">
          {data.packages.map((pkg) => (
            <li key={pkg.id}>
              <button type="button" data-testid={`last-package-${pkg.id}`}
                className="service-status-row service-status-row-btn"
                onClick={() => navigate('purchased-traffic')}>
                <span>{pkg.name}</span>
                <span>{pkg.customer}</span>
                <span className="key-cell">{pkg.service_public_id}</span>
                <span>{pkg.amount.toLocaleString(lang === 'fa' ? 'fa-IR' : 'en-US')} {t(lang, pkg.currency === 'rial' ? 'currencyRial' : 'currencyToman')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** Hourly daily traffic widget: bar chart, hours 00:00 through now. */
export function HourlyTrafficWidget() {
  const { lang } = useApp()
  const { data } = useLiveQuery<{ hours: Array<{ hour: string; bytes_total: number }> }>(
    '/dashboard/hourly-traffic', { hours: [] },
  )
  return (
    <Card bare testId="hourly-traffic-widget">
      <Chart
        data={data.hours.map((row) => ({ label: `${row.hour}:00`, value: row.bytes_total }))}
        type="bar"
        height={150}
        testId="hourly-traffic-chart"
        formatValue={(value) => formatBytes(value, lang)}
      />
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
