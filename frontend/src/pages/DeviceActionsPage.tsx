import { apiDelete, apiPatch, apiPost } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t, type Lang, type TranslationKey } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'
import { Plus } from 'lucide-react'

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

type PolicyRow = {
  id: number; name: string; action: string; quota_percent_trigger: number
  is_active: boolean; template_version_id?: number | null
  release_template_version_id?: number | null
}
/** Raw template row: the canned layer returns the flat shape (content /
 * variables as a string) while the real backend (GET
 * /command-templates) returns versions:[{body, variables}] — the
 * shell text and variables live in the latest version. */
type RawTemplateRow = {
  id: number; name: string; model?: string; device_model?: string; action: string
  enabled?: boolean; is_active?: boolean; content?: string; variables?: string | string[]
  purpose?: string
  versions?: Array<{ id: number; version: number; status: string; body: string; variables: string[] | string }>
}
type TemplateRow = {
  id: number; name: string; purpose: string; model: string; action: string
  enabled: boolean; content: string; variables: string
}

function normalizeTemplate(row: RawTemplateRow): TemplateRow {
  const versions = row.versions ?? []
  const latest = versions[versions.length - 1]
  const variables = latest?.variables ?? row.variables ?? ''
  return {
    id: row.id, name: row.name, purpose: row.purpose ?? row.action ?? '',
    model: row.model ?? row.device_model ?? '',
    action: row.action, enabled: row.enabled ?? row.is_active ?? false,
    content: latest?.body ?? row.content ?? '',
    variables: Array.isArray(variables) ? variables.join(', ') : variables,
  }
}

type ActionListRow = {
  id: number; name: string; action: string; model: string; threshold: string; active: boolean
}

/** Policy actions the backend accepts (POLICY_ACTIONS in
 * api_serializers_phase3.py): throttle / block_internet /
 * shutdown_interface / custom. Template actions (throttle / suspend /
 * resume / notify) are a different set — do not mix them. */
const POLICY_ACTIONS = ['throttle', 'block_internet', 'shutdown_interface', 'custom'] as const
const TEMPLATE_ACTIONS = ['throttle', 'suspend', 'resume', 'notify'] as const

type PolicyForm = { name: string; action: string; trigger: string; templateVersion: string; releaseTemplateVersion: string; isActive: boolean }
type TemplateForm = { name: string; purpose: string; model: string; action: string; content: string; variables: string; isActive: boolean }

function emptyPolicyForm(): PolicyForm {
  return { name: '', action: 'throttle', trigger: '80', templateVersion: '', releaseTemplateVersion: '', isActive: true }
}

function policyFormOf(policy: PolicyRow): PolicyForm {
  return {
    name: policy.name, action: policy.action,
    trigger: String(policy.quota_percent_trigger),
    templateVersion: policy.template_version_id ? String(policy.template_version_id) : '',
    // Core spec (user, 2026-12-01): the PAIRED release action — the
    // template version whose shell undoes this policy's limiting action.
    releaseTemplateVersion: policy.release_template_version_id ? String(policy.release_template_version_id) : '',
    isActive: policy.is_active,
  }
}

/** Release-shell options from the raw template rows: one entry per
 * template version (real backend shape); the canned layer's flat
 * templates use the template id as the version-id proxy.
 * Approved versions only. */
function releaseOptions(templates: RawTemplateRow[]): Array<{ id: number; label: string }> {
  const options: Array<{ id: number; label: string }> = []
  for (const template of templates) {
    const versions = template.versions ?? []
    if (versions.length > 0) {
      for (const version of versions) {
        if (version.status !== 'approved') continue
        options.push({ id: version.id, label: `${template.name} v${version.version}` })
      }
    } else if (template.enabled ?? template.is_active) {
      options.push({ id: template.id, label: template.name })
    }
  }
  return options
}

function emptyTemplateForm(): TemplateForm {
  return { name: '', purpose: '', model: 'cisco_ios', action: 'notify', content: '', variables: '', isActive: true }
}

function templateFormOf(template: TemplateRow): TemplateForm {
  return {
    name: template.name, purpose: template.purpose, model: template.model,
    action: template.action, content: template.content,
    variables: template.variables, isActive: template.enabled,
  }
}

/** Comma-separated variables input → the string[] the backend
 * TemplateUpdateSerializer expects. */
