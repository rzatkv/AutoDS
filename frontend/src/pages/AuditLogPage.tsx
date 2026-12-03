import { RowDetailModal } from '../components/Modal'
import { DatePicker } from '../components/DatePicker'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatDateTimeInSystem, isValidIsoDate, t, type Lang, type TranslationKey } from '../i18n'
import { type Row } from './shared'
import { DataTable, EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'


export type ActivityItem = {
  id: string; type: string; user: string; action: string; target: string; time: string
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

/** Normalize one activity row: the demo mock returns
 * {type, user, action, target, time} while the real backend
 * (GET /activity-log) returns {data:[{type, actor_id, action,
 * object_type, object_id, message, created_at, ...}]} — accept both. */
function normalizeActivity(row: Record<string, unknown>): ActivityItem {
  const action = String(row.action ?? '')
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
  }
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
  if (q) params.set('q', q)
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
            lang={lang} initialSystem={calendarSystem} ariaLabel={t(lang, 'dateFrom')}
            placeholder={t(lang, 'dateIsoPlaceholder')} />
          <label className="settings-meta" htmlFor="activity-to">{t(lang, 'dateTo')}</label>
          <DatePicker id="activity-to" testId="activity-filter-to" value={to} onChange={setTo}
            lang={lang} initialSystem={calendarSystem} ariaLabel={t(lang, 'dateTo')}
            placeholder={t(lang, 'dateIsoPlaceholder')} />
          <label className="settings-meta" htmlFor="activity-q">{t(lang, 'filterText')}</label>
          <input id="activity-q" data-testid="activity-filter-q" value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder={t(lang, 'filterText')} />
        </div>
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          rows.length === 0 ? (
            <EmptyState testId="audit-table-empty" />
          ) : (
            <DataTable
              rows={rows}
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
