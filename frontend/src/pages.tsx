import { useState } from 'react'
import { Bell, SearchX, Server, ShieldCheck, ShieldOff, TrendingUp } from 'lucide-react'
import { apiDelete, apiGet, apiPost } from './api'
import { useApp } from './context'
import { formatBytes, t } from './i18n'
import { usedPercentOf, type Alert, type ServiceItem } from './mockData'
import {
  AlertsWidget, Card, ReportsWidget, ServiceStatusWidget, StatusPill,
  UsageChart, UsageWidget, useLiveQuery,
} from './components/widgets'
import { AlertDetailModal, AlertsListModal, ConfirmDialog, Modal, RowDetailModal, ServiceDetailModal } from './components/Modal'
import { Chart } from './components/Chart'
import { TwoFactorSection } from './components/TwoFactorSection'
import { ChangePasswordSection } from './components/ChangePasswordSection'

type Row = Record<string, string | number | boolean>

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

export function DashboardPage() {
  const { lang, navigate } = useApp()
  const series = useLiveQuery<{ rows: Array<{ period: string; bytes_total: number }> }>(
    '/usage/series?granularity=daily', { rows: [] },
  )
  const services = useLiveQuery<{ services: ServiceItem[] }>('/services', { services: [] })
  const alerts = useLiveQuery<{ alerts: Alert[] }>('/usage/alerts', { alerts: [] })
  const [alertsOpen, setAlertsOpen] = useState(false)
  const [selectedAlert, setSelectedAlert] = useState<Alert | null>(null)
  return (
    <>
      <PageIntro title={t(lang, 'dashboard')} note={t(lang, 'mockOnly')} />
      {/* LMP gradient summary cards (Dashboard.css v3.0.5): a 44px
          gradient icon chip, a muted label, a big number and a large
          decorative icon — NOT the plain stat-list rows this used to
          be. Pinned full-width at the top of the dashboard, above the
          chart, like LMP. The cards are buttons: alerts opens the
          alerts popup, the others jump to the services page. */}
      <div className="dashboard-summary col-span-full" data-testid="dashboard-summary">
        {([
          { tone: 'violet', icon: <Server size={20} />, label: t(lang, 'services'), value: services.data.services.length, testId: 'summary-services', action: () => navigate('services') },
          { tone: 'rose', icon: <Bell size={20} />, label: t(lang, 'alerts'), value: alerts.data.alerts.length, testId: 'summary-alerts', action: () => setAlertsOpen(true) },
          { tone: 'green', icon: <ShieldCheck size={20} />, label: t(lang, 'active'), value: services.data.services.filter((s) => s.status === 'active').length, testId: 'summary-active', action: () => navigate('services') },
          { tone: 'blue', icon: <ShieldOff size={20} />, label: t(lang, 'suspended'), value: services.data.services.filter((s) => s.status !== 'active').length, testId: 'summary-suspended', action: () => navigate('services') },
        ] as const).map((box) => (
          <button key={box.label} type="button" data-testid={box.testId}
            className={`summary-box summary-box--${box.tone}`} onClick={box.action}>
            <span className="summary-icon">{box.icon}</span>
            <span className="summary-text">
              <h2>{box.label}</h2>
              <p>{box.value}</p>
            </span>
            <span className="summary-deco" aria-hidden="true">{box.icon}</span>
          </button>
        ))}
      </div>
      {alertsOpen && (
        <AlertsListModal
          alerts={alerts.data.alerts}
          onClose={() => setAlertsOpen(false)}
          onSelect={(alert) => { setAlertsOpen(false); setSelectedAlert(alert) }}
        />
      )}
      {selectedAlert && <AlertDetailModal alert={selectedAlert} onClose={() => setSelectedAlert(null)} />}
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
  const { lang, ssoService } = useApp()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<ServiceItem | null>(null)
  // WHMCS client SSO: the scoped bearer opens only its own service, via
  // the customer-safe endpoint (the admin /services list 401s on it).
  const { data, loading, error, retry } = useLiveQuery<{ services: ServiceItem[] }>(
    ssoService ? `/whmcs/services/${ssoService}` : '/services', { services: [] },
  )
  const rows = data.services
    .filter((row) => String(row.public_id).toLowerCase().includes(search.toLowerCase()))
    // Defence in depth: never show another service in client-SSO mode.
    .filter((row) => !ssoService || row.public_id === ssoService)
  // Identifier-only create (2026-11-29): WHMCS provisioning and the
  // panel create the service identifier ONLY — nothing is
  // auto-provisioned; the admin fills in router/source, quota, actions
  // and group afterwards.
  const [createOpen, setCreateOpen] = useState(false)
  const [whmcsServiceId, setWhmcsServiceId] = useState('')
  const [whmcsClientId, setWhmcsClientId] = useState('')
  const [createdId, setCreatedId] = useState<string | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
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
          {!ssoService && (
            <button data-testid="service-create" type="button" onClick={() => setCreateOpen(true)}
              className="btn-primary">{t(lang, 'newService')}</button>
          )}
          {ssoService && (
            <span data-testid="sso-client-note" className="settings-meta">
              {ssoService}
            </span>
          )}
        </div>
        {createdId && (
          <p data-testid="service-created" className="success-message">
            {t(lang, 'serviceCreated')}: <span className="key-cell">{createdId}</span> — {t(lang, 'identifierOnly')}
          </p>
        )}
        {createError && <p data-testid="service-create-error" role="alert" className="error-message">{t(lang, 'loadError')}: {createError}</p>}
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          rows.length === 0 ? (
            <EmptyState testId="services-table-empty" />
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
                    <tr key={row.public_id} onClick={() => setSelected(row)} className="table-row-clickable">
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
                          onClick={(event) => { event.stopPropagation(); setSelected(row) }}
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
      {createOpen && (
        <Modal title={t(lang, 'newService')} onClose={() => setCreateOpen(false)} testId="service-create-modal">
          <form
            data-testid="service-create-form"
            onSubmit={(event) => {
              event.preventDefault()
              setCreatedId(null)
              setCreateError(null)
              apiPost<{ public_id: string }>('/services/identifier', {
                whmcs_service_id: Number(whmcsServiceId),
                whmcs_client_id: Number(whmcsClientId),
              })
                .then((response) => {
                  setCreatedId(response.data.public_id)
                  setCreateOpen(false)
                  retry()
                })
                .catch((err: unknown) => setCreateError(err instanceof Error ? err.message : String(err)))
            }}
          >
            <div className="form-group">
              <label htmlFor="service-create-whmcs-service">{t(lang, 'service')} (WHMCS)</label>
              <input id="service-create-whmcs-service" data-testid="service-create-whmcs-service"
                value={whmcsServiceId} onChange={(event) => setWhmcsServiceId(event.target.value)}
                inputMode="numeric" required />
            </div>
            <div className="form-group">
              <label htmlFor="service-create-whmcs-client">{t(lang, 'whmcsClient')}</label>
              <input id="service-create-whmcs-client" data-testid="service-create-whmcs-client"
                value={whmcsClientId} onChange={(event) => setWhmcsClientId(event.target.value)}
                inputMode="numeric" required />
            </div>
            <p className="settings-meta">{t(lang, 'identifierOnly')}</p>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setCreateOpen(false)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="service-create-submit" type="submit" className="btn-primary">
                {t(lang, 'newService')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {selected && <ServiceDetailModal service={selected} onClose={() => setSelected(null)} />}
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
      {/* Declutter (2026-11-29): the UsageWidget/AlertsWidget live on the
          dashboard — this page is the series + granularity only, not a
          second copy of the dashboard widgets. */}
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
            {data.rows.length === 0 && <EmptyState />}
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
  // Analyzer merged in (2026-11-29 declutter): it was the same peak +
  // top-consumers data as this page, so the analyzer table lives here
  // and the separate page is gone.
  const services = useLiveQuery<{ services: ServiceItem[] }>('/services', { services: [] })
  const [selected, setSelected] = useState<ServiceItem | null>(null)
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
      <div className="col-span-full">
        <LoadState loading={consumers.loading} error={consumers.error} onRetry={consumers.retry} />
        {!consumers.loading && !consumers.error && (
          <DataTable
            rows={consumers.data.rows.map((row) => ({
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
      <div className="col-span-full toolbar">
        <button data-testid="export-json" type="button" onClick={() => exportReport('json')}
          className="btn-primary">{t(lang, 'exportJson')}</button>
        <button data-testid="export-csv" type="button" onClick={() => exportReport('csv')}
          className="btn-ghost">{t(lang, 'exportCsv')}</button>
        {exported && <span data-testid="export-result" className="success-message">{exported}</span>}
        {error && <span data-testid="export-error" role="alert" className="error-message">{t(lang, 'loadError')}: {error}</span>}
      </div>
      {selected && <ServiceDetailModal service={selected} onClose={() => setSelected(null)} />}
    </>
  )
}

export function ProfilePage() {
  const { lang, user } = useApp()
  // LMP Profile.js: gradient avatar circle with initials, name + role
  // badge + email in the header, then the account fields as a labelled
  // read-only form inside a glass card. AutoDS has no profile-update
  // endpoint and no OAuth, so the fields stay read-only — the same
  // data as before, presented the LMP way. Two-factor authentication
  // (TOTP authenticator app) lives in the section below.
  const name = user?.username || '—'
  const initials = name
    .split(/[@\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || '?'
  return (
    <>
      <PageIntro title={t(lang, 'profile')} />
      <div className="profile-container col-span-full">
        <div className="profile-cards">
          <section data-testid="profile-card" className="glass-card profile-card" aria-label={t(lang, 'profile')}>
            <h3>{t(lang, 'profile')}</h3>
            <div className="avatar-row">
              <span className="avatar-preview" aria-hidden="true">
                <span className="avatar-initials">{initials}</span>
              </span>
              <div className="avatar-name">
                <span className="avatar-name-text">{name}</span>
                {user?.role && <span className="badge badge-accent">{user.role}</span>}
                {user?.email && <span className="avatar-email">{user.email}</span>}
              </div>
            </div>
            <form className="profile-form" onSubmit={(event) => event.preventDefault()}>
              <label className="field-label" htmlFor="profile-username">{t(lang, 'username')}</label>
              <input id="profile-username" type="text" value={user?.username || ''} readOnly />
              <label className="field-label" htmlFor="profile-email">{t(lang, 'email')}</label>
              <input id="profile-email" type="email" value={user?.email || ''} readOnly />
              <label className="field-label" htmlFor="profile-role">{t(lang, 'role')}</label>
              <input id="profile-role" type="text" value={user?.role || ''} readOnly />
              <label className="field-label" htmlFor="profile-language">{t(lang, 'language')}</label>
              <input id="profile-language" type="text" value={lang.toUpperCase()} readOnly />
            </form>
          </section>
          <TwoFactorSection lang={lang} />
          <ChangePasswordSection lang={lang} />
        </div>
      </div>
    </>
  )
}

type RouterRow = {
  id: number; name: string; mgmt_ip: string; mgmt_port: number
  device_type: string; is_active: boolean
  router_profile: {
    model: string; netflow_version: string; export_destination: string
    sampling_rate: number; ssh_username_ref: string; ssh_key_ref: string; notes: string
  } | null
}

export function NfsenPage() {
  const { lang } = useApp()
  // Sources (2026-11-29): NfSen servers AND Cisco routers in one page —
  // the old NfSen-only page and the Devices list overlapped, so routers
  // live here with their NetFlow export settings and SSH *reference*.
  const { data, loading, error, retry } = useLiveQuery<{
    nfsen_sources: Array<{ id: number; name: string; flow_version: string; is_active: boolean; collector: string; bytes_total?: number }>
    routers: RouterRow[]
  }>('/sources', { nfsen_sources: [], routers: [] })
  const [notice, setNotice] = useState<string | null>(null)
  const [created, setCreated] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [disableOpen, setDisableOpen] = useState(false)
  const [name, setName] = useState('')
  const [flowVersion, setFlowVersion] = useState('v9')
  const [collector, setCollector] = useState('')
  // Router add form.
  const [routerOpen, setRouterOpen] = useState(false)
  const [routerCreated, setRouterCreated] = useState(false)
  const [routerName, setRouterName] = useState('')
  const [routerIp, setRouterIp] = useState('')
  const [routerPort, setRouterPort] = useState('22')
  const [routerModel, setRouterModel] = useState('')
  const [routerNetflow, setRouterNetflow] = useState('v9')
  const [routerExport, setRouterExport] = useState('')
  const [routerSampling, setRouterSampling] = useState('1')
  const [routerSshUser, setRouterSshUser] = useState('')
  const [routerSshKey, setRouterSshKey] = useState('')
  const [routerNotes, setRouterNotes] = useState('')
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
      <PageIntro title={t(lang, 'sources')} note={t(lang, 'mockOnly')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          data.nfsen_sources.length === 0 ? (
            <EmptyState testId="nfsen-table-empty" />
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
                  {data.nfsen_sources.map((source) => (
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
          <button data-testid="nfsen-add" type="button" onClick={() => setAddOpen(true)}
            className="btn-primary">{t(lang, 'add')}</button>
          <button data-testid="nfsen-disable" type="button" onClick={() => setDisableOpen(true)}
            className="btn-ghost">{t(lang, 'disable')}</button>
        </div>
        {created && <p data-testid="nfsen-created" className="success-message">{t(lang, 'sourceCreated')}</p>}
        {notice && <p data-testid="nfsen-error" role="alert" className="error-message">{t(lang, 'loadError')}: {notice}</p>}
      </div>
      <div className="col-span-full glass-card chart-card">
        <h3 className="chart-title">{t(lang, 'routers')}</h3>
        <p className="settings-meta">{t(lang, 'noSecretsNote')}</p>
        {!loading && !error && (
          data.routers.length === 0 ? (
            <EmptyState testId="routers-table-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="routers-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'name')}</th>
                    <th scope="col">{t(lang, 'mgmtIp')}</th>
                    <th scope="col">{t(lang, 'model')}</th>
                    <th scope="col">{t(lang, 'netflowVersion')}</th>
                    <th scope="col">{t(lang, 'exportDestination')}</th>
                    <th scope="col">{t(lang, 'samplingRate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.routers.map((router) => (
                    <tr key={router.id}>
                      <td>{router.name}</td>
                      <td className="key-cell">{router.mgmt_ip}:{router.mgmt_port}</td>
                      <td>{router.router_profile?.model || '—'}</td>
                      <td>{router.router_profile?.netflow_version || '—'}</td>
                      <td className="key-cell">{router.router_profile?.export_destination || '—'}</td>
                      <td>{router.router_profile?.sampling_rate ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
        <div className="toolbar">
          <button data-testid="router-add" type="button" onClick={() => setRouterOpen(true)}
            className="btn-primary">{t(lang, 'addRouter')}</button>
        </div>
        {routerCreated && <p data-testid="router-created" className="success-message">{t(lang, 'routerCreated')}</p>}
      </div>
      {addOpen && (
        <Modal title={t(lang, 'addSource')} onClose={() => setAddOpen(false)} testId="nfsen-add-modal">
          <form
            data-testid="nfsen-add-form"
            onSubmit={(event) => {
              event.preventDefault()
              setCreated(false)
              run(async () => {
                await apiPost('/nfsen-sources/create', { name, flow_version: flowVersion, collector })
                setCreated(true)
              })
              setAddOpen(false)
            }}
          >
            <div className="form-group">
              <label htmlFor="nfsen-add-name">{t(lang, 'sourceName')}</label>
              <input id="nfsen-add-name" data-testid="nfsen-add-name" value={name}
                onChange={(event) => setName(event.target.value)} required />
            </div>
            <div className="form-group">
              <label htmlFor="nfsen-add-flow">{t(lang, 'flowVersion')}</label>
              <input id="nfsen-add-flow" data-testid="nfsen-add-flow" value={flowVersion}
                onChange={(event) => setFlowVersion(event.target.value)} required />
            </div>
            <div className="form-group">
              <label htmlFor="nfsen-add-collector">{t(lang, 'collector')}</label>
              <input id="nfsen-add-collector" data-testid="nfsen-add-collector" value={collector}
                onChange={(event) => setCollector(event.target.value)} required />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setAddOpen(false)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="nfsen-add-submit" type="submit" className="btn-primary">
                {t(lang, 'createSource')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {routerOpen && (
        <Modal title={t(lang, 'addRouter')} onClose={() => setRouterOpen(false)} testId="router-add-modal">
          <form
            data-testid="router-add-form"
            onSubmit={(event) => {
              event.preventDefault()
              setRouterCreated(false)
              run(async () => {
                await apiPost('/devices/create', {
                  name: routerName, mgmt_ip: routerIp, mgmt_port: Number(routerPort),
                  model: routerModel, netflow_version: routerNetflow,
                  export_destination: routerExport, sampling_rate: Number(routerSampling),
                  ssh_username_ref: routerSshUser, ssh_key_ref: routerSshKey, notes: routerNotes,
                })
                setRouterCreated(true)
                retry()
              })
              setRouterOpen(false)
            }}
          >
            <div className="form-group">
              <label htmlFor="router-add-name">{t(lang, 'name')}</label>
              <input id="router-add-name" data-testid="router-add-name" value={routerName}
                onChange={(event) => setRouterName(event.target.value)} required />
            </div>
            <div className="form-group">
              <label htmlFor="router-add-ip">{t(lang, 'mgmtIp')}</label>
              <input id="router-add-ip" data-testid="router-add-ip" value={routerIp}
                onChange={(event) => setRouterIp(event.target.value)} required />
            </div>
            <div className="form-group">
              <label htmlFor="router-add-port">{t(lang, 'mgmtPort')}</label>
              <input id="router-add-port" data-testid="router-add-port" value={routerPort}
                onChange={(event) => setRouterPort(event.target.value)} inputMode="numeric" required />
            </div>
            <div className="form-group">
              <label htmlFor="router-add-model">{t(lang, 'model')}</label>
              <input id="router-add-model" data-testid="router-add-model" value={routerModel}
                onChange={(event) => setRouterModel(event.target.value)} />
            </div>
            <div className="form-group">
              <label htmlFor="router-add-netflow">{t(lang, 'netflowVersion')}</label>
              <select id="router-add-netflow" data-testid="router-add-netflow" value={routerNetflow}
                onChange={(event) => setRouterNetflow(event.target.value)}>
                <option value="v5">v5</option>
                <option value="v9">v9</option>
                <option value="ipfix">ipfix</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="router-add-export">{t(lang, 'exportDestination')}</label>
              <input id="router-add-export" data-testid="router-add-export" value={routerExport}
                onChange={(event) => setRouterExport(event.target.value)}
                placeholder="10.200.0.20:2055" />
            </div>
            <div className="form-group">
              <label htmlFor="router-add-sampling">{t(lang, 'samplingRate')}</label>
              <input id="router-add-sampling" data-testid="router-add-sampling" value={routerSampling}
                onChange={(event) => setRouterSampling(event.target.value)} inputMode="numeric" />
            </div>
            <div className="form-group">
              <label htmlFor="router-add-ssh-user">{t(lang, 'sshUsernameRef')}</label>
              <input id="router-add-ssh-user" data-testid="router-add-ssh-user" value={routerSshUser}
                onChange={(event) => setRouterSshUser(event.target.value)} />
            </div>
            <div className="form-group">
              <label htmlFor="router-add-ssh-key">{t(lang, 'sshKeyRef')}</label>
              <input id="router-add-ssh-key" data-testid="router-add-ssh-key" value={routerSshKey}
                onChange={(event) => setRouterSshKey(event.target.value)} />
            </div>
            <div className="form-group">
              <label htmlFor="router-add-notes">{t(lang, 'notes')}</label>
              <input id="router-add-notes" data-testid="router-add-notes" value={routerNotes}
                onChange={(event) => setRouterNotes(event.target.value)} />
            </div>
            <p className="settings-meta">{t(lang, 'noSecretsNote')}</p>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setRouterOpen(false)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="router-add-submit" type="submit" className="btn-primary">
                {t(lang, 'createRouter')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {disableOpen && (
        <ConfirmDialog
          title={t(lang, 'disable')}
          message={t(lang, 'confirmDisableSource')}
          confirmLabel={t(lang, 'disable')}
          onCancel={() => setDisableOpen(false)}
          onConfirm={() => {
            setDisableOpen(false)
            run(async () => {
              await apiPost('/nfsen-sources/1/toggle', { is_active: false })
              setNotice(null)
            })
          }}
        />
      )}
    </>
  )
}

export function TemplatesPage() {
  const { lang } = useApp()
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { data, loading, error: loadError, retry } = useLiveQuery<{ templates: Row[] }>('/command-templates', { templates: [] })
  const [selected, setSelected] = useState<Row | null>(null)
  // Shell library (2026-11-29): command templates ARE the shell library —
  // each template names its target device type and its variables, runs a
  // dry-run, and leaves an execution log. No real SSH is ever built:
  // AutoDS is Mock for all network access.
  const executions = useLiveQuery<{ executions: Row[] }>('/command-executions', { executions: [] })
  return (
    <>
      <PageIntro title={t(lang, 'commandTemplates')} note={t(lang, 'mockOnly')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={loadError} onRetry={retry} />
        {!loading && !loadError && (
          <DataTable
            rows={data.templates}
            testId="templates-table"
            caption={t(lang, 'shellTemplates')}
            onRowClick={(row) => setSelected(row)}
          />
        )}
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
        {error && <p data-testid="template-error" role="alert" className="error-message">{t(lang, 'loadError')}: {error}</p>}
      </div>
      <div className="col-span-full">
        <h3 className="chart-title">{t(lang, 'executions')}</h3>
        <LoadState loading={executions.loading} error={executions.error} onRetry={executions.retry} />
        {!executions.loading && !executions.error && (
          <DataTable
            rows={executions.data.executions}
            testId="shell-executions-table"
            caption={t(lang, 'executions')}
          />
        )}
      </div>
      {result !== null && (
        <Modal title={t(lang, 'dryRunResult')} onClose={() => setResult(null)} testId="dry-run-modal">
          <pre data-testid="dry-run-result" className="code-block">{result}</pre>
        </Modal>
      )}
      {selected && (
        <RowDetailModal title={t(lang, 'rowDetails')} row={selected} onClose={() => setSelected(null)} />
      )}
    </>
  )
}

type PolicyStepRow = {
  id: number; step_order: number; kind: string; channel: string | null
  template_version_id: number | null; params: Record<string, unknown> | null; is_active: boolean
}

export function PoliciesPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ policies: Row[] }>('/policies', { policies: [] })
  const [notice, setNotice] = useState<string | null>(null)
  const [disabled, setDisabled] = useState(false)
  const [disableOpen, setDisableOpen] = useState(false)
  const [selected, setSelected] = useState<Row | null>(null)
  // The row-detail popup is separate from the steps selection: closing
  // the popup must not hide the steps section underneath it.
  const [detailRow, setDetailRow] = useState<Row | null>(null)
  // Exhaustion actions (2026-11-29): each policy carries an ordered,
  // configurable list of steps — notify / throttle / shell / suspend —
  // that run when a service's traffic runs out.
  const selectedId = typeof selected?.id === 'number' ? selected.id : 0
  const steps = useLiveQuery<{ steps: PolicyStepRow[] }>(
    selectedId === 0 ? '' : `/policies/${selectedId}/steps`, { steps: [] },
  )
  const [stepKind, setStepKind] = useState('notify')
  const [stepChannel, setStepChannel] = useState('email')
  const [stepTemplate, setStepTemplate] = useState('')
  async function addStep() {
    if (!selectedId) return
    setNotice(null)
    try {
      await apiPost(`/policies/${selectedId}/steps/create`, {
        kind: stepKind,
        channel: stepKind === 'notify' ? stepChannel : null,
        template_version_id: stepKind === 'shell' && stepTemplate ? Number(stepTemplate) : null,
      })
      steps.retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function deleteStep(stepId: number) {
    if (!selectedId) return
    setNotice(null)
    try {
      await apiDelete(`/policies/${selectedId}/steps/${stepId}`)
      steps.retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'policies')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <DataTable
            rows={data.policies}
            testId="policies-table"
            caption={t(lang, 'policies')}
            onRowClick={(row) => { setSelected(row); setDetailRow(row) }}
          />
        )}
        <button data-testid="policy-toggle" type="button"
          onClick={() => setDisableOpen(true)}
          className="btn-ghost mt-3">{t(lang, 'disable')}</button>
        {disabled && <p data-testid="policy-disabled" className="success-message">{t(lang, 'disabledDone')}</p>}
        {notice && <p data-testid="policy-error" role="alert" className="error-message">{t(lang, 'loadError')}: {notice}</p>}
      </div>
      {selected && (
        <div className="col-span-full glass-card chart-card">
          <h3 className="chart-title">{t(lang, 'exhaustionActions')}: {String(selected.name)}</h3>
          <LoadState loading={steps.loading} error={steps.error} onRetry={steps.retry} />
          {!steps.loading && !steps.error && (
            steps.data.steps.length === 0 ? (
              <EmptyState testId="policy-steps-empty" />
            ) : (
              <div className="table-wrap">
                <table data-testid="policy-steps-table">
                  <thead>
                    <tr>
                      <th scope="col">{t(lang, 'stepOrder')}</th>
                      <th scope="col">{t(lang, 'stepKind')}</th>
                      <th scope="col">{t(lang, 'stepChannel')}</th>
                      <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {steps.data.steps.map((step) => (
                      <tr key={step.id}>
                        <td>{step.step_order}</td>
                        <td>{step.kind}</td>
                        <td>{step.channel ?? '—'}</td>
                        <td>
                          <button type="button" data-testid={`step-delete-${step.id}`}
                            onClick={() => deleteStep(step.id)}
                            className="btn-ghost btn-compact">{t(lang, 'delete')}</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
          <div className="toolbar">
            <select data-testid="step-kind" value={stepKind}
              onChange={(event) => setStepKind(event.target.value)}
              aria-label={t(lang, 'stepKind')}>
              <option value="notify">notify</option>
              <option value="throttle">throttle</option>
              <option value="shell">shell</option>
              <option value="suspend">suspend</option>
            </select>
            {stepKind === 'notify' && (
              <select data-testid="step-channel" value={stepChannel}
                onChange={(event) => setStepChannel(event.target.value)}
                aria-label={t(lang, 'stepChannel')}>
                <option value="email">email</option>
                <option value="sms">sms</option>
                <option value="telegram">telegram</option>
                <option value="webhook">webhook</option>
              </select>
            )}
            {stepKind === 'shell' && (
              <input data-testid="step-template" value={stepTemplate}
                onChange={(event) => setStepTemplate(event.target.value)}
                inputMode="numeric" placeholder="template version id"
                aria-label={t(lang, 'version')} />
            )}
            <button data-testid="step-add" type="button" onClick={addStep}
              className="btn-primary">{t(lang, 'addStep')}</button>
          </div>
        </div>
      )}
      {disableOpen && (
        <ConfirmDialog
          title={t(lang, 'disable')}
          message={t(lang, 'confirmDisablePolicy')}
          confirmLabel={t(lang, 'disable')}
          onCancel={() => setDisableOpen(false)}
          onConfirm={() => {
            setDisableOpen(false)
            setNotice(null)
            apiPost('/policies/1/toggle', { is_active: false })
              .then(() => setDisabled(true))
              .catch((err: unknown) => setNotice(err instanceof Error ? err.message : String(err)))
          }}
        />
      )}
      {detailRow && (
        <RowDetailModal title={t(lang, 'rowDetails')} row={detailRow} onClose={() => setDetailRow(null)} />
      )}
    </>
  )
}