function parseVariables(value: string): string[] {
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

/** Canonical tab order for template actions, then any other action
 * values present in the data, alphabetically. */
function orderedActions(actions: string[]): string[] {
  const known = TEMPLATE_ACTIONS.filter((value) => actions.includes(value))
  const rest = actions.filter((value) => !TEMPLATE_ACTIONS.includes(value as (typeof TEMPLATE_ACTIONS)[number])).sort()
  return [...known, ...rest]
}

/** Actions list: one tab per list (policies / command templates),
 * each tab its own table, with a search box and action/status
 * filters above the tabs. Sources: GET /policies and
 * GET /command-templates. Round 3 item 3: both kinds can be created
 * here — a new policy via POST /policies/create and a new command
 * template via POST /command-templates/create. Round 3 item 8: the
 * templates tab is itself tabbed by action (throttle / suspend /
 * resume / notify), one table per action tab, with counts.
 * Round 3 item 3 clarification: the Manage button on each row opens
 * a FULL management modal — edit every field (policy condition /
 * action / linked template version; template shell commands and
 * variables), enable/disable, and delete with a confirm step — wired
 * to PATCH/POST-toggle/DELETE. Core spec (2026-12-01): the policy
 * manage modal also carries the PAIRED release-action selector
 * (release_template_version_id) — the shell that undoes the
 * policy's limiting action. */
export function DeviceActionsPage() {
  const { lang, navigate } = useApp()
  const [search, setSearch] = useState('')
  const [action, setAction] = useState('')
  const [status, setStatus] = useState('')
  const [activeTab, setActiveTab] = useState<'policies' | 'templates'>('policies')
  const [templateActionTab, setTemplateActionTab] = useState('all')
  const [policyCreateOpen, setPolicyCreateOpen] = useState(false)
  const [policyForm, setPolicyForm] = useState<PolicyForm>(emptyPolicyForm())
  const [templateCreateOpen, setTemplateCreateOpen] = useState(false)
  const [templateForm, setTemplateForm] = useState<TemplateForm>(emptyTemplateForm())
  const [managePolicy, setManagePolicy] = useState<PolicyRow | null>(null)
  const [managePolicyForm, setManagePolicyForm] = useState<PolicyForm>(emptyPolicyForm())
  const [manageTemplate, setManageTemplate] = useState<TemplateRow | null>(null)
  const [manageTemplateForm, setManageTemplateForm] = useState<TemplateForm>(emptyTemplateForm())
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'policy' | 'template'; id: number; name: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const policiesQuery = useLiveQuery<{ policies: PolicyRow[] }>('/policies', { policies: [] })
  const templatesQuery = useLiveQuery<{ templates: RawTemplateRow[] }>('/command-templates', { templates: [] })
  const policyRows: ActionListRow[] = policiesQuery.data.policies.map((policy) => ({
    id: policy.id, name: policy.name, action: policy.action, model: '',
    threshold: `${policy.quota_percent_trigger}%`, active: policy.is_active,
  }))
  const normalizedTemplates = templatesQuery.data.templates.map(normalizeTemplate)
  const templateRows: ActionListRow[] = normalizedTemplates.map((template) => ({
    id: template.id, name: template.name, action: template.action, model: template.model,
    threshold: '', active: template.enabled,
  }))
  // Filter options come from the data itself: every action value present.
  const actions = [...new Set([...policyRows.map((row) => row.action), ...templateRows.map((row) => row.action)])].sort()
  const templateActions = orderedActions([...new Set(templateRows.map((row) => row.action))])
  const q = search.trim().toLowerCase()
  function visible(rows: ActionListRow[]): ActionListRow[] {
    return rows.filter((row) => {
      const haystack = [row.name, row.action, actionLabel(row.action, lang), row.model, row.threshold, t(lang, row.active ? 'active' : 'inactive')].join(' ').toLowerCase()
      return (!q || haystack.includes(q))
        && (!action || row.action === action)
        && (!status || (status === 'active') === row.active)
    })
  }
  const allRows = visible(activeTab === 'policies' ? policyRows : templateRows)
  const rows = activeTab === 'templates' && templateActionTab !== 'all'
    ? allRows.filter((row) => row.action === templateActionTab)
    : allRows
  const loading = policiesQuery.loading || templatesQuery.loading
  const loadError = policiesQuery.error ?? templatesQuery.error
  function retry() { policiesQuery.retry(); templatesQuery.retry() }
  function openManagePolicy(id: number) {
    const policy = policiesQuery.data.policies.find((row) => row.id === id)
    if (!policy) return
    setManagePolicyForm(policyFormOf(policy))
    setManagePolicy(policy)
  }
  function openManageTemplate(id: number) {
    const template = normalizedTemplates.find((row) => row.id === id)
    if (!template) return
    setManageTemplateForm(templateFormOf(template))
    setManageTemplate(template)
  }
  async function togglePolicy(policy: PolicyRow, form: PolicyForm, setForm: (form: PolicyForm) => void) {
    setError(null)
    // Base the next value on the form state, not the captured row —
    // the row goes stale after the first toggle.
    const next = !form.isActive
    try {
      await apiPost(`/policies/${policy.id}/toggle`, { is_active: next })
      setForm({ ...form, isActive: next })
      setManagePolicy((prev) => (prev ? { ...prev, is_active: next } : prev))
      setNotice(t(lang, 'policyUpdated'))
      retry()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  async function toggleTemplate(template: TemplateRow, form: TemplateForm, setForm: (form: TemplateForm) => void) {
    setError(null)
    const next = !form.isActive
    try {
      await apiPost(`/command-templates/${template.id}/toggle`, { is_active: next })
      setForm({ ...form, isActive: next })
      setManageTemplate((prev) => (prev ? { ...prev, enabled: next } : prev))
      setNotice(t(lang, 'templateUpdated'))
      retry()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  async function deleteTargetRow() {
    if (!deleteTarget) return
    const target = deleteTarget
    setDeleteTarget(null)
    setError(null)
    try {
      if (target.kind === 'policy') {
        await apiDelete(`/policies/${target.id}/delete`)
        setNotice(t(lang, 'policyDeleted'))
        if (managePolicy?.id === target.id) setManagePolicy(null)
      } else {
        await apiDelete(`/command-templates/${target.id}/delete`)
        setNotice(t(lang, 'templateDeleted'))
        if (manageTemplate?.id === target.id) setManageTemplate(null)
      }
      retry()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'deviceActions')} />
      <div className="col-span-full">
        <div className="toolbar">
          <button type="button" data-testid="device-actions-manage-shells" className="btn-primary"
            onClick={() => navigate('devices')}>
            {t(lang, 'manageDeviceShells')}
          </button>
          <button type="button" data-testid="device-actions-manage-templates" className="btn-primary"
            onClick={() => navigate('templates')}>
            {t(lang, 'manageTemplates')}
          </button>
          <button type="button" data-testid="device-actions-create-policy" className="btn-primary"
            onClick={() => { setPolicyForm(emptyPolicyForm()); setPolicyCreateOpen(true) }}>
            <Plus size={16} aria-hidden="true" />{t(lang, 'newPolicy')}
          </button>
          <button type="button" data-testid="device-actions-create-template" className="btn-primary"
            onClick={() => { setTemplateForm(emptyTemplateForm()); setTemplateCreateOpen(true) }}>
            <Plus size={16} aria-hidden="true" />{t(lang, 'newTemplate')}
          </button>
        </div>
        <div className="toolbar">
          <label htmlFor="device-actions-search" className="sr-only">{t(lang, 'search')}</label>
          <input id="device-actions-search" data-testid="device-actions-search" value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t(lang, 'actionsSearchPlaceholder')} className="search-input" />
          <select data-testid="device-actions-filter-action" value={action}
            onChange={(event) => setAction(event.target.value)}
            aria-label={t(lang, 'shellAction')}>
            <option value="">{t(lang, 'all')}</option>
            {actions.map((value) => (
              <option key={value} value={value}>{actionLabel(value, lang)}</option>
            ))}
          </select>
          <select data-testid="device-actions-filter-status" value={status}
            onChange={(event) => setStatus(event.target.value)}
            aria-label={t(lang, 'filterStatus')}>
            <option value="">{t(lang, 'all')}</option>
            <option value="active">{t(lang, 'active')}</option>
            <option value="inactive">{t(lang, 'inactive')}</option>
          </select>
        </div>
        {notice && <p data-testid="device-actions-notice" className="success-message">{notice}</p>}
        {error && <p data-testid="device-actions-error" role="alert" className="error-message">{t(lang, 'loadError')}: {error}</p>}
        <LoadState loading={loading} error={loadError} onRetry={retry} />
        {!loading && !loadError && (
          policyRows.length === 0 && templateRows.length === 0 ? (
            <EmptyState testId="device-actions-empty" />
          ) : (
            <>
              <div className="docs-tabs" role="tablist" aria-label={t(lang, 'deviceActions')}>
                <button type="button" role="tab" aria-selected={activeTab === 'policies'}
                  data-testid="device-actions-tab-policies"
                  className={`docs-tab${activeTab === 'policies' ? ' active' : ''}`}
                  onClick={() => setActiveTab('policies')}>
                  {t(lang, 'policies')} · {policyRows.length}
                </button>
                <button type="button" role="tab" aria-selected={activeTab === 'templates'}
                  data-testid="device-actions-tab-templates"
                  className={`docs-tab${activeTab === 'templates' ? ' active' : ''}`}
                  onClick={() => setActiveTab('templates')}>
                  {t(lang, 'commandTemplates')} · {templateRows.length}
                </button>
              </div>
              {activeTab === 'templates' && (
                <div className="docs-tabs" role="tablist" aria-label={t(lang, 'commandTemplates')}>
                  <button type="button" role="tab" aria-selected={templateActionTab === 'all'}
                    data-testid="template-action-tab-all"
                    className={`docs-tab${templateActionTab === 'all' ? ' active' : ''}`}
                    onClick={() => setTemplateActionTab('all')}>
                    {t(lang, 'all')} · {templateRows.length}
                  </button>
                  {templateActions.map((value) => (
                    <button key={value} type="button" role="tab" aria-selected={templateActionTab === value}
                      data-testid={`template-action-tab-${value}`}
                      className={`docs-tab${templateActionTab === value ? ' active' : ''}`}
                      onClick={() => setTemplateActionTab(value)}>
                      {actionLabel(value, lang)} · {templateRows.filter((row) => row.action === value).length}
                    </button>
                  ))}
                </div>
              )}
              {rows.length === 0 ? (
                <EmptyState testId="device-actions-empty" />
              ) : activeTab === 'policies' ? (
                <div className="table-wrap">
                  <table data-testid="device-actions-table">
                    <thead>
                      <tr>
                        <th scope="col">{t(lang, 'name')}</th>
                        <th scope="col">{t(lang, 'shellAction')}</th>
                        <th scope="col">{t(lang, 'threshold')}</th>
                        <th scope="col">{t(lang, 'status')}</th>
                        <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.id}>
                          <td>{row.name}</td>
                          <td>{actionLabel(row.action, lang)}</td>
                          <td>{row.threshold}</td>
                          <td>{t(lang, row.active ? 'active' : 'inactive')}</td>
                          <td>
                            <button type="button" data-testid={`device-actions-policy-manage-${row.id}`}
                              onClick={() => openManagePolicy(row.id)}
                              className="btn-ghost btn-compact">{t(lang, 'manage')}</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="table-wrap">
                  <table data-testid="device-actions-templates">
                    <thead>
                      <tr>
                        <th scope="col">{t(lang, 'name')}</th>
                        <th scope="col">{t(lang, 'templateModel')}</th>
                        <th scope="col">{t(lang, 'shellAction')}</th>
                        <th scope="col">{t(lang, 'status')}</th>
                        <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.id}>
                          <td>{row.name}</td>
                          <td>{row.model}</td>
                          <td>{actionLabel(row.action, lang)}</td>
                          <td>{t(lang, row.active ? 'active' : 'inactive')}</td>
                          <td>
                            <button type="button" data-testid={`device-actions-template-manage-${row.id}`}
                              onClick={() => openManageTemplate(row.id)}
                              className="btn-ghost btn-compact">{t(lang, 'manage')}</button>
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
      </div>
      {policyCreateOpen && (
        <Modal title={t(lang, 'newPolicy')} onClose={() => setPolicyCreateOpen(false)} testId="device-actions-policy-create-modal">
          <form data-testid="device-actions-policy-create-form"
            onSubmit={(event) => {
              event.preventDefault()
              setError(null)
              apiPost('/policies/create', {
                name: policyForm.name, action: policyForm.action,
                quota_percent_trigger: Number(policyForm.trigger),
                template_version_id: policyForm.templateVersion ? Number(policyForm.templateVersion) : null,
                is_active: policyForm.isActive,
              })
                .then(() => {
                  setNotice(t(lang, 'policyCreated')); setPolicyCreateOpen(false)
                  setActiveTab('policies'); retry()
                })
                .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
            }}>
            <div className="form-group">
              <label htmlFor="device-actions-policy-create-name">{t(lang, 'name')}</label>
              <input id="device-actions-policy-create-name" data-testid="device-actions-policy-create-name"
                value={policyForm.name} onChange={(event) => setPolicyForm({ ...policyForm, name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-policy-create-action">{t(lang, 'shellAction')}</label>
              <select id="device-actions-policy-create-action" data-testid="device-actions-policy-create-action"
                value={policyForm.action} onChange={(event) => setPolicyForm({ ...policyForm, action: event.target.value })}>
                {POLICY_ACTIONS.map((value) => <option key={value} value={value}>{actionLabel(value, lang)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-policy-create-trigger">{t(lang, 'quotaTrigger')}</label>
              <input id="device-actions-policy-create-trigger" data-testid="device-actions-policy-create-trigger"
                type="number" min={1} max={100}
                value={policyForm.trigger} onChange={(event) => setPolicyForm({ ...policyForm, trigger: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-policy-create-template-version">{t(lang, 'linkedTemplateVersion')}</label>
              <input id="device-actions-policy-create-template-version" data-testid="device-actions-policy-create-template-version"
                type="number" min={1} inputMode="numeric"
                value={policyForm.templateVersion} onChange={(event) => setPolicyForm({ ...policyForm, templateVersion: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-policy-create-active">
                <input id="device-actions-policy-create-active" data-testid="device-actions-policy-create-active"
                  type="checkbox" checked={policyForm.isActive}
                  onChange={(event) => setPolicyForm({ ...policyForm, isActive: event.target.checked })} />
                {' '}{t(lang, 'active')}
              </label>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setPolicyCreateOpen(false)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="device-actions-policy-create-submit" type="submit" className="btn-primary">
                {t(lang, 'newPolicy')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {templateCreateOpen && (
        <Modal title={t(lang, 'newTemplate')} onClose={() => setTemplateCreateOpen(false)} testId="device-actions-template-create-modal">
          <form data-testid="device-actions-template-create-form"
            onSubmit={(event) => {
              event.preventDefault()
              setError(null)
              apiPost('/command-templates/create', {
                name: templateForm.name, purpose: templateForm.purpose || templateForm.action,
                device_model: templateForm.model, action: templateForm.action, body: templateForm.content,
                variables: parseVariables(templateForm.variables), is_active: templateForm.isActive,
              })
                .then(() => {
                  setNotice(t(lang, 'templateCreated')); setTemplateCreateOpen(false)
                  setActiveTab('templates'); setTemplateActionTab(templateForm.action); retry()
                })
                .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
            }}>
            <div className="form-group">
              <label htmlFor="device-actions-template-create-name">{t(lang, 'name')}</label>
              <input id="device-actions-template-create-name" data-testid="device-actions-template-create-name"
                value={templateForm.name} onChange={(event) => setTemplateForm({ ...templateForm, name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-create-purpose">{t(lang, 'purpose')}</label>
              <input id="device-actions-template-create-purpose" data-testid="device-actions-template-create-purpose"
                value={templateForm.purpose} onChange={(event) => setTemplateForm({ ...templateForm, purpose: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-create-model">{t(lang, 'templateModel')}</label>
              <input id="device-actions-template-create-model" data-testid="device-actions-template-create-model"
                value={templateForm.model} onChange={(event) => setTemplateForm({ ...templateForm, model: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-create-action">{t(lang, 'action')}</label>
              <select id="device-actions-template-create-action" data-testid="device-actions-template-create-action"
                value={templateForm.action} onChange={(event) => setTemplateForm({ ...templateForm, action: event.target.value })}>
                {TEMPLATE_ACTIONS.map((value) => <option key={value} value={value}>{actionLabel(value, lang)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-create-content">{t(lang, 'templateContent')}</label>
              <textarea id="device-actions-template-create-content" data-testid="device-actions-template-create-content"
                value={templateForm.content} onChange={(event) => setTemplateForm({ ...templateForm, content: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-create-variables">{t(lang, 'templateVariables')}</label>
              <input id="device-actions-template-create-variables" data-testid="device-actions-template-create-variables"
                value={templateForm.variables} onChange={(event) => setTemplateForm({ ...templateForm, variables: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-create-active">
                <input id="device-actions-template-create-active" data-testid="device-actions-template-create-active"
                  type="checkbox" checked={templateForm.isActive}
                  onChange={(event) => setTemplateForm({ ...templateForm, isActive: event.target.checked })} />
                {' '}{t(lang, 'active')}
              </label>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setTemplateCreateOpen(false)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="device-actions-template-create-submit" type="submit" className="btn-primary">
                {t(lang, 'newTemplate')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {managePolicy && (
        <Modal title={`${t(lang, 'editPolicy')}: ${managePolicy.name}`} onClose={() => setManagePolicy(null)} testId="device-actions-policy-manage-modal">
          <form data-testid="device-actions-policy-manage-form"
            onSubmit={(event) => {
              event.preventDefault()
              setError(null)
              apiPatch(`/policies/${managePolicy.id}/update`, {
                name: managePolicyForm.name, action: managePolicyForm.action,
                quota_percent_trigger: Number(managePolicyForm.trigger),
                template_version_id: managePolicyForm.templateVersion ? Number(managePolicyForm.templateVersion) : null,
                release_template_version_id: managePolicyForm.releaseTemplateVersion ? Number(managePolicyForm.releaseTemplateVersion) : null,
                is_active: managePolicyForm.isActive,
              })
                .then(() => {
                  setNotice(t(lang, 'policyUpdated')); setManagePolicy(null); retry()
                })
                .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
            }}>
            <div className="form-group">
              <label htmlFor="device-actions-policy-manage-name">{t(lang, 'name')}</label>
              <input id="device-actions-policy-manage-name" data-testid="device-actions-policy-manage-name"
                value={managePolicyForm.name} onChange={(event) => setManagePolicyForm({ ...managePolicyForm, name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-policy-manage-action">{t(lang, 'shellAction')}</label>
              <select id="device-actions-policy-manage-action" data-testid="device-actions-policy-manage-action"
                value={managePolicyForm.action} onChange={(event) => setManagePolicyForm({ ...managePolicyForm, action: event.target.value })}>
                {POLICY_ACTIONS.map((value) => <option key={value} value={value}>{actionLabel(value, lang)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-policy-manage-trigger">{t(lang, 'quotaTrigger')}</label>
              <input id="device-actions-policy-manage-trigger" data-testid="device-actions-policy-manage-trigger"
                type="number" min={1} max={100}
                value={managePolicyForm.trigger} onChange={(event) => setManagePolicyForm({ ...managePolicyForm, trigger: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-policy-manage-template-version">{t(lang, 'linkedTemplateVersion')}</label>
              <input id="device-actions-policy-manage-template-version" data-testid="device-actions-policy-manage-template-version"
                type="number" min={1} inputMode="numeric"
                value={managePolicyForm.templateVersion} onChange={(event) => setManagePolicyForm({ ...managePolicyForm, templateVersion: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-policy-manage-release">{t(lang, 'linkedReleaseAction')}</label>
              <select id="device-actions-policy-manage-release" data-testid="device-actions-policy-manage-release"
                value={managePolicyForm.releaseTemplateVersion} onChange={(event) => setManagePolicyForm({ ...managePolicyForm, releaseTemplateVersion: event.target.value })}>
                <option value="">{t(lang, 'noReleaseAction')}</option>
                {releaseOptions(templatesQuery.data.templates).map((option) => (
                  <option key={option.id} value={String(option.id)}>{option.label}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-policy-manage-active">
                <input id="device-actions-policy-manage-active" data-testid="device-actions-policy-manage-active"
                  type="checkbox" checked={managePolicyForm.isActive}
                  onChange={(event) => setManagePolicyForm({ ...managePolicyForm, isActive: event.target.checked })} />
                {' '}{t(lang, 'active')}
              </label>
            </div>
            <div className="modal-actions">
              <button type="button" data-testid="device-actions-policy-manage-toggle" className="btn-ghost"
                onClick={() => togglePolicy(managePolicy, managePolicyForm, setManagePolicyForm)}>
                {t(lang, managePolicyForm.isActive ? 'disable' : 'enable')}
              </button>
              <button type="button" data-testid="device-actions-policy-manage-delete" className="btn-danger"
                onClick={() => setDeleteTarget({ kind: 'policy', id: managePolicy.id, name: managePolicy.name })}>
                {t(lang, 'delete')}
              </button>
              <button type="button" className="btn-ghost" onClick={() => setManagePolicy(null)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="device-actions-policy-manage-submit" type="submit" className="btn-primary">
                {t(lang, 'save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {manageTemplate && (
        <Modal title={`${t(lang, 'editTemplate')}: ${manageTemplate.name}`} onClose={() => setManageTemplate(null)} testId="device-actions-template-manage-modal">
          <form data-testid="device-actions-template-manage-form"
            onSubmit={(event) => {
              event.preventDefault()
              setError(null)
              // The backend requires body and variables together on
              // update — always send both.
              apiPatch(`/command-templates/${manageTemplate.id}/update`, {
                name: manageTemplateForm.name, purpose: manageTemplateForm.purpose || manageTemplateForm.action,
                device_model: manageTemplateForm.model, action: manageTemplateForm.action,
                body: manageTemplateForm.content, variables: parseVariables(manageTemplateForm.variables),
                is_active: manageTemplateForm.isActive,
              })
                .then(() => {
                  setNotice(t(lang, 'templateUpdated')); setManageTemplate(null); retry()
                })
                .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
            }}>
            <div className="form-group">
              <label htmlFor="device-actions-template-manage-name">{t(lang, 'name')}</label>
              <input id="device-actions-template-manage-name" data-testid="device-actions-template-manage-name"
                value={manageTemplateForm.name} onChange={(event) => setManageTemplateForm({ ...manageTemplateForm, name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-manage-purpose">{t(lang, 'purpose')}</label>
              <input id="device-actions-template-manage-purpose" data-testid="device-actions-template-manage-purpose"
                value={manageTemplateForm.purpose} onChange={(event) => setManageTemplateForm({ ...manageTemplateForm, purpose: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-manage-model">{t(lang, 'templateModel')}</label>
              <input id="device-actions-template-manage-model" data-testid="device-actions-template-manage-model"
                value={manageTemplateForm.model} onChange={(event) => setManageTemplateForm({ ...manageTemplateForm, model: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-manage-action">{t(lang, 'action')}</label>
              <select id="device-actions-template-manage-action" data-testid="device-actions-template-manage-action"
                value={manageTemplateForm.action} onChange={(event) => setManageTemplateForm({ ...manageTemplateForm, action: event.target.value })}>
                {TEMPLATE_ACTIONS.map((value) => <option key={value} value={value}>{actionLabel(value, lang)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-manage-content">{t(lang, 'templateContent')}</label>
              <textarea id="device-actions-template-manage-content" data-testid="device-actions-template-manage-content"
                value={manageTemplateForm.content} onChange={(event) => setManageTemplateForm({ ...manageTemplateForm, content: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-manage-variables">{t(lang, 'templateVariables')}</label>
              <input id="device-actions-template-manage-variables" data-testid="device-actions-template-manage-variables"
                value={manageTemplateForm.variables} onChange={(event) => setManageTemplateForm({ ...manageTemplateForm, variables: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="device-actions-template-manage-active">
                <input id="device-actions-template-manage-active" data-testid="device-actions-template-manage-active"
                  type="checkbox" checked={manageTemplateForm.isActive}
                  onChange={(event) => setManageTemplateForm({ ...manageTemplateForm, isActive: event.target.checked })} />
                {' '}{t(lang, 'active')}
              </label>
            </div>
            <div className="modal-actions">
              <button type="button" data-testid="device-actions-template-manage-toggle" className="btn-ghost"
                onClick={() => toggleTemplate(manageTemplate, manageTemplateForm, setManageTemplateForm)}>
                {t(lang, manageTemplateForm.isActive ? 'disable' : 'enable')}
              </button>
              <button type="button" data-testid="device-actions-template-manage-delete" className="btn-danger"
                onClick={() => setDeleteTarget({ kind: 'template', id: manageTemplate.id, name: manageTemplate.name })}>
                {t(lang, 'delete')}
              </button>
              <button type="button" className="btn-ghost" onClick={() => setManageTemplate(null)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="device-actions-template-manage-submit" type="submit" className="btn-primary">
                {t(lang, 'save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleteTarget && (
        <ConfirmDialog
          title={t(lang, 'delete')}
          message={`${t(lang, deleteTarget.kind === 'policy' ? 'confirmDeletePolicy' : 'confirmDeleteTemplate')} (${deleteTarget.name})`}
          confirmLabel={t(lang, 'delete')}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={deleteTargetRow}
        />
      )}
    </>
  )
}
