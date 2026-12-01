import { apiDelete, apiPatch, apiPost } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatDateTime, t } from '../i18n'
import { type CommandTemplate } from '../mockData'
import { type Row } from './shared'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'


type TemplateForm = { name: string; purpose: string; model: string; action: string; content: string; variables: string }

function emptyForm(): TemplateForm {
  return { name: '', purpose: '', model: 'cisco_ios', action: 'notify', content: '', variables: '' }
}

function formOf(template: CommandTemplate): TemplateForm {
  return {
    name: template.name, purpose: template.purpose, model: template.model,
    action: template.action, content: template.content,
    variables: Array.isArray(template.variables) ? template.variables.join(', ') : template.variables,
  }
}

/** Comma-separated variables input → the string[] the backend
 * TemplateUpdateSerializer expects. */
function parseVariables(value: string): string[] {
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

/** Normalize one template row: the demo mock returns the flat
 * CommandTemplate shape ({model, enabled, content, version, status})
 * while the real backend (GET /command-templates) returns
 * {device_model, is_active, versions:[{version, status, body}]} —
 * the shell text lives in the latest version's body. Accept both. */
type BackendTemplateRow = {
  id: number; name: string; purpose?: string; device_type?: string; device_model?: string
  action?: string; is_active?: boolean; versions?: Array<{ version: number; status: string; body: string }>
}
function normalizeTemplate(row: CommandTemplate | BackendTemplateRow): CommandTemplate {
  if ((row as CommandTemplate).content !== undefined && (row as CommandTemplate).model !== undefined) {
    return row as CommandTemplate
  }
  const backend = row as BackendTemplateRow
  const versions = backend.versions ?? []
  const latest = versions[versions.length - 1]
  return {
    id: backend.id,
    name: backend.name,
    purpose: backend.purpose ?? backend.action ?? '',
    version: latest?.version ?? 1,
    status: latest?.status ?? (backend.is_active ? 'approved' : 'draft'),
    device_type: backend.device_type ?? backend.device_model ?? 'cisco_ios',
    variables: '',
    model: backend.device_model ?? backend.device_type ?? 'cisco_ios',
    action: backend.action ?? '',
    enabled: backend.is_active ?? false,
    content: latest?.body ?? '',
  }
}

export function TemplatesPage() {
  const { lang } = useApp()
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [modelFilter, setModelFilter] = useState('')
  // Round 3 item 8: templates are tabbed by action (throttle / suspend /
  // resume / notify), one table per tab, with counts. The action filter
  // select below stays as a second control for the same state, so
  // existing callers of `template-action-filter` keep working.
  const [actionTab, setActionTab] = useState('all')
  const params = new URLSearchParams()
  if (modelFilter) params.set('model', modelFilter)
  const query = params.toString()
  const { data, loading, error: loadError, retry } = useLiveQuery<{ templates: Array<CommandTemplate | BackendTemplateRow> }>(
    `/command-templates${query ? `?${query}` : ''}`, { templates: [] },
  )
  const allTemplates = data.templates.map(normalizeTemplate)
  const actions = [...new Set(allTemplates.map((t) => t.action))]
  const orderedActions = ['throttle', 'suspend', 'resume', 'notify'].filter((value) => actions.includes(value))
    .concat(actions.filter((value) => !['throttle', 'suspend', 'resume', 'notify'].includes(value)).sort())
  const templates = actionTab === 'all' ? allTemplates : allTemplates.filter((t) => t.action === actionTab)
  // Shell library (2026-11-29): command templates ARE the shell library —
  // each template names its target device type and its variables, runs a
  // dry-run, and leaves an execution log. No real SSH is ever built:
  // AutoDS is Mock for all network access.
  const executions = useLiveQuery<{ executions: Row[] }>('/command-executions', { executions: [] })
  // Templates are separate per device model + per action (dedup-ux §9):
  // each is addable/editable/deletable with its own enable toggle.
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState<TemplateForm>(emptyForm())
  const [editing, setEditing] = useState<CommandTemplate | null>(null)
  const [editForm, setEditForm] = useState<TemplateForm>(emptyForm())
  const [deleteTarget, setDeleteTarget] = useState<CommandTemplate | null>(null)
  const models = [...new Set(allTemplates.map((t) => t.model))]
  async function toggleTemplate(template: CommandTemplate) {
    setError(null)
    try {
      // Backend toggle takes {is_active} (a missing key reads as False
      // and would always disable) — send it explicitly.
      await apiPost(`/command-templates/${template.id}/toggle`, { is_active: !template.enabled })
      retry()
    } catch {
      try {
        await apiPatch(`/command-templates/${template.id}/update`, { is_active: !template.enabled })
        retry()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'commandTemplates')} note={t(lang, 'mockOnly')} />
      <div className="col-span-full">
        <div className="toolbar">
          <label className="settings-meta" htmlFor="template-model-filter">{t(lang, 'templateModel')}</label>
          <select id="template-model-filter" data-testid="template-model-filter" value={modelFilter}
            onChange={(event) => setModelFilter(event.target.value)}>
            <option value="">{t(lang, 'all')}</option>
            {models.map((model) => <option key={model} value={model}>{model}</option>)}
          </select>
          <label className="settings-meta" htmlFor="template-action-filter">{t(lang, 'action')}</label>
          <select id="template-action-filter" data-testid="template-action-filter"
            value={actionTab === 'all' ? '' : actionTab}
            onChange={(event) => setActionTab(event.target.value || 'all')}>
            <option value="">{t(lang, 'all')}</option>
            {orderedActions.map((action) => <option key={action} value={action}>{action}</option>)}
          </select>
          <button data-testid="template-create" type="button"
            onClick={() => { setCreateForm(emptyForm()); setCreateOpen(true) }}
            className="btn-primary"><Plus size={16} aria-hidden="true" />{t(lang, 'newTemplate')}</button>
        </div>
        {notice && <p data-testid="template-notice" className="success-message">{notice}</p>}
        <LoadState loading={loading} error={loadError} onRetry={retry} />
        {!loading && !loadError && (
          allTemplates.length === 0 ? (
            <EmptyState testId="templates-table-empty" />
          ) : (
            <>
              <div className="docs-tabs" role="tablist" aria-label={t(lang, 'commandTemplates')}>
                <button type="button" role="tab" aria-selected={actionTab === 'all'}
                  data-testid="template-action-tab-all"
                  className={`docs-tab${actionTab === 'all' ? ' active' : ''}`}
                  onClick={() => setActionTab('all')}>
                  {t(lang, 'all')} · {allTemplates.length}
                </button>
                {orderedActions.map((value) => (
                  <button key={value} type="button" role="tab" aria-selected={actionTab === value}
                    data-testid={`template-action-tab-${value}`}
                    className={`docs-tab${actionTab === value ? ' active' : ''}`}
                    onClick={() => setActionTab(value)}>
                    {value} · {allTemplates.filter((t) => t.action === value).length}
                  </button>
                ))}
              </div>
              {templates.length === 0 ? (
                <EmptyState testId="templates-table-empty" />
              ) : (
            <div className="table-wrap">
              <table data-testid="templates-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'name')}</th>
                    <th scope="col">{t(lang, 'templateModel')}</th>
                    <th scope="col">{t(lang, 'action')}</th>
                    <th scope="col">{t(lang, 'purpose')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {templates.map((template) => (
                    <tr key={template.id}
                      onClick={() => { setEditForm(formOf(template)); setEditing(template) }}
                      className="table-row-clickable">
                      <td>{template.name}</td>
                      <td>{template.model}</td>
                      <td>{template.action}</td>
                      <td>{template.purpose}</td>
                      <td>
                        <StatusPill
                          status={template.enabled ? 'active' : 'suspended'}
                          label={t(lang, template.enabled ? 'enabled' : 'disable')}
                        />
                      </td>
                      <td className="actions-cell">
                        <button type="button" data-testid={`template-edit-${template.id}`}
                          onClick={(event) => { event.stopPropagation(); setEditForm(formOf(template)); setEditing(template) }}
                          className="btn-ghost btn-compact"><Pencil size={16} aria-hidden="true" />{t(lang, 'edit')}</button>
                        <button type="button" data-testid={`template-toggle-${template.id}`}
                          onClick={(event) => { event.stopPropagation(); toggleTemplate(template) }}
                          className="btn-ghost btn-compact">
                          {t(lang, template.enabled ? 'disable' : 'enable')}
                        </button>
                        <button type="button" data-testid={`template-delete-${template.id}`}
                          onClick={(event) => { event.stopPropagation(); setDeleteTarget(template) }}
                          className="btn-ghost btn-compact"><Trash2 size={16} aria-hidden="true" />{t(lang, 'delete')}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
              )}
            </>
          )
        )}
        <button data-testid="template-dry-run" type="button"
          onClick={async () => {
            setError(null)
            try {
              const response = await apiPost<{ rendered_text: string }>('/command-templates/1/versions/1/dry-run', {})
              setResult(response.data.rendered_text || 'mock')
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err))
            }
          }}
          className="btn-ghost mt-3">
          {t(lang, 'dryRun')}
        </button>
        {error && <p data-testid="template-error" role="alert" className="error-message">{t(lang, 'loadError')}: {error}</p>}
      </div>
      <div className="col-span-full">
        <h3 className="chart-title">{t(lang, 'executions')}</h3>
        <LoadState loading={executions.loading} error={executions.error} onRetry={executions.retry} />
        {!executions.loading && !executions.error && (
          executions.data.executions.length === 0 ? (
            <EmptyState testId="shell-executions-table-empty" />
          ) : (
            // Explicit columns with Persian labels: the shared DataTable
            // rendered the raw API keys (created_at, status, mode, ...)
            // and a raw ISO timestamp as the headers and values.
            <div className="table-wrap">
              <table data-testid="shell-executions-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'name')}</th>
                    <th scope="col">{t(lang, 'device')}</th>
                    <th scope="col">{t(lang, 'service')}</th>
                    <th scope="col">{t(lang, 'mode')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col">{t(lang, 'time')}</th>
                  </tr>
                </thead>
                <tbody>
                  {executions.data.executions.map((row, index) => (
                    <tr key={String(row.id ?? index)}>
                      <td>{String(row.template ?? '—')}</td>
                      <td className="key-cell">{String(row.device ?? '—')}</td>
                      <td className="key-cell">{String(row.service ?? '—')}</td>
                      <td>{row.mode === 'dry_run' ? t(lang, 'dryRun') : row.mode === 'execute' ? t(lang, 'modeExecute') : String(row.mode ?? '—')}</td>
                      <td>
                        <StatusPill
                          status={row.status === 'ok' ? 'active' : 'failed'}
                          label={t(lang, row.status === 'ok' ? 'statusOk' : 'failed')}
                        />
                      </td>
                      <td>{formatDateTime(String(row.created_at ?? ''), lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
      {createOpen && (
        <Modal title={t(lang, 'newTemplate')} onClose={() => setCreateOpen(false)} testId="template-create-modal">
          <form data-testid="template-create-form"
            onSubmit={(event) => {
              event.preventDefault()
              setError(null)
              apiPost('/command-templates/create', {
                name: createForm.name, purpose: createForm.purpose || createForm.action,
                device_model: createForm.model, action: createForm.action, body: createForm.content,
                variables: parseVariables(createForm.variables),
              })
                .then(() => { setNotice(t(lang, 'templateCreated')); setCreateOpen(false); setActionTab('all'); retry() })
                .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
            }}>
            <div className="form-group">
              <label htmlFor="template-create-name">{t(lang, 'name')}</label>
              <input id="template-create-name" data-testid="template-create-name"
                value={createForm.name} onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="template-create-purpose">{t(lang, 'purpose')}</label>
              <input id="template-create-purpose" data-testid="template-create-purpose"
                value={createForm.purpose} onChange={(event) => setCreateForm({ ...createForm, purpose: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="template-create-model">{t(lang, 'templateModel')}</label>
              <input id="template-create-model" data-testid="template-create-model"
                value={createForm.model} onChange={(event) => setCreateForm({ ...createForm, model: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="template-create-action">{t(lang, 'action')}</label>
              <select id="template-create-action" data-testid="template-create-action"
                value={createForm.action} onChange={(event) => setCreateForm({ ...createForm, action: event.target.value })}>
                <option value="notify">notify</option>
                <option value="throttle">throttle</option>
                <option value="suspend">suspend</option>
                <option value="resume">resume</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="template-create-content">{t(lang, 'templateContent')}</label>
              <input id="template-create-content" data-testid="template-create-content"
                value={createForm.content} onChange={(event) => setCreateForm({ ...createForm, content: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="template-create-variables">{t(lang, 'templateVariables')}</label>
              <input id="template-create-variables" data-testid="template-create-variables"
                value={createForm.variables} onChange={(event) => setCreateForm({ ...createForm, variables: event.target.value })} />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setCreateOpen(false)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="template-create-submit" type="submit" className="btn-primary">
                {t(lang, 'newTemplate')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {editing && (
        <Modal title={`${t(lang, 'editTemplate')}: ${editing.name}`} onClose={() => setEditing(null)} testId="template-edit-modal">
          <form data-testid="template-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              setError(null)
              apiPatch(`/command-templates/${editing.id}/update`, {
                name: editForm.name, purpose: editForm.purpose || editForm.action,
                device_model: editForm.model, action: editForm.action, body: editForm.content,
                // The backend requires body and variables together on
                // update — the old form sent body alone and the real
                // backend rejected it with 400.
                variables: parseVariables(editForm.variables),
              })
                .then(() => { setNotice(t(lang, 'templateUpdated')); setEditing(null); retry() })
                .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
            }}>
            <div className="form-group">
              <label htmlFor="template-edit-name">{t(lang, 'name')}</label>
              <input id="template-edit-name" data-testid="template-edit-name"
                value={editForm.name} onChange={(event) => setEditForm({ ...editForm, name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="template-edit-purpose">{t(lang, 'purpose')}</label>
              <input id="template-edit-purpose" data-testid="template-edit-purpose"
                value={editForm.purpose} onChange={(event) => setEditForm({ ...editForm, purpose: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="template-edit-model">{t(lang, 'templateModel')}</label>
              <input id="template-edit-model" data-testid="template-edit-model"
                value={editForm.model} onChange={(event) => setEditForm({ ...editForm, model: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="template-edit-action">{t(lang, 'action')}</label>
              <select id="template-edit-action" data-testid="template-edit-action"
                value={editForm.action} onChange={(event) => setEditForm({ ...editForm, action: event.target.value })}>
                <option value="notify">notify</option>
                <option value="throttle">throttle</option>
                <option value="suspend">suspend</option>
                <option value="resume">resume</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="template-edit-content">{t(lang, 'templateContent')}</label>
              <input id="template-edit-content" data-testid="template-edit-content"
                value={editForm.content} onChange={(event) => setEditForm({ ...editForm, content: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="template-edit-variables">{t(lang, 'templateVariables')}</label>
              <input id="template-edit-variables" data-testid="template-edit-variables"
                value={editForm.variables} onChange={(event) => setEditForm({ ...editForm, variables: event.target.value })} />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="template-edit-submit" type="submit" className="btn-primary">
                {t(lang, 'save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleteTarget && (
        <ConfirmDialog
          title={t(lang, 'delete')}
          message={`${t(lang, 'confirmDeleteTemplate')} (${deleteTarget.name})`}
          confirmLabel={t(lang, 'delete')}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            setDeleteTarget(null)
            apiDelete(`/command-templates/${deleteTarget.id}/delete`)
              .then(() => { setNotice(t(lang, 'templateDeleted')); retry() })
              .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
          }}
        />
      )}
      {result !== null && (
        <Modal title={t(lang, 'dryRunResult')} onClose={() => setResult(null)} testId="dry-run-modal">
          <pre data-testid="dry-run-result" className="code-block">{result}</pre>
        </Modal>
      )}
    </>
  )
}
