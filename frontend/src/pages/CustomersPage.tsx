import { apiDelete, apiPost, apiPut } from '../api'
import { DatePicker } from '../components/DatePicker'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatBytes, formatDateInSystem, t, type Lang, type TranslationKey } from '../i18n'
import type { TrafficBasisResolved } from '../mockData'
import { EmptyState, LoadState, PageIntro } from './shared'
import { basisLabel, resolvedFromLabel } from './ServicesPage'
import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'

export type CustomerRow = {
  id: number; whmcs_client_id: number; whmcs_user_id: number; display_name: string
  full_name: string; email: string; mobile: string; status: string
  service_count: number; total_quota_bytes: number; used_bytes: number
  used_percent: number; created_at: string
  /** Birth date (date-picker follow-up, 2026-12-03): Gregorian ISO
   * 'YYYY-MM-DD' or null — stored on the customer's individual
   * profile (backend), displayed per the admin's calendar system. */
  birth_date?: string | null
  /** Traffic basis (round 3, 2026-12-01): the customer's own setting —
   * download / upload / both / inherit from the customer group. */
  traffic_basis?: 'download' | 'upload' | 'both' | 'inherit_group'
}

type CustomerForm = { full_name: string; email: string; mobile: string; birth_date: string; whmcs_user_id: string; status: string; traffic_basis: 'download' | 'upload' | 'both' | 'inherit_group' }

function emptyForm(): CustomerForm {
  return { full_name: '', email: '', mobile: '', birth_date: '', whmcs_user_id: '', status: 'active', traffic_basis: 'both' }
}

function formOf(customer: CustomerRow): CustomerForm {
  return {
    full_name: customer.full_name || customer.display_name,
    email: customer.email, mobile: customer.mobile || '',
    birth_date: customer.birth_date ?? '',
    whmcs_user_id: String(customer.whmcs_user_id ?? customer.whmcs_client_id ?? ''),
    status: customer.status,
    traffic_basis: customer.traffic_basis ?? 'both',
  }
}

const ACTION_OPTIONS = ['notify', 'throttle', 'suspend', 'resume'] as const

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

/** Customers (widgets round): manual add/edit, delete via a portaled
 * popup confirmation, full search + table filters, and per-user action
 * assignment (POST /customers/<id>/actions). */
