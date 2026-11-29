// Simulated live feed for mock/demo mode.
//
// The Django backend API contract is fixed and there is no backend in demo
// mode, so this module keeps its own evolving state SEEDED from mockGet()
// (see mockData.ts, read-only) and advances it one small step per tick.
//
// Single source of truth
// -----------------------
// The dashboard summary from mockGet('/usage/summary') is the headline
// total: quota 1,099,511,627,776 bytes (1024 GiB), used 329,853,488,332 bytes
// (307.2 GiB) at seed. Every other number is DERIVED from the one state, so
// the paths can never contradict each other:
//
//   - per-service used_bytes are seeded from mockGet('/services') relative
//     shares, scaled so they sum EXACTLY to the headline total at seed
//     (integer bytes; the rounding remainder goes to the largest service).
//     Service quotas, statuses, packages and customers stay verbatim.
//   - total used is always the exact sum of per-service used_bytes.
//   - summary.remaining_bytes = quota - used; used_percent is derived.
//   - /reports/top-consumers rows are the services sorted by used_bytes.
//   - /reports/peak-analysis is the max point of the live daily series.
//   - /services/:id/usage rows are the live daily series scaled by the same
//     per-service factor mockData.ts uses ([1, 0.65, 2.4, 1.1, 0.25, 1.8]).
//
// The daily series is a per-day FLOW series (bytes moved that day) while
// used_bytes is cumulative quota consumption, so the two are not summed
// against each other; they reconcile through the peak / top-consumer views.
//
// Tick rules (one simulation step; keep each step small and plausible)
// ---------------------------------------------------------------------
//   - Every service's used_bytes grows a little: the total grows by
//     quota * (2.5e-6 + random() * 2.5e-6) per tick — about 2.75-5.5 MB
//     at the 1024 GiB headline quota, i.e. ~2-4 GB per HOUR of demo time
//     (the central ticker advances exactly once per 5s, 720 ticks/hour).
//     Split across services in proportion to their current used share.
//     Monotonic non-decreasing.
//   - A service never grows past its own monthly_quota_bytes, and the
//     total never grows past the headline quota (growth clamps to 0).
//   - The daily series keeps its FIXED seed window (2026-11-18 ->
//     2026-12-01): no new calendar day is ever appended and no point is
//     dropped. Only the last point's VALUE inches up, by exactly the
//     bytes this tick added (today's flow accumulating). Weekly/monthly
//     series are longer-horizon aggregates and do not move on a 5s tick.
//   - Alerts: a new alert is appended when used_percent crosses a
//     threshold (50/80/90/95/100) upward. Occasionally (~10% of ticks)
//     one alert's severity flips a step (info -> warning -> critical ->
//     warning), driven by the injected `random` source.
//
// tickMockState is pure (it never mutates its input) and takes an optional
// `random` source so tests can drive it deterministically; it defaults to
// Math.random. getLiveMock() reads a module-level singleton so every
// useLiveData() hook on the page sees the same feed.

import { mockGet } from '../mockData'
import type { Alert, ServiceItem, UsageSummary } from '../mockData'

export type LiveSeriesPoint = { period: string; bytes_total: number }

export type LiveService = ServiceItem & { used_bytes: number }

export type LiveMockState = {
  /** Headline total quota (bytes) — from the seeded usage summary. */
  totalQuotaBytes: number
  /** Per-service used_bytes; their sum IS the headline total used. */
  services: LiveService[]
  /** Rolling 14-point daily flow series. */
  daily: LiveSeriesPoint[]
  /** Seeded weekly/monthly aggregates; static between ticks. */
  weekly: LiveSeriesPoint[]
  monthly: LiveSeriesPoint[]
  alerts: Alert[]
  /** Public id / service id carried over from the seeded summary. */
  summaryServiceId: number
  summaryPublicId: string
  /** Number of ticks applied since seeding. */
  tick: number
}

/** Per-service usage-row factor, identical to mockData.ts usageRowsFor. */
const SERVICE_FACTORS = [1, 0.65, 2.4, 1.1, 0.25, 1.8]

export const ALERT_THRESHOLDS = [50, 80, 90, 95, 100]

function sumUsed(services: LiveService[]): number {
  return services.reduce((total, service) => total + service.used_bytes, 0)
}

