import { apiDelete, apiPatch, apiPost } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatBytes, t, type Lang, type TranslationKey } from '../i18n'
import { type ServiceItem, type TrafficBasisResolved, usedPercentOf } from '../domain'
import { type CustomerRow } from './CustomersPage'
import { type BackendDeviceRow, normalizeDevice, type DeviceRow } from './DevicesPage'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'
import { Plus } from 'lucide-react'


type ServiceForm = {
  package: string; quotaGb: string; customer: string; status: string
  interface_on_device: string; router_device: string; shaped_bandwidth_mbps: string
  ip_range: string; interface_type: 'port-channel' | 'vlan' | 'ethernet'
  seized_reason: string
  /** Traffic basis (round 3, 2026-12-01): '' = system default (the
   * service stores null), else an explicit/inherit value. */
  quota_direction: '' | 'in' | 'out' | 'total' | 'inherit_customer' | 'inherit_group'
}

function emptyForm(): ServiceForm {
  return {
    package: 'DS-MANUAL-32', quotaGb: '32', customer: '', status: 'active',
    interface_on_device: '', router_device: '', shaped_bandwidth_mbps: '',
    ip_range: '', interface_type: 'ethernet', seized_reason: '',
    quota_direction: '',
  }
}

function formOf(service: ServiceItem): ServiceForm {
  return {
    package: service.package,
    quotaGb: String(Math.round(service.monthly_quota_bytes / 1024 ** 3)),
    customer: service.customer || '',
    status: service.status,
    interface_on_device: service.interface_on_device || '',
    router_device: service.router_device || '',
    shaped_bandwidth_mbps: service.shaped_bandwidth_mbps == null ? '' : String(service.shaped_bandwidth_mbps),
    ip_range: service.ip_range || '',
    interface_type: service.interface_type || 'ethernet',
    seized_reason: service.seized_reason || '',
    quota_direction: service.quota_direction ?? '',
  }
}

/** The auto-generated service ID shape, shown read-only on create. */
function nextServiceIdPreview(): string {
  return `ADS-SRV-${new Date().getFullYear()}-NNNNNN`
}

/** Traffic-basis labels (round 3, 2026-12-01). The stored direction
 * follows the backend code: 'in' = download, 'out' = upload,
 * 'total' = both. */
export function basisLabel(basis: string | null | undefined, lang: Lang): string {
  if (basis === 'download' || basis === 'in') return t(lang, 'basisDownload')
  if (basis === 'upload' || basis === 'out') return t(lang, 'basisUpload')
  return t(lang, 'basisBoth')
}
export function resolvedFromLabel(from: string | null | undefined, lang: Lang): string {
  if (from === 'service') return t(lang, 'resolvedFromService')
  if (from === 'customer') return t(lang, 'resolvedFromCustomer')
  if (from === 'customer_group') return t(lang, 'resolvedFromCustomerGroup')
  if (from === 'service_group') return t(lang, 'resolvedFromServiceGroup')
  if (from === 'system_default') return t(lang, 'resolvedFromSystemDefault')
  return t(lang, 'resolvedFromDefault')
}
/** Remaining traffic for a service row: the backend's remaining_bytes
 * when present, else purchased − used (never below zero) — the same
 * number the panel popup and the WHMCS module show. */
export function remainingBytesOf(service: ServiceItem): number {
  if (service.remaining_bytes !== undefined && service.remaining_bytes !== null) return service.remaining_bytes
  return Math.max(0, (service.monthly_quota_bytes ?? 0) - (service.used_bytes ?? 0))
}
/** The system-default basis label for a basis-select's default
 * option (e.g. "System default (based on service group)"). */
