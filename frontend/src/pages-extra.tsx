import { useState } from 'react'
import type { FormEvent } from 'react'
import { apiPost } from './api'
import { useApp } from './context'
import { formatBytes, t } from './i18n'
import { useLiveQuery } from './components/widgets'
import { ConfirmDialog, RowDetailModal, ServiceDetailModal } from './components/Modal'
import { Chart } from './components/Chart'
import { ThemePicker } from './components/ThemePicker'
import { SecuritySection } from './components/SecuritySection'
import { DataTable, EmptyState, LoadState, PageIntro } from './pages'
import type { ServiceItem } from './mockData'

type Row = Record<string, string | number | boolean>

/**
 * Wireframe pages (docs/10-ui-ux-wireframes.md §3.4, §3.6, §3.10–§3.15).
 * Endpoints follow docs/openapi.yaml. In mock mode the data comes from
 * mockData; in real mode a missing endpoint surfaces as an honest error
 * banner — success is never faked. All byte values render human-readable
 * via formatBytes; tables use the LMP glass style.
 */

const BYTE_KEYS = new Set(['quota_bytes', 'used_bytes', 'remaining_bytes', 'monthly_quota_bytes', 'bytes_total'])

function formatDetailValue(key: string, value: string | number | boolean, lang: 'fa' | 'en'): string {
  if (typeof value === 'number' && BYTE_KEYS.has(key)) return formatBytes(value, lang)
  return String(value)
}

export function ServiceDetailPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<Row>('/services/1', {})
  const usage = useLiveQuery<{ rows: Array<{ period: string; bytes_total: number }> }>(
    '/services/1/usage/daily', { rows: [] },
  )
  return (
    <>
      <PageIntro title={t(lang, 'serviceDetail')} />
      <div className="col-span-full glass-card chart-card">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && Object.keys(data).length > 0 && (
          <dl className="stat-list">
            {Object.entries(data).map(([key, value]) => (
              <div key={key} className="stat-row">
                <dt>{key}</dt>
                <dd className="key-cell">{formatDetailValue(key, value, lang)}</dd>
              </div>
            ))}
          </dl>
        )}
        {!loading && !error && Object.keys(data).length === 0 && (
          <EmptyState />
        )}
      </div>
      <div className="col-span-full glass-card chart-card">
        <h3 className="chart-title">{t(lang, 'usageTrend')}</h3>
        <LoadState loading={usage.loading} error={usage.error} onRetry={usage.retry} />
        {!usage.loading && !usage.error && (
          <Chart
            data={usage.data.rows.map((row) => ({ label: row.period.slice(5), value: row.bytes_total }))}
            type="line"
            testId="service-usage-chart"
            formatValue={(value) => formatBytes(value, lang)}
          />
        )}
      </div>
    </>
  )
}

export function AnalyzerPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ rows: Array<{ public_id: string; bytes_total: number }> }>('/reports/top-consumers', { rows: [] })
  const peak = useLiveQuery<{ peak_period: string; peak_bytes: number }>('/reports/peak-analysis', { peak_period: '', peak_bytes: 0 })
  const services = useLiveQuery<{ services: ServiceItem[] }>('/services', { services: [] })
  const [selected, setSelected] = useState<ServiceItem | null>(null)
  return (
    <>
      <PageIntro title={t(lang, 'analyzer')} />
      <div className="col-span-full glass-card chart-card">
        <h3 className="chart-title">{t(lang, 'peakDay')}</h3>
        <LoadState loading={peak.loading} error={peak.error} onRetry={peak.retry} />
        {!peak.loading && !peak.error && peak.data.peak_period && (
          <p data-testid="analyzer-peak" className="peak-line">
            {peak.data.peak_period}: {formatBytes(peak.data.peak_bytes, lang)}
          </p>
        )}
      </div>
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <DataTable
            rows={data.rows.map((row) => ({
              [t(lang, 'service')]: row.public_id,
              [t(lang, 'used')]: formatBytes(row.bytes_total, lang),
            }))}
            testId="analyzer-table"
            caption={t(lang, 'analyzer')}
            onRowClick={(row) => {
              const service = services.data.services.find(
                (item) => item.public_id === row[t(lang, 'service')],
              )
              if (service) setSelected(service)
            }}
          />
        )}
      </div>
      {selected && <ServiceDetailModal service={selected} onClose={() => setSelected(null)} />}
    </>
  )
}

export function DevicesPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ devices: Row[] }>('/devices', { devices: [] })
  const [selected, setSelected] = useState<Row | null>(null)
  return (
    <>
      <PageIntro title={t(lang, 'devices')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <DataTable
            rows={data.devices}
            testId="devices-table"
            caption={t(lang, 'devices')}
            onRowClick={(row) => setSelected(row)}
          />
        )}
      </div>
      {selected && (
        <RowDetailModal title={t(lang, 'rowDetails')} row={selected} onClose={() => setSelected(null)} />
      )}
    </>
  )
}

