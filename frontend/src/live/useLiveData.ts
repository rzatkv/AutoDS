// Live polling hook (mirrors LicenseManagerPro's useLiveRefresh behaviour).
//
//   const { data, source, lastUpdated, live, refresh } = useLiveData<T>(path)
//
// Behaviour:
//   - Initial fetch via apiGet(path) — the fixed backend contract, mock or
//     real depending on VITE_USE_MOCK (see src/api.ts, read-only).
//   - In mock mode the hook NEVER advances the simulation itself. It
//     subscribes to the single shared ticker in liveMock.ts
//     (subscribeLiveTick), which advances the feed exactly once per 5s
//     no matter how many hooks are mounted, and re-reads via
//     getLiveMock(path) on every tick notification. That is the fix for
//     the old N-hooks-N-advances bug: 7 hooks on the dashboard each
//     advanced the shared state once per interval (7x growth, daily
//     window sliding 7 days per tick).
//   - In real-backend mode the hook re-fetches via apiGet every 30s.
//   - PAUSES while the tab is hidden (the central ticker stops; this
//     hook reports live=false) and the ticker advances exactly once
//     immediately when the tab becomes visible again, then restarts.
//   - A failed fetch fails SILENTLY: the old data and lastUpdated are kept
//     and the next tick retries.
//   - lastUpdated updates on every successful fetch; `live` is true while
//     polling is active (mounted and tab visible).
//   - refresh() triggers one immediate re-fetch without disturbing the
//     timer — in mock mode it only re-reads the current state, it does
//     not advance the simulation.
//   - When rendered inside a LiveProvider, each successful fetch /
//     visibility change is reported there so the header badge stays current.
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiGet } from '../api'
import { getLiveMock, LIVE_TICK_MS, subscribeLiveTick } from './liveMock'
import { useLiveReport } from './LiveProvider'

/** Poll interval in mock mode: the simulation must visibly move within a minute. */
export const MOCK_POLL_MS = LIVE_TICK_MS
/** Poll interval against the real backend. */
export const API_POLL_MS = 30000

export type LiveDataResult<T> = {
  data: T | null
  source: 'mock' | 'api'
  lastUpdated: Date | null
  live: boolean
  refresh: () => void
  /** Last fetch error message, or null. Set on failure, cleared on success,
   * so a failed first fetch can show the retry banner instead of spinning
   * forever on the loading state. */
  error: string | null
}

export function useLiveData<T>(path: string): LiveDataResult<T> {
  const [data, setData] = useState<T | null>(null)
  // 'mock' until the first successful fetch says otherwise.
  const [source, setSource] = useState<'mock' | 'api'>('mock')
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [live, setLive] = useState<boolean>(
    () => typeof document === 'undefined' || !document.hidden,
  )
  const [error, setError] = useState<string | null>(null)
  const report = useLiveReport()

  const sourceRef = useRef(source)
  sourceRef.current = source

  // One poll step: mock mode only READS the shared simulation (the central
  // ticker owns advancing); real mode re-fetches via apiGet.
  // Silent on failure by design — old data is kept, next tick retries.
  // An empty path means "nothing selected yet" (detail queries): skip
  // entirely instead of requesting a bogus id-0 URL.
  const fetchTick = useCallback(async () => {
    if (!path) return
    try {
      if (sourceRef.current === 'mock') {
        setData(getLiveMock(path) as T)
        setLastUpdated(new Date())
        setError(null)
      } else {
        const result = await apiGet<T>(path)
        setData(result.data)
        setSource(result.source)
        setLastUpdated(new Date())
        setError(null)
      }
    } catch (err) {
      // Keep the old data, retry on the next tick — but record the error
      // so the UI can show the retry banner instead of loading forever.
      setError(err instanceof Error ? err.message : 'fetch failed')
    }
  }, [path])

  const fetchTickRef = useRef(fetchTick)
  fetchTickRef.current = fetchTick

  // Initial fetch via apiGet (the fixed contract), on mount / path change.
  useEffect(() => {
    if (!path) return undefined
    let active = true
    apiGet<T>(path)
      .then((result) => {
        if (!active) return
        setData(result.data)
        setSource(result.source)
        setLastUpdated(new Date())
        setError(null)
      })
      .catch((err: unknown) => {
        if (!active) return
        // Keep the old data, retry on the next tick — but record the error
        // so the UI can show the retry banner instead of loading forever.
        setError(err instanceof Error ? err.message : 'fetch failed')
      })
    return () => {
      active = false
    }
  }, [path])

  // Polling: mock mode subscribes to the single shared ticker and only
  // re-reads on notification; real mode polls apiGet on its own 30s timer.
  // An empty path (nothing selected) subscribes to nothing.
  useEffect(() => {
    if (!path) return undefined
    if (source === 'mock') {
      const onTick = () => {
        setData(getLiveMock(path) as T)
        setLastUpdated(new Date())
        setError(null)
      }
      return subscribeLiveTick(onTick)
    }
    let timer: ReturnType<typeof setInterval> | null = null
    const tick = () => {
      const result = fetchTickRef.current()
      if (result && typeof result.catch === 'function') result.catch(() => {})
    }
    timer = setInterval(tick, API_POLL_MS)
    return () => {
      if (timer !== null) clearInterval(timer)
    }
  }, [path, source])

  // Visibility: only the `live` flag lives here — pausing/resuming the
  // advance itself is the central ticker's job (see liveMock.ts).
  useEffect(() => {
    const onVisibility = () => {
      setLive(!document.hidden)
    }
    document.addEventListener('visibilitychange', onVisibility)
    setLive(!document.hidden)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  // Report status to the nearest LiveProvider (no-op outside one).
  useEffect(() => {
    report({ lastUpdated, live })
  }, [lastUpdated, live, report])

  const refresh = useCallback(() => {
    const result = fetchTickRef.current()
    if (result && typeof result.catch === 'function') result.catch(() => {})
  }, [])

  return { data, source, lastUpdated, live, refresh, error }
}
