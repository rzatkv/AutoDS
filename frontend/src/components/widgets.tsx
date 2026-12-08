import type { CSSProperties, ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Bell, ChevronDown, ChevronUp, FileText, Gauge, GripVertical } from 'lucide-react'
import { formatBytes, formatDateInSystem, t, type TranslationKey } from '../i18n'
import { useApp } from '../context'
import { apiPut } from '../api'
import {
  DEFAULT_DASHBOARD_ORDER, DASHBOARD_PW_MAX, DASHBOARD_PW_MIN,
  type DashboardLayout, type DashboardWidgetId,
} from '../dashboardLayout'
import { serviceStatusGroup, type Alert, type ServiceItem, type UsageSummary } from '../domain'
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
  // List-shape adaptation (black-page fix, user 2026-12-08): the real
  // backend's list endpoints disagree on the envelope — most return
  // {data: [...], next_cursor} or {<name>: [...]}, but /admins returned
  // a bare JSON array and /whmcs/module/logs, /traffic/purchased and
  // /actions/log return {items: [...]}. The old code adapted only the
  // {data: [...]} envelope, so a bare array left `data.admins`
  // undefined and AdminsPage crashed on `data.admins.length` — with no
  // error boundary anywhere, React unmounted and the page went black
  // (dark default theme); DownloadsPage crashed the same way on
  // `logs.data.logs.length`, and the purchased-traffic / action-log
  // tables silently showed empty. Adapt every list shape into the
  // fallback's single list key, and coerce a non-array list key (null
  // or missing) back to the fallback value, so consumers never see
  // `undefined` for the list they render.
  let adapted = resolved
  const fb = fallback as unknown as Record<string, unknown>
  const listKeys = Object.keys(fb).filter((k) => Array.isArray(fb[k]))
  if (listKeys.length === 1) {
    const key = listKeys[0]
    if (Array.isArray(resolved)) {
      // Bare JSON array (was: GET /admins).
      adapted = { ...(fb as object), [key]: resolved } as T
    } else if (resolved && typeof resolved === 'object') {
      const rec = resolved as unknown as Record<string, unknown>
      const envelope = Array.isArray(rec.data)
        ? rec.data
        : Array.isArray(rec.items)
          ? rec.items
          : undefined
      if (rec[key] === undefined && envelope !== undefined) {
        adapted = { ...(fb as object), [key]: envelope } as T
      } else if (!Array.isArray(rec[key])) {
        // The key exists but is not a list (null / object) — keep the
        // rest of the response and fall back to the empty list.
        adapted = { ...rec, [key]: fb[key] } as T
      }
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

/** Dashboard layout (widgets round, user 2026-11-30; round 3 item 6,
 * 2026-12-01): the six widgets are draggable to reorder, resizable
 * with the mouse and collapsible; the layout persists per admin via
 * GET/PUT /dashboard/layout, with a localStorage fallback when the
 * backend has no layout yet.
 *
 * Drag + resize are POINTER-based, not HTML5 drag-and-drop: HTML5 DnD
 * never fires from synthetic mouse events and does not exist on touch
 * at all (the admin checks everything on his phone), so the grip drag
 * and the corner resize both listen for pointerdown/move/up on window
 * and resolve the drop target with elementFromPoint.
 *
 * Sizes follow the backend contract (services_round3.dashboard_layout_put):
 * `w` is the grid-column span (1 or 2) and `h` is pixels, plus `pw`,
 * the persisted pixel width the admin dragged to (280..900). The old
 * frontend sent pixel widths (w: 400) which the backend rejects with
 * 400 — and because every persist sends the whole layout, one resize
 * then broke ALL later persistence (collapse/reorder included). The
 * resize drag still shows live pixel feedback, and commits the span
 * AND the pixel width: without pw a span-1 widget dragged narrower
 * snapped back to the column width at pointerup, which the admin
 * read as "resize doesn't stick" (live defect 2026-12-02). */
const LAYOUT_KEY = 'autods.dashboard.layout'

function defaultLayout(): DashboardLayout {
  return { order: [...DEFAULT_DASHBOARD_ORDER], sizes: {}, collapsed: {} }
}

export function useDashboardLayout() {
  const server = useLiveQuery<DashboardLayout>('/dashboard/layout', defaultLayout())
  const [override, setOverride] = useState<DashboardLayout | null>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const serverLayout = server.data.order.length > 0 ? server.data : defaultLayout()
  // The server layout wins on first load; afterwards the local override
  // (from a drag / resize / collapse in this session) wins, so a live
  // poll tick cannot undo a drag the admin just made.
  const layout = override ?? serverLayout
  // Refs mirror the state the pointer handlers close over: a drag's
  // window listeners are attached on pointerdown and must read the
  // layout / dragged id as of pointerup, not as of pointerdown.
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const draggedIdRef = useRef<string | null>(null)
  const persist = (next: DashboardLayout) => {
    setOverride(next)
    try { window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(next)) } catch { /* non-browser */ }
    void apiPut('/dashboard/layout', next).catch(() => undefined)
  }
  const moveWidget = (id: string, targetId: string) => {
    const current = layoutRef.current
    if (id === targetId) return
    const order = current.order.filter((entry) => entry !== id)
    const at = order.indexOf(targetId)
    order.splice(at < 0 ? order.length : at, 0, id)
    persist({ ...current, order })
  }
  const setSize = (id: string, size: { w?: number; h?: number; pw?: number }, commit: boolean) => {
    const current = layoutRef.current
    const next = { ...current, sizes: { ...current.sizes, [id]: size } }
    if (commit) persist(next)
    else setOverride(next)
  }
  const setCollapsed = (id: string, collapsed: boolean) => {
    const current = layoutRef.current
    persist({ ...current, collapsed: { ...current.collapsed, [id]: collapsed } })
  }
  return {
    layout,
    draggedId,
    dropTargetId,
    onDragStart: (id: string) => {
      draggedIdRef.current = id
      setDraggedId(id)
    },
    onDragOverWidget: (targetId: string) => {
      if (targetId === draggedIdRef.current) return
      setDropTargetId((prev) => (prev === targetId ? prev : targetId))
    },
    onDragEnd: () => {
      draggedIdRef.current = null
      setDraggedId(null)
      setDropTargetId(null)
    },
    onDropOn: (targetId: string) => {
      const dragged = draggedIdRef.current
      draggedIdRef.current = null
      setDraggedId(null)
      setDropTargetId(null)
      if (dragged) moveWidget(dragged, targetId)
    },
    moveWidget,
    setSize,
    setCollapsed,
  }
}

export type DashboardLayoutApi = ReturnType<typeof useDashboardLayout>

/** Widget id of the section under a pointer position, or null: the
 * section itself carries data-testid="widget-<id>"; the grip / resize
 * / collapse children carry longer testids, so the selector must be
 * the section element, not any [data-testid^="widget-"] descendant. */
function widgetIdAtPoint(clientX: number, clientY: number): string | null {
  const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null
  const section = el?.closest?.('section[data-testid^="widget-"]') as HTMLElement | null
  const testId = section?.getAttribute('data-testid')
  return testId ? testId.replace(/^widget-/, '') : null
}

/** Grid-column span for a dragged pixel width: the span whose width
 * is NEAREST the dragged width. The old 1.1x slack kept span 2 for a
 * drag barely over one column (e.g. 530px on a 480px column) — and
 * the persisted pixel width then rendered 530px inside a 960px
 * double track, a ~430px dead band no widget could fill (round 17,
 * measured at 1280px). The midpoint (1.5x) commits the span the drag
 * actually resembles, so the grid always reflows gaplessly. In
 * jsdom (no layout) the grid reports 0 columns wide, so any positive
 * drag spans two. */
function spanForWidth(wPx: number, shell: HTMLElement | null): 1 | 2 {
  const grid = shell?.parentElement
  if (!grid) return wPx > 600 ? 2 : 1
  const cols = getComputedStyle(grid).gridTemplateColumns.split(/\s+/).filter(Boolean).length || 1
  const colW = grid.clientWidth / cols
  return wPx > colW * 1.5 ? 2 : 1
}

/** One dashboard widget shell: drag grip (pointer reorder), collapse
 * toggle and a pointer resize handle in the corner. The persisted size
 * is the backend's span model (w: 1|2 columns, h: pixels) plus pw,
 * the pixel width the admin dragged to; while a resize drag is in
 * flight the shell shows live pixel feedback, and pointerup commits
 * the span AND pw. The drag target under the pointer gets an inline
 * dashed outline and the dragged shell goes translucent — inline
 * styles only, styles.css is owned elsewhere. */
export function WidgetShell({ id, title, icon, testId, layout, onCollapse, onSizeChange, onDragStart, onDragEnd, onDropOn, onDragOverWidget, children }: {
  id: DashboardWidgetId
  title: string
  icon?: ReactNode
  testId?: string
  layout: DashboardLayoutApi
  onCollapse: (id: string, collapsed: boolean) => void
  onSizeChange: (id: string, size: { w?: number; h?: number; pw?: number }, commit: boolean) => void
  onDragStart: (id: string) => void
  onDragEnd: () => void
  onDropOn: (targetId: string) => void
  onDragOverWidget: (targetId: string) => void
  children: ReactNode
}) {
  const { lang } = useApp()
  const collapsed = layout.layout.collapsed[id] ?? false
  const size = layout.layout.sizes[id]
  const shellRef = useRef<HTMLElement | null>(null)
  // Live pixel size during a resize drag (cleared on pointerup, when
  // the span commits). Kept local: the persisted layout never sees
  // pixel widths, which the backend rejects.
  const [dragSize, setDragSize] = useState<{ w: number; h: number } | null>(null)
  const onGripPointerDown = (event: React.PointerEvent) => {
    // No native drag / text selection: the pointer drag owns the move.
    event.preventDefault()
    onDragStart(id)
    const onMove = (ev: PointerEvent) => {
      const target = widgetIdAtPoint(ev.clientX, ev.clientY)
      if (target) onDragOverWidget(target)
    }
    const end = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      // Commit against the widget under the pointer at release; a
      // release over empty space just ends the drag.
      const target = widgetIdAtPoint(ev.clientX, ev.clientY)
      if (target) onDropOn(target)
      else onDragEnd()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
  const onResizePointerDown = (event: React.PointerEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const rect = shellRef.current?.getBoundingClientRect()
    // jsdom reports a 0 rect (no layout): fall back to the old
    // 400x300 start size so the drag math still works there.
    const startW = rect && rect.width > 0 ? rect.width : 400
    const startH = rect && rect.height > 0 ? rect.height : 300
    const startX = event.clientX
    const startY = event.clientY
    let current = { w: startW, h: startH }
    const onMove = (ev: PointerEvent) => {
      current = {
        w: Math.min(DASHBOARD_PW_MAX, Math.max(DASHBOARD_PW_MIN, startW + (ev.clientX - startX))),
        h: Math.min(800, Math.max(180, startH + (ev.clientY - startY))),
      }
      setDragSize(current)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      setDragSize(null)
      // Commit the span AND the dragged pixel width: the span places
      // the widget on the grid, pw is the width the admin actually
      // dragged to — without it a narrower drag inside span 1 snaps
      // back to the column width at pointerup (live defect 2026-12-02).
      onSizeChange(id, { w: spanForWidth(current.w, shellRef.current), h: Math.round(current.h), pw: Math.round(current.w) }, true)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }
  const style: CSSProperties = {}
  if (dragSize) {
    style.width = `${dragSize.w}px`
    style.height = `${dragSize.h}px`
  } else {
    // ROUND 17 A — the persisted pixel width (pw) is NO LONGER
    // rendered: a widget dragged to e.g. 530px rendered 530px wide
    // inside its 960px double track (or 280px inside a 472px single
    // track), leaving a ~430px dead band no other widget could fill —
    // a CSS grid cannot reflow around a fixed-width item. The span
    // (1 or 2 columns) plus the grid now decide the width, so the
    // grid always reflows gaplessly; a width drag still flips the
    // span (nearest-column rule in spanForWidth) and a height drag
    // still sets the height. pw stays in the persisted layout (the
    // backend contract carries it) but is inert on render.
    if (size?.w) style.gridColumn = `span ${size.w === 2 ? 2 : 1}`
    if (size?.h) style.height = `${Math.min(800, Math.max(180, Math.round(size.h)))}px`
  }
  if (layout.draggedId === id) style.opacity = 0.55
  if (layout.dropTargetId === id) style.outline = '2px dashed currentColor'
  return (
    <section
      ref={shellRef}
      data-testid={testId ?? `widget-${id}`}
      className="glass-card chart-card widget-shell"
      style={Object.keys(style).length ? style : undefined}
    >
      <div className="widget-shell-head">
        <span
          className="widget-drag-handle"
          data-testid={`widget-drag-${id}`}
          title={t(lang, 'widgetDrag')}
          aria-label={t(lang, 'widgetDrag')}
          onPointerDown={onGripPointerDown}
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
        onPointerDown={onResizePointerDown}
      />
    </section>
  )
}

/** Glass card with a centred title: a 28px gradient icon
 * chip + the title text. The icon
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

/** Status pill (status-pill + status-*). */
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

/** Alert severity codes rendered as UI text must go through i18n —
 * never the raw code ('info' / 'warning' / 'critical'). Shared by the
 * alerts widget, the topbar bell (Layout) and the alert modals. */
export const SEVERITY_LABEL: Record<Alert['severity'], TranslationKey> = {
  info: 'severityInfo',
  warning: 'severityWarning',
  critical: 'severityCritical',
}

/** Device-type codes rendered as UI text must go through i18n — never
 * the raw code ('router' / 'switch'). Unknown types fall back to the
 * raw value so a new backend type still renders. */
const DEVICE_TYPE_LABEL: Record<string, TranslationKey> = {
  router: 'deviceTypeRouter',
  switch: 'deviceTypeSwitch',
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
                <span className={`status-pill ${severityTone(alert.severity)}`}>{t(lang, SEVERITY_LABEL[alert.severity])}</span>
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
  const { lang, calendarSystem, navigate } = useApp()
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
                <span>{formatDateInSystem(customer.created_at, calendarSystem, lang)}</span>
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
      {data.services.length === 0 ? (
        <p data-testid="no-high-usage" className="dashboard-empty">{t(lang, 'noData')}</p>
      ) : (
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
                <td>{formatBytes(service.used_bytes, lang)} / {formatBytes(service.monthly_quota_bytes, lang)}</td>
                <td>{service.used_percent}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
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
                <span>{DEVICE_TYPE_LABEL[device.type] ? t(lang, DEVICE_TYPE_LABEL[device.type]) : device.type}</span>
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
  const { data } = useLiveQuery<{ packages: Array<{ id: number; name: string; customer: string; service_public_id: string; activated_at: string }> }>(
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
        lang={lang}
        formatValue={(value) => formatBytes(value, lang)}
      />
    </Card>
  )
}

export type ChartRow = { period: string; bytes_total: number }

/** Usage series chart — the shared Chart in bar form. Currently
 * unused (no call sites), but its period labels are converted like
 * every other date display — formatDateInSystem falls back to the raw
 * label for non-date periods (e.g. '2026-W44'). */
export function UsageChart({ rows, testId }: { rows: ChartRow[]; testId?: string }) {
  const { lang, calendarSystem } = useApp()
  return (
    <Chart
      data={rows.map((row) => ({ label: formatDateInSystem(row.period, calendarSystem, lang), value: row.bytes_total }))}
      type="bar"
      testId={testId || 'usage-chart'}
      lang={lang}
      formatValue={(value) => formatBytes(value, lang)}
    />
  )
}

export function ReportsWidget() {
  const { lang, calendarSystem } = useApp()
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
            <span>{formatDateInSystem(row.period, calendarSystem, lang)}</span>
            <span>{formatBytes(row.bytes_total, lang)}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}
