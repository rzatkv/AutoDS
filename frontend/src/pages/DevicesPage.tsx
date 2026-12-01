import { apiDelete, apiPost, apiPut } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'


export type DeviceRow = {
  id: number | string; hostname: string; role: string; address: string; status: string
}

export type ShellRow = {
  id: number; name: string; model: string; action: string; content: string; enabled: boolean
}

/** Normalize one device row: the demo mock returns the flat
 * {hostname, role, address, status} shape while the real backend
 * (GET /devices) returns {data:[{id: uuid, name, device_type,
 * mgmt_ip, is_active}]} — accept both. The id stays a UUID string
 * in real mode (shells/detail endpoints take the UUID). */
export type BackendDeviceRow = {
  id?: number | string; uuid?: string; name?: string; hostname?: string
  device_type?: string; role?: string; mgmt_ip?: string; address?: string
  is_active?: boolean; status?: string
}
export function normalizeDevice(row: DeviceRow | BackendDeviceRow): DeviceRow {
  const backend = row as BackendDeviceRow
  if (backend.hostname !== undefined && backend.role !== undefined) return row as DeviceRow
  return {
    id: backend.id ?? backend.uuid ?? 0,
    hostname: backend.name ?? backend.hostname ?? '',
    // The role is the device's category (router/switch/firewall/...);
    // device_type is the OS family ('cisco_ios') — prefer role, fall
    // back to device_type for rows that predate the role column.
    role: backend.role ?? backend.device_type ?? '',
    address: backend.mgmt_ip ?? backend.address ?? '',
    status: backend.is_active === undefined ? (backend.status ?? 'active') : (backend.is_active ? 'active' : 'suspended'),
  }
}

/** Normalize one shells payload: the demo mock returns {shells:[...]}
 * with full content, while the real backend (GET /devices/<id>/shells
 * and /nfsen-sources/<id>/shells) returns
 * {templates:[{name, device_type, device_model, action, purpose,
 * is_active}]} — the shell text itself lives in template versions and
 * is not part of this endpoint, so backend rows carry empty content. */
export type BackendShellRow = {
  id: number; name: string; device_type?: string; device_model?: string
  action: string; purpose?: string; is_active?: boolean
}
export function normalizeShells(data: { shells?: ShellRow[]; templates?: BackendShellRow[] }): ShellRow[] {
  if (data.shells !== undefined) return data.shells
  return (data.templates ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    model: row.device_model ?? row.device_type ?? '',
    action: row.action,
    content: '',
    enabled: row.is_active ?? true,
  }))
}

/** Render one shell in the content preview: backend rows have no body
 * on this endpoint, so show just the header line for them. */
export function shellPreview(shell: ShellRow): string {
  return shell.content ? `# ${shell.name} (${shell.action})\n${shell.content}` : `# ${shell.name} (${shell.action})`
}

type DeviceForm = { hostname: string; role: string; address: string; status: string }

/** Device roles addable from the panel (user, 2026-12-01): router,
 * switch, firewall, iLO and monitor — the role is picked from a
 * dropdown, never typed freehand. */
export const DEVICE_ROLES = ['router', 'switch', 'firewall', 'ilo', 'monitor'] as const

function emptyForm(): DeviceForm {
  return { hostname: '', role: 'router', address: '', status: 'active' }
}