/** Headline total used (bytes): the exact sum of per-service used_bytes. */
export function totalUsedBytes(state: LiveMockState): number {
  return sumUsed(state.services)
}

/** The usage summary, derived from the single state — never stored twice. */
export function summaryFor(state: LiveMockState): UsageSummary {
  const used = totalUsedBytes(state)
  const quota = state.totalQuotaBytes
  return {
    service_id: state.summaryServiceId,
    public_id: state.summaryPublicId,
    quota_bytes: quota,
    used_bytes: used,
    remaining_bytes: Math.max(0, quota - used),
    used_percent: Math.round((used / quota) * 1000) / 10,
    is_incomplete: false,
  }
}

/** Top consumers: the services ordered by used_bytes, descending. */
export function topConsumersFor(
  state: LiveMockState,
): Array<{ public_id: string; bytes_total: number }> {
  return [...state.services]
    .sort((a, b) => b.used_bytes - a.used_bytes)
    .map((service) => ({ public_id: service.public_id, bytes_total: service.used_bytes }))
}

/** Peak analysis: the largest point of the live daily series. */
export function peakFor(state: LiveMockState): { peak_period: string; peak_bytes: number } {
  const peak = state.daily.reduce((best, point) =>
    point.bytes_total > best.bytes_total ? point : best,
  state.daily[0])
  return { peak_period: peak.period, peak_bytes: peak.bytes_total }
}

function severityForThreshold(threshold: number): Alert['severity'] {
  if (threshold >= 95) return 'critical'
  if (threshold >= 80) return 'warning'
  return 'info'
}

function flipSeverity(severity: Alert['severity']): Alert['severity'] {
  if (severity === 'info') return 'warning'
  if (severity === 'warning') return 'critical'
  return 'warning'
}

export function seedMockState(): LiveMockState {
  const summary = mockGet('/usage/summary') as UsageSummary
  const { services } = mockGet('/services') as { services: ServiceItem[] }
  const daily = (mockGet('/usage/series?granularity=daily') as { rows: LiveSeriesPoint[] }).rows
  const weekly = (mockGet('/usage/series?granularity=weekly') as { rows: LiveSeriesPoint[] }).rows
  const monthly = (mockGet('/usage/series?granularity=monthly') as { rows: LiveSeriesPoint[] }).rows
  const { alerts } = mockGet('/usage/alerts') as { alerts: Alert[] }

  // Scale the seeded per-service used_bytes so they sum EXACTLY to the
  // headline total. The raw mock services sum to ~6.5 TB while the headline
  // total is 307.2 GiB, so raw values would contradict the summary.
  const rawTotal = services.reduce((total, service) => total + (service.used_bytes ?? 0), 0)
  const scale = rawTotal > 0 ? summary.used_bytes / rawTotal : 0
  const scaled: LiveService[] = services.map((service) => ({
    ...service,
    used_bytes: Math.floor((service.used_bytes ?? 0) * scale),
  }))
  // Integer rounding remainder goes to the largest service, keeping the sum exact.
  const remainder = summary.used_bytes - sumUsed(scaled)
  if (scaled.length > 0 && remainder !== 0) {
    let largest = scaled[0]
    for (const service of scaled) {
      if (service.used_bytes > largest.used_bytes) largest = service
    }
    largest.used_bytes += remainder
  }

  return {
    totalQuotaBytes: summary.quota_bytes,
    services: scaled,
    daily: daily.map((point) => ({ ...point })),
    weekly: weekly.map((point) => ({ ...point })),
    monthly: monthly.map((point) => ({ ...point })),
    alerts: alerts.map((alert) => ({ ...alert })),
    summaryServiceId: summary.service_id,
    summaryPublicId: summary.public_id,
    tick: 0,
  }
}

