// Live polling hook.
//
//   const { data, source, lastUpdated, live, refresh } = useLiveData<T>(path)
//
// Behaviour:
//   - Initial fetch via apiGet(path) — the fixed backend contract, canned
//     or real depending on VITE_CANNED_DATA (see src/api.ts, read-only).
//   - In canned-data mode the hook NEVER advances the simulation itself. It
//     subscribes to the single shared ticker in cannedData.ts
//     (subscribeCannedTick), which advances the feed exactly once per 5s
//     no matter how many hooks are mounted, and re-reads via
//     getLiveCanned(path) on every tick notification. That is the fix for
//     the old N-hooks-N-advances bug: 7 hooks on the dashboard each
//     advanced the shared state once per interval (7x growth, daily
//     window sliding 7 days per tick).
//   - In real-backend mode the hook re-fetches via apiGet every 30s.
//     A failed first fetch NEVER falls back to the canned simulation:
//     the source starts as 'api' when VITE_CANNED_DATA=false, so the
//     canned ticker is never subscribed in a real-mode bundle and the
//     widgets show their empty fallback + retry banner instead of
//     canned data (user, 2026-12-07).
//   - PAUSES while the tab is hidden (the central ticker stops; this
//     hook reports live=false) and the ticker advances exactly once
//     immediately when the tab becomes visible again, then restarts.
//   - A failed fetch fails SILENTLY: the old data and lastUpdated are kept
//     and the next tick retries.
//   - lastUpdated updates on every successful fetch; `live` is true while
//     polling is active (mounted and tab visible).
//   - refresh() triggers one immediate re-fetch without disturbing the
//     timer — in canned-data mode it only re-reads the current state, it
//     does not advance the simulation.
//   - When rendered inside a LiveProvider, each successful fetch /
//     visibility change is reported there so the header badge stays current.
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiGet, isCannedDataMode } from '../api'
import { useApp } from '../context'
import type { Lang } from '../i18n'
import { useLiveReport } from './LiveProvider'

/** Poll interval in canned-data mode: the simulation must visibly move
 * within a minute. Mirrors CANNED_TICK_MS in cannedData.ts (kept as a
 * literal here because this module must not statically import the
 * canned layer). */
export const CANNED_POLL_MS = 5000
/** Poll interval against the real backend. */
export const API_POLL_MS = 30000

/** A 429 is server backpressure, not a data failure: the backend limit
 * for authenticated admins was raised and apiGet already retried once
 * after Retry-After, so a 429 reaching the hook is a burst the next
 * 30s tick will retry. It must never raise the failure banner (live
 * 429s on the admins page, user 2026-12-07) — the hook keeps the old
 * data and stays silent, exactly as it does for any failed tick. */
const isRateLimited = (err: unknown): boolean =>
  err instanceof Error && err.message.startsWith('API 429')

export type LiveDataResult<T> = {
  data: T | null
  source: 'canned' | 'api'
  lastUpdated: Date | null
  live: boolean
  refresh: () => void
  /** Last fetch error message, or null. Set on failure, cleared on success,
   * so a failed first fetch can show the retry banner instead of spinning
   * forever on the loading state. */
  error: string | null
}

