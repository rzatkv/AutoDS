import { apiDelete, apiPatch, apiPost } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatBytes, t } from '../i18n'
import { type ServiceItem } from '../mockData'
import { usedPercentOf } from '../mockData'
import { type CustomerRow } from './CustomersPage'
import { type BackendDeviceRow, normalizeDevice, type DeviceRow } from './DevicesPage'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'
import { Plus } from 'lucide-react'


type ServiceForm = {
  package: string; quotaGb: string; customer: string; status: string
  interface_on_device: string; router_device: string; shaped_bandwidth_mbps: string
  ip_range: string; interface_type: 'port-channel' | 'vlan' | 'ethernet'
}

function emptyForm(): ServiceForm {
  return {
    package: 'DS-MANUAL-32', quotaGb: '32', customer: '', status: 'active',
    interface_on_device: '', router_device: '', shaped_bandwidth_mbps: '',
    ip_range: '', interface_type: 'ethernet',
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
  }
}

/** The auto-generated service ID shape, shown read-only on create. */
function nextServiceIdPreview(): string {
  return `ADS-SRV-${new Date().getFullYear()}-NNNNNN`
}

/** 'manual' for admin-created services, 'whmcs' otherwise; the backend
 * may name the field `source` instead of `origin` — read both. */
export function serviceOrigin(service: ServiceItem): string {
  return service.origin ?? service.source ?? 'whmcs'
}

/** Normalize one service row: the demo mock returns {customer:
 * 'demo-customer-01', used_bytes, ...} while the real backend
 * (service_to_dict) returns {data:[{id: uuid, client_id, origin,
 * ...}]} with no customer name and no used_bytes — the list endpoint
 * carries neither. Accept both. */
type BackendServiceRow = {
  id?: number | string; public_id: string; status: string; package: string
  monthly_quota_bytes: number; customer?: string; client_id?: number | null
  used_bytes?: number; origin?: string; source?: string
  interface_on_device?: string; router_device?: string
  shaped_bandwidth_mbps?: number | null; ip_range?: string
  interface_type?: 'port-channel' | 'vlan' | 'ethernet'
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
    origin: backend.origin ?? (backend as ServiceItem).origin,
    source: (backend as ServiceItem).source,
    interface_on_device: backend.interface_on_device ?? (row as ServiceItem).interface_on_device,
    router_device: backend.router_device ?? (row as ServiceItem).router_device,
    shaped_bandwidth_mbps: backend.shaped_bandwidth_mbps ?? (row as ServiceItem).shaped_bandwidth_mbps,
    ip_range: backend.ip_range ?? (row as ServiceItem).ip_range,
    interface_type: backend.interface_type ?? (row as ServiceItem).interface_type,
    customer: backend.customer ?? (backend.client_id !== null && backend.client_id !== undefined
      ? `WHMCS #${backend.client_id}` : ''),
  }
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
    manualOpen ? '/devices' : '', { devices: [] },
  )
  const deviceOptions = (devicesQuery.data.devices ?? devicesQuery.data.data ?? []).map(normalizeDevice)
  const [notice, setNotice] = useState<string | null>(null)
  function openEdit(service: ServiceItem) {
    setEditForm(formOf(service))
    setEditing(service)
  }
  async function saveEdit() {
    if (!editing) return
    setNotice(null)
    try {
      // PATCH accepts package / monthly_quota_bytes (bytes, not GB) /
      // dates / profile / interfaces — customer and status are NOT
      // patchable fields. A status change goes through the lifecycle
      // endpoints instead.
      await apiPatch(`/services/${editing.id}`, {
        package: editForm.package,
        monthly_quota_bytes: Number(editForm.quotaGb) * 1024 ** 3,
        interface_on_device: editForm.interface_on_device,
        router_device: editForm.router_device,
        shaped_bandwidth_mbps: editForm.shaped_bandwidth_mbps ? Number(editForm.shaped_bandwidth_mbps) : null,
        ip_range: editForm.ip_range,
        interface_type: editForm.interface_type,
      })
      if (editForm.status !== editing.status) {
        await apiPost(`/services/${editing.id}/${editForm.status === 'suspended' ? 'suspend' : 'unsuspend'}`, {})
      }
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
                      <td>
                        <StatusPill
                          status={row.status}
                          label={t(lang, row.status === 'active' ? 'active' : row.status === 'pending' ? 'pending' : 'suspended')}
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
              <input id="service-edit-router" data-testid="service-edit-router"
                value={editForm.router_device} onChange={(event) => setEditForm({ ...editForm, router_device: event.target.value })} />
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
              <label htmlFor="service-edit-status">{t(lang, 'status')}</label>
              <select id="service-edit-status" data-testid="service-edit-status"
                value={editForm.status} onChange={(event) => setEditForm({ ...editForm, status: event.target.value })}>
                <option value="active">{t(lang, 'active')}</option>
                <option value="suspended">{t(lang, 'suspended')}</option>
                {editForm.status === 'pending' && <option value="pending" disabled>{t(lang, 'pending')}</option>}
              </select>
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
                <option key={action} value={action}>{action}</option>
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