export function systemDefaultBasisLabel(systemDefault: string, lang: Lang): string {
  if (systemDefault === 'customer') return `${t(lang, 'basisSystemDefault')} (${t(lang, 'basisFromCustomer')})`
  if (systemDefault === 'download') return `${t(lang, 'basisSystemDefault')} (${t(lang, 'basisDownload')})`
  if (systemDefault === 'upload') return `${t(lang, 'basisSystemDefault')} (${t(lang, 'basisUpload')})`
  if (systemDefault === 'both') return `${t(lang, 'basisSystemDefault')} (${t(lang, 'basisBoth')})`
  return `${t(lang, 'basisSystemDefault')} (${t(lang, 'basisFromServiceGroup')})`
}

/** 'manual' for admin-created services, 'whmcs' otherwise; the backend
 * may name the field `source` instead of `origin` — read both. */
export function serviceOrigin(service: ServiceItem): string {
  return service.origin ?? service.source ?? 'whmcs'
}

/** Normalize one service row: the canned layer returns {customer:
 * 'demo-customer-01', used_bytes, ...} while the real backend
 * (service_to_dict) returns {data:[{id: uuid, client_id, origin,
 * ...}]} with no customer name and no used_bytes — the list endpoint
 * carries neither. Accept both. */
type BackendServiceRow = {
  id?: number | string; public_id: string; status: string; package: string
  monthly_quota_bytes: number; customer?: string; client_id?: number | null
  used_bytes?: number; remaining_bytes?: number; origin?: string; source?: string
  interface_on_device?: string; router_device?: string
  shaped_bandwidth_mbps?: number | null; ip_range?: string
  interface_type?: 'port-channel' | 'vlan' | 'ethernet'
  seized_reason?: string | null
  quota_direction?: 'in' | 'out' | 'total' | 'inherit_customer' | 'inherit_group' | null
  traffic_basis?: TrafficBasisResolved
  nfsen_consumption?: ServiceItem['nfsen_consumption']
}
function normalizeService(row: ServiceItem | BackendServiceRow): ServiceItem {
  const backend = row as BackendServiceRow
  return {
    id: backend.id ?? 0,
    public_id: backend.public_id,
    status: backend.status,
    package: backend.package,
    monthly_quota_bytes: backend.monthly_quota_bytes,
    used_bytes: backend.used_bytes,
    remaining_bytes: backend.remaining_bytes ?? Math.max(0, backend.monthly_quota_bytes - (backend.used_bytes ?? 0)),
    origin: backend.origin ?? (backend as ServiceItem).origin,
    source: (backend as ServiceItem).source,
    interface_on_device: backend.interface_on_device ?? (row as ServiceItem).interface_on_device,
    router_device: backend.router_device ?? (row as ServiceItem).router_device,
    shaped_bandwidth_mbps: backend.shaped_bandwidth_mbps ?? (row as ServiceItem).shaped_bandwidth_mbps,
    ip_range: backend.ip_range ?? (row as ServiceItem).ip_range,
    interface_type: backend.interface_type ?? (row as ServiceItem).interface_type,
    seized_reason: backend.seized_reason ?? (row as ServiceItem).seized_reason ?? null,
    quota_direction: backend.quota_direction ?? (row as ServiceItem).quota_direction ?? null,
    traffic_basis: backend.traffic_basis ?? (row as ServiceItem).traffic_basis,
    nfsen_consumption: backend.nfsen_consumption ?? (row as ServiceItem).nfsen_consumption,
    customer: backend.customer ?? (backend.client_id !== null && backend.client_id !== undefined
      ? `WHMCS #${backend.client_id}` : ''),
  }
}

/** Admin-settable statuses in the edit form (round 3, 2026-12-01).
 * 'pending' and 'expired' are system states: shown in the list, never
 * offered as a choice here. */
export const ADMIN_SERVICE_STATUSES = ['active', 'suspended', 'inactive', 'seized'] as const

/** List label for any service status, including the system states. */
export function statusLabel(status: string, lang: Lang): string {
  if (status === 'active') return t(lang, 'active')
  if (status === 'pending') return t(lang, 'pending')
  if (status === 'suspended') return t(lang, 'suspended')
  if (status === 'inactive') return t(lang, 'inactive')
  if (status === 'seized') return t(lang, 'seized')
  if (status === 'expired') return t(lang, 'expired')
  return status
}

