import { apiDelete, apiPatch, apiPost, apiPut } from '../api'
import { isCannedDataMode } from '../config'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatBytes, formatDateTimeInSystem, t } from '../i18n'
import { type CalendarSystem } from '../calendar'
import { EmptyState, LoadState, PageIntro } from './shared'
import { normalizeDevice, type BackendDeviceRow, type DeviceRow } from './DevicesPage'
import { useState, type FormEvent } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'


/**
 * NfSen servers section (round 3, user 2026-12-01) — this page
 * REPLACES the old Resources ("منابع") / sources view: one table of
 * the NfSen servers, with name, host, port, status and last pull.
 * Each device is assigned one of these servers in the device form
 * (DevicesPage); each service's consumption follows from that
 * (service -> device -> that device's NfSen server).
 *
 * The old routers section is gone — routers are devices and live on
 * the Devices page. The old per-source traffic column is gone too:
 * it was canned-derived; consumption now resolves through the device
 * (see services_services.service_nfsen_consumption) and the
 * ServicesPage column is integration work owned elsewhere.
 *
 * Honesty: there is NO real nfdump/nfcapd read path here — the pull
 * is simulated in the canned build and the page says so (cannedOnly
 * note + nfsenCannedNote). `last_pull_at` is the stored puller timestamp when
 * one exists, else derived from the newest traffic_raw_usage row for
 * the source (marked as derived), else "never pulled".
 */

type ServerRow = {
  id: number | string; uuid?: string; name: string; flow_version: string
  is_active: boolean; collector_host: string; collector_port: number
  data_root?: string
  last_pull_at?: string | null; last_pull_derived?: boolean
}

/** Normalize one server row: the canned layer returns {collector:
 * 'host:port', last_pull_at} while the real backend (GET /sources)
 * returns {collector_host, collector_port, last_pull_at,
 * last_pull_derived} — accept both. */
type BackendServerRow = {
  id: number | string; uuid?: string; name: string; flow_version: string
  is_active: boolean; collector?: string; collector_host?: string
  collector_port?: number; data_root?: string; last_pull_at?: string | null
  last_pull_derived?: boolean
}
export function normalizeNfsenServerRow(row: ServerRow | BackendServerRow): ServerRow {
  const backend = row as BackendServerRow
  if (backend.collector_host !== undefined || backend.collector !== undefined) {
    let host = backend.collector_host ?? ''
    let port = backend.collector_port ?? 2055
    if (backend.collector !== undefined && backend.collector_host === undefined) {
      const at = backend.collector.lastIndexOf(':')
      if (at >= 0) {
        host = backend.collector.slice(0, at)
        const parsed = Number(backend.collector.slice(at + 1))
        port = Number.isFinite(parsed) ? parsed : 2055
      } else {
        host = backend.collector
      }
    }
    return {
      id: backend.id,
      uuid: backend.uuid,
      name: backend.name,
      flow_version: backend.flow_version,
      is_active: backend.is_active,
      collector_host: host,
      collector_port: port,
      data_root: backend.data_root,
      last_pull_at: backend.last_pull_at ?? null,
      last_pull_derived: backend.last_pull_derived ?? false,
    }
  }
  return row as ServerRow
}

/** Split a 'host:port' collector string (the single form field) into
 * the backend's separate collector_host / collector_port fields. */
function splitCollector(value: string): { host: string; port: number } {
  const at = value.lastIndexOf(':')
  if (at < 0) return { host: value.trim(), port: 2055 }
  const port = Number(value.slice(at + 1))
  return { host: value.slice(0, at).trim(), port: Number.isFinite(port) ? port : 2055 }
}

type ServerForm = { name: string; flow_version: string; collector: string; data_root: string; ssh_username: string; ssh_password: string }

/** Result of POST /nfsen-sources/<id>/test-connection: the test ran
 * for real over SSH; `ok` carries the outcome and `checks` the
 * per-step results. In the canned build the canned layer answers with
 * mock: true and no real server is contacted. */
export type NfsenConnectionTestResult = {
  ok: boolean; method?: string; host?: string; port?: number
  ssh_attempted?: boolean; ssh_available?: boolean; tcp_reachable?: boolean
  ssh_banner?: string | null; mock?: boolean
  checks?: Array<{ name: string; ok: boolean; detail: string }>
  error?: string | null; detail?: string | null
}

/** Result of POST /nfsen-sources/<id>/test-pull: a REAL pull that
 * writes real usage rows (not a dry run); `reports` is one entry per
 * service that reads from this source. */
