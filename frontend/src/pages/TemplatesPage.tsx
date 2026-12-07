import { apiDelete, apiPatch, apiPost } from '../api'
import { isCannedDataMode } from '../config'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t, type Lang, type TranslationKey } from '../i18n'
import { type CommandTemplate } from '../domain'
import {
  extractForbiddenKeywords,
  findForbiddenKeywords,
  flaggedLines,
  renderFlaggedLine,
  type FlaggedLine,
} from '../templateSecurity'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'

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


/** Popup form, four fields in exactly this order (2026-12-02 redesign):
 * (a) shell name, (b) shell purpose, (c) the variables this shell may
 * use — declared explicitly by the admin, never auto-detected-only —
 * (d) the shell text as one large textarea, commands line by line.
 * Device model / action are NOT form fields any more: create defaults
 * them (cisco_ios / notify) and edit keeps the shell's own values. */
type TemplateForm = { name: string; purpose: string; content: string; variables: string }

function emptyForm(): TemplateForm {
  return { name: '', purpose: '', content: '', variables: '' }
}

function formOf(template: CommandTemplate): TemplateForm {
  return {
    name: template.name,
    purpose: template.purpose,
    content: template.content,
    variables: Array.isArray(template.variables) ? template.variables.join(', ') : template.variables,
  }
}

/** Comma-separated variables input → the string[] the backend
 * TemplateUpdateSerializer expects. */