export function tickMockState(
  state: LiveMockState,
  random: () => number = Math.random,
): LiveMockState {
  const usedBefore = totalUsedBytes(state)
  const percentBefore = (usedBefore / state.totalQuotaBytes) * 100

  // --- Grow usage: ~2-4 GB per HOUR of demo time. The central ticker
  // advances exactly once per 5s (720 ticks/hour), so each tick adds
  // quota * (2.5e-6 + random() * 2.5e-6) — about 2.75-5.5 MB per tick
  // at the 1024 GiB headline quota. Split by current used share.
  const headroom = Math.max(0, state.totalQuotaBytes - usedBefore)
  let totalDelta = Math.round(state.totalQuotaBytes * (2.5e-6 + random() * 2.5e-6))
  totalDelta = Math.min(totalDelta, headroom)
  const services: LiveService[] = state.services.map((service) => ({ ...service }))
  if (totalDelta > 0 && services.length > 0) {
    const shares = services.map((service) =>
      usedBefore > 0 ? service.used_bytes / usedBefore : 1 / services.length,
    )
    const deltas = shares.map((share) => Math.floor(totalDelta * share))
    const assigned = deltas.reduce((total, delta) => total + delta, 0)
    // Largest-remainder: hand the leftover bytes to the biggest service.
    let largestIndex = 0
    for (let i = 1; i < services.length; i++) {
      if (services[i].used_bytes > services[largestIndex].used_bytes) largestIndex = i
    }
    deltas[largestIndex] += totalDelta - assigned
    for (let i = 0; i < services.length; i++) {
      const service = services[i]
      service.used_bytes = Math.min(
        service.used_bytes + deltas[i],
        service.monthly_quota_bytes,
      )
    }
  }

  // --- The daily series keeps its FIXED seed window (2026-11-18 ->
  // 2026-12-01). No new calendar day is ever appended and no point is
  // dropped: only the last point's VALUE inches up, by exactly the bytes
  // this tick actually added (today's flow accumulating). Its period
  // stays 2026-12-01 forever; reloads show the identical 14-day window.
  const usedAfter = sumUsed(services)
  const appliedDelta = usedAfter - usedBefore
  const daily =
    appliedDelta > 0 && state.daily.length > 0
      ? state.daily.map((point, index) =>
          index === state.daily.length - 1
            ? { ...point, bytes_total: point.bytes_total + appliedDelta }
            : point,
        )
      : state.daily

  // --- Alerts: new one when a threshold is crossed upward; occasional flip.
  const alerts = state.alerts.map((alert) => ({ ...alert }))
  const percentAfter = (usedAfter / state.totalQuotaBytes) * 100
  const maxId = alerts.reduce((max, alert) => Math.max(max, alert.id), 0)
  const topService = [...services].sort((a, b) => b.used_bytes - a.used_bytes)[0]
  let nextId = maxId + 1
  for (const threshold of ALERT_THRESHOLDS) {
    if (percentBefore < threshold && percentAfter >= threshold) {
      alerts.push({
        id: nextId++,
        threshold_percent: threshold,
        severity: severityForThreshold(threshold),
        triggered_at: new Date().toISOString(),
        service_public_id: topService?.public_id,
      })
    }
  }
  if (alerts.length > 0 && random() < 0.1) {
    const index = Math.floor(random() * alerts.length)
    alerts[index] = { ...alerts[index], severity: flipSeverity(alerts[index].severity) }
  }

  return {
    ...state,
    services,
    daily,
    alerts,
    tick: state.tick + 1,
  }
}

// ---------------------------------------------------------------------------
// Module-level singleton: every hook on the page shares one live feed.
// ---------------------------------------------------------------------------

let singleton: LiveMockState | null = null

/** Current singleton state, seeding it from mockGet() on first use. */
export function getLiveMockState(): LiveMockState {
  if (!singleton) singleton = seedMockState()
  return singleton
}

/** Advance the shared feed by one tick and return the new state. */
export function advanceLiveMock(random?: () => number): LiveMockState {
  singleton = tickMockState(getLiveMockState(), random)
  return singleton
}

/** Reset the shared feed (tests only) so the next read re-seeds from mockGet(). */
export function resetLiveMock(): void {
  singleton = null
  stopTickerInterval()
  tickListeners.clear()
  removeTickerVisibilityListener()
}

// ---------------------------------------------------------------------------
// Central ticker: the simulation advances EXACTLY ONCE per interval no
// matter how many hooks are mounted.
//
// Previously every useLiveData() hook ran its own 5s timer and called
// advanceLiveMock() itself, so with N hooks the shared state advanced N
// times per interval (7 hooks on the dashboard -> 7x growth, and the
// daily window sliding 7 days per tick). Now a single module-level
// interval owns the advance: hooks subscribe (ref-counted) and only READ
// via getLiveMock() on notification, never advancing themselves. The
// LiveProvider at the app root sits above every hook, so in the app the
// timer's lifetime is the provider's lifetime; standalone hooks (tests)
// get the same single timer through the same subscription.
// ---------------------------------------------------------------------------