export function DevicesPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ devices?: DeviceRow[]; data?: BackendDeviceRow[] }>('/devices', { devices: [] })
  const devices = (data.devices ?? data.data ?? []).map(normalizeDevice)
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState<DeviceForm>(emptyForm())
  const [editing, setEditing] = useState<DeviceRow | null>(null)
  const [editForm, setEditForm] = useState<DeviceForm>(emptyForm())
  const [deleteTarget, setDeleteTarget] = useState<DeviceRow | null>(null)
  const [shellsFor, setShellsFor] = useState<DeviceRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // Per-device action shells (widgets round): view / edit / delete /
  // add a shell per action per device — CRUD /devices/<id>/action-shells.
  type ActionShellRow = { id: number; device_id: number; action: string; name: string; content: string; enabled: boolean }
  const actionShells = useLiveQuery<{ shells: ActionShellRow[] }>(
    shellsFor === null ? '' : `/devices/${shellsFor.id}/action-shells`, { shells: [] },
  )
  const [shellFormOpen, setShellFormOpen] = useState(false)
  const [editingShell, setEditingShell] = useState<ActionShellRow | null>(null)
  const [shellForm, setShellForm] = useState({ action: 'notify', name: '', content: '' })
  const [deleteShell, setDeleteShell] = useState<ActionShellRow | null>(null)
  async function saveShell() {
    if (!shellsFor) return
    try {
      if (editingShell) {
        await apiPut(`/devices/${shellsFor.id}/action-shells/${editingShell.id}`, shellForm)
        setNotice(t(lang, 'shellUpdated'))
      } else {
        await apiPost(`/devices/${shellsFor.id}/action-shells`, shellForm)
        setNotice(t(lang, 'shellCreated'))
      }
      setShellFormOpen(false)
      actionShells.retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function removeShell(row: ActionShellRow) {
    if (!shellsFor) return
    try {
      await apiDelete(`/devices/${shellsFor.id}/action-shells/${row.id}`)
      setNotice(t(lang, 'shellDeleted'))
      setDeleteShell(null)
      actionShells.retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  const shells = useLiveQuery<{ shells?: ShellRow[]; templates?: BackendShellRow[] }>(
    shellsFor === null ? '' : `/devices/${shellsFor.id}/shells`, { shells: [] },
  )
  const shellsList = normalizeShells(shells.data)
  function openEdit(device: DeviceRow) {
    setEditForm({ hostname: device.hostname, role: device.role, address: device.address, status: device.status })
    setEditing(device)
  }
  async function run(action: () => Promise<unknown>, okMessage?: string) {
    setNotice(null)
    try {
      await action()
      if (okMessage) setNotice(okMessage)
      retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'devices')} />
      <div className="col-span-full">
        <div className="toolbar">
          <button data-testid="device-create" type="button"
            onClick={() => { setCreateForm(emptyForm()); setCreateOpen(true) }}
            className="btn-primary"><Plus size={16} aria-hidden="true" />{t(lang, 'newDevice')}</button>
        </div>
        {notice && <p data-testid="device-notice" className="success-message">{notice}</p>}
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          devices.length === 0 ? (
            <EmptyState testId="devices-table-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="devices-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'hostname')}</th>
                    <th scope="col">{t(lang, 'role')}</th>
                    <th scope="col">{t(lang, 'address')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {devices.map((device) => (
                    <tr key={device.id} onClick={() => openEdit(device)} className="table-row-clickable">
                      <td>{device.hostname}</td>
                      <td>{device.role}</td>
                      <td className="key-cell">{device.address}</td>
                      <td>
                        <StatusPill
                          status={device.status}
                          label={t(lang, device.status === 'active' ? 'active' : 'suspended')}
                        />
                      </td>
                      <td className="actions-cell">
                        <button type="button" data-testid={`device-edit-${device.id}`}
                          onClick={(event) => { event.stopPropagation(); openEdit(device) }}
                          className="btn-ghost btn-compact"><Pencil size={16} aria-hidden="true" />{t(lang, 'edit')}</button>
                        <button type="button" data-testid={`device-shells-${device.id}`}
                          onClick={(event) => { event.stopPropagation(); setShellsFor(device) }}
                          className="btn-ghost btn-compact">{t(lang, 'shells')}</button>
                        <button type="button" data-testid={`device-delete-${device.id}`}
                          onClick={(event) => { event.stopPropagation(); setDeleteTarget(device) }}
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
      {createOpen && (
        <Modal title={t(lang, 'newDevice')} onClose={() => setCreateOpen(false)} testId="device-create-modal">
          <form data-testid="device-create-form"
            onSubmit={(event) => {
              event.preventDefault()
              run(async () => {
                // The backend has one device-create endpoint (the router
                // create serializer): name + mgmt_ip + role + is_active.
                await apiPost('/devices/create', {
                  name: createForm.hostname, mgmt_ip: createForm.address,
                  role: createForm.role, is_active: createForm.status === 'active',
                })
                setCreateOpen(false)
              }, t(lang, 'deviceCreated'))
            }}>
            <div className="form-group">
              <label htmlFor="device-create-hostname">{t(lang, 'hostname')}</label>
              <input id="device-create-hostname" data-testid="device-create-hostname"
                value={createForm.hostname} onChange={(event) => setCreateForm({ ...createForm, hostname: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-create-role">{t(lang, 'role')}</label>
              <select id="device-create-role" data-testid="device-create-role"
                value={createForm.role} onChange={(event) => setCreateForm({ ...createForm, role: event.target.value })} required>
                {DEVICE_ROLES.map((role) => (
                  <option key={role} value={role}>{role}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="device-create-address">{t(lang, 'address')}</label>
              <input id="device-create-address" data-testid="device-create-address"
                value={createForm.address} onChange={(event) => setCreateForm({ ...createForm, address: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-create-status">{t(lang, 'status')}</label>
              <select id="device-create-status" data-testid="device-create-status"
                value={createForm.status} onChange={(event) => setCreateForm({ ...createForm, status: event.target.value })}>
                <option value="active">{t(lang, 'active')}</option>
                <option value="suspended">{t(lang, 'suspended')}</option>
              </select>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setCreateOpen(false)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="device-create-submit" type="submit" className="btn-primary">
                {t(lang, 'newDevice')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {editing && (
        <Modal title={`${t(lang, 'editDevice')}: ${editing.hostname}`} onClose={() => setEditing(null)} testId="device-edit-modal">
          <form data-testid="device-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              run(async () => {
                // DeviceUpdateSerializer: name / mgmt_ip / role /
                // is_active (at least one field; PUT and PATCH both work).
                await apiPut(`/devices/${editing.id}`, {
                  name: editForm.hostname, mgmt_ip: editForm.address,
                  role: editForm.role, is_active: editForm.status === 'active',
                })
                setEditing(null)
              }, t(lang, 'deviceUpdated'))
            }}>
            <div className="form-group">
              <label htmlFor="device-edit-hostname">{t(lang, 'hostname')}</label>
              <input id="device-edit-hostname" data-testid="device-edit-hostname"
                value={editForm.hostname} onChange={(event) => setEditForm({ ...editForm, hostname: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-edit-role">{t(lang, 'role')}</label>
              <select id="device-edit-role" data-testid="device-edit-role"
                value={editForm.role} onChange={(event) => setEditForm({ ...editForm, role: event.target.value })} required>
                {!(DEVICE_ROLES as readonly string[]).includes(editForm.role) && editForm.role !== '' && (
                  <option value={editForm.role}>{editForm.role}</option>
                )}
                {DEVICE_ROLES.map((role) => (
                  <option key={role} value={role}>{role}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="device-edit-address">{t(lang, 'address')}</label>
              <input id="device-edit-address" data-testid="device-edit-address"
                value={editForm.address} onChange={(event) => setEditForm({ ...editForm, address: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-edit-status">{t(lang, 'status')}</label>
              <select id="device-edit-status" data-testid="device-edit-status"
                value={editForm.status} onChange={(event) => setEditForm({ ...editForm, status: event.target.value })}>
                <option value="active">{t(lang, 'active')}</option>
                <option value="suspended">{t(lang, 'suspended')}</option>
              </select>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="device-edit-submit" type="submit" className="btn-primary">
                {t(lang, 'save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleteTarget && (
        <ConfirmDialog
          title={t(lang, 'delete')}
          message={t(lang, 'confirmDeleteDevice')}
          confirmLabel={t(lang, 'delete')}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => run(async () => {
            await apiDelete(`/devices/${deleteTarget.id}`)
            setDeleteTarget(null)
          }, t(lang, 'deviceDeleted'))}
        />
      )}
      {shellsFor && (
        <Modal title={`${t(lang, 'shells')}: ${shellsFor.hostname}`} onClose={() => setShellsFor(null)} testId="device-shells-modal">
          <LoadState loading={shells.loading} error={shells.error} onRetry={shells.retry} />
          {!shells.loading && !shells.error && (
            shellsList.length === 0 ? (
              <EmptyState testId="device-shells-empty" label={t(lang, 'noShells')} />
            ) : (
              <ul data-testid="device-shells-list" className="stat-list">
                {shellsList.map((shell) => (
                  <li key={shell.id} className="stat-row">
                    <span>{shell.name} · {shell.action}</span>
                    <span className="key-cell">{shell.model}</span>
                  </li>
                ))}
              </ul>
            )
          )}
          {shellsList.length > 0 && (
            <pre data-testid="device-shells-content" className="code-block">
              {shellsList.map(shellPreview).join('\n\n')}
            </pre>
          )}
          <h4 className="chart-title">{t(lang, 'actionShells')}</h4>
          <LoadState loading={actionShells.loading} error={actionShells.error} onRetry={actionShells.retry} />
          {!actionShells.loading && !actionShells.error && (
            actionShells.data.shells.length === 0 ? (
              <EmptyState testId="device-action-shells-empty" label={t(lang, 'noActionShells')} />
            ) : (
              <ul data-testid="device-action-shells-list" className="stat-list">
                {actionShells.data.shells.map((row) => (
                  <li key={row.id} className="stat-row">
                    <span>{row.name} · {row.action}</span>
                    <span>
                      <button type="button" data-testid={`action-shell-edit-${row.id}`}
                        onClick={() => { setEditingShell(row); setShellForm({ action: row.action, name: row.name, content: row.content }); setShellFormOpen(true) }}
                        className="btn-ghost btn-compact"><Pencil size={16} aria-hidden="true" />{t(lang, 'edit')}</button>
                      <button type="button" data-testid={`action-shell-delete-${row.id}`}
                        onClick={() => setDeleteShell(row)}
                        className="btn-ghost btn-compact"><Trash2 size={16} aria-hidden="true" />{t(lang, 'delete')}</button>
                    </span>
                  </li>
                ))}
              </ul>
            )
          )}
          <div className="toolbar">
            <button type="button" data-testid="action-shell-add"
              onClick={() => { setEditingShell(null); setShellForm({ action: 'notify', name: '', content: '' }); setShellFormOpen(true) }}
              className="btn-primary"><Plus size={16} aria-hidden="true" />{t(lang, 'addShell')}</button>
          </div>
          {shellFormOpen && (
            <form data-testid="action-shell-form"
              onSubmit={(event) => { event.preventDefault(); saveShell() }}>
              <div className="form-group">
                <label htmlFor="action-shell-action">{t(lang, 'shellAction')}</label>
                <select id="action-shell-action" data-testid="action-shell-action" value={shellForm.action}
                  onChange={(event) => setShellForm({ ...shellForm, action: event.target.value })}>
                  {(['notify', 'throttle', 'suspend', 'resume'] as const).map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label htmlFor="action-shell-name">{t(lang, 'shellName')}</label>
                <input id="action-shell-name" data-testid="action-shell-name" value={shellForm.name}
                  onChange={(event) => setShellForm({ ...shellForm, name: event.target.value })} required />
              </div>
              <div className="form-group">
                <label htmlFor="action-shell-content">{t(lang, 'shellContent')}</label>
                <textarea id="action-shell-content" data-testid="action-shell-content" value={shellForm.content}
                  onChange={(event) => setShellForm({ ...shellForm, content: event.target.value })} rows={4} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn-ghost" onClick={() => setShellFormOpen(false)}>{t(lang, 'cancel')}</button>
                <button data-testid="action-shell-submit" type="submit" className="btn-primary">{t(lang, 'save')}</button>
              </div>
            </form>
          )}
          {deleteShell && (
            <ConfirmDialog
              title={t(lang, 'delete')}
              message={t(lang, 'confirmDeleteShell')}
              confirmLabel={t(lang, 'delete')}
              onCancel={() => setDeleteShell(null)}
              onConfirm={() => removeShell(deleteShell)}
            />
          )}
        </Modal>
      )}
    </>
  )
}
