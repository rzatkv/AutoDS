import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, renderHook, screen } from '@testing-library/react'
import { useLiveData } from '../live/useLiveData'
import {
  getLiveCanned,
  getLiveCannedState,
  peakFor,
  resetLiveCanned,
  seedCannedState,
  summaryFor,
  tickCannedState,
  topConsumersFor,
  totalUsedBytes,
} from '../cannedData'
import { LiveBadge } from '../live/LiveBadge'
import { LiveProvider, useLive } from '../live/LiveProvider'
import { formatTime } from '../i18n'
import type { UsageSummary } from '../domain'

const SEED_USED = 329853488332 // 307.2 GiB
const SEED_QUOTA = 1099511627776 // 1024 GiB

// No Tailwind animation utility may survive on the badge (user
// 2026-12-07: all motion removed). Written as a classList scan so no
// animation-utility name appears literally in this file — Tailwind
// scans ./src/**/*.tsx and would otherwise emit its keyframes.
function hasAnimatedClass(el: Element): boolean {
  return [...el.querySelectorAll('*')].some((node) =>
    [...(node as Element).classList].some((c) => c.startsWith('animate-')),
  )
}

/** Flush pending promise microtasks inside act. */
async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

/** Advance fake timers, flushing promise work between ticks. */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

/** Deterministic random source cycling through the given values. */
function sequenceRandom(values: number[]): () => number {
  let index = 0
  return () => values[index++ % values.length]
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  })
}

function setVisibleAndDispatch() {
  setHidden(false)
  document.dispatchEvent(new Event('visibilitychange'))
}