/** Wall-clock interval between simulation ticks (5s, same as MOCK_POLL_MS). */
export const LIVE_TICK_MS = 5000

type LiveTickListener = () => void

const tickListeners = new Set<LiveTickListener>()
let ticker: ReturnType<typeof setInterval> | null = null

function notifyTickListeners(): void {
  for (const listener of [...tickListeners]) listener()
}

function startTickerInterval(): void {
  if (ticker !== null) return
  if (typeof document !== 'undefined' && document.hidden) return
  ticker = setInterval(() => {
    advanceLiveMock()
    notifyTickListeners()
  }, LIVE_TICK_MS)
}

function stopTickerInterval(): void {
  if (ticker !== null) {
    clearInterval(ticker)
    ticker = null
  }
}

function onTickerVisibility(): void {
  if (typeof document === 'undefined') return
  if (document.hidden) {
    // Pause while hidden: no advance, no notifications.
    stopTickerInterval()
  } else {
    // Visible again: advance exactly once immediately, then restart.
    advanceLiveMock()
    notifyTickListeners()
    startTickerInterval()
  }
}

function ensureTickerVisibilityListener(): void {
  if (typeof document === 'undefined') return
  document.addEventListener('visibilitychange', onTickerVisibility)
}

function removeTickerVisibilityListener(): void {
  if (typeof document === 'undefined') return
  document.removeEventListener('visibilitychange', onTickerVisibility)
}

/**
 * Subscribe to simulation ticks. The first subscriber starts the single
 * shared 5s timer; the last unsubscribe stops it. Returns an unsubscribe
 * function. Listeners are notified after each advance (and once
 * immediately when the tab becomes visible again); they only re-read via
 * getLiveMock() — they must never call advanceLiveMock() themselves.
 */
export function subscribeLiveTick(listener: LiveTickListener): () => void {
  const first = tickListeners.size === 0
  tickListeners.add(listener)
  if (first) {
    ensureTickerVisibilityListener()
    startTickerInterval()
  }
  return () => {
    tickListeners.delete(listener)
    if (tickListeners.size === 0) {
      stopTickerInterval()
      removeTickerVisibilityListener()
    }
  }
}

/**
 * Current evolved value for any API path the pages call (same paths
 * mockGet covers). Live paths are derived from the shared simulation state;
 * every other path falls through to the static mockGet() value.
 */
export function getLiveMock(path: string): unknown {
  const state = getLiveMockState()
  const [clean, queryString] = path.split('?')
  const query = new URLSearchParams(queryString || '')

  if (clean.includes('/usage/dashboard')) {
    return {
      service: { id: state.summaryServiceId, public_id: state.summaryPublicId },
      summary: summaryFor(state),
      charts: { daily: state.daily, weekly: state.weekly, monthly: state.monthly },
      alerts: state.alerts,
    }
  }
  if (clean.includes('/usage/summary')) return summaryFor(state)
  if (clean.includes('/usage/alerts')) return { alerts: state.alerts }
  if (clean.includes('/usage/series')) {
    const granularity = query.get('granularity') || 'daily'
    if (granularity === 'weekly') return { rows: state.weekly }
    if (granularity === 'monthly') return { rows: state.monthly }
    return { rows: state.daily }
  }
  if (clean.match(/\/services\/\d+\/usage/)) {
    const id = Number(clean.split('/')[2])
    const factor = SERVICE_FACTORS[id - 1] ?? 1
    return {
      rows: state.daily.map((point) => ({
        period: point.period,
        bytes_total: Math.round(point.bytes_total * factor),
      })),
    }
  }
  if (clean.match(/\/services\/\d+$/)) {
    const id = Number(clean.split('/').pop())
    return state.services.find((service) => service.id === id) ?? {}
  }
  if (clean.includes('/services')) return { services: state.services }
  if (clean.includes('/reports/top-consumers')) return { rows: topConsumersFor(state) }
  if (clean.includes('/reports/peak-analysis')) return peakFor(state)
  if (clean.includes('/reports')) return { rows: state.daily }
  return mockGet(path)
}