export function AdminsPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ admins: Row[] }>('/admins', { admins: [] })
  const [selected, setSelected] = useState<Row | null>(null)
  return (
    <>
      <PageIntro title={t(lang, 'adminsRoles')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <DataTable
            rows={data.admins}
            testId="admins-table"
            caption={t(lang, 'adminsRoles')}
            onRowClick={(row) => setSelected(row)}
          />
        )}
      </div>
      {selected && (
        <RowDetailModal title={t(lang, 'rowDetails')} row={selected} onClose={() => setSelected(null)} />
      )}
    </>
  )
}

export function SettingsPage() {
  const { lang, setLang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{
    site_name: string; default_quota_gb: number; alert_thresholds: string; language: string
  }>('/settings', { site_name: '', default_quota_gb: 0, alert_thresholds: '', language: '' })
  const [siteName, setSiteName] = useState('')
  const [savedSource, setSavedSource] = useState<'mock' | 'api' | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)

  async function submit() {
    setSavedSource(null)
    setSaveError(null)
    try {
      const result = await apiPost('/settings', { site_name: siteName || data.site_name })
      // In mock mode nothing is persisted on a server; say so honestly.
      setSavedSource(result.source)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <>
      <PageIntro title={t(lang, 'settings')} />
      <div className="col-span-full glass-card chart-card">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <form
            data-testid="settings-form"
            onSubmit={(event: FormEvent) => { event.preventDefault(); setConfirmOpen(true) }}
            className="settings-form"
          >
            <div className="form-group">
              <label htmlFor="settings-site-name">{t(lang, 'appName')}</label>
              <input id="settings-site-name" data-testid="settings-site-name"
                value={siteName || data.site_name}
                onChange={(event) => setSiteName(event.target.value)} />
            </div>
            <p className="settings-meta">
              {t(lang, 'usage')}: {data.default_quota_gb} GB · {data.alert_thresholds}
            </p>
            <div className="form-group">
              <label htmlFor="settings-language">{t(lang, 'language')}</label>
              <select id="settings-language" data-testid="settings-language" value={lang}
                onChange={(event) => setLang(event.target.value as 'fa' | 'en')}>
                <option value="fa">فارسی</option>
                <option value="en">English</option>
              </select>
            </div>
            <div className="form-group">
              <span className="form-label">{t(lang, 'themePicker')}</span>
              <ThemePicker />
            </div>
            <button data-testid="settings-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
          </form>
        )}
        {savedSource && (
          <p data-testid="settings-saved" className="success-message">
            {savedSource === 'mock' ? t(lang, 'savedLocally') : t(lang, 'saved')}
          </p>
        )}
        {saveError && <p data-testid="settings-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
      </div>
      <div className="col-span-full">
        <SecuritySection lang={lang} />
      </div>
      {confirmOpen && (
        <ConfirmDialog
          title={t(lang, 'save')}
          message={t(lang, 'confirmSaveSettings')}
          confirmLabel={t(lang, 'save')}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => { setConfirmOpen(false); submit() }}
        />
      )}
    </>
  )
}

export function NotificationsPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ history: Row[] }>('/notifications/history', { history: [] })
  const channels = useLiveQuery<{ channels: Row[] }>('/notifications/channels', { channels: [] })
  const [selected, setSelected] = useState<Row | null>(null)
  return (
    <>
      <PageIntro title={t(lang, 'notifications')} />
      <div className="col-span-full">
        <LoadState loading={channels.loading} error={channels.error} onRetry={channels.retry} />
        {!channels.loading && !channels.error && (
          <DataTable
            rows={channels.data.channels}
            testId="notification-channels-table"
            caption={t(lang, 'notifications')}
            onRowClick={(row) => setSelected(row)}
          />
        )}
      </div>
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <DataTable
            rows={data.history}
            testId="notifications-table"
            caption={t(lang, 'notifications')}
            onRowClick={(row) => setSelected(row)}
          />
        )}
      </div>
      {selected && (
        <RowDetailModal title={t(lang, 'notificationDetails')} row={selected} onClose={() => setSelected(null)} />
      )}
    </>
  )
}

export function AuditLogPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ logs: Row[] }>('/audit-logs', { logs: [] })
  const [selected, setSelected] = useState<Row | null>(null)
  return (
    <>
      <PageIntro title={t(lang, 'auditLog')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <DataTable
            rows={data.logs}
            testId="audit-table"
            caption={t(lang, 'auditLog')}
            onRowClick={(row) => setSelected(row)}
          />
        )}
      </div>
      {selected && (
        <RowDetailModal title={t(lang, 'rowDetails')} row={selected} onClose={() => setSelected(null)} />
      )}
    </>
  )
}

export function SystemLogPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ logs: Row[] }>('/system-logs', { logs: [] })
  const [selected, setSelected] = useState<Row | null>(null)
  return (
    <>
      <PageIntro title={t(lang, 'systemLog')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <DataTable
            rows={data.logs}
            testId="system-table"
            caption={t(lang, 'systemLog')}
            onRowClick={(row) => setSelected(row)}
          />
        )}
      </div>
      {selected && (
        <RowDetailModal title={t(lang, 'rowDetails')} row={selected} onClose={() => setSelected(null)} />
      )}
    </>
  )
}
