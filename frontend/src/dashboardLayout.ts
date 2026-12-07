// Dashboard layout contract shared by the real UI and the canned-data
// layer: widget order, layout shape, pixel-width range and the
// normalizer. No canned data lives here: this module ships in the
// server bundle.

export const DEFAULT_DASHBOARD_ORDER = [
  'service-status', 'recent-customers', 'high-usage',
  'active-devices', 'last-packages', 'hourly-traffic',
] as const

export type DashboardWidgetId = (typeof DEFAULT_DASHBOARD_ORDER)[number]

export type DashboardLayout = {
  order: string[]
  // Sizes follow the backend contract: w is the grid-column span
  // (1 or 2), h is pixels. A pixel width stored by the old build is
  // NOT a span — the PUT handler below normalizes it to 1.
  // pw is the persisted pixel width the admin actually dragged to
  // (280..900): the resize handle shows live pixel feedback, and
  // before pw existed the commit kept only the span, so a span-1
  // widget dragged narrower snapped back to the column width at
  // pointerup and the admin read it as "resize doesn't stick" (live
  // defect 2026-12-02). pw is rendered as an inline width, capped by
  // max-width: 100% so it can never exceed its grid area on a narrow
  // viewport (a stored 800px width on a 412px phone renders at the
  // ~388px track, not off-screen).
  sizes: Record<string, { w?: number; h?: number; pw?: number }>
  collapsed: Record<string, boolean>
}

/** Persisted pixel-width range for a widget (resize drag clamp and
 * normalizer agree): the handle lets the admin drag between 280 and
 * 900px; anything outside is clamped, never rejected, so one bad
 * value can never fail the whole layout PUT. */
export const DASHBOARD_PW_MIN = 280
export const DASHBOARD_PW_MAX = 900

/** Normalize a dashboard layout to the backend contract (w: span 1|2,
 * h: pixels clamped 180..800, pw: persisted pixel width clamped
 * 280..900; order filtered to known ids, gaps filled; collapsed kept
 * only for boolean values). A legacy pixel width stored by the
 * pre-round-3 build (e.g. w: 472) becomes span 1 instead of wedging
 * the grid as `grid-column: span 472` — which blew widgets 7–9k px
 * wide and pushed their resize handles thousands of px off-screen
 * (user report 2026-12-02: widgets sticking out of the page, resize
 * control gone). Applied on EVERY read, not just PUT, so a stale
 * stored layout self-heals on the next load. `prevSizes` keeps a
 * previous height / pixel width when the new one is missing/invalid,
 * same as the PUT handler used to. */
export function normalizeDashboardLayout(
  raw: Partial<DashboardLayout>,
  prevSizes?: DashboardLayout['sizes'],
): DashboardLayout {
  const known = DEFAULT_DASHBOARD_ORDER as readonly string[]
  const order = (Array.isArray(raw.order) ? raw.order : [])
    .filter((id): id is string => typeof id === 'string')
    .filter((id) => known.includes(id))
  for (const id of DEFAULT_DASHBOARD_ORDER) {
    if (!order.includes(id)) order.push(id)
  }
  const sizes: DashboardLayout['sizes'] = {}
  const rawSizes = (raw.sizes ?? {}) as Record<string, { w?: unknown; h?: unknown; pw?: unknown }>
  for (const [widgetId, size] of Object.entries(rawSizes)) {
    if (!size || typeof size !== 'object') continue
    if (!known.includes(widgetId)) continue
    const prevH = prevSizes?.[widgetId]?.h
    const prevPw = prevSizes?.[widgetId]?.pw
    sizes[widgetId] = {
      w: size.w === 2 ? 2 : 1,
      h: typeof size.h === 'number' && Number.isFinite(size.h)
        ? Math.min(800, Math.max(180, Math.round(size.h)))
        : prevH,
      pw: typeof size.pw === 'number' && Number.isFinite(size.pw)
        ? Math.min(DASHBOARD_PW_MAX, Math.max(DASHBOARD_PW_MIN, Math.round(size.pw)))
        : prevPw,
    }
  }
  const collapsed: Record<string, boolean> = {}
  for (const [key, value] of Object.entries(raw.collapsed ?? {})) {
    if (typeof value === 'boolean') collapsed[key] = value
  }
  // The service-status widget is the primary status widget (first in
  // order) and must ALWAYS load expanded: a stale persisted
  // collapsed=true (e.g. left by an old session in a shared browser)
  // left it an empty white card reading «باز کردن ویجت» on fresh loads
  // while every other widget showed its content — the data was present,
  // only the default state was wrong. Dropping it here self-heals any
  // stored layout on the next read (readStoredLayout writes the
  // normalized form back, and the GET/PUT handlers normalize too).
  // In-session collapse still works: the layout override wins until
  // reload, so the collapse button is not broken — it just does not
  // persist across loads for this one widget.
  delete collapsed['service-status']
  return { order: order.length ? order : [...DEFAULT_DASHBOARD_ORDER], sizes, collapsed }
}
