import { apiDelete, apiPatch, apiPost } from '../api'
import { isCannedDataMode } from '../config'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatBytes, formatDateTimeInSystem, t } from '../i18n'
import { type CalendarSystem } from '../calendar'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'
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
  last_pull_at?: string | null; last_pull_derived?: boolean
}

/** Normalize one server row: the canned layer returns {collector:
 * 'host:port', last_pull_at} while the real backend (GET /sources)
 * returns {collector_host, collector_port, last_pull_at,
 * last_pull_derived} — accept both. */
type BackendServerRow = {
  id: number | string; uuid?: string; name: string; flow_version: string
  is_active: boolean; collector?: string; collector_host?: string
  collector_port?: number; last_pull_at?: string | null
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

type ServerForm = { name: string; flow_version: string; collector: string }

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
  const [notice, setNotice] = useState<string | null>(null)
  const [created, setCreated] = useState(false)
  const [disabledSource, setDisabledSource] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [disableOpen, setDisableOpen] = useState(false)
  const [name, setName] = useState('')
  const [flowVersion, setFlowVersion] = useState('v9')
  const [collector, setCollector] = useState('')
  const [dataRoot, setDataRoot] = useState('/var/cache/nfsen')
  const [editingServer, setEditingServer] = useState<ServerRow | null>(null)
  const [serverForm, setServerForm] = useState<ServerForm>({ name: '', flow_version: 'v9', collector: '' })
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
  function openServerEdit(server: ServerRow) {
    setServerForm({
      name: server.name, flow_version: server.flow_version,
      collector: `${server.collector_host}:${server.collector_port}`,
    })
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
        <Modal title={t(lang, 'addSource')} onClose={() => setAddOpen(false)} testId="nfsen-add-modal">
          <form
            data-testid="nfsen-add-form"
            onSubmit={(event) => {
              event.preventDefault()
              setCreated(false)
              run(async () => {
                // NfsenCreateSerializer takes collector_host /
                // collector_port separately and requires data_root.
                const { host, port } = splitCollector(collector)
                await apiPost('/nfsen-sources/create', {
                  name, flow_version: flowVersion,
                  collector_host: host, collector_port: port, data_root: dataRoot,
                })
                setCreated(true)
                retry()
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
            </div>
            <div className="form-group">
              <label htmlFor="nfsen-add-data-root">{t(lang, 'dataRoot')}</label>
              <input id="nfsen-add-data-root" data-testid="nfsen-add-data-root" value={dataRoot}
                onChange={(event) => setDataRoot(event.target.value)} required />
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
      {editingServer && (
        <Modal title={`${t(lang, 'editSource')}: ${editingServer.name}`} onClose={() => setEditingServer(null)} testId="source-edit-modal">
          <form data-testid="source-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              run(async () => {
                // PATCH /nfsen-sources/<id>/update (partial serializer).
                const { host, port } = splitCollector(serverForm.collector)
                await apiPatch(`/nfsen-sources/${editingServer.id}/update`, {
                  name: serverForm.name, flow_version: serverForm.flow_version,
                  collector_host: host, collector_port: port,
                })
                setEditingServer(null)
                setNotice(t(lang, 'sourceUpdated'))
                retry()
              })
            }}>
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
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditingServer(null)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="source-edit-submit" type="submit" className="btn-primary">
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
