import { apiDelete, apiPost, apiPut } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t, type Lang, type TranslationKey } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState, useCallback } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'

/** User-facing labels for action codes and device roles: the stored
 * code is never shown raw. Unknown codes fall back to the code
 * itself so a new backend value still renders. 'iLO' is a brand
 * (HPE iLO) and stays as-is in both languages. */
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
const ROLE_LABEL: Record<string, TranslationKey> = {
  router: 'roleRouter', switch: 'roleSwitch', firewall: 'roleFirewall', monitor: 'roleMonitor',
}
function roleLabel(value: unknown, lang: Lang): string {
  if (value === 'ilo') return 'iLO'
  if (typeof value !== 'string' || !value) return '—'
  const key = ROLE_LABEL[value]
  return key ? t(lang, key) : value
}


export type DeviceRow = {
  id: number | string; hostname: string; role: string; address: string; status: string
  mgmt_port?: number; nfsen_source_id?: string | null; nfsen_source_name?: string | null
  ssh_username?: string | null; credential_set?: boolean
}

export type ShellRow = {
  id: number; name: string; model: string; action: string; content: string; enabled: boolean
}

/** Normalize one device row: the canned layer returns the flat
 * {hostname, role, address, status} shape while the real backend
 * (GET /devices) returns {data:[{id: uuid, name, device_type,
 * mgmt_ip, is_active}]} — accept both. The id stays a UUID string
 * in real mode (shells/detail endpoints take the UUID). */
export type BackendDeviceRow = {
  id?: number | string; uuid?: string; name?: string; hostname?: string
  device_type?: string; role?: string; mgmt_ip?: string; address?: string
  is_active?: boolean; status?: string
  mgmt_port?: number; nfsen_source_id?: string | null
  nfsen_source_name?: string | null; ssh_username?: string | null
  credential_set?: boolean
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
    mgmt_port: backend.mgmt_port ?? 22,
    nfsen_source_id: backend.nfsen_source_id ?? null,
    nfsen_source_name: backend.nfsen_source_name ?? null,
    ssh_username: backend.ssh_username ?? null,
    credential_set: backend.credential_set,
  }
}

/** One NfSen server row for the device form's server dropdown: the
 * canned layer returns flat {id, name, collector} rows while the real
 * backend (GET /sources) returns {id: int, uuid, name, collector_host,
 * collector_port, ...} — accept both. The dropdown value is the UUID
 * (the canonical identity for device assignment); the integer id is
 * what the phase-3 source CRUD endpoints take. */
export type NfsenServerOption = { id: number | string; uuid?: string; name: string }
export function normalizeNfsenServer(row: {
  id: number | string; uuid?: string; name: string
}): NfsenServerOption {
  return { id: row.id, uuid: row.uuid, name: row.name }
}

/** Result of POST /devices/<id>/test-connection (or the ad-hoc
 * /devices/test-connection): the test itself always returns HTTP
 * 200 — `ok` carries the connection outcome, and `ssh_attempted`
 * says whether an SSH login was really tried (false in this backend:
 * no paramiko is installed, so the result is TCP reachability only
 * and must never be read as a verified SSH login). */
export type ConnectionTestResult = {
  ok: boolean; method: string; ssh_attempted: boolean; ssh_available: boolean
  tcp_reachable?: boolean; ssh_banner?: string | null; error?: string | null
  detail?: string | null; canned?: boolean
}

/** Normalize one shells payload: the canned layer returns {shells:[...]}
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

type DeviceForm = {
  hostname: string; role: string; address: string; status: string
  mgmt_port: string; ssh_username: string; ssh_password: string
  nfsen_source_id: string
}

/** Device roles addable from the panel (user, 2026-12-01): router,
 * switch, firewall, iLO and monitor — the role is picked from a
 * dropdown, never typed freehand. */
export const DEVICE_ROLES = ['router', 'switch', 'firewall', 'ilo', 'monitor'] as const

function emptyForm(): DeviceForm {
  return {
    hostname: '', role: 'router', address: '', status: 'active',
    mgmt_port: '22', ssh_username: '', ssh_password: '', nfsen_source_id: '',
  }
}