export function CustomersPage() {
  const { lang, calendarSystem } = useApp()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const params = new URLSearchParams()
  if (search.trim()) params.set('q', search.trim())
  if (statusFilter) params.set('status', statusFilter)
  const query = params.toString()
  const { data, loading, error, retry } = useLiveQuery<{ customers: CustomerRow[] }>(
    `/customers${query ? `?${query}` : ''}`, { customers: [] },
  )
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const detail = useLiveQuery<{
    customer: (CustomerRow & {
      services: Array<{
        public_id: string; package: string; status: string
        monthly_quota_bytes: number; used_bytes: number; used_percent: number
        service_group: string | null
        traffic_basis?: TrafficBasisResolved
      }>
    }) | null
  }>(selectedId === null ? '' : `/customers/${selectedId}`, { customer: null })
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<CustomerRow | null>(null)
  const [form, setForm] = useState<CustomerForm>(emptyForm())
  const [deleteTarget, setDeleteTarget] = useState<CustomerRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [assignFor, setAssignFor] = useState<CustomerRow | null>(null)
  const [assignAction, setAssignAction] = useState<string>('notify')
  const [assignDone, setAssignDone] = useState(false)
  function openCreate() {
    setEditing(null)
    setForm(emptyForm())
    setFormOpen(true)
  }
  function openEdit(customer: CustomerRow) {
    setEditing(customer)
    setForm(formOf(customer))
    setFormOpen(true)
  }
  async function save() {
    setNotice(null)
    try {
      const body = {
        full_name: form.full_name, email: form.email, mobile: form.mobile,
        // Date-picker follow-up (2026-12-03): Gregorian ISO, like
        // every other picker field; null when empty — on update an
        // explicit null clears the stored date, on create null means
        // "none" (see _set_customer_birth_date on the backend).
        birth_date: form.birth_date || null,
        whmcs_user_id: form.whmcs_user_id ? Number(form.whmcs_user_id) : undefined,
        status: form.status,
        traffic_basis: form.traffic_basis,
      }
      if (editing) {
        await apiPut(`/customers/${editing.id}`, body)
        setNotice(t(lang, 'customerUpdated'))
      } else {
        await apiPost('/customers', body)
        setNotice(t(lang, 'customerCreated'))
      }
      setFormOpen(false)
      retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function remove(customer: CustomerRow) {
    setNotice(null)
    try {
      await apiDelete(`/customers/${customer.id}`)
      setNotice(t(lang, 'customerDeleted'))
      setDeleteTarget(null)
      retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function assign() {
    if (!assignFor) return
    setAssignDone(false)
    try {
      await apiPost(`/customers/${assignFor.id}/actions`, { action: assignAction })
      setAssignDone(true)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'customers')} note={t(lang, 'whmcsSource')} />
      <div className="col-span-full">
        <div className="toolbar">
          <input id="customer-search" data-testid="customer-search" value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t(lang, 'search')} className="search-input" />
          <select data-testid="customer-filter-status" value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            aria-label={t(lang, 'filterStatus')}>
            <option value="">{t(lang, 'all')}</option>
            <option value="active">{t(lang, 'active')}</option>
            <option value="suspended">{t(lang, 'suspended')}</option>
          </select>
          <button data-testid="customer-create" type="button" onClick={openCreate}
            className="btn-primary"><Plus size={16} aria-hidden="true" />{t(lang, 'addCustomer')}</button>
        </div>
        {notice && <p data-testid="customer-notice" className="success-message">{notice}</p>}
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          data.customers.length === 0 ? (
            <EmptyState testId="customers-table-empty" label={t(lang, 'noCustomers')} />
          ) : (
            <div className="table-wrap">
              <table data-testid="customers-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'fullName')}</th>
                    <th scope="col">{t(lang, 'email')}</th>
                    <th scope="col">{t(lang, 'mobile')}</th>
                    <th scope="col">{t(lang, 'birthDate')}</th>
                    <th scope="col">{t(lang, 'whmcsUserId')}</th>
                    <th scope="col">{t(lang, 'serviceCount')}</th>
                    <th scope="col">{t(lang, 'used')}</th>
                    <th scope="col">{t(lang, 'usedPercent')}</th>
                    <th scope="col">{t(lang, 'trafficBasis')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {data.customers.map((customer) => (
                    <tr key={customer.id} onClick={() => setSelectedId(customer.id)} className="table-row-clickable">
                      <td>{customer.full_name || customer.display_name}</td>
                      <td className="key-cell">{customer.email}</td>
                      <td className="key-cell">{customer.mobile || '—'}</td>
                      <td className="nowrap">{formatDateInSystem(customer.birth_date ?? '', calendarSystem, lang)}</td>
                      <td>{customer.whmcs_user_id ?? customer.whmcs_client_id}</td>
                      <td>{customer.service_count}</td>
                      <td className="nowrap">{formatBytes(customer.used_bytes, lang)}</td>
                      <td>{customer.used_percent}%</td>
                      <td data-testid={`customer-basis-${customer.id}`}>
                        {customer.traffic_basis === 'inherit_group'
                          ? t(lang, 'basisInheritCustomerGroup')
                          : basisLabel(customer.traffic_basis ?? 'both', lang)}
                      </td>
                      <td>
                        <StatusPill
                          status={customer.status === 'active' ? 'active' : 'suspended'}
                          label={t(lang, customer.status === 'active' ? 'active' : 'suspended')}
                        />
                      </td>
                      <td className="actions-cell">
                        <button type="button" data-testid={`customer-edit-${customer.id}`}
                          onClick={(event) => { event.stopPropagation(); openEdit(customer) }}
                          className="btn-ghost btn-compact"><Pencil size={16} aria-hidden="true" />{t(lang, 'edit')}</button>
                        <button type="button" data-testid={`customer-assign-${customer.id}`}
                          onClick={(event) => { event.stopPropagation(); setAssignFor(customer); setAssignDone(false) }}
                          className="btn-ghost btn-compact">{t(lang, 'assignAction')}</button>
                        <button type="button" data-testid={`customer-delete-${customer.id}`}
                          onClick={(event) => { event.stopPropagation(); setDeleteTarget(customer) }}
                          className="btn-ghost btn-compact"><Trash2 size={16} aria-hidden="true" />{t(lang, 'delete')}</button>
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
        <Modal title={detail.data.customer.full_name || detail.data.customer.display_name}
          onClose={() => setSelectedId(null)} testId="customer-detail-modal">
          <LoadState loading={detail.loading} error={detail.error} onRetry={detail.retry} />
          {!detail.loading && !detail.error && (
            detail.data.customer.services.length === 0 ? (
              <EmptyState testId="customer-services-empty" />
            ) : (
            <div className="table-wrap">
              <table data-testid="customer-services-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'service')}</th>
                    <th scope="col">{t(lang, 'package')}</th>
                    <th scope="col">{t(lang, 'quota')}</th>
                    <th scope="col">{t(lang, 'used')}</th>
                    <th scope="col">{t(lang, 'usedPercent')}</th>
                    <th scope="col">{t(lang, 'trafficBasis')}</th>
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
                      <td title={service.traffic_basis ? resolvedFromLabel(service.traffic_basis.resolved_from, lang) : undefined}>
                        {service.traffic_basis ? basisLabel(service.traffic_basis.basis, lang) : '—'}
                      </td>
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
            )
          )}
        </Modal>
      )}
      {formOpen && (
        <Modal title={t(lang, editing ? 'editCustomer' : 'addCustomer')}
          onClose={() => setFormOpen(false)} testId="customer-form-modal">
          <form data-testid="customer-form"
            onSubmit={(event) => { event.preventDefault(); save() }}>
            <div className="form-group">
              <label htmlFor="customer-form-name">{t(lang, 'fullName')}</label>
              <input id="customer-form-name" data-testid="customer-form-name" value={form.full_name}
                onChange={(event) => setForm({ ...form, full_name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="customer-form-email">{t(lang, 'email')}</label>
              <input id="customer-form-email" data-testid="customer-form-email" type="email" value={form.email}
                onChange={(event) => setForm({ ...form, email: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="customer-form-mobile">{t(lang, 'mobile')}</label>
              <input id="customer-form-mobile" data-testid="customer-form-mobile" value={form.mobile}
                onChange={(event) => setForm({ ...form, mobile: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="customer-form-birth-date">{t(lang, 'birthDate')}</label>
              <DatePicker id="customer-form-birth-date" testId="customer-form-birth-date"
                value={form.birth_date} onChange={(iso) => setForm({ ...form, birth_date: iso })}
                lang={lang} initialSystem={calendarSystem} ariaLabel={t(lang, 'birthDate')} />
            </div>
            <div className="form-group">
              <label htmlFor="customer-form-whmcs">{t(lang, 'whmcsUserId')}</label>
              <input id="customer-form-whmcs" data-testid="customer-form-whmcs" value={form.whmcs_user_id}
                onChange={(event) => setForm({ ...form, whmcs_user_id: event.target.value })}
                inputMode="numeric" />
            </div>
            <div className="form-group">
              <label htmlFor="customer-form-status">{t(lang, 'status')}</label>
              <select id="customer-form-status" data-testid="customer-form-status" value={form.status}
                onChange={(event) => setForm({ ...form, status: event.target.value })}>
                <option value="active">{t(lang, 'active')}</option>
                <option value="suspended">{t(lang, 'suspended')}</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="customer-form-basis">{t(lang, 'trafficBasis')}</label>
              <select id="customer-form-basis" data-testid="customer-form-basis" value={form.traffic_basis}
                onChange={(event) => setForm({ ...form, traffic_basis: event.target.value as CustomerForm['traffic_basis'] })}>
                <option value="both">{t(lang, 'basisBoth')}</option>
                <option value="download">{t(lang, 'basisDownload')}</option>
                <option value="upload">{t(lang, 'basisUpload')}</option>
                <option value="inherit_group">{t(lang, 'basisInheritCustomerGroup')}</option>
              </select>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setFormOpen(false)}>{t(lang, 'cancel')}</button>
              <button data-testid="customer-form-submit" type="submit" className="btn-primary">{t(lang, 'save')}</button>
            </div>
          </form>
        </Modal>
      )}
      {deleteTarget && (
        <ConfirmDialog
          title={t(lang, 'delete')}
          message={t(lang, 'confirmDeleteCustomer')}
          confirmLabel={t(lang, 'delete')}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => remove(deleteTarget)}
        />
      )}
      {assignFor && (
        <Modal title={`${t(lang, 'assignActionToCustomer')}: ${assignFor.full_name || assignFor.display_name}`}
          onClose={() => setAssignFor(null)} testId="customer-assign-modal">
          <div className="form-group">
            <label htmlFor="customer-assign-action">{t(lang, 'customerActions')}</label>
            <select id="customer-assign-action" data-testid="customer-assign-action" value={assignAction}
              onChange={(event) => setAssignAction(event.target.value)}>
              {ACTION_OPTIONS.map((action) => (
                <option key={action} value={action}>{actionLabel(action, lang)}</option>
              ))}
            </select>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={() => setAssignFor(null)}>{t(lang, 'cancel')}</button>
            <button data-testid="customer-assign-submit" type="button" className="btn-primary"
              onClick={assign}>{t(lang, 'assignAction')}</button>
          </div>
          {assignDone && <p data-testid="customer-assign-done" className="success-message">{t(lang, 'assignmentCreated')}</p>}
        </Modal>
      )}
    </>
  )
}
