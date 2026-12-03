import { apiGet } from '../api'
import { DatePicker } from '../components/DatePicker'
import { Modal } from '../components/Modal'
import { Card, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatBytes, formatDateInSystem, isValidIsoDate, t } from '../i18n'
import { type ServiceItem } from '../mockData'
import { DataTable, LoadState, PageIntro } from './shared'
import { useState } from 'react'


type ScopeKind = '' | 'user_group' | 'user' | 'service'

type ConsumerRow = { public_id: string; bytes_total: number }

export function ReportsPage() {
  const { lang, calendarSystem } = useApp()
  const [exported, setExported] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [scopeKind, setScopeKind] = useState<ScopeKind>('')
  const [scopeId, setScopeId] = useState('')
  const [exportOpen, setExportOpen] = useState(false)
  // The backend returns {data:[{public_id, used_bytes, ...}]} for
  // top-consumers; the demo mock returns {rows:[{public_id,
  // bytes_total}]} — accept both.
  const consumers = useLiveQuery<{ rows?: ConsumerRow[]; data?: Array<{ public_id: string; used_bytes?: number; bytes_total?: number }> }>(
    '/reports/top-consumers', { rows: [] },
  )
  const consumerRows: ConsumerRow[] = (consumers.data.rows ?? consumers.data.data ?? []).map((row) => ({
    public_id: row.public_id,
    bytes_total: (row as { used_bytes?: number; bytes_total?: number }).used_bytes
      ?? (row as { bytes_total?: number }).bytes_total ?? 0,
  }))
  // Peak analysis requires a granularity (1m/5m/1h/1d) and returns
  // {data:[{public_id, period_start, bytes_total}]} — show the single
  // biggest peak; the mock returns one {peak_period, peak_bytes} row.
  const peak = useLiveQuery<{ peak_period?: string; peak_bytes?: number; data?: Array<{ public_id: string; period_start: string; bytes_total: number }> }>(
    '/reports/peak-analysis?granularity=1d', { peak_period: '', peak_bytes: 0 },
  )
  const peakRow = peak.data.data !== undefined
    ? peak.data.data.reduce((best, row) => (row.bytes_total > (best?.bytes_total ?? -1) ? row : best), undefined as { public_id: string; period_start: string; bytes_total: number } | undefined)
    : undefined
  const peakPeriod = peakRow?.period_start ?? peak.data.peak_period ?? ''
  const peakBytes = peakRow?.bytes_total ?? peak.data.peak_bytes ?? 0
  // Scope selectors: single user = a customer, single service = a
  // service; a user group has no list endpoint yet, so its id is typed.
  const services = useLiveQuery<{ services?: ServiceItem[]; data?: ServiceItem[] }>('/services', { services: [] })
  const serviceOptions = services.data.services ?? services.data.data ?? []
  const customers = useLiveQuery<{ customers: Array<{ id: number; display_name: string }> }>(
    '/customers', { customers: [] },
  )
  function scopeParam(): [string, string] | null {
    if (!scopeKind || !scopeId) return null
    if (scopeKind === 'user_group') return ['customer_group_id', scopeId]
    if (scopeKind === 'user') return ['customer_id', scopeId]
    return ['service_id', scopeId]
  }
  function download(filename: string, content: string, mime: string) {
    // jsdom (tests) has no createObjectURL — the export result message
    // is the assertion there; the download only runs in a real browser.
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return
    const url = URL.createObjectURL(new Blob([content], { type: mime }))
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
  }
  async function exportReport(output: 'json' | 'csv') {
    setError(null)
    try {
      // GET /reports/export takes `type` (required) and `output`
      // (NOT `format` — DRF treats ?format= as a renderer override and
      // 404s). Always fetch JSON through apiGet (a raw CSV response
      // would break .json()) and build the CSV client-side.
      const params = new URLSearchParams()
      params.set('type', 'top_consumers')
      // Date filters are DatePickers now (the native date input showed
      // the browser-locale "mm/dd/yyyy" placeholder in the Persian UI):
      // only a valid ISO date is sent.
      if (from && isValidIsoDate(from)) params.set('from', `${from}T00:00:00`)
      if (to && isValidIsoDate(to)) params.set('to', `${to}T23:59:59`)
      const scope = scopeParam()
      if (scope) params.set(scope[0], scope[1])
      params.set('output', 'json')
      const result = await apiGet<{ format?: string; rows?: Array<Record<string, unknown>>; csv?: string }>(
        `/reports/export?${params.toString()}`,
      )
      const rows = result.data.rows ?? consumerRows.map((row) => ({ service: row.public_id, bytes_total: row.bytes_total }))
      if (output === 'csv') {
        const csv = ['service,bytes_total', ...rows.map((row) => {
          const rec = row as Record<string, unknown>
          return `${String(rec.public_id ?? rec.service ?? '')},${String(rec.used_bytes ?? rec.bytes_total ?? '')}`
        })].join('\n')
        download(`autods-report.${output}`, csv, 'text/csv')
      } else {
        download(`autods-report.${output}`, JSON.stringify(rows, null, 2), 'application/json')
      }
      setExported(`${result.source}:${output}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'reports')} />
      <Card title={t(lang, 'peakDay')} testId="peak-card">
        <LoadState loading={peak.loading} error={peak.error} onRetry={peak.retry} />
        {!peak.loading && !peak.error && peakPeriod && (
          <p data-testid="reports-peak" className="peak-line">
            {formatDateInSystem(peakPeriod, calendarSystem, lang)}: {formatBytes(peakBytes, lang)}
          </p>
        )}
      </Card>
      {/* Popups round (user, 2026-11-30): the report-export panel
          (date range + scope + format) opens as a portaled modal
          from an Export button — it is an action flow, not list
          content. The list itself stays on the page. */}
      <div className="col-span-full">
        <div className="toolbar">
          <button
            type="button"
            data-testid="report-export-open"
            className="btn-primary"
            onClick={() => setExportOpen(true)}
          >
            {t(lang, 'exportReport')}
          </button>
        </div>
      </div>
      {exportOpen && (
        <Modal title={t(lang, 'exportReport')} onClose={() => setExportOpen(false)} testId="report-export-modal">
          <div className="toolbar">
          <label className="settings-meta" htmlFor="report-from">{t(lang, 'dateFrom')}</label>
          <DatePicker id="report-from" testId="report-from" value={from} onChange={setFrom}
            lang={lang} initialSystem={calendarSystem} ariaLabel={t(lang, 'dateFrom')}
            placeholder={t(lang, 'dateIsoPlaceholder')} />
          <label className="settings-meta" htmlFor="report-to">{t(lang, 'dateTo')}</label>
          <DatePicker id="report-to" testId="report-to" value={to} onChange={setTo}
            lang={lang} initialSystem={calendarSystem} ariaLabel={t(lang, 'dateTo')}
            placeholder={t(lang, 'dateIsoPlaceholder')} />
          <label className="settings-meta" htmlFor="report-scope-kind">{t(lang, 'reportScope')}</label>
          <select id="report-scope-kind" data-testid="report-scope-kind" value={scopeKind}
            onChange={(event) => { setScopeKind(event.target.value as ScopeKind); setScopeId('') }}
            aria-label={t(lang, 'reportScope')}>
            <option value="">{t(lang, 'all')}</option>
            <option value="user_group">{t(lang, 'scopeUserGroup')}</option>
            <option value="user">{t(lang, 'scopeUser')}</option>
            <option value="service">{t(lang, 'scopeService')}</option>
          </select>
          {scopeKind === 'service' && (
            <select data-testid="report-scope-id" value={scopeId}
              onChange={(event) => setScopeId(event.target.value)}
              aria-label={t(lang, 'scopeId')}>
              <option value="">{t(lang, 'all')}</option>
              {serviceOptions.map((service) => (
                <option key={service.id} value={service.public_id}>{service.public_id}</option>
              ))}
            </select>
          )}
          {scopeKind === 'user' && (
            <select data-testid="report-scope-id" value={scopeId}
              onChange={(event) => setScopeId(event.target.value)}
              aria-label={t(lang, 'scopeId')}>
              <option value="">{t(lang, 'all')}</option>
              {customers.data.customers.map((customer) => (
                <option key={customer.id} value={customer.id}>{customer.display_name}</option>
              ))}
            </select>
          )}
          {scopeKind === 'user_group' && (
            <input data-testid="report-scope-id" value={scopeId}
              onChange={(event) => setScopeId(event.target.value)}
              placeholder={t(lang, 'scopeId')}
              aria-label={t(lang, 'scopeId')} />
          )}
          {/* The format used to be a dropdown here, but the two
              buttons below already pick the format explicitly — the
              dropdown was read by nothing, so it is gone. */}
        </div>
        <div className="toolbar">
          <button data-testid="export-json" type="button" onClick={() => exportReport('json')}
            className="btn-primary">{t(lang, 'exportJson')}</button>
          <button data-testid="export-csv" type="button" onClick={() => exportReport('csv')}
            className="btn-ghost">{t(lang, 'exportCsv')}</button>
          {exported && <span data-testid="export-result" className="success-message">{exported}</span>}
          {error && <span data-testid="export-error" role="alert" className="error-message">{t(lang, 'loadError')}: {error}</span>}
        </div>
        </Modal>
      )}
      <div className="col-span-full">
        <LoadState loading={consumers.loading} error={consumers.error} onRetry={consumers.retry} />
        {!consumers.loading && !consumers.error && (
          <DataTable
            rows={consumerRows.map((row) => ({
              [t(lang, 'service')]: row.public_id,
              [t(lang, 'used')]: formatBytes(row.bytes_total, lang),
            }))}
            testId="reports-table"
            caption={t(lang, 'topConsumers')}
          />
        )}
      </div>
    </>
  )
}
