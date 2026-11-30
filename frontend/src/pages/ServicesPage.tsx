import { apiDelete, apiPatch, apiPost } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatBytes, t } from '../i18n'
import { type ServiceItem } from '../mockData'
import { usedPercentOf } from '../mockData'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'


type ServiceForm = { package: string; quotaGb: string; customer: string; status: string }

function emptyForm(): ServiceForm {
  return { package: 'DS-MANUAL-32', quotaGb: '32', customer: '', status: 'active' }
}

function formOf(service: ServiceItem): ServiceForm {
  return {
    package: service.package,
    quotaGb: String(Math.round(service.monthly_quota_bytes / 1024 ** 3)),
    customer: service.customer || '',
    status: service.status,
  }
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
  const [manualOpen, setManualOpen] = useState(false)
  const [manualForm, setManualForm] = useState<ServiceForm>(emptyForm())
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
      // id. The server generates the public_id + 30-day period and sets
      // status 'pending'; no WHMCS ids or dates are sent.
      const customer = manualForm.customer.trim()
      const response = await apiPost<{ service: ServiceItem } | ServiceItem>('/services', {
        package: manualForm.package,
        monthly_quota_gb: Number(manualForm.quotaGb),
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
                className="btn-primary">{t(lang, 'newService')}</button>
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
                      <td>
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
              <input id="service-manual-customer" data-testid="service-manual-customer"
                value={manualForm.customer} onChange={(event) => setManualForm({ ...manualForm, customer: event.target.value })} />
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
