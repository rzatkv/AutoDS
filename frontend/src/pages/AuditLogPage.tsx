import { RowDetailModal } from '../components/Modal'
import { DatePicker } from '../components/DatePicker'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatDateTimeInSystem, isValidIsoDate, t, type Lang, type TranslationKey } from '../i18n'
import { type Row } from './shared'
import { DataTable, EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'


export type ActivityItem = {
  id: string; type: string; user: string; action: string; target: string; time: string; component?: string
}

/** Type codes (audit/system) shown as translated labels; genuinely
 * unknown codes fall back to the raw value. */
const TYPE_LABEL: Record<string, TranslationKey> = {
  audit: 'activityTypeAudit',
  system: 'activityTypeSystem',
}

/** Action codes (audit actions + system-log levels) shown as
 * translated labels; genuinely unknown codes fall back to the raw
 * value. The target/message column stays raw: it is free-form
 * backend/system log prose, not a code. */
const ACTION_LABEL: Record<string, TranslationKey> = {
  login: 'auditActionLogin',
  logout: 'auditActionLogout',
  policy_toggle: 'auditActionPolicyToggle',
  policy_create: 'auditActionPolicyCreate',
  dry_run: 'auditActionDryRun',
  service_create: 'auditActionServiceCreate',
  template_approve: 'auditActionTemplateApprove',
  notification_send: 'auditActionNotificationSend',
  settings_update: 'auditActionSettingsUpdate',
  info: 'logLevelInfo',
  warning: 'logLevelWarning',
  error: 'logLevelError',
}

function codeLabel(value: string, labels: Record<string, TranslationKey>, lang: Lang): string {
  const key = labels[value]
  return key ? t(lang, key) : value
}

/** Normalize one activity row: the canned layer returns
 * {type, user, action, target, time} while the real backend
 * (GET /activity-log) returns {data:[{type, actor_id, action,
 * object_type, object_id, message, created_at, ...}]} — accept both. */
function normalizeActivity(row: Record<string, unknown>): ActivityItem {
  // Real system rows carry the level in `level`, not `action` (the
  // the canned layer puts the level in `action` already) — normalize to `action`
  // so the level is shown and searchable in both modes.
  const action = String(row.action ?? row.level ?? '')
  const target = String(
    row.target ?? row.message
    ?? [action, row.object_type, row.object_id].filter(Boolean).join(' '),
  )
  const actor = row.actor_id
  return {
    id: String(row.id ?? ''),
    type: String(row.type ?? ''),
    user: row.user !== undefined ? String(row.user) : (actor === null || actor === undefined ? 'system' : String(actor)),
    action,
    target,
    time: String(row.created_at ?? row.time ?? ''),
    component: row.component !== undefined ? String(row.component) : undefined,
  }
}

/** The backend (and the canned layer) search English codes only — action
 * codes, object ids, messages, actor usernames. A term with any
 * non-ASCII letter (e.g. Persian) can never match server-side, so
 * sending it would return zero rows before any client-side filter
 * ever sees them. Such terms stay client-side only (see matchesQ). */
const SERVER_SEARCHABLE_Q = /^[\w\s\-./]+$/

/** Persian/Arabic-Indic digits → Latin, so «۵۰٪» and "50" match each
 * other in both directions. */
function latinDigits(value: string): string {
  return value.replace(/[۰-۹٠-٩]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩'.indexOf(d) % 10))
}

export function AuditLogPage() {
  const { lang, calendarSystem } = useApp()
  const [type, setType] = useState('')
  const [user, setUser] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [q, setQ] = useState('')
  const params = new URLSearchParams()
  if (type) params.set('type', type)
  // The backend filters `user` by numeric actor_id only (a non-numeric
  // value returns nothing), so free-text user names filter client-side.
  if (user && /^\d+$/.test(user.trim())) params.set('user', user.trim())
  // Date filters are DatePickers now (the native date input showed the
  // browser-locale "mm/dd/yyyy" placeholder in the Persian UI): only a
  // valid ISO date is sent, a half-typed value is ignored.
  if (from && isValidIsoDate(from)) params.set('from', from)
  if (to && isValidIsoDate(to)) params.set('to', to)
  // Free-text search (round 17 group B, item 3): only server-searchable
  // (Latin) terms go to the backend — the backend searches English
  // codes/messages, and a Persian term sent there returns zero rows.
  // Persian terms filter client-side below, against the DISPLAYED
  // (translated) text, so searching for what the table shows works.
  const serverQ = q && SERVER_SEARCHABLE_Q.test(q) ? q : ''
  if (serverQ) params.set('q', serverQ)
  const query = params.toString()
  const { data, loading, error, retry } = useLiveQuery<{ items?: ActivityItem[]; data?: Array<Record<string, unknown>> }>(
    `/activity-log${query ? `?${query}` : ''}`, { items: [] },
  )
  const [selected, setSelected] = useState<Row | null>(null)
  // «تاریخچه عملکرد»: audit log + system log merged into one page,
  // fed by GET /activity-log combining both sources.
  const userLower = user.toLowerCase()
  const items = (data.items ?? data.data ?? []).map((item) =>
    (item as ActivityItem).target !== undefined && (item as ActivityItem).time !== undefined
      ? item as ActivityItem
      : normalizeActivity(item as Record<string, unknown>),
  ).filter((item) => !userLower || /^\d+$/.test(user.trim()) || item.user.toLowerCase().includes(userLower))
  const rows: Row[] = items.map((item) => ({
    [t(lang, 'filterType')]: codeLabel(item.type, TYPE_LABEL, lang),
    // 'system' is the sentinel for a system (non-human) actor, not a
    // username — translate it like the other code values.
    [t(lang, 'filterUser')]: item.user === 'system' ? t(lang, 'auditUserSystem') : item.user,
    [t(lang, 'action')]: codeLabel(item.action, ACTION_LABEL, lang),
    [t(lang, 'message')]: item.target,
    // Raw ISO timestamps showed up verbatim in the table; localize.
    [t(lang, 'time')]: formatDateTimeInSystem(item.time, calendarSystem, lang),
  }))
  // Client-side free-text filter (round 17 group B, item 3): ONLY for
  // terms that were NOT sent to the server (non-Latin, e.g. Persian).
  // It matches against the DISPLAYED (translated) text — type/action
  // labels, user, target, formatted time — so a Persian term finds
  // what the fa UI shows. Latin terms are filtered server-side and
  // must NOT be re-filtered here: the server can match fields the
  // page no longer sees (e.g. the canned layer localizes the target to
  // Persian, so a Latin target term like "Quota-80" would be dropped
  // even though the server correctly returned the row).
  const qNeedle = latinDigits(q.trim().toLowerCase())
  const filteredRows = !qNeedle || serverQ ? rows : rows.filter((row, i) => {
    const item = items[i]
    const haystack = [
      ...Object.values(row),
      item.type, item.action, item.user, item.component ?? '',
    ].map((value) => latinDigits(String(value).toLowerCase()))
    return haystack.some((value) => value.includes(qNeedle))
  })
  return (
    <>
      <PageIntro title={t(lang, 'activityHistory')} />
      <div className="col-span-full glass-card chart-card">
        <div className="toolbar">
          <label className="settings-meta" htmlFor="activity-type">{t(lang, 'filterType')}</label>
          <select id="activity-type" data-testid="activity-filter-type" value={type}
            onChange={(event) => setType(event.target.value)}>
            <option value="">{t(lang, 'all')}</option>
            <option value="audit">{t(lang, 'activityTypeAudit')}</option>
            <option value="system">{t(lang, 'activityTypeSystem')}</option>
          </select>
          <label className="settings-meta" htmlFor="activity-user">{t(lang, 'filterUser')}</label>
          <input id="activity-user" data-testid="activity-filter-user" value={user}
            onChange={(event) => setUser(event.target.value)}
            placeholder={t(lang, 'filterUser')} />
          <label className="settings-meta" htmlFor="activity-from">{t(lang, 'dateFrom')}</label>
          <DatePicker id="activity-from" testId="activity-filter-from" value={from} onChange={setFrom}
            lang={lang} initialSystem={calendarSystem} ariaLabel={t(lang, 'dateFrom')} />
          <label className="settings-meta" htmlFor="activity-to">{t(lang, 'dateTo')}</label>
          <DatePicker id="activity-to" testId="activity-filter-to" value={to} onChange={setTo}
            lang={lang} initialSystem={calendarSystem} ariaLabel={t(lang, 'dateTo')} />
          <label className="settings-meta" htmlFor="activity-q">{t(lang, 'filterText')}</label>
          <input id="activity-q" data-testid="activity-filter-q" value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder={t(lang, 'filterText')} />
        </div>
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          filteredRows.length === 0 ? (
            <EmptyState testId="audit-table-empty" />
          ) : (
            <DataTable
              rows={filteredRows}
              testId="audit-table"
              caption={t(lang, 'activityHistory')}
              onRowClick={(row) => setSelected(row)}
            />
          )
        )}
      </div>
      {selected && (
        <RowDetailModal title={t(lang, 'rowDetails')} row={selected} onClose={() => setSelected(null)} />
      )}
    </>
  )
}
