import { useState } from 'react'
import { Bell, Server, ShieldCheck, ShieldOff, TrendingUp } from 'lucide-react'
import { apiGet, apiPost } from './api'
import { useApp } from './context'
import { formatBytes, t } from './i18n'
import { usedPercentOf, type ServiceItem } from './mockData'
import {
  AlertsWidget, Card, ReportsWidget, ServiceStatusWidget, StatusPill,
  UsageChart, UsageWidget, useLiveQuery,
} from './components/widgets'
import { Chart } from './components/Chart'

type Row = Record<string, string | number | boolean>

export function PageIntro({ title, note }: { title: string; note?: string }) {
  return (
    <div className="col-span-full page-intro">
      <h2>{title}</h2>
      {note && <p className="page-intro-note">{note}</p>}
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

export function DataTable({ rows, testId, caption }: { rows: Row[]; testId: string; caption?: string }) {
  const { lang } = useApp()
  if (rows.length === 0) {
    return <p data-testid={`${testId}-empty`} className="dashboard-empty">{t(lang, 'noResults')}</p>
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
            <tr key={index}>
              {columns.map((column) => <td key={column}>{String(row[column])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function DashboardPage() {
  const { lang } = useApp()
  const series = useLiveQuery<{ rows: Array<{ period: string; bytes_total: number }> }>(
    '/usage/series?granularity=daily', { rows: [] },
  )
  const services = useLiveQuery<{ services: ServiceItem[] }>('/services', { services: [] })
  const alerts = useLiveQuery<{ alerts: Array<{ id: number }> }>('/usage/alerts', { alerts: [] })
  return (
    <>
      <PageIntro title={t(lang, 'dashboard')} note={t(lang, 'mockOnly')} />
      {/* LMP gradient summary cards (Dashboard.css v3.0.5): a 44px
          gradient icon chip, a muted label, a big number and a large
          decorative icon — NOT the plain stat-list rows this used to
          be. Pinned full-width at the top of the dashboard, above the
          chart, like LMP. */}
      <div className="dashboard-summary col-span-full" data-testid="dashboard-summary">
        {([
          { tone: 'violet', icon: <Server size={20} />, label: t(lang, 'services'), value: services.data.services.length },
          { tone: 'rose', icon: <Bell size={20} />, label: t(lang, 'alerts'), value: alerts.data.alerts.length },
          { tone: 'green', icon: <ShieldCheck size={20} />, label: t(lang, 'active'), value: services.data.services.filter((s) => s.status === 'active').length },
          { tone: 'blue', icon: <ShieldOff size={20} />, label: t(lang, 'suspended'), value: services.data.services.filter((s) => s.status !== 'active').length },
        ] as const).map((box) => (
          <div key={box.label} className={`summary-box summary-box--${box.tone}`}>
            <span className="summary-icon">{box.icon}</span>
            <span className="summary-text">
              <h2>{box.label}</h2>
              <p>{box.value}</p>
            </span>
            <span className="summary-deco" aria-hidden="true">{box.icon}</span>
          </div>
        ))}
      </div>
      <Card title={t(lang, 'usageTrend')} icon={<TrendingUp size={16} />} testId="dashboard-chart-card" wide>
        <LoadState loading={series.loading} error={series.error} onRetry={series.retry} />
        {!series.loading && !series.error && (
          <Chart
            data={series.data.rows.map((row) => ({ label: row.period.slice(5), value: row.bytes_total }))}
            type="area"
            height={150}
            testId="dashboard-chart"
            formatValue={(value) => formatBytes(value, lang)}
          />
        )}
      </Card>
      <UsageWidget />
      <AlertsWidget />
      <ServiceStatusWidget />
      <ReportsWidget />
    </>
  )
}

export function ServicesPage() {
  const { lang, navigate } = useApp()
  const [search, setSearch] = useState('')
  const { data, loading, error, retry } = useLiveQuery<{ services: ServiceItem[] }>('/services', { services: [] })
  const rows = data.services.filter((row) =>
    String(row.public_id).toLowerCase().includes(search.toLowerCase()))
  return (
    <>
      <PageIntro title={t(lang, 'services')} />
      <div className="col-span-full">
        <div className="toolbar">
          <label htmlFor="service-search" className="sr-only">{t(lang, 'search')}</label>
          <input id="service-search" data-testid="service-search" value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t(lang, 'search')}
            className="search-input" />
        </div>
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          rows.length === 0 ? (
            <p data-testid="services-table-empty" className="dashboard-empty">{t(lang, 'noResults')}</p>
          ) : (
            <div className="table-wrap">
              <table data-testid="services-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'service')}</th>
                    <th scope="col">{t(lang, 'customer')}</th>
                    <th scope="col">{t(lang, 'package')}</th>
                    <th scope="col">{t(lang, 'quota')}</th>
                    <th scope="col">{t(lang, 'used')}</th>
                    <th scope="col">{t(lang, 'usedPercent')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.public_id}>
                      <td className="key-cell">{row.public_id}</td>
                      <td>{row.customer || '—'}</td>
                      <td>{row.package}</td>
                      <td className="nowrap">{formatBytes(row.monthly_quota_bytes, lang)}</td>
                      <td className="nowrap">{formatBytes(row.used_bytes ?? 0, lang)}</td>
                      <td>{usedPercentOf(row)}%</td>
                      <td>
                        <StatusPill
                          status={row.status}
                          label={t(lang, row.status === 'active' ? 'active' : 'suspended')}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          data-testid={`service-detail-${row.id}`}
                          onClick={() => navigate('service-detail')}
                          className="btn-ghost btn-compact"
                        >
                          {t(lang, 'details')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
    </>
  )
}

export function UsagePage() {
  const { lang } = useApp()
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily')
  const { data, loading, error, retry } = useLiveQuery<{ rows: Array<{ period: string; bytes_total: number }> }>(
    `/usage/series?granularity=${granularity}`, { rows: [] },
  )
  return (
    <>
      <PageIntro title={t(lang, 'usageAlerts')} />
      <UsageWidget />
      <AlertsWidget />
      <div className="col-span-full glass-card chart-card">
        <h3 className="chart-title">{t(lang, 'usageTrend')}</h3>
        <div className="chip-row">
          {(['daily', 'weekly', 'monthly'] as const).map((value) => (
            <button key={value} type="button" data-testid={`granularity-${value}`}
              aria-pressed={granularity === value}
              onClick={() => setGranularity(value)}
              className={`chip${granularity === value ? ' active' : ''}`}>
              {granularity === value && <span aria-hidden="true">✓ </span>}
              {t(lang, value)}
            </button>
          ))}
        </div>
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <>
            <UsageChart rows={data.rows} testId="usage-chart" />
            <ul data-testid="series-list" className="stat-list">
              {data.rows.map((row) => (
                <li key={row.period} className="stat-row">
                  <span>{row.period}</span><span>{formatBytes(row.bytes_total, lang)}</span>
                </li>
              ))}
            </ul>
            {data.rows.length === 0 && <p className="dashboard-empty">{t(lang, 'noResults')}</p>}
          </>
        )}
      </div>
    </>
  )
}

export function ReportsPage() {
  const { lang } = useApp()
  const [exported, setExported] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const consumers = useLiveQuery<{ rows: Array<{ public_id: string; bytes_total: number }> }>(
    '/reports/top-consumers', { rows: [] },
  )
  const peak = useLiveQuery<{ peak_period: string; peak_bytes: number }>(
    '/reports/peak-analysis', { peak_period: '', peak_bytes: 0 },
  )
  async function exportReport(output: 'json' | 'csv') {
    setError(null)
    try {
      const result = await apiGet(`/reports/usage?output=${output}`)
      setExported(`${result.source}:${output}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'reports')} />
      <ReportsWidget />
      <Card title={t(lang, 'peakDay')} testId="peak-card">
        <LoadState loading={peak.loading} error={peak.error} onRetry={peak.retry} />
        {!peak.loading && !peak.error && peak.data.peak_period && (
          <p data-testid="reports-peak" className="peak-line">
            {peak.data.peak_period}: {formatBytes(peak.data.peak_bytes, lang)}
          </p>
        )}
      </Card>
      <div className="col-span-full glass-card chart-card">
        <h3 className="chart-title">{t(lang, 'topConsumers')}</h3>
        <LoadState loading={consumers.loading} error={consumers.error} onRetry={consumers.retry} />
        {!consumers.loading && !consumers.error && (
          <ul className="stat-list">
            {consumers.data.rows.map((row) => (
              <li key={row.public_id} className="stat-row">
                <span className="key-cell">{row.public_id}</span>
                <span>{formatBytes(row.bytes_total, lang)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="col-span-full toolbar">
        <button data-testid="export-json" type="button" onClick={() => exportReport('json')}
          className="btn-primary">{t(lang, 'exportJson')}</button>
        <button data-testid="export-csv" type="button" onClick={() => exportReport('csv')}
          className="btn-ghost">{t(lang, 'exportCsv')}</button>
        {exported && <span data-testid="export-result" className="success-message">{exported}</span>}
        {error && <span data-testid="export-error" role="alert" className="error-message">{t(lang, 'loadError')}: {error}</span>}
      </div>
    </>
  )
}

export function ProfilePage() {
  const { lang, user } = useApp()
  return (
    <>
      <PageIntro title={t(lang, 'profile')} />
      <div data-testid="profile-card" className="glass-card chart-card">
        <dl className="stat-list">
          <div className="stat-row">
            <dt>{t(lang, 'username')}</dt>
            <dd>{user?.username || '—'}</dd>
          </div>
          {user?.role && (
            <div className="stat-row">
              <dt>{t(lang, 'role')}</dt>
              <dd><span className="badge badge-accent">{user.role}</span></dd>
            </div>
          )}
          {user?.email && (
            <div className="stat-row">
              <dt>{t(lang, 'email')}</dt>
              <dd>{user.email}</dd>
            </div>
          )}
          <div className="stat-row">
            <dt>{t(lang, 'language')}</dt>
            <dd>{lang.toUpperCase()}</dd>
          </div>
        </dl>
      </div>
    </>
  )
}

export function NfsenPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ sources: Array<{ id: number; name: string; flow_version: string; is_active: boolean; collector: string; bytes_total?: number }> }>('/nfsen-sources', { sources: [] })
  const [notice, setNotice] = useState<string | null>(null)
  async function run(action: () => Promise<unknown>) {
    setNotice(null)
    try {
      await action()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'nfsenSources')} note={t(lang, 'mockOnly')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          data.sources.length === 0 ? (
            <p data-testid="nfsen-table-empty" className="dashboard-empty">{t(lang, 'noResults')}</p>
          ) : (
            <div className="table-wrap">
              <table data-testid="nfsen-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'name')}</th>
                    <th scope="col">{t(lang, 'flowVersion')}</th>
                    <th scope="col">{t(lang, 'collector')}</th>
                    <th scope="col">{t(lang, 'traffic')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sources.map((source) => (
                    <tr key={source.id}>
                      <td>{source.name}</td>
                      <td>{source.flow_version}</td>
                      <td className="key-cell">{source.collector}</td>
                      <td className="nowrap">{formatBytes(source.bytes_total ?? 0, lang)}</td>
                      <td>
                        <StatusPill
                          status={source.is_active ? 'active' : 'suspended'}
                          label={t(lang, source.is_active ? 'active' : 'suspended')}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
        <div className="toolbar">
          <button data-testid="nfsen-add" type="button" onClick={() => run(() => apiPost('/nfsen-sources/create', {}))}
            className="btn-primary">{t(lang, 'add')}</button>
          <button data-testid="nfsen-disable" type="button" onClick={() => run(() => apiPost('/nfsen-sources/1/toggle', { is_active: false }))}
            className="btn-ghost">{t(lang, 'disable')}</button>
        </div>
        {notice && <p data-testid="nfsen-error" role="alert" className="error-message">{t(lang, 'loadError')}: {notice}</p>}
      </div>
    </>
  )
}

export function TemplatesPage() {
  const { lang } = useApp()
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { data, loading, error: loadError, retry } = useLiveQuery<{ templates: Row[] }>('/command-templates', { templates: [] })
  return (
    <>
      <PageIntro title={t(lang, 'commandTemplates')} note={t(lang, 'mockOnly')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={loadError} onRetry={retry} />
        {!loading && !loadError && <DataTable rows={data.templates} testId="templates-table" caption={t(lang, 'commandTemplates')} />}
        <button data-testid="template-dry-run" type="button"
          onClick={async () => {
            setError(null)
            try {
              const response = await apiPost<{ rendered_text: string }>('/command-templates/1/versions/1/dry-run', {})
              setResult(response.data.rendered_text || 'mock')
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err))
            }
          }}
          className="btn-ghost mt-3">
          {t(lang, 'dryRun')}
        </button>
        {result && <pre data-testid="dry-run-result" className="code-block">{result}</pre>}
        {error && <p data-testid="template-error" role="alert" className="error-message">{t(lang, 'loadError')}: {error}</p>}
      </div>
    </>
  )
}

export function PoliciesPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ policies: Row[] }>('/policies', { policies: [] })
  const [notice, setNotice] = useState<string | null>(null)
  return (
    <>
      <PageIntro title={t(lang, 'policies')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && <DataTable rows={data.policies} testId="policies-table" caption={t(lang, 'policies')} />}
        <button data-testid="policy-toggle" type="button"
          onClick={async () => {
            setNotice(null)
            try {
              await apiPost('/policies/1/toggle', { is_active: false })
            } catch (err) {
              setNotice(err instanceof Error ? err.message : String(err))
            }
          }}
          className="btn-ghost mt-3">{t(lang, 'disable')}</button>
        {notice && <p data-testid="policy-error" role="alert" className="error-message">{t(lang, 'loadError')}: {notice}</p>}
      </div>
    </>
  )
}
