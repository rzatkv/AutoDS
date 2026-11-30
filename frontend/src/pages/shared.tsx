import { useApp } from '../context'
import { t } from '../i18n'
import { SearchX } from 'lucide-react'


export type Row = Record<string, string | number | boolean>


export function PageIntro({ title, note }: { title: string; note?: string }) {
  return (
    <div className="col-span-full page-intro">
      {/* LMP page titles are a gradient h1 (Dashboard.js, Profile.js) —
          the plain h2 never looked like LMP's. */}
      <h1 className="gradient-text">{title}</h1>
      {note && <p className="page-intro-note">{note}</p>}
    </div>
  )
}


/** Page-level empty state (LMP .empty-state): dashed glass panel with
 * an icon, not a bare line of muted text. */
export function EmptyState({ testId, label }: { testId?: string; label?: string }) {
  const { lang } = useApp()
  return (
    <div data-testid={testId} className="empty-state" role="status">
      <SearchX size={32} aria-hidden="true" />
      <p>{label ?? t(lang, 'noResults')}</p>
    </div>
  )
}


/** Shared loading / error / empty states for API-backed pages. */
export function LoadState({ loading, error, onRetry }: {
  loading: boolean
  error: string | null
  onRetry?: () => void
}) {
  const { lang } = useApp()
  if (loading) {
    return <p data-testid="loading-state" className="loading-state">{t(lang, 'loading')}</p>
  }
  if (error) {
    return (
      <div data-testid="error-state" role="alert" className="error-state">
        <p>{t(lang, 'loadError')}: {error}</p>
        {onRetry && (
          <button type="button" data-testid="retry-load" onClick={onRetry}
            className="btn-ghost">
            {t(lang, 'retry')}
          </button>
        )}
      </div>
    )
  }
  return null
}


export function DataTable({ rows, testId, caption, onRowClick }: {
  rows: Row[]
  testId: string
  caption?: string
  /** When given, a row click opens a detail popup instead of doing nothing. */
  onRowClick?: (row: Row) => void
}) {
  if (rows.length === 0) {
    return <EmptyState testId={`${testId}-empty`} />
  }
  const columns = Object.keys(rows[0])
  return (
    <div className="table-wrap">
      <table data-testid={testId}>
        {caption && <caption className="table-caption">{caption}</caption>}
        <thead>
          <tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={index}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={onRowClick ? 'table-row-clickable' : undefined}
            >
              {columns.map((column) => <td key={column}>{String(row[column])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