function parseVariables(value: string): string[] {
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

/** Normalize one template row: the canned layer returns the flat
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
  const { data, loading, error: loadError, retry } = useLiveQuery<{ templates: Array<CommandTemplate | BackendTemplateRow> }>(
    '/command-templates', { templates: [] },
  )
  const templates = data.templates.map(normalizeTemplate)
  // Shell library (2026-11-29): command templates ARE the shell library —
  // each template names its target device type and its variables, runs a
  // dry-run, and leaves an execution log. No real SSH is ever built:
  // AutoDS never touches the network directly here: access is canned-only.
  // Templates are separate per device model + per action (dedup-ux §9):
  // each is addable/editable/deletable with its own enable toggle.
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState<TemplateForm>(emptyForm())
  const [createFormError, setCreateFormError] = useState<string | null>(null)
  const [createFlagged, setCreateFlagged] = useState<string[]>([])
  const [editing, setEditing] = useState<CommandTemplate | null>(null)
  const [editForm, setEditForm] = useState<TemplateForm>(emptyForm())
  const [editFormError, setEditFormError] = useState<string | null>(null)
  const [editFlagged, setEditFlagged] = useState<string[]>([])
  const [deleteTarget, setDeleteTarget] = useState<CommandTemplate | null>(null)
  // The shell the user last opened (2026-12-02): the toolbar dry-run
  // runs THIS shell's current version — it used to be hardcoded to
  // template 1 regardless of selection. The selection survives
  // closing the popup, so the toolbar button works after it.
  const [selectedTemplate, setSelectedTemplate] = useState<CommandTemplate | null>(null)
  // Approve failures (e.g. the real backend's "a successful dry run
  // is required before approval") get their own error line in the
  // popup — NOT the security-error block, which is only for
  // forbidden-keyword rejections.
  const [editApproveError, setEditApproveError] = useState<string | null>(null)
  /** Open the edit popup for a shell — and remember it as the
   * selected shell for the toolbar dry-run. */
  function openEdit(template: CommandTemplate) {
    setEditForm(formOf(template))
    setEditFormError(null)
    setEditFlagged([])
    setEditApproveError(null)
    setEditing(template)
    setSelectedTemplate(template)
  }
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
  /** Dry-run the given shell's current version and show the rendered
   * result. The toolbar button passes the selected shell; the edit
   * popup passes the shell being edited. */
  async function runDryRun(template: CommandTemplate) {
    setError(null)
    try {
      const response = await apiPost<{ rendered_text: string }>(
        `/command-templates/${template.id}/versions/${template.version}/dry-run`, {})
      setResult(response.data.rendered_text || 'canned')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  /** Approve the version open in the edit popup (2026-12-02: the panel
   * had no approve control at all — the approve endpoint existed in
   * the API but no UI called it, so draft → approved was unreachable
   * from the panel). Visible only while the version is a draft.
   * Self-approval is allowed (D-26 removed at the backend); the real
   * backend still requires a successful dry run first, and its error
   * surfaces here in the popup — the popup's own dry-run button runs
   * it. On success the popup shows the approved status and the table
   * refreshes. */
  async function approveEdit() {
    if (!editing) return
    setEditApproveError(null)
    try {
      await apiPost(`/command-templates/${editing.id}/versions/${editing.version}/approve`, {})
      const approved = { ...editing, status: 'approved', enabled: true }
      setEditing(approved)
      setSelectedTemplate(approved)
      setNotice(t(lang, 'templateApproved'))
      retry()
    } catch (err) {
      setEditApproveError(err instanceof Error ? err.message : String(err))
    }
  }
  /** Security analysis at confirm (2026-12-02): the shell text is
   * checked when the user saves. A rejection NEVER closes the popup
   * and NEVER saves: the error (naming the flagged commands) and the
   * flagged lines in red are shown INSIDE the popup, under the
   * textarea. The backend still enforces the full rule (forbidden
   * keywords, unknown/undeclared placeholders, end/write-memory
   * footer); the client-side keyword pre-check only surfaces the
   * common case without a round trip. */
  function rejectSave(
    setFormError: (message: string | null) => void,
    setFlagged: (keywords: string[]) => void,
    message: string,
    content: string,
  ) {
    const named = extractForbiddenKeywords(message)
    const keywords = named.length > 0 ? named : findForbiddenKeywords(content)
    setFormError(message)
    setFlagged(keywords)
  }
  /** Live re-analysis while the user fixes a rejected shell: once the
   * flagged words are gone the error clears; while any remain, the
   * red preview follows the edited text. */
  function onContentChange(
    form: TemplateForm,
    setForm: (form: TemplateForm) => void,
    formError: string | null,
    setFormError: (message: string | null) => void,
    setFlagged: (keywords: string[]) => void,
    value: string,
  ) {
    setForm({ ...form, content: value })
    if (formError) {
      const remaining = findForbiddenKeywords(value)
      if (remaining.length === 0) {
        setFormError(null)
        setFlagged([])
      } else {
        setFlagged(remaining)
      }
    }
  }
  async function saveCreate() {
    const keywords = findForbiddenKeywords(createForm.content)
    if (keywords.length > 0) {
      rejectSave(setCreateFormError, setCreateFlagged,
        `${t(lang, 'templateForbiddenKeyword')}: ${keywords.join(', ')}`, createForm.content)
      return
    }
    setCreateFormError(null)
    setCreateFlagged([])
    try {
      await apiPost('/command-templates/create', {
        name: createForm.name, purpose: createForm.purpose || 'notify',
        device_model: 'cisco_ios', action: 'notify', body: createForm.content,
        variables: parseVariables(createForm.variables),
      })
      setNotice(t(lang, 'templateCreated'))
      setCreateOpen(false)
      retry()
    } catch (err) {
      rejectSave(setCreateFormError, setCreateFlagged,
        err instanceof Error ? err.message : String(err), createForm.content)
    }
  }
  async function saveEdit() {
    if (!editing) return
    const keywords = findForbiddenKeywords(editForm.content)
    if (keywords.length > 0) {
      rejectSave(setEditFormError, setEditFlagged,
        `${t(lang, 'templateForbiddenKeyword')}: ${keywords.join(', ')}`, editForm.content)
      return
    }
    setEditFormError(null)
    setEditFlagged([])
    try {
      await apiPatch(`/command-templates/${editing.id}/update`, {
        name: editForm.name, purpose: editForm.purpose || editing.action,
        device_model: editing.model, action: editing.action, body: editForm.content,
        // The backend requires body and variables together on
        // update — the old form sent body alone and the real
        // backend rejected it with 400.
        variables: parseVariables(editForm.variables),
      })
      setNotice(t(lang, 'templateUpdated'))
      setEditing(null)
      retry()
    } catch (err) {
      rejectSave(setEditFormError, setEditFlagged,
        err instanceof Error ? err.message : String(err), editForm.content)
    }
  }
  /** The four popup fields, in the confirmed order. `prefix` is
   * 'create' or 'edit' so the two popups keep their own testids. */
  function formFields(
    prefix: 'create' | 'edit',
    form: TemplateForm,
    setForm: (form: TemplateForm) => void,
    formError: string | null,
    setFormError: (message: string | null) => void,
    flaggedKeywords: string[],
    setFlagged: (keywords: string[]) => void,
  ) {
    const flagged: FlaggedLine[] = flaggedLines(form.content, flaggedKeywords)
    return (
      <>
        <div className="form-group">
          <label htmlFor={`template-${prefix}-name`}>{t(lang, 'name')}</label>
          <input id={`template-${prefix}-name`} data-testid={`template-${prefix}-name`}
            value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
        </div>
        <div className="form-group">
          <label htmlFor={`template-${prefix}-purpose`}>{t(lang, 'purpose')}</label>
          <input id={`template-${prefix}-purpose`} data-testid={`template-${prefix}-purpose`}
            value={form.purpose} onChange={(event) => setForm({ ...form, purpose: event.target.value })} />
        </div>
        <div className="form-group">
          <label htmlFor={`template-${prefix}-variables`}>{t(lang, 'templateVariables')}</label>
          <input id={`template-${prefix}-variables`} data-testid={`template-${prefix}-variables`}
            value={form.variables} onChange={(event) => setForm({ ...form, variables: event.target.value })} />
          <span className="settings-meta">{t(lang, 'templateVariablesHint')}</span>
        </div>
        <div className="form-group">
          <label htmlFor={`template-${prefix}-content`}>{t(lang, 'templateContent')}</label>
          <textarea id={`template-${prefix}-content`} data-testid={`template-${prefix}-content`}
            rows={12} value={form.content}
            onChange={(event) => onContentChange(form, setForm, formError, setFormError, setFlagged, event.target.value)} required />
        </div>
        {formError && (
          <>
            <p data-testid={`template-${prefix}-security-error`} role="alert" className="error-message">
              {formError}
              <br />
              {t(lang, 'templateSecurityError')}
            </p>
            {flagged.length > 0 && (
              <div className="form-group">
                <label>{t(lang, 'templateFlaggedCommands')}</label>
                <pre data-testid={`template-${prefix}-flagged-preview`} className="template-flagged-preview">
                  {flagged.map((entry, index) => (
                    <span key={index}>
                      {renderFlaggedLine(entry.line, entry.keywords)}
                      {'\n'}
                    </span>
                  ))}
                </pre>
              </div>
            )}
          </>
        )}
      </>
    )
  }
  return (
    <>
      <PageIntro title={t(lang, 'commandTemplates')} note={isCannedDataMode() ? t(lang, 'cannedOnly') : undefined} />
      <div className="col-span-full">
        <div className="toolbar">
          <button data-testid="template-create" type="button"
            onClick={() => { setCreateForm(emptyForm()); setCreateFormError(null); setCreateFlagged([]); setCreateOpen(true) }}
            className="btn-primary"><Plus size={16} aria-hidden="true" />{t(lang, 'newTemplate')}</button>
          <button data-testid="template-dry-run" type="button"
            disabled={!selectedTemplate}
            title={!selectedTemplate ? t(lang, 'selectTemplateFirst') : undefined}
            onClick={() => { if (selectedTemplate) void runDryRun(selectedTemplate) }}
            className="btn-ghost">
            {t(lang, 'dryRun')}
          </button>
          {!selectedTemplate && (
            <span data-testid="template-dry-run-hint" className="settings-meta">{t(lang, 'selectTemplateFirst')}</span>
          )}
        </div>
        {notice && <p data-testid="template-notice" className="success-message">{notice}</p>}
        <LoadState loading={loading} error={loadError} onRetry={retry} />
        {!loading && !loadError && (
          templates.length === 0 ? (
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
                      onClick={() => openEdit(template)}
                      className="table-row-clickable">
                      <td>{template.name}</td>
                      <td>{template.model}</td>
                      <td>{actionLabel(template.action, lang)}</td>
                      <td>{template.purpose}</td>
                      <td>
                        <StatusPill
                          status={template.enabled ? 'active' : 'suspended'}
                          label={t(lang, template.enabled ? 'enabled' : 'disable')}
                        />
                      </td>
                      <td className="actions-cell">
                        <button type="button" data-testid={`template-edit-${template.id}`}
                          onClick={(event) => { event.stopPropagation(); openEdit(template) }}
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
          )
        )}
        {error && <p data-testid="template-error" role="alert" className="error-message">{t(lang, 'loadError')}: {error}</p>}
      </div>
      {createOpen && (
        <Modal title={t(lang, 'newTemplate')} onClose={() => setCreateOpen(false)} testId="template-create-modal">
          <form data-testid="template-create-form"
            onSubmit={(event) => { event.preventDefault(); void saveCreate() }}>
            {formFields('create', createForm, setCreateForm, createFormError, setCreateFormError, createFlagged, setCreateFlagged)}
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
            onSubmit={(event) => { event.preventDefault(); void saveEdit() }}>
            <p data-testid="template-edit-version-status" className="settings-meta">
              {t(lang, 'templateVersionStatus')}: {t(lang, editing.status === 'approved' ? 'templateVersionApproved' : 'templateVersionDraft')} ({t(lang, 'version')} {editing.version})
            </p>
            {formFields('edit', editForm, setEditForm, editFormError, setEditFormError, editFlagged, setEditFlagged)}
            {editApproveError && (
              <p data-testid="template-edit-approve-error" role="alert" className="error-message">{editApproveError}</p>
            )}
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="template-edit-dry-run" type="button" className="btn-ghost"
                onClick={() => void runDryRun(editing)}>
                {t(lang, 'dryRun')}
              </button>
              {editing.status === 'draft' && (
                <button data-testid="template-edit-approve" type="button" className="btn-primary"
                  onClick={() => void approveEdit()}>
                  {t(lang, 'templateApprove')}
                </button>
              )}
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
              .then(() => {
                setSelectedTemplate((current) => (current?.id === deleteTarget.id ? null : current))
                setNotice(t(lang, 'templateDeleted')); retry()
              })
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
