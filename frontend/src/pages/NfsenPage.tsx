import { apiDelete, apiPatch, apiPost, apiPut } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatBytes, t } from '../i18n'
import { normalizeShells, shellPreview, type BackendShellRow, type ShellRow } from './DevicesPage'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'


type RouterRow = {
  id: number | string; name: string; mgmt_ip: string; mgmt_port: number
  device_type: string; is_active: boolean
  /** Real management connection type; older responses omit it — 'SSH'. */
  connection_type?: string
  router_profile: {
    model: string; netflow_version: string; export_destination: string
    sampling_rate: number; ssh_username_ref: string; ssh_key_ref: string; notes: string
  } | null
}

type SourceRow = {
  id: number | string; name: string; flow_version: string; is_active: boolean
  collector: string; bytes_total?: number; connection_type?: string
}

/** Normalize one source row: the demo mock returns {collector:
 * 'host:port', bytes_total, connection_type: 'NetFlow'} while the real
 * backend (_nfsen_out) returns {collector_host, collector_port,
 * connection_type: 'netflow'} — accept both. */
type BackendSourceRow = {
  id: number | string; name: string; flow_version: string; is_active: boolean
  collector?: string; collector_host?: string; collector_port?: number
  bytes_total?: number; connection_type?: string
}
function normalizeSource(row: SourceRow | BackendSourceRow): SourceRow {
  const backend = row as BackendSourceRow
  if (backend.collector !== undefined) return row as SourceRow
  return {
    id: backend.id,
    name: backend.name,
    flow_version: backend.flow_version,
    is_active: backend.is_active,
    collector: backend.collector_host !== undefined
      ? `${backend.collector_host}:${backend.collector_port ?? 2055}` : '',
    bytes_total: backend.bytes_total,
    connection_type: backend.connection_type,
  }
}

/** Normalize one router row: the real backend (router_list) returns
 * device_to_dict rows — id is a UUID string, no mgmt_port — plus the
 * nested router_profile. */
type BackendRouterRow = {
  id: number | string; name: string; mgmt_ip: string; mgmt_port?: number
  device_type: string; is_active: boolean; connection_type?: string
  router_profile?: RouterRow['router_profile']
}
function normalizeRouter(row: RouterRow | BackendRouterRow): RouterRow {
  const backend = row as BackendRouterRow
  return {
    id: backend.id,
    name: backend.name,
    mgmt_ip: backend.mgmt_ip,
    mgmt_port: backend.mgmt_port ?? 22,
    device_type: backend.device_type,
    is_active: backend.is_active,
    connection_type: backend.connection_type,
    router_profile: backend.router_profile ?? null,
  }
}

/** Split a 'host:port' collector string (the single form field) into
 * the backend's separate collector_host / collector_port fields. */
function splitCollector(value: string): { host: string; port: number } {
  const at = value.lastIndexOf(':')
  if (at < 0) return { host: value.trim(), port: 2055 }
  const port = Number(value.slice(at + 1))
  return { host: value.slice(0, at).trim(), port: Number.isFinite(port) ? port : 2055 }
}

type SourceForm = { name: string; flow_version: string; collector: string }
type RouterForm = { name: string; mgmt_ip: string; mgmt_port: string; connection_type: string }