function setHiddenAndDispatch() {
  setHidden(true)
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('cannedData simulation', () => {
  it('seeds from cannedGet with the headline totals (1024 GiB quota, 307.2 GiB used)', () => {
    const state = seedCannedState()
    expect(state.totalQuotaBytes).toBe(SEED_QUOTA)
    expect(totalUsedBytes(state)).toBe(SEED_USED)
    const summary = summaryFor(state)
    expect(summary.used_bytes).toBe(SEED_USED)
    expect(summary.quota_bytes).toBe(SEED_QUOTA)
    expect(summary.remaining_bytes).toBe(SEED_QUOTA - SEED_USED)
    expect(summary.used_percent).toBe(30)
  })

  it('keeps per-service used summing exactly to the total at seed', () => {
    const state = seedCannedState()
    expect(state.services.length).toBe(6)
    const sum = state.services.reduce((total, service) => total + service.used_bytes, 0)
    expect(sum).toBe(totalUsedBytes(state))
    expect(sum).toBe(SEED_USED)
  })

  it('advances used-bytes monotonically and keeps totals reconciled across ticks', () => {
    const random = () => 0.5
    let state = seedCannedState()
    for (let i = 0; i < 20; i++) {
      const before = JSON.stringify(state)
      const next = tickCannedState(state, random)
      // Pure: the input state is never mutated.
      expect(JSON.stringify(state)).toBe(before)
      expect(totalUsedBytes(next)).toBeGreaterThan(totalUsedBytes(state))
      // Totals reconcile: summary derives from the exact service sum.
      const summary = summaryFor(next)
      const sum = next.services.reduce((total, s) => total + s.used_bytes, 0)
      expect(summary.used_bytes).toBe(sum)
      expect(summary.remaining_bytes).toBe(next.totalQuotaBytes - sum)
      expect(summary.used_percent).toBe(Math.round((sum / next.totalQuotaBytes) * 1000) / 10)
      expect(summary.used_bytes).toBeLessThanOrEqual(next.totalQuotaBytes)
      for (const service of next.services) {
        expect(service.used_bytes).toBeLessThanOrEqual(service.monthly_quota_bytes)
      }
      // Analyzer views reconcile with the same state.
      const top = topConsumersFor(next)
      expect(top[0].bytes_total).toBe(
        Math.max(...next.services.map((s) => s.used_bytes)),
      )
      expect(top.map((row) => row.bytes_total)).toEqual(
        [...next.services].sort((a, b) => b.used_bytes - a.used_bytes).map((s) => s.used_bytes),
      )
      const peak = peakFor(next)
      expect(peak.peak_bytes).toBe(Math.max(...next.daily.map((p) => p.bytes_total)))
      state = next
    }
    // After 20 ticks at ~2.75-5.5 MB each, used is only slightly higher
    // (~+55-110 MB on a 307.2 GiB total — about +0.03%, not +2%).
    const added = totalUsedBytes(state) - SEED_USED
    expect(added).toBeGreaterThan(0)
    expect(added).toBeLessThanOrEqual(20 * 5_500_000)
  })

  it('grows ~2-4 GB per hour of demo time (720 ticks), never ~90 GB in a minute', () => {
    for (const randomValue of [0, 0.5, 0.999]) {
      let state = seedCannedState()
      for (let i = 0; i < 720; i++) state = tickCannedState(state, () => randomValue)
      const added = totalUsedBytes(state) - SEED_USED
      // 720 ticks x ~2.75-5.5 MB: roughly 2-4 GB per hour.
      expect(added).toBeGreaterThan(1_900_000_000)
      expect(added).toBeLessThan(4_000_000_000)
    }
    // One minute of demo time (12 ticks) adds at most ~66 MB.
    let state = seedCannedState()
    for (let i = 0; i < 12; i++) state = tickCannedState(state, () => 0.999)
    expect(totalUsedBytes(state) - SEED_USED).toBeLessThan(70_000_000)
  })

  it('keeps the daily series on its fixed seed window: periods never move, only the last value inches up', () => {
    const seedPeriods = seedCannedState().daily.map((point) => point.period)
    expect(seedPeriods).toHaveLength(14)
    expect(seedPeriods[0]).toBe('2026-11-18')
    expect(seedPeriods[seedPeriods.length - 1]).toBe('2026-12-01')
    let state = seedCannedState()
    const lastBefore = state.daily[state.daily.length - 1].bytes_total
    for (let i = 0; i < 50; i++) {
      state = tickCannedState(state, () => 0.5)
    }
    expect(state.daily).toHaveLength(14)
    expect(state.daily.map((point) => point.period)).toEqual(seedPeriods)
    expect(state.daily[state.daily.length - 1].period).toBe('2026-12-01')
    // Today's flow accumulates: the last point's value grows, its period doesn't.
    expect(state.daily[state.daily.length - 1].bytes_total).toBeGreaterThan(lastBefore)
    // Earlier points are untouched by ticks.
    expect(state.daily.slice(0, -1)).toEqual(seedCannedState().daily.slice(0, -1))
    // A fresh re-seed shows the identical window (no real current date leaks in).
    resetLiveCanned()
    const reseeded = getLiveCanned('/usage/series?granularity=daily') as {
      rows: Array<{ period: string }>
    }
    expect(reseeded.rows.map((row) => row.period)).toEqual(seedPeriods)
  })

  it('adds an alert when used crosses the 50% threshold', () => {
    const seed = seedCannedState()
    // Scale every service so the total sits 2 MB below 50% of quota —
    // one tick at the new ~2.75-5.5 MB rate crosses it.
    const target = seed.totalQuotaBytes * 0.5 - 2_000_000
    const factor = target / totalUsedBytes(seed)
    const nearThreshold = {
      ...seed,
      services: seed.services.map((service) => ({
        ...service,
        used_bytes: Math.floor(service.used_bytes * factor),
      })),
    }
    expect(totalUsedBytes(nearThreshold) / seed.totalQuotaBytes).toBeLessThan(0.5)
    const next = tickCannedState(nearThreshold, () => 0.999)
    expect(totalUsedBytes(next) / seed.totalQuotaBytes).toBeGreaterThanOrEqual(0.5)
    expect(next.alerts).toHaveLength(seed.alerts.length + 1)
    const added = next.alerts[next.alerts.length - 1]
    expect(added.threshold_percent).toBe(50)
    expect(added.severity).toBe('info')
    expect(added.id).not.toBe(seed.alerts[seed.alerts.length - 1].id)
  })

  it('occasionally flips an alert severity', () => {
    const seed = seedCannedState()
    // Random calls per tick, in order: growth fraction, flip chance
    // (< 0.1 flips), flip index. (The daily series no longer consumes
    // a random call: its last point just grows by the tick's delta.)
    const flipped = tickCannedState(seed, sequenceRandom([0.5, 0.05, 0]))
    expect(flipped.alerts[0].severity).not.toBe(seed.alerts[0].severity)
    expect(flipped.alerts[0].severity).toBe('warning')
    const calm = tickCannedState(seed, sequenceRandom([0.5, 0.9]))
    expect(calm.alerts).toEqual(seed.alerts)
  })

  it('getLiveCanned returns reconciled values for every path the pages call', () => {
    resetLiveCanned()
    const summary = getLiveCanned('/usage/summary') as UsageSummary
    const { services } = getLiveCanned('/services') as {
      services: Array<{ public_id: string; used_bytes: number }>
    }
    expect(summary.used_bytes).toBe(
      services.reduce((total, service) => total + service.used_bytes, 0),
    )
    const dashboard = getLiveCanned('/usage/dashboard') as {
      summary: UsageSummary
      charts: { daily: Array<{ period: string }> }
      alerts: unknown[]
    }
    expect(dashboard.summary.used_bytes).toBe(summary.used_bytes)
    const series = getLiveCanned('/usage/series?granularity=daily') as {
      rows: Array<{ period: string }>
    }
    expect(dashboard.charts.daily).toEqual(series.rows)
    const weekly = getLiveCanned('/usage/series?granularity=weekly') as {
      rows: Array<{ period: string }>
    }
    expect(weekly.rows).toHaveLength(6)
    const serviceUsage = getLiveCanned('/services/1/usage/daily') as {
      rows: Array<{ period: string; bytes_total: number }>
    }
    expect(serviceUsage.rows).toHaveLength(14)
    expect(serviceUsage.rows.map((row) => row.period)).toEqual(
      series.rows.map((row) => row.period),
    )
    const top = getLiveCanned('/reports/top-consumers') as {
      rows: Array<{ public_id: string; bytes_total: number }>
    }
    expect(top.rows[0].bytes_total).toBe(
      Math.max(...services.map((service) => service.used_bytes)),
    )
    const peak = getLiveCanned('/reports/peak-analysis') as {
      peak_period: string
      peak_bytes: number
    }
    const dailyRows = getLiveCanned('/usage/series?granularity=daily') as {
      rows: Array<{ period: string; bytes_total: number }>
    }
    expect(peak.peak_bytes).toBe(Math.max(...dailyRows.rows.map((row) => row.bytes_total)))
    // Non-live paths fall through to the static mock.
    const devices = getLiveCanned('/devices') as { devices: Array<{ hostname: string }> }
    expect(devices.devices[0].hostname).toBe('srv-01')
    const unknown = getLiveCanned('/no-such-endpoint') as Record<string, unknown>
    expect(unknown.rows).toEqual([])
  })
})

describe('useLiveData hook', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetLiveCanned()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    if ('hidden' in document) {
      // @ts-expect-error removing the test-only own property
      delete document.hidden
    }
  })

  it('fetches initially via apiGet with mock source and sets lastUpdated', async () => {
    const { result } = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    await flush()
    expect(result.current.data?.used_bytes).toBe(SEED_USED)
    expect(result.current.source).toBe('canned')
    expect(result.current.lastUpdated).not.toBeNull()
    expect(result.current.live).toBe(true)
  })

  it('polls every 5s in mock mode and the data visibly advances', async () => {
    const { result } = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    await flush()
    const first = result.current.data?.used_bytes ?? 0
    await advance(5000)
    const second = result.current.data?.used_bytes ?? 0
    expect(second).toBeGreaterThan(first)
    await advance(5000)
    const third = result.current.data?.used_bytes ?? 0
    expect(third).toBeGreaterThan(second)
    expect(result.current.lastUpdated).not.toBeNull()
  })

  it('pauses while hidden and ticks immediately on becoming visible again', async () => {
    const { result } = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    await flush()
    const beforeHide = result.current.data?.used_bytes ?? 0
    act(() => {
      setHiddenAndDispatch()
    })
    expect(result.current.live).toBe(false)
    await advance(30000)
    expect(result.current.data?.used_bytes).toBe(beforeHide)
    // Becoming visible ticks at once, without advancing the timers.
    act(() => {
      setVisibleAndDispatch()
    })
    await flush()
    expect(result.current.live).toBe(true)
    expect(result.current.data?.used_bytes ?? 0).toBeGreaterThan(beforeHide)
  })

  it('advances the simulation exactly once per 5s no matter how many hooks are mounted', async () => {
    const hookA = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    const hookB = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    const hookC = renderHook(() => useLiveData<{ services: unknown[] }>('/services'))
    await flush()
    expect(getLiveCannedState().tick).toBe(0)
    await advance(5000)
    // Three hooks, one shared ticker: exactly one tick, not three.
    expect(getLiveCannedState().tick).toBe(1)
    // All hooks read the same singleton state.
    expect(hookA.result.current.data?.used_bytes).toBe(
      hookB.result.current.data?.used_bytes,
    )
    await advance(10000)
    expect(getLiveCannedState().tick).toBe(3)
    // The daily window never slides while the hooks poll.
    const series = getLiveCanned('/usage/series?granularity=daily') as {
      rows: Array<{ period: string }>
    }
    expect(series.rows.map((row) => row.period)[0]).toBe('2026-11-18')
    expect(series.rows.map((row) => row.period)[series.rows.length - 1]).toBe('2026-12-01')
    hookA.unmount()
    hookB.unmount()
    hookC.unmount()
  })

  it('refresh() re-reads immediately without advancing the simulation', async () => {
    const { result } = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    await flush()
    await advance(5000)
    const before = result.current.data?.used_bytes ?? 0
    const updatedBefore = result.current.lastUpdated?.getTime() ?? 0
    await advance(1000)
    act(() => {
      result.current.refresh()
    })
    await flush()
    // Same state (no tick fired between), but lastUpdated moved to now.
    expect(result.current.data?.used_bytes).toBe(before)
    expect(result.current.lastUpdated?.getTime() ?? 0).toBeGreaterThan(updatedBefore)
  })

  it('advances lastUpdated on every successful tick', async () => {
    const { result } = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    await flush()
    const first = result.current.lastUpdated?.getTime() ?? 0
    await advance(5000)
    const second = result.current.lastUpdated?.getTime() ?? 0
    expect(second - first).toBe(5000)
  })

  it('keeps old data and lastUpdated when a fetch fails in real mode', async () => {
    vi.stubEnv('VITE_CANNED_DATA', 'false')
    const summary = {
      service_id: 1,
      public_id: 'ADS-SRV-2026-000001',
      quota_bytes: SEED_QUOTA,
      used_bytes: SEED_USED,
      remaining_bytes: SEED_QUOTA - SEED_USED,
      used_percent: 30,
      is_incomplete: false,
    }
    const fetchMock = vi.fn(async () => {
      if (fetchMock.mock.calls.length === 1) {
        return { ok: true, json: async () => summary }
      }
      throw new Error('network down')
    })
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    const { result } = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.current.source).toBe('api')
    expect(result.current.data?.used_bytes).toBe(SEED_USED)
    const updatedAt = result.current.lastUpdated
    // Real mode polls every 30s, not every 5s.
    await advance(5000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(25000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    // Failed tick: old data and lastUpdated are kept, polling stays live.
    expect(result.current.data?.used_bytes).toBe(SEED_USED)
    expect(result.current.lastUpdated).toBe(updatedAt)
    expect(result.current.live).toBe(true)
  })

  it('never shows mock data when the FIRST fetch fails in real mode', async () => {
    // Regression (user, 2026-12-07): the dashboard's /usage/summary,
    // /usage/alerts and /reports/usage have no global real-backend
    // endpoint (service_id is required), so in a real-mode bundle their
    // first fetch 400s. The hook used to start with source 'canned' and
    // only flip on a SUCCESSFUL fetch, so it stayed on the mock ticker
    // and fed demo data (1024 GiB quota, demo services/alerts) into the
    // live site forever. Real mode must start as 'api' and keep polling
    // the API: failed fetches show no data + the error, never the demo.
    vi.stubEnv('VITE_CANNED_DATA', 'false')
    const fetchMock = vi.fn(async () => {
      throw new Error('network down')
    })
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    const { result } = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.current.source).toBe('api')
    expect(result.current.data).toBeNull()
    expect(result.current.error).toBe('network down')
    // Ticks keep polling the API, never the mock simulation: the demo
    // summary (1024 GiB quota) must never appear, even after 30s.
    await advance(5000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(25000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.current.data).toBeNull()
    expect(result.current.source).toBe('api')
  })

  it('never shows the failure banner for a 429 in real mode', async () => {
    // Live 429s (user, 2026-12-07): the admins page showed "بارگذاری
    // داده ناموفق بود: API 429 ..." whenever the global throttle bit.
    // A 429 is server backpressure, not a data failure — apiGet already
    // retried once after Retry-After, and the hook keeps the old data
    // and retries on the next 30s tick, so it stays silent instead of
    // raising the banner. Real failures (500/network) still report.
    vi.stubEnv('VITE_CANNED_DATA', 'false')
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 429,
      headers: { get: (name: string) => (name === 'Retry-After' ? '0' : null) },
      text: async () =>
        JSON.stringify({ detail: 'Request was throttled. Expected available in 5 seconds.' }),
    }))
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    const { result } = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    await flush()
    // The 0s retry timer only fires on a timer advance under fake timers.
    await advance(0)
    // apiGet retried once after Retry-After: 2 fetches, still 429 —
    // but the hook reports no error and keeps polling silently.
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.current.data).toBeNull()
    expect(result.current.error).toBeNull()
    await advance(30000)
    // The tick's retry timer lands exactly on the 30s boundary, so
    // advance past it for the retry to fire.
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(result.current.error).toBeNull()
  })

  it('still reports a 500 as an error in real mode', async () => {
    // Only 429 is silenced (see the test above): a real server error
    // must still surface so the UI shows the retry banner.
    vi.stubEnv('VITE_CANNED_DATA', 'false')
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 500,
      headers: { get: () => null },
      text: async () => JSON.stringify({ detail: 'boom' }),
    }))
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    const { result } = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.current.data).toBeNull()
    expect(result.current.error).toBe('API 500: boom')
  })

  it('stops polling after unmount', async () => {
    vi.stubEnv('VITE_CANNED_DATA', 'false')
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ used_percent: 30 }),
    }))
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    const { unmount } = renderHook(() => useLiveData<UsageSummary>('/usage/summary'))
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    unmount()
    await advance(60000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('LiveProvider and LiveBadge', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetLiveCanned()
  })

  afterEach(() => {
    vi.useRealTimers()
    if ('hidden' in document) {
      // @ts-expect-error removing the test-only own property
      delete document.hidden
    }
  })

  function Probe() {
    const { lastUpdated, live } = useLive()
    return (
      <div data-testid="probe">
        {live ? 'live' : 'paused'}|{lastUpdated ? lastUpdated.toISOString() : 'none'}
      </div>
    )
  }

  function Harness() {
    useLiveData<UsageSummary>('/usage/summary')
    return <Probe />
  }

  it('reports the hook status to the provider for the header badge', async () => {
    render(
      <LiveProvider>
        <Harness />
      </LiveProvider>,
    )
    await flush()
    const probe = screen.getByTestId('probe')
    expect(probe).toHaveTextContent(/^live\|/)
    expect(probe.textContent).not.toContain('none')
    const first = probe.textContent ?? ''
    await advance(5000)
    expect(screen.getByTestId('probe').textContent).not.toBe(first)
  })

  it('useLive defaults to not-live with no lastUpdated outside a provider', () => {
    render(<Probe />)
    expect(screen.getByTestId('probe')).toHaveTextContent('paused|none')
  })

  it('renders labels and the last-updated time', () => {
    const updated = new Date('2026-11-29T12:34:56Z')
    render(
      <LiveBadge
        labels={{ live: 'Live', updated: 'Updated' }}
        lastUpdated={updated}
        live
        lang="en"
      />,
    )
    const badge = screen.getByTestId('live-badge')
    expect(badge).toHaveTextContent('Live')
    expect(badge).toHaveTextContent('Updated')
    expect(badge).toHaveTextContent(formatTime(updated, 'en'))
    expect(hasAnimatedClass(badge)).toBe(false)
    expect(badge.querySelector('.bg-emerald-500')).not.toBeNull()
  })

  it('renders the last-updated time in Persian (24h, Persian digits, no AM/PM) in fa', () => {
    const updated = new Date('2026-11-29T16:34:56Z')
    render(
      <LiveBadge
        labels={{ live: 'زنده', updated: 'به‌روز شده' }}
        lastUpdated={updated}
        live
        lang="fa"
      />,
    )
    const badge = screen.getByTestId('live-badge')
    expect(badge).toHaveTextContent('به‌روز شده')
    expect(badge.textContent).not.toMatch(/AM|PM/i)
    expect(badge.textContent).toMatch(/[۰-۹]/)
    expect(badge).toHaveTextContent(formatTime(updated, 'fa'))
  })

  it('renders the last-updated time with AM/PM in en', () => {
    const updated = new Date('2026-11-29T16:34:56Z')
    render(
      <LiveBadge
        labels={{ live: 'Live', updated: 'Updated' }}
        lastUpdated={updated}
        live
        lang="en"
      />,
    )
    const badge = screen.getByTestId('live-badge')
    expect(badge.textContent).toMatch(/[AP]M/)
  })

  it('renders without an updated time when lastUpdated is null and never pings', () => {
    render(
      <LiveBadge labels={{ live: 'Live', updated: 'Updated' }} lastUpdated={null} live={false} />,
    )
    const badge = screen.getByTestId('live-badge')
    expect(badge).toHaveTextContent('Live')
    expect(badge).not.toHaveTextContent('Updated')
    expect(hasAnimatedClass(badge)).toBe(false)
  })
})

