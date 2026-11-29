// Live polling hook (mirrors LicenseManagerPro's useLiveRefresh behaviour).
//
//   const { data, source, lastUpdated, live, refresh } = useLiveData<T>(path)
//
// Behaviour:
//   - Initial fetch via apiGet(path) — the fixed backend contract, mock or
//     real depending on VITE_USE_MOCK (see src/api.ts, read-only).
//   - Then re-fetches on an interval: mock mode every 5s (the simulated
//     feed must visibly move within a minute of watching), real-backend
//     mode every 30s. The interval follows the `source` of the last
//     successful fetch, so it switches as soon as the mode is known.
//   - In mock mode the re-fetch goes through getLiveMock(path) — the
//     simulation advances one tick per poll — instead of re-reading the
//     static mock data apiGet returns.
//   - PAUSES while the tab is hidden (document.visibilitychange) and ticks
//     once immediately when the tab becomes visible again, then restarts
//     the interval. Cleans up on unmount.
//   - A failed fetch fails SILENTLY: the old data and lastUpdated are kept
//     and the next tick retries.
//   - lastUpdated updates on every successful fetch; `live` is true while
//     polling is active (mounted and tab visible).
//   - refresh() triggers one immediate re-fetch without disturbing the timer.
//   - When rendered inside a LiveProvider, each successful fetch /
//     visibility change is reported there so the header badge stays current.
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiGet } from '../api'
import { advanceLiveMock, getLiveMock } from './liveMock'
import { useLiveReport } from './LiveProvider'

/** Poll interval in mock mode: the simulation must visibly move within a minute. */
export const MOCK_POLL_MS = 5000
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

  // One poll step: mock mode advances the simulation, real mode re-fetches.
  // Silent on failure by design — old data is kept, next tick retries.
  const fetchTick = useCallback(async () => {
    try {
      if (sourceRef.current === 'mock') {
        advanceLiveMock()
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

  // Polling timer with LMP-style visibility pause/resume.
  useEffect(() => {
    const intervalMs = source === 'mock' ? MOCK_POLL_MS : API_POLL_MS
    let timer: ReturnType<typeof setInterval> | null = null
    const tick = () => {
      const result = fetchTickRef.current()
      if (result && typeof result.catch === 'function') result.catch(() => {})
    }
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
    }
    const start = () => {
      stop()
      timer = setInterval(tick, intervalMs)
    }
    const onVisibility = () => {
      if (document.hidden) {
        stop()
        setLive(false)
      } else {
        setLive(true)
        tick()
        start()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    if (document.hidden) {
      setLive(false)
    } else {
      setLive(true)
      start()
    }
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [path, source])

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
