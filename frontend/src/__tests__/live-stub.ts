import { useEffect, useState } from 'react'
import { apiGet } from '../api'
import { cannedGet } from '../cannedData'

/**
 * Stand-in for the live track's useLiveData() (src/live/useLiveData.ts)
 * with the exact contract it promises:
 * useLiveData(path) returns { data, source, lastUpdated, live, refresh }.
 *
 * The real hook exists, but tests use this stub deliberately: the real
 * hook fetches asynchronously (data is null on first paint) and polls
 * every 5s, advancing the simulated feed — that makes assertions on
 * exact values flaky. This stub serves the mock feed synchronously in
 * canned-data mode (deterministic), and in real mode (VITE_CANNED_DATA=false) it
 * fetches through apiGet and reports failures via an `error` field,
 * which useLiveQuery() surfaces so pages can show their error banner
 * (the real hook fails silently by design, so in production a failed
 * fetch leaves the page on its loading state instead).
 */
export function useLiveData(path: string) {
  const useMock = import.meta.env.VITE_CANNED_DATA !== 'false'
  const [state, setState] = useState<{ data: unknown; error: string | null } | null>(null)
  // Refresh must re-read, like the real hook's refresh() — the old
  // no-op refresh left mutation tests staring at stale lists.
  const [tick, setTick] = useState(0)
  const refresh = () => setTick((current) => current + 1)

  useEffect(() => {
    if (useMock) return undefined
    let active = true
    apiGet<unknown>(path)
      .then((result) => {
        if (active) setState({ data: result.data, error: null })
      })
      .catch((err: Error) => {
        if (active) setState({ data: undefined, error: err.message })
      })
    return () => {
      active = false
    }
  }, [path, useMock, tick])

  if (useMock) {
    // Read fresh on every render (tick forces a re-render after refresh).
    void tick
    return {
      data: cannedGet(path),
      source: 'canned' as const,
      lastUpdated: new Date(),
      live: false,
      refresh,
      error: null as string | null,
    }
  }
  return {
    data: state?.data,
    source: 'api' as const,
    lastUpdated: state ? new Date() : null,
    live: false,
    refresh,
    error: state?.error ?? null,
  }
}
