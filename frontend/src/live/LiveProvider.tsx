// Live status shared with the header badge: the most recent successful
// fetch time across the page's live hooks, and whether polling is active.
// Thin by design: the provider renders children unchanged and holds no
// fetching logic itself — useLiveData() reports into it (see useLiveReport).
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

export type LiveStatus = {
  lastUpdated: Date | null
  live: boolean
}

type LiveContextValue = LiveStatus & {
  /** Called by useLiveData() after each fetch / visibility change. */
  report: (status: LiveStatus) => void
}

const LiveContext = createContext<LiveContextValue>({
  lastUpdated: null,
  live: false,
  report: () => {},
})

export function LiveProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<LiveStatus>(() => ({
    lastUpdated: null,
    live: typeof document !== 'undefined' && !document.hidden,
  }))
  const report = useCallback((next: LiveStatus) => {
    setStatus((prev) =>
      prev.lastUpdated === next.lastUpdated && prev.live === next.live ? prev : next,
    )
  }, [])
  const value = useMemo<LiveContextValue>(
    () => ({ ...status, report }),
    [status, report],
  )
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>
}

/** Header-badge accessor: the latest live status ({ lastUpdated, live }). */
export function useLive(): LiveStatus {
  const { lastUpdated, live } = useContext(LiveContext)
  return { lastUpdated, live }
}

/**
 * Internal: stable reporter for useLiveData(). Outside a LiveProvider it
 * is a no-op, so the hook works standalone too.
 */
export function useLiveReport(): (status: LiveStatus) => void {
  return useContext(LiveContext).report
}