export type NfsenCollectTestResult = {
  ok: boolean; services?: number; succeeded?: number; failed?: number
  flows?: number; bytes_total?: number; mock?: boolean
  reports?: Array<{
    service?: string | null; device?: string | null; ok: boolean
    flows?: number; bytes_in?: number; bytes_out?: number
    buckets_written?: number; error?: string | null
    warnings?: string[]
  }>
  error?: string | null; detail?: string | null
}

/** Backend check names from test_nfsen_source_connection, in
 * display order, mapped to their i18n labels. */
const CHECK_LABEL_KEYS: Record<string, 'checkNfsenSshCredentials' | 'checkTcpConnect' | 'checkSshBanner' | 'checkSshAuth' | 'checkNfdumpInstalled' | 'checkNfcapdData'> = {
  nfsen_ssh_credentials: 'checkNfsenSshCredentials',
  tcp_connect: 'checkTcpConnect',
  ssh_banner: 'checkSshBanner',
  ssh_auth: 'checkSshAuth',
  nfdump_installed: 'checkNfdumpInstalled',
  nfcapd_data_present: 'checkNfcapdData',
}

/** Flow versions the panel supports (backend FLOW_VERSIONS in
 * api_serializers_phase3.py — v9, ipfix, v5 — and the DB enum). The
 * form offers exactly these; the backend rejects anything else. */
const FLOW_VERSION_OPTIONS = ['v9', 'v5', 'ipfix'] as const

/** Default nfcapd data directory for the add form and for edit
 * prefill when the server row carries no data_root (canned rows). */
const DEFAULT_DATA_ROOT = '/var/cache/nfsen'

/** Client-side validation, mirroring NfsenCreateSerializer /
 * NfsenUpdateSerializer (backend/api_serializers_phase3.py): the
 * name regex rejects Persian names with a 400 and data_root must be
 * an absolute path. Checked in the modal before any POST so a bad
 * value fails fast here instead of closing the modal and surfacing
 * only as small inline text under the table (user, 2026-12-08). The
 * messages live here, not in i18n.ts, so this fix touches only
 * NfsenPage.tsx. */
const SOURCE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/
const SOURCE_NAME_ERROR_TEXT: Record<'fa' | 'en', string> = {
  fa: 'نام منبع باید ۲ تا ۶۴ نویسه باشد، با حرف یا عدد انگلیسی شروع شود و فقط شامل حروف و اعداد انگلیسی، خط تیره (-) ، زیرخط (_) و نقطه (.) باشد.',
  en: 'Source name must be 2–64 characters, start with a Latin letter or digit, and contain only Latin letters, digits, hyphens (-), underscores (_) and dots (.).',
}
const DATA_ROOT_ERROR_TEXT: Record<'fa' | 'en', string> = {
  fa: 'مسیر داده باید مطلق باشد و با «/» شروع شود.',
  en: 'Data root must be an absolute path starting with "/".',
}
function validationErrorText(lang: string, texts: Record<'fa' | 'en', string>): string {
  return lang === 'en' ? texts.en : texts.fa
}

/** SSH credentials on the NfSen page (user, 2026-12-08): a source
 * without SSH access cannot connect or collect, so the Add modal
 * requires an SSH username + password and the Edit modal lets the
 * user set new ones. Labels come from i18n.ts (the same keys the
 * Devices page uses); the validation messages live here, not in
 * i18n.ts, so this change touches only NfsenPage.tsx. */
const SSH_USERNAME_REQUIRED_TEXT: Record<'fa' | 'en', string> = {
  fa: 'نام کاربری SSH الزامی است.',
  en: 'SSH username is required.',
}
const SSH_PASSWORD_REQUIRED_TEXT: Record<'fa' | 'en', string> = {
  fa: 'گذرواژه SSH الزامی است.',
  en: 'SSH password is required.',
}
const SSH_HOST_NOT_IP_TEXT: Record<'fa' | 'en', string> = {
  fa: 'برای ذخیره اطلاعات SSH، آدرس سرور باید یک آدرس IP باشد، نه نام میزبان.',
  en: 'To store SSH credentials, the server address must be an IP address, not a hostname.',
}

/** The device API stores mgmt_ip as a real IP (the backend rejects
 * anything else with a 400), so SSH credentials can only be stored
 * for an IP host — a hostname collector has no device to attach
 * them to. Checked before submit so the failure is a clear Persian
 * message instead of a create-then-rollback round trip. */