/** User-facing label for an action code (notify / throttle / …):
 * the stored code is never shown raw. Unknown codes fall back to
 * the code itself so a new backend action still renders. */
const ACTION_LABEL: Record<string, TranslationKey> = {
  notify: 'actionNotify', throttle: 'actionThrottle', suspend: 'actionSuspend',
  resume: 'actionResume', shell: 'actionShell', block_internet: 'actionBlockInternet',
  shutdown_interface: 'actionShutdownInterface', custom: 'actionCustom',
}
function actionLabel(value: unknown, lang: Lang): string {
  if (typeof value !== 'string' || !value) return '—'
  const key = ACTION_LABEL[value]
  return key ? t(lang, key) : value
}

export function ServicesPage() {
  const { lang, ssoService } = useApp()
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<ServiceItem | null>(null)
  const [editForm, setEditForm] = useState<ServiceForm>(emptyForm())
  const [deleteTarget, setDeleteTarget] = useState<ServiceItem | null>(null)
  // WHMCS client SSO: the scoped bearer opens only its own service, via
  // the customer-safe endpoint (the admin /services list 401s on it).
  const { data, loading, error, retry } = useLiveQuery<{ services?: ServiceItem[]; data?: BackendServiceRow[] }>(
    ssoService ? `/whmcs/services/${ssoService}` : '/services', { services: [] },
  )
  const rows = (data.services ?? data.data ?? []).map(normalizeService)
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
  // Manual create (dedup-ux round §6): an admin service with no WHMCS
  // involvement, marked distinctly via origin 'manual'.
  const [assignFor, setAssignFor] = useState<ServiceItem | null>(null)
  const [assignAction, setAssignAction] = useState('notify')
  const [assignDone, setAssignDone] = useState(false)
  async function assignServiceAction() {
    if (!assignFor) return
    setAssignDone(false)
    try {
      await apiPost(`/services/${assignFor.id}/actions`, { action: assignAction })
      setAssignDone(true)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  const [manualOpen, setManualOpen] = useState(false)
  const [manualForm, setManualForm] = useState<ServiceForm>(emptyForm())
  // Manual-create dropdowns (user, 2026-12-01): customer and router
  // device are picked from lists, not typed freehand. Customer options
  // carry the WHMCS client id — that is what the backend's customer_id
  // means (see api_serializers_services.py) — and device options carry
  // the inventory hostname, which is what router_device stores.
  // Fetched only while the manual modal is open.
  const customersQuery = useLiveQuery<{ customers: CustomerRow[] }>(
    manualOpen ? '/customers' : '', { customers: [] },
  )
  const customerOptions = customersQuery.data.customers ?? []
  const devicesQuery = useLiveQuery<{ devices?: DeviceRow[]; data?: BackendDeviceRow[] }>(
    (manualOpen || editing) ? '/devices' : '', { devices: [] },
  )
  const deviceOptions = (devicesQuery.data.devices ?? devicesQuery.data.data ?? []).map(normalizeDevice)
  // System-wide default traffic basis (round 3, 2026-12-01): the
  // service form's basis field defaults to it. Fetched only while a
  // service form is open.
  const defaultBasisQuery = useLiveQuery<{ default_traffic_basis?: string; choices?: string[] }>(
    (manualOpen || editing) ? '/settings/default-traffic-basis' : '', { default_traffic_basis: 'service_group' },
  )
  const systemDefaultBasis = defaultBasisQuery.data.default_traffic_basis ?? 'service_group'
  const [notice, setNotice] = useState<string | null>(null)
  function openEdit(service: ServiceItem) {
    setEditForm(formOf(service))
    setEditing(service)
  }
  async function saveEdit() {
    if (!editing) return
    setNotice(null)
    // Client-side guard (the server enforces it too): seizing a
    // service without a reason is blocked before anything is sent.
    if (editForm.status === 'seized' && !editForm.seized_reason.trim()) {
      setNotice(t(lang, 'seizedReasonRequired'))
      return
    }
    try {
      // PATCH accepts package / monthly_quota_bytes (bytes, not GB) /
      // dates / profile / interfaces — customer is NOT a patchable
      // field. The status change rides on the same PATCH now (round 3):
      // suspend/unsuspend keep their WHMCS sync server-side, and a
      // seized status carries its mandatory reason with it. Editing the
      // reason of an already-seized service sends the reason alone.
      const statusChanged = editForm.status !== editing.status
      const reasonChanged = editForm.status === 'seized'
        && editForm.seized_reason.trim() !== (editing.seized_reason || '').trim()
      await apiPatch(`/services/${editing.id}`, {
        package: editForm.package,
        monthly_quota_bytes: Number(editForm.quotaGb) * 1024 ** 3,
        interface_on_device: editForm.interface_on_device,
        router_device: editForm.router_device,
        shaped_bandwidth_mbps: editForm.shaped_bandwidth_mbps ? Number(editForm.shaped_bandwidth_mbps) : null,
        ip_range: editForm.ip_range,
        interface_type: editForm.interface_type,
        // Basis: '' means "no explicit basis" — the service stores
        // null and resolves from the system default.
        quota_direction: editForm.quota_direction === '' ? null : editForm.quota_direction,
        ...(statusChanged || reasonChanged
          ? {
              ...(statusChanged ? { status: editForm.status } : {}),
              ...(editForm.status === 'seized'
                ? { seized_reason: editForm.seized_reason.trim() }
                : {}),
            }
          : {}),
      })
      setNotice(t(lang, 'serviceUpdated'))
      setEditing(null)
      retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function createManual() {
    setNotice(null)
    try {
      // POST /services with origin 'manual' (backend contract): package
      // + quota (GB alias) + customer by name or existing WHMCS client
      // id — the form's customer dropdown sends the WHMCS client id.
      // The server generates the public_id + 30-day period and sets
      // status 'pending'; no WHMCS ids or dates are sent.
      const customer = manualForm.customer.trim()
      const response = await apiPost<{ service: ServiceItem } | ServiceItem>('/services', {
        package: manualForm.package,
        monthly_quota_gb: Number(manualForm.quotaGb),
        interface_on_device: manualForm.interface_on_device,
        router_device: manualForm.router_device,
        shaped_bandwidth_mbps: manualForm.shaped_bandwidth_mbps ? Number(manualForm.shaped_bandwidth_mbps) : null,
        ip_range: manualForm.ip_range,
        interface_type: manualForm.interface_type,
        // Basis: '' means "no explicit basis" — the service stores
        // null and resolves from the system default.
        quota_direction: manualForm.quota_direction === '' ? null : manualForm.quota_direction,
        ...(/^\d+$/.test(customer)
          ? { customer_id: Number(customer) }
          : { customer_name: customer }),
        origin: 'manual',
      })
      const created = (response.data as { service?: ServiceItem }).service ?? (response.data as ServiceItem)
      setCreatedId(created.public_id)
      setManualOpen(false)
      retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function deleteService(service: ServiceItem) {
    setNotice(null)
    try {
      await apiDelete(`/services/${service.id}`)
      setNotice(t(lang, 'serviceDeleted'))
      setDeleteTarget(null)
      retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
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
            <>
              <button data-testid="service-create" type="button" onClick={() => setCreateOpen(true)}
                className="btn-primary"><Plus size={16} aria-hidden="true" />{t(lang, 'newService')}</button>
              <button data-testid="service-manual-create" type="button"
                onClick={() => { setManualForm(emptyForm()); setManualOpen(true) }}
                className="btn-ghost">{t(lang, 'manualService')}</button>
            </>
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
        {notice && <p data-testid="service-notice" className="success-message">{notice}</p>}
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
                    <th scope="col">{t(lang, 'trafficBasis')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col">{t(lang, 'origin')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.public_id} onClick={() => openEdit(row)} className="table-row-clickable">
                      <td className="key-cell">{row.public_id}</td>
                      <td>{row.customer || '—'}</td>
                      <td>{row.package}</td>
                      <td className="nowrap">{formatBytes(row.monthly_quota_bytes, lang)}</td>
                      <td className="nowrap">{formatBytes(row.used_bytes ?? 0, lang)}</td>
                      <td>{usedPercentOf(row)}%</td>
                      <td data-testid={`service-basis-${row.id}`}
                        title={row.traffic_basis ? resolvedFromLabel(row.traffic_basis.resolved_from, lang) : undefined}>
                        {row.traffic_basis ? basisLabel(row.traffic_basis.basis, lang) : '—'}
                      </td>
                      <td>
                        <StatusPill
                          status={row.status}
                          label={statusLabel(row.status, lang)}
                        />
                      </td>
                      <td>
                        <span data-testid={`service-origin-${row.id}`}
                          className={`status-pill ${serviceOrigin(row) === 'manual' ? 'status-revoked' : 'status-inactive'}`}>
                          {t(lang, serviceOrigin(row) === 'manual' ? 'manualService' : 'whmcsService')}
                        </span>
                      </td>
                      <td className="actions-cell">
                        <button
                          type="button"
                          data-testid={`service-edit-${row.id}`}
                          onClick={(event) => { event.stopPropagation(); openEdit(row) }}
                          className="btn-ghost btn-compact"
                        >
                          {t(lang, 'edit')}
                        </button>
                        <button
                          type="button"
                          data-testid={`service-delete-${row.id}`}
                          onClick={(event) => { event.stopPropagation(); setDeleteTarget(row) }}
                          className="btn-ghost btn-compact"
                        >
                          {t(lang, 'delete')}
                        </button>
                        <button
                          type="button"
                          data-testid={`service-assign-${row.id}`}
                          onClick={(event) => { event.stopPropagation(); setAssignFor(row); setAssignDone(false) }}
                          className="btn-ghost btn-compact"
                        >
                          {t(lang, 'assignAction')}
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
      {manualOpen && (
        <Modal title={t(lang, 'manualService')} onClose={() => setManualOpen(false)} testId="service-manual-modal">
          <form
            data-testid="service-manual-form"
            onSubmit={(event) => { event.preventDefault(); createManual() }}
          >
            <div className="form-group">
              <label htmlFor="service-manual-package">{t(lang, 'package')}</label>
              <input id="service-manual-package" data-testid="service-manual-package"
                value={manualForm.package} onChange={(event) => setManualForm({ ...manualForm, package: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="service-manual-quota">{t(lang, 'quotaGb')}</label>
              <input id="service-manual-quota" data-testid="service-manual-quota"
                value={manualForm.quotaGb} onChange={(event) => setManualForm({ ...manualForm, quotaGb: event.target.value })}
                inputMode="numeric" required />
            </div>
            <div className="form-group">
              <label htmlFor="service-manual-customer">{t(lang, 'customer')}</label>
              <select id="service-manual-customer" data-testid="service-manual-customer"
                value={manualForm.customer} onChange={(event) => setManualForm({ ...manualForm, customer: event.target.value })}>
                <option value="">{t(lang, 'selectCustomer')}</option>
                {customerOptions.map((c) => (
                  <option key={c.id} value={String(c.whmcs_client_id)}>{c.display_name} · {c.email}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="service-manual-id">{t(lang, 'serviceId')}</label>
              <input id="service-manual-id" data-testid="service-id-auto" value={nextServiceIdPreview()} disabled readOnly />
            </div>
            <div className="form-group">
              <label htmlFor="service-manual-interface">{t(lang, 'serviceInterface')}</label>
              <input id="service-manual-interface" data-testid="service-manual-interface"
                value={manualForm.interface_on_device} onChange={(event) => setManualForm({ ...manualForm, interface_on_device: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="service-manual-router">{t(lang, 'routerDevice')}</label>
              <select id="service-manual-router" data-testid="service-manual-router"
                value={manualForm.router_device} onChange={(event) => setManualForm({ ...manualForm, router_device: event.target.value })}>
                <option value="">{t(lang, 'selectDevice')}</option>
                {deviceOptions.map((d) => (
                  <option key={String(d.id)} value={d.hostname}>{d.hostname} ({d.role} · {d.address})</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="service-manual-shaped">{t(lang, 'shapedBandwidth')}</label>
              <input id="service-manual-shaped" data-testid="service-manual-shaped"
                value={manualForm.shaped_bandwidth_mbps} onChange={(event) => setManualForm({ ...manualForm, shaped_bandwidth_mbps: event.target.value })}
                inputMode="numeric" />
            </div>
            <div className="form-group">
              <label htmlFor="service-manual-iprange">{t(lang, 'ipRange')}</label>
              <input id="service-manual-iprange" data-testid="service-manual-iprange"
                value={manualForm.ip_range} onChange={(event) => setManualForm({ ...manualForm, ip_range: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="service-manual-iftype">{t(lang, 'interfaceType')}</label>
              <select id="service-manual-iftype" data-testid="service-manual-iftype"
                value={manualForm.interface_type} onChange={(event) => setManualForm({ ...manualForm, interface_type: event.target.value as ServiceForm['interface_type'] })}>
                <option value="port-channel">{t(lang, 'interfacePortChannel')}</option>
                <option value="vlan">{t(lang, 'interfaceVlan')}</option>
                <option value="ethernet">{t(lang, 'interfaceEthernet')}</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="service-manual-basis">{t(lang, 'trafficBasis')}</label>
              <select id="service-manual-basis" data-testid="service-manual-basis"
                value={manualForm.quota_direction} onChange={(event) => setManualForm({ ...manualForm, quota_direction: event.target.value as ServiceForm['quota_direction'] })}>
                <option value="">{systemDefaultBasisLabel(systemDefaultBasis, lang)}</option>
                <option value="total">{t(lang, 'basisBoth')}</option>
                <option value="in">{t(lang, 'basisDownload')}</option>
                <option value="out">{t(lang, 'basisUpload')}</option>
                <option value="inherit_customer">{t(lang, 'basisInheritCustomer')}</option>
                <option value="inherit_group">{t(lang, 'basisInheritServiceGroup')}</option>
              </select>
            </div>
            <p className="settings-meta">{t(lang, 'manualPendingNote')}</p>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setManualOpen(false)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="service-manual-submit" type="submit" className="btn-primary">
                {t(lang, 'manualService')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {editing && (
        <Modal title={`${t(lang, 'editService')}: ${editing.public_id}`} onClose={() => setEditing(null)} testId="service-edit-modal">
          <form
            data-testid="service-edit-form"
            onSubmit={(event) => { event.preventDefault(); saveEdit() }}
          >
            <div className="form-group">
              <label htmlFor="service-edit-package">{t(lang, 'package')}</label>
              <input id="service-edit-package" data-testid="service-edit-package"
                value={editForm.package} onChange={(event) => setEditForm({ ...editForm, package: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="service-edit-quota">{t(lang, 'quotaGb')}</label>
              <input id="service-edit-quota" data-testid="service-edit-quota"
                value={editForm.quotaGb} onChange={(event) => setEditForm({ ...editForm, quotaGb: event.target.value })}
                inputMode="numeric" required />
            </div>
            <div className="form-group">
              <label htmlFor="service-edit-customer">{t(lang, 'customer')}</label>
              <input id="service-edit-customer" data-testid="service-edit-customer"
                value={editForm.customer} disabled
                onChange={(event) => setEditForm({ ...editForm, customer: event.target.value })} />
            </div>
            <p className="settings-meta">{t(lang, 'customerReadOnly')}</p>
            <div className="form-group">
              <label htmlFor="service-edit-id">{t(lang, 'serviceId')}</label>
              <input id="service-edit-id" data-testid="service-edit-id" value={editing.public_id} disabled readOnly />
            </div>
            <div className="form-group">
              <label htmlFor="service-edit-interface">{t(lang, 'serviceInterface')}</label>
              <input id="service-edit-interface" data-testid="service-edit-interface"
                value={editForm.interface_on_device} onChange={(event) => setEditForm({ ...editForm, interface_on_device: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="service-edit-router">{t(lang, 'routerDevice')}</label>
              <select id="service-edit-router" data-testid="service-edit-router"
                value={editForm.router_device} onChange={(event) => setEditForm({ ...editForm, router_device: event.target.value })}>
                <option value="">{t(lang, 'selectDevice')}</option>
                {deviceOptions.map((d) => (
                  <option key={String(d.id)} value={d.hostname}>{d.hostname} ({d.role} · {d.address})</option>
                ))}
                {editForm.router_device !== '' && !deviceOptions.some((d) => d.hostname === editForm.router_device) && (
                  <option value={editForm.router_device}>{editForm.router_device} ({t(lang, 'savedValue')})</option>
                )}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="service-edit-shaped">{t(lang, 'shapedBandwidth')}</label>
              <input id="service-edit-shaped" data-testid="service-edit-shaped"
                value={editForm.shaped_bandwidth_mbps} onChange={(event) => setEditForm({ ...editForm, shaped_bandwidth_mbps: event.target.value })}
                inputMode="numeric" />
            </div>
            <div className="form-group">
              <label htmlFor="service-edit-iprange">{t(lang, 'ipRange')}</label>
              <input id="service-edit-iprange" data-testid="service-edit-iprange"
                value={editForm.ip_range} onChange={(event) => setEditForm({ ...editForm, ip_range: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="service-edit-iftype">{t(lang, 'interfaceType')}</label>
              <select id="service-edit-iftype" data-testid="service-edit-iftype"
                value={editForm.interface_type} onChange={(event) => setEditForm({ ...editForm, interface_type: event.target.value as ServiceForm['interface_type'] })}>
                <option value="port-channel">{t(lang, 'interfacePortChannel')}</option>
                <option value="vlan">{t(lang, 'interfaceVlan')}</option>
                <option value="ethernet">{t(lang, 'interfaceEthernet')}</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="service-edit-basis">{t(lang, 'trafficBasis')}</label>
              <select id="service-edit-basis" data-testid="service-edit-basis"
                value={editForm.quota_direction} onChange={(event) => setEditForm({ ...editForm, quota_direction: event.target.value as ServiceForm['quota_direction'] })}>
                <option value="">{systemDefaultBasisLabel(systemDefaultBasis, lang)}</option>
                <option value="total">{t(lang, 'basisBoth')}</option>
                <option value="in">{t(lang, 'basisDownload')}</option>
                <option value="out">{t(lang, 'basisUpload')}</option>
                <option value="inherit_customer">{t(lang, 'basisInheritCustomer')}</option>
                <option value="inherit_group">{t(lang, 'basisInheritServiceGroup')}</option>
              </select>
            </div>
            {editing.traffic_basis && (
              <p className="settings-meta" data-testid="service-edit-resolved-basis">
                {t(lang, 'resolvedBasis')}: {basisLabel(editing.traffic_basis.basis, lang)}
                {' '}({resolvedFromLabel(editing.traffic_basis.resolved_from, lang)})
              </p>
            )}
            <div className="form-group">
              <label htmlFor="service-edit-status">{t(lang, 'status')}</label>
              <select id="service-edit-status" data-testid="service-edit-status"
                value={editForm.status} onChange={(event) => setEditForm({ ...editForm, status: event.target.value })}>
                {ADMIN_SERVICE_STATUSES.map((value) => (
                  <option key={value} value={value}>{statusLabel(value, lang)}</option>
                ))}
                {!ADMIN_SERVICE_STATUSES.includes(editForm.status as typeof ADMIN_SERVICE_STATUSES[number]) && (
                  <option value={editForm.status} disabled>{statusLabel(editForm.status, lang)}</option>
                )}
              </select>
            </div>
            {editForm.status === 'seized' && (
              <div className="form-group">
                <label htmlFor="service-edit-seized-reason">{t(lang, 'seizedReason')}</label>
                <input id="service-edit-seized-reason" data-testid="service-edit-seized-reason"
                  value={editForm.seized_reason} onChange={(event) => setEditForm({ ...editForm, seized_reason: event.target.value })}
                  required />
              </div>
            )}
            {/* Remaining traffic (round 3, 2026-12-01): purchased, used
             * and remaining for the current period, plus the basis the
             * numbers were calculated on — the same numbers the WHMCS
             * module shows, from service_to_dict. Remaining is
             * purchased − used, never below zero. */}
            <div data-testid="service-remaining-block" className="glass-card">
              <h4 className="chart-title">{t(lang, 'remainingTraffic')}</h4>
              <dl className="details-list">
                <div><dt>{t(lang, 'purchased')}</dt><dd data-testid="service-remaining-purchased">{formatBytes(editing.monthly_quota_bytes, lang)}</dd></div>
                <div><dt>{t(lang, 'used')}</dt><dd data-testid="service-remaining-used">{formatBytes(editing.used_bytes ?? 0, lang)}</dd></div>
                <div><dt>{t(lang, 'remaining')}</dt><dd data-testid="service-remaining-value">{formatBytes(remainingBytesOf(editing), lang)}</dd></div>
                <div><dt>{t(lang, 'trafficBasis')}</dt><dd data-testid="service-remaining-basis">
                  {editing.traffic_basis
                    ? `${basisLabel(editing.traffic_basis.basis, lang)} (${resolvedFromLabel(editing.traffic_basis.resolved_from, lang)})`
                    : basisLabel('both', lang)}
                </dd></div>
                {editing.nfsen_consumption?.nfsen_source_name && (
                  <div><dt>{t(lang, 'nfsenReadVia')}</dt><dd data-testid="service-remaining-nfsen-source">
                    {editing.nfsen_consumption.nfsen_source_name}
                    {editing.nfsen_consumption.device_name ? ` (${editing.nfsen_consumption.device_name})` : ''}
                  </dd></div>
                )}
              </dl>
            </div>
            <p className="settings-meta">
              {t(lang, 'origin')}: {t(lang, serviceOrigin(editing) === 'manual' ? 'manualService' : 'whmcsService')}
            </p>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="service-edit-submit" type="submit" className="btn-primary">
                {t(lang, 'save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {assignFor && (
        <Modal title={`${t(lang, 'assignActionToService')}: ${assignFor.public_id}`} onClose={() => setAssignFor(null)} testId="service-assign-modal">
          <div className="form-group">
            <label htmlFor="service-assign-action">{t(lang, 'customerActions')}</label>
            <select id="service-assign-action" data-testid="service-assign-action" value={assignAction}
              onChange={(event) => setAssignAction(event.target.value)}>
              {(['notify', 'throttle', 'suspend', 'resume'] as const).map((action) => (
                <option key={action} value={action}>{actionLabel(action, lang)}</option>
              ))}
            </select>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={() => setAssignFor(null)}>{t(lang, 'cancel')}</button>
            <button data-testid="service-assign-submit" type="button" className="btn-primary"
              onClick={assignServiceAction}>{t(lang, 'assignAction')}</button>
          </div>
          {assignDone && <p data-testid="service-assign-done" className="success-message">{t(lang, 'assignmentCreated')}</p>}
        </Modal>
      )}
      {deleteTarget && (
        <ConfirmDialog
          title={t(lang, 'delete')}
          message={t(lang, 'confirmDeleteService')}
          confirmLabel={t(lang, 'delete')}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => deleteService(deleteTarget)}
        />
      )}
    </>
  )
}
