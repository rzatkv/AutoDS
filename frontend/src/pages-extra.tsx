import { useState } from 'react'
import type { FormEvent } from 'react'
import { apiPost } from './api'
import { useApp } from './context'
import { formatBytes, t } from './i18n'
import { useApiGet } from './hooks'
import { DataTable, LoadState, PageIntro } from './pages'
import { UsageChart } from './components/widgets'

type Row = Record<string, string | number | boolean>

/**
 * Wireframe pages (docs/10-ui-ux-wireframes.md §3.4, §3.6, §3.10–§3.15).
 * Endpoints follow docs/openapi.yaml. In mock mode the data comes from
 * mockData; in real mode a missing endpoint surfaces as an honest error
 * banner — success is never faked.
 */

export function ServiceDetailPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useApiGet<Row>('/services/1', {})
  const usage = useApiGet<{ rows: Array<{ period: string; bytes_total: number }> }>(
    '/services/1/usage/daily', { rows: [] },
  )
  return (
    <>
      <PageIntro title={t(lang, 'serviceDetail')} />
      <div className="col-span-full rounded-xl border p-4 dark:border-slate-700">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && Object.keys(data).length > 0 && (
          <dl className="grid grid-cols-2 gap-2 text-sm">
            {Object.entries(data).map(([key, value]) => (
              <div key={key} className="flex justify-between gap-2 border-b py-1">
                <dt className="text-slate-500">{key}</dt>
                <dd className="font-mono text-xs">{String(value)}</dd>
              </div>
            ))}
          </dl>
        )}
        {!loading && !error && Object.keys(data).length === 0 && (
          <p className="text-sm text-slate-500">{t(lang, 'noResults')}</p>
        )}
      </div>
      <div className="col-span-full rounded-xl border p-4 dark:border-slate-700">
        <LoadState loading={usage.loading} error={usage.error} onRetry={usage.retry} />
        {!usage.loading && !usage.error && <UsageChart rows={usage.data.rows} testId="service-usage-chart" />}
      </div>
    </>
  )
}

export function AnalyzerPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useApiGet<{ rows: Row[] }>('/reports/top-consumers', { rows: [] })
  const peak = useApiGet<{ peak_period: string; peak_bytes: number }>('/reports/peak-analysis', { peak_period: '', peak_bytes: 0 })
  return (
    <>
      <PageIntro title={t(lang, 'analyzer')} />
      <div className="col-span-full rounded-xl border p-4 dark:border-slate-700">
        <LoadState loading={peak.loading} error={peak.error} onRetry={peak.retry} />
        {!peak.loading && !peak.error && peak.data.peak_period && (
          <p data-testid="analyzer-peak" className="text-sm">
            {peak.data.peak_period}: {formatBytes(peak.data.peak_bytes, lang)}
          </p>
        )}
      </div>
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && <DataTable rows={data.rows} testId="analyzer-table" caption={t(lang, 'analyzer')} />}
      </div>
    </>
  )
}

export function DevicesPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useApiGet<{ devices: Row[] }>('/devices', { devices: [] })
  return (
    <>
      <PageIntro title={t(lang, 'devices')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && <DataTable rows={data.devices} testId="devices-table" caption={t(lang, 'devices')} />}
      </div>
    </>
  )
}

export function AdminsPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useApiGet<{ admins: Row[] }>('/admins', { admins: [] })
  return (
    <>
      <PageIntro title={t(lang, 'adminsRoles')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && <DataTable rows={data.admins} testId="admins-table" caption={t(lang, 'adminsRoles')} />}
      </div>
    </>
  )
}

export function SettingsPage() {
  const { lang, setLang } = useApp()
  const { data, loading, error, retry } = useApiGet<{
    site_name: string; default_quota_gb: number; alert_thresholds: string; language: string
  }>('/settings', { site_name: '', default_quota_gb: 0, alert_thresholds: '', language: '' })
  const [siteName, setSiteName] = useState('')
  const [savedSource, setSavedSource] = useState<'mock' | 'api' | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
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
      <div className="col-span-full rounded-xl border p-4 dark:border-slate-700">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <form data-testid="settings-form" onSubmit={submit} className="space-y-3">
            <label htmlFor="settings-site-name" className="block text-sm">
              {t(lang, 'appName')}
              <input id="settings-site-name" data-testid="settings-site-name"
                value={siteName || data.site_name}
                onChange={(event) => setSiteName(event.target.value)}
                className="mt-1 w-full rounded-lg border p-2 dark:bg-slate-800" />
            </label>
            <p className="text-sm text-slate-500">
              {t(lang, 'usage')}: {data.default_quota_gb} GB · {data.alert_thresholds}
            </p>
            <label htmlFor="settings-language" className="block text-sm">
              {t(lang, 'language')}
              <select id="settings-language" data-testid="settings-language" value={lang}
                onChange={(event) => setLang(event.target.value as 'fa' | 'en')}
                className="mt-1 w-full rounded-lg border p-2 dark:bg-slate-800">
                <option value="fa">فارسی</option>
                <option value="en">English</option>
              </select>
            </label>
            <button data-testid="settings-save" type="submit"
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm text-white">{t(lang, 'save')}</button>
          </form>
        )}
        {savedSource && (
          <p data-testid="settings-saved" className="mt-3 text-sm text-emerald-600">
            {savedSource === 'mock' ? t(lang, 'savedLocally') : t(lang, 'saved')}
          </p>
        )}
        {saveError && <p data-testid="settings-error" role="alert" className="mt-3 text-sm text-rose-600">{t(lang, 'loadError')}: {saveError}</p>}
      </div>
    </>
  )
}

export function NotificationsPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useApiGet<{ history: Row[] }>('/notifications/history', { history: [] })
  const channels = useApiGet<{ channels: Row[] }>('/notifications/channels', { channels: [] })
  return (
    <>
      <PageIntro title={t(lang, 'notifications')} />
      <div className="col-span-full">
        <LoadState loading={channels.loading} error={channels.error} onRetry={channels.retry} />
        {!channels.loading && !channels.error && (
          <DataTable rows={channels.data.channels} testId="notification-channels-table" caption={t(lang, 'notifications')} />
        )}
      </div>
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && <DataTable rows={data.history} testId="notifications-table" caption={t(lang, 'notifications')} />}
      </div>
    </>
  )
}

export function AuditLogPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useApiGet<{ logs: Row[] }>('/audit-logs', { logs: [] })
  return (
    <>
      <PageIntro title={t(lang, 'auditLog')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && <DataTable rows={data.logs} testId="audit-table" caption={t(lang, 'auditLog')} />}
      </div>
    </>
  )
}

export function SystemLogPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useApiGet<{ logs: Row[] }>('/system-logs', { logs: [] })
  return (
    <>
      <PageIntro title={t(lang, 'systemLog')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && <DataTable rows={data.logs} testId="system-table" caption={t(lang, 'systemLog')} />}
      </div>
    </>
  )
}
