import { useState } from 'react'
import type { FormEvent } from 'react'
import { apiDelete, apiPost, apiPut } from './api'
import { useApp } from './context'
import { formatBytes, t, type Lang } from './i18n'
import { StatusPill, useLiveQuery } from './components/widgets'
import { ConfirmDialog, Modal, RowDetailModal } from './components/Modal'
import { Chart } from './components/Chart'
import { ThemePicker } from './components/ThemePicker'
import { SecuritySection } from './components/SecuritySection'
import { DataTable, EmptyState, LoadState, PageIntro } from './pages'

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

export function CustomersPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{
    customers: Array<{
      id: number; whmcs_client_id: number; display_name: string; email: string
      status: string; service_count: number; total_quota_bytes: number
      used_bytes: number; used_percent: number
    }>
  }>('/customers', { customers: [] })
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const detail = useLiveQuery<{
    customer: {
      id: number; whmcs_client_id: number; display_name: string; email: string
      status: string; service_count: number; total_quota_bytes: number
      used_bytes: number; used_percent: number
      services: Array<{
        public_id: string; package: string; status: string
        monthly_quota_bytes: number; used_bytes: number; used_percent: number
        service_group: string | null
      }>
    } | null
  }>(selectedId === null ? '' : `/customers/${selectedId}`, { customer: null })
  return (
    <>
      <PageIntro title={t(lang, 'customers')} note={t(lang, 'whmcsSource')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          data.customers.length === 0 ? (
            <EmptyState testId="customers-table-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="customers-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'name')}</th>
                    <th scope="col">{t(lang, 'email')}</th>
                    <th scope="col">{t(lang, 'whmcsClient')}</th>
                    <th scope="col">{t(lang, 'serviceCount')}</th>
                    <th scope="col">{t(lang, 'used')}</th>
                    <th scope="col">{t(lang, 'usedPercent')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.customers.map((customer) => (
                    <tr key={customer.id} onClick={() => setSelectedId(customer.id)} className="table-row-clickable">
                      <td>{customer.display_name}</td>
                      <td className="key-cell">{customer.email}</td>
                      <td>{customer.whmcs_client_id}</td>
                      <td>{customer.service_count}</td>
                      <td className="nowrap">{formatBytes(customer.used_bytes, lang)}</td>
                      <td>{customer.used_percent}%</td>
                      <td>
                        <StatusPill
                          status={customer.status === 'active' ? 'active' : 'suspended'}
                          label={t(lang, customer.status === 'active' ? 'active' : 'suspended')}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
      {selectedId !== null && detail.data.customer && (
        <div className="col-span-full glass-card chart-card">
          <h3 className="chart-title">{detail.data.customer.display_name}</h3>
          <LoadState loading={detail.loading} error={detail.error} onRetry={detail.retry} />
          {!detail.loading && !detail.error && (
            <div className="table-wrap">
              <table data-testid="customer-services-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'service')}</th>
                    <th scope="col">{t(lang, 'package')}</th>
                    <th scope="col">{t(lang, 'quota')}</th>
                    <th scope="col">{t(lang, 'used')}</th>
                    <th scope="col">{t(lang, 'usedPercent')}</th>
                    <th scope="col">{t(lang, 'serviceGroups')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.data.customer.services.map((service) => (
                    <tr key={service.public_id}>
                      <td className="key-cell">{service.public_id}</td>
                      <td>{service.package}</td>
                      <td className="nowrap">{formatBytes(service.monthly_quota_bytes, lang)}</td>
                      <td className="nowrap">{formatBytes(service.used_bytes, lang)}</td>
                      <td>{service.used_percent}%</td>
                      <td>{service.service_group ?? '—'}</td>
                      <td>
                        <StatusPill
                          status={service.status === 'active' ? 'active' : 'suspended'}
                          label={t(lang, service.status === 'active' ? 'active' : 'suspended')}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  )
}

type GroupRow = {
  id: number; name: string; description: string; default_policy_id: number | null
  default_policy_name: string | null; member_count: number; is_active: boolean
}

export function ServiceGroupsPage() {
  const { lang } = useApp()
  const groups = useLiveQuery<{ groups: GroupRow[] }>('/service-groups', { groups: [] })
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const detail = useLiveQuery<{
    group: (GroupRow & {
      members: Array<{ id: number; public_id: string; package: string; status: string }>
    }) | null
  }>(selectedId === null ? '' : `/service-groups/${selectedId}`, { group: null })
  const [createOpen, setCreateOpen] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [groupDesc, setGroupDesc] = useState('')
  const [groupPolicy, setGroupPolicy] = useState('')
  const [created, setCreated] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [memberServiceId, setMemberServiceId] = useState('')
  // Effective action: the first member's resolved action shows which
  // level wins — the service's own, the group's default, or inherited.
  const firstMemberId = detail.data.group?.members[0]?.id ?? 0
  const effective = useLiveQuery<{
    level: string
    policy: { id: number; name: string; action: string } | null
    steps: Array<{ id: number; step_order: number; kind: string }>
  }>(firstMemberId === 0 ? '' : `/services/${firstMemberId}/effective-action`, { level: 'none', policy: null, steps: [] })
  const levelKey: Record<string, 'levelService' | 'levelGroup' | 'levelInherited' | 'levelNone'> = {
    service: 'levelService', group: 'levelGroup', inherited: 'levelInherited', none: 'levelNone',
  }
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
      <PageIntro title={t(lang, 'serviceGroups')} />
      <div className="col-span-full">
        <LoadState loading={groups.loading} error={groups.error} onRetry={groups.retry} />
        {!groups.loading && !groups.error && (
          groups.data.groups.length === 0 ? (
            <EmptyState testId="groups-table-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="groups-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'groupName')}</th>
                    <th scope="col">{t(lang, 'description')}</th>
                    <th scope="col">{t(lang, 'defaultPolicy')}</th>
                    <th scope="col">{t(lang, 'members')}</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.data.groups.map((group) => (
                    <tr key={group.id} onClick={() => setSelectedId(group.id)} className="table-row-clickable">
                      <td>{group.name}</td>
                      <td>{group.description}</td>
                      <td>{group.default_policy_name ?? t(lang, 'noPolicy')}</td>
                      <td>{group.member_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
        <div className="toolbar">
          <button data-testid="group-create" type="button" onClick={() => setCreateOpen(true)}
            className="btn-primary">{t(lang, 'createGroup')}</button>
        </div>
        {created && <p data-testid="group-created" className="success-message">{t(lang, 'groupCreated')}</p>}
        {notice && <p data-testid="group-error" role="alert" className="error-message">{t(lang, 'loadError')}: {notice}</p>}
      </div>
      {selectedId !== null && detail.data.group && (
        <div className="col-span-full glass-card chart-card">
          <h3 className="chart-title">{detail.data.group.name}</h3>
          <LoadState loading={detail.loading} error={detail.error} onRetry={detail.retry} />
          {!detail.loading && !detail.error && (
            <>
              <p data-testid="effective-action" className="settings-meta">
                {t(lang, 'effectiveAction')}: {t(lang, levelKey[effective.data.level] ?? 'levelNone')}
                {effective.data.policy ? ` — ${effective.data.policy.name}` : ''}
                {effective.data.steps.length > 0 ? ` (${effective.data.steps.map((s) => s.kind).join(' → ')})` : ''}
              </p>
              <div className="table-wrap">
                <table data-testid="group-members-table">
                  <thead>
                    <tr>
                      <th scope="col">{t(lang, 'service')}</th>
                      <th scope="col">{t(lang, 'package')}</th>
                      <th scope="col">{t(lang, 'status')}</th>
                      <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.data.group.members.map((member) => (
                      <tr key={member.id}>
                        <td className="key-cell">{member.public_id}</td>
                        <td>{member.package}</td>
                        <td>{member.status}</td>
                        <td>
                          <button type="button" data-testid={`member-remove-${member.id}`}
                            onClick={() => run(async () => {
                              await apiDelete(`/service-groups/${selectedId}/members/${member.id}`)
                              detail.retry()
                              groups.retry()
                            })}
                            className="btn-ghost btn-compact">{t(lang, 'removeMember')}</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="toolbar">
                <input data-testid="member-service-id" value={memberServiceId}
                  onChange={(event) => setMemberServiceId(event.target.value)}
                  inputMode="numeric" placeholder={t(lang, 'service')} />
                <button data-testid="member-add" type="button"
                  onClick={() => run(async () => {
                    await apiPost(`/service-groups/${selectedId}/members`, { service_id: Number(memberServiceId) })
                    detail.retry()
                    groups.retry()
                  })}
                  className="btn-primary">{t(lang, 'addMember')}</button>
                <button data-testid="group-delete" type="button"
                  onClick={() => run(async () => {
                    await apiDelete(`/service-groups/${selectedId}`)
                    setSelectedId(null)
                    groups.retry()
                  })}
                  className="btn-ghost">{t(lang, 'delete')}</button>
              </div>
            </>
          )}
        </div>
      )}
      {createOpen && (
        <Modal title={t(lang, 'createGroup')} onClose={() => setCreateOpen(false)} testId="group-create-modal">
          <form
            data-testid="group-create-form"
            onSubmit={(event) => {
              event.preventDefault()
              setCreated(false)
              run(async () => {
                await apiPost('/service-groups/create', {
                  name: groupName, description: groupDesc,
                  default_policy_id: groupPolicy ? Number(groupPolicy) : null,
                })
                setCreated(true)
                groups.retry()
              })
              setCreateOpen(false)
            }}
          >
            <div className="form-group">
              <label htmlFor="group-create-name">{t(lang, 'groupName')}</label>
              <input id="group-create-name" data-testid="group-create-name" value={groupName}
                onChange={(event) => setGroupName(event.target.value)} required />
            </div>
            <div className="form-group">
              <label htmlFor="group-create-desc">{t(lang, 'description')}</label>
              <input id="group-create-desc" data-testid="group-create-desc" value={groupDesc}
                onChange={(event) => setGroupDesc(event.target.value)} />
            </div>
            <div className="form-group">
              <label htmlFor="group-create-policy">{t(lang, 'defaultPolicy')}</label>
              <input id="group-create-policy" data-testid="group-create-policy" value={groupPolicy}
                onChange={(event) => setGroupPolicy(event.target.value)}
                inputMode="numeric" placeholder="policy id" />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setCreateOpen(false)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="group-create-submit" type="submit" className="btn-primary">
                {t(lang, 'createGroup')}
              </button>
            </div>
          </form>
        </Modal>
      )}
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

type EmailSettingsShape = {
  smtp_host: string; smtp_port: number; smtp_username: string
  smtp_password_set: boolean; from_address: string; from_name: string
  use_tls: boolean; use_ssl: boolean; timeout_seconds: number; configured: boolean
}

/** Email (SMTP) settings — admin-only. Demo mode is session-local and
 * never actually sends mail (the test button just reports success). */
function EmailSection({ lang }: { lang: Lang }) {
  const { data, loading, error, retry } = useLiveQuery<EmailSettingsShape>('/settings/email', {
    smtp_host: '', smtp_port: 587, smtp_username: '', smtp_password_set: false,
    from_address: '', from_name: '', use_tls: true, use_ssl: false,
    timeout_seconds: 30, configured: false,
  })
  const [host, setHost] = useState('')
  const [port, setPort] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [fromAddress, setFromAddress] = useState('')
  const [fromName, setFromName] = useState('')
  const [useTls, setUseTls] = useState(true)
  const [useSsl, setUseSsl] = useState(false)
  const [timeout, setTimeout] = useState('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [testTo, setTestTo] = useState('')
  const [testResult, setTestResult] = useState<'sent' | 'failed' | null>(null)
  const [testError, setTestError] = useState<string | null>(null)

  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/email/update', {
        smtp_host: host || data.smtp_host,
        smtp_port: port ? Number(port) : data.smtp_port,
        smtp_username: username || data.smtp_username,
        ...(password ? { smtp_password: password } : {}),
        from_address: fromAddress || data.from_address,
        from_name: fromName || data.from_name,
        use_tls: useTls, use_ssl: useSsl,
        timeout_seconds: timeout ? Number(timeout) : data.timeout_seconds,
      })
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  async function sendTest() {
    setTestResult(null)
    setTestError(null)
    try {
      await apiPost('/settings/email/test', { to: testTo })
      setTestResult('sent')
    } catch (err) {
      setTestResult('failed')
      setTestError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section data-testid="email-settings-section" className="glass-card chart-card" aria-label={t(lang, 'emailSettings')}>
      <h3 className="chart-title">{t(lang, 'emailSettings')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form
          data-testid="email-settings-form"
          onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}
          className="settings-form"
        >
          <div className="form-group">
            <label htmlFor="email-smtp-host">{t(lang, 'smtpHost')}</label>
            <input id="email-smtp-host" data-testid="email-smtp-host" value={host || data.smtp_host}
              onChange={(event) => setHost(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="email-smtp-port">{t(lang, 'smtpPort')}</label>
            <input id="email-smtp-port" data-testid="email-smtp-port" value={port || String(data.smtp_port)}
              onChange={(event) => setPort(event.target.value)} inputMode="numeric" />
          </div>
          <div className="form-group">
            <label htmlFor="email-smtp-username">{t(lang, 'smtpUsername')}</label>
            <input id="email-smtp-username" data-testid="email-smtp-username" value={username || data.smtp_username}
              onChange={(event) => setUsername(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="email-smtp-password">{t(lang, 'smtpPassword')}</label>
            <input id="email-smtp-password" data-testid="email-smtp-password" type="password"
              value={password} onChange={(event) => setPassword(event.target.value)}
              placeholder={data.smtp_password_set ? t(lang, 'passwordSet') : ''} autoComplete="new-password" />
          </div>
          <div className="form-group">
            <label htmlFor="email-from-address">{t(lang, 'fromAddress')}</label>
            <input id="email-from-address" data-testid="email-from-address" value={fromAddress || data.from_address}
              onChange={(event) => setFromAddress(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="email-from-name">{t(lang, 'fromName')}</label>
            <input id="email-from-name" data-testid="email-from-name" value={fromName || data.from_name}
              onChange={(event) => setFromName(event.target.value)} />
          </div>
          <div className="form-group">
            <label>
              <input type="checkbox" checked={useTls}
                onChange={(event) => { setUseTls(event.target.checked); if (event.target.checked) setUseSsl(false) }} />
              {' '}{t(lang, 'useTls')}
            </label>
            <label>
              <input type="checkbox" checked={useSsl}
                onChange={(event) => { setUseSsl(event.target.checked); if (event.target.checked) setUseTls(false) }} />
              {' '}{t(lang, 'useSsl')}
            </label>
          </div>
          <div className="form-group">
            <label htmlFor="email-timeout">{t(lang, 'timeoutSeconds')}</label>
            <input id="email-timeout" data-testid="email-timeout" value={timeout || String(data.timeout_seconds)}
              onChange={(event) => setTimeout(event.target.value)} inputMode="numeric" />
          </div>
          <button data-testid="email-settings-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="email-settings-saved" className="success-message">{t(lang, 'saved')}</p>}
      {saveError && <p data-testid="email-settings-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
      <div className="toolbar">
        <input data-testid="email-test-to" value={testTo}
          onChange={(event) => setTestTo(event.target.value)}
          placeholder={t(lang, 'email')} type="email" />
        <button data-testid="email-test-send" type="button" onClick={sendTest}
          className="btn-ghost">{t(lang, 'sendTestEmail')}</button>
      </div>
      {testResult === 'sent' && <p data-testid="email-test-result" className="success-message">{t(lang, 'testEmailSent')}</p>}
      {testResult === 'failed' && (
        <p data-testid="email-test-result" role="alert" className="error-message">
          {t(lang, 'testEmailFailed')}{testError ? `: ${testError}` : ''}
        </p>
      )}
    </section>
  )
}

/** Panel domain — admin-only. Reset links and the WHMCS module iframe
 * are built from this value. */
function SiteSection({ lang }: { lang: Lang }) {
  const { data, loading, error, retry } = useLiveQuery<{ panel_domain: string }>(
    '/settings/site', { panel_domain: '' },
  )
  const [domain, setDomain] = useState('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/site/update', { panel_domain: domain || data.panel_domain })
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  const current = domain || data.panel_domain
  return (
    <section data-testid="site-settings-section" className="glass-card chart-card" aria-label={t(lang, 'panelDomain')}>
      <h3 className="chart-title">{t(lang, 'panelDomain')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form
          data-testid="site-settings-form"
          onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}
          className="settings-form"
        >
          <div className="form-group">
            <label htmlFor="site-panel-domain">{t(lang, 'panelDomain')}</label>
            <input id="site-panel-domain" data-testid="site-domain-input" value={current}
              onChange={(event) => setDomain(event.target.value)}
              placeholder="https://panel.example.com" inputMode="url" />
          </div>
          <p className="settings-meta">{t(lang, 'panelDomainHint')}</p>
          {current && (
            <p className="settings-meta" data-testid="site-domain-example">
              {current}/#/reset-password?token=…
            </p>
          )}
          <button data-testid="site-domain-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="site-domain-saved" className="success-message">{t(lang, 'panelDomainSaved')}</p>}
      {saveError && <p data-testid="site-domain-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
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
      <div className="col-span-full">
        <EmailSection lang={lang} />
      </div>
      <div className="col-span-full">
        <SiteSection lang={lang} />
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
