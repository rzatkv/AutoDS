// Presentational live badge: a static dot + live text + last-updated time.
// (The pinging dot was removed with every other animation, user 2026-12-07.)
// All display strings arrive as props (labels) — this component never reads
// i18n itself; the caller passes translated strings. lastUpdated/live come
// from useLive() or from a useLiveData() result. The time is formatted
// with the app language (formatTime): a bare toLocaleTimeString()
// rendered the browser-locale "2:05 PM" in the Persian UI.
import { formatTime, type Lang } from '../i18n'

export type LiveBadgeLabels = {
  live: string
  updated: string
}

export type LiveBadgeProps = {
  labels: LiveBadgeLabels
  lastUpdated?: Date | null
  live?: boolean
  lang?: Lang
}

export function LiveBadge({ labels, lastUpdated = null, live = true, lang = 'en' }: LiveBadgeProps) {
  return (
    <span
      data-testid="live-badge"
      className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400"
    >
      <span className="relative flex h-2 w-2" aria-hidden="true">
        <span
          className={`relative inline-flex h-2 w-2 rounded-full ${
            live ? 'bg-emerald-500' : 'bg-slate-400'
          }`}
        />
      </span>
      <span>{labels.live}</span>
      {lastUpdated && (
        <span>
          {labels.updated} {formatTime(lastUpdated, lang)}
        </span>
      )}
    </span>
  )
}