export function DevicesPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ devices?: DeviceRow[]; data?: BackendDeviceRow[] }>('/devices', { devices: [] })
  const devices = (data.devices ?? data.data ?? []).map(normalizeDevice)
  // Round 3: the NfSen servers list feeds the per-device server
  // dropdown (each device reads its traffic from its own server).
  const nfsenQuery = useLiveQuery<{
    nfsen_sources?: Array<{ id: number | string; uuid?: string; name: string }>
    servers?: Array<{ id: number | string; uuid?: string; name: string }>
  }>('/sources', { nfsen_sources: [] })
  const nfsenServers = (nfsenQuery.data.nfsen_sources ?? nfsenQuery.data.servers ?? []).map(normalizeNfsenServer)
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState<DeviceForm>(emptyForm())
  const [editing, setEditing] = useState<DeviceRow | null>(null)
  const [editForm, setEditForm] = useState<DeviceForm>(emptyForm())
  const [deleteTarget, setDeleteTarget] = useState<DeviceRow | null>(null)
  const [shellsFor, setShellsFor] = useState<DeviceRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // Connection-test results: per-form (create/edit) + per-row.
  const [createTest, setCreateTest] = useState<ConnectionTestResult | null>(null)
  const [createTesting, setCreateTesting] = useState(false)
  const [editTest, setEditTest] = useState<ConnectionTestResult | null>(null)
  const [editTesting, setEditTesting] = useState(false)
  const [rowTests, setRowTests] = useState<Record<string, ConnectionTestResult>>({})
  const [rowTesting, setRowTesting] = useState<Record<string, boolean>>({})
  // Typing-defect fix (live report 2026-12-01 ~11:20 Tehran): Modal's
  // mount effect depends on `onClose` and calls panel.focus() — an
  // inline `onClose={() => ...}` arrow is a NEW function on every
  // render, so each keystroke re-ran the effect and stole focus from
  // the input back to the modal panel (typing "fw-02" kept only
  // "f"). Every modal close on this page is a stable useCallback, so
  // the effect runs once on mount and typing keeps focus. (The same
  // inline-onClose pattern exists on other pages; the durable fix is
  // to make Modal's effect mount-only — flagged to the coordinator,
  // Modal.tsx is outside this worker's file list.)
  const closeCreate = useCallback(() => setCreateOpen(false), [])
  const closeEdit = useCallback(() => setEditing(null), [])
  const closeDelete = useCallback(() => setDeleteTarget(null), [])
  const closeShells = useCallback(() => setShellsFor(null), [])
  const closeDeleteShell = useCallback(() => setDeleteShell(null), [])
  async function testConnectionFor(deviceId: number | string | null, address: string, port: string): Promise<ConnectionTestResult> {
    // Saved device: the full test (stored credentials + SSH auth
    // attempt when a client library exists). Unsaved form: the ad-hoc
    // endpoint tests the typed host/port (TCP reachability only).
    if (deviceId === null || deviceId === undefined || deviceId === '') {
      const res = await apiPost<ConnectionTestResult>('/devices/test-connection', {
        mgmt_ip: address, mgmt_port: Number(port) || 22,
      })
      return res.data
    }
    const res = await apiPost<ConnectionTestResult>(`/devices/${deviceId}/test-connection`, {})
    return res.data
  }
  function testResultText(result: ConnectionTestResult): string {
    const base = result.detail
      || (result.ok ? t(lang, 'connectionOk') : t(lang, 'connectionFailed'))
    // TCP-only is not a verified SSH login — say so next to the result.
    const suffix = result.ok && !result.ssh_attempted ? ` — ${t(lang, 'connectionTcpOnly')}` : ''
    const cannedSuffix = result.canned ? ` (${t(lang, 'cannedOnly')})` : ''
    return `${base}${suffix}${cannedSuffix}`
  }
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
    // The password is NEVER prefilled (it is write-only server-side);
    // leaving it empty keeps the stored password.
    setEditForm({
      hostname: device.hostname, role: device.role, address: device.address,
      status: device.status, mgmt_port: String(device.mgmt_port ?? 22),
      ssh_username: device.ssh_username ?? '', ssh_password: '',
      nfsen_source_id: device.nfsen_source_id ? String(device.nfsen_source_id) : '',
    })
    setEditTest(null)
    setEditing(device)
  }
  async function runTestForRow(device: DeviceRow) {
    const key = String(device.id)
    setRowTesting((prev) => ({ ...prev, [key]: true }))
    try {
      const result = await testConnectionFor(device.id, device.address, String(device.mgmt_port ?? 22))
      setRowTests((prev) => ({ ...prev, [key]: result }))
    } catch (err) {
      setRowTests((prev) => ({
        ...prev,
        [key]: {
          ok: false, method: 'tcp', ssh_attempted: false, ssh_available: false,
          error: err instanceof Error ? err.message : String(err),
        },
      }))
    } finally {
      setRowTesting((prev) => ({ ...prev, [key]: false }))
    }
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
            onClick={() => { setCreateForm(emptyForm()); setCreateTest(null); setCreateOpen(true) }}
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
                    <th scope="col" className="actions-cell"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {devices.map((device) => (
                    <tr key={device.id} onClick={() => openEdit(device)} className="table-row-clickable">
                      <td>{device.hostname}</td>
                      <td>{roleLabel(device.role, lang)}</td>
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
                        <button type="button" data-testid={`device-test-${device.id}`}
                          disabled={rowTesting[String(device.id)]}
                          onClick={(event) => { event.stopPropagation(); runTestForRow(device) }}
                          className="btn-ghost btn-compact">{rowTesting[String(device.id)] ? t(lang, 'testingConnection') : t(lang, 'testConnection')}</button>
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
              {Object.entries(rowTests).map(([key, result]) => (
                <p key={key} data-testid={`device-test-result-${key}`} role="status"
                  className={result.ok ? 'success-message' : 'error-message'}>
                  {testResultText(result)}
                </p>
              ))}
            </div>
          )
        )}
      </div>
      {createOpen && (
        <Modal title={t(lang, 'newDevice')} onClose={closeCreate} testId="device-create-modal">
          <form data-testid="device-create-form"
            onSubmit={(event) => {
              event.preventDefault()
              run(async () => {
                // The backend has one device-create endpoint (the router
                // create serializer): name + mgmt_ip + mgmt_port + role +
                // is_active + SSH username/password (stored encrypted)
                // + the NfSen server this device reads from.
                await apiPost('/devices/create', {
                  name: createForm.hostname, mgmt_ip: createForm.address,
                  mgmt_port: Number(createForm.mgmt_port) || 22,
                  role: createForm.role, is_active: createForm.status === 'active',
                  ssh_username: createForm.ssh_username || undefined,
                  ssh_password: createForm.ssh_password || undefined,
                  nfsen_source_id: createForm.nfsen_source_id || undefined,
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
                  <option key={role} value={role}>{roleLabel(role, lang)}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="device-create-address">{t(lang, 'address')}</label>
              <input id="device-create-address" data-testid="device-create-address"
                value={createForm.address} onChange={(event) => setCreateForm({ ...createForm, address: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-create-port">{t(lang, 'mgmtPort')}</label>
              <input id="device-create-port" data-testid="device-create-port"
                value={createForm.mgmt_port} onChange={(event) => setCreateForm({ ...createForm, mgmt_port: event.target.value })} inputMode="numeric" required />
            </div>
            <div className="form-group">
              <label htmlFor="device-create-ssh-username">{t(lang, 'sshUsername')}</label>
              <input id="device-create-ssh-username" data-testid="device-create-ssh-username" autoComplete="off"
                value={createForm.ssh_username} onChange={(event) => setCreateForm({ ...createForm, ssh_username: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="device-create-ssh-password">{t(lang, 'sshPassword')}</label>
              <input id="device-create-ssh-password" data-testid="device-create-ssh-password" type="password" autoComplete="new-password"
                value={createForm.ssh_password} onChange={(event) => setCreateForm({ ...createForm, ssh_password: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="device-create-nfsen-source">{t(lang, 'nfsenServer')}</label>
              <select id="device-create-nfsen-source" data-testid="device-create-nfsen-source"
                value={createForm.nfsen_source_id} onChange={(event) => setCreateForm({ ...createForm, nfsen_source_id: event.target.value })}>
                <option value="">{t(lang, 'noNfsenServer')}</option>
                {nfsenServers.map((server) => (
                  <option key={server.id} value={server.uuid ?? server.id}>{server.name}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <button type="button" data-testid="device-create-test" className="btn-ghost"
                disabled={createTesting || !createForm.address}
                onClick={async () => {
                  setCreateTesting(true)
                  setCreateTest(null)
                  try {
                    setCreateTest(await testConnectionFor(null, createForm.address, createForm.mgmt_port))
                  } catch (err) {
                    setCreateTest({
                      ok: false, method: 'tcp', ssh_attempted: false, ssh_available: false,
                      error: err instanceof Error ? err.message : String(err),
                    })
                  } finally {
                    setCreateTesting(false)
                  }
                }}>
                {createTesting ? t(lang, 'testingConnection') : t(lang, 'testConnection')}
              </button>
              {createTest && (
                <p data-testid="device-create-test-result" role="status"
                  className={createTest.ok ? 'success-message' : 'error-message'}>
                  {testResultText(createTest)}
                </p>
              )}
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
              <button type="button" className="btn-ghost" onClick={closeCreate}>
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
        <Modal title={`${t(lang, 'editDevice')}: ${editing.hostname}`} onClose={closeEdit} testId="device-edit-modal">
          <form data-testid="device-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              run(async () => {
                // DeviceUpdateSerializer: name / mgmt_ip / mgmt_port /
                // role / is_active + SSH username/password (empty
                // password keeps the stored one) + NfSen server
                // (null clears the assignment).
                await apiPut(`/devices/${editing.id}`, {
                  name: editForm.hostname, mgmt_ip: editForm.address,
                  mgmt_port: Number(editForm.mgmt_port) || 22,
                  role: editForm.role, is_active: editForm.status === 'active',
                  ssh_username: editForm.ssh_username || undefined,
                  ssh_password: editForm.ssh_password || undefined,
                  nfsen_source_id: editForm.nfsen_source_id || null,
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
                  <option key={role} value={role}>{roleLabel(role, lang)}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="device-edit-address">{t(lang, 'address')}</label>
              <input id="device-edit-address" data-testid="device-edit-address"
                value={editForm.address} onChange={(event) => setEditForm({ ...editForm, address: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-edit-port">{t(lang, 'mgmtPort')}</label>
              <input id="device-edit-port" data-testid="device-edit-port"
                value={editForm.mgmt_port} onChange={(event) => setEditForm({ ...editForm, mgmt_port: event.target.value })} inputMode="numeric" required />
            </div>
            <div className="form-group">
              <label htmlFor="device-edit-ssh-username">{t(lang, 'sshUsername')}</label>
              <input id="device-edit-ssh-username" data-testid="device-edit-ssh-username" autoComplete="off"
                value={editForm.ssh_username} onChange={(event) => setEditForm({ ...editForm, ssh_username: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="device-edit-ssh-password">{t(lang, 'sshPassword')}</label>
              <input id="device-edit-ssh-password" data-testid="device-edit-ssh-password" type="password" autoComplete="new-password"
                value={editForm.ssh_password} onChange={(event) => setEditForm({ ...editForm, ssh_password: event.target.value })} />
              <p className="settings-meta">{t(lang, 'sshPasswordHint')}</p>
            </div>
            <div className="form-group">
              <label htmlFor="device-edit-nfsen-source">{t(lang, 'nfsenServer')}</label>
              <select id="device-edit-nfsen-source" data-testid="device-edit-nfsen-source"
                value={editForm.nfsen_source_id} onChange={(event) => setEditForm({ ...editForm, nfsen_source_id: event.target.value })}>
                <option value="">{t(lang, 'noNfsenServer')}</option>
                {nfsenServers.map((server) => (
                  <option key={server.id} value={server.uuid ?? server.id}>{server.name}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <button type="button" data-testid="device-edit-test" className="btn-ghost"
                disabled={editTesting}
                onClick={async () => {
                  setEditTesting(true)
                  setEditTest(null)
                  try {
                    setEditTest(await testConnectionFor(editing.id, editForm.address, editForm.mgmt_port))
                  } catch (err) {
                    setEditTest({
                      ok: false, method: 'tcp', ssh_attempted: false, ssh_available: false,
                      error: err instanceof Error ? err.message : String(err),
                    })
                  } finally {
                    setEditTesting(false)
                  }
                }}>
                {editTesting ? t(lang, 'testingConnection') : t(lang, 'testConnection')}
              </button>
              {editTest && (
                <p data-testid="device-edit-test-result" role="status"
                  className={editTest.ok ? 'success-message' : 'error-message'}>
                  {testResultText(editTest)}
                </p>
              )}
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
              <button type="button" className="btn-ghost" onClick={closeEdit}>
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
          onCancel={closeDelete}
          onConfirm={() => run(async () => {
            await apiDelete(`/devices/${deleteTarget.id}`)
            setDeleteTarget(null)
          }, t(lang, 'deviceDeleted'))}
        />
      )}
      {shellsFor && (
        <Modal title={`${t(lang, 'shells')}: ${shellsFor.hostname}`} onClose={closeShells} testId="device-shells-modal">
          <LoadState loading={shells.loading} error={shells.error} onRetry={shells.retry} />
          {!shells.loading && !shells.error && (
            shellsList.length === 0 ? (
              <EmptyState testId="device-shells-empty" label={t(lang, 'noShells')} />
            ) : (
              <ul data-testid="device-shells-list" className="stat-list">
                {shellsList.map((shell) => (
                  <li key={shell.id} className="stat-row">
                    <span>{shell.name} · {actionLabel(shell.action, lang)}</span>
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
                    <span>{row.name} · {actionLabel(row.action, lang)}</span>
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
                    <option key={a} value={a}>{actionLabel(a, lang)}</option>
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
              onCancel={closeDeleteShell}
              onConfirm={() => removeShell(deleteShell)}
            />
          )}
        </Modal>
      )}
    </>
  )
}