export function NfsenPage() {
  const { lang, navigate } = useApp()
  // Sources (2026-11-29): NfSen servers AND Cisco routers in one page —
  // the old NfSen-only page and the Devices list overlapped, so routers
  // live here with their NetFlow export settings and SSH *reference*.
  const { data, loading, error, retry } = useLiveQuery<{
    nfsen_sources: Array<SourceRow | BackendSourceRow>
    routers: Array<RouterRow | BackendRouterRow>
  }>('/sources', { nfsen_sources: [], routers: [] })
  const sources = data.nfsen_sources.map(normalizeSource)
  const routers = data.routers.map(normalizeRouter)
  const [notice, setNotice] = useState<string | null>(null)
  const [created, setCreated] = useState(false)
  const [disabledSource, setDisabledSource] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [disableOpen, setDisableOpen] = useState(false)
  const [name, setName] = useState('')
  const [flowVersion, setFlowVersion] = useState('v9')
  const [collector, setCollector] = useState('')
  const [dataRoot, setDataRoot] = useState('/var/cache/nfsen')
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
  // Source edit / delete / shells (dedup-ux round §8): sources get the
  // same capabilities as devices.
  const [editingSource, setEditingSource] = useState<SourceRow | null>(null)
  const [sourceForm, setSourceForm] = useState<SourceForm>({ name: '', flow_version: 'v9', collector: '' })
  const [deleteSource, setDeleteSource] = useState<SourceRow | null>(null)
  const [shellsSource, setShellsSource] = useState<SourceRow | null>(null)
  const sourceShells = useLiveQuery<{ shells?: ShellRow[]; templates?: BackendShellRow[] }>(
    shellsSource === null ? '' : `/nfsen-sources/${shellsSource.id}/shells`, { shells: [] },
  )
  const sourceShellsList = normalizeShells(sourceShells.data)
  // Router edit / delete / shells.
  const [editingRouter, setEditingRouter] = useState<RouterRow | null>(null)
  const [routerForm, setRouterForm] = useState<RouterForm>({ name: '', mgmt_ip: '', mgmt_port: '22', connection_type: 'SSH' })
  const [deleteRouter, setDeleteRouter] = useState<RouterRow | null>(null)
  const [shellsRouter, setShellsRouter] = useState<RouterRow | null>(null)
  const routerShells = useLiveQuery<{ shells?: ShellRow[]; templates?: BackendShellRow[] }>(
    shellsRouter === null ? '' : `/devices/${shellsRouter.id}/shells`, { shells: [] },
  )
  const routerShellsList = normalizeShells(routerShells.data)
  async function run(action: () => Promise<unknown>) {
    setNotice(null)
    try {
      await action()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  function openSourceEdit(source: SourceRow) {
    setSourceForm({ name: source.name, flow_version: source.flow_version, collector: source.collector })
    setEditingSource(source)
  }
  function openRouterEdit(router: RouterRow) {
    setRouterForm({
      name: router.name, mgmt_ip: router.mgmt_ip,
      mgmt_port: String(router.mgmt_port), connection_type: router.connection_type ?? 'SSH',
    })
    setEditingRouter(router)
  }
  return (
    <>
      <PageIntro title={t(lang, 'sources')} note={t(lang, 'mockOnly')} />
      <div className="col-span-full">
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
          sources.length === 0 ? (
            <EmptyState testId="nfsen-table-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="nfsen-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'name')}</th>
                    <th scope="col">{t(lang, 'flowVersion')}</th>
                    <th scope="col">{t(lang, 'collector')}</th>
                    <th scope="col">{t(lang, 'connectionType')}</th>
                    <th scope="col">{t(lang, 'traffic')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map((source) => (
                    <tr key={source.id} onClick={() => openSourceEdit(source)} className="table-row-clickable">
                      <td>{source.name}</td>
                      <td>{source.flow_version}</td>
                      <td className="key-cell">{source.collector}</td>
                      <td>{source.connection_type ?? 'SSH'}</td>
                      <td className="nowrap">{formatBytes(source.bytes_total ?? 0, lang)}</td>
                      <td>
                        <StatusPill
                          status={source.is_active ? 'active' : 'suspended'}
                          label={t(lang, source.is_active ? 'active' : 'suspended')}
                        />
                      </td>
                      <td className="actions-cell">
                        <button type="button" data-testid={`source-edit-${source.id}`}
                          onClick={(event) => { event.stopPropagation(); openSourceEdit(source) }}
                          className="btn-ghost btn-compact"><Pencil size={16} aria-hidden="true" />{t(lang, 'edit')}</button>
                        <button type="button" data-testid={`source-shells-${source.id}`}
                          onClick={(event) => { event.stopPropagation(); setShellsSource(source) }}
                          className="btn-ghost btn-compact">{t(lang, 'shells')}</button>
                        <button type="button" data-testid={`source-delete-${source.id}`}
                          onClick={(event) => { event.stopPropagation(); setDeleteSource(source) }}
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
            disabled={sources.length === 0}
            className="btn-ghost">{t(lang, 'disable')}</button>
        </div>
        {created && <p data-testid="nfsen-created" className="success-message">{t(lang, 'sourceCreated')}</p>}
        {disabledSource && <p data-testid="nfsen-disabled" className="success-message">{t(lang, 'disabledDone')}</p>}
        {notice && <p data-testid="nfsen-error" role="alert" className="error-message">{t(lang, 'loadError')}: {notice}</p>}
      </div>
      <div className="col-span-full glass-card chart-card">
        <h3 className="chart-title">{t(lang, 'routers')}</h3>
        <p className="settings-meta">{t(lang, 'noSecretsNote')}</p>
        {!loading && !error && (
          routers.length === 0 ? (
            <EmptyState testId="routers-table-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="routers-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'name')}</th>
                    <th scope="col">{t(lang, 'mgmtIp')}</th>
                    <th scope="col">{t(lang, 'connectionType')}</th>
                    <th scope="col">{t(lang, 'model')}</th>
                    <th scope="col">{t(lang, 'netflowVersion')}</th>
                    <th scope="col">{t(lang, 'exportDestination')}</th>
                    <th scope="col">{t(lang, 'samplingRate')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {routers.map((router) => (
                    <tr key={router.id} onClick={() => openRouterEdit(router)} className="table-row-clickable">
                      <td>{router.name}</td>
                      <td className="key-cell">{router.mgmt_ip}:{router.mgmt_port}</td>
                      <td>{router.connection_type ?? 'SSH'}</td>
                      <td>{router.router_profile?.model || '—'}</td>
                      <td>{router.router_profile?.netflow_version || '—'}</td>
                      <td className="key-cell">{router.router_profile?.export_destination || '—'}</td>
                      <td>{router.router_profile?.sampling_rate ?? '—'}</td>
                      <td className="actions-cell">
                        <button type="button" data-testid={`router-edit-${router.id}`}
                          onClick={(event) => { event.stopPropagation(); openRouterEdit(router) }}
                          className="btn-ghost btn-compact"><Pencil size={16} aria-hidden="true" />{t(lang, 'edit')}</button>
                        <button type="button" data-testid={`router-shells-${router.id}`}
                          onClick={(event) => { event.stopPropagation(); setShellsRouter(router) }}
                          className="btn-ghost btn-compact">{t(lang, 'shells')}</button>
                        <button type="button" data-testid={`router-delete-${router.id}`}
                          onClick={(event) => { event.stopPropagation(); setDeleteRouter(router) }}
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
          <button data-testid="router-add" type="button" onClick={() => setRouterOpen(true)}
            className="btn-primary"><Plus size={16} aria-hidden="true" />{t(lang, 'addRouter')}</button>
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
              <input id="nfsen-add-flow" data-testid="nfsen-add-flow" value={flowVersion}
                onChange={(event) => setFlowVersion(event.target.value)} required />
            </div>
            <div className="form-group">
              <label htmlFor="nfsen-add-collector">{t(lang, 'collector')}</label>
              <input id="nfsen-add-collector" data-testid="nfsen-add-collector" value={collector}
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
      {editingSource && (
        <Modal title={`${t(lang, 'editSource')}: ${editingSource.name}`} onClose={() => setEditingSource(null)} testId="source-edit-modal">
          <form data-testid="source-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              run(async () => {
                // PATCH /nfsen-sources/<id>/update (partial serializer).
                const { host, port } = splitCollector(sourceForm.collector)
                await apiPatch(`/nfsen-sources/${editingSource.id}/update`, {
                  name: sourceForm.name, flow_version: sourceForm.flow_version,
                  collector_host: host, collector_port: port,
                })
                setEditingSource(null)
                setNotice(t(lang, 'sourceUpdated'))
                retry()
              })
            }}>
            <div className="form-group">
              <label htmlFor="source-edit-name">{t(lang, 'sourceName')}</label>
              <input id="source-edit-name" data-testid="source-edit-name"
                value={sourceForm.name} onChange={(event) => setSourceForm({ ...sourceForm, name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="source-edit-flow">{t(lang, 'flowVersion')}</label>
              <input id="source-edit-flow" data-testid="source-edit-flow"
                value={sourceForm.flow_version} onChange={(event) => setSourceForm({ ...sourceForm, flow_version: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="source-edit-collector">{t(lang, 'collector')}</label>
              <input id="source-edit-collector" data-testid="source-edit-collector"
                value={sourceForm.collector} onChange={(event) => setSourceForm({ ...sourceForm, collector: event.target.value })} required />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditingSource(null)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="source-edit-submit" type="submit" className="btn-primary">
                {t(lang, 'save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleteSource && (
        <ConfirmDialog
          title={t(lang, 'delete')}
          message={t(lang, 'confirmDeleteSource')}
          confirmLabel={t(lang, 'delete')}
          onCancel={() => setDeleteSource(null)}
          onConfirm={() => run(async () => {
            await apiDelete(`/nfsen-sources/${deleteSource.id}/delete`)
            setDeleteSource(null)
            setNotice(t(lang, 'sourceDeleted'))
            retry()
          })}
        />
      )}
      {editingRouter && (
        <Modal title={`${t(lang, 'editRouter')}: ${editingRouter.name}`} onClose={() => setEditingRouter(null)} testId="router-edit-modal">
          <form data-testid="router-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              run(async () => {
                // DeviceUpdateSerializer: name / mgmt_ip / mgmt_port
                // (connection_type is a read-only display value).
                await apiPut(`/devices/${editingRouter.id}`, {
                  name: routerForm.name, mgmt_ip: routerForm.mgmt_ip,
                  mgmt_port: Number(routerForm.mgmt_port),
                })
                setEditingRouter(null)
                setNotice(t(lang, 'routerUpdated'))
                retry()
              })
            }}>
            <div className="form-group">
              <label htmlFor="router-edit-name">{t(lang, 'name')}</label>
              <input id="router-edit-name" data-testid="router-edit-name"
                value={routerForm.name} onChange={(event) => setRouterForm({ ...routerForm, name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="router-edit-ip">{t(lang, 'mgmtIp')}</label>
              <input id="router-edit-ip" data-testid="router-edit-ip"
                value={routerForm.mgmt_ip} onChange={(event) => setRouterForm({ ...routerForm, mgmt_ip: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="router-edit-port">{t(lang, 'mgmtPort')}</label>
              <input id="router-edit-port" data-testid="router-edit-port"
                value={routerForm.mgmt_port} onChange={(event) => setRouterForm({ ...routerForm, mgmt_port: event.target.value })} inputMode="numeric" required />
            </div>
            <div className="form-group">
              <label htmlFor="router-edit-connection">{t(lang, 'connectionType')}</label>
              <select id="router-edit-connection" data-testid="router-edit-connection"
                value={routerForm.connection_type} onChange={(event) => setRouterForm({ ...routerForm, connection_type: event.target.value })}>
                <option value="SSH">SSH</option>
                <option value="Telnet">Telnet</option>
                <option value="API">API</option>
              </select>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditingRouter(null)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="router-edit-submit" type="submit" className="btn-primary">
                {t(lang, 'save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleteRouter && (
        <ConfirmDialog
          title={t(lang, 'delete')}
          message={t(lang, 'confirmDeleteRouter')}
          confirmLabel={t(lang, 'delete')}
          onCancel={() => setDeleteRouter(null)}
          onConfirm={() => run(async () => {
            await apiDelete(`/devices/${deleteRouter.id}`)
            setDeleteRouter(null)
            setNotice(t(lang, 'routerDeleted'))
            retry()
          })}
        />
      )}
      {shellsSource && (
        <Modal title={`${t(lang, 'shells')}: ${shellsSource.name}`} onClose={() => setShellsSource(null)} testId="source-shells-modal">
          <LoadState loading={sourceShells.loading} error={sourceShells.error} onRetry={sourceShells.retry} />
          {!sourceShells.loading && !sourceShells.error && (
            sourceShellsList.length === 0 ? (
              <EmptyState testId="source-shells-empty" label={t(lang, 'noShells')} />
            ) : (
              <pre data-testid="source-shells-content" className="code-block">
                {sourceShellsList.map(shellPreview).join('\n\n')}
              </pre>
            )
          )}
        </Modal>
      )}
      {shellsRouter && (
        <Modal title={`${t(lang, 'shells')}: ${shellsRouter.name}`} onClose={() => setShellsRouter(null)} testId="router-shells-modal">
          <LoadState loading={routerShells.loading} error={routerShells.error} onRetry={routerShells.retry} />
          {!routerShells.loading && !routerShells.error && (
            routerShellsList.length === 0 ? (
              <EmptyState testId="router-shells-empty" label={t(lang, 'noShells')} />
            ) : (
              <pre data-testid="router-shells-content" className="code-block">
                {routerShellsList.map(shellPreview).join('\n\n')}
              </pre>
            )
          )}
        </Modal>
      )}
      {disableOpen && (
        <ConfirmDialog
          title={t(lang, 'disable')}
          // Name the target: the dialog used to disable the first
          // listed source without saying which one.
          message={`${t(lang, 'confirmDisableSource')} (${sources[0]?.name ?? ''})`}
          confirmLabel={t(lang, 'disable')}
          onCancel={() => setDisableOpen(false)}
          onConfirm={() => {
            setDisableOpen(false)
            // Disable the first listed source (the dialog has no other
            // target); the old code hardcoded id 1, which is arbitrary.
            const target = sources[0]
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
    </>
  )
}