export function useLiveData<T>(path: string): LiveDataResult<T> {
  // Language (bug 2, user 2026-12-02): cannedGet localizes canned display
  // strings at FETCH time, so the data fetched on mount is a snapshot
  // in the language active at that moment. The old effect below only
  // depended on `path`, so after a fa→en→fa switch the dashboard
  // recent-customer rows kept showing the English names until the
  // next 5s live tick happened to re-read — the user saw stale
  // English rows with no reload. Re-fetching on `lang` re-localizes
  // every list immediately on a switch (canned-data mode re-reads the canned layer;
  // real mode re-fetches the backend, which is equally harmless).
  // All production consumers render inside AppProvider (via
  // useLiveQuery in widgets.tsx). Hook-level tests render useLiveData
  // WITHOUT a provider, where useApp() throws — there is no language
  // to track there (those tests never switch language), so fall back
  // to 'fa' instead of crashing the hook.
  let lang: Lang = 'fa'
  try {
    lang = useApp().lang
  } catch {
    lang = 'fa'
  }
  const [data, setData] = useState<T | null>(null)
  // Canned-data leak (user, 2026-12-07): this used to start as 'canned'
  // unconditionally and only flipped to 'api' when an apiGet SUCCEEDED.
  // Any path whose real-backend call FAILS — e.g. the dashboard's
  // /usage/summary, /usage/alerts and /reports/usage, which the backend
  // only serves per-service (service_id is required) — never flipped,
  // so the canned ticker below kept feeding canned data (1024 GiB quota,
  // canned services/alerts) into a real-mode bundle forever, on every
  // 5s tick. The build-time flag is the authority, not a fetch result:
  // in real mode the source starts as 'api' and the canned simulation is
  // never subscribed, so a failed fetch shows the empty fallback +
  // retry banner, never canned rows. In canned-data mode nothing changes.
  const [source, setSource] = useState<'canned' | 'api'>(() =>
    isCannedDataMode() ? 'canned' : 'api',
  )
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [live, setLive] = useState<boolean>(
    () => typeof document === 'undefined' || !document.hidden,
  )
  const [error, setError] = useState<string | null>(null)
  const report = useLiveReport()

  const sourceRef = useRef(source)
  sourceRef.current = source

  // One poll step: canned-data mode only READS the shared simulation (the
  // central ticker owns advancing); real mode re-fetches via apiGet. The
  // canned branch is gated on the build-time flag, not just on the local
  // source state: in real mode a failed first fetch must never fall
  // through to the canned simulation (see the source-state note above).
  // Silent on failure by design — old data is kept, next tick retries.
  // An empty path means "nothing selected yet" (detail queries): skip
  // entirely instead of requesting a bogus id-0 URL.
  const fetchTick = useCallback(async () => {
    if (!path) return
    try {
      if (import.meta.env.VITE_CANNED_DATA !== 'false' && sourceRef.current === 'canned') {
        const { getLiveCanned } = await import('../cannedData')
        setData(getLiveCanned(path) as T)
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
      // Except a 429: backpressure, never a banner (see isRateLimited).
      if (!isRateLimited(err)) {
        setError(err instanceof Error ? err.message : 'fetch failed')
      }
    }
  }, [path])

  const fetchTickRef = useRef(fetchTick)
  fetchTickRef.current = fetchTick

  // Initial fetch via apiGet (the fixed contract), on mount / path
  // change / LANGUAGE change (see the lang note above: a switch must
  // re-localize the canned data at once, not wait for the next tick).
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
        // Except a 429: backpressure, never a banner (see isRateLimited).
        if (!isRateLimited(err)) {
          setError(err instanceof Error ? err.message : 'fetch failed')
        }
      })
    return () => {
      active = false
    }
  }, [path, lang])

  // Polling: canned-data mode subscribes to the single shared ticker and
  // only re-reads on notification; real mode polls apiGet on its own 30s
  // timer. The canned branch is gated on the build-time flag (see the
  // source-state note above): a real-mode hook whose first fetch failed
  // must poll the API, never the canned simulation. An empty path
  // (nothing selected) subscribes to nothing.
  useEffect(() => {
    if (!path) return undefined
    if (import.meta.env.VITE_CANNED_DATA !== 'false' && source === 'canned') {
      // Re-read via the shared poll step (the central ticker owns
      // advancing); the canned layer is loaded dynamically here so the
      // server build drops this whole branch.
      const onTick = () => {
        const result = fetchTickRef.current()
        if (result && typeof result.catch === 'function') result.catch(() => {})
      }
      let unsubscribe: (() => void) | undefined
      let cancelled = false
      import('../cannedData').then((m) => {
        if (cancelled) return
        unsubscribe = m.subscribeCannedTick(onTick)
      }).catch(() => undefined)
      return () => {
        cancelled = true
        unsubscribe?.()
      }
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
  // advance itself is the central ticker's job (see cannedData.ts).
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