function isIpAddress(value: string): boolean {
  const v4 = value.split('.')
  if (v4.length === 4 && v4.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return true
  // IPv6: at least two colon-separated hex groups (a permissive
  // check — the 'host:port' form cannot carry a bare IPv6 address,
  // so this only needs to recognise one, not parse it fully).
  if (value.includes(':') && /^[0-9A-Fa-f:]+$/.test(value) && value.split(':').length >= 2) return true
  return false
}

/** The created source from a create response, in either shape: the
 * canned layer returns {status, source} while the real backend
 * returns the flat _nfsen_out object (id, no uuid). Both carry the
 * integer id the rollback delete needs. */
function createdSourceFrom(data: unknown): { id: number | string; name: string } {
  const body = data as { source?: { id: number | string; name: string }; id?: number | string; name?: string }
  if (body.source) return body.source
  return { id: body.id ?? '', name: body.name ?? '' }
}

/** Last-pull time in the admin's calendar system (this used a bare
 * Intl toLocaleString before — Jalali only incidentally in the fa UI,
 * never the admin's setting). */
function formatLastPull(value: string | null | undefined, lang: string, system: CalendarSystem): string {
  if (!value) return t(lang as 'fa' | 'en', 'neverPulled')
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return t(lang as 'fa' | 'en', 'neverPulled')
  return formatDateTimeInSystem(value, system, lang as 'fa' | 'en')
}

export function NfsenPage() {
  const { lang, calendarSystem, navigate } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{
    nfsen_sources: Array<ServerRow | BackendServerRow>
    servers?: Array<ServerRow | BackendServerRow>
    routers?: unknown[]
  }>('/sources', { nfsen_sources: [] })
  const servers = (data.nfsen_sources ?? data.servers ?? []).map(normalizeNfsenServerRow)
  // The devices list feeds the SSH fields: the edit modal prefills
  // the username from the device whose mgmt_ip equals the source
  // host, and the credentials step creates-or-updates that device
  // (the same /devices endpoints as DevicesPage). Auxiliary only —
  // the page's table and loading state come from /sources above.
  const devicesQuery = useLiveQuery<{ devices?: DeviceRow[]; data?: BackendDeviceRow[] }>('/devices', { devices: [] })
  const devices = (devicesQuery.data.devices ?? devicesQuery.data.data ?? []).map(normalizeDevice)
  const [notice, setNotice] = useState<string | null>(null)
  const [created, setCreated] = useState(false)
  const [disabledSource, setDisabledSource] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [disableOpen, setDisableOpen] = useState(false)
  const [name, setName] = useState('')
  const [flowVersion, setFlowVersion] = useState('v9')
  const [collector, setCollector] = useState('')
  const [dataRoot, setDataRoot] = useState(DEFAULT_DATA_ROOT)
  const [addSubmitError, setAddSubmitError] = useState<string | null>(null)
  const [addNameError, setAddNameError] = useState(false)
  const [addDataRootError, setAddDataRootError] = useState(false)
  const [addSubmitting, setAddSubmitting] = useState(false)
  const [sshUsername, setSshUsername] = useState('')
  const [sshPassword, setSshPassword] = useState('')
  const [addSshUsernameError, setAddSshUsernameError] = useState(false)
  const [addSshPasswordError, setAddSshPasswordError] = useState(false)
  const [addSshHostError, setAddSshHostError] = useState(false)
  const [editDataRootError, setEditDataRootError] = useState(false)
  const [editSshUsernameError, setEditSshUsernameError] = useState(false)
  const [editSshHostError, setEditSshHostError] = useState(false)
  const [editSubmitError, setEditSubmitError] = useState<string | null>(null)
  const [editSubmitting, setEditSubmitting] = useState(false)
  const [editingServer, setEditingServer] = useState<ServerRow | null>(null)
  const [serverForm, setServerForm] = useState<ServerForm>({ name: '', flow_version: 'v9', collector: '', data_root: DEFAULT_DATA_ROOT, ssh_username: '', ssh_password: '' })
  const [deleteServer, setDeleteServer] = useState<ServerRow | null>(null)
  async function run(action: () => Promise<unknown>) {
    setNotice(null)
    try {
      await action()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  // Test popups (user, 2026-12-07): the connection test and the
  // collect test show their result in a popup, never as inline text
  // under the table. A failed request still opens the popup with the
  // error — the failure is the result.
  const [testConn, setTestConn] = useState<{ server: ServerRow; result: NfsenConnectionTestResult } | null>(null)
  const [testPull, setTestPull] = useState<{ server: ServerRow; result: NfsenCollectTestResult } | null>(null)
  const [testingConnId, setTestingConnId] = useState<string | null>(null)
  const [testingPullId, setTestingPullId] = useState<string | null>(null)
  async function runServerTest(server: ServerRow, kind: 'connection' | 'collect') {
    if (kind === 'connection') {
      setTestingConnId(String(server.id))
      try {
        const result = (await apiPost<NfsenConnectionTestResult>(`/nfsen-sources/${server.id}/test-connection`, {})).data
        setTestConn({ server, result })
      } catch (err) {
        setTestConn({ server, result: { ok: false, error: err instanceof Error ? err.message : String(err) } })
      } finally {
        setTestingConnId(null)
      }
    } else {
      setTestingPullId(String(server.id))
      try {
        const result = (await apiPost<NfsenCollectTestResult>(`/nfsen-sources/${server.id}/test-pull`, {})).data
        setTestPull({ server, result })
        // A real pull writes real rows — refresh last-pull times.
        retry()
      } catch (err) {
        setTestPull({ server, result: { ok: false, error: err instanceof Error ? err.message : String(err) } })
      } finally {
        setTestingPullId(null)
      }
    }
  }
  /** The device for an NfSen server's host: the one whose mgmt_ip
   * equals the collector host. The backend stores mgmt_ip as an IP,
   * so a hostname host matches nothing here. */
  function findDeviceByHost(host: string): DeviceRow | undefined {
    const wanted = host.trim()
    return devices.find((device) => device.address.trim() === wanted)
  }

  /** Store SSH credentials for a source's host, reusing the Devices
   * page's device endpoints (POST /devices/create, PUT
   * /devices/<id>) — no new backend endpoint. A matching device is
   * updated in place (its own name/role/port kept, exactly the
   * payload shape the Devices page edit sends); a missing device is
   * created with the source name — the device-create name regex
   * accepts every valid source name — role 'monitor', and mgmt_port
   * 22, the SSH port (not the NetFlow collector port).
   * nfsen_source_id is NOT sent: the backend never exposes a source
   * uuid to the panel (_nfsen_out has no uuid) and the device
   * serializer requires a UUID there, so an integer id would 400.
   * The password is write-only and never appears in any response. */
  async function storeSourceCredentials(source: { id: number | string; name: string }, host: string, username: string, password: string) {
    const device = findDeviceByHost(host)
    if (device) {
      await apiPut(`/devices/${device.id}`, {
        name: device.hostname, mgmt_ip: device.address,
        mgmt_port: device.mgmt_port ?? 22,
        role: device.role, is_active: device.status === 'active',
        ssh_username: username, ssh_password: password,
      })
    } else {
      await apiPost('/devices/create', {
        name: source.name, mgmt_ip: host, mgmt_port: 22,
        role: 'monitor', is_active: true,
        ssh_username: username, ssh_password: password,
      })
    }
  }
  function closeAddModal() {
    setAddOpen(false)
    setAddSubmitError(null)
    setAddNameError(false)
    setAddDataRootError(false)
    setAddSshUsernameError(false)
    setAddSshPasswordError(false)
    setAddSshHostError(false)
  }
  function closeEditModal() {
    setEditingServer(null)
    setEditDataRootError(false)
    setEditSshUsernameError(false)
    setEditSshHostError(false)
    setEditSubmitError(null)
  }
  // Add-source submit (user, 2026-12-08): the modal used to close
  // immediately and a failed create surfaced only as small inline
  // text under the table, so a failure looked like nothing happened.
  // The modal now stays open until the POST resolves; on failure the
  // exact backend error shows inside the modal and the values are
  // kept so the user can correct them. The SSH credentials are
  // required here (a source without SSH access cannot connect or
  // collect) and are stored on the device for the source host right
  // after the source is created.
  async function submitAdd(event: FormEvent) {
    event.preventDefault()
    setCreated(false)
    const { host, port } = splitCollector(collector)
    const nameInvalid = !SOURCE_NAME_PATTERN.test(name)
    const dataRootInvalid = !dataRoot.startsWith('/')
    const sshUsernameInvalid = sshUsername.trim() === ''
    const sshPasswordInvalid = sshPassword === ''
    const sshHostInvalid = !isIpAddress(host)
    setAddNameError(nameInvalid)
    setAddDataRootError(dataRootInvalid)
    setAddSshUsernameError(sshUsernameInvalid)
    setAddSshPasswordError(sshPasswordInvalid)
    setAddSshHostError(sshHostInvalid)
    setAddSubmitError(null)
    if (nameInvalid || dataRootInvalid || sshUsernameInvalid || sshPasswordInvalid || sshHostInvalid) return
    setAddSubmitting(true)
    try {
      // NfsenCreateSerializer takes collector_host /
      // collector_port separately and requires data_root.
      const res = await apiPost('/nfsen-sources/create', {
        name, flow_version: flowVersion,
        collector_host: host, collector_port: port, data_root: dataRoot,
      })
      const createdSource = createdSourceFrom(res.data)
      // If the credentials step fails, roll the just-created source
      // back (delete it) so a retry is a clean create — never a
      // duplicate source or a source left without SSH access — and
      // the exact error stays visible in the modal.
      try {
        await storeSourceCredentials(createdSource, host, sshUsername.trim(), sshPassword)
      } catch (credErr) {
        try {
          await apiDelete(`/nfsen-sources/${createdSource.id}/delete`)
        } catch {
          // Best effort only: the credentials error below is the
          // one the user must see and fix.
        }
        throw credErr
      }
      setCreated(true)
      closeAddModal()
      retry()
      devicesQuery.retry()
    } catch (err) {
      setAddSubmitError(err instanceof Error ? err.message : String(err))
    } finally {
      setAddSubmitting(false)
    }
  }
  // Edit-source submit: the edit form had no data-root field at all,
  // so a wrong path could only be fixed by delete + re-create; it
  // now has the field, with the same absolute-path rule as create
  // (NfsenUpdateSerializer validates it the same way). A new
  // password means new credentials (the username is required with
  // it); a blank password keeps the stored credentials untouched —
  // no credentials call at all. Like the add modal, the edit modal
  // stays open until the PATCH resolves and any failure shows its
  // exact error inside the modal.
  async function submitEdit(event: FormEvent) {
    event.preventDefault()
    if (!editingServer) return
    setNotice(null)
    const { host, port } = splitCollector(serverForm.collector)
    const dataRootInvalid = !serverForm.data_root.startsWith('/')
    const sshUsernameInvalid = serverForm.ssh_password !== '' && serverForm.ssh_username.trim() === ''
    const sshHostInvalid = serverForm.ssh_password !== '' && !isIpAddress(host)
    setEditDataRootError(dataRootInvalid)
    setEditSshUsernameError(sshUsernameInvalid)
    setEditSshHostError(sshHostInvalid)
    setEditSubmitError(null)
    if (dataRootInvalid || sshUsernameInvalid || sshHostInvalid) return
    setEditSubmitting(true)
    try {
      // PATCH /nfsen-sources/<id>/update (partial serializer).
      await apiPatch(`/nfsen-sources/${editingServer.id}/update`, {
        name: serverForm.name, flow_version: serverForm.flow_version,
        collector_host: host, collector_port: port, data_root: serverForm.data_root,
      })
      if (serverForm.ssh_password !== '') {
        await storeSourceCredentials(
          { id: editingServer.id, name: serverForm.name },
          host, serverForm.ssh_username.trim(), serverForm.ssh_password,
        )
      }
      closeEditModal()
      setNotice(t(lang, 'sourceUpdated'))
      retry()
      devicesQuery.retry()
    } catch (err) {
      setEditSubmitError(err instanceof Error ? err.message : String(err))
    } finally {
      setEditSubmitting(false)
    }
  }
  function openServerEdit(server: ServerRow) {
    // The password is NEVER prefilled (it is write-only
    // server-side); leaving it empty keeps the stored password.
    // The username comes from the device for this host, when one
    // exists. (If the collector host is changed in the form, the
    // credentials step at submit matches the NEW host — the
    // prefilled username then belongs to the old host's device.)
    const device = findDeviceByHost(server.collector_host)
    setServerForm({
      name: server.name, flow_version: server.flow_version,
      collector: `${server.collector_host}:${server.collector_port}`,
      data_root: server.data_root ?? DEFAULT_DATA_ROOT,
      ssh_username: device?.ssh_username ?? '',
      ssh_password: '',
    })
    setEditDataRootError(false)
    setEditSshUsernameError(false)
    setEditSshHostError(false)
    setEditSubmitError(null)
    setEditingServer(server)
  }
  return (
    <>
      <PageIntro title={t(lang, 'nfsenServers')} note={isCannedDataMode() ? t(lang, 'cannedOnly') : undefined} />
      <div className="col-span-full">
        {isCannedDataMode() && (
          <p className="settings-meta">{t(lang, 'nfsenCannedNote')}</p>
        )}
        <div className="toolbar">
          <button data-testid="nfsen-consumed-link" type="button" className="btn-ghost"
            onClick={() => navigate('consumed-traffic')}>
            {t(lang, 'consumedTraffic')}
          </button>
        </div>
      </div>
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          servers.length === 0 ? (
            <EmptyState testId="nfsen-table-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="nfsen-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'name')}</th>
                    <th scope="col">{t(lang, 'hostAddress')}</th>
                    <th scope="col">{t(lang, 'mgmtPort')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col">{t(lang, 'lastPull')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {servers.map((server) => (
                    <tr key={server.id} onClick={() => openServerEdit(server)} className="table-row-clickable">
                      <td>{server.name}</td>
                      <td className="key-cell">{server.collector_host}</td>
                      <td className="key-cell">{server.collector_port}</td>
                      <td>
                        <StatusPill
                          status={server.is_active ? 'active' : 'suspended'}
                          label={t(lang, server.is_active ? 'active' : 'suspended')}
                        />
                      </td>
                      <td className="nowrap">
                        {formatLastPull(server.last_pull_at, lang, calendarSystem)}
                        {server.last_pull_at && server.last_pull_derived && (
                          <span className="settings-meta"> · {t(lang, 'lastPullDerived')}</span>
                        )}
                      </td>
                      <td className="actions-cell">
                        <button type="button" data-testid={`source-test-connection-${server.id}`}
                          onClick={(event) => { event.stopPropagation(); void runServerTest(server, 'connection') }}
                          disabled={testingConnId === String(server.id)}
                          className="btn-ghost btn-compact">
                          {testingConnId === String(server.id) ? t(lang, 'testingConnection') : t(lang, 'testConnection')}
                        </button>
                        <button type="button" data-testid={`source-test-collect-${server.id}`}
                          onClick={(event) => { event.stopPropagation(); void runServerTest(server, 'collect') }}
                          disabled={testingPullId === String(server.id)}
                          className="btn-ghost btn-compact">
                          {testingPullId === String(server.id) ? t(lang, 'testingCollect') : t(lang, 'testCollect')}
                        </button>
                        <button type="button" data-testid={`source-edit-${server.id}`}
                          onClick={(event) => { event.stopPropagation(); openServerEdit(server) }}
                          className="btn-ghost btn-compact"><Pencil size={16} aria-hidden="true" />{t(lang, 'edit')}</button>
                        <button type="button" data-testid={`source-delete-${server.id}`}
                          onClick={(event) => { event.stopPropagation(); setDeleteServer(server) }}
                          className="btn-ghost btn-compact"><Trash2 size={16} aria-hidden="true" />{t(lang, 'delete')}</button>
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
            className="btn-primary"><Plus size={16} aria-hidden="true" />{t(lang, 'add')}</button>
          <button data-testid="nfsen-disable" type="button" onClick={() => setDisableOpen(true)}
            disabled={servers.length === 0}
            className="btn-ghost">{t(lang, 'disable')}</button>
        </div>
        {created && <p data-testid="nfsen-created" className="success-message">{t(lang, 'sourceCreated')}</p>}
        {disabledSource && <p data-testid="nfsen-disabled" className="success-message">{t(lang, 'disabledDone')}</p>}
        {notice && <p data-testid="nfsen-error" role="alert" className="error-message">{t(lang, 'loadError')}: {notice}</p>}
      </div>
      {addOpen && (
        <Modal title={t(lang, 'addSource')} onClose={closeAddModal} testId="nfsen-add-modal">
          <form
            data-testid="nfsen-add-form"
            onSubmit={submitAdd}
          >
            <div className="form-group">
              <label htmlFor="nfsen-add-name">{t(lang, 'sourceName')}</label>
              <input id="nfsen-add-name" data-testid="nfsen-add-name" value={name}
                onChange={(event) => setName(event.target.value)} required />
              {addNameError && (
                <p data-testid="nfsen-add-name-error" role="alert" className="error-message">{validationErrorText(lang, SOURCE_NAME_ERROR_TEXT)}</p>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="nfsen-add-flow">{t(lang, 'flowVersion')}</label>
              <select id="nfsen-add-flow" data-testid="nfsen-add-flow" value={flowVersion}
                onChange={(event) => setFlowVersion(event.target.value)} required>
                {FLOW_VERSION_OPTIONS.map((version) => (
                  <option key={version} value={version}>{version}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="nfsen-add-server-address">{t(lang, 'serverAddress')}</label>
              <input id="nfsen-add-server-address" data-testid="nfsen-add-server-address" value={collector}
                onChange={(event) => setCollector(event.target.value)} placeholder="127.0.0.1:2055" required />
              {addSshHostError && (
                <p data-testid="nfsen-add-ssh-host-error" role="alert" className="error-message">{validationErrorText(lang, SSH_HOST_NOT_IP_TEXT)}</p>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="nfsen-add-data-root">{t(lang, 'dataRoot')}</label>
              <input id="nfsen-add-data-root" data-testid="nfsen-add-data-root" value={dataRoot}
                onChange={(event) => setDataRoot(event.target.value)} required />
              {addDataRootError && (
                <p data-testid="nfsen-add-data-root-error" role="alert" className="error-message">{validationErrorText(lang, DATA_ROOT_ERROR_TEXT)}</p>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="nfsen-add-ssh-username">{t(lang, 'sshUsername')}</label>
              <input id="nfsen-add-ssh-username" data-testid="nfsen-add-ssh-username" autoComplete="off"
                value={sshUsername} onChange={(event) => setSshUsername(event.target.value)} />
              {addSshUsernameError && (
                <p data-testid="nfsen-add-ssh-username-error" role="alert" className="error-message">{validationErrorText(lang, SSH_USERNAME_REQUIRED_TEXT)}</p>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="nfsen-add-ssh-password">{t(lang, 'sshPassword')}</label>
              <input id="nfsen-add-ssh-password" data-testid="nfsen-add-ssh-password" type="password" autoComplete="new-password"
                value={sshPassword} onChange={(event) => setSshPassword(event.target.value)} />
              {addSshPasswordError && (
                <p data-testid="nfsen-add-ssh-password-error" role="alert" className="error-message">{validationErrorText(lang, SSH_PASSWORD_REQUIRED_TEXT)}</p>
              )}
            </div>
            {addSubmitError && (
              <p data-testid="nfsen-add-submit-error" role="alert" className="error-message">{addSubmitError}</p>
            )}
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={closeAddModal}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="nfsen-add-submit" type="submit" className="btn-primary" disabled={addSubmitting}>
                {t(lang, 'createSource')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {editingServer && (
        <Modal title={`${t(lang, 'editSource')}: ${editingServer.name}`} onClose={closeEditModal} testId="source-edit-modal">
          <form data-testid="source-edit-form"
            onSubmit={submitEdit}>
            <div className="form-group">
              <label htmlFor="source-edit-name">{t(lang, 'sourceName')}</label>
              <input id="source-edit-name" data-testid="source-edit-name"
                value={serverForm.name} onChange={(event) => setServerForm({ ...serverForm, name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="source-edit-flow">{t(lang, 'flowVersion')}</label>
              <select id="source-edit-flow" data-testid="source-edit-flow"
                value={serverForm.flow_version} onChange={(event) => setServerForm({ ...serverForm, flow_version: event.target.value })} required>
                {FLOW_VERSION_OPTIONS.map((version) => (
                  <option key={version} value={version}>{version}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="source-edit-server-address">{t(lang, 'serverAddress')}</label>
              <input id="source-edit-server-address" data-testid="source-edit-server-address"
                value={serverForm.collector} onChange={(event) => setServerForm({ ...serverForm, collector: event.target.value })} required />
              {editSshHostError && (
                <p data-testid="source-edit-ssh-host-error" role="alert" className="error-message">{validationErrorText(lang, SSH_HOST_NOT_IP_TEXT)}</p>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="source-edit-data-root">{t(lang, 'dataRoot')}</label>
              <input id="source-edit-data-root" data-testid="source-edit-data-root"
                value={serverForm.data_root} onChange={(event) => setServerForm({ ...serverForm, data_root: event.target.value })} required />
              {editDataRootError && (
                <p data-testid="source-edit-data-root-error" role="alert" className="error-message">{validationErrorText(lang, DATA_ROOT_ERROR_TEXT)}</p>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="source-edit-ssh-username">{t(lang, 'sshUsername')}</label>
              <input id="source-edit-ssh-username" data-testid="source-edit-ssh-username" autoComplete="off"
                value={serverForm.ssh_username} onChange={(event) => setServerForm({ ...serverForm, ssh_username: event.target.value })} />
              {editSshUsernameError && (
                <p data-testid="source-edit-ssh-username-error" role="alert" className="error-message">{validationErrorText(lang, SSH_USERNAME_REQUIRED_TEXT)}</p>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="source-edit-ssh-password">{t(lang, 'sshPassword')}</label>
              <input id="source-edit-ssh-password" data-testid="source-edit-ssh-password" type="password" autoComplete="new-password"
                placeholder={t(lang, 'sshPasswordHint')}
                value={serverForm.ssh_password} onChange={(event) => setServerForm({ ...serverForm, ssh_password: event.target.value })} />
            </div>
            {editSubmitError && (
              <p data-testid="source-edit-submit-error" role="alert" className="error-message">{editSubmitError}</p>
            )}
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={closeEditModal}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="source-edit-submit" type="submit" className="btn-primary" disabled={editSubmitting}>
                {t(lang, 'save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleteServer && (
        <ConfirmDialog
          title={t(lang, 'delete')}
          message={t(lang, 'confirmDeleteSource')}
          confirmLabel={t(lang, 'delete')}
          onCancel={() => setDeleteServer(null)}
          onConfirm={() => run(async () => {
            await apiDelete(`/nfsen-sources/${deleteServer.id}/delete`)
            setDeleteServer(null)
            setNotice(t(lang, 'sourceDeleted'))
            retry()
          })}
        />
      )}
      {disableOpen && (
        <ConfirmDialog
          title={t(lang, 'disable')}
          // Name the target: the dialog used to disable the first
          // listed source without saying which one.
          message={`${t(lang, 'confirmDisableSource')} (${servers[0]?.name ?? ''})`}
          confirmLabel={t(lang, 'disable')}
          onCancel={() => setDisableOpen(false)}
          onConfirm={() => {
            setDisableOpen(false)
            // Disable the first listed server (the dialog has no other
            // target); the old code hardcoded id 1, which is arbitrary.
            const target = servers[0]
            if (!target) return
            run(async () => {
              await apiPost(`/nfsen-sources/${target.id}/toggle`, { is_active: false })
              setNotice(null)
              setDisabledSource(true)
              retry()
            })
          }}
        />
      )}
      {testConn && (
        <Modal title={`${t(lang, 'testConnection')}: ${testConn.server.name}`} onClose={() => setTestConn(null)} testId="nfsen-test-connection-modal">
          <div data-testid="nfsen-test-connection-result">
            <p className={testConn.result.ok ? 'success-message' : 'error-message'}>
              {t(lang, testConn.result.ok ? 'testPassed' : 'testFailed')}
            </p>
            {(testConn.result.detail || testConn.result.error) && (
              <p>{testConn.result.detail ?? testConn.result.error}</p>
            )}
            {testConn.result.checks && testConn.result.checks.length > 0 && (
              <>
                <h4>{t(lang, 'testChecks')}</h4>
                <ul>
                  {testConn.result.checks.map((check) => (
                    <li key={check.name}>
                      {check.ok ? '✓' : '✗'} {CHECK_LABEL_KEYS[check.name] ? t(lang, CHECK_LABEL_KEYS[check.name]) : check.name} — {check.detail}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn-primary" onClick={() => setTestConn(null)}>
              {t(lang, 'close')}
            </button>
          </div>
        </Modal>
      )}
      {testPull && (
        <Modal title={`${t(lang, 'testCollect')}: ${testPull.server.name}`} onClose={() => setTestPull(null)} testId="nfsen-test-pull-modal">
          <div data-testid="nfsen-test-pull-result">
            <p className={testPull.result.ok ? 'success-message' : 'error-message'}>
              {t(lang, testPull.result.ok ? 'testPassed' : 'testFailed')}
            </p>
            {(testPull.result.detail || testPull.result.error) && (
              <p>{testPull.result.detail ?? testPull.result.error}</p>
            )}
            {testPull.result.services !== undefined && (
              <p>
                {t(lang, 'testServices')}: {testPull.result.services} · {t(lang, 'testFlows')}: {testPull.result.flows ?? 0} · {t(lang, 'testBytes')}: {formatBytes(testPull.result.bytes_total ?? 0, lang)}
              </p>
            )}
            {testPull.result.reports && testPull.result.reports.length > 0 && (
              <ul>
                {testPull.result.reports.map((row) => (
                  <li key={row.service ?? ''}>
                    {row.ok ? '✓' : '✗'} {row.service}
                    {row.ok
                      ? ` — ${row.flows ?? 0} ${t(lang, 'testFlows')} · ${formatBytes((row.bytes_in ?? 0) + (row.bytes_out ?? 0), lang)}`
                      : ` — ${row.error ?? ''}`}
                    {(row.warnings ?? []).length > 0 && (
                      <span className="settings-meta"> · {(row.warnings ?? []).join('; ')}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn-primary" onClick={() => setTestPull(null)}>
              {t(lang, 'close')}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
